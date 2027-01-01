import { describe, expect, test } from "bun:test";
import { compile } from "../src/compiler.ts";

function js(source: string): string {
  return compile(source, { fileName: "test.trag", sourceMap: false }).code;
}

describe("code generator", () => {
  test("emits clean ES2022 declarations with erased types and semicolons", () => {
    expect(js("const answer = 42")).toBe("const answer = 42;\n");
    expect(js('let name = "world"')).toBe('const name = "world";\n');
    expect(js("var count: int = 1")).toBe("let count = ((1) | 0);\n");
    expect(js("var a = 1, b = 2")).toBe("let a = 1, b = 2;\n");
    expect(js("// comment\nconst x = 1 /* block */\n")).toBe("const x = 1;\n");
  });

  test("emits default initializers for uninitialized variable declarations", () => {
    expect(
      js(
        "var a: int\nvar b: bool\nvar c: String\nvar d: *\nvar e: double\nvar f: float\nvar g: long\nvar h: uint\nvar i: ulong\nvar j: byte",
      ),
    ).toBe(
      [
        "let a = 0;",
        "let b = false;",
        "let c = null;",
        "let d = null;",
        "let e = 0;",
        "let f = 0;",
        "let g = 0;",
        "let h = 0;",
        "let i = 0;",
        "let j = 0;",
        "",
      ].join("\n"),
    );
  });

  test("emits functions with erased parameter and return types", () => {
    expect(
      js(
        "function add(a: int, b: int): int {\n  return a + b\n}\nfunction noop() {}\n",
      ),
    ).toBe(
      "function add(a, b) {\n  return a + b;\n}\nfunction noop() {}\n",
    );
    expect(js("function f(): void { return }")).toBe(
      "function f() {\n  return;\n}\n",
    );
  });

  test("emits nested blocks with two-space indentation", () => {
    expect(js("{\n  const x = 1\n  {\n    var y = 2\n  }\n}")).toBe(
      "{\n  const x = 1;\n  {\n    let y = 2;\n  }\n}\n",
    );
  });

  test("maps trace, puts, and print to console.log", () => {
    expect(js("trace(1)\nputs(2)\nprint(3)")).toBe(
      "console.log(1);\nconsole.log(2);\nconsole.log(3);\n",
    );
  });

  test("does not map a user-defined trace function to console.log", () => {
    expect(js("function trace(x: int): int {\n  return x\n}\nconst y = trace(1)")).toBe(
      "function trace(x) {\n  return x;\n}\nconst y = trace(1);\n",
    );
  });

  test("emits interpolated strings as template literals", () => {
    expect(js('const who = "world"\nputs("Hello, #{who}!")')).toBe(
      'const who = "world";\nconsole.log(`Hello, ${who}!`);\n',
    );
    expect(js('const a = 1\nconst b = 2\nputs("#{a} + #{b} = #{a + b}")')).toBe(
      "const a = 1;\nconst b = 2;\nconsole.log(`${a} + ${b} = ${a + b}`);\n",
    );
  });

  test("escapes template-literal-sensitive characters in interpolated text", () => {
    const source = String.raw`const s = "literal \` and \${x} and \\ end #{1}"`;
    expect(js(source + "\nputs(s)")).toBe(
      "const s = `literal \\` and \\${x} and \\\\ end ${1}`;\nconsole.log(s);\n",
    );
  });

  test("emits plain string literals with JSON escaping", () => {
    const code = js('const s = "a\\"b\\nc"\n');
    expect(code).toBe('const s = "a\\"b\\nc";\n');
  });

  test("emits assignments and compound assignments", () => {
    expect(js("var x = 1\nx = 2\nx += 3")).toBe("let x = 1;\nx = 2;\nx += 3;\n");
  });

  test("parenthesizes subexpressions according to precedence", () => {
    expect(js("const x = (1 + 2) * 3")).toBe("const x = (1 + 2) * 3;\n");
    expect(js("const y = 1 + 2 * 3")).toBe("const y = 1 + 2 * 3;\n");
    expect(js("const z = 1 - (2 - 3)")).toBe("const z = 1 - (2 - 3);\n");
    expect(js("const w = (true ? 1 : 2) + 3")).toBe(
      "const w = (true ? 1 : 2) + 3;\n",
    );
    expect(js("const q = 1 + (true ? 2 : 3)")).toBe(
      "const q = 1 + (true ? 2 : 3);\n",
    );
    expect(js("const n = -(-1)")).toBe("const n = -(-1);\n");
    expect(js("const n = !(1 == 2)")).toBe("const n = !(1 == 2);\n");
    expect(js("const n = -(1 + 2)")).toBe("const n = -(1 + 2);\n");
    expect(js("const n = 1 + 2 + 3")).toBe("const n = 1 + 2 + 3;\n");
    expect(js("const n = 1 - (2 + 3)")).toBe("const n = 1 - (2 + 3);\n");
    expect(js("const n = 1 < 2 && 3 > 2")).toBe("const n = 1 < 2 && 3 > 2;\n");
  });

  test("emits literals, unary expressions, and conditional expressions", () => {
    expect(
      js(
        "const a = 0xFF\nconst b = 1.5e2\nconst c = true\nconst d = false\nconst e = null\nconst f = \"txt\"\nconst g = -1\nconst h = ~1\nconst i = !true\n",
      ),
    ).toBe(
      'const a = 0xFF;\nconst b = 1.5e2;\nconst c = true;\nconst d = false;\nconst e = null;\nconst f = "txt";\nconst g = -1;\nconst h = ~1;\nconst i = !true;\n',
    );
    expect(js("const x = 1 < 2 ? 3 : 4")).toBe("const x = 1 < 2 ? 3 : 4;\n");
  });

  test("emits empty programs as an empty string", () => {
    expect(js("")).toBe("");
    expect(js("// only a comment\n")).toBe("");
  });

  test("emits function calls", () => {
    expect(js("function add(a: int, b: int): int {\n  return a + b\n}\nputs(add(1, 2))")).toBe(
      "function add(a, b) {\n  return a + b;\n}\nconsole.log(add(1, 2));\n",
    );
  });

  test("emits control flow, unless, postfix modifiers, and for..in loops", () => {
    const code = js(
      [
        "var total = 0",
        "if (total == 0) { total = 1 } else if (total == 1) { total = 2 } else { total = 3 }",
        "total += 10 unless total == 0",
        "while (total > 5) { total -= 1 }",
        "for (i in [1, 2]) { total += i }",
      ].join("\n"),
    );
    expect(code).toBe(
      [
        "let total = 0;",
        "if (total == 0) {",
        "  total = 1;",
        "} else if (total == 1) {",
        "  total = 2;",
        "} else {",
        "  total = 3;",
        "}",
        "if (!(total == 0)) {",
        "  total += 10;",
        "}",
        "while (total > 5) {",
        "  total -= 1;",
        "}",
        "{",
        "  const __trag_arr1 = [1, 2];",
        "  const __trag_len1 = __trag_arr1.length;",
        "  for (let __trag_i1 = 0; __trag_i1 < __trag_len1; __trag_i1++) {",
        "    const i = __trag_i1;",
        "    total += i;",
        "  }",
        "}",
        "",
      ].join("\n"),
    );

    expect(
      js(
        [
          "function scan(flag: bool): void {",
          "  while (true) {",
          "    break if flag",
          "    continue unless flag",
          "  }",
          "  if (flag) { puts(1) }",
          "}",
        ].join("\n"),
      ),
    ).toBe(
      [
        "function scan(flag) {",
        "  while (true) {",
        "    if (flag) {",
        "      break;",
        "    }",
        "    if (!flag) {",
        "      continue;",
        "    }",
        "  }",
        "  if (flag) {",
        "    console.log(1);",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("chooses collision-free for..in temporaries", () => {
    const code = js(
      "var __trag_arr1 = 1\nvar __trag_len1 = 2\nvar __trag_i1 = 3\nfor (i in [1]) { puts(i + __trag_arr1 + __trag_len1 + __trag_i1) }",
    );
    expect(code).toContain("  const __trag_arr2 = [1];");
    expect(code).toContain("  const __trag_len2 = __trag_arr2.length;");
    expect(code).toContain("  for (let __trag_i2 = 0; __trag_i2 < __trag_len2; __trag_i2++) {");
  });

  test("emits arrows, function expressions, defaults, objects, and arrays", () => {
    const code = js(
      [
        "const add = (a: int, b: int = 10) => a + b",
        "const tap = function(x: int) { puts(x) }",
        "const obj = x => ({ value: x })",
        'function greet(who: String = "world"): String { return "Hello, #{who}!" }',
        'const person = { name: "Ada", "zip-code": 123 }',
        "const nums: Array.<int> = [1, 2]",
        "const doubled = nums.map(x => x * 2)",
        "const evens = nums.select(x => x % 2 == 0)",
        "nums.each((x: int) => puts(x))",
        "puts(doubled[0] + evens.length)",
      ].join("\n"),
    );
    expect(code).toBe(
      [
        "const add = (a, b = 10) => a + b;",
        "const tap = x => {",
        "  console.log(x);",
        "};",
        "const obj = x => ({ value: x });",
        "function greet(who = \"world\") {",
        "  return `Hello, ${who}!`;",
        "}",
        'const person = { name: "Ada", "zip-code": 123 };',
        "const nums = [1, 2];",
        "const doubled = nums.map(x => x * 2);",
        "const evens = nums.filter(x => x % 2 == 0);",
        "nums.forEach(x => console.log(x));",
        "console.log(doubled[0] + evens.length);",
        "",
      ].join("\n"),
    );
  });

  test("emits classes, inheritance, parameter properties, and both instantiation forms", () => {
    const code = js(
      [
        "class Animal {",
        '  const kind: String = "animal"',
        "  var age: int",
        "  constructor(var name: String, var strength: int = 10) {}",
        '  function describe(): String { return "#{this.name} has strength #{this.strength}" }',
        "}",
        "class Dog extends Animal {",
        "  constructor(name: String, var tricks: int) {",
        "    super(name, 12)",
        "  }",
        "  function describe(): String { return super.describe() }",
        "}",
        'const a = new Dog("Rex", 2)',
        'const b = Dog("Spot", 3)',
      ].join("\n"),
    );
    expect(code).toBe(
      [
        "class Animal {",
        '  kind = "animal";',
        "  age = 0;",
        "  constructor(name, strength = 10) {",
        "    this.name = name;",
        "    this.strength = strength;",
        "  }",
        "  describe() {",
        "    return `${this.name} has strength ${this.strength}`;",
        "  }",
        "}",
        "class Dog extends Animal {",
        "  constructor(name, tricks) {",
        "    super(name, 12);",
        "    this.tricks = tricks;",
        "  }",
        "  describe() {",
        "    return super.describe();",
        "  }",
        "}",
        'const a = new Dog("Rex", 2);',
        'const b = new Dog("Spot", 3);',
        "",
      ].join("\n"),
    );
  });

  test("emits implicit super calls and default constructors for derived classes", () => {
    expect(
      js(
        [
          "class Base { constructor(var x: int = 1) {} }",
          "class Derived extends Base { constructor(var y: int = 2) {} }",
          "class Empty extends Base {}",
          "const d = Derived()",
          "const e = Empty()",
        ].join("\n"),
      ),
    ).toBe(
      [
        "class Base {",
        "  constructor(x = 1) {",
        "    this.x = x;",
        "  }",
        "}",
        "class Derived extends Base {",
        "  constructor(y = 2) {",
        "    super();",
        "    this.y = y;",
        "  }",
        "}",
        "class Empty extends Base {}",
        "const d = new Derived();",
        "const e = new Empty();",
        "",
      ].join("\n"),
    );
  });

  test("emits and/or/not aliases as canonical JavaScript operators", () => {
    expect(js("const a = true and false\nconst b = false or true\nconst c = not false\nputs(\"and or not\")")).toBe(
      'const a = true && false;\nconst b = false || true;\nconst c = !false;\nconsole.log("and or not");\n',
    );
  });

  test("erases ambient declarations and emits browser globals without boilerplate", () => {
    expect(js("declare var myLib: dynamic")).toBe("");
    expect(
      js(
        [
          "declare var myLib: dynamic",
          "declare var count: int, label: String",
          "myLib.start()",
          'const app: HTMLElement = document.getElementById("app")',
          'document.addEventListener("keydown", (event: KeyboardEvent) => {',
          "  event.preventDefault()",
          "  puts(event.key)",
          "})",
          'window.addEventListener("click", (event: MouseEvent) => puts(event.clientX))',
          'const event = new Event("click")',
          "const stored = localStorage.getItem(label)",
        ].join("\n"),
      ),
    ).toBe(
      [
        "myLib.start();",
        'const app = document.getElementById("app");',
        'document.addEventListener("keydown", event => {',
        "  event.preventDefault();",
        "  console.log(event.key);",
        "});",
        'window.addEventListener("click", event => console.log(event.clientX));',
        'const event = new Event("click");',
        "const stored = localStorage.getItem(label);",
        "",
      ].join("\n"),
    );
  });

  test("lowers Ruby String and Array helpers to JavaScript methods", () => {
    expect(
      js(
        [
          'const s = "Hello"',
          "const lower = s.downcase",
          "const upper = s.upcase()",
          'const has = s.include?("ell")',
          "const empty1 = s.empty?()",
          "const empty2 = s.empty?",
          "const xs: int[] = [1, 2]",
          "const joinedDefault = xs.join()",
          'const joined = xs.join(" + ")',
          "const contains = xs.include?(2)",
          "const empty3 = xs.empty?()",
          "const empty4 = xs.empty?",
        ].join("\n"),
      ),
    ).toBe(
      [
        'const s = "Hello";',
        "const lower = s.toLowerCase();",
        "const upper = s.toUpperCase();",
        'const has = s.includes("ell");',
        "const empty1 = (s.length === 0);",
        "const empty2 = (s.length === 0);",
        "const xs = [1, 2];",
        'const joinedDefault = xs.join(",");',
        'const joined = xs.join(" + ");',
        "const contains = xs.includes(2);",
        "const empty3 = (xs.length === 0);",
        "const empty4 = (xs.length === 0);",
        "",
      ].join("\n"),
    );
  });

  test("keeps user class members with Ruby-like names and quotes question-mark names", () => {
    expect(
      js(
        [
          "class Base {",
          "  function empty?(): bool { return true }",
          "}",
          "class Custom extends Base {",
          "  var ready?: bool = true",
          "  function include?(x: String): bool { return false }",
          '  function join(): String { return "custom" }',
          '  function downcase(): String { return "lo" }',
          "  function empty?(): bool { return super.empty?() }",
          "}",
          "const c = new Custom()",
          'puts(c.include?("x"))',
          "puts(c.join())",
          "puts(c.downcase())",
          "puts(c.empty?())",
          "puts(c.ready?)",
          "c.ready? = false",
        ].join("\n"),
      ),
    ).toBe(
      [
        "class Base {",
        '  "empty?"() {',
        "    return true;",
        "  }",
        "}",
        "class Custom extends Base {",
        '  "ready?" = true;',
        '  "include?"(x) {',
        "    return false;",
        "  }",
        "  join() {",
        '    return "custom";',
        "  }",
        "  downcase() {",
        '    return "lo";',
        "  }",
        '  "empty?"() {',
        '    return super["empty?"]();',
        "  }",
        "}",
        "const c = new Custom();",
        'console.log(c["include?"]("x"));',
        "console.log(c.join());",
        "console.log(c.downcase());",
        'console.log(c["empty?"]());',
        'console.log(c["ready?"]);',
        'c["ready?"] = false;',
        "",
      ].join("\n"),
    );
  });
});
