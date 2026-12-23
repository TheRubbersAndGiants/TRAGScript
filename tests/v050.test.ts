import { afterAll, describe, expect, test } from "bun:test";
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
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { main as runCliMain } from "../src/cli.ts";
import { compile } from "../src/compiler.ts";
import { CompileError } from "../src/diagnostics.ts";

const REPO_ROOT = join(import.meta.dir, "..");
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tragc-v050-test-"));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function codeOf(source: string, fileName = "test.trag"): string {
  return compile(source, { fileName }).code;
}

function warningsOf(source: string, fileName = "test.trag") {
  return compile(source, { fileName }).warnings;
}

function compileError(source: string, fileName = "test.trag"): CompileError {
  try {
    compile(source, { fileName });
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("Expected compile to fail");
}

function runModule(source: string, fileName = "test.trag") {
  const dir = tempDir();
  const input = join(dir, fileName);
  const output = join(dir, "out.mjs");
  const result = compile(source, { fileName: input });
  writeFileSync(output, result.code, "utf8");
  return spawnSync(process.execPath, [output], { encoding: "utf8" });
}

describe("v0.5.0 loop and warnings", () => {
  test("loop lowers to while (true) with break and continue", () => {
    const source = [
      "const out: int[] = []",
      "var i = 0",
      "loop {",
      "  i += 1",
      "  if i == 2 { continue }",
      "  out.push(i)",
      "  if i >= 4 { break }",
      "}",
      "for (const n of out) { puts(n) }",
    ].join("\n");
    const code = codeOf(source);
    expect(code).toContain("while (true) {");
    expect(code).toContain("continue;");
    expect(code).toContain("break;");
    expect(warningsOf(source)).toEqual([]);

    const run = runModule(source);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("1\n3\n4\n");
  });

  test("loop supports return inside a function without warning", () => {
    const source = [
      "function indexOf(items: int[], target: int): int {",
      "  var i = 0",
      "  var result = -1",
      "  loop {",
      "    if i >= items.length { break }",
      "    if items[i] == target { result = i; break }",
      "    i += 1",
      "  }",
      "  return result",
      "}",
      "puts(indexOf([4, 5, 6], 6))",
    ].join("\n");
    expect(warningsOf(source)).toEqual([]);
    const run = runModule(source);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("2\n");
  });

  test("warns on loops with no break, return, or sleep/wait", () => {
    const warnings = warningsOf('loop { puts("forever") }');
    expect(warnings).toEqual([
      {
        line: 1,
        column: 1,
        message: "Potential infinite loop detected (no break, return, or sleep/wait)",
        code: "INFINITE_LOOP",
      },
    ]);

    const multiline = warningsOf(["const x = 1", 'loop {', '  puts(x)', "}"].join("\n"));
    expect(multiline).toHaveLength(1);
    expect(multiline[0]).toMatchObject({
      line: 2,
      column: 1,
      code: "INFINITE_LOOP",
      message: "Potential infinite loop detected (no break, return, or sleep/wait)",
    });

    expect(warningsOf("while true { puts(1) }")).toHaveLength(1);
    expect(warningsOf('loop { sleep(0.01) }')).toEqual([]);
    expect(warningsOf('loop { wait(0.01) }')).toEqual([]);
    expect(warningsOf("loop { break }")).toEqual([]);
  });
});

describe("v0.5.0 malicious code warnings", () => {
  const message =
    "Warning: This code may be malicious (detected destructive filesystem or shell call)";

  test("detects destructive filesystem and shell calls", () => {
    const cases = [
      'Bun.spawn(["true"])',
      'Deno.remove("x")',
      'jscode { require("child_process").execSync("rm -rf /") }',
      'import { rmSync } from "node:fs"\nrmSync("x")',
      'declare var os: dynamic\nos.system("echo hi")',
      'declare var fs: dynamic\nfs.unlink("x")',
      'import * as os from "node:os"\nos.rmdir("x")',
    ];
    for (const source of cases) {
      const warnings = warningsOf(source);
      expect(warnings.some((warning) => warning.code === "POTENTIALLY_MALICIOUS")).toBe(
        true,
      );
      const warning = warnings.find((w) => w.code === "POTENTIALLY_MALICIOUS")!;
      expect(warning.message).toBe(message);
      expect(warning.line).toBeGreaterThanOrEqual(1);
      expect(warning.column).toBeGreaterThanOrEqual(1);
    }

    const exported = warningsOf(
      'import { rmSync } from "node:fs"\nrmSync("x")',
    ).find((warning) => warning.code === "POTENTIALLY_MALICIOUS")!;
    expect({ line: exported.line, column: exported.column }).toEqual({
      line: 2,
      column: 1,
    });
  });

  test("scans raw polyglot blocks and leaves safe code warning-free", () => {
    expect(
      warningsOf('coffeecode {\n  fs.rm("x")\n}').map((warning) => warning.code),
    ).toEqual(["POTENTIALLY_MALICIOUS"]);
    expect(
      warningsOf('tscode {\n  // child_process shell call\n  const x = 1;\n}').map(
        (warning) => warning.code,
      ),
    ).toEqual(["POTENTIALLY_MALICIOUS"]);
    expect(
      warningsOf('jscode { // nothing dangerous here\n  console.log("safe");\n}'),
    ).toEqual([]);
    expect(warningsOf('puts("safe")')).toEqual([]);
  });

  test("propagates warnings from imported modules", () => {
    const dir = tempDir();
    const lib = join(dir, "lib.trag");
    const mainFile = join(dir, "main.trag");
    writeFileSync(lib, 'export function spin(): void {\n  loop { puts("x") }\n}\n');
    const result = compile('import { spin } from "./lib.trag"\nspin()\n', {
      fileName: mainFile,
    });
    expect(result.warnings.some((warning) => warning.code === "INFINITE_LOOP")).toBe(
      true,
    );
    expect(result.warnings[0]!.message).toBe(
      "Potential infinite loop detected (no break, return, or sleep/wait)",
    );
  });
});

describe("v0.5.0 sleep/wait auto-async and explicit async/await", () => {
  test("sleep and wait compile to the awaited sleep helper and auto-async callers", () => {
    const source = [
      "function greet(): void {",
      "  sleep(0.01)",
      '  puts("slept")',
      "}",
      "function wrapper(): void {",
      "  wait(0.01)",
      "  greet()",
      "}",
      "wrapper()",
    ].join("\n");
    const code = codeOf(source);
    expect(code).toContain("function __trag_sleep(seconds) {");
    expect(code).toContain("async function greet() {");
    expect(code).toContain("async function wrapper() {");
    expect(code).toContain("await __trag_sleep(0.01);");
    expect(code).toContain("await greet();");
    expect(code).toContain("await wrapper();");
    expect(code.match(/function __trag_sleep/g)).toHaveLength(1);

    const run = runModule(source);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("slept\n");
    expect(run.stderr).toBe("");
  });

  test("tree-shakes the sleep helper when unused", () => {
    expect(codeOf('puts("hi")')).not.toContain("__trag_sleep");
  });

  test("validates sleep/wait arity and numeric argument type", () => {
    expect(compileError("sleep()").message).toContain(
      "Built-in 'sleep' expects 1 argument(s), but got 0",
    );
    expect(compileError('wait("soon")').message).toContain(
      "Argument 1 to 'wait' must be of type 'double', but got 'String'",
    );
  });

  test("propagates async through methods, statics, super, and typed arrows", () => {
    const code = codeOf(
      [
        "const later: () => void = () => { sleep(0.001) }",
        "function callsLater(): void { later() }",
        "class Base {",
        "  function ping(): void { sleep(0.001) }",
        "  function go(): void { this.ping() }",
        "  static function staticPing(): void { sleep(0.001) }",
        "  static function staticGo(): void { Base.staticPing() }",
        "}",
        "class Child extends Base {",
        "  function childGo(): void { super.ping() }",
        "}",
      ].join("\n"),
    );
    expect(code).toContain("const later = async () => {");
    expect(code).toContain("async function callsLater() {");
    expect(code).toContain("await later();");
    expect(code).toContain("async ping() {");
    expect(code).toContain("async go() {");
    expect(code).toContain("await this.ping();");
    expect(code).toContain("static async staticPing() {");
    expect(code).toContain("static async staticGo() {");
    expect(code).toContain("await Base.staticPing();");
    expect(code).toContain("async childGo() {");
    expect(code).toContain("await super.ping();");
  });

  test("propagates async across imported functions", () => {
    const dir = tempDir();
    const lib = join(dir, "lib.trag");
    const mainFile = join(dir, "main.trag");
    writeFileSync(lib, "export function pause(): void { sleep(0.001) }\n");
    const result = compile(
      [
        'import { pause } from "./lib.trag"',
        "function run(): void { pause() }",
        "run()",
      ].join("\n"),
      { fileName: mainFile },
    );
    expect(result.code).toContain('import { pause } from "./lib.js";');
    expect(result.code).toContain("async function run() {");
    expect(result.code).toContain("await pause();");
    expect(result.code).toContain("await run();");
  });

  test("handles explicit async/await without double awaiting", () => {
    const source = [
      "async function get(): int { return 7 }",
      "function read(): int { return await get() }",
      "async function explicit(): int {",
      "  await sleep(0.001)",
      "  return await get()",
      "}",
      "read()",
      "explicit()",
    ].join("\n");
    const code = codeOf(source);
    expect(code).toContain("async function get() {");
    expect(code).toContain("async function read() {");
    expect(code).toContain("return await get();");
    expect(code).not.toContain("await await");
    expect(code.match(/await get\(\)/g)?.length).toBeGreaterThanOrEqual(2);
    expect(code.match(/await __trag_sleep\(0\.001\)/g)).toHaveLength(1);
    expect(code).toContain("async function explicit() {");
  });

  test("runs explicit async/await modules correctly", () => {
    const source = [
      "async function value(): int {",
      "  await sleep(0.001)",
      "  return 21",
      "}",
      "function doubled(): int { return await value() * 2 }",
      "puts(doubled())",
    ].join("\n");
    const run = runModule(source);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("42\n");
  });
});

describe("v0.5.0 rest parameters and regex literals", () => {
  test("supports rest parameters and emits native rest syntax", () => {
    const source = [
      "function sum(...nums: int[]): int {",
      "  var total = 0",
      "  for (const n of nums) { total += n }",
      "  return total",
      "}",
      "puts(sum(1, 2, 3, 4))",
    ].join("\n");
    const code = codeOf(source);
    expect(code).toContain("function sum(...nums) {");
    const run = runModule(source);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("10\n");
  });

  test("rejects invalid rest parameter declarations and argument types", () => {
    expect(compileError("function f(...a: int = 1): void {}").message).toContain(
      "A rest parameter cannot have a default value",
    );
    expect(compileError("function f(...a: int, b: int): void {}").message).toContain(
      "A rest parameter must be the last parameter",
    );
    expect(compileError('function f(...a: int[]): void {}\nf("x")\n').message).toContain(
      "Argument 1 to 'f' must be of type 'int', but got 'String'",
    );
  });

  test("lexes regex literals while preserving division", () => {
    const source = [
      "const slash = /a\\/b/gi",
      "const chars = /[a/b]+/",
      "const division = 24 / 4 / 2",
      "const grouped = (10 + 2) / 3",
      "const values = [12]",
      "const indexed = values[0] / 4",
      'puts(slash.test("A/B"))',
      'puts(chars.test("/"))',
      "puts(division)",
      "puts(grouped)",
      "puts(indexed)",
    ].join("\n");
    const code = codeOf(source);
    expect(code).toContain("const slash = /a\\/b/gi;");
    expect(code).toContain("const chars = /[a/b]+/;");
    expect(code).toContain("const division = 24 / 4 / 2;");
    expect(code).toContain("const grouped = (10 + 2) / 3;");
    const run = runModule(source);
    expect(run.status).toBe(0);
    expect(run.stdout).toBe("true\ntrue\n3\n4\n3\n");
  });
});

describe("v0.5.0 polyglot blocks", () => {
  test("lowers all polyglot languages to valid JavaScript", () => {
    const cases: Array<[string, string, string[]]> = [
      ["jscode", 'jscode {\n  console.log("raw");\n}', ['console.log("raw");']],
      ["ecmacode", 'ecmacode {\n  const x = 2 + 2;\n  console.log(x);\n}', [
        "const x = 2 + 2;",
        "console.log(x);",
      ]],
      ["jscriptcode", 'jscriptcode {\n  WScript.Echo("hi");\n}', [
        'console.log("hi");',
      ]],
      ["tscode", 'tscode {\n  interface Point { x: number; y: number; }\n  const p: Point = { x: 1, y: 2 };\n  console.log(p.x);\n}', [
        "const p = { x: 1, y: 2 };",
        "console.log(p.x);",
      ]],
      ["flowcode", 'flowcode {\n// @flow\nfunction add(a: number, b: number): number { return a + b; }\n}', [
        "function add(a, b) { return a + b; }",
      ]],
      ["assemblycode", 'assemblycode {\n  function add(a: i32, b: i32): i32 { return a + b; }\n}', [
        "function add(a, b) { return a + b; }",
      ]],
      ["coffeecode", 'coffeecode {\n  square = (x) -> x * x\n  console.log square 3\n}', [
        "square = function(x)",
        "return x * x;",
        "console.log(square(3));",
      ]],
      ["ascode", 'ascode {\npackage {\n  import flash.display.Sprite;\n  public class Main extends Sprite {\n    public var count:int = 0;\n    public function Main(start:int = 2) {\n      count = start;\n      trace(getCount());\n    }\n    public function getCount():int { return count; }\n  }\n}\n}', [
        "class Main extends Sprite {",
        "count = 0;",
        "constructor(start = 2) {",
        "console.log(getCount());",
        "getCount() {",
      ]],
    ];

    for (const [name, source, expected] of cases) {
      const code = codeOf(source);
      for (const snippet of expected) {
        expect(code).toContain(snippet);
      }
      expect(code).not.toContain("package {");
      expect(code).not.toContain("interface Point");
      expect(() => new Function(code)).not.toThrow();
      if (name === "coffeecode") {
        const logs: unknown[] = [];
        new Function("console", code)({ log: (...args: unknown[]) => logs.push(args) });
        expect(logs).toEqual([[9]]);
      }
    }
  });

  test("hardens the brace scanner against strings, templates, comments, and regexes", () => {
    const source = [
      "jscode {",
      '  const s = "} not the end";',
      "  const t = `x } ${1}`;",
      "  const r = /}/;",
      "  // }",
      "  /* } */",
      '  const expr = `a ${/}/.test("}")} b`;',
      '  const tick = `a ${/`/.test("`")} b`;',
      '  console.log(s, t, r.test("}"), expr, tick);',
      "}",
    ].join("\n");
    const code = codeOf(source);
    expect(code).toContain('const s = "} not the end";');
    expect(code).toContain("const r = /}/;");
    expect(code).toContain("const expr = `a ${/}/.test(\"}\")} b`;");
    expect(() => new Function(code)).not.toThrow();

    const coffee = codeOf(
      [
        "coffeecode {",
        "  ### block comment with } ###",
        "  # line comment }",
        "  console.log 'ok'",
        "}",
      ].join("\n"),
    );
    expect(coffee).toContain("console.log('ok');");
    expect(() => new Function(coffee)).not.toThrow();
  });

  test("runs lowered TypeScript and CoffeeScript polyglot blocks", () => {
    const tsRun = runModule(
      "tscode {\n  const p: { x: number } = { x: 5 };\n  console.log(p.x);\n}\n",
    );
    expect(tsRun.status).toBe(0);
    expect(tsRun.stdout).toBe("5\n");

    const coffeeRun = runModule(
      "coffeecode {\n  square = (x) -> x * x\n  console.log square 6\n}\n",
    );
    expect(coffeeRun.status).toBe(0);
    expect(coffeeRun.stdout).toBe("36\n");
  });

  test("reports polyglot transform failures as CompileError", () => {
    const error = compileError("tscode {\n  const x: = 1\n}");
    expect(error).toBeInstanceOf(CompileError);
    expect(error.message).toContain("Polyglot block compilation failed");
  });
});

describe("v0.5.0 native browser types and globals", () => {
  test("types HTMLElement properties/methods and registers native browser globals", () => {
    const source = [
      "function fill(el: HTMLElement, parent: HTMLElement): void {",
      '  el.value = "text"',
      "  el.checked = true",
      "  el.disabled = false",
      "  el.selectionStart = 0",
      "  el.selectionEnd = 4",
      "  el.scrollTop = 12.5",
      "  const height = el.scrollHeight",
      '  const input = el.querySelector("input")',
      '  el.querySelectorAll(".row").forEach((row) => { parent.prepend(row); row.remove() })',
      '  el.setAttribute("data-ready", "1")',
      '  const attr = el.getAttribute("data-ready")',
      '  const closest = el.closest(".card")',
      "  const up = el.parentElement",
      "}",
      "const ctor = new Function('return 1')",
      'const encoded = btoa("trag")',
      'const decoded = atob("dHJhZw==")',
      'const uri = encodeURIComponent("a b")',
      'const uri2 = decodeURIComponent("a%20b")',
      'const full = encodeURI("https://ontrag.fyi/a b")',
      'const full2 = decodeURI("https://ontrag.fyi/a%20b")',
      'history.pushState(null, "", "/next")',
      "const id = requestAnimationFrame((time: double) => { puts(time) })",
      "cancelAnimationFrame(id)",
    ].join("\n");
    const code = codeOf(source);
    expect(code).toContain("function fill(el, parent) {");
    expect(code).toContain('el.querySelector("input");');
    expect(code).toContain("parent.prepend(row);");
    expect(code).toContain('new Function("return 1");');
    expect(code).toContain('btoa("trag");');
    expect(code).toContain('atob("dHJhZw==");');
    expect(code).toContain("history.pushState");
    expect(() => new Function(code)).not.toThrow();

    const bad = compileError('function f(el: HTMLElement): void { el.checked = "yes" }');
    expect(bad.message).toContain(
      "Cannot assign value of type 'String' to 'el.checked' of type 'bool'",
    );
  });

  test("compiler bundles for the browser without Node builtins", () => {
    const dir = tempDir();
    const outfile = join(dir, "compiler.browser.js");
    const build = spawnSync(
      "bun",
      ["build", join(REPO_ROOT, "src", "compiler.ts"), "--target", "browser", "--outfile", outfile],
      { encoding: "utf8" },
    );
    expect(build.status).toBe(0);
    const bundled = readFileSync(outfile, "utf8");
    expect(bundled).not.toMatch(/from\s*["']node:/);
    expect(bundled).not.toMatch(/require\(\s*["']node:/);
    expect(bundled).not.toContain("process.cwd(");
    expect(bundled).not.toContain('getBuiltinModule("fs") ===');
    expect(bundled).not.toContain("node:fs");
    expect(bundled).not.toContain("node:path");

    const script = `
      const { compile } = await import(${JSON.stringify(pathToFileURL(outfile).href)});
      const realProcess = globalThis.process;
      globalThis.process = undefined;
      const plain = compile("const x = 1\\nputs(x)", { fileName: "test.trag" });
      const linked = compile("import { a } from './lib.trag'\\nputs(a)", {
        fileName: "/app/main.trag",
        moduleHost: {
          readFile(path) {
            return path === "/app/lib.trag" ? "export const a = 2" : undefined;
          },
        },
      });
      globalThis.process = realProcess;
      realProcess.stdout.write(plain.code + "\\n---\\n" + linked.code);
    `;
    const run = spawnSync("bun", ["-e", script], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("console.log(x);");
    expect(run.stdout).toContain('import { a } from "./lib.js";');
  });
});

describe("v0.5.0 tragc run", () => {
  test("compiles and executes a script, forwarding stdout and exit code", () => {
    const dir = tempDir();
    const file = join(dir, "hello.trag");
    writeFileSync(file, 'puts("run works")\n');

    let stdout = "";
    let stderr = "";
    const status = runCliMain(["run", file], {
      cwd: dir,
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    });
    expect(status).toBe(0);
    expect(stdout).toBe("run works\n");
    expect(stderr).toBe("");
  });

  test("reports compile errors without running", () => {
    const dir = tempDir();
    const file = join(dir, "bad.trag");
    writeFileSync(file, 'const x: int = "nope"\n');

    let stderr = "";
    const status = runCliMain(["run", file], {
      cwd: dir,
      stdout: () => {},
      stderr: (text) => {
        stderr += text;
      },
    });
    expect(status).toBe(1);
    expect(stderr).toContain("error: Cannot assign value of type 'String'");
  });

  test("warns and runs malicious scripts without a prompt when stdin is not a TTY", () => {
    const dir = tempDir();
    const file = join(dir, "spawn.trag");
    writeFileSync(file, 'Bun.spawn(["true"])\nputs("ran anyway")\n');

    const result = spawnSync(
      "bun",
      ["run", join(REPO_ROOT, "src", "cli.ts"), "run", file],
      { encoding: "utf8", input: "" },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("ran anyway");
    expect(result.stderr).toContain(
      `${file}:1:1: warning: Warning: This code may be malicious (detected destructive filesystem or shell call)`,
    );
    expect(result.stdout).not.toContain("Are you sure you want to run this script?");
  });

  test("supports run --help and rejects missing files", () => {
    let stdout = "";
    const help = runCliMain(["run", "--help"], {
      stdout: (text) => {
        stdout += text;
      },
    });
    expect(help).toBe(0);
    expect(stdout).toContain("tragc run <file.trag|file.tragscript|project.tgsproj>");

    let stderr = "";
    const missing = runCliMain(["run", "/definitely/missing.trag"], {
      stdout: () => {},
      stderr: (text) => {
        stderr += text;
      },
    });
    expect(missing).toBe(1);
    expect(stderr).toContain("tragc: cannot read");
  });
});

describe("v0.5.0 examples", () => {
  test("all examples type-check", () => {
    const examplesDir = join(REPO_ROOT, "examples");
    const files = [
      "01_dom_filter.trag",
      "02_combat_sim.trag",
      "03_data_pipeline.trag",
      "04_jscode_canvas.trag",
      "hello.trag",
      "website.trag",
      "loop_and_sleep.trag",
      "polyglot.trag",
      "ruby_and_sorting.trag",
      "dom_app.trag",
      "threejs_scene.trag",
      "node_cli.trag",
    ];
    for (const name of files) {
      const path = join(examplesDir, name);
      expect(existsSync(path)).toBe(true);
      expect(() => compile(readFileSync(path, "utf8"), { fileName: path })).not.toThrow();
    }
  });
});
