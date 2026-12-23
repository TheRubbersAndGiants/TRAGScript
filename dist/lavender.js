#!/usr/bin/env node

// src/lavender.ts
import { resolve as resolve2 } from "node:path";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// src/pkg.ts
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve, basename } from "node:path";
function readJsonFile(path) {
  if (!existsSync(path))
    return;
  return JSON.parse(readFileSync(path, "utf8"));
}
function writeJsonFile(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + `
`, "utf8");
}
function readTragConfig(cwd) {
  return readJsonFile(join(cwd, "trag.config.json")) ?? {};
}
function writeTragConfig(cwd, config) {
  writeJsonFile(join(cwd, "trag.config.json"), config);
}
function readLock(cwd) {
  return readJsonFile(join(cwd, "lav.lock.json")) ?? { lockVersion: 1, dependencies: {} };
}
function writeLock(cwd, lock) {
  writeJsonFile(join(cwd, "lav.lock.json"), lock);
}
function ensureDir(path) {
  mkdirSync(path, { recursive: true });
}
function parseSpec(spec) {
  if (spec.startsWith("file:")) {
    const p = spec.slice("file:".length);
    const name = basename(resolve(p));
    return { kind: "file", name, path: p, spec };
  }
  if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("~")) {
    const name = basename(resolve(spec));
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
  const configPath = join(root, "trag.config.json");
  if (opts.force || !existsSync(configPath)) {
    const config = opts.web ? { inputDir: "assets/trag", outputDir: "dist", dependencies: {} } : { inputDir: "src", outputDir: "dist", dependencies: {} };
    writeTragConfig(root, config);
    created.push(configPath);
  }
  if (opts.web) {
    const htmlPath = join(root, "index.html");
    if (opts.force || !existsSync(htmlPath)) {
      ensureDir(dirname(htmlPath));
      writeFileSync(htmlPath, `<!doctype html>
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
`, "utf8");
      created.push(htmlPath);
    }
    const appPath = join(root, "assets", "trag", "app.trag");
    if (opts.force || !existsSync(appPath)) {
      ensureDir(dirname(appPath));
      writeFileSync(appPath, `export function main(): void {
  console.log("Hello from TRAGScript")
}

main()
`, "utf8");
      created.push(appPath);
    }
  } else {
    const mainPath = join(root, "src", "main.trag");
    if (opts.force || !existsSync(mainPath)) {
      ensureDir(dirname(mainPath));
      writeFileSync(mainPath, `export function main(): void {
  println("Hello from TRAGScript")
}

main()
`, "utf8");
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
  const dest = join(cwd, ".trag_modules", name);
  rmSync(dest, { recursive: true, force: true });
  ensureDir(dirname(dest));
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
    rmSync(join(dest, ".git"), { recursive: true, force: true });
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
  rmSync(join(cwd, ".trag_modules", name), { recursive: true, force: true });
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
var VERSION = "1.4.0";
var USAGE = `Usage: lav <command> [options]
       lavender <command> [options]

Commands:
  init [dir] [--web] [--force]   Scaffold a TRAGScript project
  add <spec> [--npm]             Add a dependency (GitHub/local path/npm)
  install, i                     Install dependencies from trag.config.json
  remove <name>, rm <name>       Remove a dependency

Options:
  -h, --help                     Show this help
  -v, --version                  Show version

Examples:
  lav init
  lav init my-app --web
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
        for (const a of args) {
          if (a === "--web")
            web = true;
          else if (a === "--force" || a === "-f")
            force = true;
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
        const created = initProject(cwd, { dir, web, force });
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
