import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { compile } from "../src/compiler.ts";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v180-eliw-"));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function runJs(code: string): any {
  const fn = new Function(`${code}\n; return (globalThis.__out ?? undefined);`);
  return fn();
}

describe("v1.8.0 stdlib and ELIW", () => {
  test("new trag/* stdlib modules compile and export expected API", () => {
    const mods = [
      ["trag/r", ["seq", "mean", "median", "sd", "variance", "quantile", "vecAdd", "vecMul"]],
      ["trag/q", ["til", "avg", "med", "dev", "prd", "distinct", "sums", "deltas", "show"]],
      ["trag/quantum", ["measure", "hadamard", "bellPair", "fact"]],
      ["trag/red", ["probe", "rejoin", "either", "all", "any"]],
      ["trag/cobol", ["picFormat", "displayBox", "computeTotal"]],
      ["trag/speedcode", ["sqrt", "sin", "cos", "exp", "log", "abs", "evalPoly"]],
      ["trag/contract", ["require", "ensure", "invariant", "dump"]],
    ] as const;
    for (const [spec, names] of mods) {
      const src = `import { ${names.join(", ")} } from "${spec}"\nputs(${JSON.stringify(spec)})\n`;
      const out = compile(src, { fileName: "main.tgs" }).code;
      expect(out).toContain("console.log");
    }
  });

  test("ISO 8601 helpers in trag/time compile", () => {
    const src = `import { parseIso, toIsoDate } from "trag/time"\nconst t = parseIso("2026-01-02T03:04:05Z")\nputs(toIsoDate(t))\n`;
    const out = compile(src, { fileName: "main.tgs" }).code;
    expect(out).toContain("parseIso");
    expect(out).toContain("toIsoDate");
  });

  test("natural-English equals/gains/loses and in a loop end of loop", () => {
    const src1 = `counter equals 0\ncounter gains 1\ncounter loses 1\nputs(counter)\n`;
    const out1 = compile(src1, { fileName: "main.tgs" }).code;
    expect(out1).toContain("counter = 0");
    expect(out1).toContain("counter += 1");
    expect(out1).toContain("counter -= 1");
    const out2 = compile(`var counter = 0\ncounter gains 1\nputs(counter)\n`, { fileName: "main.tgs" }).code;
    expect(out2).toContain("counter += 1");
  });

  test("defer lowers to try/finally in reverse order", () => {
    const src = `
function demo() {
  defer puts("second")
  defer puts("first")
  puts("body")
}
`;
    const out = compile(src, { fileName: "main.tgs" }).code;
    expect(out).toContain("try {");
    expect(out).toContain("} finally {");
    // LIFO: defers registered in order, executed in reverse
    expect(out).toContain(".push(() => {");
    expect(out.indexOf("__trag_defers_")).toBeGreaterThan(-1);
    expect(out).toContain("for (let __i =");
  });

  test("pipe operator |> lowers calls", () => {
    const src = `
function double(x: int): int { return x * 2 }
function add(a: int, b: int): int { return a + b }
const a = 5 |> double
const b = 5 |> add(3)
`;
    const out = compile(src, { fileName: "main.tgs" }).code;
    expect(out).toContain("double(5)");
    expect(out).toContain("add(5, 3)");
  });

  test("from ... import ... syntax works", () => {
    const dir = makeTempDir();
    const dep = join(dir, "dep.tgs");
    const main = join(dir, "main.tgs");
    writeFileSync(dep, "export function add(a, b) { return a + b }\n", "utf8");
    writeFileSync(main, "from \"./dep.tgs\" import add\nputs(add(1,2))\n", "utf8");
    const out = compile(readFileSync(main, "utf8"), { fileName: main }).code;
    expect(out).toContain("import { add } from \"./dep.js\"");
  });

  test("<- assignment and mut/assert work", () => {
    const src = `
mut x <- 1
x <- x + 1
assert(x == 2)
`;
    const out = compile(src, { fileName: "main.tgs" }).code;
    expect(out).toContain("x = 1");
    expect(out).toContain("x = x + 1");
    expect(out).toMatch(/require\(|if \(!\(/);
  });

  test("DISPLAY/MOVE/ADD TO/SUBTRACT FROM/PRINT/STOP/SQRT/ABS work", () => {
    const src = `
var total: int = 0
MOVE 5 TO total
ADD 2 TO total
SUBTRACT 1 FROM total
DISPLAY(total)
PRINT(total)
var r = SQRT(9)
var a = ABS(-3)
`;
    const out = compile(src, { fileName: "main.tgs" }).code;
    expect(out).toContain("total = ((5) | 0)");
    expect(out).toContain("total = (((total + 2)) | 0)");
    expect(out).toContain("total = (((total - 1)) | 0)");
    expect(out).toContain("console.log(total)");
    expect(out).toContain("Math.sqrt");
    expect(out).toContain("Math.abs");
  });

  test("probe/rejoin/either/til/avg/prd/distinct/show/seq/measure/Fact/Message/require/ensure/dump builtins compile", () => {
    const src = `
const a = til(3)
const b = avg([1,2,3])
const c = prd([2,3,4])
const d = distinct([1,1,2])
const e = rejoin(["a","b"])
const f = either(true, 1, 2)
const g = seq(1, 3, 1)
show(a)
probe(b)
dump(c)
Message("hi")
require(true)
ensure(true)
Fact(true)
const m = measure(0)
`;
    const out = compile(src, { fileName: "main.tgs" }).code;
    expect(out).toContain("Array.from");
    expect(out).toContain("reduce");
    expect(out).toContain("new Set");
    expect(out).toContain("Math.random");
  });

  test("schema and operation aliases compile", () => {
    const src = `
schema Point {
  var x: int = 0
  var y: int = 0
}
operation add(a: int, b: int): int { return a + b }
`;
    const out = compile(src, { fileName: "main.tgs" }).code;
    expect(out).toContain("class Point");
    expect(out).toContain("function add");
  });

  test("ES2023-2026 builtin names are accepted in type/member checking", () => {
    const src = `
const arr = [3,1,2]
const s = arr.toSorted()
const r = arr.toReversed()
const w = arr.with(0, 9)
const l = arr.findLast((x) => x > 1)
const i = arr.findLastIndex((x) => x > 1)
`;
    const out = compile(src, { fileName: "main.tgs" }).code;
    expect(out).toContain("toSorted");
    expect(out).toContain("findLast");
  });
});
