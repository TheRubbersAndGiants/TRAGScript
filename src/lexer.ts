import { CompileError } from "./diagnostics.ts";
import {
  KEYWORD_SET,
  type NumericLiteralInfo,
  type PunctuatorKind,
  type SourceLocation,
  type StringLiteralInfo,
  type StringPartToken,
  type Token,
  type TokenKind,
} from "./token.ts";

const PUNCTUATORS: PunctuatorKind[] = (
  [
    "(",
    ")",
    "{",
    "}",
    "[",
    "]",
    ";",
    ",",
    "...",
    "..",
    ".",
    ":",
    "?.",
    "??",
    "?",
    "@",
    "+",
    "-",
    "*",
    "/",
    "%",
    "=",
    "+=",
    "-=",
    "*=",
    "/=",
    "%=",
    "<<=",
    ">>=",
    "&=",
    "^=",
    "|=",
    "&&=",
    "||=",
    "==",
    "!=",
    "===",
    "!==",
    "<",
    "<=",
    ">",
    ">=",
    "&&",
    "||",
    "!",
    "&",
    "|",
    "^",
    "~",
    "<<",
    ">>",
    "++",
    "--",
    "=>",
  ] as PunctuatorKind[]
).sort((a, b) => b.length - a.length);

const HEX_DIGITS = /^[0-9a-fA-F]$/;

/** Ruby-style word aliases normalized to their operator token kinds. */
const WORD_OPERATOR_ALIASES: Readonly<Record<string, TokenKind>> = {
  and: "&&",
  or: "||",
  not: "!",
};

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\v" || ch === "\f" || ch === "\u00a0" || ch === "\ufeff";
}

function isLineTerminator(ch: string): boolean {
  return ch === "\n" || ch === "\r" || ch === "\u2028" || ch === "\u2029";
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isIdentifierStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$" || ch.charCodeAt(0) > 127;
}

function isIdentifierPart(ch: string): boolean {
  return isIdentifierStart(ch) || isDigit(ch);
}

export interface LexerOptions {
  /** File name used in diagnostics. */
  file?: string;
  /** Starting source location, used when lexing interpolation expressions. */
  start?: SourceLocation;
}

export function tokenize(source: string, options: LexerOptions = {}): Token[] {
  return new Lexer(source, options).tokenize();
}

export class Lexer {
  private readonly source: string;
  private readonly file: string;

  private index = 0;
  private offset: number;
  private line: number;
  private column: number;
  private lastWasCR = false;

  constructor(source: string, options: LexerOptions = {}) {
    this.source = source;
    this.file = options.file ?? "<input>";
    const start = options.start;
    this.offset = start?.offset ?? 0;
    this.line = start?.line ?? 1;
    this.column = start?.column ?? 1;
  }

  tokenize(): Token[] {
    const tokens: Token[] = [];

    while (true) {
      const sawNewline = this.skipTrivia();
      const start = this.location();

      if (this.atEnd()) {
        tokens.push({
          kind: "eof",
          lexeme: "",
          span: { start, end: this.location() },
          leadingNewline: sawNewline,
        });
        return tokens;
      }

      const ch = this.peek();
      let token: Token;

      if (isIdentifierStart(ch)) {
        token = this.scanIdentifier(start, sawNewline);
      } else if (isDigit(ch) || (ch === "." && isDigit(this.peek(1)))) {
        token = this.scanNumber(start, sawNewline);
      } else if (ch === '"' || ch === "'") {
        token = this.scanString(start, sawNewline);
      } else {
        const punctuator = this.matchPunctuator();
        if (!punctuator) {
          this.fail(start, `Unexpected character '${ch}'`);
        }
        for (let i = 0; i < punctuator.length; i++) {
          this.advance();
        }
        token = {
          kind: punctuator as PunctuatorKind,
          lexeme: punctuator,
          span: { start, end: this.location() },
          leadingNewline: sawNewline,
        };
      }

      tokens.push(token);
    }
  }

  private location(): SourceLocation {
    return { offset: this.offset, line: this.line, column: this.column };
  }

  private atEnd(): boolean {
    return this.index >= this.source.length;
  }

  private peek(ahead = 0): string {
    return this.source[this.index + ahead] ?? "";
  }

  private advance(): string {
    const ch = this.source[this.index] ?? "";
    if (ch === "") return "";
    this.index++;
    this.offset++;

    if (ch === "\r") {
      this.line++;
      this.column = 1;
      this.lastWasCR = true;
    } else if (ch === "\n") {
      if (!this.lastWasCR) this.line++;
      this.column = 1;
      this.lastWasCR = false;
    } else if (ch === "\u2028" || ch === "\u2029") {
      this.line++;
      this.column = 1;
      this.lastWasCR = false;
    } else {
      this.lastWasCR = false;
      this.column++;
    }

    return ch;
  }

  /** Skips whitespace and comments. Returns true if a line terminator was seen. */
  private skipTrivia(): boolean {
    let sawNewline = false;

    while (!this.atEnd()) {
      const ch = this.peek();

      if (isWhitespace(ch)) {
        this.advance();
        continue;
      }

      if (isLineTerminator(ch)) {
        this.advance();
        sawNewline = true;
        continue;
      }

      if (ch === "/" && this.peek(1) === "/") {
        this.advance();
        this.advance();
        while (!this.atEnd() && !isLineTerminator(this.peek())) {
          this.advance();
        }
        continue;
      }

      if (ch === "/" && this.peek(1) === "*") {
        const commentStart = this.location();
        this.advance();
        this.advance();
        let closed = false;
        while (!this.atEnd()) {
          if (this.peek() === "*" && this.peek(1) === "/") {
            this.advance();
            this.advance();
            closed = true;
            break;
          }
          const c = this.peek();
          this.advance();
          if (isLineTerminator(c)) sawNewline = true;
        }
        if (!closed) {
          this.fail(commentStart, "Unterminated block comment");
        }
        continue;
      }

      break;
    }

    return sawNewline;
  }

  private matchPunctuator(): string | null {
    for (const punct of PUNCTUATORS) {
      if (this.source.startsWith(punct, this.index)) return punct;
    }
    return null;
  }

  private scanIdentifier(start: SourceLocation, sawNewline: boolean): Token {
    const startIndex = this.index;
    this.advance();
    while (!this.atEnd() && isIdentifierPart(this.peek())) {
      this.advance();
    }
    const lexeme = this.source.slice(startIndex, this.index);
    if (lexeme === "jscode") {
      const jsToken = this.tryScanJsCodeBlock(start, sawNewline, startIndex);
      if (jsToken) return jsToken;
    }
    const alias = Object.hasOwn(WORD_OPERATOR_ALIASES, lexeme)
      ? WORD_OPERATOR_ALIASES[lexeme]
      : undefined;
    const kind: TokenKind = KEYWORD_SET.has(lexeme)
      ? (lexeme as TokenKind)
      : (alias ?? "identifier");
    return {
      kind,
      lexeme,
      span: { start, end: this.location() },
      leadingNewline: sawNewline,
    };
  }

  /**
   * When `jscode` is followed by `{`, consumes a raw JavaScript block using
   * brace-depth matching that ignores braces inside strings, template
   * literals, and comments. Returns null (restoring lexer state) when the
   * next non-trivia character is not `{`.
   */
  private tryScanJsCodeBlock(
    start: SourceLocation,
    sawNewline: boolean,
    startIndex: number,
  ): Token | null {
    const saved = {
      index: this.index,
      offset: this.offset,
      line: this.line,
      column: this.column,
      lastWasCR: this.lastWasCR,
    };
    this.skipTrivia();
    if (this.peek() !== "{") {
      this.index = saved.index;
      this.offset = saved.offset;
      this.line = saved.line;
      this.column = saved.column;
      this.lastWasCR = saved.lastWasCR;
      return null;
    }
    this.advance(); // opening {
    const bodyStartIndex = this.index;
    let depth = 1;
    while (!this.atEnd()) {
      const ch = this.peek();
      if (ch === '"' || ch === "'") {
        this.skipJsQuoted(ch, start);
        continue;
      }
      if (ch === "`") {
        this.skipJsQuoted("`", start);
        continue;
      }
      if (ch === "/" && this.peek(1) === "/") {
        this.advance();
        this.advance();
        while (!this.atEnd() && !isLineTerminator(this.peek())) this.advance();
        continue;
      }
      if (ch === "/" && this.peek(1) === "*") {
        const commentStart = this.location();
        this.advance();
        this.advance();
        let closed = false;
        while (!this.atEnd()) {
          if (this.peek() === "*" && this.peek(1) === "/") {
            this.advance();
            this.advance();
            closed = true;
            break;
          }
          this.advance();
        }
        if (!closed) this.fail(commentStart, "Unterminated block comment");
        continue;
      }
      if (ch === "{") {
        depth++;
        this.advance();
        continue;
      }
      if (ch === "}") {
        depth--;
        if (depth === 0) {
          const code = this.source.slice(bodyStartIndex, this.index);
          this.advance();
          return {
            kind: "jscode",
            lexeme: this.source.slice(startIndex, this.index),
            span: { start, end: this.location() },
            leadingNewline: sawNewline,
            jscode: code,
          };
        }
        this.advance();
        continue;
      }
      this.advance();
    }
    this.fail(start, "Unterminated jscode block");
  }

  /** Skips a quoted string/template inside a jscode block, honoring escapes. */
  private skipJsQuoted(quote: string, blockStart: SourceLocation): void {
    this.advance(); // opening quote
    while (!this.atEnd()) {
      const ch = this.peek();
      if (ch === "\\") {
        this.advance();
        if (!this.atEnd()) this.advance();
        continue;
      }
      if (ch === quote) {
        this.advance();
        return;
      }
      this.advance();
    }
    this.fail(blockStart, "Unterminated jscode block");
  }

  private scanNumber(start: SourceLocation, sawNewline: boolean): Token {
    const startIndex = this.index;
    let isFloat = false;
    let isHex = false;

    if (this.peek() === "0" && (this.peek(1) === "x" || this.peek(1) === "X")) {
      isHex = true;
      this.advance();
      this.advance();
      const hexStart = this.index;
      while (!this.atEnd() && HEX_DIGITS.test(this.peek())) {
        this.advance();
      }
      if (this.index === hexStart) {
        this.fail(start, "Invalid hexadecimal literal");
      }
    } else {
      if (this.peek() === ".") {
        isFloat = true;
        this.advance();
        while (isDigit(this.peek())) this.advance();
      } else {
        while (isDigit(this.peek())) this.advance();
        // A "." followed by another "." starts a range (`1..5`, `1...5`),
        // so it must not be consumed as a decimal point.
        if (this.peek() === "." && this.peek(1) !== ".") {
          isFloat = true;
          this.advance();
          while (isDigit(this.peek())) this.advance();
        }
      }

      if (this.peek() === "e" || this.peek() === "E") {
        isFloat = true;
        this.advance();
        if (this.peek() === "+" || this.peek() === "-") this.advance();
        if (!isDigit(this.peek())) {
          this.fail(start, "Invalid exponent in numeric literal");
        }
        while (isDigit(this.peek())) this.advance();
      }
    }

    if (isIdentifierStart(this.peek())) {
      this.fail(start, "Invalid numeric literal");
    }

    const raw = this.source.slice(startIndex, this.index);
    const numeric: NumericLiteralInfo = { isFloat, isHex };
    return {
      kind: "number",
      lexeme: raw,
      span: { start, end: this.location() },
      leadingNewline: sawNewline,
      numeric,
    };
  }

  private scanString(start: SourceLocation, sawNewline: boolean): Token {
    const quote = this.peek() as '"' | "'";
    const startIndex = this.index;
    this.advance(); // opening quote

    const parts: StringPartToken[] = [];
    let text = "";

    const flushText = () => {
      if (text.length > 0) {
        parts.push({ kind: "text", value: text });
        text = "";
      }
    };

    while (!this.atEnd()) {
      const ch = this.peek();

      if (ch === quote) {
        this.advance();
        flushText();
        const info: StringLiteralInfo = { quote, parts };
        return {
          kind: "string",
          lexeme: this.source.slice(startIndex, this.index),
          span: { start, end: this.location() },
          leadingNewline: sawNewline,
          string: info,
        };
      }

      if (isLineTerminator(ch)) {
        this.fail(start, "Unterminated string literal");
      }

      if (ch === "\\") {
        text += this.readEscape(start);
        continue;
      }

      if (ch === "#" && this.peek(1) === "{") {
        flushText();
        this.advance(); // #
        this.advance(); // {
        const exprStart = this.location();
        const exprStartIndex = this.index;
        this.scanInterpolationBody(start);
        // scanInterpolationBody consumed the closing '}'.
        const source = this.source.slice(exprStartIndex, this.index - 1);
        parts.push({ kind: "expr", source, start: exprStart });
        continue;
      }

      text += ch;
      this.advance();
    }

    this.fail(start, "Unterminated string literal");
  }

  /** Reads an escape sequence starting at '\' and returns the decoded text. */
  private readEscape(stringStart: SourceLocation): string {
    this.advance(); // backslash
    if (this.atEnd()) {
      this.fail(stringStart, "Unterminated string literal");
    }

    const ch = this.peek();
    this.advance();

    switch (ch) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "v":
        return "\v";
      case "0":
        return "\0";
      case "\\":
        return "\\";
      case "'":
        return "'";
      case '"':
        return '"';
      case "`":
        return "`";
      case "$":
        return "$";
      case "#":
        return "#";
      case "\r":
        // Escaped line continuation. Consume the LF of a CRLF pair as well.
        if (this.peek() === "\n") this.advance();
        return "";
      case "\n":
      case "\u2028":
      case "\u2029":
        return "";
      case "x": {
        const digits = this.readHexDigits(2);
        if (digits === null) {
          this.fail(stringStart, "Invalid hexadecimal escape sequence");
        }
        return String.fromCharCode(parseInt(digits, 16));
      }
      case "u": {
        if (this.peek() === "{") {
          this.advance();
          let digits = "";
          while (!this.atEnd() && this.peek() !== "}") {
            if (!HEX_DIGITS.test(this.peek())) {
              this.fail(stringStart, "Invalid Unicode escape sequence");
            }
            digits += this.advance();
          }
          if (this.atEnd() || digits.length === 0 || digits.length > 6) {
            this.fail(stringStart, "Invalid Unicode escape sequence");
          }
          this.advance(); // closing }
          const codePoint = parseInt(digits, 16);
          if (codePoint > 0x10ffff) {
            this.fail(stringStart, "Unicode escape sequence is out of range");
          }
          return String.fromCodePoint(codePoint);
        }
        const digits = this.readHexDigits(4);
        if (digits === null) {
          this.fail(stringStart, "Invalid Unicode escape sequence");
        }
        return String.fromCharCode(parseInt(digits, 16));
      }
      default:
        return ch;
    }
  }

  private readHexDigits(count: number): string | null {
    let digits = "";
    for (let i = 0; i < count; i++) {
      const ch = this.peek();
      if (!HEX_DIGITS.test(ch)) return null;
      digits += ch;
      this.advance();
    }
    return digits;
  }

  /**
   * Consumes an interpolation body up to and including its matching closing '}'.
   * The opening '#{' has already been consumed.
   */
  private scanInterpolationBody(outerStart: SourceLocation): void {
    let depth = 1;

    while (!this.atEnd()) {
      const ch = this.peek();

      if (ch === '"' || ch === "'") {
        this.skipNestedString(ch);
        continue;
      }

      if (ch === "/" && this.peek(1) === "/") {
        this.advance();
        this.advance();
        while (!this.atEnd() && !isLineTerminator(this.peek())) {
          this.advance();
        }
        continue;
      }

      if (ch === "/" && this.peek(1) === "*") {
        const commentStart = this.location();
        this.advance();
        this.advance();
        let closed = false;
        while (!this.atEnd()) {
          if (this.peek() === "*" && this.peek(1) === "/") {
            this.advance();
            this.advance();
            closed = true;
            break;
          }
          this.advance();
        }
        if (!closed) {
          this.fail(commentStart, "Unterminated block comment");
        }
        continue;
      }

      if (ch === "{") {
        depth++;
        this.advance();
        continue;
      }

      if (ch === "}") {
        depth--;
        this.advance();
        if (depth === 0) return;
        continue;
      }

      this.advance();
    }

    this.fail(outerStart, "Unterminated string interpolation");
  }

  /** Skips a string literal nested inside an interpolation expression. */
  private skipNestedString(quote: string): void {
    const start = this.location();
    this.advance(); // opening quote

    while (!this.atEnd()) {
      const ch = this.peek();
      if (ch === quote) {
        this.advance();
        return;
      }
      if (ch === "\\") {
        this.advance();
        if (!this.atEnd()) this.advance();
        continue;
      }
      if (ch === "#" && this.peek(1) === "{") {
        this.advance();
        this.advance();
        this.scanInterpolationBody(start);
        continue;
      }
      this.advance();
    }

    this.fail(start, "Unterminated string literal");
  }

  private fail(location: SourceLocation, message: string): never {
    throw new CompileError({
      file: this.file,
      line: location.line,
      column: location.column,
      message,
      phase: "lex",
    });
  }
}
