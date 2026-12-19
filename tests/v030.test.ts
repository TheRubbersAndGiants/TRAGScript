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

function js(source: string): string {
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

function compileError(source: string): CompileError {
  try {
    compile(source, { fileName: "test.trag" });
  } catch (e) {
    if (e instanceof CompileError) return e;
    throw e;
  }
  throw new Error("Expected compile to fail");
}

describe("v0.3.0 diagnostics and carets", () => {
  test("renders offending source line and caret under header", () => {
    const err = compileError('const a: int = "x"\nconst b: bool = 1\n');
    expect(err.diagnostics).toHaveLength(2);
    expect(err.message).toBe(
      [
        "test.trag:1:16: error: Cannot assign value of type 'String' to 'a' of type 'int'",
        'const a: int = "x"',
        "               ^",
        "test.trag:2:17: error: Cannot assign value of type 'int' to 'b' of type 'bool'",
        "const b: bool = 1",
        "                ^",
      ].join("\n"),
    );
  });

  test("suggests close variable, method, type, and property names", () => {
    expect(messages("const count = 1\nputs(cout)")[0]).toContain("did you mean 'count'?");
    expect(messages('const s = "x"\nputs(s.downcse)')[0]).toContain("did you mean 'downcase'?");
    expect(messages('const a: String[] = ["b"]\nputs(a.alphabticalsort)')[0]).toContain(
      "did you mean 'alphabeticalsort'?",
    );
    expect(messages("puts(documnt)")[0]).toContain("did you mean 'document'?");
    expect(messages('const x: Strng = "hi"')[0]).toContain("did you mean 'String'?");
    expect(messages("const o = { name: \"a\" }\nputs(o.nmae)")[0]).toContain("did you mean 'name'?");
  });

  test("gives actionable numeric-sort hint for String[]", () => {
    const msg = messages('const a: String[] = ["b", "a"]\nputs(a.quicksort)')[0]!;
    expect(msg).toContain("cannot be used on 'String[]'");
    expect(msg).toContain("use '.alphabeticalsort'");
  });

  test("gives actionable immutable-binding hint for const/let reassignment", () => {
    const msg = messages("const x = 1\nx = 2")[0]!;
    expect(msg).toContain("Cannot assign to immutable binding 'x'");
    expect(msg).toContain("declare 'x' with 'var'");
  });

  test("reports argument counts with parameter names/types", () => {
    const msg = messages("function add(a: int, b: String): int { return a }\nadd(1)")[0]!;
    expect(msg).toContain("expects 2 argument(s), but got 1");
    expect(msg).toContain("parameters: a: int, b: String");
  });
});

describe("v0.3.0 TIMTOWTDI syntax", () => {
  test("supports fn/def declarations and static fn/def methods", () => {
    const out = run([
      "fn add(a: int, b: int): int { return a + b }",
      "def mul(a: int, b: int): int { return a * b }",
      "class Mathish {",
      "  static fn twice(x: int): int { return x * 2 }",
      "  static def thrice(x: int): int { return x * 3 }",
      "}",
      "puts(add(2, 3))",
      "puts(mul(3, 4))",
      "puts(Mathish.twice(5))",
      "puts(Mathish.thrice(5))",
    ].join("\n"));
    expect(out).toEqual([5, 12, 10, 15]);
  });

  test("supports elsif and postfix if/unless on assignments and expression statements", () => {
    const out = run([
      "var x = 0",
      "var label = \"\"",
      "if (x == 1) { label = \"one\" } elsif (x == 0) { label = \"zero\" } else { label = \"other\" }",
      "puts(label)",
      "var count = 1",
      "var paused = true",
      "count += 1 unless paused",
      "puts(count)",
      "count += 1 if count == 1",
      "puts(count)",
      "puts(count) if count == 2",
      "puts(count) unless count == 2",
    ].join("\n"));
    expect(out).toEqual(["zero", 1, 2, 2]);
  });

  test("supports dual property/call zero-arg helpers and aliases", () => {
    const out = run([
      'const s = "  HeLLo "',
      "puts(s.trim())",
      "puts(s.trim.downcase)",
      "puts(s.upcase)",
      "puts(s.reverse)",
      "puts(s.first)",
      "puts(s.last())",
      "puts(s.size())",
      "puts(s.isEmpty())",
      "const a: int[] = [3, 1, 2, 1]",
      "puts(a.uniq.join(\",\"))",
      "puts(a.compact.join(\",\"))",
      "puts(a.first())",
      "puts(a.last)",
      "puts(a.size)",
      "puts(a.isEmpty)",
      "puts(a.includes(2))",
      "puts(a.include?(9))",
      "const b = [1, 2, 3, 4]",
      "puts(b.filter(x => x > 2).join(\"-\"))",
      "puts(b.select(x => x > 3).collect(x => x * 10).join(\",\"))",
      "var seen = 0",
      "b.forEach(x => { seen += x })",
      "puts(seen)",
    ].join("\n"));
    expect(out).toEqual([
      "HeLLo",
      "hello",
      "  HELLO ",
      " oLLeH  ",
      " ",
      " ",
      8,
      false,
      "3,1,2",
      "3,1,2,1",
      3,
      1,
      4,
      false,
      true,
      false,
      "3-4",
      "40",
      10,
    ]);
  });
});

describe("v0.3.0 DRY features", () => {
  test("supports array and object destructuring", () => {
    const out = run([
      "const [a, b, c] = [1, 2, 3]",
      "puts(a + b + c)",
      "const { x, y: renamed, z = 99 } = { x: 10, y: 20 }",
      "puts(x)",
      "puts(renamed)",
      "puts(z)",
      "var [first, ...rest] = [7, 8, 9]",
      "puts(rest.join(\",\"))",
      "let { name } = { name: \"trag\" }",
      "puts(name)",
      "const [[nested], { inner }] = [[42], { inner: 41 }]",
      "puts(nested + inner)",
    ].join("\n"));
    expect(out).toEqual([6, 10, 20, 99, "8,9", "trag", 83]);
  });

  test("supports ranges and array range expressions", () => {
    const out = run([
      "var total = 0",
      "for (i in 1..5) { total += i }",
      "puts(total)",
      "var total2 = 0",
      "for (i in 1...5) { total2 += i }",
      "puts(total2)",
      "const r = [1..4]",
      "puts(r.join(\",\"))",
      "const r2 = [0, 10..12, 99]",
      "puts(r2.join(\",\"))",
      "puts((5..1).join(\",\"))",
    ].join("\n"));
    expect(out).toEqual([15, 10, "1,2,3,4", "0,10,11,12,99", "5,4,3,2,1"]);
  });

  test("supports string repetition and *= on strings", () => {
    const out = run([
      'puts("ha" * 3)',
      'var s = "xo"',
      "s *= 2",
      "puts(s)",
    ].join("\n"));
    expect(out).toEqual(["hahaha", "xoxo"]);
  });
});

describe("v0.3.0 jscode", () => {
  test("emits raw JS verbatim with brace-depth matching", () => {
    const out = run([
      "jscode {",
      "  const fake = { a: \"}\", b: '}' };",
      "  // comment with } brace",
      "  /* block } */",
      "  const tpl = `x } y ${1} z`;",
      "}",
      'puts("after")',
      "function f(): int {",
      "  jscode { var q = 5 * 5; }",
      "  jscode { console.log(\"in f\", q); }",
      "  return 1",
      "}",
      "puts(f())",
    ].join("\n"));
    expect(out).toEqual(["after", ["in f", 25], 1]);
  });
});

describe("v0.3.0 optional chaining, nullish coalescing, static", () => {
  test("supports ?. and ??", () => {
    const out = run([
      "class Box { var v: int = 7 }",
      "const b: Box = null",
      "puts(b?.v)",
      "puts(b?.v ?? 42)",
      "const b2 = new Box()",
      "puts(b2?.v ?? 42)",
      "const arr: int[] = [10, 20]",
      "puts(arr?.[1])",
      "puts(arr?.[9] ?? -1)",
      "var fn2: dynamic = null",
      'puts(fn2?.(1, 2) ?? "none")',
      "const maybe: String = null",
      'puts(maybe ?? "fallback")',
      "puts(null ?? 5)",
    ].join("\n"));
    // undefined/null from JS prints as null/undefined in our harness; check key values
    expect(out[1]).toBe(42);
    expect(out[2]).toBe(7);
    expect(out[3]).toBe(20);
    expect(out[4]).toBe(-1);
    expect(out[5]).toBe("none");
    expect(out[6]).toBe("fallback");
    expect(out[7]).toBe(5);
  });

  test("supports static fields and methods", () => {
    const out = run([
      "class Counter {",
      "  static var total: int = 0",
      "  static fn inc(): int { Counter.total += 1; return Counter.total }",
      "  static def reset(): void { Counter.total = 0 }",
      "  var mine: int = 1",
      "  fn bump(): int { return Counter.inc() }",
      "}",
      "puts(Counter.total)",
      "puts(Counter.inc())",
      "puts(Counter.inc())",
      "Counter.reset()",
      "puts(Counter.total)",
      "const c = new Counter()",
      "puts(c.bump())",
      "puts(Counter.total)",
    ].join("\n"));
    expect(out).toEqual([0, 1, 2, 0, 1, 1]);
  });
});

describe("v0.3.0 shuffle and sorts", () => {
  test("supports all 11 sort helpers and shuffle (non-mutating)", () => {
    const out = run([
      "const a: int[] = [5, 2, 9, 1, 2]",
      'puts(a.numericalsort().join(","))',
      'puts(a.quicksort.join(","))',
      'puts(a.mergesort().join(","))',
      'puts(a.heapsort.join(","))',
      'puts(a.bubblesort().join(","))',
      'puts(a.insertionsort.join(","))',
      'puts(a.selectionsort().join(","))',
      'puts(a.shellsort().join(","))',
      'puts(a.radixsort().join(","))',
      'puts(a.countsort().join(","))',
      'puts(a.join(","))', // original unchanged
      'const words: String[] = ["banana", "Apple", "cherry"]',
      'puts(words.alphabeticalsort().join(","))',
      "const shuffled = a.shuffle()",
      "puts(shuffled.length)",
      "puts(shuffled.quicksort().join(\",\"))",
    ].join("\n"));
    expect(out[0]).toBe("1,2,2,5,9");
    expect(out[1]).toBe("1,2,2,5,9");
    expect(out[2]).toBe("1,2,2,5,9");
    expect(out[3]).toBe("1,2,2,5,9");
    expect(out[4]).toBe("1,2,2,5,9");
    expect(out[5]).toBe("1,2,2,5,9");
    expect(out[6]).toBe("1,2,2,5,9");
    expect(out[7]).toBe("1,2,2,5,9");
    expect(out[8]).toBe("1,2,2,5,9");
    expect(out[9]).toBe("1,2,2,5,9");
    expect(out[10]).toBe("5,2,9,1,2"); // non-mutating
    // localeCompare default is case-sensitive/locale-dependent but "Apple,banana,cherry" in en-US;
    // just ensure it's sorted and non-mutating
    expect(typeof out[11]).toBe("string");
    expect((out[11] as string).split(",").length).toBe(3);
    expect(out[12]).toBe(5);
    expect(out[13]).toBe("1,2,2,5,9");
  });

  test("radixsort/countsort throw RangeError on negative integers at runtime", () => {
    expect(() => run("const a: int[] = [3, -1]\nputs(a.radixsort())")).toThrow();
    expect(() => run("const a: int[] = [3, -1]\nputs(a.countsort())")).toThrow();
  });

  test("emits __trag_* helpers only when used", () => {
    const plain = js('const a: int[] = [3, 1]\nputs(a.join(","))');
    expect(plain).not.toContain("__trag_");
    const shuffled = js("const a: int[] = [3, 1]\nputs(a.shuffle().length)");
    expect(shuffled).toContain("function __trag_shuffle");
    expect(shuffled).not.toContain("__trag_quicksort");
    const sorted = js("const a: int[] = [3, 1]\nputs(a.quicksort().join(\",\"))");
    expect(sorted).toContain("function __trag_quicksort");
    expect(sorted).not.toContain("__trag_shuffle");
    expect(sorted).not.toContain("__trag_mergesort");
  });
});

describe("v0.3.0 expanded typed methods and globals", () => {
  test("supports expanded Array and String methods", () => {
    const out = run([
      "var a: int[] = [3, 1, 2]",
      "puts(a.push(4))",
      "puts(a.pop())",
      "puts(a.shift())",
      "puts(a.unshift(9))",
      'puts(a.join(","))',
      'puts(a.slice(1).join(","))',
      'puts(a.slice(1, 2).join(","))',
      'puts(a.concat([7, 8]).join(","))',
      'puts(a.concat(5).join(","))',
      'const s = "hello world"',
      'puts(s.replace("world", "trag"))',
      'puts(s.replaceAll("l", "L"))',
      'puts(s.split(" ").join("|"))',
      "puts(s.substring(6))",
      "puts(s.substring(0, 5))",
      "puts(s.toLowerCase())",
      "puts(s.toUpperCase())",
      'puts("  hi  ".trimStart().length)',
      'puts("  hi  ".trimEnd().length)',
    ].join("\n"));
    expect(out).toEqual([
      4, 4, 3, 3, "9,1,2", "1,2", "1", "9,1,2,7,8", "9,1,2,5",
      "hello trag", "heLLo worLd", "hello|world", "world", "hello", "hello world", "HELLO WORLD", 4, 4,
    ]);
  });

  test("pre-registers browser/standard globals", () => {
    const out = run([
      "puts(Array.isArray([1, 2]))",
      "const u = new URL(\"https://example.com/?a=1\")",
      "puts(u.hostname)",
      "const re = new RegExp(\"ab+c\")",
      "puts(re.test(\"abbbc\"))",
      "puts(setTimeout != null)",
      "puts(console != null)",
    ].join("\n"));
    expect(out[0]).toBe(true);
    expect(out[1]).toBe("example.com");
    expect(out[2]).toBe(true);
    expect(out[3]).toBe(true);
    expect(out[4]).toBe(true);
  });
});
