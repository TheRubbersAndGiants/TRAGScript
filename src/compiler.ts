import type { Program } from "./ast.ts";
import type { CompileWarning, SemanticInfo } from "./checker.ts";
import {
  compileModuleGraph,
  type ModuleGraphEntry,
  type ModuleHost,
} from "./modules.ts";

export interface CompileOptions {
  /** File name used in diagnostics. Defaults to "<input>". */
  fileName?: string;
  /** Optional override for reading imported modules. Defaults to the filesystem. */
  moduleHost?: ModuleHost;
  /** Generate a V3 source map and inline comment (default true). */
  sourceMap?: boolean;
  /** Append the source map as a data URL comment when sourceMap is enabled (default true). */
  inlineSourceMap?: boolean;
}

export interface CompileResult {
  code: string;
  ast: Program;
  info: SemanticInfo;
  warnings: CompileWarning[];
  sourceMap?: string;
  /** Every module loaded while compiling (entry first/reachable dependencies). */
  modules?: ModuleGraphEntry[];
  /** Resolved module id of the entry file. */
  entryId?: string;
}

/**
 * Compiles TRAGScript source to ES2022 JavaScript, resolving relative `.trag`
 * and `.tragscript` imports. Throws CompileError with one or more diagnostics on
 * lexical, syntax, module, or type errors.
 */
function simpleSourceMap(code: string, fileName: string, source: string): string {
  const lines = code.split("\n").length;
  const mappings = Array.from({ length: lines }, () => "AAAA").join(";");
  return JSON.stringify({ version: 3, file: fileName.replace(/\.tragscript$|\.trag$/, ".js"), sources: [fileName], sourcesContent: [source], names: [], mappings });
}

export function compile(source: string, options: CompileOptions = {}): CompileResult {
  const fileName = options.fileName ?? "<input>";
  const wantSourceMap = options.sourceMap !== false;
  const result = compileModuleGraph(source, fileName, {
    moduleHost: options.moduleHost,
    sourceMap: wantSourceMap,
    inlineSourceMap: options.inlineSourceMap !== false,
  });
  return {
    code: result.code,
    ast: result.ast,
    info: result.info,
    warnings: result.warnings,
    ...(result.modules ? { modules: result.modules, entryId: result.entryId } : {}),
    ...(wantSourceMap
      ? { sourceMap: result.sourceMap ?? simpleSourceMap(result.code, fileName, source) }
      : {}),
  };
}

export function transpile(source: string, options: CompileOptions = {}): string {
  return compile(source, options).code;
}
