import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { main as lavMain } from "../src/lavender.ts";
import { compile, transpile } from "../src/compiler.ts";

const TEMP_DIRS: string[] = [];
const REPO_ROOT = resolve(import.meta.dir, "..");

function makeTempDir(prefix = "trag-lav-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

function runLav(argv: string[], cwd: string) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = lavMain(argv, {
    cwd,
    stdout: (t: string) => stdout.push(t),
    stderr: (t: string) => stderr.push(t),
  });
  return { code, stdout: stdout.join(""), stderr: stderr.join("") };
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("lavender (lav) package manager", () => {
  it("reports version and help", () => {
    const v = runLav(["--version"], process.cwd());
    expect(v.code).toBe(0);
    expect(v.stdout).toContain("lav 1.12.0");

    const h = runLav(["--help"], process.cwd());
    expect(h.code).toBe(0);
    expect(h.stdout).toContain("lav init");
    expect(h.stdout).toContain("lav add");
  });

  it("lav init scaffolds a project and respects --force", () => {
    const dir = makeTempDir();
    const r = runLav(["init"], dir);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "trag.config.tgs"))).toBe(true);
    expect(existsSync(join(dir, "src", "main.tgs"))).toBe(true);

    const config = readFileSync(join(dir, "trag.config.tgs"), "utf8");
    expect(config).toContain('inputDir: "src"');
    expect(config).toContain('outputDir: "dist"');
    expect(config).toContain('dependencies: {}');

    const r2 = runLav(["init"], dir);
    expect(r2.code).toBe(0);
    expect(r2.stdout.toLowerCase()).toContain("nothing");

    const r3 = runLav(["init", "--force"], dir);
    expect(r3.code).toBe(0);
    expect(r3.stdout).toContain("created");
  });

  it("lav init --web scaffolds web project", () => {
    const dir = makeTempDir();
    const r = runLav(["init", "--web"], dir);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "index.html"))).toBe(true);
    expect(existsSync(join(dir, "assets", "trag", "app.tgs"))).toBe(true);
    const html = readFileSync(join(dir, "index.html"), "utf8");
    expect(html).toContain('src="./assets/trag/app.js"');
    const config = readFileSync(join(dir, "trag.config.tgs"), "utf8");
    expect(config).toContain('inputDir: "assets/trag"');
  });

  it("lav init --json scaffolds legacy json project (and --web uses .trag)", () => {
    const dir = makeTempDir();
    const r = runLav(["init", "--json"], dir);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "trag.config.json"))).toBe(true);
    expect(existsSync(join(dir, "src", "main.trag"))).toBe(true);
    expect(existsSync(join(dir, "trag.config.tgs"))).toBe(false);
    const config = JSON.parse(readFileSync(join(dir, "trag.config.json"), "utf8"));
    expect(config.inputDir).toBe("src");
    expect(config.outputDir).toBe("dist");
    expect(config.dependencies).toEqual({});

    const webDir = makeTempDir();
    const w = runLav(["init", "--web", "--json"], webDir);
    expect(w.code).toBe(0);
    expect(existsSync(join(webDir, "index.html"))).toBe(true);
    expect(existsSync(join(webDir, "assets", "trag", "app.trag"))).toBe(true);
    expect(existsSync(join(webDir, "trag.config.json"))).toBe(true);
  });

  it("supports local lav add / lav install / lav remove and lav.lock.json", () => {
    const dir = makeTempDir();
    runLav(["init"], dir);

    // create a local library
    const libDir = makeTempDir("trag-lib-");
    mkdirSync(join(libDir, "src"), { recursive: true });
    writeFileSync(join(libDir, "src", "index.trag"), [
      "export function greet(name: string): string {",
      "  return \"hello \" + name",
      "}",
      "",
    ].join("\n"), "utf8");
    writeFileSync(join(libDir, "trag.config.json"), JSON.stringify({ main: "src/index.trag" }, null, 2));

    const add = runLav(["add", `file:${libDir}`], dir);
    expect(add.code).toBe(0);
    expect(add.stdout).toContain("added");

    const lockPath = join(dir, "lav.lock.json");
    expect(existsSync(lockPath)).toBe(true);
    const lock = JSON.parse(readFileSync(lockPath, "utf8"));
    const depKeys = Object.keys(lock.dependencies ?? {});
    expect(depKeys.length).toBe(1);
    const depName = depKeys[0]!;
    expect(existsSync(join(dir, ".trag_modules", depName, "src", "index.trag"))).toBe(true);

    const cfgPath = existsSync(join(dir, "trag.config.tgs")) ? join(dir, "trag.config.tgs") : join(dir, "trag.config.json");
    const cfgRaw = readFileSync(cfgPath, "utf8");
    const config = cfgPath.endsWith(".json") ? JSON.parse(cfgRaw) : { dependencies: Object.fromEntries([...cfgRaw.matchAll(/([A-Za-z0-9_.-]+)\s*:\s*"([^"]+)"/g)].map(m => [m[1], m[2]])) };
    // config may be in clean format; just check the dependency is recorded
    expect(cfgRaw).toContain("file:");

    // lav install (reinstalls from config)
    rmSync(join(dir, ".trag_modules"), { recursive: true, force: true });
    const inst = runLav(["install"], dir);
    expect(inst.code).toBe(0);
    expect(existsSync(join(dir, ".trag_modules", depName, "src", "index.trag"))).toBe(true);

    // lav remove
    const rm = runLav(["remove", depName], dir);
    expect(rm.code).toBe(0);
    expect(existsSync(join(dir, ".trag_modules", depName))).toBe(false);
    const cfgPath2 = existsSync(join(dir, "trag.config.tgs")) ? join(dir, "trag.config.tgs") : join(dir, "trag.config.json");
    const cfgRaw2 = readFileSync(cfgPath2, "utf8");
    expect(cfgRaw2).not.toContain(depName);
    const lock2 = JSON.parse(readFileSync(lockPath, "utf8"));
    expect(lock2.dependencies[depName]).toBeUndefined();
  });
});

describe(".trag_modules and .d.trag resolution", () => {
  it("resolves non-relative imports from .trag_modules as TRAGScript modules", async () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, ".trag_modules", "mylib"), { recursive: true });
    writeFileSync(join(dir, "trag.config.json"), JSON.stringify({ dependencies: { mylib: "file:../mylib" } }, null, 2));
    writeFileSync(join(dir, ".trag_modules", "mylib", "index.trag"), [
      "export function double(n: int): int {",
      "  return n * 2",
      "}",
      "export const label: string = \"mylib\"",
      "",
    ].join("\n"));

    const entry = join(dir, "main.trag");
    const source = [
      'import { double, label } from "mylib"',
      "export const result: int = double(21)",
      "export const name: string = label",
      "",
    ].join("\n");
    writeFileSync(entry, source, "utf8");

    const result = compile(source, { fileName: entry });
    expect(result.code).toContain('from "mylib"');

    // verify type-checking catches errors
    expect(() => compile([
      'import { double } from "mylib"',
      "const bad: string = double(1)",
      "",
    ].join("\n"), { fileName: entry })).toThrow();
  });

  it("supports .d.trag ambient declarations for external packages", () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, "types"), { recursive: true });
    writeFileSync(join(dir, "trag.config.json"), JSON.stringify({ dependencies: {} }, null, 2));
    writeFileSync(join(dir, "types", "globals.d.trag"), [
      "declare function hostGreeting(name: string): string",
      "declare const HOST_VERSION: int",
      "declare class HostBox {",
      "  value: int",
      "  constructor(value: int)",
      "  getValue(): int",
      "}",
      "",
    ].join("\n"), "utf8");

    const ok = compile([
      "const msg: string = hostGreeting(\"trag\")",
      "const v: int = HOST_VERSION",
      "const box = new HostBox(1)",
      "const n: int = box.getValue()",
      "println(msg)",
      "",
    ].join("\n"), { fileName: join(dir, "main.trag") });

    expect(ok.code).not.toContain("declare");
    expect(ok.code).toContain("hostGreeting");
    expect(ok.code).toContain("HOST_VERSION");

    expect(() => compile([
      "const bad: int = hostGreeting(\"trag\")",
      "",
    ].join("\n"), { fileName: join(dir, "main.trag") })).toThrow();
  });

  it("browser bundle safety: compiler bundles for browser", () => {
    const out = join(makeTempDir(), "compiler.browser.js");
    const r = spawnSync("bun", ["build", "src/compiler.ts", "--target=browser", "--outfile", out], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(r.status).toBe(0);
    expect(existsSync(out)).toBe(true);
    const js = readFileSync(out, "utf8");
    expect(js.length).toBeGreaterThan(1000);
  });
});
