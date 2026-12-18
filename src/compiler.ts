import type { Program } from "./ast.ts";
import { check, type SemanticInfo } from "./checker.ts";
import { generate } from "./codegen.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";

export interface CompileOptions {
  /** File name used in diagnostics. Defaults to "<input>". */
  fileName?: string;
}

export interface CompileResult {
  code: string;
  ast: Program;
  info: SemanticInfo;
}

/**
 * Compiles TRAGScript source to ES2022 JavaScript.
 * Throws CompileError with one or more diagnostics on lexical, syntax, or type errors.
 */
export function compile(source: string, options: CompileOptions = {}): CompileResult {
  const fileName = options.fileName ?? "<input>";
  const tokens = tokenize(source, { file: fileName });
  const ast = parse(tokens, fileName);
  const info = check(ast, fileName);
  const code = generate(ast, info);
  return { code, ast, info };
}

export function transpile(source: string, options: CompileOptions = {}): string {
  return compile(source, options).code;
}
