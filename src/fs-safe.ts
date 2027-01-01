import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { basename, dirname, join } from "node:path";

type PathLike = Pick<typeof path, "dirname" | "basename" | "join">;

export class FileWriteConflictError extends Error {
  constructor(filePath: string) {
    super(
      `Refusing to overwrite '${filePath}' because it changed on disk since it was read. ` +
      `Re-read the file and re-apply your changes.`
    );
    this.name = "FileWriteConflictError";
  }
}

function formatWriteError(filePath: string, error: unknown): string {
  const err = error as NodeJS.ErrnoException | undefined;
  const code = err?.code ? ` [${err.code}]` : "";
  const detail = err?.message ?? String(error);
  return `Failed to write '${filePath}'${code}: ${detail}`;
}

function assertNotModified(filePath: string, expectedMtimeMs?: number): void {
  if (expectedMtimeMs === undefined) return;
  let stat;
  try {
    stat = statSync(filePath);
  } catch (error) {
    const err = error as NodeJS.ErrnoException;
    if (err?.code === "ENOENT") {
      // File was removed after we read it; treat as a conflict only when caller expected an existing file.
      throw new FileWriteConflictError(filePath);
    }
    throw new Error(formatWriteError(filePath, error));
  }
  // Allow small float jitter by comparing with a tiny epsilon.
  if (Math.abs(stat.mtimeMs - expectedMtimeMs) > 0.0001) {
    throw new FileWriteConflictError(filePath);
  }
}

/** Builds a temp sibling path for atomic writes, using only the target basename. */
export function makeTempFilePath(filePath: string, pathImpl: PathLike = path): string {
  const dir = pathImpl.dirname(filePath);
  const base = pathImpl.basename(filePath) || "file";
  const rand = Math.random().toString(16).slice(2);
  return pathImpl.join(dir, `.tmp-${process.pid}-${Date.now()}-${rand}-${base}`);
}

/**
 * Atomically writes a file (temp sibling + rename) and optionally refuses to
 * overwrite when the target was modified since it was read.
 */
export function writeFileSafe(filePath: string, content: string, expectedMtimeMs?: number): void {
  const dir = dirname(filePath);
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    throw new Error(formatWriteError(filePath, error));
  }

  assertNotModified(filePath, expectedMtimeMs);

  const tmp = makeTempFilePath(filePath);

  try {
    writeFileSync(tmp, content, "utf8");
    // Re-check right before the atomic swap to narrow the race window.
    assertNotModified(filePath, expectedMtimeMs);
    renameSync(tmp, filePath);
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* ignore cleanup errors */ }
    if (error instanceof FileWriteConflictError) throw error;
    throw new Error(formatWriteError(filePath, error));
  }
}

/** Reads a file and returns content + mtimeMs for later conflict-checked writes. */
export function readFileWithMtime(filePath: string): { content: string; mtimeMs: number } {
  const content = readFileSync(filePath, "utf8");
  const stat = statSync(filePath);
  return { content, mtimeMs: stat.mtimeMs };
}
