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

/** Classic Levenshtein edit distance between two strings. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let previous: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  let current: number[] = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1]! + 1,
        previous[j]! + 1,
        previous[j - 1]! + cost,
      );
    }
    [previous, current] = [current, previous];
  }
  return previous[b.length]!;
}

/**
 * Finds the closest candidate to `name`, or undefined when nothing is close
 * enough to be a plausible typo correction. Case-only differences always win.
 */
export function findClosestMatch(
  name: string,
  candidates: Iterable<string>,
): string | undefined {
  let best: string | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    if (candidate === name) continue;
    let distance: number;
    if (candidate.toLowerCase() === name.toLowerCase()) {
      distance = 0;
    } else if (
      candidate.toLowerCase().startsWith(name.toLowerCase()) ||
      name.toLowerCase().startsWith(candidate.toLowerCase())
    ) {
      // Prefix relationship: penalize only the length difference.
      distance = Math.abs(candidate.length - name.length);
    } else {
      distance = levenshtein(name, candidate);
    }
    // Keep thresholds tight for short names but forgiving enough for common
    // transposition typos like `nmae` -> `name`.
    const maxLen = Math.max(name.length, candidate.length);
    const threshold = maxLen <= 5 ? 2 : Math.max(2, Math.floor(maxLen / 3));
    if (distance <= threshold && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      if (bestDistance === 0) break;
    }
  }
  return best;
}

/** Returns `; did you mean '...'?` when a close candidate exists, else "". */
export function suggestionSuffix(name: string, candidates: Iterable<string>): string {
  const suggestion = findClosestMatch(name, candidates);
  return suggestion === undefined ? "" : `; did you mean '${suggestion}'?`;
}

export function formatDiagnostic(diagnostic: Diagnostic): string {
  const header = `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}: error: ${diagnostic.message}`;
  if (diagnostic.sourceLine === undefined) return header;
  const sourceLine = diagnostic.sourceLine.replace(/\r$/, "");
  const caretOffset = Math.max(0, diagnostic.column - 1);
  const prefix = sourceLine.slice(0, caretOffset).replace(/[^\t]/g, " ");
  return `${header}\n${sourceLine}\n${prefix}^`;
}

/** Attaches the offending source line (when in range) to a diagnostic. */
export function attachSourceLine(diagnostic: Diagnostic, source: string): Diagnostic {
  if (diagnostic.sourceLine !== undefined) return diagnostic;
  const lines = source.split(/\r\n|\n|\r/);
  const line = lines[diagnostic.line - 1];
  if (line === undefined) return diagnostic;
  return { ...diagnostic, sourceLine: line };
}

export function attachSourceLines(diagnostics: Diagnostic[], source: string): Diagnostic[] {
  return diagnostics.map((diagnostic) => attachSourceLine(diagnostic, source));
}

export function formatDiagnostics(
  diagnostics: Diagnostic[],
  sources?: ReadonlyMap<string, string> | string,
): string {
  const enriched = diagnostics.map((diagnostic) => {
    if (diagnostic.sourceLine !== undefined) return diagnostic;
    if (typeof sources === "string") return attachSourceLine(diagnostic, sources);
    const source = sources?.get(diagnostic.file);
    return source === undefined ? diagnostic : attachSourceLine(diagnostic, source);
  });
  return enriched.map(formatDiagnostic).join("\n");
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
