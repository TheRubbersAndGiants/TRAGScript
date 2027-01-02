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
import { compile, transpile } from "../src/compiler.ts";
import { decodeSourceMap, mapGeneratedPosition } from "../src/diagnostics.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const CLI_PATH = join(REPO_ROOT, "src", "cli.ts");
const TEMP_DIRS: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v140-"));
  TEMP_DIRS.push(dir);
  return dir;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function compileError(source: string): Error {
  try {
    compile(source, { fileName: "v140.trag", sourceMap: false });
  } catch (error) {
    if (error instanceof Error) return error;
    return new Error(String(error));
  }
  throw new Error("Expected compilation to fail");
}

function runSource(source: string): unknown[] {
  const code = compile(source, { fileName: "v140.trag", sourceMap: false }).code;
  const logs: unknown[][] = [];
  const fakeConsole = {
    log: (...args: unknown[]) => {
      logs.push(args);
    },
  };
  const fn = new Function("console", code) as (console: typeof fakeConsole) => void;
  fn(fakeConsole);
  return logs.map((args) => (args.length === 1 ? args[0] : args));
}

function runCli(args: string[], env?: Record<string, string>) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: env ?? process.env,
    timeout: 60000,
  });
}

afterAll(() => {
  for (const dir of TEMP_DIRS) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("v1.4.0 language DX", () => {
  it("supports exclusive ranges and optional steps", () => {
    const logs = runSource(
      [
        'puts((0..10 step 2).join(","))',
        'puts((0..<10 step 2).join(","))',
        'puts((10..0 step -2).join(","))',
        'puts((10..<0 step -2).join(","))',
        'puts((0..<5).join(","))',
        'puts((3...3).join(","))',
      ].join("\n"),
    );
    expect(logs).toEqual([
      "0,2,4,6,8,10",
      "0,2,4,6,8",
      "10,8,6,4,2,0",
      "10,8,6,4,2",
      "0,1,2,3,4",
      "",
    ]);

    const usesRanges = transpile(
      "for (const i of 0..<5 step 2) { puts(i) }",
      { sourceMap: false },
    );
    expect(usesRanges).toContain("__trag_range(0, 5, false, 2)");
    expect(usesRanges).toContain("inclusive ? i <= end : i < end");
  });

  it("validates range step types and rejects zero steps", () => {
    expect(compileError("const r = 0..10 step 0").message).toContain(
      "Range step must not be zero",
    );
    expect(compileError("const r = 0..10 step 1.5").message).toContain(
      "Range step must have an integer type",
    );
    expect(compileError("const flag = true\nconst r = 0..10 step flag").message).toContain(
      "Range step must have an integer type",
    );
  });

  it("destructures arrays and objects with defaults and rest elements", () => {
    const logs = runSource(
      [
        "const [first, second, ...rest] = [10, 20, 30, 40]",
        "const { x, y = 5 } = { x: 1 }",
        "var { a, ...others } = { a: 2, b: 3, c: 4 }",
        "const { p, ...tail } = { p: 7, q: 8 }",
        "puts(first, second, rest.length, x, y, a, others.b, others.c, p, tail.q)",
      ].join("\n"),
    );
    expect(logs).toEqual([[10, 20, 2, 1, 5, 2, 3, 4, 7, 8]]);
  });

  it("registers the complete v1.4.0 JS and browser global set", () => {
    const source = [
      'const parsed = parseInt("42") + parseFloat("1.5")',
      'const nan = isNaN("x")',
      "const finite = isFinite(10)",
      'const n = Number("3")',
      "const s = String(4)",
      "const b = Boolean(1)",
      'const sym = Symbol("s")',
      "const big = BigInt(9)",
      'const rx = new RegExp("a")',
      'const err = new Error("x")',
      'const typeErr = new TypeError("x")',
      'const rangeErr = new RangeError("x")',
      'const pe = new PointerEvent("pointerdown")',
      'const te = new TouchEvent("touchstart")',
      'const we = new WheelEvent("wheel")',
      'const fe = new FocusEvent("focus")',
      'const ie = new InputEvent("input")',
      'const ce = new CustomEvent("custom")',
      'const ro = new ResizeObserver((entries: dynamic) => {})',
      'const io = new IntersectionObserver((entries: dynamic) => {})',
      'const mo = new MutationObserver((entries: dynamic) => {})',
      "const ac = new AbortController()",
      'const url = new URL("https://example.com")',
      'const params = new URLSearchParams("a=1")',
      'const blob = new Blob(["x"])',
      'const file = new File(["x"], "x.txt")',
      "const reader = new FileReader()",
      "const form = new FormData()",
      "const headers = new Headers()",
      'const request = new Request("https://example.com")',
      'const response = new Response("x")',
      "const clone = structuredClone({ a: 1 })",
      "queueMicrotask(() => {})",
      'const decoded = atob("aGk=")',
      'const encoded = btoa("hi")',
      "const key = crypto",
      "puts(parsed, nan, finite, n, s, b, sym, big, rx, err, typeErr, rangeErr, pe, te, we, fe, ie, ce, ro, io, mo, ac, url, params, blob, file, reader, form, headers, request, response, clone, decoded, encoded, key)",
    ].join("\n");
    expect(() => compile(source, { fileName: "globals.trag", sourceMap: false })).not.toThrow();
  });

  it("suggests Levenshtein candidates within distance 3 in the v1.4.0 format", () => {
    const variable = compileError("const uniqueName = 1\nputs(uniqueNam)").message;
    expect(variable).toContain("Cannot find name 'uniqueNam'");
    expect(variable).toContain("(Did you mean 'uniqueName'?)");

    const type = compileError('var value: Strin = "x"').message;
    expect(type).toContain("Unknown type 'Strin'");
    expect(type).toContain("(Did you mean 'String'?)");

    const method = compileError('const s = "a"\ns.trimmm()').message;
    expect(method).toContain("has no method 'trimmm'");
    expect(method).toContain("(Did you mean 'trim'?)");
  });

  it("supports multi-line method chaining with leading dots", () => {
    const logs = runSource(
      [
        'const result = "  hello world  "',
        "  .trim()",
        "  .toUpperCase()",
        '  .split(" ")',
        '  .join("-")',
        "puts(result)",
      ].join("\n"),
    );
    expect(logs).toEqual(["HELLO-WORLD"]);
  });
});

describe("v1.4.0 source maps and runtime errors", () => {
  it("emits inline V3 source maps by default from compile()", () => {
    const source = 'const x = 1\nthrow new Error("boom")\n';
    const result = compile(source, { fileName: "mapped.trag" });
    expect(result.sourceMap).toBeDefined();
    expect(result.code).toContain(
      "//# sourceMappingURL=data:application/json;base64,",
    );
    const decoded = decodeSourceMap(result.sourceMap!);
    expect(decoded).toBeDefined();
    expect(decoded!.sources).toEqual(["mapped.trag"]);
    expect(JSON.parse(result.sourceMap!)).toMatchObject({
      version: 3,
      sources: ["mapped.trag"],
      sourcesContent: [source],
    });
    const mapped = mapGeneratedPosition(result.sourceMap!, 2, 1);
    expect(mapped).toMatchObject({ source: "mapped.trag", line: 2, column: 1 });
    expect(result.modules?.length).toBeGreaterThanOrEqual(1);
  });

  it("allows disabling source maps per compile call", () => {
    const noMap = compile("const x = 1\n", { fileName: "plain.trag", sourceMap: false });
    expect(noMap.sourceMap).toBeUndefined();
    expect(noMap.code).not.toContain("sourceMappingURL");

    const external = compile("const x = 1\n", {
      fileName: "plain.trag",
      inlineSourceMap: false,
    });
    expect(external.sourceMap).toBeDefined();
    expect(external.code).not.toContain("sourceMappingURL");
  });

  it("maps runtime stacks back to the original source in tragc run", () => {
    const dir = tempDir();
    const main = join(dir, "main.trag");
    writeFile(main, 'const value = 1\nthrow new Error("kaboom")\n');
    const result = runCli(["run", main]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("error: kaboom");
    expect(result.stderr).toContain(`${main}:2:`);
    expect(result.stderr).toContain("runtime error");
    expect(result.stderr).toContain('throw new Error("kaboom")');
    expect(result.stderr).toContain("^");
  });

  it("maps runtime errors from imported modules too", () => {
    const dir = tempDir();
    const dep = join(dir, "dep.trag");
    const main = join(dir, "main.trag");
    writeFile(dep, 'export function explode(): void {\n  throw new Error("from dep")\n}\n');
    writeFile(main, 'import { explode } from "./dep.trag"\nexplode()\n');
    const result = runCli(["run", main]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("from dep");
    expect(result.stderr).toContain(`${dep}:2:`);
    expect(result.stderr).toContain('throw new Error("from dep")');
  });
});

describe("v1.4.0 tragc exe", () => {
  it("builds and runs a standalone executable with imports", () => {
    const dir = tempDir();
    const lib = join(dir, "lib.trag");
    const main = join(dir, "main.trag");
    const out = join(dir, "app");
    writeFile(
      lib,
      'export function add(a: int, b: int): int { return a + b }\n',
    );
    writeFile(
      main,
      [
        'import { add } from "./lib.trag"',
        'import { platform } from "trag/os"',
        'puts("sum=" + String(add(20, 22)))',
        "puts(platform().length > 0)",
      ].join("\n"),
    );
    const build = runCli(["exe", main, "-o", out]);
    expect(build.status).toBe(0);
    expect(existsSync(out)).toBe(true);
    const executed = spawnSync(out, [], { encoding: "utf8", timeout: 30000 });
    expect(executed.status).toBe(0);
    expect(executed.stdout).toContain("sum=42");
    expect(executed.stdout).toContain("true");
  }, 60000);

  it("reports a clear error when bun is unavailable", () => {
    const dir = tempDir();
    const main = join(dir, "main.trag");
    const out = join(dir, "app");
    writeFile(main, 'puts("hi")\n');
    const emptyPath = join(dir, "empty-path");
    mkdirSync(emptyPath, { recursive: true });
    const result = runCli(["exe", main, "-o", out], {
      ...process.env as Record<string, string>,
      PATH: emptyPath,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("requires the Bun runtime");
  });
});

describe("v1.4.0 standard libraries", () => {
  it("type-checks and runs the new bundled modules", () => {
    const dir = tempDir();
    const main = join(dir, "main.trag");
    const work = join(dir, "work");
    writeFile(
      main,
      [
        'import { readText, writeText, appendText, exists, removeFile, mkdirp, listDir, readJson, writeJson } from "trag/fs"',
        'import { platform, arch, cwd, env, setEnv, exec } from "trag/os"',
        'import { join, dirname, basename, extname, normalize } from "trag/path"',
        'import { red, green, blue, cyan, yellow, magenta, bold, dim, box, progressBar, hr } from "trag/tui"',
        'import { parseJson, toJson, prettyJson, isValidJson } from "trag/json"',
        'import { nowMs, nowSec, isoNow, formatDuration, elapsedSince } from "trag/time"',
        'import { randInt, randFloat, choice, sample, uuid, coinFlip } from "trag/random"',
        'import { matches, findAll, replaceRegex, splitRegex } from "trag/regex"',
        'import { parseCsv, toCsv } from "trag/csv"',
        'import { rgbToHex, hexToRgb, blendHex } from "trag/color"',
        'import { Stack, Queue, Counter, chunk, zip, rangeList } from "trag/collections"',
        `const work = ${JSON.stringify(work)}`,
        "mkdirp(work)",
        'const txt = join(work, "a.txt")',
        'writeText(txt, "hi")',
        'appendText(txt, " there")',
        'puts("fs=" + readText(txt) + "," + String(exists(txt)) + "," + String(listDir(work).length))',
        'const jsonPath = join(work, "a.json")',
        "writeJson(jsonPath, { x: 1 })",
        "const loaded = readJson(jsonPath)",
        'puts("json=" + String(loaded.x) + "," + toJson(loaded) + "," + String(isValidJson("{bad")))',
        "removeFile(txt)",
        'puts("os=" + String(platform().length > 0) + "," + String(arch().length > 0) + "," + String(cwd().length > 0))',
        'setEnv("TRAG_V140", "yes")',
        'puts("env=" + env("TRAG_V140") + "," + exec("echo ok"))',
        'puts("path=" + dirname(work) + "," + basename(join(work, "a.json")) + "," + extname("x.trag") + "," + normalize("a/../b"))',
        'const styled = red("r") + green("g") + blue("b") + cyan("c") + yellow("y") + magenta("m") + bold("B") + dim("d")',
        'puts("tui=" + String(styled.length > 20) + "," + progressBar(5, 10, 10) + "," + String(hr().length) + "," + String(box("T", "hello").includes("hello")))',
        'puts("time=" + String(nowMs() > 0) + "," + String(nowSec() > 0) + "," + String(isoNow().length > 10) + "," + formatDuration(1500) + "," + String(elapsedSince(nowMs()) >= 0))',
        "puts(\"rnd=\" + String(randInt(1, 3) >= 1) + \",\" + String(randFloat(1, 2) >= 1) + \",\" + String(choice([1, 2, 3]) !== null) + \",\" + String(sample([1, 2, 3], 2).length) + \",\" + String(uuid().length) + \",\" + String(coinFlip()))",
        'puts("re=" + String(matches("abc", "^a")) + "," + String(findAll("a1b2", "[0-9]").length) + "," + replaceRegex("a1b2", "[0-9]", "x") + "," + String(splitRegex("a,b", ",").length))',
        'const rows = parseCsv("a,b\\n\\"c,d\\",\\"e\\"\\"f\\"\\n")',
        'puts("csv=" + String(rows.length) + "," + rows[0][1] + "," + rows[1][0] + "," + rows[1][1] + "," + toCsv([["a,b", "c"]]))',
        'puts("color=" + rgbToHex(255, 0, 128) + "," + String(hexToRgb("#ff0080").g) + "," + blendHex("#000000", "#ffffff", 0.5))',
        "const st = new Stack()",
        "st.push(1)",
        "st.push(2)",
        "const qu = new Queue()",
        'qu.enqueue("a")',
        'qu.enqueue("b")',
        'const ctr = new Counter(["a", "a", "b"])',
        'puts("col=" + String(st.pop()) + "," + String(qu.dequeue()) + "," + String(ctr.get("a")) + "," + String(ctr.total()) + "," + String(chunk([1, 2, 3, 4, 5], 2).length) + "," + String(zip([1, 2], [3, 4]).length) + "," + String(rangeList(0, 5, 2).length))',
      ].join("\n"),
    );
    const result = runCli(["run", main]);
    expect(result.status).toBe(0);
    const stdout = result.stdout;
    expect(stdout).toContain("fs=hi there,true,1");
    expect(stdout).toContain('json=1,{"x":1},false');
    expect(stdout).toContain("os=true,true,true");
    expect(stdout).toContain("env=yes,ok");
    expect(stdout).toContain("path=");
    expect(stdout).toContain("tui=true,[#####-----] 50%,40,true");
    expect(stdout).toContain("time=true,true,true,1.50s,true");
    expect(stdout).toContain("rnd=true,true,true,2,");
    expect(stdout).toContain("re=true,2,axbx,2");
    expect(stdout).toContain('csv=2,b,c,d,e"f,"a,b",c');
    expect(stdout).toContain("color=#ff0080,0,#808080");
    expect(stdout).toContain("col=2,a,2,3,3,2,3");
  }, 30000);

  it("loads async http helpers and resolves embedded libraries offline", () => {
    const dir = tempDir();
    const main = join(dir, "main.trag");
    writeFile(
      main,
      [
        'import { getText, getJson, postJson, serve } from "trag/http"',
        'const text = await getText("data:text/plain,hello")',
        'const data = await getJson("data:application/json,%7B%22a%22%3A1%7D")',
        "puts(text, data.a)",
      ].join("\n"),
    );
    const result = runCli(["run", main]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("hello 1");

    const offlineHost = { readFile: () => undefined };
    const source = [
      'import { readText } from "trag/fs"',
      'import { join } from "trag/path"',
      'import { red } from "trag/tui"',
      'import { isValidJson } from "trag/json"',
      'import { formatDuration } from "trag/time"',
      'import { uuid } from "trag/random"',
      'import { matches } from "trag/regex"',
      'import { parseCsv } from "trag/csv"',
      'import { rgbToHex } from "trag/color"',
      'import { Stack } from "trag/collections"',
      'import { Window } from "trag/gui"',
      'puts("offline")',
    ].join("\n");
    const compiled = compile(source, {
      fileName: "/browser/main.trag",
      moduleHost: offlineHost,
      sourceMap: false,
    });
    expect(compiled.code).toContain('from "trag/fs";');
    expect(compiled.code).toContain('from "trag/gui";');
  });

  it("type-checks the trag/gui Window and Canvas API", () => {
    const result = compile(
      [
        'import { Window } from "trag/gui"',
        'const win = new Window("Demo", 400, 300)',
        'win.label("Hello")',
        'win.button("Click", () => { puts("clicked") })',
        'win.input("Name", (value: dynamic) => { puts(value) })',
        'win.checkbox("Agree", (checked: bool) => { puts(checked) })',
        "const canvas = win.canvas(200, 150)",
        'canvas.rect(10, 10, 50, 30, "red")',
        'canvas.oval(20, 20, 40, 40)',
        'canvas.line(0, 0, 10, 10)',
        'canvas.text(50, 50, "hi")',
        "canvas.clear()",
        'win.alert("Message")',
        'win.setTitle("New title")',
        "win.close()",
        "win.run()",
      ].join("\n"),
      { fileName: "gui.trag", sourceMap: false },
    );
    expect(result.code).toContain('from "trag/gui";');
    expect(result.code).toContain("new Window");
    expect(result.code).toContain("canvas.clear");
  });

  it("prints clear Tcl/Tk install instructions when wish is missing", () => {
    const dir = tempDir();
    const main = join(dir, "main.trag");
    const emptyPath = join(dir, "empty-path");
    mkdirSync(emptyPath, { recursive: true });
    writeFile(main, 'import { Window } from "trag/gui"\nconst win = new Window("Missing")\n');
    const result = runCli(["run", main], {
      ...process.env as Record<string, string>,
      PATH: emptyPath,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("requires the Tcl/Tk 'wish' interpreter");
    expect(result.stderr).toContain("brew install tcl-tk");
    expect(result.stderr).toContain("apt install tk");
  });
});

describe("v1.4.0 metadata and docs", () => {
  it("bumps package, VS Code extension, and CLI versions to 1.11.1", () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      version: string;
    };
    const vscode = JSON.parse(
      readFileSync(join(REPO_ROOT, "editors", "vscode", "package.json"), "utf8"),
    ) as { version: string };
    expect(pkg.version).toBe("1.11.1");
    expect(vscode.version).toBe("1.11.1");
    const version = runCli(["--version"]);
    expect(version.status).toBe(0);
    expect(version.stdout).toBe("tragc 1.11.1\n");
  });

  it("documents the beginner guide and v1.4.0 reference", () => {
    const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
    expect(readme).toContain("Learn TRAGScript in 5 Minutes (Beginner's Guide)");
    expect(readme).toContain("## v1.4.0");
    expect(readme).toContain("tragc exe");
    expect(readme).toContain("trag/gui");
    const libReadme = readFileSync(join(REPO_ROOT, "Lib", "README.md"), "utf8");
    for (const name of [
      "fs",
      "os",
      "path",
      "http",
      "tui",
      "json",
      "time",
      "random",
      "regex",
      "csv",
      "color",
      "collections",
      "gui",
    ]) {
      expect(libReadme).toContain(`\`${name}.trag\``);
      expect(existsSync(join(REPO_ROOT, "Lib", `${name}.trag`))).toBe(true);
    }
  });
});
