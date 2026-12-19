#!/usr/bin/env node
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  watch as fsWatch,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildProject, BuildError } from "./build.ts";
import { compile } from "./compiler.ts";
import { CompileError, attachSourceLine, formatDiagnostic } from "./diagnostics.ts";
import { hasModuleExtension, stripModuleExtension } from "./modules.ts";

const VERSION = "0.4.0";

const USAGE = `Usage: tragc <input.trag|input.tragscript> [options]
       tragc build [dir] [--watch]

Options:
  -o, --output <file>  Write generated JavaScript to <file>
  --stdout             Write generated JavaScript to stdout
  --check              Type-check only; do not emit JavaScript
  -h, --help           Show this help
  -V, --version        Show version

Build options:
  [dir]                Input directory (default: ./assets/trag if present, otherwise .)
  -w, --watch          Rebuild .trag and .tragscript files when sources change
  trag.config.json     Optional inputDir, outputDir, and exclude settings
`;

export interface CliIo {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  cwd?: string;
}

function defaultOutputPath(input: string): string {
  const stripped = stripModuleExtension(input);
  return stripped !== undefined ? `${stripped}.js` : `${input}.js`;
}

function writeDiagnostics(diagnostics: string[], stderr: (text: string) => void): void {
  for (const message of diagnostics) {
    stderr(message.endsWith("\n") ? message : `${message}\n`);
  }
}

function runBuildCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let inputArg: string | undefined;
  let watch = false;

  for (const arg of argv) {
    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
        return 0;
      case "-w":
      case "--watch":
        watch = true;
        break;
      default:
        if (arg.startsWith("-")) {
          stderr(`tragc: unknown option '${arg}'\n${USAGE}`);
          return 1;
        }
        if (inputArg !== undefined) {
          stderr(`tragc: multiple build directories are not supported\n${USAGE}`);
          return 1;
        }
        inputArg = arg;
        break;
    }
  }

  let initial;
  try {
    initial = buildProject({ cwd, inputArg });
  } catch (error) {
    if (error instanceof BuildError) {
      stderr(`tragc: ${error.message}\n`);
      return 1;
    }
    throw error;
  }

  writeDiagnostics(initial.diagnostics, stderr);
  if (!watch) return initial.diagnostics.length > 0 ? 1 : 0;

  const inputDir = initial.settings.inputDir;
  stdout(`tragc: watching ${inputDir}\n`);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRebuild = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      try {
        const result = buildProject({ cwd, inputArg });
        writeDiagnostics(result.diagnostics, stderr);
        if (result.diagnostics.length === 0) {
          stdout(`tragc: rebuilt ${result.compiled.length} file(s)\n`);
        }
      } catch (error) {
        if (error instanceof BuildError) {
          stderr(`tragc: ${error.message}\n`);
        } else {
          stderr(`tragc: ${error instanceof Error ? error.message : String(error)}\n`);
        }
      }
    }, 50);
  };

  const watchCallback = (_event: string, filename: string | Buffer | null) => {
    const name = filename === null ? "" : String(filename);
    if (name !== "" && !hasModuleExtension(name)) return;
    scheduleRebuild();
  };

  try {
    fsWatch(inputDir, { recursive: true }, watchCallback);
  } catch {
    fsWatch(inputDir, watchCallback);
  }

  return 0;
}

export function main(argv: string[], io: CliIo = {}): number {
  const stdout = io.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = io.stderr ?? ((text: string) => process.stderr.write(text));
  const cwd = io.cwd ?? process.cwd();

  if (argv[0] === "build") {
    return runBuildCommand(argv.slice(1), stdout, stderr, cwd);
  }

  let input: string | undefined;
  let output: string | undefined;
  let toStdout = false;
  let checkOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;

    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
        return 0;
      case "-V":
      case "--version":
        stdout(`tragc ${VERSION}\n`);
        return 0;
      case "-o":
      case "--output": {
        const next = argv[++i];
        if (!next) {
          stderr(`tragc: option '${arg}' requires a file path\n`);
          return 1;
        }
        output = next;
        break;
      }
      case "--stdout":
        toStdout = true;
        break;
      case "--check":
        checkOnly = true;
        break;
      default:
        if (arg.startsWith("-")) {
          stderr(`tragc: unknown option '${arg}'\n${USAGE}`);
          return 1;
        }
        if (input !== undefined) {
          stderr(`tragc: multiple input files are not supported\n${USAGE}`);
          return 1;
        }
        input = arg;
        break;
    }
  }

  if (!input) {
    stderr(`tragc: missing input file\n${USAGE}`);
    return 1;
  }

  if (toStdout && output) {
    stderr("tragc: '--stdout' cannot be combined with '-o/--output'\n");
    return 1;
  }

  if (checkOnly && (toStdout || output)) {
    stderr("tragc: '--check' cannot be combined with '-o/--output' or '--stdout'\n");
    return 1;
  }

  let source: string;
  try {
    source = readFileSync(input, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`tragc: cannot read '${input}': ${message}\n`);
    return 1;
  }

  let result: ReturnType<typeof compile>;
  try {
    result = compile(source, { fileName: input });
  } catch (error) {
    if (error instanceof CompileError) {
      const enriched = error.diagnostics.map((diagnostic) =>
        diagnostic.file === input ? attachSourceLine(diagnostic, source) : diagnostic,
      );
      stderr(`${enriched.map(formatDiagnostic).join("\n")}\n`);
      return 1;
    }
    throw error;
  }

  if (checkOnly) return 0;

  if (toStdout) {
    stdout(result.code);
    return 0;
  }

  const outputPath = output ?? defaultOutputPath(input);
  try {
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, result.code, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`tragc: cannot write '${outputPath}': ${message}\n`);
    return 1;
  }

  return 0;
}

function isMainModule(): boolean {
  const meta = import.meta as ImportMeta & { main?: boolean };
  if (typeof meta.main === "boolean") return meta.main;
  const entry = process.argv[1];
  if (entry === undefined) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(selfPath);
  } catch {
    return resolve(entry) === resolve(selfPath);
  }
}

if (isMainModule()) {
  process.exitCode = main(process.argv.slice(2));
}
