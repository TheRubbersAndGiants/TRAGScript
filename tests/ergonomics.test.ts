import { describe, expect, test } from "bun:test";
import { compile } from "../src/compiler.ts";

function js(source: string): string {
  return compile(source, { fileName: "ergonomics.trag", sourceMap: false }).code;
}

function errors(source: string): string {
  try {
    compile(source, { fileName: "ergonomics.trag" });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

function run(source: string): unknown[] {
  const code = js(source);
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

describe("browser and standard globals", () => {
  test("pre-registers Math and JSON as ambient dynamic globals", () => {
    expect(() =>
      compile(
        [
          "const roll: int = Math.floor(Math.random() * 6) + 1",
          'const payload = JSON.stringify({ ok: true, roll: roll })',
          "const parsed = JSON.parse(payload)",
          "puts(parsed)",
        ].join("\n"),
      ),
    ).not.toThrow();

    expect(js("const n = Math.max(2, 5)\nconst s = JSON.stringify({ a: 1 })")).toBe(
      [
        "const n = Math.max(2, 5);",
        'const s = JSON.stringify({ a: 1 });',
        "",
      ].join("\n"),
    );
    expect(errors("Math = null")).toContain("Cannot assign to immutable binding 'Math'");
    expect(errors("JSON = null")).toContain("Cannot assign to immutable binding 'JSON'");
  });

  test("expands Event, KeyboardEvent, and MouseEvent fields with precise types", () => {
    const source = [
      "const event: Event = window.event",
      "const key: KeyboardEvent = window.event",
      "const mouse: MouseEvent = window.event",
      "const target: dynamic = event.target",
      "const current: dynamic = key.currentTarget",
      "const ctrl: bool = key.ctrlKey",
      "const meta: bool = mouse.metaKey",
      "const shift: bool = event.shiftKey",
      "const alt: bool = mouse.altKey",
      "const x: double = mouse.clientX",
      "const y: double = key.clientY",
      "const button: int = mouse.button",
      "const which: int = key.which",
      "const mouseWhich: int = event.which",
      "const keyName: String = key.key",
      "const code: String = key.code",
    ].join("\n");
    expect(() => compile(source, { fileName: "events.trag" })).not.toThrow();

    expect(
      errors("const key: KeyboardEvent = window.event\nconst bad: String = key.ctrlKey"),
    ).toContain("Cannot assign value of type 'bool' to 'bad' of type 'String'");
    // fixed-width int assignment wraps at runtime (v1.10.0 semantics)
    expect(() =>
      compile("const mouse: MouseEvent = window.event\nconst ok: int = mouse.clientX", { fileName: "events.trag" }),
    ).not.toThrow();
    expect(
      errors("const mouse: MouseEvent = window.event\nconst bad: String = mouse.button"),
    ).toContain("Cannot assign value of type 'int' to 'bad' of type 'String'");
    expect(
      errors("const event: Event = window.event\nconst bad = event.key"),
    ).toContain("Property 'key' does not exist");
  });
});

describe("Ruby helpers on dynamic values", () => {
  test("lowers downcase, upcase, include?, and empty? on dynamic receivers", () => {
    const code = js(
      [
        "declare var value: dynamic",
        "const lower = value.downcase",
        "const upper = value.upcase()",
        'const has = value.include?("x")',
        "const empty1 = value.empty?",
        "const empty2 = value.empty?()",
        "const empty3 = value.empty?",
      ].join("\n"),
    );
    expect(code).toBe(
      [
        "const lower = value.toLowerCase();",
        "const upper = value.toUpperCase();",
        'const has = value.includes("x");',
        "const empty1 = (value.length === 0);",
        "const empty2 = (value.length === 0);",
        "const empty3 = (value.length === 0);",
        "",
      ].join("\n"),
    );
  });

  test("validates helper arity on dynamic receivers", () => {
    expect(
      errors("declare var value: dynamic\nvalue.include?()"),
    ).toContain("Ruby helper '.include?' expects 1 argument, but got 0");
    expect(
      errors('declare var value: dynamic\nvalue.include?("a", "b")'),
    ).toContain("Ruby helper '.include?' expects 1 argument, but got 2");
    expect(
      errors("declare var value: dynamic\nvalue.downcase(1)"),
    ).toContain("Ruby helper '.downcase' expects 0 arguments, but got 1");
    expect(
      errors("declare var value: dynamic\nvalue.empty?(1)"),
    ).toContain("Ruby helper '.empty?' expects 0 arguments, but got 1");
  });

  test("runs lowered helpers, Math, and JSON against dynamic values", () => {
    const outputs = run(
      [
        'const text: dynamic = "HeLLo"',
        "puts(text.downcase)",
        "puts(text.upcase())",
        'puts(text.include?("LL"))',
        'const blank: dynamic = ""',
        "puts(blank.empty?)",
        "const items: dynamic = [1, 2, 3]",
        "puts(items.include?(2))",
        "puts(items.empty?)",
        "puts(Math.max(4, 9))",
        "puts(JSON.stringify({ ok: true }))",
      ].join("\n"),
    );
    expect(outputs).toEqual([
      "hello",
      "HELLO",
      true,
      true,
      true,
      false,
      9,
      '{"ok":true}',
    ]);
  });
});
