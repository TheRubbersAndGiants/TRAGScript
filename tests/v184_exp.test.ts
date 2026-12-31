import { describe, expect, test } from "bun:test";
import { compile } from "../src/compiler.ts";

function runCode(code: string): string[] {
  const lines: string[] = [];
  const orig = console.log;
  console.log = (...args: any[]) => lines.push(args.map(String).join(" "));
  try {
    // eslint-disable-next-line no-new-func
    new Function(code)();
  } finally {
    console.log = orig;
  }
  return lines;
}

describe("v1.8.4 exponentiation", () => {
  test("evaluates **, **=, and right-associativity", () => {
    const { code } = compile(`
      function main(): void {
        var a = 3 ** 6
        var x = 3
        x **= 6
        var r = 2 ** 3 ** 2
        puts(a)
        puts(x)
        puts(r)
      }
      main()
    `, { fileName: "main.trag", target: "es2022" });

    expect(runCode(code)).toEqual(["729", "729", "512"]);
  });

  test("lowers ** and **= to Math.pow for ActionScript targets", () => {
    const as2 = compile(`
      var a = 3 ** 6
      var x = 3
      x **= 6
    `, { fileName: "main.trag", target: "as2" }).code;

    expect(as2).toContain("Math.pow(3, 6)");
    expect(as2).toContain("x = Math.pow(x, 6);");
    expect(as2).not.toContain("**");

    const as3 = compile(`
      var b = 2 ** 3 ** 2
    `, { fileName: "main.trag", target: "as3" }).code;

    expect(as3).toContain("Math.pow(2, Math.pow(3, 2))");
    expect(as3).not.toContain("**");
  });
});
