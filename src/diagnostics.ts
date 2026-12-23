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
    // Accept any candidate within Levenshtein distance 3 (or a close prefix).
    if (distance <= 3 && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      if (bestDistance === 0) break;
    }
  }
  return best;
}

/** Returns a suggestion suffix when a close candidate exists, else "". */
export function suggestionSuffix(name: string, candidates: Iterable<string>): string {
  const suggestion = findClosestMatch(name, candidates);
  return suggestion === undefined
    ? ""
    : `; did you mean '${suggestion}'? (Did you mean '${suggestion}'?)`;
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

// ---------------------------------------------------------------------------
// Runtime stack mapping (V3 source maps)
// ---------------------------------------------------------------------------

const VLQ_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeVlq(segment: string, cursor: { index: number }): number {
  let result = 0;
  let shift = 0;
  while (cursor.index < segment.length) {
    const ch = segment[cursor.index++];
    const value = ch === undefined ? -1 : VLQ_CHARS.indexOf(ch);
    if (value < 0) break;
    const continuation = (value & 32) !== 0;
    result += (value & 31) << shift;
    if (!continuation) break;
    shift += 5;
  }
  const negative = (result & 1) === 1;
  const magnitude = result >> 1;
  return negative ? -magnitude : magnitude;
}

export interface DecodedSourceMapSegment {
  generatedColumn: number;
  sourceIndex: number;
  originalLine: number;
  originalColumn: number;
}

export interface DecodedSourceMap {
  file?: string;
  sources: string[];
  mappings: DecodedSourceMapSegment[][];
}

export function decodeSourceMap(sourceMap: string | Record<string, unknown>): DecodedSourceMap | undefined {
  let parsed: any;
  if (typeof sourceMap === "string") {
    try {
      parsed = JSON.parse(sourceMap);
    } catch {
      return undefined;
    }
  } else {
    parsed = sourceMap;
  }
  if (!parsed || typeof parsed.mappings !== "string") return undefined;
  const lines = parsed.mappings.split(";");
  const decodedLines: DecodedSourceMapSegment[][] = [];
  let sourceIndex = 0;
  let originalLine = 0;
  let originalColumn = 0;
  for (const line of lines) {
    let generatedColumn = 0;
    const segments: DecodedSourceMapSegment[] = [];
    if (line.length > 0) {
      for (const rawSegment of line.split(",")) {
        if (rawSegment.length === 0) continue;
        const cursor = { index: 0 };
        const genDelta = decodeVlq(rawSegment, cursor);
        generatedColumn += genDelta;
        if (cursor.index >= rawSegment.length) {
          segments.push({ generatedColumn, sourceIndex, originalLine, originalColumn });
          continue;
        }
        const sourceDelta = decodeVlq(rawSegment, cursor);
        const lineDelta = decodeVlq(rawSegment, cursor);
        const columnDelta = decodeVlq(rawSegment, cursor);
        sourceIndex += sourceDelta;
        originalLine += lineDelta;
        originalColumn += columnDelta;
        segments.push({ generatedColumn, sourceIndex, originalLine, originalColumn });
      }
    }
    decodedLines.push(segments);
  }
  return {
    file: typeof parsed.file === "string" ? parsed.file : undefined,
    sources: Array.isArray(parsed.sources) ? parsed.sources.map(String) : [],
    mappings: decodedLines,
  };
}

export interface MappedFrame {
  source?: string;
  line: number;
  column: number;
  generatedLine: number;
  generatedColumn: number;
}

export function mapGeneratedPosition(
  sourceMap: string | Record<string, unknown>,
  generatedLine: number,
  generatedColumn: number,
): MappedFrame | undefined {
  const decoded = decodeSourceMap(sourceMap);
  if (!decoded) return undefined;
  const segments = decoded.mappings[Math.max(0, generatedLine - 1)];
  if (!segments || segments.length === 0) return undefined;
  const targetColumn = Math.max(0, generatedColumn - 1);
  let chosen = segments[0]!;
  for (const segment of segments) {
    if (segment.generatedColumn <= targetColumn) chosen = segment;
    else break;
  }
  return {
    source: decoded.sources[chosen.sourceIndex],
    line: chosen.originalLine + 1,
    column: chosen.originalColumn + 1,
    generatedLine,
    generatedColumn,
  };
}

export interface RuntimeModuleSource {
  fileName: string;
  source: string;
  sourceMap?: string;
  generatedFile: string;
}

export interface RuntimeStackOptions {
  fileName: string;
  source: string;
  sourceMap?: string;
  generatedFile?: string;
  /** Additional generated module files with their own source maps. */
  modules?: RuntimeModuleSource[];
}

function normalizeStackPath(path: string): string {
  let normalized = path;
  if (normalized.startsWith("file://")) {
    try {
      normalized = decodeURIComponent(normalized.slice("file://".length));
    } catch {
      normalized = normalized.slice("file://".length);
    }
  }
  return normalized;
}

function isGeneratedFramePath(framePath: string, generatedFile?: string): boolean {
  const normalized = normalizeStackPath(framePath);
  if (generatedFile) {
    const expected = normalizeStackPath(generatedFile);
    if (normalized === expected) return true;
    if (normalized.endsWith(expected) || expected.endsWith(normalized)) return true;
    const frameBase = normalized.split("/").pop() ?? normalized;
    const expectedBase = expected.split("/").pop() ?? expected;
    if (frameBase === expectedBase) return true;
    return false;
  }
  return normalized.endsWith(".mjs") || normalized.endsWith(".js");
}

/** Maps generated JS stack frames back to original TRAGScript source locations. */
export function mapRuntimeStack(stack: string, options: RuntimeStackOptions): string {
  const candidates: RuntimeModuleSource[] = [
    ...(options.modules ?? []),
    ...(options.sourceMap
      ? [
          {
            fileName: options.fileName,
            source: options.source,
            sourceMap: options.sourceMap,
            generatedFile: options.generatedFile ?? "",
          },
        ]
      : []),
  ];
  if (candidates.length === 0) return stack;
  let firstMapped:
    | { frame: MappedFrame; module: RuntimeModuleSource }
    | undefined;
  const framePattern = /((?:file:\/\/)?[^\s()]+):(\d+):(\d+)/g;
  const mappedStack = stack
    .split("\n")
    .map((line) => {
      return line.replace(
        framePattern,
        (match, framePath: string, lineText: string, columnText: string) => {
          const generatedLine = Number(lineText);
          const generatedColumn = Number(columnText);
          for (const moduleInfo of candidates) {
            if (!moduleInfo.sourceMap) continue;
            if (!isGeneratedFramePath(framePath, moduleInfo.generatedFile)) continue;
            const mapped = mapGeneratedPosition(
              moduleInfo.sourceMap,
              generatedLine,
              generatedColumn,
            );
            if (!mapped) continue;
            if (!firstMapped) firstMapped = { frame: mapped, module: moduleInfo };
            return `${moduleInfo.fileName}:${mapped.line}:${mapped.column}`;
          }
          return match;
        },
      );
    })
    .join("\n");
  if (!firstMapped) return mappedStack;
  const { frame, module: mappedModule } = firstMapped;
  const sourceLines = mappedModule.source.split(/\r\n|\n|\r/);
  const sourceLine = sourceLines[frame.line - 1];
  if (sourceLine === undefined) return mappedStack;
  const caretOffset = Math.max(0, frame.column - 1);
  const caretPrefix = sourceLine.slice(0, caretOffset).replace(/[^\t]/g, " ");
  return `${mappedStack}\n\n${mappedModule.fileName}:${frame.line}:${frame.column}: runtime error\n${sourceLine}\n${caretPrefix}^`;
}

export function formatRuntimeError(
  errorText: string,
  options: RuntimeStackOptions,
): string {
  return mapRuntimeStack(errorText, options);
}
