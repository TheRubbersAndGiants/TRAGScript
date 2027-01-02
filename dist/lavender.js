#!/usr/bin/env node

// src/lavender.ts
import { resolve as resolve2 } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// src/pkg.ts
import { cpSync, existsSync, mkdirSync as mkdirSync2, readFileSync as readFileSync2, rmSync, writeFileSync as writeFileSync2 } from "node:fs";

// src/fs-safe.ts
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { dirname } from "node:path";

class FileWriteConflictError extends Error {
  constructor(filePath) {
    super(`Refusing to overwrite '${filePath}' because it changed on disk since it was read. ` + `Re-read the file and re-apply your changes.`);
    this.name = "FileWriteConflictError";
  }
}
function formatWriteError(filePath, error) {
  const err = error;
  const code = err?.code ? ` [${err.code}]` : "";
  const detail = err?.message ?? String(error);
  return `Failed to write '${filePath}'${code}: ${detail}`;
}
function assertNotModified(filePath, expectedMtimeMs) {
  if (expectedMtimeMs === undefined)
    return;
  let stat;
  try {
    stat = statSync(filePath);
  } catch (error) {
    const err = error;
    if (err?.code === "ENOENT") {
      throw new FileWriteConflictError(filePath);
    }
    throw new Error(formatWriteError(filePath, error));
  }
  if (Math.abs(stat.mtimeMs - expectedMtimeMs) > 0.0001) {
    throw new FileWriteConflictError(filePath);
  }
}
function makeTempFilePath(filePath, pathImpl = path) {
  const dir = pathImpl.dirname(filePath);
  const base = pathImpl.basename(filePath) || "file";
  const rand = Math.random().toString(16).slice(2);
  return pathImpl.join(dir, `.tmp-${process.pid}-${Date.now()}-${rand}-${base}`);
}
function writeFileSafe(filePath, content, expectedMtimeMs) {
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
    assertNotModified(filePath, expectedMtimeMs);
    renameSync(tmp, filePath);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {}
    if (error instanceof FileWriteConflictError)
      throw error;
    throw new Error(formatWriteError(filePath, error));
  }
}
function readFileWithMtime(filePath) {
  const content = readFileSync(filePath, "utf8");
  const stat = statSync(filePath);
  return { content, mtimeMs: stat.mtimeMs };
}

// src/pkg.ts
import { spawnSync } from "node:child_process";
import { dirname as dirname2, join as join2, resolve, basename as basename2 } from "node:path";
function readJsonFile(path) {
  if (!existsSync(path))
    return;
  return JSON.parse(readFileSync2(path, "utf8"));
}
function writeJsonFile(path, value) {
  mkdirSync2(dirname2(path), { recursive: true });
  writeFileSafe(path, JSON.stringify(value, null, 2) + `
`);
}
function configPathFor(cwd) {
  for (const name of ["trag.config.tgs", "trag.config.trag", "trag.config.json"]) {
    const p = join2(cwd, name);
    if (existsSync(p))
      return p;
  }
  return join2(cwd, "trag.config.tgs");
}
function parseSimpleConfig(source) {
  const stripped = source.replace(/(^|\n)\s*\/\/[^\n]*/g, "$1").replace(/(^|\n)\s*#[^\n]*/g, "$1").trim();
  if (!stripped)
    return {};
  try {
    return JSON.parse(stripped);
  } catch {}
  const jsonish = stripped.replace(/([,{]\s*)([A-Za-z_$][A-Za-z0-9_$-]*)(\s*:)/g, '$1"$2"$3').replace(/,\s*([}\]])/g, "$1");
  try {
    return JSON.parse(jsonish);
  } catch {}
  const out = {};
  for (const rawLine of stripped.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/,+$/, "");
    if (!line || line === "{" || line === "}")
      continue;
    const m = /^([A-Za-z_$][A-Za-z0-9_$-]*|"(?:[^"\\]|\\.)*")\s*:\s*(.*)$/.exec(line);
    if (!m)
      continue;
    let key = m[1];
    if (key.startsWith('"') && key.endsWith('"'))
      key = key.slice(1, -1);
    let v = m[2].trim();
    if (v.startsWith('"') && v.endsWith('"') || v.startsWith("'") && v.endsWith("'"))
      v = v.slice(1, -1);
    else if (v === "true")
      v = true;
    else if (v === "false")
      v = false;
    else if (v === "null")
      v = null;
    else if (/^-?\d+(?:\.\d+)?$/.test(v))
      v = Number(v);
    else if (v.startsWith("{") || v.startsWith("[")) {
      try {
        v = JSON.parse(v.replace(/([,{]\s*)([A-Za-z_$][A-Za-z0-9_$-]*)(\s*:)/g, '$1"$2"$3').replace(/,\s*([}\]])/g, "$1"));
      } catch {}
    }
    out[key] = v;
  }
  return out;
}
function readTragConfig(cwd) {
  const p = configPathFor(cwd);
  if (!existsSync(p))
    return readJsonFile(join2(cwd, "trag.config.json")) ?? {};
  const raw = readFileSync2(p, "utf8");
  if (p.endsWith(".json")) {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return parseSimpleConfig(raw);
}
function formatTragConfig(config) {
  const lines = [];
  const order = ["inputDir", "outputDir", "target", "style", "main", "exclude", "dependencies"];
  const keys = [...order.filter((k) => config[k] !== undefined), ...Object.keys(config).filter((k) => !order.includes(k))];
  for (const key of keys) {
    const value = config[key];
    if (value === undefined)
      continue;
    if (typeof value === "string")
      lines.push(`${key}: ${JSON.stringify(value)}`);
    else if (typeof value === "number" || typeof value === "boolean" || value === null)
      lines.push(`${key}: ${JSON.stringify(value)}`);
    else
      lines.push(`${key}: ${JSON.stringify(value)}`);
  }
  return lines.join(`
`) + `
`;
}
function writeTragConfig(cwd, config) {
  const p = configPathFor(cwd);
  mkdirSync2(dirname2(p), { recursive: true });
  if (p.endsWith(".json"))
    writeJsonFile(p, config);
  else
    writeFileSafe(p, formatTragConfig(config));
}
function readLock(cwd) {
  return readJsonFile(join2(cwd, "lav.lock.json")) ?? { lockVersion: 1, dependencies: {} };
}
function writeLock(cwd, lock) {
  writeJsonFile(join2(cwd, "lav.lock.json"), lock);
}
function ensureDir(path) {
  mkdirSync2(path, { recursive: true });
}
function parseSpec(spec) {
  if (spec.startsWith("file:")) {
    const p = spec.slice("file:".length);
    const name = basename2(resolve(p));
    return { kind: "file", name, path: p, spec };
  }
  if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("~")) {
    const name = basename2(resolve(spec));
    return { kind: "file", name, path: spec, spec: `file:${spec}` };
  }
  if (spec.startsWith("github:")) {
    return parseGithub(spec.slice("github:".length), spec);
  }
  const ghUrl = spec.match(/^https?:\/\/github\.com\/([^\/#]+\/[^\/#]+?)(?:\.git)?(?:#(.+))?\/?$/);
  if (ghUrl) {
    return parseGithub(`${ghUrl[1]}${ghUrl[2] ? `#${ghUrl[2]}` : ""}`, spec);
  }
  if (!spec.startsWith("@") && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:#.+)?$/.test(spec)) {
    return parseGithub(spec, spec);
  }
  return { kind: "npm", name: spec.replace(/@[^/]+\//, "").replace(/@.*$/, ""), spec };
}
function parseGithub(body, original) {
  const [repoPart, ref] = body.split("#", 2);
  const repo = repoPart.replace(/\.git$/, "");
  const name = repo.split("/").pop() || repo;
  return { kind: "git", name, repo, ref: ref || undefined, spec: original };
}
function pkgNameFromSpec(parsed) {
  return parsed.name;
}
function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed with exit code ${r.status ?? "unknown"}`);
  }
}
function runCapture(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}
function initProject(cwd, opts = {}) {
  const root = resolve(cwd, opts.dir ?? ".");
  ensureDir(root);
  const created = [];
  const ext = opts.json ? "trag" : "tgs";
  const configName = opts.json ? "trag.config.json" : "trag.config.tgs";
  const configPath = join2(root, configName);
  const hasAnyConfig = existsSync(join2(root, "trag.config.tgs")) || existsSync(join2(root, "trag.config.trag")) || existsSync(join2(root, "trag.config.json"));
  if (opts.force || !hasAnyConfig) {
    const config = opts.web ? { inputDir: "assets/trag", outputDir: "dist", target: "es2022", style: "expanded", dependencies: {} } : { inputDir: "src", outputDir: "dist", target: "es2022", style: "expanded", dependencies: {} };
    if (opts.json)
      writeJsonFile(configPath, config);
    else
      writeFileSafe(configPath, formatTragConfig(config));
    created.push(configPath);
  }
  if (opts.web) {
    const htmlPath = join2(root, "index.html");
    if (opts.force || !existsSync(htmlPath)) {
      ensureDir(dirname2(htmlPath));
      writeFileSafe(htmlPath, `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>TRAGScript App</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="./assets/trag/app.js"></script>
  </body>
</html>
`);
      created.push(htmlPath);
    }
    const appPath = join2(root, "assets", "trag", `app.${ext}`);
    if (opts.force || !existsSync(appPath)) {
      ensureDir(dirname2(appPath));
      writeFileSync2(appPath, `export function main(): void {
  console.log("Hello from TRAGScript")
}

main()
`, "utf8");
      created.push(appPath);
    }
  } else {
    const mainPath = join2(root, "src", `main.${ext}`);
    if (opts.force || !existsSync(mainPath)) {
      ensureDir(dirname2(mainPath));
      writeFileSafe(mainPath, `var x = 0
loop {
  x += 1
  puts(x)
  break if x == 5
}
`);
      created.push(mainPath);
    }
  }
  return created;
}
function addDependency(cwd, spec, opts = {}) {
  const parsed = opts.npm ? { kind: "npm", name: npmName(spec), spec } : parseSpec(spec);
  const config = readTragConfig(cwd);
  config.dependencies ??= {};
  const lock = readLock(cwd);
  if (parsed.kind === "npm") {
    installNpm(cwd, spec);
    config.dependencies[parsed.name || spec] = `npm:${spec}`;
    lock.dependencies[parsed.name || spec] = { spec: `npm:${spec}`, resolved: `npm:${spec}`, kind: "npm" };
    writeTragConfig(cwd, config);
    writeLock(cwd, lock);
    return { name: parsed.name || spec, kind: "npm" };
  }
  const name = pkgNameFromSpec(parsed);
  const dest = join2(cwd, ".trag_modules", name);
  rmSync(dest, { recursive: true, force: true });
  ensureDir(dirname2(dest));
  if (parsed.kind === "file") {
    const src = resolve(cwd, parsed.path);
    if (!existsSync(src))
      throw new Error(`Local package not found: ${src}`);
    cpSync(src, dest, { recursive: true });
    config.dependencies[name] = parsed.spec;
    lock.dependencies[name] = { spec: parsed.spec, resolved: src, kind: "file" };
  } else {
    const url = parsed.repo.includes("://") ? parsed.repo : `https://github.com/${parsed.repo}.git`;
    const args = ["clone", "--depth", "1"];
    if (parsed.ref)
      args.push("--branch", parsed.ref);
    args.push(url, dest);
    const r = runCapture("git", args, cwd);
    if (r.status !== 0) {
      if (!spec.includes("/") && !spec.startsWith("github:")) {
        installNpm(cwd, spec);
        config.dependencies[name] = `npm:${spec}`;
        lock.dependencies[name] = { spec: `npm:${spec}`, resolved: `npm:${spec}`, kind: "npm" };
        writeTragConfig(cwd, config);
        writeLock(cwd, lock);
        return { name, kind: "npm" };
      }
      throw new Error(`git clone failed for ${spec}: ${r.stderr || r.stdout}`);
    }
    rmSync(join2(dest, ".git"), { recursive: true, force: true });
    config.dependencies[name] = parsed.spec;
    lock.dependencies[name] = { spec: parsed.spec, resolved: url + (parsed.ref ? `#${parsed.ref}` : ""), kind: "git" };
  }
  writeTragConfig(cwd, config);
  writeLock(cwd, lock);
  return { name, kind: parsed.kind };
}
function npmName(spec) {
  const m = spec.match(/^(@[^/]+\/[^@]+|[^@]+)(?:@.+)?$/);
  return m?.[1] ?? spec;
}
function installNpm(cwd, spec) {
  const bun = runCapture("bun", ["--version"], cwd);
  if (bun.status === 0) {
    run("bun", ["add", spec], cwd);
  } else {
    run("npm", ["install", spec], cwd);
  }
}
function installAll(cwd) {
  const config = readTragConfig(cwd);
  const deps = config.dependencies ?? {};
  const installed = [];
  for (const [name, spec] of Object.entries(deps)) {
    if (typeof spec !== "string")
      continue;
    if (spec.startsWith("npm:")) {
      installed.push(name);
      continue;
    }
    addDependency(cwd, spec, {});
    installed.push(name);
  }
  return installed;
}
function removeDependency(cwd, name) {
  const config = readTragConfig(cwd);
  const lock = readLock(cwd);
  const spec = config.dependencies?.[name];
  if (config.dependencies)
    delete config.dependencies[name];
  if (lock.dependencies)
    delete lock.dependencies[name];
  rmSync(join2(cwd, ".trag_modules", name), { recursive: true, force: true });
  if (typeof spec === "string" && spec.startsWith("npm:")) {
    const pkg = spec.slice("npm:".length);
    const bun = runCapture("bun", ["--version"], cwd);
    if (bun.status === 0)
      runCapture("bun", ["remove", pkg], cwd);
    else
      runCapture("npm", ["uninstall", pkg], cwd);
  }
  writeTragConfig(cwd, config);
  writeLock(cwd, lock);
}

// src/lavender.ts
var VERSION = "1.12.0";
var USAGE = `Usage: lav <command> [options]
       lavender <command> [options]

Commands:
  init [dir] [--web] [--json] [--force]   Scaffold a TRAGScript project
  add <spec> [--npm]                       Add a dependency (GitHub/local path/npm)
  install, i                               Install dependencies from trag.config.tgs/.json
  remove <name>, rm <name>                 Remove a dependency

Options:
  -h, --help                     Show this help
  -v, --version                  Show version

Examples:
  lav init
  lav init my-app --web
  lav init --json
  lav add owner/repo
  lav add owner/repo#v1.0.0
  lav add file:../my-lib
  lav add lodash --npm
  lav install
  lav remove my-lib
`;
function main(argv, io = {}) {
  const stdout = io.stdout ?? ((t) => process.stdout.write(t));
  const stderr = io.stderr ?? ((t) => process.stderr.write(t));
  const cwd = io.cwd ?? process.cwd();
  const args = [...argv];
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h" || args[0] === "help") {
    stdout(USAGE);
    return 0;
  }
  if (args[0] === "--version" || args[0] === "-v" || args[0] === "version") {
    stdout(`lav ${VERSION}
`);
    return 0;
  }
  const cmd = args.shift();
  try {
    switch (cmd) {
      case "init": {
        let dir;
        let web = false;
        let force = false;
        let json = false;
        for (const a of args) {
          if (a === "--web")
            web = true;
          else if (a === "--force" || a === "-f")
            force = true;
          else if (a === "--json")
            json = true;
          else if (a === "--help" || a === "-h") {
            stdout(USAGE);
            return 0;
          } else if (a.startsWith("-")) {
            stderr(`lav: unknown option '${a}'
`);
            return 1;
          } else if (!dir)
            dir = a;
          else {
            stderr(`lav: unexpected argument '${a}'
`);
            return 1;
          }
        }
        const created = initProject(cwd, { dir, web, force, json });
        if (created.length === 0) {
          stdout(`Nothing to do (files already exist, use --force to overwrite).
`);
        } else {
          for (const f of created)
            stdout(`created ${f}
`);
        }
        return 0;
      }
      case "add": {
        let spec;
        let npm = false;
        for (const a of args) {
          if (a === "--npm")
            npm = true;
          else if (a === "--help" || a === "-h") {
            stdout(USAGE);
            return 0;
          } else if (a.startsWith("-")) {
            stderr(`lav: unknown option '${a}'
`);
            return 1;
          } else if (!spec)
            spec = a;
          else {
            stderr(`lav: unexpected argument '${a}'
`);
            return 1;
          }
        }
        if (!spec) {
          stderr(`lav: missing package spec
`);
          return 1;
        }
        const result = addDependency(cwd, spec, { npm });
        stdout(`added ${result.name} (${result.kind})
`);
        return 0;
      }
      case "install":
      case "i": {
        if (args.includes("--help") || args.includes("-h")) {
          stdout(USAGE);
          return 0;
        }
        const spec = args.find((a) => !a.startsWith("-"));
        if (spec) {
          const npm = args.includes("--npm");
          const result = addDependency(cwd, spec, { npm });
          stdout(`added ${result.name} (${result.kind})
`);
          return 0;
        }
        const installed = installAll(cwd);
        if (installed.length === 0)
          stdout(`No dependencies to install.
`);
        else
          stdout(`installed ${installed.length} dependenc${installed.length === 1 ? "y" : "ies"}
`);
        return 0;
      }
      case "remove":
      case "rm":
      case "uninstall": {
        const name = args.find((a) => !a.startsWith("-"));
        if (!name) {
          stderr(`lav: missing package name
`);
          return 1;
        }
        removeDependency(cwd, name);
        stdout(`removed ${name}
`);
        return 0;
      }
      default:
        stderr(`lav: unknown command '${cmd}'
${USAGE}`);
        return 1;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`lav: ${message}
`);
    return 1;
  }
}
function isMainModule() {
  const meta = import.meta;
  if (typeof meta.main === "boolean")
    return meta.main;
  const entry = process.argv[1];
  if (entry === undefined)
    return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(selfPath);
  } catch {
    return resolve2(entry) === resolve2(selfPath);
  }
}
if (isMainModule()) {
  process.exitCode = main(process.argv.slice(2));
}
export {
  main
};
