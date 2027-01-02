import { afterAll, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compile } from "../src/compiler.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const LIB_DIR = join(REPO_ROOT, "Lib");
const TEMP_DIRS: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-lib-test-"));
  TEMP_DIRS.push(dir);
  return dir;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function compileError(source: string): string {
  try {
    compile(source, { fileName: "lib-test.trag" });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("Expected compilation to fail");
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("Lib standard libraries", () => {
  it("bumps package metadata to 1.11.1 and ships Lib", () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      version: string;
      files: string[];
    };
    const vscode = JSON.parse(
      readFileSync(join(REPO_ROOT, "editors", "vscode", "package.json"), "utf8"),
    ) as { version: string };
    expect(pkg.version).toBe("1.11.1");
    expect(vscode.version).toBe("1.11.1");
    expect(pkg.files).toContain("Lib");
    expect(existsSync(join(LIB_DIR, "README.md"))).toBe(true);
    for (const name of ["math", "python", "ruby", "lua"]) {
      expect(existsSync(join(LIB_DIR, `${name}.trag`))).toBe(true);
    }
  });

  it("type-checks bare trag/math imports including Vec2 methods", () => {
    const result = compile(
      [
        'import { lerp, clamp, deg2rad, rad2deg, distance2D, Vec2 } from "trag/math"',
        "const v: Vec2 = new Vec2(3, 4)",
        "const w: Vec2 = v.add(new Vec2(1, 1))",
        "const length: float = v.length()",
        "const dist: float = v.distanceTo(w)",
        "const interpolated: float = lerp(0, 10, 0.5)",
        "const bounded: float = clamp(15, 0, 10)",
        "const degrees: float = rad2deg(deg2rad(180))",
        "const distance: float = distance2D(0, 0, 3, 4)",
        "puts(interpolated, bounded, degrees, distance, length, dist)",
      ].join("\n"),
      { fileName: "main.trag" },
    );
    expect(result.code).toContain(
      'import { lerp, clamp, deg2rad, rad2deg, distance2D, Vec2 } from "trag/math";',
    );
    expect(result.code).toContain("new Vec2(3, 4)");
    expect(result.code).toContain("v.length()");

    const bad = compileError(
      'import { Vec2 } from "trag/math"\nconst v: Vec2 = new Vec2("x", "y")',
    );
    expect(bad).toContain("Argument 1 to constructor of 'Vec2' must be of type 'float'");
  });

  it("type-checks namespace imports from trag/python", () => {
    const result = compile(
      [
        'import * as Py from "trag/python"',
        "const nums: int[] = Py.range(1, 4)",
        "const pairs = Py.enumerate(nums)",
        "const count: int = Py.len(nums)",
        'const textLength: int = Py.len("hello")',
        "const ordered = Py.sorted(nums)",
        "const backwards = Py.reversed(nums)",
        "const total: float = Py.sum(nums)",
        "puts(count, textLength, total, pairs, ordered, backwards)",
      ].join("\n"),
      { fileName: "main.trag" },
    );
    expect(result.code).toContain('import * as Py from "trag/python";');
    expect(result.code).toContain("Py.len(nums)");
    expect(result.code).not.toContain("Py.length(nums)");

    const bad = compileError(
      'import * as Py from "trag/python"\nconst bad: String = Py.sum([1, 2])',
    );
    expect(bad).toContain("Cannot assign value of type 'float' to 'bad' of type 'String'");
  });

  it("resolves nested trag/ imports from trag/ruby and named aliases from trag/lua", () => {
    const result = compile(
      [
        'import { rand, clamp as rubyClamp, repeatStr } from "trag/ruby"',
        'import { tableInsert, tableRemove, tableConcat } from "trag/lua"',
        "const n: int = rand(10)",
        "const c: float = rubyClamp(20, 0, 10)",
        'const repeated: String = repeatStr("ab", 3)',
        "const table: dynamic[] = []",
        "tableInsert(table, 1)",
        "const removed: dynamic = tableRemove(table)",
        'const joined: String = tableConcat(table, ",")',
        "puts(n, c, repeated, removed, joined)",
      ].join("\n"),
      { fileName: "main.trag" },
    );
    expect(result.code).toContain(
      'import { rand, clamp as rubyClamp, repeatStr } from "trag/ruby";',
    );
    expect(result.code).toContain(
      'import { tableInsert, tableRemove, tableConcat } from "trag/lua";',
    );
  });

  it("accepts explicit extensions and reports unknown or invalid library specifiers", () => {
    expect(() =>
      compile('import { lerp } from "trag/math.trag"\nputs(lerp(0, 1, 0.5))', {
        fileName: "main.trag",
      }),
    ).not.toThrow();

    const missing = compileError('import { x } from "trag/missing"\nputs(x)');
    expect(missing).toContain("Cannot resolve built-in library 'trag/missing'");
    expect(missing).toContain(join(LIB_DIR, "missing.trag"));

    expect(compileError('import { x } from "trag/"\nputs(x)')).toContain(
      "Invalid built-in library import 'trag/'",
    );
    expect(compileError('import { x } from "trag/../math"\nputs(x)')).toContain(
      "Invalid built-in library import 'trag/../math'",
    );

    const missingExport = compileError(
      'import { nope } from "trag/math"\nputs(nope)',
    );
    expect(missingExport).toContain("Module 'trag/math' does not export 'nope'");
  });

  it("falls back to embedded library sources when no filesystem is available", () => {
    const offlineHost = { readFile: () => undefined };
    const result = compile(
      [
        'import { lerp, Vec2 } from "trag/math"',
        'import * as Py from "trag/python"',
        'import { repeatStr } from "trag/ruby"',
        'import { tableInsert } from "trag/lua"',
        "const v = new Vec2(3, 4)",
        "const out: float = lerp(0, 10, 0.5) + v.length() + Py.sum([1, 2])",
        "const size: int = Py.len(Py.range(3))",
        'const label: String = repeatStr("x", 3)',
        "const t: dynamic[] = []",
        "tableInsert(t, 1)",
        "puts(out, size, label)",
      ].join("\n"),
      { fileName: "browser.trag", moduleHost: offlineHost },
    );
    expect(result.code).toContain('from "trag/math";');
    expect(result.code).toContain('from "trag/python";');
    expect(result.code).toContain('from "trag/ruby";');
    expect(result.code).toContain('from "trag/lua";');
  });

  it("compiles and runs every bundled library", async () => {
    const dir = tempDir();
    const pkgDir = join(dir, "node_modules", "trag");
    mkdirSync(pkgDir, { recursive: true });
    writeFile(join(pkgDir, "package.json"), JSON.stringify({ name: "trag", type: "module" }));
    for (const name of ["math", "python", "ruby", "lua"]) {
      const sourcePath = join(LIB_DIR, `${name}.trag`);
      const result = compile(readFileSync(sourcePath, "utf8"), {
        fileName: sourcePath,
      });
      writeFile(join(pkgDir, `${name}.js`), result.code);
    }

    const load = async (name: string): Promise<any> => {
      const url = pathToFileURL(join(pkgDir, `${name}.js`)).href;
      return await import(`${url}?t=${Date.now()}-${Math.random()}`);
    };

    const math = await load("math");
    expect(math.lerp(0, 10, 0.5)).toBe(5);
    expect(math.clamp(5, 0, 10)).toBe(5);
    expect(math.clamp(-2, 0, 10)).toBe(0);
    expect(math.clamp(20, 0, 10)).toBe(10);
    expect(math.deg2rad(180)).toBeCloseTo(Math.PI);
    expect(math.rad2deg(Math.PI)).toBeCloseTo(180);
    expect(math.distance2D(0, 0, 3, 4)).toBe(5);
    const vec = new math.Vec2(3, 4);
    expect(vec.length()).toBe(5);
    expect(vec.add(new math.Vec2(1, 1))).toEqual(new math.Vec2(4, 5));
    expect(vec.scale(2)).toEqual(new math.Vec2(6, 8));
    expect(vec.distanceTo(new math.Vec2(0, 0))).toBe(5);

    const py = await load("python");
    expect(py.range(5)).toEqual([0, 1, 2, 3, 4]);
    expect(py.range(1, 4)).toEqual([1, 2, 3]);
    expect(py.range(5, 0, -2)).toEqual([5, 3, 1]);
    expect(py.range(2, 2)).toEqual([]);
    expect(py.enumerate(["a", "b"])).toEqual([
      [0, "a"],
      [1, "b"],
    ]);
    expect(py.len("hello")).toBe(5);
    expect(py.len([1, 2, 3])).toBe(3);
    const unsorted = [3, 1, 2];
    expect(py.sorted(unsorted)).toEqual([1, 2, 3]);
    expect(unsorted).toEqual([3, 1, 2]);
    expect(py.reversed([1, 2, 3])).toEqual([3, 2, 1]);
    expect(py.sum([1, 2, 3])).toBe(6);

    const ruby = await load("ruby");
    expect(ruby.clamp(12, 0, 10)).toBe(10);
    expect(ruby.clamp(-1, 0, 10)).toBe(0);
    expect(ruby.repeatStr("ab", 3)).toBe("ababab");
    expect(ruby.repeatStr("ab", 0)).toBe("");
    const value = ruby.rand(10);
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(10);

    const lua = await load("lua");
    const table = [1, 2];
    lua.tableInsert(table, 3);
    expect(table).toEqual([1, 2, 3]);
    expect(lua.tableRemove(table)).toBe(3);
    expect(table).toEqual([1, 2]);
    expect(lua.tableRemove(table, 0)).toBe(1);
    expect(table).toEqual([2]);
    expect(lua.tableRemove([], 0)).toBe(null);
    expect(lua.tableConcat([1, 2, 3], "-")).toBe("1-2-3");
    expect(lua.tableConcat(["a", "b"])).toBe("ab");
  });

  it("bundles src/compiler.ts for browsers with embedded libraries", async () => {
    const dir = tempDir();
    const outfile = join(dir, "compiler.browser.js");
    const build = spawnSync(
      "bun",
      ["build", join(REPO_ROOT, "src", "compiler.ts"), "--target=browser", "--outfile", outfile],
      { cwd: REPO_ROOT, encoding: "utf8" },
    );
    expect(build.status).toBe(0);
    expect(existsSync(outfile)).toBe(true);

    const browserCompiler: any = await import(
      `${pathToFileURL(outfile).href}?t=${Date.now()}`
    );
    const result = browserCompiler.compile(
      [
        'import { lerp, Vec2 } from "trag/math"',
        'import * as Py from "trag/python"',
        "const v = new Vec2(3, 4)",
        "const out: float = lerp(0, 10, 0.5) + v.length() + Py.sum(Py.range(3))",
        "puts(out)",
      ].join("\n"),
      { fileName: "browser.trag" },
    );
    expect(result.code).toContain('from "trag/math";');
    expect(result.code).toContain('from "trag/python";');
  });
});
