export interface SourceLocation {
  /** Absolute character offset in the source file (0-based). */
  offset: number;
  /** 1-based line number. */
  line: number;
  /** 1-based column number. */
  column: number;
}

export interface SourceSpan {
  start: SourceLocation;
  end: SourceLocation;
}

export interface StringTextPartToken {
  kind: "text";
  value: string;
}

export interface StringExprPartToken {
  kind: "expr";
  /** Raw source text of the expression inside `#{ ... }`. */
  source: string;
  /** Location of the first character of the expression. */
  start: SourceLocation;
}

export type StringPartToken = StringTextPartToken | StringExprPartToken;

export const KEYWORDS = [
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "def",
  "default",
  "do",
  "else",
  "elsif",
  "extends",
  "false",
  "finally",
  "fn",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "internal",
  "is",
  "jscode",
  "let",
  "loop",
  "native",
  "new",
  "null",
  "of",
  "override",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "unless",
  "var",
  "void",
  "while",
] as const;

export type KeywordKind = (typeof KEYWORDS)[number];

export type PunctuatorKind =
  | "("
  | ")"
  | "{"
  | "}"
  | "["
  | "]"
  | ";"
  | ","
  | "."
  | ".."
  | "..<"
  | "..."
  | ":"
  | "?"
  | "?."
  | "??"
  | "??="
  | "@"
  | "+"
  | "-"
  | "**"
  | "*"
  | "/"
  | "%"
  | "="
  | "+="
  | "-="
  | "**="
  | "*="
  | "/="
  | "%="
  | "<<="
  | ">>="
  | "&="
  | "^="
  | "|="
  | "&&="
  | "||="
  | "=="
  | "!="
  | "==="
  | "!=="
  | "<"
  | "<="
  | ">"
  | ">="
  | "&&"
  | "||"
  | "!"
  | "&"
  | "|"
  | "|>"
  | "^"
  | "~"
  | "<<"
  | ">>"
  | ">>>"
  | "++"
  | "--"
  | "=>";

export type TokenKind =
  | "identifier"
  | "number"
  | "string"
  | "regex"
  | "eof"
  | KeywordKind
  | PunctuatorKind;

export interface NumericLiteralInfo {
  /** True if the literal contains a decimal point or an exponent. */
  isFloat: boolean;
  /** True for 0x / 0X literals. */
  isHex: boolean;
  /** Parsed numeric value (used for separators/duration/binary/octal normalization). */
  value?: number;
}

export interface StringLiteralInfo {
  quote: '"' | "'";
  parts: StringPartToken[];
  /** True for DOM selector shorthand strings like `$"#id"` / `$'.btn'`. */
  selector?: boolean;
}

export interface Token {
  kind: TokenKind;
  lexeme: string;
  span: SourceSpan;
  /** True if at least one line terminator appeared before this token. */
  leadingNewline: boolean;
  numeric?: NumericLiteralInfo;
  string?: StringLiteralInfo;
  /** Pattern and flags for a regex literal token. */
  regex?: { pattern: string; flags: string };
  /** Raw JavaScript body for a `jscode { ... }` token (contents inside the braces). */
  jscode?: string;
  /** Source language for a polyglot raw-code block. */
  polyglot?: string;
}

export const KEYWORD_SET: ReadonlySet<string> = new Set(KEYWORDS);

export function makeLocation(offset: number, line: number, column: number): SourceLocation {
  return { offset, line, column };
}

export function mergeSpans(a: SourceSpan, b: SourceSpan): SourceSpan {
  return { start: a.start, end: b.end };
}
