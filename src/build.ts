import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { writeFileSafe } from "./fs-safe.ts";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import * as sass from "sass";
import { compile, type CompileTarget, type CompileStyle } from "./compiler.ts";
import { CompileError, attachSourceLine, formatDiagnostic } from "./diagnostics.ts";
import { hasModuleExtension, rewriteGraphImports, stripModuleExtension } from "./modules.ts";
import { outputExtensionForTarget } from "./codegen.ts";

export type TragTarget =
  | "es2022"
  | "es2023"
  | "es2024"
  | "es2025"
  | "es2026"
  | "ts"
  | "ts7.1.2"
  | "as"
  | "as3"
  | "as2";
export type TragStyle = "expanded" | "compressed" | "baremin";
export type TragIntegrityAlgorithm = "sha256" | "sha384" | "sha512";
export type TragIntegrity = false | TragIntegrityAlgorithm | TragIntegrityAlgorithm[];

export interface TragConfig {
  inputDir?: string;
  outputDir?: string;
  exclude?: string[];
  target?: TragTarget;
  style?: TragStyle;
  main?: string;
  dependencies?: Record<string, string>;
  integrity?: TragIntegrity;
  sourceMap?: boolean;
}

export interface ResolvedBuildSettings {
  cwd: string;
  inputDir: string;
  outputDir?: string;
  exclude: string[];
  target: TragTarget;
  style: TragStyle;
  main?: string;
  dependencies: Record<string, string>;
  integrity: TragIntegrity;
  sourceMap: boolean;
}

export interface BuildResult {
  settings: ResolvedBuildSettings;
  compiled: string[];
  failed: string[];
  diagnostics: string[];
}

export class BuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BuildError";
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const VALID_TARGETS = new Set<string>([
  "es2022", "es2023", "es2024", "es2025", "es2026",
  "ts", "ts7.1.2", "as", "as3", "as2",
]);
const VALID_STYLES = new Set<string>(["expanded", "compressed", "baremin"]);

function parseConfigObject(
  parsed: unknown,
  configPath: string,
  fieldName?: string,
): TragConfig {
  const prefix =
    fieldName !== undefined
      ? `invalid config '${configPath}' field '${fieldName}'`
      : `invalid config '${configPath}'`;

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new BuildError(`${prefix}: expected an object`);
  }

  const record = parsed as Record<string, unknown>;
  const config: TragConfig = {};

  if (record.inputDir !== undefined) {
    if (typeof record.inputDir !== "string" || record.inputDir.length === 0) {
      throw new BuildError(`${prefix}: 'inputDir' must be a non-empty string`);
    }
    config.inputDir = record.inputDir;
  }

  if (record.outputDir !== undefined) {
    if (typeof record.outputDir !== "string" || record.outputDir.length === 0) {
      throw new BuildError(`${prefix}: 'outputDir' must be a non-empty string`);
    }
    config.outputDir = record.outputDir;
  }

  if (record.exclude !== undefined) {
    if (
      !Array.isArray(record.exclude) ||
      record.exclude.some((entry) => typeof entry !== "string")
    ) {
      throw new BuildError(`${prefix}: 'exclude' must be an array of strings`);
    }
    config.exclude = record.exclude as string[];
  }

  if (record.target !== undefined) {
    if (typeof record.target !== "string" || !VALID_TARGETS.has(record.target)) {
      throw new BuildError(`${prefix}: 'target' must be one of ${[...VALID_TARGETS].join(", ")}`);
    }
    config.target = record.target as TragTarget;
  }

  if (record.style !== undefined) {
    if (typeof record.style !== "string" || !VALID_STYLES.has(record.style)) {
      throw new BuildError(`${prefix}: 'style' must be one of ${[...VALID_STYLES].join(", ")}`);
    }
    config.style = record.style as TragStyle;
  }

  if (record.main !== undefined) {
    if (typeof record.main !== "string" || record.main.length === 0) {
      throw new BuildError(`${prefix}: 'main' must be a non-empty string`);
    }
    config.main = record.main;
  }

  if (record.dependencies !== undefined) {
    if (
      record.dependencies === null ||
      typeof record.dependencies !== "object" ||
      Array.isArray(record.dependencies) ||
      Object.values(record.dependencies as Record<string, unknown>).some((v) => typeof v !== "string")
    ) {
      throw new BuildError(`${prefix}: 'dependencies' must be an object of string values`);
    }
    config.dependencies = record.dependencies as Record<string, string>;
  }

  if (record.integrity !== undefined) {
    const valid = new Set(["sha256", "sha384", "sha512"]);
    const v = record.integrity;
    if (v === false) {
      config.integrity = false;
    } else if (typeof v === "string") {
      if (!valid.has(v)) {
        throw new BuildError(`${prefix}: 'integrity' must be false, "sha256", "sha384", "sha512", or an array of those`);
      }
      config.integrity = v as "sha256" | "sha384" | "sha512";
    } else if (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string" && valid.has(x))) {
      // dedupe while preserving order
      const seen = new Set<string>();
      const arr: ("sha256"|"sha384"|"sha512")[] = [];
      for (const x of v as string[]) {
        if (!seen.has(x)) { seen.add(x); arr.push(x as any); }
      }
      config.integrity = arr;
    } else {
      throw new BuildError(`${prefix}: 'integrity' must be false, "sha256", "sha384", "sha512", or an array of those`);
    }
  }

  if (record.sourceMap !== undefined) {
    if (typeof record.sourceMap !== "boolean") {
      throw new BuildError(`${prefix}: 'sourceMap' must be a boolean`);
    }
    config.sourceMap = record.sourceMap;
  }

  return config;
}

function stripConfigComments(source: string): string {
  let out = "";
  let inString: string | null = null;
  let escaped = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (inString) {
      out += ch;
      if (escaped) { escaped = false; continue; }
      if (ch === "\\") { escaped = true; continue; }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    if (ch === "#") {
      while (i < source.length && source[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

function parseLooseValue(raw: string): unknown {
  const trimmed = raw.trim().replace(/,+\s*$/, "").trim();
  if (trimmed === "") return "";
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    try { return JSON.parse(trimmed.startsWith("'") ? '"' + trimmed.slice(1, -1).replace(/\\'/g, "'").replace(/"/g, '\\"') + '"' : trimmed); } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (/^-?(?:\d+\.?\d*|\d*\.?\d+)$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    // Try JSON-ish parse by quoting bare keys.
    const jsonish = trimmed
      .replace(/([,{]\s*)([A-Za-z_$][A-Za-z0-9_$-]*)(\s*:)/g, '$1"$2"$3')
      .replace(/,\s*([}\]])/g, "$1");
    try { return JSON.parse(jsonish); } catch {
      // fall through
    }
  }
  // bare identifier/string value
  return trimmed;
}

/** Parses clean JSON-inspired trag config text (bare key:value or { ... }). */
export function parseTragConfigText(source: string, configPath: string): TragConfig {
  const stripped = stripConfigComments(source).trim();
  if (stripped.length === 0) return {};

  // Try strict JSON first.
  try {
    return parseConfigObject(JSON.parse(stripped), configPath);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }

  // Try JSON-ish object form by quoting bare keys and removing trailing commas.
  const jsonish = stripped
    .replace(/([,{]\s*)([A-Za-z_$][A-Za-z0-9_$-]*)(\s*:)/g, '$1"$2"$3')
    .replace(/,\s*([}\]])/g, "$1");
  try {
    return parseConfigObject(JSON.parse(jsonish), configPath);
  } catch {
    // fall through to line form
  }

  // Bare top-level key: value lines.
  const record: Record<string, unknown> = {};
  const lines = stripped.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!.trim();
    if (!line || line === "{" || line === "}") continue;
    line = line.replace(/,+\s*$/, "");
    if (!line) continue;
    const m = /^([A-Za-z_$][A-Za-z0-9_$-]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*:\s*(.*)$/.exec(line);
    if (!m) {
      throw new BuildError(`invalid config '${configPath}': cannot parse line ${i + 1}: ${lines[i]!.trim()}`);
    }
    let key = m[1]!;
    if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
      key = key.slice(1, -1);
    }
    const rawValue = m[2]!.trim();
    // Handle multiline object/array values naively by consuming until braces balance.
    if ((rawValue.startsWith("{") && !rawValue.endsWith("}")) || (rawValue.startsWith("[") && !rawValue.endsWith("]"))) {
      let combined = rawValue;
      let depth = 0;
      for (const ch of rawValue) { if (ch === "{" || ch === "[") depth++; else if (ch === "}" || ch === "]") depth--; }
      while (depth > 0 && i + 1 < lines.length) {
        i++;
        const next = lines[i]!.trim();
        combined += "\n" + next;
        for (const ch of stripConfigComments(next)) { if (ch === "{" || ch === "[") depth++; else if (ch === "}" || ch === "]") depth--; }
      }
      record[key] = parseLooseValue(combined);
    } else {
      record[key] = parseLooseValue(rawValue);
    }
  }
  return parseConfigObject(record, configPath);
}

export function loadBuildConfig(cwd: string): TragConfig {
  // Priority: trag.config.tgs, trag.config.trag, trag.config.json, package.json (trag/tragscript)
  for (const name of ["trag.config.tgs", "trag.config.trag"]) {
    const configPath = join(cwd, name);
    if (!existsSync(configPath)) continue;
    try {
      return parseTragConfigText(readFileSync(configPath, "utf8"), configPath);
    } catch (error) {
      if (error instanceof BuildError) throw error;
      throw new BuildError(`cannot parse '${configPath}': ${messageOf(error)}`);
    }
  }

  const configPath = join(cwd, "trag.config.json");
  if (existsSync(configPath)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(configPath, "utf8"));
    } catch (error) {
      throw new BuildError(`cannot parse '${configPath}': ${messageOf(error)}`);
    }
    return parseConfigObject(parsed, configPath);
  }

  const packagePath = join(cwd, "package.json");
  if (existsSync(packagePath)) {
    let pkg: unknown;
    try {
      pkg = JSON.parse(readFileSync(packagePath, "utf8"));
    } catch (error) {
      throw new BuildError(`cannot parse '${packagePath}': ${messageOf(error)}`);
    }
    if (pkg !== null && typeof pkg === "object" && !Array.isArray(pkg)) {
      const record = pkg as Record<string, unknown>;
      const fieldName = Object.hasOwn(record, "trag")
        ? "trag"
        : Object.hasOwn(record, "tragscript")
          ? "tragscript"
          : undefined;
      if (fieldName !== undefined) {
        return parseConfigObject(record[fieldName], packagePath, fieldName);
      }
    }
  }

  return {};
}

/** Strips Jekyll front matter (`--- ... ---`) from the start of a file. */
export function stripFrontMatter(source: string): string {
  const match =
    /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(
      source,
    );
  return match ? source.slice(match[0].length) : source;
}

export function isStyleExtension(fileName: string): boolean {
  return fileName.endsWith(".scss") || fileName.endsWith(".sass");
}

/** Compiles SCSS/Sass to CSS using Dart Sass. */
export function compileStylesheet(source: string, filePath: string): string {
  const syntax = filePath.endsWith(".sass") ? "indented" : "scss";
  const result = sass.compileString(stripFrontMatter(source), {
    syntax,
    url: pathToFileURL(resolve(filePath)),
  });
  return result.css;
}

export function resolveBuildSettings(
  cwd: string,
  inputArg?: string,
): ResolvedBuildSettings {
  const config = loadBuildConfig(cwd);
  let inputDir: string;

  if (inputArg !== undefined) {
    inputDir = resolve(cwd, inputArg);
  } else if (config.inputDir !== undefined) {
    inputDir = resolve(cwd, config.inputDir);
  } else {
    // Prefer src/ for lav-init projects, then assets/trag, then cwd.
    const defaultSrcDir = join(cwd, "src");
    const defaultAssetsDir = join(cwd, "assets", "trag");
    if (existsSync(defaultSrcDir)) inputDir = defaultSrcDir;
    else if (existsSync(defaultAssetsDir)) inputDir = defaultAssetsDir;
    else inputDir = cwd;
  }

  const outputDir =
    config.outputDir !== undefined ? resolve(cwd, config.outputDir) : undefined;

  return {
    cwd,
    inputDir,
    outputDir,
    exclude: config.exclude ?? [],
    target: config.target ?? "es2022",
    style: config.style ?? "expanded",
    ...(config.main !== undefined ? { main: config.main } : {}),
    dependencies: config.dependencies ?? {},
    integrity: config.integrity ?? false,
    sourceMap: config.sourceMap ?? true,
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        i++;
        if (pattern[i + 1] === "/") {
          i++;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += escapeRegExp(ch);
    }
  }
  return new RegExp(`^${source}$`);
}

function normalizePattern(pattern: string): string {
  let normalized = pattern.replace(/\\/g, "/").trim();
  while (normalized.startsWith("./")) normalized = normalized.slice(2);
  while (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function isExcluded(relativePath: string, patterns: string[]): boolean {
  const normalizedPath = relativePath.split(sep).join("/").replace(/^\.\//, "");
  if (normalizedPath.length === 0) return false;

  for (const rawPattern of patterns) {
    const pattern = normalizePattern(rawPattern);
    if (pattern.length === 0) continue;

    if (/[*?[]/.test(pattern)) {
      if (globToRegExp(pattern).test(normalizedPath)) return true;
      // A directory pattern such as "vendor/**" should also match a directory
      // probe with a trailing slash during recursion.
      if (normalizedPath.endsWith("/") && globToRegExp(pattern).test(normalizedPath.slice(0, -1))) {
        return true;
      }
      continue;
    }

    if (pattern.includes("/")) {
      if (normalizedPath === pattern) return true;
      if (normalizedPath.startsWith(`${pattern}/`)) return true;
      if (normalizedPath.endsWith("/") && normalizedPath.slice(0, -1) === pattern) {
        return true;
      }
    } else if (normalizedPath.split("/").includes(pattern)) {
      return true;
    }
  }

  return false;
}

function collectTragFiles(
  inputDir: string,
  exclude: string[],
  outputDir?: string,
): string[] {
  const files: string[] = [];

  const walk = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const relPath = relative(inputDir, fullPath).split(sep).join("/");

      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        if (outputDir !== undefined && resolve(fullPath) === resolve(outputDir)) {
          continue;
        }
        if (
          isExcluded(relPath, exclude) ||
          isExcluded(`${relPath}/`, exclude)
        ) {
          continue;
        }
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (!hasModuleExtension(entry.name) && !isStyleExtension(entry.name)) continue;
      if (isExcluded(relPath, exclude)) continue;
      files.push(fullPath);
    }
  };

  walk(inputDir);
  return files;
}

function stripStyleExtension(path: string): string {
  if (path.endsWith(".scss")) return path.slice(0, -".scss".length);
  if (path.endsWith(".sass")) return path.slice(0, -".sass".length);
  return path;
}

function outputPathFor(
  filePath: string,
  inputDir: string,
  outputDir?: string,
  target: CompileTarget = "es2022",
): string {
  if (isStyleExtension(filePath)) {
    if (outputDir === undefined) return `${stripStyleExtension(filePath)}.css`;
    const relativePath = relative(inputDir, filePath);
    return join(outputDir, `${stripStyleExtension(relativePath)}.css`);
  }
  const ext = outputExtensionForTarget(target);
  if (outputDir === undefined) {
    return `${stripModuleExtension(filePath) ?? filePath}${ext}`;
  }
  const relativePath = relative(inputDir, filePath);
  const relJs = `${stripModuleExtension(relativePath) ?? relativePath}${ext}`;
  return join(outputDir, relJs);
}

function moduleOutputPath(
  moduleFileName: string,
  entryFilePath: string,
  entryOutputPath: string,
  settings: ResolvedBuildSettings,
): string {
  const resolvedMod = resolve(moduleFileName);
  const resolvedEntry = resolve(entryFilePath);
  if (resolvedMod === resolvedEntry) return entryOutputPath;
  const ext = outputExtensionForTarget(settings.target);

  const inputDirPrefix = settings.inputDir.endsWith(sep)
    ? settings.inputDir
    : settings.inputDir + sep;
  if (resolvedMod === settings.inputDir || resolvedMod.startsWith(inputDirPrefix)) {
    return outputPathFor(resolvedMod, settings.inputDir, settings.outputDir, settings.target);
  }

  const marker = `${sep}.trag_modules${sep}`;
  const idx = resolvedMod.lastIndexOf(marker);
  if (idx !== -1) {
    const relFromModules = resolvedMod.slice(idx + 1); // ".trag_modules/..."
    const relJs = relFromModules
      .replace(/\.tragscript$/, ext)
      .replace(/\.tgs$/, ext)
      .replace(/\.trag$/, ext);
    if (settings.outputDir) return join(settings.outputDir, relJs);
    return join(resolvedMod.slice(0, idx), relJs);
  }

  if (settings.outputDir) {
    const rel = relative(settings.inputDir, resolvedMod);
    const relJs = `${stripModuleExtension(rel) ?? rel}${ext}`;
    return join(settings.outputDir, relJs);
  }
  return `${stripModuleExtension(resolvedMod) ?? resolvedMod}${ext}`;
}

function normalizeIntegrityAlgorithms(integrity: TragIntegrity | undefined): TragIntegrityAlgorithm[] {
  if (!integrity) return [];
  const arr = Array.isArray(integrity) ? integrity : [integrity];
  const seen = new Set<string>();
  const out: TragIntegrityAlgorithm[] = [];
  for (const a of arr) {
    if ((a === "sha256" || a === "sha384" || a === "sha512") && !seen.has(a)) {
      seen.add(a);
      out.push(a);
    }
  }
  return out;
}

function computeIntegrityRecord(
  content: Uint8Array,
  algorithms: TragIntegrityAlgorithm[],
): { bytes: number; hex: Partial<Record<TragIntegrityAlgorithm, string>>; sri: string } {
  const hex: Partial<Record<TragIntegrityAlgorithm, string>> = {};
  const sriParts: string[] = [];
  for (const algo of algorithms) {
    const h = createHash(algo).update(content);
    hex[algo] = h.digest("hex");
    const b64 = createHash(algo).update(content).digest("base64");
    sriParts.push(`${algo}-${b64}`);
  }
  return { bytes: content.byteLength, hex, sri: sriParts.join(" ") };
}

export interface BuildProjectOptions {
  cwd: string;
  inputArg?: string;
  sourceMap?: boolean;
  integrity?: TragIntegrity;
}

export function buildProject(options: BuildProjectOptions): BuildResult {
  const settings = resolveBuildSettings(options.cwd, options.inputArg);
  if (options.sourceMap !== undefined) settings.sourceMap = options.sourceMap;
  if (options.integrity !== undefined) settings.integrity = options.integrity;
  const integrityAlgorithms = normalizeIntegrityAlgorithms(settings.integrity);

  if (!existsSync(settings.inputDir)) {
    throw new BuildError(
      `cannot read directory '${settings.inputDir}': no such file or directory`,
    );
  }
  let isDirectory = false;
  try {
    isDirectory = statSync(settings.inputDir).isDirectory();
  } catch (error) {
    throw new BuildError(
      `cannot read directory '${settings.inputDir}': ${messageOf(error)}`,
    );
  }
  if (!isDirectory) {
    throw new BuildError(`cannot read directory '${settings.inputDir}': not a directory`);
  }

  let files: string[];
  try {
    files = collectTragFiles(
      settings.inputDir,
      settings.exclude,
      settings.outputDir,
    );
  } catch (error) {
    throw new BuildError(
      `cannot read directory '${settings.inputDir}': ${messageOf(error)}`,
    );
  }

  const compiled: string[] = [];
  const failed: string[] = [];
  const diagnostics: string[] = [];
  const seenDiagnostics = new Set<string>();
  const addDiagnostic = (message: string): void => {
    if (seenDiagnostics.has(message)) return;
    seenDiagnostics.add(message);
    diagnostics.push(message);
  };

  const emittedOutputs = new Set<string>();
  const manifest: Record<string, { bytes: number; hex: Partial<Record<TragIntegrityAlgorithm, string>>; sri: string }> = {};

  const recordEmitted = (outPath: string, content: string): void => {
    const key = settings.outputDir
      ? relative(settings.outputDir, outPath).split(sep).join("/")
      : relative(settings.inputDir, outPath).split(sep).join("/");
    if (integrityAlgorithms.length > 0) {
      manifest[key] = computeIntegrityRecord(Buffer.from(content, "utf8"), integrityAlgorithms);
    }
  };

  for (const filePath of files) {
    let sourceForFile = "";
    try {
      sourceForFile = readFileSync(filePath, "utf8");

      if (isStyleExtension(filePath)) {
        const code = compileStylesheet(sourceForFile, filePath);
        const outputPath = outputPathFor(filePath, settings.inputDir, settings.outputDir);
        mkdirSync(dirname(outputPath), { recursive: true });
        writeFileSafe(outputPath, code);
        if (!emittedOutputs.has(outputPath)) {
          emittedOutputs.add(outputPath);
          compiled.push(outputPath);
          recordEmitted(outputPath, code);
        }
        continue;
      }

      const result = compile(stripFrontMatter(sourceForFile), {
        fileName: filePath,
        sourceMap: settings.sourceMap,
        inlineSourceMap: false,
        target: settings.target,
        style: settings.style,
      });
      const graph = result.modules ?? [];
      const entryOutput = outputPathFor(filePath, settings.inputDir, settings.outputDir, settings.target);
      const outputById = new Map<string, string>();
      const libraryModuleIds = new Set<string>();
      for (const mod of graph) {
        outputById.set(
          mod.id,
          moduleOutputPath(mod.fileName, filePath, entryOutput, settings),
        );
        for (const imp of mod.imports) {
          if (imp.targetId && imp.specifier.startsWith("trag/")) {
            libraryModuleIds.add(imp.targetId);
          }
        }
      }

      for (const mod of graph) {
        if (libraryModuleIds.has(mod.id)) continue;
        const outPath = outputById.get(mod.id);
        if (!outPath) continue;
        let rewritten = rewriteGraphImports(
          mod.code,
          mod.imports,
          outPath,
          (id) => outputById.get(id),
          { rewriteLibraryImports: false, target: settings.target },
        );
        if (settings.sourceMap && mod.sourceMap) {
          const mapPath = outPath + ".map";
          const mapName = mapPath.split("/").pop()!.split("\\").pop()!;
          // Avoid duplicating if already present
          if (!/\/\/# sourceMappingURL=/.test(rewritten)) {
            rewritten = rewritten.replace(/\s*$/, "") + "\n//# sourceMappingURL=" + mapName + "\n";
          }
          mkdirSync(dirname(mapPath), { recursive: true });
          writeFileSafe(mapPath, mod.sourceMap);
          // Source maps are not listed in manifest per spec? spec says "for every emitted project file (.js, .ts, .as, .css)"
          // so .map files are not included.
        }
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSafe(outPath, rewritten);
        if (!emittedOutputs.has(outPath)) {
          emittedOutputs.add(outPath);
          compiled.push(outPath);
          recordEmitted(outPath, rewritten);
        }
      }
    } catch (error) {
      failed.push(filePath);
      if (error instanceof CompileError) {
        const enriched = error.diagnostics.map((diagnostic) =>
          diagnostic.file === filePath
            ? attachSourceLine(diagnostic, stripFrontMatter(sourceForFile))
            : diagnostic,
        );
        addDiagnostic(enriched.map(formatDiagnostic).join("\n"));
      } else {
        addDiagnostic(
          `tragc: cannot compile '${filePath}': ${messageOf(error)}`,
        );
      }
      continue;
    }
  }

  if (integrityAlgorithms.length > 0) {
    const outDir = settings.outputDir ?? settings.inputDir;
    const manifestPath = join(outDir, "trag.manifest.json");
    mkdirSync(dirname(manifestPath), { recursive: true });
    // Sort keys for determinism
    const sorted: typeof manifest = {};
    for (const k of Object.keys(manifest).sort()) sorted[k] = manifest[k]!;
    writeFileSafe(manifestPath, JSON.stringify(sorted, null, 2) + "\n");
  }

  return { settings, compiled, failed, diagnostics };
}
