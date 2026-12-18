export type CompilePhase = "lex" | "parse" | "type" | "codegen";

export interface Diagnostic {
  file: string;
  line: number;
  column: number;
  message: string;
  phase: CompilePhase;
  /** Optional source line for richer CLI formatting. */
  sourceLine?: string;
}

export function formatDiagnostic(diagnostic: Diagnostic): string {
  return `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}: error: ${diagnostic.message}`;
}

/**
 * A compilation failure containing one or more diagnostics.
 * Lexer and parser errors throw a single diagnostic; the type checker collects
 * as many diagnostics as it can before throwing.
 */
export class CompileError extends Error {
  readonly diagnostics: Diagnostic[];

  constructor(diagnostics: Diagnostic | Diagnostic[]) {
    const list = Array.isArray(diagnostics) ? diagnostics : [diagnostics];
    super(list.map(formatDiagnostic).join("\n"));
    this.name = "CompileError";
    this.diagnostics = list;
  }
}
