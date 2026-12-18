import type { Program } from "./ast.ts";
import type { SemanticInfo } from "./checker.ts";
import {
  compileModuleGraph,
  type ModuleHost,
} from "./modules.ts";

export interface CompileOptions {
  /** File name used in diagnostics. Defaults to "<input>". */
  fileName?: string;
  /** Optional override for reading imported modules. Defaults to the filesystem. */
  moduleHost?: ModuleHost;
}

export interface CompileResult {
  code: string;
  ast: Program;
  info: SemanticInfo;
}

/**
 * Compiles TRAGScript source to ES2022 JavaScript, resolving relative `.trag`
 * and `.tragscript` imports. Throws CompileError with one or more diagnostics on
 * lexical, syntax, module, or type errors.
 */
export function compile(source: string, options: CompileOptions = {}): CompileResult {
  const fileName = options.fileName ?? "<input>";
  const result = compileModuleGraph(source, fileName, {
    moduleHost: options.moduleHost,
  });
  return { code: result.code, ast: result.ast, info: result.info };
}

export function transpile(source: string, options: CompileOptions = {}): string {
  return compile(source, options).code;
}
