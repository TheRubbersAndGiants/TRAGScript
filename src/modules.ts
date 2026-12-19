import { readFileSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import type { ImportDeclaration, Program } from "./ast.ts";
import {
  checkModule,
  type ClassInfo,
  type ModuleExports,
  type ModuleInterface,
  type SemanticInfo,
} from "./checker.ts";
import { generate } from "./codegen.ts";
import { CompileError, attachSourceLine, type Diagnostic } from "./diagnostics.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";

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

export function createFileSystemModuleHost(
  cache: Map<string, string> = new Map(),
): ModuleHost {
  return {
    readFile(path: string): string | undefined {
      const cached = cache.get(path);
      if (cached !== undefined) return cached;
      try {
        const source = readFileSync(path, "utf8");
        cache.set(path, source);
        return source;
      } catch {
        return undefined;
      }
    },
  };
}

export interface CompiledModule extends ModuleInterface {
  code: string;
  ast: Program;
  info: SemanticInfo;
  exports: ModuleExports;
  classes: ReadonlyMap<string, ClassInfo>;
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
  const entryId = placeholder ? fileName : resolve(fileName);
  const entryDir = placeholder ? process.cwd() : dirname(entryId);
  const cache = new Map<string, CompiledModule>();
  const visiting: string[] = [];

  const displayForCycle = (id: string): string => {
    if (placeholder && id === entryId) return basename(fileName) || fileName;
    const rel = relative(entryDir, id).split(sep).join("/");
    return rel === "" ? basename(id) : rel;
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

      const targetId = resolve(dirname(id), statement.specifier);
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

    const result: CompiledModule = {
      code: generate(ast, info),
      ast,
      info,
      exports,
      classes,
    };
    cache.set(id, result);
    return result;
  };

  return load(entryId, fileName, source);
}
