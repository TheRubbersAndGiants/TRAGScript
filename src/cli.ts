#!/usr/bin/env node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  watch as fsWatch,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildProject,
  BuildError,
  isStyleExtension,
  stripFrontMatter,
} from "./build.ts";
import { compile, type CompileResult } from "./compiler.ts";
import { CompileError, attachSourceLine, formatDiagnostic } from "./diagnostics.ts";
import { hasModuleExtension, stripModuleExtension } from "./modules.ts";

const VERSION = "0.5.0";

const USAGE = `Usage: tragc <input.trag|input.tragscript> [options]
       tragc build [dir]
       tragc serve [dir] [--port <number>]
       tragc run <file.trag|file.tragscript>

Options:
  -o, --output <file>  Write generated JavaScript to <file>
  --stdout             Write generated JavaScript to stdout
  --check              Type-check only; do not emit JavaScript
  -h, --help           Show this help
  -V, --version        Show version

Build options:
  [dir]                Input directory (default: ./assets/trag if present, otherwise .)
  package.json         Optional "trag" / "tragscript" config, or trag.config.json

Serve options:
  [dir]                Directory to serve (default: ./assets/trag if present, otherwise .)
  -p, --port <number>  Port to listen on (default: 3000)
  Compiles .trag/.tragscript to .js and .scss/.sass to .css, strips front matter,
  and injects a live-reload client into HTML pages.

Run options:
  <file>               Compile to a temporary .mjs module and run it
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

function formatWarning(
  file: string,
  warning: CompileResult["warnings"][number],
): string {
  return `${file}:${warning.line}:${warning.column}: warning: ${warning.message}`;
}

function writeWarnings(
  file: string,
  warnings: CompileResult["warnings"],
  stderr: (text: string) => void,
): void {
  for (const warning of warnings) {
    stderr(`${formatWarning(file, warning)}\n`);
  }
}

function compileFileSource(
  input: string,
  source: string,
  stderr: (text: string) => void,
): { result?: CompileResult; ok: boolean } {
  const cleaned = stripFrontMatter(source);
  try {
    const result = compile(cleaned, { fileName: input });
    writeWarnings(input, result.warnings, stderr);
    return { result, ok: true };
  } catch (error) {
    if (error instanceof CompileError) {
      const enriched = error.diagnostics.map((diagnostic) =>
        diagnostic.file === input
          ? attachSourceLine(diagnostic, cleaned)
          : diagnostic,
      );
      stderr(`${enriched.map(formatDiagnostic).join("\n")}\n`);
      return { ok: false };
    }
    throw error;
  }
}

function runBuildCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let inputArg: string | undefined;

  for (const arg of argv) {
    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
        return 0;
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

  let result;
  try {
    result = buildProject({ cwd, inputArg });
  } catch (error) {
    if (error instanceof BuildError) {
      stderr(`tragc: ${error.message}\n`);
      return 1;
    }
    throw error;
  }

  writeDiagnostics(result.diagnostics, stderr);
  return result.diagnostics.length > 0 ? 1 : 0;
}

const LIVE_RELOAD_PATHS = new Set([
  "/__tragc/reload",
  "/__tragc_live_reload",
  "/__trag_reload",
]);

const LIVE_RELOAD_SCRIPT =
  '<script>(()=>{try{const es=new EventSource("/__tragc/reload");' +
  'es.onmessage=(event)=>{if(event.data==="reload")location.reload();};}' +
  "catch(_error){}})();</script>";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
};

function injectLiveReload(html: string): string {
  const bodyClose = /<\/body\s*>/i;
  if (bodyClose.test(html)) {
    return html.replace(bodyClose, (match) => `${LIVE_RELOAD_SCRIPT}${match}`);
  }
  const htmlClose = /<\/html\s*>/i;
  if (htmlClose.test(html)) {
    return html.replace(htmlClose, (match) => `${LIVE_RELOAD_SCRIPT}${match}`);
  }
  return `${html}${LIVE_RELOAD_SCRIPT}`;
}

function serveDirectory(
  root: string,
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let port = 3000;
  let inputArg: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
        return 0;
      case "-p":
      case "--port": {
        const next = argv[++i];
        if (!next || !/^\d+$/.test(next)) {
          stderr(`tragc: option '${arg}' requires a port number\n`);
          return 1;
        }
        port = Number(next);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          stderr(`tragc: invalid port '${next}'\n`);
          return 1;
        }
        break;
      }
      default:
        if (arg.startsWith("--port=")) {
          const value = arg.slice("--port=".length);
          if (!/^\d+$/.test(value)) {
            stderr(`tragc: option '--port' requires a port number\n`);
            return 1;
          }
          port = Number(value);
          if (!Number.isInteger(port) || port < 0 || port > 65535) {
            stderr(`tragc: invalid port '${value}'\n`);
            return 1;
          }
          break;
        }
        if (arg.startsWith("-")) {
          stderr(`tragc: unknown option '${arg}'\n${USAGE}`);
          return 1;
        }
        if (inputArg !== undefined) {
          stderr(`tragc: multiple serve directories are not supported\n${USAGE}`);
          return 1;
        }
        inputArg = arg;
        break;
    }
  }

  let build;
  try {
    build = buildProject({ cwd, inputArg });
    writeDiagnostics(build.diagnostics, stderr);
  } catch (error) {
    if (error instanceof BuildError) {
      stderr(`tragc: ${error.message}\n`);
      return 1;
    }
    throw error;
  }

  const serveRoot = build.settings.inputDir;
  void root;
  const reloadClients = new Set<ServerResponse>();
  const broadcastReload = (): void => {
    for (const client of reloadClients) {
      try {
        client.write("data: reload\n\n");
      } catch {
        reloadClients.delete(client);
      }
    }
  };

  const server = createServer((request, response) => {
    const requestUrl = request.url ?? "/";
    let pathname = requestUrl.split("?")[0] ?? "/";
    try {
      pathname = decodeURIComponent(pathname);
    } catch {
      response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Bad request");
      return;
    }

    if (LIVE_RELOAD_PATHS.has(pathname)) {
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
      });
      response.write(": connected\n\n");
      if (request.method === "HEAD") {
        response.end();
        return;
      }
      reloadClients.add(response);
      request.on("close", () => {
        reloadClients.delete(response);
      });
      return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Method not allowed");
      return;
    }

    const relativePath = pathname.replace(/^\/+/, "");
    const candidate = resolve(serveRoot, relativePath || "index.html");
    const rootWithSep = serveRoot.endsWith(sep) ? serveRoot : `${serveRoot}${sep}`;
    if (candidate !== serveRoot && !candidate.startsWith(rootWithSep)) {
      response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Forbidden");
      return;
    }

    let filePath = candidate;
    try {
      if (existsSync(filePath) && statSync(filePath).isDirectory()) {
        filePath = join(filePath, "index.html");
      }
    } catch {
      // Fall through to the not-found response below.
    }

    if (!existsSync(filePath)) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
      return;
    }

    const extension = extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[extension] ?? "application/octet-stream";
    let body: Buffer | string;
    try {
      if (extension === ".html" || extension === ".htm") {
        const html = stripFrontMatter(readFileSync(filePath, "utf8"));
        body = injectLiveReload(html);
      } else {
        body = readFileSync(filePath);
      }
    } catch (error) {
      response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      response.end(error instanceof Error ? error.message : String(error));
      return;
    }

    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
    });
    if (request.method === "HEAD") {
      response.end();
    } else {
      response.end(body);
    }
  });

  let sourceTimer: ReturnType<typeof setTimeout> | undefined;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleSourceUpdate = (): void => {
    if (sourceTimer !== undefined) clearTimeout(sourceTimer);
    sourceTimer = setTimeout(() => {
      sourceTimer = undefined;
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
          stderr(
            `tragc: ${error instanceof Error ? error.message : String(error)}\n`,
          );
        }
      }
      broadcastReload();
    }, 50);
  };

  const scheduleReload = (): void => {
    if (reloadTimer !== undefined) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reloadTimer = undefined;
      broadcastReload();
    }, 50);
  };

  const watchCallback = (_event: string, filename: string | Buffer | null): void => {
    const name = filename === null ? "" : String(filename).split(sep).join("/");
    if (name.includes("node_modules/") || name.includes("/.git/")) return;
    if (
      name.endsWith(".trag") ||
      name.endsWith(".tragscript") ||
      name.endsWith(".scss") ||
      name.endsWith(".sass")
    ) {
      scheduleSourceUpdate();
      return;
    }
    if (name.endsWith(".js") || name.endsWith(".css")) return;
    scheduleReload();
  };

  try {
    fsWatch(serveRoot, { recursive: true }, watchCallback);
  } catch {
    try {
      fsWatch(serveRoot, watchCallback);
    } catch {
      // Ignore watch setup failures; the static server still works.
    }
  }

  server.on("error", (error) => {
    stderr(`tragc: cannot listen on port ${port}: ${error.message}\n`);
    process.exitCode = 1;
  });

  server.listen(port, () => {
    const address = server.address();
    const actualPort =
      address !== null && typeof address === "object" ? address.port : port;
    stdout(
      `tragc: serving ${serveRoot} at http://localhost:${actualPort} (watching for changes)\n`,
    );
  });

  return 0;
}

function runScriptCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
  hasCustomIo = false,
): number {
  let input: string | undefined;
  for (const arg of argv) {
    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
        return 0;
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

  let source: string;
  try {
    source = readFileSync(input, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`tragc: cannot read '${input}': ${message}\n`);
    return 1;
  }

  const compiled = compileFileSource(input, source, stderr);
  if (!compiled.ok || !compiled.result) return 1;
  const result = compiled.result;

  const safetyWarnings = result.warnings.filter(
    (warning) =>
      warning.code === "POTENTIALLY_MALICIOUS" ||
      warning.code === "INFINITE_LOOP",
  );
  const isTty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  if (safetyWarnings.length > 0 && isTty) {
    stdout("Are you sure you want to run this script? [y/N] ");
    const answer = readLineFromStdin();
    if (!/^y(?:es)?$/i.test(answer.trim())) {
      return 1;
    }
  }

  let tempDir = "";
  let tempFile = "";
  try {
    tempDir = mkdtempSync(join(tmpdir(), "tragc-run-"));
    tempFile = join(tempDir, "script.mjs");
    writeFileSync(tempFile, result.code, "utf8");
    const inheritStdio = !hasCustomIo && isTty;
    const bunGlobal = (globalThis as { Bun?: { spawnSync: Function } }).Bun;
    if (!inheritStdio && bunGlobal) {
      const proc = bunGlobal.spawnSync([process.execPath, tempFile], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      const outText = new TextDecoder().decode(proc.stdout);
      const errText = new TextDecoder().decode(proc.stderr);
      if (outText) stdout(outText);
      if (errText) stderr(errText);
      return proc.exitCode ?? 1;
    }
    const child = spawnSync(process.execPath, [tempFile], {
      cwd,
      stdio: inheritStdio ? "inherit" : ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    if (!inheritStdio) {
      if (child.stdout) stdout(String(child.stdout));
      if (child.stderr) stderr(String(child.stderr));
    }
    if (child.error) {
      stderr(
        `tragc: failed to run '${input}': ${child.error.message}\n`,
      );
      return 1;
    }
    return child.status ?? 1;
  } finally {
    if (tempDir !== "") {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Best-effort temp cleanup.
      }
    }
  }
}

function readLineFromStdin(): string {
  const bytes: number[] = [];
  const buffer = Buffer.alloc(1);
  while (true) {
    let count = 0;
    try {
      count = readSync(0, buffer, 0, 1, null);
    } catch {
      break;
    }
    if (count <= 0) break;
    const byte = buffer[0]!;
    if (byte === 10 || byte === 13) break;
    bytes.push(byte);
  }
  return Buffer.from(bytes).toString("utf8");
}

export function main(argv: string[], io: CliIo = {}): number {
  const stdout = io.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = io.stderr ?? ((text: string) => process.stderr.write(text));
  const cwd = io.cwd ?? process.cwd();

  if (argv[0] === "build") {
    return runBuildCommand(argv.slice(1), stdout, stderr, cwd);
  }
  if (argv[0] === "serve") {
    return serveDirectory(cwd, argv.slice(1), stdout, stderr, cwd);
  }
  if (argv[0] === "run") {
    const hasCustomIo = io.stdout !== undefined || io.stderr !== undefined;
    return runScriptCommand(argv.slice(1), stdout, stderr, cwd, hasCustomIo);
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

  const compiled = compileFileSource(input, source, stderr);
  if (!compiled.ok || !compiled.result) return 1;
  const result = compiled.result;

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
