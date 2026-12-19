import { describe, expect, test } from "bun:test";
import { compile } from "../src/compiler.ts";
import { CompileError } from "../src/diagnostics.ts";

function run(source: string): unknown[] {
  const { code } = compile(source, { fileName: "test.trag" });
  const logs: unknown[] = [];
  const fn = new Function("console", code) as (c: { log: (...a: unknown[]) => void }) => void;
  fn({ log: (...a: unknown[]) => logs.push(a.length === 1 ? a[0] : a) });
  return logs;
}

function jsOut(source: string): string {
  return compile(source, { fileName: "test.trag" }).code;
}

function messages(source: string): string[] {
  try {
    compile(source, { fileName: "test.trag" });
  } catch (e) {
    if (e instanceof CompileError) return e.diagnostics.map((d) => d.message);
    throw e;
  }
  throw new Error("Expected compile to fail");
}

describe("v0.3.1 for..of", () => {
  test("iterates values over arrays, ranges, and strings", () => {
    const out = run([
      "const nums: int[] = [10, 20, 30]",
      "for (n of nums) { puts(n) }",
      "for (const x of 1..3) { puts(x) }",
      "for (let ch of \"hey\") { puts(ch) }",
    ].join("\n"));
    expect(out).toEqual([10, 20, 30, 1, 2, 3, "h", "e", "y"]);
  });

  test("infers element types and supports dynamic iterables", () => {
    const out = run([
      "const words: String[] = [\"a\", \"bb\"]",
      "var total = 0",
      "for (w of words) { total += w.length }",
      "puts(total)",
      "declare var anyList: dynamic",
      "jscode { anyList = [1, 2, 3]; }",
      "var sum = 0",
      "for (v of anyList) { sum += v }",
      "puts(sum)",
    ].join("\n"));
    expect(out).toEqual([3, 6]);
  });
});

describe("v0.3.1 access modifiers", () => {
  test("allows public/internal and enforces private/protected", () => {
    const ok = run([
      "class Base {",
      "  public var name: String = \"ok\"",
      "  protected fn secret(): String { return this.name }",
      "  internal fn id(): int { return 7 }",
      "}",
      "class Sub extends Base {",
      "  fn reveal(): String { return this.secret() }",
      "}",
      "const s = new Sub()",
      "puts(s.name)",
      "puts(s.reveal())",
      "puts(s.id())",
    ].join("\n"));
    expect(ok).toEqual(["ok", "ok", 7]);

    expect(messages([
      "class A { private var x: int = 1 }",
      "const a = new A()",
      "puts(a.x)",
    ].join("\n"))[0]).toContain("private");

    expect(messages([
      "class A { protected fn f(): int { return 1 } }",
      "const a = new A()",
      "a.f()",
    ].join("\n"))[0]).toContain("protected");
  });
});

describe("v0.3.1 exceptions and runtime type operators", () => {
  test("supports try/catch/finally/throw and instanceof/typeof", () => {
    const out = run([
      "class Boom {}",
      "function fail(): void { throw new Boom() }",
      "var caughtType = \"\"",
      "var finalized = false",
      "try {",
      "  fail()",
      "} catch (e) {",
      "  if (e instanceof Boom) { caughtType = typeof e }",
      "} finally {",
      "  finalized = true",
      "}",
      "puts(caughtType)",
      "puts(finalized)",
      "puts(typeof \"hi\")",
      "puts((new Boom()) instanceof Boom)",
      "var ok = false",
      "try { throw \"x\" } catch { ok = true }",
      "puts(ok)",
    ].join("\n"));
    expect(out).toEqual(["object", true, "string", true, true]);
  });
});

describe("v0.3.1 js() intrinsic and idempotent declare", () => {
  test("js() emits raw JS expression and declare is idempotent for built-in globals", () => {
    const out = run([
      "declare var Math: dynamic",
      "declare var document: dynamic",
      "const n = js(\"1 + 2 * 3\")",
      "puts(n)",
      "const arr = js(\"[3,2,1].sort((a,b)=>a-b).join(',')\")",
      "puts(arr)",
    ].join("\n"));
    expect(out).toEqual([7, "1,2,3"]);

    const code = jsOut("const x = js(\"({a:1}.a)\")\nputs(x)");
    expect(code).toContain("({a:1}.a)");
  });
});

describe("v0.3.1 globals and external imports", () => {
  test("pre-registers THREE/Node/standard globals", () => {
    // Only typecheck/compile-level smoke: globals should resolve.
    expect(() => compile([
      "declare var performance: dynamic",
      "const g = globalThis",
      "const p = process",
      "const b = Buffer",
      "const t = THREE",
      "const e = Error",
      "const m = Map",
      "const s = Set",
      "puts(typeof g)",
    ].join("\n"), { fileName: "test.trag" })).not.toThrow();
  });

  test("supports external package imports and enforces integer range bounds", () => {
    const code = jsOut([
      'import * as THREE from "three"',
      'import { readFileSync } from "node:fs"',
      "const scene = THREE.Scene",
      "puts(typeof scene)",
      "puts(typeof readFileSync)",
    ].join("\n"));
    expect(code).toContain('import * as THREE from "three"');
    expect(code).toContain('import { readFileSync } from "node:fs"');

    expect(messages("for (i in 1.5..3.5) { puts(i) }")[0]).toContain("Range bounds must have integer types");
  });
});
