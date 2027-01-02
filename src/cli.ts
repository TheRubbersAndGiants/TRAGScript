#!/usr/bin/env node
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  watch as fsWatch,
  writeFileSync,
} from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildProject,
  BuildError,
  isStyleExtension,
  loadBuildConfig,
  resolveBuildSettings,
  stripFrontMatter,
} from "./build.ts";
import { compile, type CompileResult } from "./compiler.ts";
import { CompileError, attachSourceLine, formatDiagnostic, mapRuntimeStack } from "./diagnostics.ts";
import {
  compileModuleGraph,
  hasModuleExtension,
  rewriteGraphImports,
  stripModuleExtension,
  type ModuleGraphEntry,
} from "./modules.ts";
import { dirname as pathDirname } from "node:path";
import { formatSource } from "./fmt.ts";
import { writeFileSafe, readFileWithMtime } from "./fs-safe.ts";
import { runLspServer } from "./lsp.ts";
import { runSwitchCommand } from "./switch.ts";
import { readProjectFile, unpackProjectToDir } from "./tgsproj.ts";

const VERSION = "1.12.0";

const USAGE = `Usage: tragc <input.tgs|input.trag|input.tragscript> [options]
       tragc <command> [options]

Run & Edit:
  run <file.tgs|.trag|.tragscript|project.tgsproj> [--watch]  Compile and run (tragc run <file.trag|file.tragscript|project.tgsproj>)
  repl                                      Start interactive REPL
  -e <code>, eval <code>                    Evaluate TRAGScript source
  fmt <file|dir> [--check] [--semicolons|--no-semicolons]     Format source

Build & Ship:
  build [dir]                               Build a project directory (tragc build [dir])
  serve [dir] [--port <number>]             Build/serve with live reload (tragc serve [dir] [--port <number>])
  app <file|project.tgsproj> [-o <out>] [--embed <file>]...   Build native executable (tragc app)
  exe ...                                   Alias for app (backwards-compatible alias)

Test & Check:
  test [path] [--watch]                     Run *.test.tgs/*.test.trag tests
  check [path]                              Typecheck without emitting files
  lsp                                       Start TRAGScript language server (stdio)

Packages:
  (use 'lav' for package/project management)

Options:
  -o, --output <file>  Write generated output to <file>
  --stdout             Write generated output to stdout
  --check              Type-check only; do not emit output
  --sourcemap          Emit a source map alongside generated output
  --no-sourcemap       Disable source map output
  --integrity <algo>   Emit trag.manifest.json with SRI digests (sha256,sha384,sha512)
  -h, --help           Show this help
  -V, --version        Show version

Config:
  trag.config.tgs      Primary clean config (recommended)
  trag.config.trag     Clean config (also supported)
  trag.config.json     JSON config (supported)
  package.json         "trag" / "tragscript" field (supported)

Notes:
  .tgs is the recommended extension (.trag and .tragscript also supported).
  For loops: use 'for (x of array)' for values, 'for (i in array)' for indexes.
`;

export interface CliIo {
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  cwd?: string;
}

function defaultOutputPath(input: string, target: string = "es2022"): string {
  const stripped = stripModuleExtension(input);
  const ext = target === "ts" || target === "ts7.1.2" ? ".ts" : (target === "as" || target === "as3" || target === "as2" ? ".as" : ".js");
  return stripped !== undefined ? `${stripped}${ext}` : `${input}${ext}`;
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
  options: { sourceMap?: boolean; inlineSourceMap?: boolean; allowSha1Prompt?: boolean; target?: "es2022"|"es2023"|"es2024"|"es2025"|"es2026"|"ts"|"ts7.1.2"|"as"|"as3"|"as2"; style?: "expanded"|"compressed"|"baremin" } = {},
): { result?: CompileResult; ok: boolean; source?: string } {
  let cleaned = stripFrontMatter(source);
  try {
    let result = compile(cleaned, {
      fileName: input,
      sourceMap: Boolean(options.sourceMap),
      inlineSourceMap: options.inlineSourceMap === true,
      ...(options.target ? { target: options.target } : {}),
      ...(options.style ? { style: options.style } : {}),
    });
    writeWarnings(input, result.warnings, stderr);
    const hasSha1 = (result.warnings as any[]).some((w) => w.code === "INSECURE_CRYPTO" && String(w.message).includes("SHA-1"));
    if (hasSha1 && options.allowSha1Prompt && process.stdin.isTTY && process.stdout.isTTY) {
      stderr(`SHA-1 is insecure. Replace sha1 with sha256 in ${input}? [y/N] `);
      const ans = spawnSync("bash", ["-lc", "read -r ans; echo \"$ans\""], { stdio: ["inherit", "pipe", "inherit"], encoding: "utf8" }).stdout?.trim().toLowerCase();
      if (ans === "y" || ans === "yes") {
        const updated = cleaned.replace(/\bsha1\b/g, "sha256");
        if (updated !== cleaned) {
          writeFileSafe(input, updated);
          cleaned = updated;
          result = compile(cleaned, {
            fileName: input,
            sourceMap: Boolean(options.sourceMap),
            inlineSourceMap: options.inlineSourceMap === true,
            ...(options.target ? { target: options.target } : {}),
            ...(options.style ? { style: options.style } : {}),
          });
          stderr(`Updated ${input} to use sha256.\n`);
        }
      }
    }
    return { result, ok: true, source: cleaned };
  } catch (error) {
    if (error instanceof CompileError) {
      const enriched = error.diagnostics.map((diagnostic) =>
        diagnostic.file === input
          ? attachSourceLine(diagnostic, cleaned)
          : diagnostic,
      );
      stderr(`${enriched.map(formatDiagnostic).join("\n")}\n`);
      return { ok: false, source: cleaned };
    }
    throw error;
  }
}

function parseIntegrityArg(raw: string): false | "sha256" | "sha384" | "sha512" | ("sha256" | "sha384" | "sha512")[] {
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  const valid = new Set(["sha256", "sha384", "sha512"]);
  if (parts.length === 0 || parts.some((p) => !valid.has(p))) {
    throw new BuildError(`invalid integrity '${raw}': expected sha256, sha384, sha512, or a comma-separated list`);
  }
  const seen = new Set<string>();
  const out: ("sha256"|"sha384"|"sha512")[] = [];
  for (const p of parts) { if (!seen.has(p)) { seen.add(p); out.push(p as any); } }
  return out.length === 1 ? out[0]! : out;
}

function runBuildCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let inputArg: string | undefined;
  let sourceMap: boolean | undefined;
  let integrity: false | "sha256" | "sha384" | "sha512" | ("sha256" | "sha384" | "sha512")[] | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
        return 0;
      case "--no-sourcemap":
        sourceMap = false;
        break;
      case "--sourcemap":
        sourceMap = true;
        break;
      case "--integrity": {
        const next = argv[++i];
        if (!next) {
          stderr(`tragc: option '--integrity' requires a value\n`);
          return 1;
        }
        try { integrity = parseIntegrityArg(next); } catch (e) { stderr(`tragc: ${(e as Error).message}\n`); return 1; }
        break;
      }
      default:
        if (arg.startsWith("--integrity=")) {
          try { integrity = parseIntegrityArg(arg.slice("--integrity=".length)); } catch (e) { stderr(`tragc: ${(e as Error).message}\n`); return 1; }
          break;
        }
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
    result = buildProject({
      cwd,
      ...(inputArg !== undefined ? { inputArg } : {}),
      ...(sourceMap !== undefined ? { sourceMap } : {}),
      ...(integrity !== undefined ? { integrity } : {}),
    });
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

function materializeModuleGraph(
  modules: ModuleGraphEntry[],
  entryId: string | undefined,
  tempDir: string,
  entryName: string,
): {
  entryFile: string;
  entryId: string;
  modules: Array<{
    generatedFile: string;
    fileName: string;
    source: string;
    sourceMap?: string;
  }>;
} {
  const entryFile = join(tempDir, entryName);
  const virtualPaths = new Map<string, string>();
  let dependencyIndex = 0;
  const effectiveEntryId = entryId ?? modules[0]?.id ?? "";
  for (const mod of modules) {
    if (mod.id === effectiveEntryId) {
      virtualPaths.set(mod.id, entryFile);
    } else {
      virtualPaths.set(
        mod.id,
        join(tempDir, "modules", `m${dependencyIndex++}.mjs`),
      );
    }
  }
  if (effectiveEntryId && !virtualPaths.has(effectiveEntryId)) {
    virtualPaths.set(effectiveEntryId, entryFile);
  }
  for (const mod of modules) {
    const thisPath = virtualPaths.get(mod.id) ?? entryFile;
    const code = rewriteGraphImports(mod.code, mod.imports, thisPath, (id) =>
      virtualPaths.get(id),
      { rewriteLibraryImports: true },
    );
    mkdirSync(pathDirname(thisPath), { recursive: true });
    writeFileSafe(thisPath, code);
  }
  return {
    entryFile,
    entryId: effectiveEntryId,
    modules: modules.map((mod) => ({
      generatedFile: virtualPaths.get(mod.id) ?? entryFile,
      fileName: mod.fileName,
      source: mod.source,
      sourceMap: mod.sourceMap,
    })),
  };
}

function collectWatchFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const st = statSync(root);
  if (st.isFile()) return [root];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (CLI_IGNORED_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && (full.endsWith(".tgs") || full.endsWith(".trag") || full.endsWith(".tragscript"))) out.push(full);
    }
  };
  walk(root);
  return out.sort();
}

function watchFingerprint(files: string[]): string {
  let fp = "";
  for (const file of files) {
    try {
      const st = statSync(file);
      fp += file + ":" + String(st.mtimeMs) + ":" + String(st.size) + "|";
    } catch {
      fp += file + ":missing|";
    }
  }
  return fp;
}

function runScriptCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
  hasCustomIo = false,
): number {
  let input: string | undefined;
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

  if (watch) {
    const self = process.argv[1] ?? fileURLToPath(import.meta.url);
    const childArgs = [self, "run", input];
    const watchRoot = dirname(resolve(cwd, input));
    const runOnce = () => {
      const r = spawnSync(process.execPath, childArgs, { cwd, stdio: "inherit" });
      if (r.error) stderr(`tragc: watch run failed: ${r.error.message}\n`);
      return r.status ?? 1;
    };
    runOnce();
    stderr("Watching for .tgs/.trag changes (Ctrl+C to stop)...\n");
    let fp = watchFingerprint(collectWatchFiles(watchRoot));
    for (;;) {
      if (typeof (globalThis as any).Bun?.sleepSync === "function") (globalThis as any).Bun.sleepSync(300);
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
      const next = watchFingerprint(collectWatchFiles(watchRoot));
      if (next !== fp) {
        fp = next;
        stderr("Change detected, restarting...\n");
        runOnce();
      }
    }
  }

  let projectTempDir = "";
  let effectiveInput = input;
  if (input.toLowerCase().endsWith(".tgsproj")) {
    try {
      projectTempDir = mkdtempSync(join(tmpdir(), "tragc-proj-"));
      unpackProjectToDir(resolve(cwd, input), projectTempDir);
      const mainTgs = join(projectTempDir, "scripts", "main.tgs");
      const mainTrag = join(projectTempDir, "scripts", "main.trag");
      effectiveInput = existsSync(mainTgs) ? mainTgs : mainTrag;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stderr(`tragc: cannot open project '${input}': ${message}\n`);
      if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
      return 1;
    }
  }

  const resolvedInput = resolve(cwd, effectiveInput);
  let source: string;
  try {
    source = readFileSync(resolvedInput, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`tragc: cannot read '${effectiveInput}': ${message}\n`);
    if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
    return 1;
  }

  const compiled = compileFileSource(resolvedInput, source, stderr, {
    allowSha1Prompt: true,
    sourceMap: true,
    inlineSourceMap: true,
  });
  if (!compiled.ok || !compiled.result) {
    if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
    return 1;
  }
  const result = compiled.result;
  const cleanedSource = compiled.source ?? source;
  const graphModules: ModuleGraphEntry[] =
    result.modules && result.modules.length > 0
      ? result.modules
      : [
          {
            id: result.entryId ?? resolvedInput,
            fileName: resolvedInput,
            source: cleanedSource,
            code: result.code,
            imports: [],
            ...(result.sourceMap ? { sourceMap: result.sourceMap } : {}),
          },
        ];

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
      if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
      return 1;
    }
  }

  let tempDir = "";
  let tempFile = "";
  try {
    tempDir = mkdtempSync(join(tmpdir(), "tragc-run-"));
    const materialized = materializeModuleGraph(
      graphModules,
      result.entryId,
      tempDir,
      "script.mjs",
    );
    tempFile = materialized.entryFile;
    const inheritStdio = !hasCustomIo && isTty;
    const mapError = (text: string): string =>
      text
        ? mapRuntimeStack(text, {
            fileName: effectiveInput,
            source: cleanedSource,
            sourceMap: result.sourceMap,
            generatedFile: tempFile,
            modules: materialized.modules,
          })
        : text;
    const bunGlobal = (globalThis as { Bun?: { spawnSync: Function } }).Bun;
    if (!inheritStdio && bunGlobal) {
      const proc = bunGlobal.spawnSync([process.execPath, tempFile], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
      });
      const outText = new TextDecoder().decode(proc.stdout);
      const errText = mapError(new TextDecoder().decode(proc.stderr));
      if (outText) stdout(outText);
      if (errText) stderr(errText);
      return proc.exitCode ?? 1;
    }
    const child = spawnSync(process.execPath, [tempFile], {
      cwd,
      stdio: inheritStdio ? ["inherit", "inherit", "pipe"] : ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    if (!inheritStdio) {
      if (child.stdout) stdout(String(child.stdout));
      if (child.stderr) stderr(mapError(String(child.stderr)));
    } else if (child.stderr) {
      stderr(mapError(String(child.stderr)));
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
    if (projectTempDir !== "") {
      try {
        rmSync(projectTempDir, { recursive: true, force: true });
      } catch {
        // Best-effort project temp cleanup.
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

function runExeCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let input: string | undefined;
  let output: string | undefined;
  const embeds: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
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
      case "--embed": {
        const next = argv[++i];
        if (!next) {
          stderr(`tragc: option '--embed' requires a file path\n`);
          return 1;
        }
        embeds.push(next);
        break;
      }
      default:
        if (arg.startsWith("--output=")) {
          output = arg.slice("--output=".length);
          break;
        }
        if (arg.startsWith("--embed=")) {
          embeds.push(arg.slice("--embed=".length));
          break;
        }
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

  let projectTempDir = "";
  let effectiveInput = input;
  let effectiveCwd = cwd;
  if (input.toLowerCase().endsWith(".tgsproj")) {
    try {
      projectTempDir = mkdtempSync(join(tmpdir(), "tragc-proj-"));
      unpackProjectToDir(resolve(cwd, input), projectTempDir);
      const mainTgs = join(projectTempDir, "scripts", "main.tgs");
      const mainTrag = join(projectTempDir, "scripts", "main.trag");
      effectiveInput = existsSync(mainTgs) ? mainTgs : mainTrag;
      effectiveCwd = projectTempDir;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stderr(`tragc: cannot open project '${input}': ${message}\n`);
      if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
      return 1;
    }
  }

  const entryPath = resolve(cwd, effectiveInput);
  let source: string;
  try {
    source = readFileSync(entryPath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`tragc: cannot read '${effectiveInput}': ${message}\n`);
    if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
    return 1;
  }

  const bunCheck = spawnSync("bun", ["--version"], { encoding: "utf8" });
  if (bunCheck.error || bunCheck.status !== 0) {
    stderr(
      "tragc: `tragc app` requires the Bun runtime, which could not be found on PATH.\n" +
        "Install Bun from https://bun.sh and try again.\n" +
        "(Note: `tragc exe` is a backwards-compatible alias for `tragc app`.)\n",
    );
    if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
    return 1;
  }

  let compiled;
  try {
    compiled = compileModuleGraph(stripFrontMatter(source), entryPath, {
      sourceMap: false,
    });
  } catch (error) {
    if (error instanceof CompileError) {
      stderr(`${error.diagnostics.map(formatDiagnostic).join("\n")}\n`);
      if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
      return 1;
    }
    stderr(
      `tragc: cannot compile '${input}': ${error instanceof Error ? error.message : String(error)}\n`,
    );
    if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
    return 1;
  }

  const graph = compiled.modules ?? [];
  const entryId = compiled.entryId;
  const defaultOutBase = input.toLowerCase().endsWith(".tgsproj")
    ? input.replace(/\.tgsproj$/i, "")
    : (stripModuleExtension(input) ?? input);
  const outputPath = resolve(cwd, output ?? defaultOutBase);

  let tempDir = "";
  try {
    tempDir = mkdtempSync(join(tmpdir(), "tragc-app-"));
    const entryVirtual = join(tempDir, "entry.mjs");
    const virtualPaths = new Map<string, string>();
    let dependencyIndex = 0;
    for (const mod of graph) {
      if (mod.id === entryId) {
        virtualPaths.set(mod.id, entryVirtual);
      } else {
        virtualPaths.set(mod.id, join(tempDir, "modules", `m${dependencyIndex++}.js`));
      }
    }
    if (!entryId || !virtualPaths.has(entryId)) {
      virtualPaths.set(entryId ?? "", entryVirtual);
    }
    for (const mod of graph) {
      const thisPath = virtualPaths.get(mod.id) ?? entryVirtual;
      const code = rewriteGraphImports(mod.code, mod.imports, thisPath, (id) =>
        virtualPaths.get(id),
        { rewriteLibraryImports: true },
      );
      mkdirSync(pathDirname(thisPath), { recursive: true });
      writeFileSafe(thisPath, code);
    }

    mkdirSync(pathDirname(outputPath), { recursive: true });
    const bunArgs = ["build", entryVirtual, "--compile", "--outfile", outputPath];
    for (const embed of embeds) {
      const embedPath = resolve(cwd, embed);
      if (!existsSync(embedPath)) {
        stderr(`tragc: embedded file not found '${embed}'\n`);
        return 1;
      }
      bunArgs.push(`--asset=${embedPath}`);
    }
    const build = spawnSync(
      "bun",
      bunArgs,
      { cwd: tempDir, encoding: "utf8" },
    );
    if (build.error || build.status !== 0) {
      const details = [build.stderr, build.stdout]
        .filter(Boolean)
        .join("\n")
        .trim();
      stderr(
        `tragc: failed to build executable '${outputPath}'${details ? `:\n${details}` : "\n"}\n`,
      );
      return 1;
    }
    stdout(`Built ${outputPath}\n`);
    return 0;
  } catch (error) {
    stderr(
      `tragc: failed to build executable: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 1;
  } finally {
    if (tempDir !== "") {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup.
      }
    }
    if (projectTempDir !== "") {
      try {
        rmSync(projectTempDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup.
      }
    }
  }
}

const CLI_IGNORED_DIRS = new Set(["node_modules", ".git", "dist", ".trag_modules"]);

function isTragSourceFile(path: string): boolean {
  return path.endsWith(".tgs") || path.endsWith(".trag") || path.endsWith(".tragscript");
}

function isTragTestFile(path: string): boolean {
  return (
    path.endsWith(".test.tgs") || path.endsWith("_test.tgs") ||
    path.endsWith(".test.trag") || path.endsWith("_test.trag") ||
    path.endsWith(".test.tragscript") || path.endsWith("_test.tragscript")
  );
}

function collectTragFiles(root: string, testOnly: boolean): string[] {
  const files: string[] = [];
  const walk = (current: string) => {
    const stats = statSync(current);
    if (stats.isDirectory()) {
      for (const entry of readdirSync(current).sort()) {
        if (CLI_IGNORED_DIRS.has(entry)) continue;
        walk(join(current, entry));
      }
      return;
    }
    if (!stats.isFile()) return;
    if (!isTragSourceFile(current)) return;
    if (testOnly && !isTragTestFile(current)) {
      return;
    }
    files.push(current);
  };
  walk(root);
  return files;
}

function runFmtCommand(argv: string[], stdout: (t:string)=>void, stderr:(t:string)=>void, cwd:string): number {
  let target: string | undefined;
  let semicolons: "preserve"|"always"|"never" = "preserve";
  let check = false;
  for (const arg of argv) {
    if (arg === "--semicolons") semicolons = "always";
    else if (arg === "--no-semicolons") semicolons = "never";
    else if (arg === "--check") check = true;
    else if (arg === "-h" || arg === "--help") { stdout(USAGE); return 0; }
    else if (arg.startsWith("-")) { stderr(`tragc fmt: unknown option '${arg}'\n`); return 1; }
    else if (target !== undefined) { stderr("tragc fmt: multiple input paths are not supported\n"); return 1; }
    else target = arg;
  }
  if (!target) { stderr("tragc fmt: missing file or directory\n"); return 1; }
  const root = resolve(cwd, target);
  if (!existsSync(root)) {
    stderr(`tragc fmt: cannot read '${target}': no such file or directory\n`);
    return 1;
  }
  const stats = statSync(root);
  let files: string[];
  if (stats.isDirectory()) {
    files = collectTragFiles(root, false);
  } else if (root.endsWith(".tgs") || root.endsWith(".trag") || root.endsWith(".tragscript")) {
    files = [root];
  } else {
    stderr(`tragc fmt: unsupported file '${target}'\n`);
    return 1;
  }
  if (files.length === 0) return 0;

  let needsFormatting = 0;
  for (const file of files) {
    const { content: src, mtimeMs } = readFileWithMtime(file);
    const formatted = formatSource(src, { semicolons });
    if (formatted === src) {
      if (!check) stdout(`formatted ${file}\n`);
      continue;
    }
    if (check) {
      needsFormatting += 1;
      stdout(`would reformat ${file}\n`);
      continue;
    }
    writeFileSafe(file, formatted, mtimeMs);
    stdout(`formatted ${file}\n`);
  }
  return check && needsFormatting > 0 ? 1 : 0;
}

function runScriptWatchCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let input: string | undefined;
  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") { stdout(USAGE); return 0; }
    if (arg.startsWith("-")) { stderr(`tragc: unknown option '${arg}'\n${USAGE}`); return 1; }
    if (input) { stderr(`tragc: multiple input files are not supported\n${USAGE}`); return 1; }
    input = arg;
  }
  if (!input) { stderr(`tragc: missing input file\n${USAGE}`); return 1; }

  const inputPath = resolve(cwd, input);
  let child: ReturnType<typeof spawn> | null = null;
  let tempDir = "";
  let projectTempDir = "";

  const cleanup = () => {
    if (child && !child.killed) { try { child.kill("SIGTERM"); } catch {} }
    if (tempDir) try { rmSync(tempDir, { recursive: true, force: true }); } catch {}
    if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
  };

  const start = () => {
    if (child && !child.killed) { try { child.kill("SIGTERM"); } catch {} }
    if (tempDir) try { rmSync(tempDir, { recursive: true, force: true }); } catch {}
    if (projectTempDir) try { rmSync(projectTempDir, { recursive: true, force: true }); } catch {}
    tempDir = "";
    projectTempDir = "";

    let effectiveInput = input!;
    if (input!.toLowerCase().endsWith(".tgsproj")) {
      try {
        projectTempDir = mkdtempSync(join(tmpdir(), "tragc-proj-"));
        unpackProjectToDir(resolve(cwd, input!), projectTempDir);
        const mainTgs = join(projectTempDir, "scripts", "main.tgs");
        const mainTrag = join(projectTempDir, "scripts", "main.trag");
        effectiveInput = existsSync(mainTgs) ? mainTgs : mainTrag;
      } catch (e: any) {
        stderr(`tragc: cannot open project '${input}': ${e?.message ?? String(e)}\n`);
        return;
      }
    }
    const resolvedInput = resolve(cwd, effectiveInput);
    let source: string;
    try {
      source = readFileSync(resolvedInput, "utf8");
    } catch (e: any) {
      stderr(`tragc: cannot read '${effectiveInput}': ${e?.message ?? String(e)}\n`);
      return;
    }

    const compiled = compileFileSource(resolvedInput, source, stderr, {
      allowSha1Prompt: false,
      sourceMap: true,
      inlineSourceMap: true,
    });
    if (!compiled.ok || !compiled.result) return;
    const result = compiled.result;
    const cleanedSource = compiled.source ?? source;
    const graphModules: ModuleGraphEntry[] = result.modules && result.modules.length > 0
      ? result.modules
      : [{
          id: result.entryId ?? resolvedInput,
          fileName: resolvedInput,
          source: cleanedSource,
          code: result.code,
          imports: [],
          ...(result.sourceMap ? { sourceMap: result.sourceMap } : {}),
        }];

    tempDir = mkdtempSync(join(tmpdir(), "tragc-run-"));
    const materialized = materializeModuleGraph(graphModules, result.entryId, tempDir, "script.mjs");
    const tempFile = materialized.entryFile;
    child = spawn(process.execPath, [tempFile], { cwd, stdio: ["ignore", "inherit", "inherit"] });
    child.on("exit", (code) => {
      if (code !== null && code !== 0) stderr(`[tragc] process exited with code ${code}\n`);
    });
  };

  start();

  const watchTarget = dirname(inputPath);
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    fsWatch(watchTarget, { recursive: true }, (_event, filename) => {
      const name = String(filename ?? "");
      if (name && !name.endsWith(".tgs") && !name.endsWith(".trag") && !name.endsWith(".tragscript") && !name.endsWith(".tgsproj")) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        stdout(`[tragc] change detected, restarting...\n`);
        start();
      }, 50);
    });
  } catch (e: any) {
    stderr(`tragc: watch failed: ${e?.message ?? String(e)}\n`);
    cleanup();
    return 1;
  }

  process.on("SIGINT", () => { cleanup(); process.exit(0); });
  process.on("SIGTERM", () => { cleanup(); process.exit(0); });
  return 0;
}

function runCheckCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let target: string | undefined;
  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") { stdout(USAGE); return 0; }
    if (arg.startsWith("-")) { stderr(`tragc check: unknown option '${arg}'\n`); return 1; }
    if (target !== undefined) { stderr("tragc check: multiple input paths are not supported\n"); return 1; }
    target = arg;
  }
  const root = resolve(cwd, target ?? ".");
  if (!existsSync(root)) {
    stderr(`tragc check: cannot read '${target ?? root}': no such file or directory\n`);
    return 1;
  }
  const stats = statSync(root);
  if (stats.isDirectory()) {
    // Typecheck a project directory: compile each source file in memory with module graph.
    let settings;
    try {
      settings = resolveBuildSettings(cwd, target);
    } catch (error) {
      if (error instanceof BuildError) { stderr(`tragc: ${error.message}\n`); return 1; }
      throw error;
    }
    const { collectTragFiles: collectBuildFiles, isExcluded: isEx } = { collectTragFiles: null as any, isExcluded: null as any };
    // reuse buildProject logic lightly by walking files ourselves
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name))) {
        if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".trag_modules") continue;
        const full = join(dir, entry.name);
        const rel = relative(settings.inputDir, full).split(sep).join("/");
        if (entry.isDirectory()) {
          if (settings.outputDir && resolve(full) === resolve(settings.outputDir)) continue;
          walk(full);
          continue;
        }
        if (!entry.isFile()) continue;
        if (!isTragSourceFile(entry.name)) continue;
        files.push(full);
      }
    };
    walk(settings.inputDir);
    if (files.length === 0) { stdout("No TRAGScript files found\n"); return 0; }
    let failed = 0;
    for (const file of files) {
      let source: string;
      try { source = readFileSync(file, "utf8"); } catch (e: any) { stderr(`tragc check: cannot read '${file}': ${e?.message ?? String(e)}\n`); failed++; continue; }
      const compiled = compileFileSource(file, source, stderr, { sourceMap: false, inlineSourceMap: false, allowSha1Prompt: false });
      if (!compiled.ok) failed++;
    }
    if (failed > 0) { stderr(`tragc check: ${failed} file(s) failed\n`); return 1; }
    stdout(`Checked ${files.length} file(s)\n`);
    return 0;
  }

  if (!isTragSourceFile(root)) {
    stderr(`tragc check: unsupported file '${target ?? root}'\n`);
    return 1;
  }
  let source: string;
  try { source = readFileSync(root, "utf8"); } catch (e: any) { stderr(`tragc check: cannot read '${root}': ${e?.message ?? String(e)}\n`); return 1; }
  const compiled = compileFileSource(root, source, stderr, { sourceMap: false, inlineSourceMap: false, allowSha1Prompt: false });
  if (!compiled.ok) return 1;
  stdout(`OK ${root}\n`);
  return 0;
}

function runTestCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let target: string | undefined;
  let watch = false;
  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") {
      stdout(USAGE);
      return 0;
    }
    if (arg === "-w" || arg === "--watch") {
      watch = true;
      continue;
    }
    if (arg.startsWith("-")) {
      stderr(`tragc test: unknown option '${arg}'\n`);
      return 1;
    }
    if (target !== undefined) {
      stderr("tragc test: multiple input paths are not supported\n");
      return 1;
    }
    target = arg;
  }

  const root = resolve(cwd, target ?? ".");
  if (watch) {
    const self = process.argv[1] ?? fileURLToPath(import.meta.url);
    const childArgs = [self, "test", ...(target ? [target] : [])];
    const runOnce = () => {
      const r = spawnSync(process.execPath, childArgs, { cwd, stdio: "inherit" });
      if (r.error) stderr(`tragc test: watch run failed: ${r.error.message}\n`);
      return r.status ?? 1;
    };
    runOnce();
    stderr("Watching for .tgs/.trag changes (Ctrl+C to stop)...\n");
    let fp = watchFingerprint(collectWatchFiles(root));
    for (;;) {
      if (typeof (globalThis as any).Bun?.sleepSync === "function") (globalThis as any).Bun.sleepSync(300);
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
      const next = watchFingerprint(collectWatchFiles(root));
      if (next !== fp) {
        fp = next;
        stderr("Change detected, rerunning tests...\n");
        runOnce();
      }
    }
  }
  if (!existsSync(root)) {
    stderr(`tragc test: cannot read '${target ?? root}': no such file or directory\n`);
    return 1;
  }
  const stats = statSync(root);
  const files = stats.isDirectory() ? collectTragFiles(root, true) : [root];
  if (files.length === 0) {
    stdout("No test files found\n");
    return 0;
  }

  let passedFiles = 0;
  let failedFiles = 0;
  const startedAll = Date.now();

  for (const file of files) {
    let source: string;
    try {
      source = readFileSync(file, "utf8");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      stderr(`tragc test: cannot read '${file}': ${message}\n`);
      failedFiles += 1;
      continue;
    }

    const compiled = compileFileSource(file, source, stderr, {
      sourceMap: true,
      inlineSourceMap: true,
    });
    if (!compiled.ok || !compiled.result) {
      failedFiles += 1;
      continue;
    }
    const result = compiled.result;
    const cleanedSource = compiled.source ?? source;
    const graphModules: ModuleGraphEntry[] =
      result.modules && result.modules.length > 0
        ? result.modules
        : [
            {
              id: result.entryId ?? resolve(cwd, file),
              fileName: file,
              source: cleanedSource,
              code: result.code,
              imports: [],
              ...(result.sourceMap ? { sourceMap: result.sourceMap } : {}),
            },
          ];

    let tempDir = "";
    try {
      tempDir = mkdtempSync(join(tmpdir(), "tragc-test-"));
      const materialized = materializeModuleGraph(
        graphModules,
        result.entryId,
        tempDir,
        "test.mjs",
      );
      const tempFile = materialized.entryFile;
      const mapError = (text: string): string =>
        text
          ? mapRuntimeStack(text, {
              fileName: file,
              source: cleanedSource,
              sourceMap: result.sourceMap,
              generatedFile: tempFile,
              modules: materialized.modules,
            })
          : text;
      const child = spawnSync(process.execPath, [tempFile], {
        cwd,
        env: { ...process.env, TRAGC_TEST: "1" },
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (child.stdout) stdout(mapError(String(child.stdout)));
      if (child.stderr) stderr(mapError(String(child.stderr)));
      if (child.error) {
        stderr(`tragc test: failed to run '${file}': ${child.error.message}\n`);
        failedFiles += 1;
        continue;
      }
      if ((child.status ?? 1) === 0) passedFiles += 1;
      else failedFiles += 1;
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

  const elapsed = Date.now() - startedAll;
  stdout(
    `Test files: ${passedFiles} passed, ${failedFiles} failed (${elapsed}ms)\n`,
  );
  return failedFiles > 0 ? 1 : 0;
}

function runEvalCommand(
  argv: string[],
  stdout: (t: string) => void,
  stderr: (t: string) => void,
  cwd: string,
  hasCustomIo = false,
): number {
  let code: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") {
      stdout("Usage: tragc -e <code> | tragc eval <code>\n");
      return 0;
    }
    if (arg === "--") {
      code = argv.slice(i + 1).join(" ");
      break;
    }
    if (code === undefined) code = arg;
    else code += " " + arg;
  }
  if (!code) {
    stderr("tragc eval: missing code\n");
    return 1;
  }
  const dir = mkdtempSync(join(tmpdir(), "tragc-eval-"));
  const file = join(dir, "eval.tgs");
  try {
    writeFileSafe(file, code);
    return runScriptCommand([file], stdout, stderr, cwd, hasCustomIo);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
}

function runReplCommand(stdout:(t:string)=>void, stderr:(t:string)=>void, cwd:string): number {
  const nodeReadline = require("node:readline") as typeof import("node:readline");
  const vm = require("node:vm") as typeof import("node:vm");
  const rl = nodeReadline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
  stdout(`TRAGScript v${VERSION} REPL\nType .exit to quit, .clear to reset state.\n`);
  const ctx: Record<string, any> = { console, process, require, Buffer, setTimeout, clearTimeout, setInterval, clearInterval, URL, URLSearchParams, fetch };
  ctx.globalThis = ctx;
  ctx.global = ctx;
  let context = vm.createContext(ctx);
  let buffer = "";
  let preamble = "";
  const prompt = () => { rl.setPrompt(buffer ? "... " : "trag> "); rl.prompt(); };

  const compileForRepl = (source: string) => compile(source, { fileName: "<repl>" });
  const jsDelta = (fullCode: string, baseCode: string): string => {
    if (baseCode && fullCode.startsWith(baseCode)) return fullCode.slice(baseCode.length);
    return fullCode;
  };
  const evalSource = (src: string): { ok: boolean; value?: unknown } => {
    const combined = preamble ? (preamble + "\n" + src) : src;
    try {
      const exprSrc = preamble
        ? (preamble + "\nconst __repl_expr__ = (" + src + "\n);")
        : ("const __repl_expr__ = (" + src + "\n);");
      const asExpr = compileForRepl(exprSrc);
      const base = preamble ? compileForRepl(preamble).code : "";
      let js = jsDelta(asExpr.code, base).replace(/^export /gm, "");
      js = js.replace(/^(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm, "var $2 =");
      vm.runInContext(js + "\n;globalThis.__repl_expr__ = __repl_expr__;", context);
      preamble = combined;
      return { ok: true, value: (context as any).__repl_expr__ };
    } catch {
      // fall through to statement eval
    }
    const full = compileForRepl(combined);
    const base = preamble ? compileForRepl(preamble).code : "";
    let js = jsDelta(full.code, base).replace(/^export /gm, "");
    js = js.replace(/^(const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm, "var $2 =");
    vm.runInContext(js, context);
    preamble = combined;
    return { ok: true, value: undefined };
  };

  const run = (src: string) => {
    const trimmed = src.trim();
    if (!trimmed) return;
    if (trimmed === ".exit") { rl.close(); return; }
    if (trimmed === ".clear") {
      for (const k of Object.keys(ctx)) {
        if (["console","process","require","Buffer","setTimeout","clearTimeout","setInterval","clearInterval","URL","URLSearchParams","fetch","globalThis","global"].includes(k)) continue;
        delete ctx[k];
      }
      context = vm.createContext(ctx);
      preamble = "";
      stdout("State cleared.\n");
      return;
    }
    if (trimmed === ":help") { stdout(".exit  exit\n.clear reset state\n:type <expr>  show type\n:js <code>    show compiled JS\n"); return; }
    if (trimmed === ":quit" || trimmed === ":exit") { rl.close(); return; }
    try {
      if (trimmed.startsWith(":type ")) {
        const expr = trimmed.slice(6);
        compileForRepl((preamble ? preamble + "\n" : "") + `const __repl = ${expr};`);
        stdout("dynamic\n");
        return;
      }
      if (trimmed.startsWith(":js ")) {
        const code = trimmed.slice(4);
        const result = compileForRepl((preamble ? preamble + "\n" : "") + code);
        stdout(result.code);
        if (!result.code.endsWith("\n")) stdout("\n");
        return;
      }
      const r = evalSource(src);
      if (r.value !== undefined) stdout(String(r.value) + "\n");
    } catch (e: any) {
      if (e instanceof CompileError) {
        for (const d of e.diagnostics) stderr(formatDiagnostic(d) + "\n");
      } else {
        stderr(String(e?.stack ?? e?.message ?? e) + "\n");
      }
    }
  };

  prompt();
  rl.on("line", (line: string) => {
    const trimmed = line.trim();
    if (!buffer && (trimmed === ".exit" || trimmed === ".clear" || trimmed === ":help" || trimmed === ":quit" || trimmed === ":exit" || trimmed.startsWith(":type ") || trimmed.startsWith(":js "))) {
      run(trimmed);
      if (trimmed === ".exit" || trimmed === ":quit" || trimmed === ":exit") return;
      prompt();
      return;
    }
    buffer += (buffer ? "\n" : "") + line;
    const combined = buffer.trim();
    if (combined) {
      const fullExpr = preamble ? (preamble + "\nconst __repl_expr__ = (" + combined + "\n);") : (`const __repl_expr__ = (${combined}\n);`);
      const fullStmt = preamble ? (preamble + "\n" + combined) : combined;
      try {
        compile(fullExpr, { fileName: "<repl>" });
        const src = buffer; buffer = ""; run(src); prompt(); return;
      } catch {
        // maybe a statement
      }
      try {
        compile(fullStmt, { fileName: "<repl>" });
        const src = buffer; buffer = ""; run(src); prompt(); return;
      } catch (e: any) {
        const msg = String(e?.message ?? "");
        if (trimmed === "" || msg.includes("Expected '}'") || msg.includes("Expected ')'") || msg.includes("Expected ']'")) {
          prompt();
          return;
        }
        const src = buffer; buffer = ""; run(src); prompt(); return;
      }
    } else {
      prompt();
    }
  });
  rl.on("close", () => { stdout("\n"); });
  return 0;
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
    const runArgs = argv.slice(1);
    const watch = runArgs.includes("--watch") || runArgs.includes("-w");
    if (watch) {
      return runScriptWatchCommand(
        runArgs.filter((a) => a !== "--watch" && a !== "-w"),
        stdout,
        stderr,
        cwd,
      );
    }
    return runScriptCommand(runArgs, stdout, stderr, cwd, hasCustomIo);
  }
  if (argv[0] === "app" || argv[0] === "exe") {
    return runExeCommand(argv.slice(1), stdout, stderr, cwd);
  }
  if (argv[0] === "eval" || ((argv[0] === "-e" || argv[0] === "--eval") && argv.length > 1)) {
    const hasCustomIo = io.stdout !== undefined || io.stderr !== undefined;
    return runEvalCommand(argv[0] === "eval" ? argv.slice(1) : argv.slice(1), stdout, stderr, cwd, hasCustomIo);
  }
  if (argv[0] === "repl") {
    return runReplCommand(stdout, stderr, cwd);
  }
  if (argv[0] === "fmt") {
    return runFmtCommand(argv.slice(1), stdout, stderr, cwd);
  }
  if (argv[0] === "switch") {
    return runSwitchCommand(argv.slice(1), stdout, stderr, cwd);
  }
  if (argv[0] === "test") {
    return runTestCommand(argv.slice(1), stdout, stderr, cwd);
  }
  if (argv[0] === "check") {
    return runCheckCommand(argv.slice(1), stdout, stderr, cwd);
  }
  if (argv[0] === "lsp") {
    runLspServer();
    return 0;
  }

  let input: string | undefined;
  let output: string | undefined;
  let toStdout = false;
  let checkOnly = false;
  let sourceMap: boolean | undefined;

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
      case "--sourcemap":
        sourceMap = true;
        break;
      case "--no-sourcemap":
        sourceMap = false;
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

  let configTarget: "es2022"|"es2023"|"es2024"|"es2025"|"es2026"|"ts"|"ts7.1.2"|"as"|"as3"|"as2" = "es2022";
  let configStyle: "expanded"|"compressed"|"baremin" = "expanded";
  let configSourceMap: boolean | undefined;
  try {
    const cfg = loadBuildConfig(cwd);
    if (cfg.target) configTarget = cfg.target;
    if (cfg.style) configStyle = cfg.style;
    if (typeof cfg.sourceMap === "boolean") configSourceMap = cfg.sourceMap;
  } catch { /* ignore config errors for single-file compile */ }
  // Default false for single-file CLI to preserve legacy behavior; config or --sourcemap enables it.
  const effectiveSourceMap = sourceMap ?? configSourceMap ?? false;

  const compiled = compileFileSource(input, source, stderr, { allowSha1Prompt: true, sourceMap: effectiveSourceMap, inlineSourceMap: false, target: configTarget, style: configStyle });
  if (!compiled.ok || !compiled.result) return 1;
  const result = compiled.result;

  if (checkOnly) return 0;

  if (toStdout) {
    stdout(result.code);
    if (effectiveSourceMap && result.sourceMap) stdout("\n//# sourceMappingURL=data:application/json;base64," + Buffer.from(result.sourceMap).toString("base64") + "\n");
    return 0;
  }

  const outputPath = output ?? defaultOutputPath(input, configTarget);
  try {
    mkdirSync(dirname(outputPath), { recursive: true });
    const code = (effectiveSourceMap && result.sourceMap) ? (result.code + "\n//# sourceMappingURL=" + basename(outputPath) + ".map\n") : result.code;
    writeFileSafe(outputPath, code);
    if (effectiveSourceMap && result.sourceMap) writeFileSafe(outputPath + ".map", result.sourceMap);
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
