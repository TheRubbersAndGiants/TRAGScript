import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile, transpile } from "../src/compiler.ts";
import { main } from "../src/cli.ts";

const CLI_PATH = resolve(import.meta.dir, "../src/cli.ts");
const TEMP_DIRS: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v100-"));
  TEMP_DIRS.push(dir);
  return dir;
}

async function run(source: string): Promise<any> {
  const js = transpile(source, { fileName: "test.trag" });
  const dir = makeTempDir();
  const file = join(dir, "mod.mjs");
  writeFileSync(file, js, "utf8");
  return await import(file + `?t=${Date.now()}-${Math.random()}`);
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("v1.0.0 keyword aliases", () => {
  it("supports variable and constant", async () => {
    const mod: any = await run(`
      variable count = 2
      constant label = "ok"
      count = count + 1
      export const out = label + count
    `);
    expect(mod.out).toBe("ok3");
  });

  it("supports procedure, sub, and func declarations", async () => {
    const mod: any = await run(`
      procedure add(a: int, b: int): int { return a + b }
      sub twice(x: int): int { return x * 2 }
      func greet(name: String): String { return "hi " + name }
      export const a = add(2, 3)
      export const b = twice(4)
      export const c = greet("trag")
    `);
    expect(mod.a).toBe(5);
    expect(mod.b).toBe(8);
    expect(mod.c).toBe("hi trag");
  });

  it("supports method alias inside class bodies", async () => {
    const mod: any = await run(`
      class Counter {
        var value: int = 0
        method inc(): void { this.value = this.value + 1 }
        method get(): int { return this.value }
      }
      const c = new Counter()
      c.inc()
      c.inc()
      export const out = c.get()
    `);
    expect(mod.out).toBe(2);
  });

  it("supports repeat loop", async () => {
    const mod: any = await run(`
      variable i = 0
      variable total = 0
      repeat {
        i = i + 1
        total = total + i
        if (i == 3) { break }
      }
      export const out = total
    `);
    expect(mod.out).toBe(6);
  });

  it("supports whenever and until", async () => {
    const mod: any = await run(`
      variable n = 0
      whenever n < 3 {
        n = n + 1
      }
      variable m = 3
      until m == 0 {
        m = m - 1
      }
      export const a = n
      export const b = m
    `);
    expect(mod.a).toBe(3);
    expect(mod.b).toBe(0);
  });

  it("supports otherwise and elif", async () => {
    const mod: any = await run(`
      fn classify(x: int): String {
        if (x > 0) {
          return "pos"
        } elif (x < 0) {
          return "neg"
        } otherwise {
          return "zero"
        }
      }
      export const a = classify(1)
      export const b = classify(-1)
      export const c = classify(0)
    `);
    expect(mod.a).toBe("pos");
    expect(mod.b).toBe("neg");
    expect(mod.c).toBe("zero");
  });

  it("supports yields as return", async () => {
    const mod: any = await run(`
      fn double(x: int): int {
        yields x * 2
      }
      export const out = double(21)
    `);
    expect(mod.out).toBe(42);
  });

  it("supports type aliases integer/boolean/string/any", async () => {
    const mod: any = await run(`
      fn describe(n: integer, ok: boolean, name: string, v: any): string {
        if (ok) { return name + n + v }
        yields name
      }
      export const out = describe(7, yes, "n", "!")
    `);
    expect(mod.out).toBe("n7!");
  });

  it("supports nil/yes/no literal aliases", async () => {
    const mod: any = await run(`
      variable x: any = nil
      constant ok = yes
      constant bad = no
      if (bad) { x = 1 } otherwise { x = 2 }
      export const out = { x, ok, bad, n: nothing }
    `);
    expect(mod.out.x).toBe(2);
    expect(mod.out.ok).toBe(true);
    expect(mod.out.bad).toBe(false);
    expect(mod.out.n).toBe(null);
  });
});

describe("v1.0.0 match wildcards and constructor edge case", () => {
  it("supports match case _ => wildcard arm", async () => {
    const mod: any = await run(`
      fn label(x: int): String {
        return match x {
          case 1 => "one"
          case _ => "other"
        }
      }
      export const a = label(1)
      export const b = label(9)
    `);
    expect(mod.a).toBe("one");
    expect(mod.b).toBe("other");
  });

  it("supports match else => wildcard arm", async () => {
    const mod: any = await run(`
      fn label(x: int): String {
        return match x {
          case 1 => "one"
          else => "fallback"
        }
      }
      export const a = label(1)
      export const b = label(2)
    `);
    expect(mod.a).toBe("one");
    expect(mod.b).toBe("fallback");
  });

  it("keeps alias keywords usable as property names", async () => {
    const mod: any = await run(`
      const obj = { variable: 1, constant: 2, yes: 3, no: 4, repeat: 5, until: 6, otherwise: 7 }
      export const a = obj.variable
      export const b = obj.constant
      export const c = obj.yes
      export const d = obj.no
      export const e = obj.repeat
      export const f = obj.until
      export const g = obj.otherwise
    `);
    expect(mod.a).toBe(1);
    expect(mod.b).toBe(2);
    expect(mod.c).toBe(3);
    expect(mod.d).toBe(4);
    expect(mod.e).toBe(5);
    expect(mod.f).toBe(6);
    expect(mod.g).toBe(7);
  });

  it("does not rewrite Object.getPrototypeOf(...).constructor", async () => {
    const mod: any = await run(`
      class A {
        function constructor() {}
      }
      const a = new A()
      const proto = Object.getPrototypeOf(a)
      export const name = proto.constructor.name
      export const isFunc = typeof proto.constructor
    `);
    expect(mod.name).toBe("A");
    expect(mod.isFunc).toBe("function");
  });
});

describe("v1.0.0 CLI version", () => {
  it("reports version 1.10.0", () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = main(["--version"], {
      cwd: "/tmp",
      stdout: (v: string) => stdout.push(v),
      stderr: (v: string) => stderr.push(v),
    } as any);
    expect(code).toBe(0);
    expect(stderr.join("")).toBe("");
    expect(stdout.join("")).toContain("1.10.0");
  });
});
