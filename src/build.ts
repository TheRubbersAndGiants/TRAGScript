import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import * as sass from "sass";
import { compile } from "./compiler.ts";
import { CompileError, attachSourceLine, formatDiagnostic } from "./diagnostics.ts";
import { hasModuleExtension, stripModuleExtension } from "./modules.ts";

export interface TragConfig {
  inputDir?: string;
  outputDir?: string;
  exclude?: string[];
}

export interface ResolvedBuildSettings {
  cwd: string;
  inputDir: string;
  outputDir?: string;
  exclude: string[];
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
    throw new BuildError(`${prefix}: expected a JSON object`);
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

  return config;
}

export function loadBuildConfig(cwd: string): TragConfig {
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

  const configPath = join(cwd, "trag.config.json");
  if (!existsSync(configPath)) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(configPath, "utf8"));
  } catch (error) {
    throw new BuildError(`cannot parse '${configPath}': ${messageOf(error)}`);
  }

  return parseConfigObject(parsed, configPath);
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
    const defaultAssetsDir = join(cwd, "assets", "trag");
    inputDir = existsSync(defaultAssetsDir) ? defaultAssetsDir : cwd;
  }

  const outputDir =
    config.outputDir !== undefined ? resolve(cwd, config.outputDir) : undefined;

  return {
    cwd,
    inputDir,
    outputDir,
    exclude: config.exclude ?? [],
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
): string {
  if (isStyleExtension(filePath)) {
    if (outputDir === undefined) return `${stripStyleExtension(filePath)}.css`;
    const relativePath = relative(inputDir, filePath);
    return join(outputDir, `${stripStyleExtension(relativePath)}.css`);
  }
  if (outputDir === undefined) {
    return `${stripModuleExtension(filePath) ?? filePath}.js`;
  }
  const relativePath = relative(inputDir, filePath);
  const relJs = `${stripModuleExtension(relativePath) ?? relativePath}.js`;
  return join(outputDir, relJs);
}

export function buildProject(options: {
  cwd: string;
  inputArg?: string;
}): BuildResult {
  const settings = resolveBuildSettings(options.cwd, options.inputArg);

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

  for (const filePath of files) {
    let code: string;
    let sourceForFile = "";
    try {
      sourceForFile = readFileSync(filePath, "utf8");
      if (isStyleExtension(filePath)) {
        code = compileStylesheet(sourceForFile, filePath);
      } else {
        code = compile(stripFrontMatter(sourceForFile), { fileName: filePath, sourceMap: false }).code;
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

    const outputPath = outputPathFor(filePath, settings.inputDir, settings.outputDir);
    try {
      mkdirSync(dirname(outputPath), { recursive: true });
      writeFileSync(outputPath, code, "utf8");
    } catch (error) {
      failed.push(filePath);
      addDiagnostic(`tragc: cannot write '${outputPath}': ${messageOf(error)}`);
      continue;
    }
    compiled.push(outputPath);
  }

  return { settings, compiled, failed, diagnostics };
}
