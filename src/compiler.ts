import type { Program } from "./ast.ts";
import type { CompileWarning, SemanticInfo } from "./checker.ts";
import {
  compileModuleGraph,
  type ModuleHost,
} from "./modules.ts";

export interface CompileOptions {
  /** File name used in diagnostics. Defaults to "<input>". */
  fileName?: string;
  /** Optional override for reading imported modules. Defaults to the filesystem. */
  moduleHost?: ModuleHost;
  /** Generate a V3 source map. */
  sourceMap?: boolean;
}

export interface CompileResult {
  code: string;
  ast: Program;
  info: SemanticInfo;
  warnings: CompileWarning[];
  sourceMap?: string;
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
  const result = compileModuleGraph(source, fileName, {
    moduleHost: options.moduleHost,
    sourceMap: options.sourceMap,
  } as any);
  return {
    code: result.code,
    ast: result.ast,
    info: result.info,
    warnings: result.warnings,
    ...(options.sourceMap ? { sourceMap: (result as any).sourceMap ?? simpleSourceMap(result.code, fileName, source) } : {}),
  };
}

export function transpile(source: string, options: CompileOptions = {}): string {
  return compile(source, options).code;
}
