import type { ImportDeclaration, Program } from "./ast.ts";
import {
  checkModule,
  type ClassInfo,
  type CompileWarning,
  type ModuleExports,
  type ModuleInterface,
  type SemanticInfo,
} from "./checker.ts";
import { generate } from "./codegen.ts";
import { CompileError, attachSourceLine, type Diagnostic } from "./diagnostics.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";
import { EMBEDDED_LIBRARY_SOURCES } from "./stdlib.ts";

export const MODULE_EXTENSIONS = [".trag", ".tragscript"] as const;

export function hasModuleExtension(path: string): boolean {
  return path.endsWith(".trag") || path.endsWith(".tragscript");
}

export function isModuleExtension(extension: string): boolean {
  return extension === ".trag" || extension === ".tragscript";
}

export function stripModuleExtension(path: string): string | undefined {
  if (path.endsWith(".tragscript")) {
    return path.slice(0, -".tragscript".length);
  }
  if (path.endsWith(".trag")) {
    return path.slice(0, -".trag".length);
  }
  return undefined;
}

export interface ModuleHost {
  /** Reads a module by absolute path. Returns undefined when it cannot be read. */
  readFile(path: string): string | undefined;
}

type NodeProcessLike = {
  cwd?: () => string;
  getBuiltinModule?: (id: string) => unknown;
};

function nodeProcess(): NodeProcessLike | undefined {
  return (globalThis as { process?: NodeProcessLike }).process;
}

/** Browser-safe POSIX path helpers (the compiler must bundle without Node). */
function splitPosix(path: string): string[] {
  return path.split("/").filter((part) => part.length > 0);
}

function normalizeAbsolute(path: string): string {
  const parts: string[] = [];
  for (const part of splitPosix(path)) {
    if (part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function joinPosix(...parts: string[]): string {
  return parts.join("/").replace(/\/{2,}/g, "/");
}

function resolvePosix(...inputs: string[]): string {
  let resolved = "";
  let foundAbsolute = false;
  for (let i = inputs.length - 1; i >= 0; i--) {
    const input = inputs[i] ?? "";
    if (input === "") continue;
    resolved = joinPosix(input, resolved);
    if (input.startsWith("/")) {
      foundAbsolute = true;
      break;
    }
  }
  if (!foundAbsolute) {
    const proc = nodeProcess();
    const cwd = typeof proc?.cwd === "function" ? proc.cwd() : "/";
    resolved = joinPosix(cwd, resolved);
  }
  return normalizeAbsolute(resolved);
}

function dirnamePosix(path: string): string {
  const normalized = normalizeAbsolute(path);
  if (normalized === "/") return "/";
  const index = normalized.lastIndexOf("/");
  return index <= 0 ? "/" : normalized.slice(0, index);
}

function basenamePosix(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  return index === -1 ? trimmed : trimmed.slice(index + 1);
}

function relativePosix(from: string, to: string): string {
  const fromParts = splitPosix(normalizeAbsolute(from));
  const toParts = splitPosix(normalizeAbsolute(to));
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }
  const up = Array.from({ length: fromParts.length - common }, () => "..");
  return [...up, ...toParts.slice(common)].join("/");
}

export const LIBRARY_IMPORT_PREFIX = "trag/";

function isLibrarySpecifier(specifier: string): boolean {
  return specifier.startsWith(LIBRARY_IMPORT_PREFIX);
}

function libraryDir(): string | undefined {
  try {
    const url = new URL("../Lib/", import.meta.url);
    if (url.protocol !== "file:") return undefined;
    const pathname = decodeURIComponent(url.pathname);
    return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  } catch {
    return undefined;
  }
}

function libraryCandidates(specifier: string): string[] | undefined {
  const subpath = specifier.slice(LIBRARY_IMPORT_PREFIX.length);
  if (subpath.length === 0 || subpath.includes("\\") || subpath.startsWith("/")) {
    return undefined;
  }
  const parts = subpath.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) {
    return undefined;
  }
  if (hasModuleExtension(subpath)) return [subpath];
  return MODULE_EXTENSIONS.map((extension) => `${subpath}${extension}`);
}

interface ResolvedLibraryModule {
  id: string;
  source: string;
}

function resolveLibraryModule(
  specifier: string,
  host: ModuleHost,
): { candidates: string[]; resolved?: ResolvedLibraryModule } | undefined {
  if (!isLibrarySpecifier(specifier)) return undefined;
  const candidates = libraryCandidates(specifier);
  if (!candidates) return { candidates: [] };

  const base = libraryDir() ?? "/Lib";
  for (const candidate of candidates) {
    const id = resolvePosix(base, candidate);
    const source = host.readFile(id);
    if (source !== undefined) return { candidates, resolved: { id, source } };
    const embedded = EMBEDDED_LIBRARY_SOURCES.get(
      stripModuleExtension(candidate) ?? candidate,
    );
    if (embedded !== undefined) return { candidates, resolved: { id, source: embedded } };
  }
  return { candidates };
}

type FsLike = { readFileSync(path: string, encoding: "utf8"): string };

function defaultReadFile(path: string): string | undefined {
  const proc = nodeProcess();
  if (typeof proc?.getBuiltinModule !== "function") return undefined;
  try {
    const fs = proc.getBuiltinModule("fs") as FsLike | undefined;
    if (!fs || typeof fs.readFileSync !== "function") return undefined;
    return fs.readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

export function createFileSystemModuleHost(
  cache: Map<string, string> = new Map(),
): ModuleHost {
  return {
    readFile(path: string): string | undefined {
      const cached = cache.get(path);
      if (cached !== undefined) return cached;
      const source = defaultReadFile(path);
      if (source === undefined) return undefined;
      cache.set(path, source);
      return source;
    },
  };
}

export interface CompiledModule extends ModuleInterface {
  code: string;
  ast: Program;
  info: SemanticInfo;
  exports: ModuleExports;
  classes: ReadonlyMap<string, ClassInfo>;
  warnings: CompileWarning[];
}

export interface ModuleCompileOptions {
  moduleHost?: ModuleHost;
}

function isPlaceholderFileName(fileName: string): boolean {
  return /^<.*>$/.test(fileName);
}

/**
 * Compiles an entry module and every relative module it imports. Dependencies are
 * checked before importers, and circular imports are rejected with a readable cycle.
 */
export function compileModuleGraph(
  source: string,
  fileName: string,
  options: ModuleCompileOptions = {},
): CompiledModule {
  const host = options.moduleHost ?? createFileSystemModuleHost();
  const placeholder = isPlaceholderFileName(fileName);
  const entryId = placeholder ? fileName : resolvePosix(fileName);
  const entryDir = placeholder ? "/" : dirnamePosix(entryId);
  const cache = new Map<string, CompiledModule>();
  const visiting: string[] = [];

  const displayForCycle = (id: string): string => {
    if (placeholder && id === entryId) return basenamePosix(fileName) || fileName;
    const rel = relativePosix(entryDir, id);
    return rel === "" ? basenamePosix(id) : rel;
  };

  const failAt = (file: string, diag: Omit<Diagnostic, "file">): never => {
    throw new CompileError({ ...diag, file });
  };

  const load = (
    id: string,
    diagnosticName: string,
    providedSource?: string,
  ): CompiledModule => {
    const cached = cache.get(id);
    if (cached) return cached;

    const moduleSource = providedSource ?? host.readFile(id);
    if (moduleSource === undefined) {
      failAt(diagnosticName, {
        line: 1,
        column: 1,
        message: `Cannot read module '${id}'`,
        phase: "type",
      });
    }

    const enrichError = (error: unknown): unknown => {
      if (!(error instanceof CompileError)) return error;
      return new CompileError(
        error.diagnostics.map((diagnostic) =>
          diagnostic.file === diagnosticName
            ? attachSourceLine(diagnostic, moduleSource!)
            : diagnostic,
        ),
      );
    };
    const failHere = (diag: Omit<Diagnostic, "file">): never => {
      throw new CompileError(
        attachSourceLine({ ...diag, file: diagnosticName }, moduleSource!),
      );
    };

    let tokens;
    let ast;
    try {
      tokens = tokenize(moduleSource!, { file: diagnosticName });
      ast = parse(tokens, diagnosticName);
    } catch (error) {
      throw enrichError(error);
    }

    visiting.push(id);
    const imports = new Map<ImportDeclaration, ModuleInterface>();

    for (const statement of ast.body) {
      if (statement.kind !== "ImportDeclaration") continue;
      const location = statement.specifierSpan.start;

      if (isLibrarySpecifier(statement.specifier)) {
        const library = resolveLibraryModule(statement.specifier, host);
        if (!library || library.candidates.length === 0) {
          failHere({
            line: location.line,
            column: location.column,
            message: `Invalid built-in library import '${statement.specifier}'`,
            phase: "type",
          });
          continue;
        }
        if (!library.resolved) {
          const base = libraryDir() ?? "/Lib";
          const lookedFor = library.candidates
            .map((candidate) => resolvePosix(base, candidate))
            .join("' or '");
          failHere({
            line: location.line,
            column: location.column,
            message: `Cannot resolve built-in library '${statement.specifier}' (looked for '${lookedFor}')`,
            phase: "type",
          });
          continue;
        }

        const target = library.resolved;
        const cycleStart = visiting.indexOf(target.id);
        if (cycleStart !== -1) {
          const chain = [...visiting.slice(cycleStart), target.id]
            .map(displayForCycle)
            .join(" -> ");
          failHere({
            line: location.line,
            column: location.column,
            message: `Circular import detected: ${chain}`,
            phase: "type",
          });
        }

        const dependency = load(target.id, target.id, target.source);
        imports.set(statement, dependency);
        continue;
      }

      const isExternal = !statement.specifier.startsWith(".") && !statement.specifier.startsWith("/");
      if (isExternal) {
        imports.set(statement, { exports: new Map(), classes: new Map(), external: true });
        continue;
      }

      if (placeholder) {
        failHere({
          line: location.line,
          column: location.column,
          message: `Relative module import '${statement.specifier}' requires a source file name`,
          phase: "type",
        });
      }

      const targetId = resolvePosix(dirnamePosix(id), statement.specifier);
      const cycleStart = visiting.indexOf(targetId);
      if (cycleStart !== -1) {
        const chain = [...visiting.slice(cycleStart), targetId]
          .map(displayForCycle)
          .join(" -> ");
        failHere({
          line: location.line,
          column: location.column,
          message: `Circular import detected: ${chain}`,
          phase: "type",
        });
      }

      const targetSource = host.readFile(targetId);
      if (targetSource === undefined) {
        failHere({
          line: location.line,
          column: location.column,
          message: `Cannot resolve module '${statement.specifier}' (looked for '${targetId}')`,
          phase: "type",
        });
      }

      const dependency = load(targetId, targetId, targetSource);
      imports.set(statement, dependency);
    }

    let info: SemanticInfo;
    let exports: ModuleExports;
    let classes: ReadonlyMap<string, ClassInfo>;
    try {
      const checked = checkModule(ast, diagnosticName, imports);
      info = checked.info;
      exports = checked.exports;
      classes = checked.classes;
    } catch (error) {
      throw enrichError(error);
    } finally {
      visiting.pop();
    }

    const dependencyWarnings: CompileWarning[] = [];
    for (const dependency of imports.values()) {
      if (dependency.warnings) dependencyWarnings.push(...dependency.warnings);
    }
    const seenWarnings = new Set<string>();
    const warnings: CompileWarning[] = [];
    for (const warning of [...dependencyWarnings, ...info.warnings]) {
      const key = `${warning.code}:${warning.line}:${warning.column}:${warning.message}`;
      if (seenWarnings.has(key)) continue;
      seenWarnings.add(key);
      warnings.push(warning);
    }
    info.warnings = warnings;
    const result: CompiledModule = {
      code: generate(ast, info, { fileName: diagnosticName }),
      ast,
      info,
      exports,
      classes,
      warnings,
    };
    cache.set(id, result);
    return result;
  };

  return load(entryId, fileName, source);
}
