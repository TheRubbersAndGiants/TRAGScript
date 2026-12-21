import { describe, expect, test } from "bun:test";
import { CompileError } from "../src/diagnostics.ts";
import { tokenize } from "../src/lexer.ts";

function kinds(source: string): string[] {
  return tokenize(source).map((token) => token.kind);
}

function firstError(source: string): CompileError {
  try {
    tokenize(source, { file: "lex.trag" });
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("Expected lexing to fail");
}

describe("lexer", () => {
  test("tokenizes keywords, identifiers, numbers, and punctuators", () => {
    const tokens = tokenize("var count: int = 1 + 2;");
    expect(tokens.map((token) => token.kind)).toEqual([
      "var",
      "identifier",
      ":",
      "identifier",
      "=",
      "number",
      "+",
      "number",
      ";",
      "eof",
    ]);
    expect(tokens[1]!.lexeme).toBe("count");
    expect(tokens[2]!.lexeme).toBe(":");
  });

  test("tracks line and column locations", () => {
    const tokens = tokenize("const a = 1\n  puts(a)");
    const puts = tokens.find((token) => token.lexeme === "puts")!;
    expect(puts.span.start.line).toBe(2);
    expect(puts.span.start.column).toBe(3);
    expect(puts.leadingNewline).toBe(true);

    const constToken = tokens.find((token) => token.kind === "const")!;
    expect(constToken.span.start.line).toBe(1);
    expect(constToken.span.start.column).toBe(1);
  });

  test("tracks newlines through comments and CRLF line endings", () => {
    const source = "// comment\r\nvar a = 1 /* block\ncomment */ puts(a)";
    const tokens = tokenize(source);
    const firstVar = tokens.find((token) => token.kind === "var")!;
    expect(firstVar.span.start.line).toBe(2);
    expect(firstVar.leadingNewline).toBe(true);

    const puts = tokens.find((token) => token.lexeme === "puts")!;
    expect(puts.leadingNewline).toBe(true);
    expect(puts.span.start.line).toBe(3);
    expect(puts.span.start.column).toBe(12);
  });

  test("classifies numeric literals", () => {
    const tokens = tokenize("1 4.7 0xFF 1e3 .5 1.");
    const numbers = tokens.filter((token) => token.kind === "number");
    expect(numbers.map((token) => token.numeric?.isFloat)).toEqual([
      false,
      true,
      false,
      true,
      true,
      true,
    ]);
    expect(numbers.map((token) => token.numeric?.isHex)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(numbers.map((token) => token.lexeme)).toEqual(["1", "4.7", "0xFF", "1e3", ".5", "1."]);
  });

  test("decodes string escapes and supports both quote styles", () => {
    const double = tokenize(String.raw`"a\n\t\\\"\u0041\x42"`)[0]!;
    expect(double.kind).toBe("string");
    expect(double.string?.parts).toEqual([{ kind: "text", value: "a\n\t\\\"AB" }]);

    const single = tokenize("'it\\'s fine'")[0]!;
    expect(single.string?.parts).toEqual([{ kind: "text", value: "it's fine" }]);
  });

  test("splits interpolated strings into text and expression parts", () => {
    const source = String.raw`"Hi, #{name}! \#{literal}"`;
    const token = tokenize(source)[0]!;
    expect(token.string?.parts).toEqual([
      { kind: "text", value: "Hi, " },
      { kind: "expr", source: "name", start: { offset: 7, line: 1, column: 8 } },
      { kind: "text", value: "! #{literal}" },
    ]);
  });

  test("handles nested strings and interpolations inside interpolation holes", () => {
    const source = '"a #{ "b #{c}" } d"';
    const token = tokenize(source)[0]!;
    const parts = token.string?.parts ?? [];
    expect(parts).toHaveLength(3);
    expect(parts[0]).toEqual({ kind: "text", value: "a " });
    expect(parts[1]?.kind).toBe("expr");
    expect(parts[1]?.kind === "expr" ? parts[1].source : "").toBe(' "b #{c}" ');
    expect(parts[2]).toEqual({ kind: "text", value: " d" });
  });

  test("reports lexer errors with locations", () => {
    const unterminated = firstError('const s = "oops');
    expect(unterminated.diagnostics[0]!.phase).toBe("lex");
    expect(unterminated.diagnostics[0]!.message).toContain("Unterminated string literal");
    expect(unterminated.diagnostics[0]!.column).toBe(11);

    expect(firstError("var x = 0x;").message).toContain("Invalid hexadecimal literal");
    expect(firstError("var x = 1e;").message).toContain("Invalid");
    expect(firstError("/* never ends").message).toContain("Unterminated block comment");
    expect(firstError('"a #{foo"').message).toContain("Unterminated string");

    const unexpected = firstError("var x = 1 ` 2");
    expect(unexpected.message).toContain("Unexpected character");
    expect(unexpected.diagnostics[0]!.line).toBe(1);
  });

  test("optional semicolon newline info is recorded on tokens", () => {
    const tokens = tokenize("var a = 1\nvar b = 2;");
    const secondVar = tokens.filter((token) => token.kind === "var")[1]!;
    expect(secondVar.leadingNewline).toBe(true);
    expect(kinds("var a = 1\nvar b = 2")).not.toContain(";");
  });

  test("normalizes Ruby-style word operator aliases", () => {
    // v0.6.0: and/or/not are contextual identifiers at lex time (parser lowers them),
    // so they remain identifier tokens and can be used as property names after '.'/'?.'.
    const tokens = tokenize("a and b or not c");
    expect(tokens.map((token) => token.kind)).toEqual([
      "identifier",
      "identifier",
      "identifier",
      "identifier",
      "identifier",
      "identifier",
      "eof",
    ]);
    expect(tokens.map((token) => token.lexeme)).toEqual([
      "a",
      "and",
      "b",
      "or",
      "not",
      "c",
      "",
    ]);
    expect(kinds('"and or not"')).toEqual(["string", "eof"]);
  });

  test("recognizes unless and keeps ordinary identifiers intact", () => {
    const tokens = tokenize("unless ready constructor toString candy");
    expect(tokens.map((token) => token.kind)).toEqual([
      "unless",
      "identifier",
      "identifier",
      "identifier",
      "identifier",
      "eof",
    ]);
    expect(tokens[2]!.lexeme).toBe("constructor");
    expect(tokens[4]!.lexeme).toBe("candy");
  });

  test("keeps question marks as separate punctuators for parser normalization", () => {
    expect(kinds("s.empty?()")).toEqual([
      "identifier",
      ".",
      "identifier",
      "?",
      "(",
      ")",
      "eof",
    ]);
    expect(tokenize("declare var")[0]!.kind).toBe("identifier");
  });
});
