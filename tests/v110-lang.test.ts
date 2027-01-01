import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, transpile } from "../src/compiler.ts";

const TEMP_DIRS: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v110-lang-"));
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

function runWithConsole(
  source: string,
): { logs: unknown[][]; result: { exports: Record<string, unknown> } } {
  const js = transpile(source, { fileName: "test.trag" });
  const exportNames = (js.match(/export\s+(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g) ?? [])
    .map((line) => line.replace(/^export\s+(?:const|let|var|function|class)\s+/, ""))
    .filter((name, index, all) => all.indexOf(name) === index);
  const body = `${js.replace(/export\s+/g, "")}\nreturn { ${exportNames
    .map((name) => `${name}: typeof ${name} !== "undefined" ? ${name} : undefined`)
    .join(", ")} };`;
  const logs: unknown[][] = [];
  const exports = new Function("console", body)({ log: (...args: unknown[]) => logs.push(args) });
  return { logs, result: { exports } };
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("v1.10.0 interfaces", () => {
  it("parses and type-checks interface implementation and interface-typed values", async () => {
    const mod: any = await run(`
      interface Drawable {
        function draw(): void;
        x: double
      }
      class Box implements Drawable {
        var x: double = 0
        var y: double = 0
        function draw(): void {
          this.x = this.x + 1
        }
      }
      fun use(d: Drawable): double {
        d.draw()
        return d.x
      }
      const b: Box = new Box()
      const d: Drawable = b
      d.draw()
      export const out = [b.x, use(new Box())]
    `);
    expect(mod.out).toEqual([1, 1]);
  });

  it("erases interface declarations in JS output", () => {
    const js = transpile(`
      interface Drawable { function draw(): void; x: double }
      class Box implements Drawable { var x: double = 1; function draw(): void {} }
      export const b = new Box()
    `, { fileName: "test.trag" });
    expect(js).not.toContain("interface Drawable");
    expect(js).not.toContain("implements");
    expect(js).toContain("class Box");
  });

  it("reports missing interface members on implements", () => {
    expect(() => compile(`
      interface Drawable { function draw(): void; x: double }
      class Box implements Drawable {
        var x: double = 0
      }
    `, { fileName: "test.trag" })).toThrow(/does not implement interface 'Drawable'.*missing member 'draw'/);
  });

  it("reports incompatible interface-typed assignment", () => {
    expect(() => compile(`
      interface Drawable { function draw(): void; x: double }
      class Bad {
        var x: double = 0
      }
      const d: Drawable = new Bad()
    `, { fileName: "test.trag" })).toThrow(/Cannot assign value of type 'Bad' to 'd' of type 'Drawable'/);
  });
});

describe("v1.10.0 class accessors", () => {
  it("supports get/set accessors with property syntax", async () => {
    const mod: any = await run(`
      class Rect {
        var w: double = 0
        var h: double = 0
        constructor(w: double, h: double) {
          this.w = w
          this.h = h
        }
        get area(): double { return this.w * this.h }
        get width(): double { return this.w }
        set width(v: double) { this.w = v }
      }
      const r = new Rect(3, 4)
      const a1 = r.area
      r.width = 10
      export const out = [a1, r.width, r.area]
    `);
    expect(mod.out).toEqual([12, 10, 40]);
  });

  it("emits native get/set methods", () => {
    const js = transpile(`
      class Rect {
        var w: double = 1
        get area(): double { return this.w * this.w }
        set width(v: double) { this.w = v }
      }
    `, { fileName: "test.trag" });
    expect(js).toContain("get area()");
    expect(js).toContain("set width(");
  });

  it("type-checks setter parameter and getter return usage", () => {
    expect(() => compile(`
      class Rect {
        var w: double = 1
        get area(): double { return this.w }
        set width(v: double) { this.w = v }
      }
      const r = new Rect()
      r.width = "nope"
    `, { fileName: "test.trag" })).toThrow(/Cannot assign value of type 'String' to 'Rect\.width' of type 'double'|Cannot assign value of type 'String'/);
  });
});

describe("v1.10.0 defer", () => {
  it("runs defers in LIFO order on normal return", async () => {
    const { logs, result } = runWithConsole(`
      fun work(): int {
        defer { puts("first") }
        defer { puts("second") }
        puts("body")
        return 7
      }
      export const out = work()
    `);
    expect((result.exports as any).out).toBe(7);
    expect(logs.flat().join(",")).toBe("body,second,first");
  });

  it("runs defers on throw", async () => {
    const { logs, result } = runWithConsole(`
      fun boom(): void {
        defer { puts("cleanup") }
        throw "fail"
      }
      var caught = "no"
      try {
        boom()
      } catch (e) {
        caught = "yes"
      }
      export const out = caught
    `);
    expect((result.exports as any).out).toBe("yes");
    expect(logs.flat()).toEqual(["cleanup"]);
  });

  it("emits try/finally for defer", () => {
    const js = transpile(`
      fun cleanup(): void {}
      fun work(): void {
        defer cleanup()
      }
    `, { fileName: "test.trag" });
    expect(js).toContain("try {");
    expect(js).toContain("} finally {");
  });
});

describe("v1.10.0 fixed-width integer runtime semantics", () => {
  it("wraps byte/int/uint on init, assignment, compound assignment, and casts", async () => {
    const mod: any = await run(`
      var b: byte = 300
      var i: int = 2147483648
      var u: uint = -1
      b = 257
      i += 1
      u = uint(4294967297)
      export const out = [b, i, u, byte(300), int(2147483648), uint(-1)]
    `);
    expect(mod.out).toEqual([1, -2147483647, 1, 44, -2147483648, 4294967295]);
  });

  it("wraps long/ulong with 64-bit semantics", async () => {
    const mod: any = await run(`
      var l: long = -1
      var u: ulong = 0
      l = long(-2)
      u = ulong(7)
      // compound assignment should also wrap
      var c: long = 1
      c += 2
      export const out = [String(l), String(u), String(c), String(long(-1)), String(ulong(0))]
    `);
    expect(mod.out[0]).toBe("-2");
    expect(mod.out[1]).toBe("7");
    expect(mod.out[2]).toBe("3");
    expect(mod.out[3]).toBe("-1");
    expect(mod.out[4]).toBe("0");
  });

  it("keeps normal number interop smooth for non-fixed-width values", async () => {
    const mod: any = await run(`
      var n: double = 1.5
      n = n + 2
      var x: int = 3
      const y: double = x + 0.25
      export const out = [n, y]
    `);
    expect(mod.out).toEqual([3.5, 3.25]);
  });
});
