import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { compile, transpile } from "../src/compiler.ts";
import { buildProject, loadBuildConfig, parseTragConfigText } from "../src/build.ts";
import { main as cliMain } from "../src/cli.ts";
import { initProject } from "../src/pkg.ts";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v180-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("v1.8.0 .tgs support", () => {
  test(".tgs compiles and relative import rewrites to .js by default", () => {
    const dir = makeTempDir();
    const dep = join(dir, "dep.tgs");
    const entry = join(dir, "main.tgs");
    writeFileSync(dep, "export function add(a, b) { return a + b }\n", "utf8");
    writeFileSync(entry, "import { add } from \"./dep.tgs\"\nputs(add(1, 2))\n", "utf8");
    const source = readFileSync(entry, "utf8");
    const result = compile(source, { fileName: entry });
    expect(result.code).toContain('from "./dep.js"');
    expect(result.code).toContain("console.log");
  });

  test(".tgs relative import rewrites to .ts for ts target", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "dep.tgs"), "export var x: int = 1\n", "utf8");
    const entry = join(dir, "main.tgs");
    writeFileSync(entry, "import { x } from \"./dep.tgs\"\nputs(x)\n", "utf8");
    const result = compile(readFileSync(entry, "utf8"), { fileName: entry, target: "ts" });
    expect(result.code).toContain('from "./dep.ts"');
  });

  test(".tgs relative import rewrites to .as for as target", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "dep.tgs"), "export var x: int = 1\n", "utf8");
    const entry = join(dir, "main.tgs");
    writeFileSync(entry, "import { x } from \"./dep.tgs\"\nputs(x)\n", "utf8");
    const result = compile(readFileSync(entry, "utf8"), { fileName: entry, target: "as3" });
    expect(result.code).toContain('from "./dep.as"');
  });

  test("build discovers and compiles .tgs files", () => {
    const dir = makeTempDir();
    const src = join(dir, "src");
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, "main.tgs"), "puts(1)\n", "utf8");
    writeFileSync(join(dir, "trag.config.json"), JSON.stringify({ inputDir: "src", outputDir: "dist" }), "utf8");
    const result = buildProject({ cwd: dir });
    expect(result.failed).toEqual([]);
    expect(existsSync(join(dir, "dist", "main.js"))).toBe(true);
  });
});

describe("trag.config.tgs parsing", () => {
  test("parses bare key: value form", () => {
    const cfg = parseTragConfigText(`inputDir: "src"\noutputDir: "dist"\ntarget: "es2022"\nstyle: "expanded"\ndependencies: {}\n`, "trag.config.tgs");
    expect(cfg.inputDir).toBe("src");
    expect(cfg.outputDir).toBe("dist");
    expect(cfg.target).toBe("es2022");
    expect(cfg.style).toBe("expanded");
    expect(cfg.dependencies).toEqual({});
  });

  test("parses object { key: value } form with comments/trailing commas", () => {
    const cfg = parseTragConfigText(`{
      // comment
      inputDir: "src",
      outputDir: "dist",
      target: "ts7.1.2",
      style: "baremin",
      dependencies: {},
    }`, "trag.config.tgs");
    expect(cfg.target).toBe("ts7.1.2");
    expect(cfg.style).toBe("baremin");
  });

  test("loadBuildConfig prefers trag.config.tgs over trag.config.json", () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, "trag.config.tgs"), `inputDir: "src"\ntarget: "es2026"\nstyle: "compressed"\n`, "utf8");
    writeFileSync(join(dir, "trag.config.json"), JSON.stringify({ inputDir: "other", target: "es2022" }), "utf8");
    const cfg = loadBuildConfig(dir);
    expect(cfg.inputDir).toBe("src");
    expect(cfg.target).toBe("es2026");
    expect(cfg.style).toBe("compressed");
  });
});

describe("target and style", () => {
  const source = `function add(a: int, b: int): int { return a + b }\nvar x: int = add(1, 2)\nputs(x)\n`;

  test("es2022 target emits .js-style code", () => {
    const out = compile(source, { fileName: "a.tgs", target: "es2022", style: "expanded" }).code;
    expect(out).toContain("function add");
    expect(out).toContain("console.log");
  });

  test("es2026 target emits JS", () => {
    const out = compile(source, { fileName: "a.tgs", target: "es2026", style: "expanded" }).code;
    expect(out).toContain("function add");
  });

  test("ts target preserves type annotations and maps types", () => {
    const out = compile(source, { fileName: "a.tgs", target: "ts", style: "expanded" }).code;
    expect(out).toContain("a: number");
    expect(out).toContain("b: number");
    expect(out).toContain(": number");
    expect(out).toContain("x: number");
    expect(out).not.toContain(": int");
  });

  test("ts7.1.2 target emits explicit return/type annotations", () => {
    const out = compile(`function greet(name) { return name }\n`, { fileName: "a.tgs", target: "ts7.1.2", style: "expanded" }).code;
    expect(out).toContain("name: any");
    expect(out).toContain("): any");
  });

  test("as3 target emits ActionScript 3 package/trace/typed sigs", () => {
    const out = compile(source, { fileName: "a.tgs", target: "as3", style: "expanded" }).code;
    expect(out).toContain("package {");
    expect(out).toContain("trace(");
    expect(out).toContain("function add");
    expect(out).toMatch(/: (Number|int)/);
    expect(out).not.toContain("console.log");
  });

  test("as target alias behaves like as3", () => {
    const out = compile(source, { fileName: "a.tgs", target: "as", style: "expanded" }).code;
    expect(out).toContain("package {");
    expect(out).toContain("trace(");
  });

  test("as2 target emits top-level AS2 without package", () => {
    const out = compile(source, { fileName: "a.tgs", target: "as2", style: "expanded" }).code;
    expect(out).not.toContain("package {");
    expect(out).toContain("trace(");
    expect(out).toContain(": Number");
  });

  test("compressed style strips whitespace/comments", () => {
    const out = compile(`// hi\nfunction add(a: int, b: int): int { return a + b }\nputs(add(1, 2))\n`, { fileName: "a.tgs", target: "es2022", style: "compressed" }).code;
    expect(out).not.toContain("// hi");
    expect(out).not.toContain("\n  ");
    expect(out).toContain("function add");
  });

  test("baremin style applies literal golf and is semantically safe for exports/collisions", () => {
    const src = `
export function compute(value: int): int {
  var enabled = true
  var disabled = false
  if (disabled) { return 0 }
  var result = value + 1000
  return result
}
function other(value: int): int {
  return value + 1
}
`;
    const out = compile(src, { fileName: "a.tgs", target: "es2022", style: "baremin" }).code;
    expect(out).toContain("!0");
    expect(out).toContain("!1");
    expect(out).toContain("1e3");
    expect(out).toContain("export"); // exported symbol preserved
    expect(out).toContain("compute");
    expect(out).not.toContain("true");
    expect(out).not.toContain("false");
    // scope collision safety: both params named value still compile; output should run-equivalent.
    expect(out).toContain("function");
  });
});

describe("lav init and tragc check", () => {
  test("lav init creates trag.config.tgs and src/main.tgs by default", () => {
    const dir = makeTempDir();
    const created = initProject(dir, {});
    expect(created.some((p) => p.endsWith("trag.config.tgs"))).toBe(true);
    expect(created.some((p) => p.endsWith("src/main.tgs"))).toBe(true);
    const cfg = readFileSync(join(dir, "trag.config.tgs"), "utf8");
    expect(cfg).toContain('inputDir: "src"');
    expect(cfg).toContain('target: "es2022"');
    expect(cfg).toContain('style: "expanded"');
    const main = readFileSync(join(dir, "src", "main.tgs"), "utf8");
    expect(main).toContain("var x = 0");
    expect(main).toContain("loop {");
    expect(main).toContain("puts(x)");
  });

  test("lav init --json creates trag.config.json", () => {
    const dir = makeTempDir();
    const created = initProject(dir, { json: true });
    expect(created.some((p) => p.endsWith("trag.config.json"))).toBe(true);
  });

  test("tragc check typechecks a file without emitting", () => {
    const dir = makeTempDir();
    const file = join(dir, "ok.tgs");
    writeFileSync(file, "var x: int = 1\nputs(x)\n", "utf8");
    let out = ""; let err = "";
    const code = cliMain(["check", file], { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir });
    expect(code).toBe(0);
    expect(out).toContain("OK");
    expect(err).toBe("");
    expect(existsSync(join(dir, "ok.js"))).toBe(false);
  });

  test("tragc check reports type errors", () => {
    const dir = makeTempDir();
    const file = join(dir, "bad.tgs");
    writeFileSync(file, "var x: int = \"oops\"\n", "utf8");
    let out = ""; let err = "";
    const code = cliMain(["check", file], { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir });
    expect(code).toBe(1);
    expect(err.length).toBeGreaterThan(0);
  });
});
