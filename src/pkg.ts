import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve, basename } from "node:path";

export type TragConfig = {
  inputDir?: string;
  outputDir?: string;
  dependencies?: Record<string, string>;
  main?: string;
  [key: string]: unknown;
};

export type LavLock = {
  lockVersion: 1;
  dependencies: Record<string, { spec: string; resolved: string; kind: "git" | "file" | "npm" }>;
};

export function readJsonFile<T>(path: string): T | undefined {
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function writeJsonFile(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export function readTragConfig(cwd: string): TragConfig {
  return readJsonFile<TragConfig>(join(cwd, "trag.config.json")) ?? {};
}

export function writeTragConfig(cwd: string, config: TragConfig): void {
  writeJsonFile(join(cwd, "trag.config.json"), config);
}

export function readLock(cwd: string): LavLock {
  return readJsonFile<LavLock>(join(cwd, "lav.lock.json")) ?? { lockVersion: 1, dependencies: {} };
}

export function writeLock(cwd: string, lock: LavLock): void {
  writeJsonFile(join(cwd, "lav.lock.json"), lock);
}

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

export type ParsedSpec =
  | { kind: "file"; name: string; path: string; spec: string }
  | { kind: "git"; name: string; repo: string; ref?: string; spec: string }
  | { kind: "npm"; name: string; spec: string };

export function parseSpec(spec: string): ParsedSpec {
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
  // owner/repo or owner/repo#ref (github shorthand) - but not @scoped npm names
  if (!spec.startsWith("@") && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:#.+)?$/.test(spec)) {
    return parseGithub(spec, spec);
  }
  // npm package: @scope/name or bare name
  return { kind: "npm", name: spec.replace(/@[^/]+\//, "").replace(/@.*$/, ""), spec };
}

function parseGithub(body: string, original: string): ParsedSpec {
  const [repoPart, ref] = body.split("#", 2);
  const repo = repoPart!.replace(/\.git$/, "");
  const name = repo.split("/").pop() || repo;
  return { kind: "git", name, repo, ref: ref || undefined, spec: original };
}

function pkgNameFromSpec(parsed: ParsedSpec): string {
  return parsed.name;
}

function run(cmd: string, args: string[], cwd: string): void {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit" });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed with exit code ${r.status ?? "unknown"}`);
  }
}

function runCapture(cmd: string, args: string[], cwd: string): { status: number; stdout: string; stderr: string } {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

export function initProject(cwd: string, opts: { web?: boolean; force?: boolean; dir?: string } = {}): string[] {
  const root = resolve(cwd, opts.dir ?? ".");
  ensureDir(root);
  const created: string[] = [];

  const configPath = join(root, "trag.config.json");
  if (opts.force || !existsSync(configPath)) {
    const config: TragConfig = opts.web
      ? { inputDir: "assets/trag", outputDir: "dist", dependencies: {} }
      : { inputDir: "src", outputDir: "dist", dependencies: {} };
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
      writeFileSync(appPath, `export function main(): void {\n  console.log("Hello from TRAGScript")\n}\n\nmain()\n`, "utf8");
      created.push(appPath);
    }
  } else {
    const mainPath = join(root, "src", "main.trag");
    if (opts.force || !existsSync(mainPath)) {
      ensureDir(dirname(mainPath));
      writeFileSync(mainPath, `export function main(): void {\n  println("Hello from TRAGScript")\n}\n\nmain()\n`, "utf8");
      created.push(mainPath);
    }
  }

  return created;
}

export function addDependency(cwd: string, spec: string, opts: { npm?: boolean } = {}): { name: string; kind: "git" | "file" | "npm" } {
  const parsed = opts.npm ? ({ kind: "npm", name: npmName(spec), spec } as ParsedSpec) : parseSpec(spec);
  const config = readTragConfig(cwd);
  config.dependencies ??= {};
  const lock = readLock(cwd);

  if (parsed.kind === "npm") {
    installNpm(cwd, spec);
    // record in package.json is handled by npm/bun; also record spec in trag config for convenience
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
    if (!existsSync(src)) throw new Error(`Local package not found: ${src}`);
    cpSync(src, dest, { recursive: true });
    config.dependencies[name] = parsed.spec;
    lock.dependencies[name] = { spec: parsed.spec, resolved: src, kind: "file" };
  } else {
    const url = parsed.repo.includes("://") ? parsed.repo : `https://github.com/${parsed.repo}.git`;
    const args = ["clone", "--depth", "1"];
    if (parsed.ref) args.push("--branch", parsed.ref);
    args.push(url, dest);
    const r = runCapture("git", args, cwd);
    if (r.status !== 0) {
      // fallback: if spec looked like npm package name, install via npm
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
    // remove .git to keep it vendored/clean
    rmSync(join(dest, ".git"), { recursive: true, force: true });
    config.dependencies[name] = parsed.spec;
    lock.dependencies[name] = { spec: parsed.spec, resolved: url + (parsed.ref ? `#${parsed.ref}` : ""), kind: "git" };
  }

  writeTragConfig(cwd, config);
  writeLock(cwd, lock);
  return { name, kind: parsed.kind };
}

function npmName(spec: string): string {
  // @scope/pkg@1.0.0 or pkg@1.0.0
  const m = spec.match(/^(@[^/]+\/[^@]+|[^@]+)(?:@.+)?$/);
  return m?.[1] ?? spec;
}

function installNpm(cwd: string, spec: string): void {
  // prefer bun if available
  const bun = runCapture("bun", ["--version"], cwd);
  if (bun.status === 0) {
    run("bun", ["add", spec], cwd);
  } else {
    run("npm", ["install", spec], cwd);
  }
}

export function installAll(cwd: string): string[] {
  const config = readTragConfig(cwd);
  const deps = config.dependencies ?? {};
  const installed: string[] = [];
  for (const [name, spec] of Object.entries(deps)) {
    if (typeof spec !== "string") continue;
    if (spec.startsWith("npm:")) {
      // npm deps are managed by package manager; skip here (or could install)
      installed.push(name);
      continue;
    }
    // If already installed and lock matches, skip? We'll reinstall deterministically.
    addDependency(cwd, spec, {});
    installed.push(name);
  }
  return installed;
}

export function removeDependency(cwd: string, name: string): void {
  const config = readTragConfig(cwd);
  const lock = readLock(cwd);
  const spec = config.dependencies?.[name];
  if (config.dependencies) delete config.dependencies[name];
  if (lock.dependencies) delete lock.dependencies[name];
  // remove installed dir
  rmSync(join(cwd, ".trag_modules", name), { recursive: true, force: true });
  // if npm dep, try to uninstall
  if (typeof spec === "string" && spec.startsWith("npm:")) {
    const pkg = spec.slice("npm:".length);
    const bun = runCapture("bun", ["--version"], cwd);
    if (bun.status === 0) runCapture("bun", ["remove", pkg], cwd);
    else runCapture("npm", ["uninstall", pkg], cwd);
  }
  writeTragConfig(cwd, config);
  writeLock(cwd, lock);
}
