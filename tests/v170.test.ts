import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "../src/compiler.ts";
import { main } from "../src/cli.ts";
import { EMBEDDED_LIBRARY_SOURCES } from "../src/stdlib.ts";

function runCli(args: string[], cwd = process.cwd()) {
  let stdout = "";
  let stderr = "";
  const code = main(args, {
    cwd,
    stdout: (t: string) => {
      stdout += t;
    },
    stderr: (t: string) => {
      stderr += t;
    },
  });
  return { code, stdout, stderr };
}

function compileError(source: string): string {
  try {
    compile(source, { fileName: "test.trag" });
  } catch (e: any) {
    return String(e?.message ?? e);
  }
  throw new Error("Expected compile to fail");
}

describe("v1.7.0 diagnostics and hints", () => {
  it("reports nullable property access without optional chaining", () => {
    const msg = compileError(`
      class Box { var v: int = 1 }
      function f(b: Box?) {
        return b.v
      }
    `);
    expect(msg).toContain("Cannot access 'v' on nullable type");
    expect(msg).toContain("check for null first or use '?.'");
  });

  it("allows nullable access with ?. and supports null checks", () => {
    const out = compile(`
      class Box {
        var v: int = 1
        fn get(): int { return this.v }
      }
      function f(b: Box?) {
        if (b != null) {
          return b.get()
        }
        return 0
      }
      const b: Box = null
      const x = b?.v
    `, { fileName: "test.trag" });
    expect(out.code).toContain("?.v");
  });

  it("reports exhaustive enum match missing cases", () => {
    const msg = compileError(`
      enum State { Idle, Moving(x: int), Done }
      function f(s: State) {
        return match s {
          case Idle => 1
          case Moving(x) => x
        }
      }
    `);
    expect(msg).toContain("Non-exhaustive switch on enum 'State'");
    expect(msg).toContain("missing case(s): Done");
  });

  it("allows exhaustive enum match with wildcard/default", () => {
    expect(() => compile(`
      enum State { Idle, Moving(x: int), Done }
      function f(s: State) {
        return match s {
          case Idle => 1
          case Moving(x) => x
          else => 0
        }
      }
    `, { fileName: "test.trag" })).not.toThrow();
  });

  it("reports unreachable code after return/throw/break/continue", () => {
    expect(compileError(`
      function f() {
        return 1
        const x = 2
      }
    `)).toContain("Unreachable code detected after 'return'");

    expect(compileError(`
      function g() {
        while (true) {
          break
          const y = 1
        }
      }
    `)).toContain("Unreachable code detected after 'break'");
  });

  it("gives backtick hint", () => {
    const msg = compileError("const x = `hi`");
    expect(msg).toContain('Unexpected character');
    expect(msg).toContain('use triple-quoted strings """...""" for multi-line strings');
  });

  it("gives init vs constructor hint", () => {
    const msg = compileError(`
      class Foo {
        fn init(x: int) { }
      }
      const f = new Foo(1)
    `);
    expect(msg).toContain("expects 0 argument(s)");
    expect(msg.toLowerCase()).toContain("init");
    expect(msg.toLowerCase()).toContain("constructor");
  });

  it("gives for-in / for-of direction hints on type mismatch", () => {
    const inMsg = compileError(`for (x: String in ["a", "b"]) { puts(x) }`);
    expect(inMsg).toContain("for..in iterates indices");
    expect(inMsg).toContain("use 'for (x of array)' to iterate elements");

    const ofMsg = compileError(`for (i: int of ["a", "b"]) { puts(i) }`);
    expect(ofMsg).toContain("for..of iterates elements");
    expect(ofMsg).toContain("use 'for (i in array)' to iterate indices");
  });

  it("gives reserved keyword identifier hint", () => {
    const msg = compileError(`const class = 1`);
    expect(msg).toContain("'class' is a reserved keyword in TRAGScript and cannot be used as an identifier");
  });
});

describe("v1.7.0 destructuring and rest params", () => {
  it("supports object and array destructuring with defaults and rest", () => {
    const out = compile(`
      const obj = { a: 1, b: 2, c: 3 }
      const { a, b: bb, d = 9, ...restObj } = obj
      const arr = [10, 20, 30, 40]
      const [x, y = 2, ...restArr] = arr
      function sum(...nums: int[]): int {
        var total: int = 0
        for (n of nums) { total = total + n }
        return total
      }
      const total = sum(1, 2, 3)
      js("void total")
      js("void a")
      js("void bb")
      js("void d")
      js("void x")
    `, { fileName: "test.trag" });
    expect(out.code).toContain("...");
  });
});

describe("v1.7.0 stdlib", () => {
  it("registers new stdlib modules", () => {
    expect(EMBEDDED_LIBRARY_SOURCES.has("db")).toBe(true);
    expect(EMBEDDED_LIBRARY_SOURCES.has("channel")).toBe(true);
    expect(EMBEDDED_LIBRARY_SOURCES.has("env")).toBe(true);
  });

  it("compiles bundled db/channel/env/http/os sources", () => {
    for (const name of ["db", "channel", "env", "http", "os"]) {
      const src = readFileSync(resolve(process.cwd(), "Lib", `${name}.trag`), "utf8");
      expect(() => compile(src, { fileName: `Lib/${name}.trag` })).not.toThrow();
    }
  });
});

describe("v1.7.0 CLI", () => {
  it("evaluates code with eval command and -e", () => {
    const a = runCli(["eval", "puts(1 + 2)"]);
    expect(a.code).toBe(0);
    expect(a.stdout.trim()).toBe("3");

    const b = runCli(["-e", "puts(40 + 2)"]);
    expect(b.code).toBe(0);
    expect(b.stdout.trim()).toBe("42");
  });

  it("runs repl with persistent state and .exit", () => {
    const dir = mkdtempSync(join(tmpdir(), "trag-v170-repl-"));
    try {
      const script = join(dir, "repl.txt");
      writeFileSync(script, "var x = 10\nx + 5\n.exit\n");
      const proc = Bun.spawnSync({
        cmd: ["bash", "-lc", `cat ${JSON.stringify(script)} | bun run ${JSON.stringify(resolve(process.cwd(), "src/cli.ts"))} repl`],
        cwd: process.cwd(),
        stdout: "pipe",
        stderr: "pipe",
        env: process.env,
      });
      const out = new TextDecoder().decode(proc.stdout);
      expect(proc.exitCode).toBe(0);
      expect(out).toContain("15");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
