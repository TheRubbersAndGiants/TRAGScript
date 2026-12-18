import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compile } from "../src/compiler.ts";

function runSnippet(source: string): unknown[][] {
  const { code } = compile(source, { fileName: "runtime.trag" });
  const logs: unknown[][] = [];
  const fakeConsole = {
    log: (...args: unknown[]) => {
      logs.push(args);
    },
  };
  // Ensures the generated code parses as valid JavaScript before running it.
  const fn = new Function("console", code) as (console: typeof fakeConsole) => void;
  fn(fakeConsole);
  return logs;
}

function runSingle(source: string): unknown[] {
  return runSnippet(source).map((args) => (args.length === 1 ? args[0] : args));
}

describe("runtime behavior", () => {
  test("compiles and runs the hello example", () => {
    const outputs = runSingle(
      [
        'const name = "world"',
        "function greet(who: String): String {",
        '  return "Hello, #{who}!"',
        "}",
        "var count: int = 1",
        "count += 1",
        "puts(greet(name))",
        'trace("Count is #{count}")',
      ].join("\n"),
    );
    expect(outputs).toEqual(["Hello, world!", "Count is 2"]);
  });

  test("evaluates interpolated expressions with precedence and nested strings", () => {
    const outputs = runSingle(
      [
        "const name = \"Trag\"",
        'puts("sum=#{1 + 2 * 3} neg=#{-(1 + 2)} cond=#{1 < 2 ? "yes" : "no"}")',
        'puts("outer #{"inner #{name}"}")',
        'puts("literal \\#{name} \\${5}")',
      ].join("\n"),
    );
    expect(outputs).toEqual([
      "sum=7 neg=-3 cond=yes",
      "outer inner Trag",
      "literal #{name} ${5}",
    ]);
  });

  test("preserves template-literal special characters at runtime", () => {
    const source = String.raw`puts("backtick \` dollar \${x} backslash \\ end #{1}")`;
    expect(runSingle(source)).toEqual(["backtick ` dollar ${x} backslash \\ end 1"]);
  });

  test("preserves escapes and control characters in strings", () => {
    const outputs = runSingle(
      String.raw`puts("a\tb\nc")
puts("quote \" and ' and \u{1F600}")
puts("hex \x41")`,
    );
    expect(outputs).toEqual(['a\tb\nc', "quote \" and ' and \u{1F600}", "hex A"]);
  });

  test("supports single-quoted strings and interpolations", () => {
    const outputs = runSingle(
      [
        "const who = 'TRAG'",
        "puts('Hi, #{who}!')",
        "puts('it\\'s fine')",
      ].join("\n"),
    );
    expect(outputs).toEqual(["Hi, TRAG!", "it's fine"]);
  });

  test("respects arithmetic, bitwise, unary, and boolean operator semantics", () => {
    const outputs = runSingle(
      [
        "puts((1 + 2) * 3)",
        "puts(1 + 2 * 3)",
        "puts(10 - (4 - 1))",
        "puts(10 / 4)",
        "puts(10 % 3)",
        "puts(1 << 3)",
        "puts(16 >> 2)",
        "puts(5 & 3)",
        "puts(5 | 2)",
        "puts(5 ^ 1)",
        "puts(~1)",
        "puts(-(-5))",
        "puts(!(1 == 2))",
        "puts(true && !false)",
        "puts(false || true)",
        "puts(1 < 2 && 3 > 2)",
      ].join("\n"),
    );
    expect(outputs).toEqual([
      9,
      7,
      7,
      2.5,
      1,
      8,
      4,
      1,
      7,
      4,
      -2,
      5,
      true,
      true,
      true,
      true,
    ]);
  });

  test("evaluates conditional expressions", () => {
    expect(
      runSingle(
        [
          "const a = 1 < 2 ? 3 : 4",
          "const b = false ? 3 : true ? 5 : 6",
          "puts(a)",
          "puts(b)",
          'puts(true ? "yes" : "no")',
        ].join("\n"),
      ),
    ).toEqual([3, 5, "yes"]);
  });

  test("supports functions with inferred and explicit return types", () => {
    const outputs = runSingle(
      [
        "function fact(n: int): int {",
        "  return n <= 1 ? 1 : n * fact(n - 1)",
        "}",
        "function double(n: int) {",
        "  return n * 2",
        "}",
        "function signal(): void {",
        '  puts("signal")',
        "  return",
        "}",
        "puts(fact(5))",
        "puts(double(21))",
        "signal()",
      ].join("\n"),
    );
    expect(outputs).toEqual([120, 42, "signal"]);
  });

  test("supports var mutation, compound assignment, and block shadowing", () => {
    const outputs = runSingle(
      [
        "var x = 1",
        "x = 2",
        "x += 3",
        "x *= 2",
        "x -= 1",
        "x /= 3",
        "x %= 2",
        "{",
        "  const x = 100",
        "  puts(x)",
        "}",
        "puts(x)",
        "var a = 1, b = a + 1",
        "puts(a + b)",
      ].join("\n"),
    );
    expect(outputs).toEqual([100, 1, 3]);
  });

  test("initializes uninitialized variables with type defaults", () => {
    const outputs = runSingle(
      [
        "var i: int",
        "var b: bool",
        "var s: String",
        "var d: *",
        "puts(i)",
        "puts(b)",
        "puts(s)",
        "puts(d)",
      ].join("\n"),
    );
    expect(outputs).toEqual([0, false, null, null]);
  });

  test("supports numeric literal formats", () => {
    expect(
      runSingle(
        [
          "puts(0xFF)",
          "puts(0X10)",
          "puts(.5 + .25)",
          "puts(1e3)",
          "puts(1.)",
        ].join("\n"),
      ),
    ).toEqual([255, 16, 0.75, 1000, 1]);
  });

  test("supports string concatenation with other primitives", () => {
    expect(
      runSingle(
        [
          'puts("n=" + 42)',
          'puts(42 + "!")',
          'puts("a" + "b")',
          'puts("x" + 1.5)',
          'puts("x" + true)',
          'puts("x" + null)',
        ].join("\n"),
      ),
    ).toEqual(["n=42", "42!", "ab", "x1.5", "xtrue", "xnull"]);
  });

  test("supports equality operators including null comparisons", () => {
    expect(
      runSingle(
        [
          'puts("a" == "a")',
          'puts("a" != "b")',
          'puts("a" === "a")',
          'puts("a" !== "b")',
          "puts(1 == 1.0)",
          "puts(1 != 2)",
          "const s: String = null",
          "puts(s == null)",
          "puts(s === null)",
          'puts(null == "x")',
          "puts(true == false)",
        ].join("\n"),
      ),
    ).toEqual([true, true, true, true, true, true, true, true, false, false]);
  });

  test("supports calls spanning multiple lines with trailing commas", () => {
    expect(
      runSingle(
        [
          "function add(a: int, b: int): int {",
          "  return a + b",
          "}",
          "puts(",
          "  add(",
          "    1,",
          "    2,",
          "  ),",
          ")",
        ].join("\n"),
      ),
    ).toEqual([3]);
  });

  test("evaluates interpolations containing calls", () => {
    const outputs = runSingle(
      [
        "function twice(x: int): int {",
        "  return x * 2",
        "}",
        'puts("twice(21) = #{twice(21)}")',
      ].join("\n"),
    );
    expect(outputs).toEqual(["twice(21) = 42"]);
  });

  test("interpolates null and bool values", () => {
    expect(
      runSingle(
        [
          "const h: String = null",
          "puts(\"#{h} #{true} #{false} #{1.5}\")",
        ].join("\n"),
      ),
    ).toEqual(["null true false 1.5"]);
  });

  test("runs control flow, unless, postfix modifiers, and word aliases", () => {
    const outputs = runSingle(
      [
        "var total = 0",
        "if (true) { total += 1 } else { total += 100 }",
        "unless (false) { total += 10 }",
        "total += 5 if total == 11",
        "total += 1000 unless total == 16",
        "var i = 0",
        "while (i < 5) {",
        "  i += 1",
        "  continue if i == 2",
        "  break if i == 4",
        "  total += i",
        "}",
        "puts(total)",
        "puts(true and not false or false)",
      ].join("\n"),
    );
    expect(outputs).toEqual([20, true]);
  });

  test("iterates arrays by index with for..in, including nested loops", () => {
    const outputs = runSingle(
      [
        "const values = [10, 20, 30]",
        "var sum = 0",
        "for (i in values) { sum += values[i] }",
        "const grid = [[1, 2], [3, 4]]",
        "var gridTotal = 0",
        "for (row in grid) {",
        "  for (col in grid[row]) {",
        "    gridTotal += grid[row][col]",
        "  }",
        "}",
        "puts(sum)",
        "puts(gridTotal)",
      ].join("\n"),
    );
    expect(outputs).toEqual([60, 10]);
  });

  test("runs classes, inheritance, super calls, parameter properties, and both instantiations", () => {
    const outputs = runSingle(
      [
        "class Giant {",
        '  const kind: String = "giant"',
        "  constructor(var name: String, var strength: int = 10) {}",
        '  function describe(): String { return "#{this.name} (#{this.strength})" }',
        "}",
        "class Rubber extends Giant {",
        "  constructor(name: String, var stretch: int) {",
        "    super(name, 12)",
        "  }",
        '  function describe(): String { return "Rubber #{this.name}: #{super.describe()}" }',
        "}",
        "class Point {",
        "  function Point(var x: int, var y: int) {}",
        "  function sum(): int { return this.x + this.y }",
        "}",
        'const g = new Giant("Goliath")',
        'const r = Rubber("Band", 3)',
        "const p = Point(2, 3)",
        "const q = new Point(4, 5)",
        "puts(g.describe())",
        "puts(r.describe())",
        "puts(g.kind)",
        "puts(r.stretch)",
        "puts(p.sum())",
        "puts(q.sum())",
      ].join("\n"),
    );
    expect(outputs).toEqual([
      "Goliath (10)",
      "Rubber Band: Band (12)",
      "giant",
      3,
      5,
      9,
    ]);
  });

  test("runs class field defaults, implicit super, and mutable field methods", () => {
    const outputs = runSingle(
      [
        "class Base { constructor(var x: int = 5) {} }",
        "class Child extends Base { constructor(var y: int = 7) {} }",
        "class Counter {",
        "  var count: int",
        '  const label: String = "count"',
        "  function increment(): int {",
        "    this.count += 1",
        "    return this.count",
        "  }",
        "}",
        "const c = Child()",
        "const counter = Counter()",
        "counter.increment()",
        "counter.increment()",
        "puts(c.x + c.y)",
        "puts(counter.count)",
        "puts(counter.label)",
      ].join("\n"),
    );
    expect(outputs).toEqual([12, 2, "count"]);
  });

  test("runs objects, width subtyping, arrays, and collection helpers", () => {
    const outputs = runSingle(
      [
        'const hero = { name: "Ada", victories: 0 }',
        "hero.victories += 2",
        "const wide = { a: 1, b: 2 }",
        "const narrow: { a: int } = wide",
        "narrow.a += 10",
        "const nums: int[] = [1, 2, 3, 4]",
        "const doubled: Array<int> = nums.map(x => x * 2)",
        "const strong: Array.<int> = doubled.select(x => x >= 6)",
        "const bonuses: []int = [100, 200]",
        "strong.each(x => puts(x))",
        "var total = 0",
        "for (i in strong) { total += strong[i] }",
        "for (i in bonuses) { total += bonuses[i] }",
        "puts(hero.name)",
        "puts(hero.victories)",
        "puts(narrow.a)",
        "puts(wide.a)",
        "puts(doubled[2])",
        "puts(strong.length)",
        "puts(total)",
      ].join("\n"),
    );
    expect(outputs).toEqual([6, 8, "Ada", 2, 11, 11, 6, 2, 314]);
  });

  test("runs first-class functions, arrows, anonymous functions, and defaults", () => {
    const outputs = runSingle(
      [
        "const add = (a: int, b: int = 10) => a + b",
        "function apply(f: (int) => int, x: int): int { return f(x) }",
        "const double = x => x * 2",
        "const anon = function(x: int): int { return x + 1 }",
        'function greet(who: String = "world"): String { return "Hello, #{who}!" }',
        "const make = (x: int) => ({ value: x })",
        "const choose = (flag: bool, a: int, b: int): int => {",
        "  if (flag) { return a }",
        "  return b",
        "}",
        "puts(add(1))",
        "puts(add(1, 2))",
        "puts(apply(double, 5))",
        "puts(anon(4))",
        "puts(greet())",
        'puts(greet("Trag"))',
        "puts(make(7).value)",
        "puts(choose(true, 1, 2))",
        "puts(choose(false, 1, 2))",
      ].join("\n"),
    );
    expect(outputs).toEqual([
      11,
      3,
      10,
      5,
      "Hello, world!",
      "Hello, Trag!",
      7,
      1,
      2,
    ]);
  });

  test("runs Ruby-style String and Array helpers", () => {
    const outputs = runSingle(
      [
        'const text = "Hello World"',
        "puts(text.downcase)",
        "puts(text.upcase())",
        'puts(text.include?("World"))',
        'puts(text.include?("world"))',
        "puts(text.empty?())",
        'puts("".empty?)',
        "const nums: int[] = [1, 2, 3]",
        "puts(nums.join)",
        'puts(nums.join(" + "))',
        "puts(nums.include?(2))",
        "puts(nums.include?(9))",
        "puts(nums.empty?())",
        "const none: String[] = []",
        "puts(none.empty?)",
        "puts(none.join())",
      ].join("\n"),
    );
    expect(outputs).toEqual([
      "hello world",
      "HELLO WORLD",
      true,
      false,
      false,
      true,
      "1,2,3",
      "1 + 2 + 3",
      true,
      false,
      false,
      true,
      "",
    ]);
  });

  test("runs user-defined fields and methods before Ruby helpers", () => {
    const outputs = runSingle(
      [
        "class Custom {",
        "  var ready?: bool = true",
        '  var downcase: String = "field-down"',
        "  function include?(x: String): bool { return false }",
        "  function empty?(): bool { return this.ready? }",
        '  function join(sep: String = ","): String { return "custom#{sep}" }',
        '  function upcase(): String { return "USER" }',
        "}",
        "const c = new Custom()",
        "puts(c.downcase)",
        "puts(c.ready?)",
        'puts(c.include?("x"))',
        "puts(c.empty?())",
        "puts(c.join())",
        'puts(c.join("-"))',
        "puts(c.upcase())",
        "c.ready? = false",
        "puts(c.empty?())",
      ].join("\n"),
    );
    expect(outputs).toEqual([
      "field-down",
      true,
      false,
      true,
      "custom,",
      "custom-",
      "USER",
      false,
    ]);
  });

  test("compiles and runs the website example with simulated DOM events", () => {
    const source = readFileSync(
      join(import.meta.dir, "..", "examples", "website.trag"),
      "utf8",
    );
    const { code } = compile(source, { fileName: "website.trag" });
    const listeners: Record<string, Function[]> = {};
    const app = {
      textContent: "",
      innerHTML: "",
      addEventListener(type: string, handler: Function) {
        (listeners[type] ??= []).push(handler);
      },
    };
    const status = {
      textContent: "",
      innerHTML: "",
      addEventListener(type: string, handler: Function) {
        (listeners[type] ??= []).push(handler);
      },
    };
    const fakeDocument = {
      getElementById(id: string) {
        return id === "app" ? app : status;
      },
      addEventListener(type: string, handler: Function) {
        (listeners[type] ??= []).push(handler);
      },
    };
    const analyticsEvents: unknown[][] = [];
    const fakeAnalytics = {
      track(...args: unknown[]) {
        analyticsEvents.push(args);
      },
    };
    const logs: unknown[][] = [];
    const run = new Function("console", "document", "analytics", code) as (
      console: { log: (...args: unknown[]) => void },
      document: typeof fakeDocument,
      analytics: typeof fakeAnalytics,
    ) => void;
    run(
      { log: (...args: unknown[]) => logs.push(args) },
      fakeDocument,
      fakeAnalytics,
    );

    expect(logs.flat()).toEqual([
      "Shortcuts: S / K / ?",
      "Nav: home | about | contact",
      "Has about? true",
      "Empty nav? false",
      "hello world",
      "HELLO WORLD",
      "Headline mentions World? true",
      "Headline empty? false",
    ]);
    expect(status.textContent).toBe("Ready");

    listeners.click![0]!({ type: "click", clientX: 10, clientY: 20 });
    expect(status.textContent).toBe("Clicked at 10, 20");

    let prevented = 0;
    listeners.keydown![0]!({
      key: "S",
      type: "keydown",
      preventDefault() {
        prevented++;
      },
    });
    expect(prevented).toBe(1);
    expect(status.textContent).toBe("Shortcut: save (S)");
    expect(analyticsEvents).toEqual([["shortcut", "save"]]);

    listeners.keydown![0]!({
      key: "K",
      type: "keydown",
      preventDefault() {
        prevented++;
      },
    });
    expect(prevented).toBe(2);
    expect(status.textContent).toBe("Shortcut: search (K)");
    expect(analyticsEvents).toEqual([
      ["shortcut", "save"],
      ["shortcut", "search"],
    ]);

    listeners.keydown![0]!({
      key: "?",
      type: "keydown",
      preventDefault() {
        prevented++;
      },
    });
    expect(prevented).toBe(3);
    expect(status.textContent).toBe("Shortcut: help (?)");

    listeners.keydown![0]!({
      key: "Escape",
      type: "keydown",
      preventDefault() {
        prevented++;
      },
    });
    expect(prevented).toBe(3);
    expect(status.innerHTML).toBe("<strong>Menu closed</strong>");
  });
});
