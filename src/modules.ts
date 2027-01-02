import type { ImportDeclaration, Program, Statement } from "./ast.ts";
import {
  checkModule,
  type ClassInfo,
  type CompileWarning,
  type ModuleExports,
  type ModuleInterface,
  type SemanticInfo,
} from "./checker.ts";
import { generate, generateWithSourceMap, rewriteModuleSpecifier, type CodeGeneratorOptions } from "./codegen.ts";
import { CompileError, attachSourceLine, type Diagnostic } from "./diagnostics.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";
import { EMBEDDED_LIBRARY_SOURCES } from "./stdlib.ts";

export const MODULE_EXTENSIONS = [".tgs", ".trag", ".tragscript"] as const;

export function hasModuleExtension(path: string): boolean {
  if (path.endsWith(".d.trag") || path.endsWith(".d.tgs")) return false;
  return (
    path.endsWith(".tgs") ||
    path.endsWith(".trag") ||
    path.endsWith(".tragscript")
  );
}

export function isModuleExtension(extension: string): boolean {
  return extension === ".tgs" || extension === ".trag" || extension === ".tragscript";
}

export function stripModuleExtension(path: string): string | undefined {
  if (path.endsWith(".tragscript")) {
    return path.slice(0, -".tragscript".length);
  }
  if (path.endsWith(".d.trag")) {
    return path.slice(0, -".d.trag".length);
  }
  if (path.endsWith(".d.tgs")) {
    return path.slice(0, -".d.tgs".length);
  }
  if (path.endsWith(".tgs")) {
    return path.slice(0, -".tgs".length);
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

/** Browser-safe path helpers (the compiler must bundle without Node).
 *  Handles POSIX paths and Windows drive/UNC paths so temp-dir materialization
 *  on Windows does not produce doubled drive-letter import specifiers. */
function toPosixPath(path: string): string {
  return path.replace(/\\/g, "/");
}

function isWindowsDrivePath(path: string): boolean {
  return /^[a-zA-Z]:\//.test(path);
}

function isUncPath(path: string): boolean {
  return path.startsWith("//");
}

function isAbsoluteLike(path: string): boolean {
  return path.startsWith("/") || isWindowsDrivePath(path);
}

function pathRoot(path: string): string {
  if (isWindowsDrivePath(path)) return path.slice(0, 2).toLowerCase() + "/";
  if (isUncPath(path)) {
    const parts = path.slice(2).split("/").filter((p) => p.length > 0);
    // //server/share
    if (parts.length >= 2) return `//${parts[0]}/${parts[1]}/`;
    return "//";
  }
  return "/";
}

function splitPosix(path: string): string[] {
  const p = toPosixPath(path);
  // Strip windows drive or UNC root for segment splitting.
  let rest = p;
  if (isWindowsDrivePath(p)) rest = p.slice(3);
  else if (isUncPath(p)) {
    const parts = p.slice(2).split("/").filter((s) => s.length > 0);
    rest = parts.slice(2).join("/");
  } else if (p.startsWith("/")) rest = p.slice(1);
  return rest.split("/").filter((part) => part.length > 0);
}

function normalizeAbsolute(path: string): string {
  const p = toPosixPath(path);
  const root = pathRoot(p);
  const parts: string[] = [];
  for (const part of splitPosix(p)) {
    if (part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  const joined = parts.join("/");
  if (root === "/") return `/${joined}`;
  // root ends with '/'
  return root + joined;
}

function joinPosix(...parts: string[]): string {
  return toPosixPath(parts.join("/")).replace(/\/{2,}/g, (m, offset: number, s: string) => {
    // Preserve leading '//' for UNC and preserve 'C:/' drive.
    if (offset === 0) return "//";
    // Don't collapse the slash after drive letter like C:/
    if (offset === 2 && /^[a-zA-Z]:/.test(s)) return "/";
    return "/";
  });
}

function resolvePosix(...inputs: string[]): string {
  let resolved = "";
  let foundAbsolute = false;
  for (let i = inputs.length - 1; i >= 0; i--) {
    const input = toPosixPath(inputs[i] ?? "");
    if (input === "") continue;
    resolved = joinPosix(input, resolved);
    if (isAbsoluteLike(input)) {
      foundAbsolute = true;
      break;
    }
  }
  if (!foundAbsolute) {
    const proc = nodeProcess();
    const cwd = typeof proc?.cwd === "function" ? toPosixPath(proc.cwd()) : "/";
    resolved = joinPosix(cwd, resolved);
  }
  return normalizeAbsolute(resolved);
}

function dirnamePosix(path: string): string {
  const p = toPosixPath(path);
  const normalized = normalizeAbsolute(p);
  const root = pathRoot(normalized);
  if (normalized === root || normalized === root.replace(/\/$/, "")) return root.endsWith("/") ? root.slice(0, -1) || root : root;
  const index = normalized.lastIndexOf("/");
  if (index < 0) return ".";
  const dir = normalized.slice(0, index);
  // Don't strip root (e.g. C:/ or //server/share)
  if (isWindowsDrivePath(normalized) && dir.length === 2) return dir + "/";
  if (isUncPath(normalized)) {
    const rootNoSlash = root.endsWith("/") ? root.slice(0, -1) : root;
    if (dir.length <= rootNoSlash.length) return rootNoSlash;
  }
  return dir === "" ? root : dir;
}

function basenamePosix(path: string): string {
  const trimmed = toPosixPath(path).replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  return index === -1 ? trimmed : trimmed.slice(index + 1);
}

function sameRoot(a: string, b: string): boolean {
  const ra = pathRoot(toPosixPath(a));
  const rb = pathRoot(toPosixPath(b));
  if (isWindowsDrivePath(a) || isWindowsDrivePath(b)) return ra.toLowerCase() === rb.toLowerCase();
  return ra === rb;
}

function toFileHref(absPath: string): string {
  const p = normalizeAbsolute(absPath);
  if (isWindowsDrivePath(p)) {
    // file:///C:/...
    return `file:///${p}`;
  }
  if (isUncPath(p)) {
    // //server/share/foo -> file://server/share/foo
    return `file:${p}`;
  }
  // POSIX
  return `file://${p}`;
}

function relativePosix(from: string, to: string): string {
  const fromNorm = normalizeAbsolute(from);
  const toNorm = normalizeAbsolute(to);
  // Different roots (e.g. different Windows drives) cannot be relative; use file URL.
  if (!sameRoot(fromNorm, toNorm)) {
    return toFileHref(toNorm);
  }
  const fromParts = splitPosix(fromNorm);
  const toParts = splitPosix(toNorm);
  // Case-insensitive comparison on Windows drive paths.
  const win = isWindowsDrivePath(fromNorm) || isWindowsDrivePath(toNorm) || isUncPath(fromNorm);
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    (win ? fromParts[common]!.toLowerCase() === toParts[common]!.toLowerCase() : fromParts[common] === toParts[common])
  ) {
    common++;
  }
  const up = Array.from({ length: fromParts.length - common }, () => "..");
  const parts = [...up, ...toParts.slice(common)];
  return parts.join("/") || ".";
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

type FsLike = { readFileSync(path: string, encoding: "utf8"): string; existsSync?: (path: string) => boolean; readdirSync?: (path: string) => string[] };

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

function defaultListDir(path: string): string[] | undefined {
  const proc = nodeProcess();
  if (typeof proc?.getBuiltinModule !== "function") return undefined;
  try {
    const fs = proc.getBuiltinModule("fs") as FsLike | undefined;
    if (!fs || typeof (fs as any).readdirSync !== "function") return undefined;
    return (fs as any).readdirSync(path) as string[];
  } catch {
    return undefined;
  }
}

function defaultExists(path: string): boolean {
  const proc = nodeProcess();
  if (typeof proc?.getBuiltinModule !== "function") return false;
  try {
    const fs = proc.getBuiltinModule("fs") as FsLike | undefined;
    if (!fs || typeof (fs as any).existsSync !== "function") return false;
    return Boolean((fs as any).existsSync(path));
  } catch {
    return false;
  }
}

/**
 * Rewrites import specifiers in generated JS so that resolved module-graph imports
 * (including bare `.trag_modules` packages) point at their emitted JS files.
 */
export function rewriteGraphImports(
  code: string,
  imports: ModuleGraphImport[],
  thisOutputPath: string,
  outputPathForId: (id: string) => string | undefined,
  options: { rewriteLibraryImports?: boolean; target?: string } = {},
): string {
  let out = code;
  const thisDir = dirnamePosix(thisOutputPath);
  for (const imp of imports) {
    if (!imp.targetId) continue;
    if (!options.rewriteLibraryImports && imp.specifier.startsWith("trag/")) continue;
    const targetPath = outputPathForId(imp.targetId);
    if (!targetPath) continue;
    const fromSpec =
      imp.specifier.startsWith(".") || imp.specifier.startsWith("/")
        ? rewriteModuleSpecifier(imp.specifier, options.target)
        : imp.specifier;
    let rel = toPosixPath(relativePosix(thisDir, targetPath));
    // Never prepend './' to an already-absolute specifier (Windows drive, UNC, or file URL).
    const isAbsoluteSpecifier =
      /^[a-zA-Z]:\//.test(rel) || rel.startsWith("//") || rel.startsWith("file:");
    const isRelative = rel === "." || rel === ".." || rel.startsWith("./") || rel.startsWith("../");
    if (!isRelative && !isAbsoluteSpecifier) rel = `./${rel}`;
    const needle = `from ${JSON.stringify(fromSpec)};`;
    out = out.split(needle).join(`from ${JSON.stringify(rel)};`);
  }
  return out;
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

export interface ModuleGraphImport {
  specifier: string;
  /** Resolved module id for relative, .trag_modules, or trag/ library imports. */
  targetId?: string;
}

export interface ModuleGraphEntry {
  id: string;
  fileName: string;
  source: string;
  code: string;
  imports: ModuleGraphImport[];
  sourceMap?: string;
}

export interface CompiledModule extends ModuleInterface {
  code: string;
  ast: Program;
  info: SemanticInfo;
  exports: ModuleExports;
  classes: ReadonlyMap<string, ClassInfo>;
  warnings: CompileWarning[];
  sourceMap?: string;
  /** All modules loaded for a graph compile (entry first-class, dependencies included). */
  modules?: ModuleGraphEntry[];
  /** Resolved id of the entry module in a graph compile. */
  entryId?: string;
}

export interface ModuleCompileOptions {
  moduleHost?: ModuleHost;
  /** Project root used to resolve .trag_modules and .d.trag ambient files. */
  projectRoot?: string;
  /** Emit a V3 source map for the entry module (default false for internal callers). */
  sourceMap?: boolean;
  /** Append the source map as an inline data URL comment (default true). */
  inlineSourceMap?: boolean;
  target?: "es2022" | "es2023" | "es2024" | "es2025" | "es2026" | "ts" | "ts7.1.2" | "as" | "as3" | "as2";
  style?: "expanded" | "compressed" | "baremin";
}

function isPlaceholderFileName(fileName: string): boolean {
  return /^<.*>$/.test(fileName);
}

/**
 * Compiles an entry module and every relative module it imports. Dependencies are
 * checked before importers, and circular imports are rejected with a readable cycle.
 */
function findProjectRoot(startDir: string, host: ModuleHost): string {
  let dir = normalizeAbsolute(startDir);
  for (let i = 0; i < 100; i++) {
    if (host.readFile(joinPosix(dir, "trag.config.json")) !== undefined) return dir;
    if (host.readFile(joinPosix(dir, "package.json")) !== undefined) return dir;
    if (defaultExists(joinPosix(dir, ".trag_modules"))) return dir;
    const parent = dirnamePosix(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return normalizeAbsolute(startDir);
}

function splitPackageSpecifier(specifier: string): { pkg: string; subpath: string } | undefined {
  if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("trag/")) return undefined;
  const parts = specifier.split("/");
  if (parts.length === 0 || !parts[0]) return undefined;
  if (parts[0].startsWith("@")) {
    if (parts.length < 2) return undefined;
    const pkg = `${parts[0]}/${parts[1]}`;
    const subpath = parts.slice(2).join("/");
    return { pkg, subpath };
  }
  return { pkg: parts[0], subpath: parts.slice(1).join("/") };
}

function resolvePackageModule(
  specifier: string,
  projectRoot: string,
  host: ModuleHost,
): { id: string; source: string } | undefined {
  const parsed = splitPackageSpecifier(specifier);
  if (!parsed) return undefined;
  const pkgRoot = joinPosix(projectRoot, ".trag_modules", parsed.pkg);
  const candidates: string[] = [];
  if (parsed.subpath) {
    const base = joinPosix(pkgRoot, parsed.subpath);
    if (hasModuleExtension(base)) candidates.push(base);
    else {
      for (const ext of MODULE_EXTENSIONS) candidates.push(`${base}${ext}`);
      for (const ext of MODULE_EXTENSIONS) candidates.push(joinPosix(base, `index${ext}`));
    }
  } else {
    // check trag.config.json "main"
    const cfgRaw = host.readFile(joinPosix(pkgRoot, "trag.config.json"));
    if (cfgRaw) {
      try {
        const cfg = JSON.parse(cfgRaw) as { main?: string };
        if (typeof cfg.main === "string" && cfg.main.length > 0) {
          candidates.push(joinPosix(pkgRoot, cfg.main));
        }
      } catch {}
    }
    for (const ext of MODULE_EXTENSIONS) candidates.push(joinPosix(pkgRoot, `index${ext}`));
    for (const ext of MODULE_EXTENSIONS) candidates.push(joinPosix(pkgRoot, "src", `index${ext}`));
  }
  for (const id of candidates) {
    const source = host.readFile(resolvePosix(id));
    if (source !== undefined) return { id: resolvePosix(id), source };
  }
  return undefined;
}

function collectAmbientPrelude(projectRoot: string, host: ModuleHost): Statement[] {
  const out: Statement[] = [];
  const seen = new Set<string>();

  const loadFile = (id: string) => {
    const rid = resolvePosix(id);
    if (seen.has(rid)) return;
    const source = host.readFile(rid);
    if (source === undefined) return;
    seen.add(rid);
    try {
      const tokens = tokenize(source, { file: rid });
      const ast = parse(tokens, rid);
      for (const stmt of ast.body) {
        if (
          stmt.kind === "AmbientDeclaration" ||
          stmt.kind === "AmbientFunctionDeclaration" ||
          stmt.kind === "AmbientClassDeclaration" ||
          stmt.kind === "InterfaceDeclaration" ||
          stmt.kind === "TypeAliasDeclaration"
        ) {
          out.push(stmt);
        }
      }
    } catch (error) {
      // Surface bad .d.trag/.d.tgs files.
      throw error;
    }
  };

  // types/*.d.trag
  const typesDir = joinPosix(projectRoot, "types");
  const typeEntries = defaultListDir(typesDir);
  if (typeEntries) {
    for (const name of typeEntries.sort()) {
      if (name.endsWith(".d.trag")) loadFile(joinPosix(typesDir, name));
    }
  } else {
    // Probe common names if listing unavailable
    // no-op
  }

  // .trag_modules/<pkg>/*.d.trag
  const modulesDir = joinPosix(projectRoot, ".trag_modules");
  const pkgEntries = defaultListDir(modulesDir);
  if (pkgEntries) {
    for (const pkg of pkgEntries.sort()) {
      const pkgDir = joinPosix(modulesDir, pkg);
      const entries = defaultListDir(pkgDir);
      if (!entries) continue;
      for (const name of entries.sort()) {
        if (name.endsWith(".d.trag")) loadFile(joinPosix(pkgDir, name));
      }
      // also types/ inside package
      const pkgTypes = joinPosix(pkgDir, "types");
      const pkgTypeEntries = defaultListDir(pkgTypes);
      if (pkgTypeEntries) {
        for (const name of pkgTypeEntries.sort()) {
          if (name.endsWith(".d.trag")) loadFile(joinPosix(pkgTypes, name));
        }
      }
    }
  }

  return out;
}

export function compileModuleGraph(
  source: string,
  fileName: string,
  options: ModuleCompileOptions = {},
): CompiledModule {
  const host = options.moduleHost ?? createFileSystemModuleHost();
  const moduleMeta = new Map<
    string,
    {
      fileName: string;
      source: string;
      code: string;
      imports: ModuleGraphImport[];
      sourceMap?: string;
    }
  >();
  const placeholder = isPlaceholderFileName(fileName);
  const entryId = placeholder ? fileName : resolvePosix(fileName);
  const entryDir = placeholder ? "/" : dirnamePosix(entryId);
  const projectRoot = options.projectRoot ?? (placeholder ? "/" : findProjectRoot(entryDir, host));
  const ambientPrelude = placeholder ? [] : collectAmbientPrelude(projectRoot, host);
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
    const graphImports: ModuleGraphImport[] = [];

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
        graphImports.push({ specifier: statement.specifier, targetId: target.id });
        continue;
      }

      const isExternal = !statement.specifier.startsWith(".") && !statement.specifier.startsWith("/");
      if (isExternal) {
        const pkg = resolvePackageModule(statement.specifier, projectRoot, host);
        if (pkg) {
          const target = pkg;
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
          graphImports.push({ specifier: statement.specifier, targetId: target.id });
          continue;
        }
        imports.set(statement, { exports: new Map(), classes: new Map(), external: true });
        graphImports.push({ specifier: statement.specifier });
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
      graphImports.push({ specifier: statement.specifier, targetId });
    }

    let info: SemanticInfo;
    let exports: ModuleExports;
    let classes: ReadonlyMap<string, ClassInfo>;
    try {
      const checked = checkModule(ast, diagnosticName, imports, ambientPrelude);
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
    const wantMap = Boolean(options.sourceMap);
    const genOpts = {
      fileName: diagnosticName,
      sourceMap: wantMap,
      inlineSourceMap: options.inlineSourceMap !== false,
      sourceContent: moduleSource,
      target: options.target,
      style: options.style,
    } as const;
    const generated = wantMap
      ? generateWithSourceMap(ast, info, genOpts)
      : { code: generate(ast, info, genOpts), sourceMap: undefined };
    const result: CompiledModule = {
      code: generated.code,
      ...(generated.sourceMap ? { sourceMap: generated.sourceMap } : {}),
      ast,
      info,
      exports,
      classes,
      warnings,
    };
    moduleMeta.set(id, {
      fileName: diagnosticName,
      source: moduleSource!,
      code: generated.code,
      imports: graphImports,
      sourceMap: generated.sourceMap,
    });
    cache.set(id, result);
    return result;
  };

  const entry = load(entryId, fileName, source);
  const modules: ModuleGraphEntry[] = [];
  for (const [id, mod] of cache) {
    const meta = moduleMeta.get(id);
    if (!meta) continue;
    modules.push({
      id,
      fileName: meta.fileName,
      source: meta.source,
      code: mod.code,
      imports: meta.imports,
      ...(meta.sourceMap ? { sourceMap: meta.sourceMap } : {}),
    });
  }
  return { ...entry, modules, entryId };
}
