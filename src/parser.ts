import type {
  AmbientBinding,
  AccessorDeclaration,
  NullableTypeNode,
  MatchCase,
  MatchExpression,
  IfExpression,
  DeferStatement,
  GuardStatement,
  EnumDeclaration,
  EnumVariant,
  StructDeclaration,
  StructField,
  ImplDeclaration,
  InterfaceDeclaration,
  InterfaceMethodSignature,
  TypeAliasDeclaration,
  SpreadExpression,
  TryExpression,
  AmbientDeclaration,
  AmbientFunctionDeclaration,
  AmbientClassDeclaration,
  AmbientClassMember,
  AmbientMethodSignature,
  AmbientConstructorSignature,
  AmbientClassField,
  ArrayBindingPattern,
  ArrayTypeNode,
  AssignmentOperator,
  AssignmentStatement,
  AssignmentTarget,
  BindingPattern,
  BinaryOperator,
  BlockStatement,
  CallExpression,
  ClassDeclaration,
  ClassMember,
  ConditionalExpression,
  ConstructorDeclaration,
  DeclarationKind,
  Expression,
  ExpressionStatement,
  FieldDeclaration,
  FunctionDeclaration,
  FunctionExpression,
  FunctionTypeNode,
  Identifier,
  IfStatement,
  ImportBinding,
  ImportDeclaration,
  IndexExpression,
  InterpolatedString,
  JsCodeStatement,
  MemberExpression,
  MethodDeclaration,
  NameBindingPattern,
  NewExpression,
  NumberLiteral,
  ObjectBindingPattern,
  ObjectLiteral,
  ObjectLiteralProperty,
  ObjectTypeFieldNode,
  ObjectTypeNode,
  Parameter,
  Program,
  RangeExpression,
  RegexLiteral,
  AwaitExpression,
  RestBindingPattern,
  ReturnStatement,
  Statement,
  StringLiteral,
  TypeNode,
  UnaryExpression,
  UnaryOperator,
  VarBinding,
  VarDeclStatement,
  WhileStatement,
  ForInStatement,
  ForOfStatement,
  BreakStatement,
  ContinueStatement,
  TryStatement,
  ThrowStatement,
  CatchClause,
  TypeofExpression,
  InstanceofExpression,
  Visibility,
} from "./ast.ts";
import { CompileError } from "./diagnostics.ts";
import { tokenize } from "./lexer.ts";
import { KEYWORD_SET, type SourceLocation, type SourceSpan, type Token, type TokenKind } from "./token.ts";

type BinaryPrecedenceFunction = () => Expression;

const ASSIGNMENT_OPERATORS = new Set<TokenKind>([
  "=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**=",
  "<<=",
  ">>=",
  "&=",
  "^=",
  "|=",
  "??=",
  "||=",
  "&&=",
]);

const UNSUPPORTED_ASSIGNMENT_OPERATORS = new Set<TokenKind>([]);

const UNSUPPORTED_CONTROL_KEYWORDS = new Set<TokenKind>([
  "case",
  "default",
]);

const UNSUPPORTED_DECLARATION_KEYWORDS = new Set<TokenKind>([
  "interface",
  "implements",
  "package",
  "public",
  "private",
  "protected",
  "internal",
  "native",
  "override",
]);

function describeToken(token: Token): string {
  if (token.kind === "eof") return "end of file";
  if (token.kind === "identifier") return `identifier '${token.lexeme}'`;
  if (token.kind === "number" || token.kind === "string") return token.lexeme;
  return `'${token.lexeme}'`;
}

const ALIAS_IDENTIFIER_LEXEMES: ReadonlySet<string> = new Set([
  "variable",
  "constant",
  "procedure",
  "sub",
  "func",
  "method",
  "repeat",
  "whenever",
  "until",
  "otherwise",
  "elif",
  "elseif",
  "yields",
  "nothing",
  "nil",
  "None",
  "yes",
  "no",
  "True",
  "False",
  "self",
  "local",
  "val",
  "fun",
  "raise",
  "except",
  "when",
]);

export class Parser {
  private readonly tokens: Token[];
  private readonly file: string;
  private pos = 0;

  constructor(tokens: Token[], file = "<input>") {
    this.tokens = tokens;
    this.file = file;
  }

  parseProgram(): Program {
    const start = this.current().span.start;
    const body: Statement[] = [];

    while (!this.check("eof")) {
      if (this.match(";")) continue;
      if (this.isContextualExport()) {
        body.push(this.parseExportDeclaration());
        continue;
      }
      if (this.check("import")) {
        body.push(this.parseImportDeclaration());
        continue;
      }
      if ((((this.current() as any).kind === "from") || ((this.current() as any).lexeme === "from")) && (this.peek().kind === "string")) {
        body.push(this.parseFromImportDeclaration());
        continue;
      }
      if ((this.current() as any).lexeme === "in" && (this.peek() as any).lexeme === "a") {
        body.push(this.parseNaturalLoopStatement());
        continue;
      }
      body.push(this.parseStatement());
    }

    return {
      kind: "Program",
      body,
      span: { start, end: this.current().span.end },
    };
  }

  private isContextualWord(word: string): boolean {
    const token = this.current();
    return token.kind === "identifier" && token.lexeme === word;
  }

  private isFunctionKeyword(token: Token): boolean {
    return token.kind === "function" || token.kind === "fn" || token.kind === "def";
  }

  /** Tokens usable as property/member names (keywords allowed as member names). */
  private isNameToken(token: Token): boolean {
    if (token.kind === "identifier") return true;
    // Allow keywords as property/member names for JS interop (obj.catch, obj.of, etc.)
    // but keep punctuation/number/string/eof out.
    if (token.kind === "number" || token.kind === "string" || token.kind === "eof") return false;
    if (token.kind === "jscode") return true;
    // Any keyword token is acceptable as a name.
    return /^[A-Za-z_$]/.test(token.lexeme);
  }

  private isContextualExport(): boolean {
    if (!this.isContextualWord("export")) return false;
    const next = this.peek();
    return (
      next.kind === "var" ||
      next.kind === "let" ||
      next.kind === "const" ||
      this.isFunctionKeyword(next) ||
      (next.kind === "async" && this.isFunctionKeyword(this.peek(2))) ||
      next.kind === "class" ||
      next.kind === "interface" ||
      (next.kind === "identifier" && (next.lexeme === "enum" || next.lexeme === "struct" || next.lexeme === "type"))
    );
  }

  // -------------------------------------------------------------------------
  // Token helpers
  // -------------------------------------------------------------------------

  private current(): Token {
    return this.tokens[this.pos] ?? this.tokens[this.tokens.length - 1]!;
  }

  private peek(ahead = 1): Token {
    return this.tokens[Math.min(this.pos + ahead, this.tokens.length - 1)] ?? this.current();
  }

  private previous(): Token {
    return this.tokens[Math.max(0, this.pos - 1)] ?? this.tokens[0]!;
  }

  private check(kind: TokenKind): boolean {
    return this.current().kind === kind;
  }

  private match(kind: TokenKind): Token | null {
    if (this.check(kind)) {
      return this.advance();
    }
    return null;
  }

  private advance(): Token {
    const token = this.current();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return token;
  }

  private reservedKeywordHint(token: Token): string | undefined {
    if (
      token.kind === "identifier" ||
      token.kind === "eof" ||
      token.kind === "number" ||
      token.kind === "string"
    ) {
      return undefined;
    }
    if (KEYWORD_SET.has(token.lexeme)) {
      return `'${token.lexeme}' is a reserved keyword in TRAGScript and cannot be used as an identifier`;
    }
    return undefined;
  }

  private peekAhead(n: number): Token | undefined {
    return this.tokens[this.pos + n];
  }

  private matchLeftArrow(): boolean {
    const t = this.current();
    const n = this.peek();
    if (t.kind === "<" && n.kind === "-" && !n.leadingNewline && (n.span.start.offset === t.span.end.offset)) {
      this.advance();
      this.advance();
      return true;
    }
    return false;
  }

  private expect(kind: TokenKind, message?: string): Token {
    if (this.check(kind)) return this.advance();
    if (kind === "identifier") {
      const hint = this.reservedKeywordHint(this.current());
      if (hint) this.fail(this.current(), hint);
    }
    this.fail(
      this.current(),
      message ?? `Expected ${kind === "identifier" ? "an identifier" : `'${kind}'`}, but found ${describeToken(this.current())}`,
    );
  }

  private expectAliasableName(message: string): Token {
    const token = this.current();
    if (token.kind !== "identifier" && !ALIAS_IDENTIFIER_LEXEMES.has(token.lexeme)) {
      const hint = this.reservedKeywordHint(token);
      this.fail(token, hint ?? message);
    }
    return this.advance();
  }

  private expectWord(word: string, message?: string): Token {
    const token = this.current();
    if ((token.kind === "identifier" || /^[A-Za-z_$]/.test(token.lexeme)) && token.lexeme === word) return this.advance();
    this.fail(token, message ?? `Expected '${word}', but found ${describeToken(token)}`);
  }

  private fail(token: Token | SourceLocation, message: string): never {
    const loc = "span" in token ? token.span.start : token;
    throw new CompileError({
      file: this.file,
      line: loc.line,
      column: loc.column,
      message,
      phase: "parse",
    });
  }

  // -------------------------------------------------------------------------
  // Statements
  // -------------------------------------------------------------------------

  private parseStatement(): Statement {
    const token = this.current();

    if (
      ALIAS_IDENTIFIER_LEXEMES.has(token.lexeme) &&
      (this.peek().kind === "." ||
        this.peek().kind === "?." ||
        this.peek().kind === "(" ||
        this.peek().kind === "[" ||
        this.peek().kind === "=")
    ) {
      return this.parseExpressionOrAssignmentOrPostfix();
    }

    switch (token.kind) {
      case "var":
      case "let":
      case "const":
        return this.parseVarDecl();
      case "jscode":
        return this.parseJsCodeStatement();
      case "function":
      case "fn":
      case "def":
        return this.parseFunctionDeclaration();
      case "class":
        return this.parseClassDeclaration();
      case "interface":
        return this.parseInterfaceDeclaration();
      case "return":
        return this.parseReturnOrPostfix();
      case "break":
      case "continue":
        return this.parseBreakContinueOrPostfix();
      case "{":
        return this.parseBlockStatement();
      case "if":
        return this.parseIfStatement(false);
      case "unless":
        return this.parseIfStatement(true);
      case "while":
        return this.parseWhileStatement();
      case "loop":
        return this.parseLoopStatement();
      case "async":
        return this.parseAsyncStatement();
      case "for":
        return this.parseForStatement();
      case "try":
        return this.parseTryStatement();
      case "throw":
        return this.parseThrowStatement();
      case "do":
        if (this.peek().kind === "{") return this.parseDoWhileStatement();
        return this.parseDoEndBlock();
      case "switch":
        return this.parseExpressionOrAssignmentOrPostfix();
      default:
        break;
    }

    if (
      token.kind === "identifier" &&
      token.lexeme === "pass" &&
      (this.peek().kind === ";" ||
        this.peek().kind === "}" ||
        this.peek().kind === "eof" ||
        this.peek().kind === "else" ||
        this.peek().kind === "elsif" ||
        this.peek().kind === "catch" ||
        this.peek().kind === "finally" ||
        this.peek().lexeme === "end" ||
        this.peek().lexeme === "elsif" ||
        this.peek().lexeme === "catch" ||
        this.peek().lexeme === "finally" ||
        this.peek().leadingNewline)
    ) {
      const passToken = this.advance();
      this.consumeStatementTerminator();
      return {
        kind: "Block",
        statements: [],
        span: passToken.span,
      };
    }
    if (token.kind === "identifier" && token.lexeme === "type" && this.peek().kind === "identifier") {
      return this.parseTypeAliasDeclaration();
    }
    if (token.kind === "identifier" && token.lexeme === "enum") return this.parseEnumDeclaration();
    if (token.kind === "identifier" && token.lexeme === "struct") return this.parseStructDeclaration();
    if (token.kind === "identifier" && token.lexeme === "impl") return this.parseImplDeclaration();
    if (token.kind === "identifier" && token.lexeme === "guard") return this.parseGuardStatement();
    if (token.kind === "identifier" && token.lexeme === "defer") return this.parseDeferStatement();
    if (token.kind === "identifier" && token.lexeme === "schema" && this.peek().kind === "identifier") return this.parseSchemaDeclaration();
    if (token.kind === "identifier" && token.lexeme === "operation") return this.parseOperationDeclaration();
    if (token.kind === "identifier" && token.lexeme === "mut" && this.peek().kind === "identifier") return this.parseMutDeclaration();
    if (token.kind === "identifier" && token.lexeme === "assert") return this.parseAssertStatement();
    if (token.kind === "identifier" && token.lexeme === "DISPLAY") return this.parseDisplayStatement("DISPLAY");
    if (token.kind === "identifier" && token.lexeme === "PRINT") return this.parseDisplayStatement("PRINT");
    if (token.kind === "identifier" && token.lexeme === "STOP" && (this.peek().leadingNewline || this.peek().kind === "}" || this.peek().kind === "eof" || this.peek().kind === ";")) return this.parseStopStatement();
    if (token.kind === "identifier" && token.lexeme === "MOVE") return this.parseMoveStatement();
    if (token.kind === "identifier" && (token.lexeme === "ADD" || token.lexeme === "SUBTRACT") && this.looksLikeCobolMath()) return this.parseCobolMathStatement();
    if (this.looksLikeNaturalEnglishStatement()) return this.parseNaturalEnglishStatement();
    if (token.kind === "identifier" && token.lexeme === "declare") {
      const next = this.peek();
      if (next.kind === "var" || next.kind === "let" || next.kind === "const") {
        return this.parseAmbientDeclaration();
      }
      if (this.isFunctionKeyword(next)) {
        return this.parseAmbientFunctionDeclaration();
      }
      if (next.kind === "class") {
        return this.parseAmbientClassDeclaration();
      }
      if (next.kind === "interface") {
        return this.parseAmbientInterfaceDeclaration();
      }
    }

    // Natural English: in a loop ... end of loop
    if ((token as any).lexeme === "in" && (this.peek() as any).lexeme === "a") {
      return this.parseNaturalLoopStatement();
    }

    if (token.kind === "import") {
      this.fail(token, "Import declarations can only appear at the top level");
    }

    if (this.isContextualExport()) {
      this.fail(token, "Export declarations can only appear at the top level");
    }

    if (
      this.isContextualWord("export") && this.peek().lexeme === "default"
    ) {
      this.fail(
        this.peek(),
        "Expected a function, class, or variable declaration after 'export'",
      );
    }

    if (token.kind === "static") {
      this.fail(token, "'static' members are only supported inside a class");
    }

    if (UNSUPPORTED_CONTROL_KEYWORDS.has(token.kind)) {
      this.fail(token, `'${token.lexeme}' statements are not supported in Phase 2`);
    }

    if (UNSUPPORTED_DECLARATION_KEYWORDS.has(token.kind)) {
      this.fail(token, `'${token.lexeme}' declarations are not supported in Phase 2`);
    }

    return this.parseExpressionOrAssignmentOrPostfix();
  }

  private parseExportDeclaration(): Statement {
    const exportToken = this.advance();
    const exported = this.current();

    if (exported.kind === "var" || exported.kind === "let" || exported.kind === "const") {
      const declaration = this.parseVarDecl();
      declaration.exported = true;
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }

    if (this.isFunctionKeyword(exported)) {
      const declaration = this.parseFunctionDeclaration();
      declaration.exported = true;
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }

    if (exported.kind === "async" && this.isFunctionKeyword(this.peek())) {
      this.advance(); // consume async
      const declaration = this.parseFunctionDeclaration(true);
      declaration.exported = true;
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }

    if (exported.kind === "class") {
      const declaration = this.parseClassDeclaration();
      declaration.exported = true;
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }
    if (exported.kind === "interface") {
      const declaration = this.parseInterfaceDeclaration(true);
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }
    if (exported.kind === "identifier" && exported.lexeme === "enum") {
      const declaration = this.parseEnumDeclaration(true);
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }
    if (exported.kind === "identifier" && exported.lexeme === "struct") {
      const declaration = this.parseStructDeclaration(true);
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }
    if (exported.kind === "identifier" && exported.lexeme === "type") {
      const declaration = this.parseTypeAliasDeclaration(true);
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }

    this.fail(exported, "Expected a declaration after 'export'");
  }

  private parseImportDeclaration(): ImportDeclaration {
    const importToken = this.expect("import");
    const bindings: ImportBinding[] = [];

    const parseNamedBindings = (): void => {
      this.expect("{");
      if (this.check("}")) {
        this.fail(this.current(), "Expected at least one imported name");
      }
      while (true) {
        const importedInfo = this.parseNameWithQuestion();
        let local = importedInfo.name;
        let span = importedInfo.span;
        if (this.match("as")) {
          const localToken = this.expect("identifier", "Expected local name after 'as'");
          local = localToken.lexeme;
          span = { start: importedInfo.span.start, end: localToken.span.end };
        }
        bindings.push({
          kind: "named",
          imported: importedInfo.name,
          local,
          span,
        });
        if (!this.match(",")) break;
        if (this.check("}")) break;
      }
      this.expect("}", "Expected '}' after import list");
    };

    if (this.match("{")) {
      this.pos--;
      parseNamedBindings();
    } else if (this.match("*")) {
      if (!this.match("as")) {
        this.fail(this.current(), "Expected 'as' after '*' in namespace import");
      }
      const localToken = this.expect("identifier", "Expected namespace name after 'as'");
      bindings.push({
        kind: "namespace",
        local: localToken.lexeme,
        span: localToken.span,
      });
    } else if (this.isNameToken(this.current())) {
      // Default import: `import Two from "two.js"`.
      const localToken = this.advance();
      bindings.push({
        kind: "default",
        local: localToken.lexeme,
        span: localToken.span,
      });
      if (this.match(",")) {
        if (this.check("{")) {
          parseNamedBindings();
        } else if (this.match("*")) {
          if (!this.match("as")) {
            this.fail(this.current(), "Expected 'as' after '*' in namespace import");
          }
          const nsToken = this.expect("identifier", "Expected namespace name after 'as'");
          bindings.push({ kind: "namespace", local: nsToken.lexeme, span: nsToken.span });
        } else {
          this.fail(this.current(), "Expected '{ ... }' or '* as Name' after ',' in import");
        }
      }
    } else {
      this.fail(
        this.current(),
        "Expected '{ ... }', '* as Name', or a default import name after 'import'",
      );
    }

    if (!this.isContextualWord("from")) {
      this.fail(this.current(), "Expected 'from' after import bindings");
    }
    this.advance();

    const specifierToken = this.expect("string", "Expected a module path after 'from'");
    const specifier = this.parseModuleSpecifier(specifierToken);

    this.consumeStatementTerminator();
    return {
      kind: "ImportDeclaration",
      specifier,
      specifierSpan: specifierToken.span,
      bindings,
      span: { start: importToken.span.start, end: this.previous().span.end },
    };
  }

  private parseModuleSpecifier(token: Token): string {
    const parts = token.string?.parts ?? [];
    if (parts.some((part) => part.kind !== "text")) {
      this.fail(token, "Module paths cannot contain interpolation");
    }
    const value = parts
      .map((part) => (part.kind === "text" ? part.value : ""))
      .join("");

    const isRelative = value.startsWith("./") || value.startsWith("../");
    if (isRelative) {
      if (!value.endsWith(".tgs") && !value.endsWith(".trag") && !value.endsWith(".tragscript")) {
        this.fail(token, "Module paths must end with '.tgs', '.trag', or '.tragscript'");
      }
    } else if (value.length === 0) {
      this.fail(token, "Module path cannot be empty");
    }
    // External package / Node built-in specifiers (e.g. "three", "node:fs") are allowed.
    return value;
  }

  private parseBlockStatement(): BlockStatement {
    const open = this.expect("{");
    const statements: Statement[] = [];

    while (!this.check("}") && !this.check("eof")) {
      if (this.match(";")) continue;
      statements.push(this.parseStatement());
    }

    const close = this.expect("}", "Expected '}' to close block");
    return {
      kind: "Block",
      statements,
      span: { start: open.span.start, end: close.span.end },
    };
  }

  private isEndToken(token: Token = this.current()): boolean {
    return token.kind === "identifier" && token.lexeme === "end";
  }

  private parseDoEndBlock(): BlockStatement {
    const open = this.expect("do");
    const statements: Statement[] = [];
    while (!this.isEndToken() && !this.check("}") && !this.check("eof")) {
      if (this.match(";")) continue;
      statements.push(this.parseStatement());
    }
    if (!this.isEndToken()) {
      this.fail(this.current(), "Expected 'end' to close 'do' block");
    }
    const close = this.advance();
    return {
      kind: "Block",
      statements,
      span: { start: open.span.start, end: close.span.end },
    };
  }

  private parseDoClauseBody(terminators: readonly string[]): BlockStatement {
    const startToken = this.current();
    const statements: Statement[] = [];
    while (!this.check("eof")) {
      const token = this.current();
      if (
        terminators.includes(token.lexeme) ||
        terminators.includes(token.kind)
      ) {
        break;
      }
      if (this.isEndToken() || this.check("}")) break;
      if (this.match(";")) continue;
      statements.push(this.parseStatement());
    }
    const endLoc = this.previous().span.end;
    return {
      kind: "Block",
      statements,
      span: { start: startToken.span.start, end: endLoc },
    };
  }

  private parseBodyOpen(context: string): "}" | "end" {
    if (this.check("{")) {
      this.advance();
      return "}";
    }
    if (this.check("do")) {
      this.advance();
      return "end";
    }
    this.fail(this.current(), `Expected '{' or 'do' ${context}`);
  }

  private isBodyClose(close: "}" | "end"): boolean {
    return close === "}" ? this.check("}") : this.isEndToken();
  }

  private expectBodyClose(close: "}" | "end", context: string): Token {
    if (close === "}") return this.expect("}", `Expected '}' to close ${context}`);
    if (this.isEndToken()) return this.advance();
    this.fail(this.current(), `Expected 'end' to close ${context}`);
  }

  private syntheticBlock(statement: Statement): BlockStatement {
    return {
      kind: "Block",
      statements: [statement],
      span: statement.span,
    };
  }

  private parseStatementBody(): BlockStatement {
    if (this.check("{")) return this.parseBlockStatement();
    if (this.check("do")) return this.parseDoEndBlock();
    return this.syntheticBlock(this.parseStatement());
  }

  private parseDoWhileStatement(): Statement {
    const start = this.expect("do");
    const body = this.parseBlockStatement();
    this.expect("while", "Expected 'while' after 'do { ... }' block");
    let test: Expression;
    if (this.match("(")) {
      test = this.parseExpression();
      this.expect(")", "Expected ')' after do-while condition");
    } else {
      test = this.parseCondition();
    }
    this.consumeStatementTerminator();
    return {
      kind: "DoWhile",
      test,
      body,
      span: { start: start.span.start, end: test.span.end },
    };
  }

  private parseVarDecl(consumeTerminator = true): VarDeclStatement {
    const keyword = this.advance();
    const declarationKind: DeclarationKind = keyword.kind === "var" ? "var" : "const";
    const bindings: VarBinding[] = [];

    do {
      let name = "";
      let pattern: BindingPattern | undefined;
      let bindingStart: SourceLocation;
      if (this.check("[") || this.check("{")) {
        pattern = this.parseBindingPattern(false);
        name = this.firstPatternName(pattern) ?? "";
        bindingStart = pattern.span.start;
      } else {
        const nameToken = this.expectAliasableName("Expected variable name");
        name = nameToken.lexeme;
        bindingStart = nameToken.span.start;
      }
      let typeAnnotation: TypeNode | undefined;
      if (this.match(":")) {
        typeAnnotation = this.parseType();
      }

      let initializer: Expression | undefined;
      if (this.match("=") || this.matchLeftArrow()) {
        initializer = this.parseExpression();
      }

      const bindingEnd =
        initializer?.span ??
        typeAnnotation?.span ??
        (pattern ? pattern.span : this.previous().span);
      bindings.push({
        name,
        pattern,
        typeAnnotation,
        initializer,
        span: { start: bindingStart, end: bindingEnd.end },
      });
    } while (this.match(","));

    if (consumeTerminator) this.consumeStatementTerminator();

    return {
      kind: "VarDecl",
      declarationKind,
      bindings,
      span: { start: keyword.span.start, end: this.previous().span.end },
    };
  }

  private firstPatternName(pattern: BindingPattern): string | undefined {
    switch (pattern.kind) {
      case "NamePattern":
        return pattern.name;
      case "RestPattern":
        return this.firstPatternName(pattern.target);
      case "ArrayPattern":
        for (const element of pattern.elements) {
          if (!element) continue;
          const name = this.firstPatternName(element);
          if (name !== undefined) return name;
        }
        return undefined;
      case "ObjectPattern":
        for (const property of pattern.properties) {
          const name = this.firstPatternName(property.target);
          if (name !== undefined) return name;
        }
        return undefined;
    }
  }

  private parseBindingPattern(allowDefault = true): BindingPattern {
    if (this.check("[")) {
      const open = this.advance();
      const elements: Array<BindingPattern | null> = [];
      let restSeen = false;
      if (!this.check("]")) {
        while (true) {
          if (restSeen) {
            this.fail(this.current(), "Rest element must be the last element in an array pattern");
          }
          if (this.check(",")) {
            elements.push(null);
            this.advance();
            if (this.check("]")) break;
            continue;
          }
          if (this.check("...")) {
            const restToken = this.advance();
            const target = this.parseBindingPattern(false);
            const rest: RestBindingPattern = {
              kind: "RestPattern",
              target,
              span: { start: restToken.span.start, end: target.span.end },
            };
            elements.push(rest);
            restSeen = true;
          } else {
            elements.push(this.parseBindingPattern());
          }
          if (!this.match(",")) break;
          if (this.check("]")) break;
        }
      }
      const close = this.expect("]", "Expected ']' to close array pattern");
      const node: ArrayBindingPattern = {
        kind: "ArrayPattern",
        elements,
        span: { start: open.span.start, end: close.span.end },
      };
      if (allowDefault && this.match("=")) {
        node.defaultValue = this.parseExpression();
        node.span = { start: open.span.start, end: node.defaultValue.span.end };
      }
      return node;
    }

    if (this.check("{")) {
      const open = this.advance();
      const properties: ObjectBindingPattern["properties"] = [];
      if (!this.check("}")) {
        while (true) {
          if (this.check("...")) {
            const restToken = this.advance();
            const target = this.parseBindingPattern(false);
            const rest: RestBindingPattern = {
              kind: "RestPattern",
              target,
              span: { start: restToken.span.start, end: target.span.end },
            };
            properties.push({
              key: "...",
              target: rest,
              span: rest.span,
            });
            if (!this.match(",")) break;
            if (!this.check("}")) {
              this.fail(this.current(), "Rest element must be the last element in an object pattern");
            }
            break;
          }
          const keyToken = this.current();
          let key: string;
          if (this.isNameToken(keyToken)) {
            key = keyToken.lexeme;
            this.advance();
          } else if (keyToken.kind === "string") {
            key = this.plainStringValue(keyToken);
            this.advance();
          } else {
            this.fail(keyToken, "Expected a property name in object pattern");
          }
          let target: BindingPattern;
          if (this.match(":")) {
            target = this.parseBindingPattern();
          } else {
            if (!this.isNameToken(keyToken)) {
              this.fail(keyToken, "Expected ':' after a string property name in object pattern");
            }
            const namePattern: NameBindingPattern = {
              kind: "NamePattern",
              name: key,
              span: keyToken.span,
            };
            target = namePattern;
          }
          let end = target.span.end;
          if (this.match("=")) {
            const defaultValue = this.parseExpression();
            if (target.kind === "RestPattern") {
              this.fail(keyToken, "A rest pattern cannot have a default value");
            }
            target.defaultValue = defaultValue;
            end = defaultValue.span.end;
          }
          properties.push({ key, target, span: { start: keyToken.span.start, end } });
          if (!this.match(",")) break;
          if (this.check("}")) break;
        }
      }
      const close = this.expect("}", "Expected '}' to close object pattern");
      const node: ObjectBindingPattern = {
        kind: "ObjectPattern",
        properties,
        span: { start: open.span.start, end: close.span.end },
      };
      if (allowDefault && this.match("=")) {
        node.defaultValue = this.parseExpression();
        node.span = { start: open.span.start, end: node.defaultValue.span.end };
      }
      return node;
    }

    const nameInfo = this.parseNameWithQuestion();
    const node: NameBindingPattern = {
      kind: "NamePattern",
      name: nameInfo.name,
      span: nameInfo.span,
    };
    if (this.match("=")) {
      node.defaultValue = this.parseExpression();
      node.span = { start: nameInfo.span.start, end: node.defaultValue.span.end };
    }
    return node;
  }

  private parseJsCodeStatement(): JsCodeStatement {
    const token = this.expect("jscode");
    return {
      kind: "JsCode",
      code: token.jscode ?? "",
      language: token.polyglot ?? "js",
      span: token.span,
    };
  }

  private parseThrowStatement(): ThrowStatement {
    const start = this.expect("throw");
    if (this.check(";") || this.check("}") || this.check("eof") || this.current().leadingNewline) {
      this.fail(start, "Expected an expression after 'throw'");
    }
    const value = this.parseExpression();
    this.consumeStatementTerminator();
    return {
      kind: "Throw",
      value,
      span: { start: start.span.start, end: this.previous().span.end },
    };
  }

  private parseTryStatement(): TryStatement {
    const start = this.expect("try");
    let doStyle = false;
    let block: BlockStatement;
    let catchClause: CatchClause | undefined;
    let finallyBlock: BlockStatement | undefined;

    if (this.check("do")) {
      doStyle = true;
      this.advance();
      block = this.parseDoClauseBody(["catch", "finally"]);
      // Allow per-clause `end` style before catch/finally.
      if (
        this.isEndToken() &&
        (this.peek(1).kind === "catch" ||
          this.peek(1).kind === "finally" ||
          this.peek(1).lexeme === "catch" ||
          this.peek(1).lexeme === "finally")
      ) {
        this.advance();
      }
    } else {
      block = this.parseStatementBody();
    }

    if (this.check("catch")) {
      const catchToken = this.advance();
      let name: string | undefined;
      let nameSpan: SourceSpan | undefined;
      if (this.match("(")) {
        if (!this.check(")")) {
          const nameToken = this.expectAliasableName("Expected catch parameter name");
          name = nameToken.lexeme;
          nameSpan = nameToken.span;
          if (this.match(":")) {
            // Type annotation is accepted syntactically but catch binding is dynamic.
            this.parseType();
          }
        }
        this.expect(")", "Expected ')' after catch parameter");
      } else if (
        (this.current().kind === "identifier" || ALIAS_IDENTIFIER_LEXEMES.has(this.current().lexeme)) &&
        !(this.current().kind === "do") &&
        !this.check("{")
      ) {
        const nameToken = this.expectAliasableName("Expected catch parameter name");
        name = nameToken.lexeme;
        nameSpan = nameToken.span;
      }
      let catchBody: BlockStatement;
      if (doStyle) {
        if (this.check("do")) this.advance();
        catchBody = this.parseDoClauseBody(["finally"]);
        if (
          this.isEndToken() &&
          (this.peek(1).kind === "finally" || this.peek(1).lexeme === "finally")
        ) {
          this.advance();
        }
      } else {
        catchBody = this.parseStatementBody();
      }
      catchClause = {
        kind: "CatchClause",
        name,
        nameSpan,
        body: catchBody,
        span: { start: catchToken.span.start, end: catchBody.span.end },
      };
    }

    if (this.check("finally")) {
      this.advance();
      if (doStyle) {
        if (this.check("do")) this.advance();
        finallyBlock = this.parseDoClauseBody([]);
      } else {
        finallyBlock = this.parseStatementBody();
      }
    }

    if (!catchClause && !finallyBlock) {
      this.fail(start, "A 'try' statement requires a 'catch' or 'finally' clause");
    }

    let endLoc = (finallyBlock ?? catchClause!.body).span.end;
    if (doStyle) {
      if (!this.isEndToken()) {
        this.fail(this.current(), "Expected 'end' to close 'try' block");
      }
      endLoc = this.advance().span.end;
    }

    return {
      kind: "Try",
      block,
      catchClause,
      finallyBlock,
      span: { start: start.span.start, end: endLoc },
    };
  }

  private parseAmbientDeclaration(): AmbientDeclaration {
    const declareToken = this.expectWord("declare");
    const keyword = this.current();
    if (keyword.kind !== "var" && keyword.kind !== "let" && keyword.kind !== "const") {
      this.fail(keyword, "Expected 'var', 'let', 'const', 'function', 'class', or 'interface' after 'declare'");
    }
    this.advance();
    const declarationKind: DeclarationKind = keyword.kind === "var" ? "var" : "const";
    const bindings: AmbientBinding[] = [];

    do {
      const nameToken = this.expectAliasableName("Expected ambient variable name");
      let typeAnnotation: TypeNode | undefined;
      if (this.match(":")) {
        typeAnnotation = this.parseType();
      }
      if (this.check("=")) {
        this.fail(this.current(), "Ambient declarations cannot have an initializer");
      }
      bindings.push({
        name: nameToken.lexeme,
        typeAnnotation,
        span: {
          start: nameToken.span.start,
          end: typeAnnotation?.span.end ?? nameToken.span.end,
        },
      });
    } while (this.match(","));

    this.consumeStatementTerminator();
    return {
      kind: "AmbientDeclaration",
      declarationKind,
      bindings,
      span: { start: declareToken.span.start, end: this.previous().span.end },
    };
  }

  private parseAmbientFunctionDeclaration(): AmbientFunctionDeclaration {
    const declareToken = this.expectWord("declare");
    if (!this.isFunctionKeyword(this.current())) {
      this.fail(this.current(), "Expected 'function' after 'declare'");
    }
    this.advance();
    const nameInfo = this.parseNameWithQuestion();
    this.parseTypeParams();
    const params = this.parseParameterList(false);
    let returnType: TypeNode | undefined;
    if (this.match(":")) returnType = this.parseType();
    this.consumeStatementTerminator();
    return {
      kind: "AmbientFunctionDeclaration",
      name: nameInfo.name,
      params,
      returnType,
      span: { start: declareToken.span.start, end: this.previous().span.end },
    };
  }

  private parseAmbientClassDeclaration(): AmbientClassDeclaration {
    const declareToken = this.expectWord("declare");
    this.expect("class", "Expected 'class' after 'declare'");
    const nameToken = this.expect("identifier", "Expected ambient class name");
    const typeParams = this.parseTypeParams();
    let superClass: string | undefined;
    let superClassSpan: SourceSpan | undefined;
    if (this.match("extends")) {
      const superToken = this.expect("identifier", "Expected superclass name after 'extends'");
      superClass = superToken.lexeme;
      superClassSpan = superToken.span;
    }
    const closeKind = this.parseBodyOpen("after ambient class name");
    const members: AmbientClassMember[] = [];
    while (!this.isBodyClose(closeKind) && !this.check("eof")) {
      if (this.match(";")) continue;
      let isStatic = false;
      if (this.check("static")) { this.advance(); isStatic = true; }
      const token = this.current();
      if ((token.kind === "identifier" && token.lexeme === "constructor") || (this.isNameToken(token) && token.lexeme === nameToken.lexeme && this.peek().kind === "(")) {
        const startTok = this.advance();
        const params = this.parseParameterList(false);
        this.match(";");
        this.consumeStatementTerminator();
        members.push({ kind: "AmbientConstructorSignature", params, span: { start: startTok.span.start, end: this.previous().span.end } });
        continue;
      }
      if (this.isFunctionKeyword(token) || (this.isNameToken(token) && (this.peek().kind === "(" || this.peek().kind === "?" || this.peek().kind === "<"))) {
        if (this.isFunctionKeyword(token)) this.advance();
        const mName = this.parseNameWithQuestion().name;
        this.parseTypeParams();
        const params = this.parseParameterList(false);
        let returnType: TypeNode | undefined;
        if (this.match(":")) returnType = this.parseType();
        this.match(";");
        this.consumeStatementTerminator();
        members.push({ kind: "AmbientMethodSignature", name: mName, params, returnType, static: isStatic, span: { start: token.span.start, end: this.previous().span.end } });
        continue;
      }
      // field
      if (token.kind === "var" || token.kind === "let" || token.kind === "const" || this.isNameToken(token)) {
        let fieldStart = token;
        if (token.kind === "var" || token.kind === "let" || token.kind === "const") {
          fieldStart = this.advance();
        } else {
          fieldStart = this.advance();
        }
        // fieldStart is the name token if we advanced over keyword or name
        const nameTok = (token.kind === "var" || token.kind === "let" || token.kind === "const")
          ? this.expectAliasableName("Expected ambient field name")
          : fieldStart;
        let typeAnnotation: TypeNode | undefined;
        if (this.match(":")) typeAnnotation = this.parseType();
        this.match(";");
        this.consumeStatementTerminator();
        members.push({ kind: "AmbientClassField", name: nameTok.lexeme, typeAnnotation, static: isStatic, span: { start: token.span.start, end: this.previous().span.end } });
        continue;
      }
      this.fail(token, `Unexpected token in ambient class body: ${describeToken(token)}`);
    }
    const end = this.expectBodyClose(closeKind, "ambient class");
    return {
      kind: "AmbientClassDeclaration",
      name: nameToken.lexeme,
      superClass,
      superClassSpan,
      typeParams,
      members,
      span: { start: declareToken.span.start, end: end.span.end },
    };
  }

  private parseAmbientInterfaceDeclaration(): InterfaceDeclaration {
    const declareToken = this.expectWord("declare");
    const decl = this.parseInterfaceDeclaration(false);
    decl.span = { start: declareToken.span.start, end: decl.span.end };
    return decl;
  }

  // -------------------------------------------------------------------------
  // Types
  // -------------------------------------------------------------------------

  private parseType(): TypeNode {
    let prefixArrays = 0;
    while (this.check("[") && this.peek().kind === "]") {
      this.advance();
      this.advance();
      prefixArrays++;
    }

    let type = this.parseTypeBase();

    // Union-style nullable suffix: `String | null`.
    while (this.check("|") && this.peek().kind === "null") {
      this.advance();
      const nullToken = this.advance();
      type = {
        kind: "NullableType",
        innerType: type,
        span: { start: type.span.start, end: nullToken.span.end },
      } satisfies NullableTypeNode;
    }

    while (this.check("[") && this.peek().kind === "]") {
      const open = this.advance();
      const close = this.advance();
      type = {
        kind: "ArrayType",
        elementType: type,
        span: { start: type.span.start, end: close.span.end },
      } satisfies ArrayTypeNode;
      void open;
    }

    // Postfix nullable suffix: `String?`. Allow repetition like `String?[]`?
    // The `?` must be attached to the preceding type (not a separate token on
    // a new line) to avoid stealing a ternary question mark.
    while (this.check("?") && !this.current().leadingNewline) {
      const question = this.advance();
      type = {
        kind: "NullableType",
        innerType: type,
        span: { start: type.span.start, end: question.span.end },
      } satisfies NullableTypeNode;
      // Allow array suffix after a nullable element: `String?[]`.
      while (this.check("[") && this.peek().kind === "]") {
        this.advance();
        const close = this.advance();
        type = {
          kind: "ArrayType",
          elementType: type,
          span: { start: type.span.start, end: close.span.end },
        };
      }
    }

    for (let i = 0; i < prefixArrays; i++) {
      type = {
        kind: "ArrayType",
        elementType: type,
        span: type.span,
      };
    }

    return type;
  }

  private matchingParenIndex(startIndex: number): number | null {
    let depth = 0;
    for (let i = startIndex; i < this.tokens.length; i++) {
      const kind = this.tokens[i]!.kind;
      if (kind === "(") depth++;
      else if (kind === ")") {
        depth--;
        if (depth === 0) return i;
      } else if (kind === "eof") return null;
    }
    return null;
  }

  private parseTypeBase(): TypeNode {
    if (this.match("*")) {
      return { kind: "StarType", span: this.previous().span };
    }

    if (this.check("{")) {
      return this.parseObjectType();
    }

    if (this.check("(")) {
      const closeIndex = this.matchingParenIndex(this.pos);
      const after = closeIndex === null ? undefined : this.tokens[closeIndex + 1];
      if (after?.kind === "=>") {
        const open = this.advance();
        const params: TypeNode[] = [];
        if (!this.check(")")) {
          while (true) {
            params.push(this.parseType());
            if (!this.match(",")) break;
            if (this.check(")")) break;
          }
        }
        this.expect(")", "Expected ')' after function type parameters");
        this.expect("=>", "Expected '=>' in function type");
        const returnType = this.parseType();
        return {
          kind: "FunctionType",
          params,
          returnType,
          span: { start: open.span.start, end: returnType.span.end },
        } satisfies FunctionTypeNode;
      }

      this.advance();
      const inner = this.parseType();
      this.expect(")", "Expected ')' after type");
      return inner;
    }

    if (this.check("[")) {
      this.fail(this.current(), "Expected ']' in array type");
    }

    if (
      this.current().kind === "identifier" &&
      this.current().lexeme === "Array" &&
      (this.peek().kind === "<" ||
        (this.peek().kind === "." && this.peek(2).kind === "<"))
    ) {
      const arrayToken = this.advance();
      this.match(".");
      this.expect("<", "Expected '<' after 'Array'");
      const elementType = this.parseType();
      const close = this.consumeClosingAngle();
      return {
        kind: "ArrayType",
        elementType,
        span: { start: arrayToken.span.start, end: close.span.end },
      };
    }

    const token = this.check("void") ? this.advance() : this.expect("identifier", "Expected a type name");
    const rawName = token.lexeme;
    const TYPE_ALIASES: Record<string, string> = {
      integer: "int",
      Int: "int",
      i32: "int",
      UInt: "uint",
      u32: "uint",
      i64: "long",
      u64: "ulong",
      Float: "float",
      f32: "float",
      Double: "double",
      f64: "double",
      Boolean: "bool",
      boolean: "bool",
      str: "String",
      string: "String",
      Unit: "void",
      number: "double",
      any: "any",
    };
    const typeName = Object.hasOwn(TYPE_ALIASES, rawName)
      ? TYPE_ALIASES[rawName]!
      : rawName;
    // Generic type args: List<int>, Option<T>, Result<T,E>
    if (this.check("<")) {
      const lt = this.advance();
      const args: TypeNode[] = [];
      if (!this.check(">")) {
        while (true) {
          args.push(this.parseType());
          if (!this.match(",")) break;
        }
      }
      const close = this.consumeClosingAngle();
      if (typeName === "List") {
        const el = args[0] ?? { kind: "StarType", span: token.span } as TypeNode;
        return { kind: "ArrayType", elementType: el, span: { start: token.span.start, end: close.span.end } };
      }
      // Erase unknown generic args for now (Option/Result treated as named)
      return { kind: "NamedType", name: typeName, span: { start: token.span.start, end: close.span.end } };
    }
    if (typeName === "List") {
      return { kind: "ArrayType", elementType: { kind: "StarType", span: token.span }, span: token.span };
    }
    if (typeName === "any") {
      return { kind: "StarType", span: token.span };
    }
    return {
      kind: "NamedType",
      name: typeName,
      span: token.span,
    };
  }

  private consumeClosingAngle(): Token {
    if (this.check(">")) return this.advance();

    if (this.check(">>")) {
      const token = this.advance();
      const start = token.span.start;
      const secondStart: SourceLocation = {
        offset: start.offset + 1,
        line: start.line,
        column: start.column + 1,
      };
      const first: Token = {
        kind: ">",
        lexeme: ">",
        span: { start, end: secondStart },
        leadingNewline: token.leadingNewline,
      };
      const second: Token = {
        kind: ">",
        lexeme: ">",
        span: { start: secondStart, end: token.span.end },
        leadingNewline: false,
      };
      this.tokens.splice(this.pos, 0, first, second);
      this.advance();
      return first;
    }

    this.fail(this.current(), "Expected '>' to close type argument list");
  }

  private parseObjectType(): ObjectTypeNode {
    const open = this.expect("{");
    const fields: ObjectTypeFieldNode[] = [];

    if (!this.check("}")) {
      while (true) {
        const keyToken = this.current();
        let name: string;
        if (this.isNameToken(keyToken)) {
          name = keyToken.lexeme;
          this.advance();
        } else if (keyToken.kind === "string") {
          name = this.plainStringValue(keyToken);
          this.advance();
        } else {
          this.fail(keyToken, "Expected an object type property name");
        }

        this.expect(":", "Expected ':' after object type property name");
        const type = this.parseType();
        fields.push({
          name,
          type,
          span: { start: keyToken.span.start, end: type.span.end },
        });

        if (!this.match(",")) break;
        if (this.check("}")) break;
      }
    }

    const close = this.expect("}", "Expected '}' to close object type");
    return {
      kind: "ObjectType",
      fields,
      span: { start: open.span.start, end: close.span.end },
    };
  }

  private plainStringValue(token: Token): string {
    const parts = token.string?.parts ?? [];
    if (parts.some((part) => part.kind !== "text")) {
      this.fail(token, "Interpolated strings are not allowed as object property names");
    }
    return parts.map((part) => (part.kind === "text" ? part.value : "")).join("");
  }

  // -------------------------------------------------------------------------
  // Callable declarations and parameters
  // -------------------------------------------------------------------------

  private parseParameterList(allowProperties: boolean): Parameter[] {
    this.expect("(", "Expected '(' before parameter list");
    const params: Parameter[] = [];

    if (!this.check(")")) {
      while (true) {
        let propertyKind: DeclarationKind | undefined;
        let startToken = this.current();
        let rest = false;
        if (this.match("...")) {
          rest = true;
          startToken = this.previous();
        }
        if (allowProperties && (this.check("var") || this.check("let") || this.check("const"))) {
          startToken = this.advance();
          propertyKind = startToken.kind === "var" ? "var" : "const";
        }

        const paramName = this.expectAliasableName("Expected parameter name");
        let typeAnnotation: TypeNode | undefined;
        if (this.match(":")) {
          typeAnnotation = this.parseType();
        }

        let defaultValue: Expression | undefined;
        if (this.match("=")) {
          if (rest) {
            this.fail(this.previous(), "A rest parameter cannot have a default value");
          }
          defaultValue = this.parseExpression();
        }

        const paramEnd =
          defaultValue?.span ?? typeAnnotation?.span ?? paramName.span;
        params.push({
          name: paramName.lexeme,
          typeAnnotation,
          defaultValue,
          rest,
          propertyKind,
          span: { start: startToken.span.start, end: paramEnd.end },
        });

        if (!this.match(",")) break;
        if (this.check(")")) break; // allow trailing comma
        if (rest) {
          this.fail(this.current(), "A rest parameter must be the last parameter");
        }
      }
    }

    this.expect(")", "Expected ')' after parameters");
    return params;
  }

  private parseFunctionDeclaration(asyncFlag = false): FunctionDeclaration {
    if (!this.isFunctionKeyword(this.current())) {
      this.fail(this.current(), "Expected 'function', 'fn', or 'def'");
    }
    const start = this.advance();
    const nameInfo = this.parseNameWithQuestion();
    this.parseTypeParams();
    const params = this.parseParameterList(false);

    let returnType: TypeNode | undefined;
    if (this.match(":")) {
      returnType = this.parseType();
    }

    const body = this.parseStatementBody();

    return {
      kind: "FunctionDeclaration",
      name: nameInfo.name,
      params,
      returnType,
      body,
      ...(asyncFlag ? { async: true } : {}),
      span: { start: start.span.start, end: body.span.end },
    };
  }

  private parseAsyncStatement(): Statement {
    const start = this.expect("async");
    if (this.isFunctionKeyword(this.current())) {
      const declaration = this.parseFunctionDeclaration(true);
      declaration.span = { start: start.span.start, end: declaration.span.end };
      return declaration;
    }
    // Async arrow function expression.
    if (this.isArrowStartAfterAsync()) {
      const expr = this.parseArrowFunction(true);
      return {
        kind: "ExpressionStatement",
        expression: expr,
        span: { start: start.span.start, end: expr.span.end },
      };
    }
    this.fail(this.current(), "Expected 'function' or arrow parameters after 'async'");
  }

  private parseFunctionExpression(asyncFlag = false): FunctionExpression {
    if (!this.isFunctionKeyword(this.current())) {
      this.fail(this.current(), "Expected 'function', 'fn', or 'def'");
    }
    const start = this.advance();
    const params = this.parseParameterList(false);

    let returnType: TypeNode | undefined;
    if (this.match(":")) {
      returnType = this.parseType();
    }

    const body = this.parseStatementBody();

    return {
      kind: "FunctionExpression",
      params,
      returnType,
      body,
      ...(asyncFlag ? { async: true } : {}),
      span: { start: start.span.start, end: body.span.end },
    };
  }

  // -------------------------------------------------------------------------
  // Classes
  // -------------------------------------------------------------------------

  private parseNameWithQuestion(): { name: string; span: SourceSpan } {
    const token = this.isNameToken(this.current())
      ? this.advance()
      : this.expect("identifier", "Expected name");
    let name = token.lexeme;
    let end = token.span.end;
    const next = this.current();
    if (
      next.kind === "?" &&
      !next.leadingNewline &&
      next.span.start.offset === end.offset
    ) {
      const question = this.advance();
      name += "?";
      end = question.span.end;
    }
    return { name, span: { start: token.span.start, end } };
  }

  private parseClassDeclaration(): ClassDeclaration {
    const start = this.expect("class");
    const nameToken = this.expect("identifier", "Expected class name");
    const typeParams = this.parseTypeParams();

    let superClass: string | undefined;
    let superClassSpan: SourceSpan | undefined;
    if (this.match("extends")) {
      const superToken = this.expect("identifier", "Expected superclass name after 'extends'");
      superClass = superToken.lexeme;
      superClassSpan = superToken.span;
    }
    let implementsNames: string[] | undefined;
    if (this.match("implements")) {
      implementsNames = [];
      do {
        implementsNames.push(this.expect("identifier", "Expected interface name after 'implements'").lexeme);
      } while (this.match(","));
    }

    const closeKind = this.parseBodyOpen("after class name");
    const members: ClassMember[] = [];

    while (!this.isBodyClose(closeKind) && !this.check("eof")) {
      if (this.match(";")) continue;
      const currentToken = this.current();
      if (
        currentToken.kind === "identifier" &&
        currentToken.lexeme === "pass" &&
        (this.peek().kind === ";" ||
          this.peek().kind === "}" ||
          this.peek().kind === "eof" ||
          this.peek().lexeme === "end" ||
          this.peek().leadingNewline)
      ) {
        this.advance();
        this.consumeStatementTerminator();
        continue;
      }
      members.push(this.parseClassMember(nameToken.lexeme));
    }

    const close = this.expectBodyClose(closeKind, "class body");
    return {
      kind: "ClassDeclaration",
      name: nameToken.lexeme,
      superClass,
      superClassSpan,
      implementsNames,
      typeParams,
      members,
      span: { start: start.span.start, end: close.span.end },
    };
  }

  private isVisibilityKeyword(kind: TokenKind): kind is "public" | "private" | "protected" | "internal" {
    return kind === "public" || kind === "private" || kind === "protected" || kind === "internal";
  }

  private parseClassMember(className: string): ClassMember {
    let token = this.current();
    let visibility: Visibility | undefined;
    let visibilityToken: Token | undefined;
    let isStatic = false;
    let staticToken: Token | undefined;
    let isAsync = false;
    let asyncToken: Token | undefined;

    // Accept modifiers in any order (public static async / async static ...).
    for (let i = 0; i < 3; i++) {
      if (!visibility && this.isVisibilityKeyword(this.current().kind)) {
        visibilityToken = this.advance();
        visibility = visibilityToken.kind as Visibility;
        token = this.current();
        continue;
      }
      if (!isStatic && this.current().kind === "static") {
        staticToken = this.advance();
        isStatic = true;
        token = this.current();
        continue;
      }
      if (!isAsync && this.current().kind === "async") {
        asyncToken = this.advance();
        isAsync = true;
        token = this.current();
        continue;
      }
      break;
    }
    const startToken = visibilityToken ?? staticToken ?? asyncToken;

    if (token.kind === "var" || token.kind === "let" || token.kind === "const") {
      const field = this.parseFieldDeclaration();
      if (isStatic) field.static = true;
      if (visibility) field.visibility = visibility;
      if (startToken) field.span = { start: startToken.span.start, end: field.span.end };
      return field;
    }

    if (this.isFunctionKeyword(token)) {
      const next = this.peek();
      // Allow function-keyword aliases (sub/func/procedure/method/fn/def/function)
      // to be used as method names, e.g. `sub(x): T { ... }`.
      const keywordUsedAsName =
        next.kind === "(" ||
        next.kind === "<" ||
        (next.kind === "?" && this.peek(2).kind === "(");
      if (!keywordUsedAsName) {
        const start = this.advance();
        const nameInfo = this.parseNameWithQuestion();
        if (nameInfo.name === className) {
          if (isStatic) {
            this.fail(staticToken!, "A constructor cannot be 'static'");
          }
          const ctor = this.parseConstructorRest(start.span.start, start.span);
          if (visibility) ctor.visibility = visibility;
          if (startToken) ctor.span = { start: startToken.span.start, end: ctor.span.end };
          return ctor;
        }
        const params = this.parseParameterList(false);
        let returnType: TypeNode | undefined;
        if (this.match(":")) returnType = this.parseType();
        const body = this.parseStatementBody();
        const method: MethodDeclaration = {
          kind: "MethodDeclaration",
          name: nameInfo.name,
          params,
          returnType,
          body,
          span: {
            start: startToken?.span.start ?? start.span.start,
            end: body.span.end,
          },
        };
        if (isStatic) method.static = true;
        if (visibility) method.visibility = visibility;
        if (isAsync) method.async = true;
        return method;
      }
      // else fall through to shorthand method parsing below
    }

    if (token.kind === "identifier" && token.lexeme === "constructor") {
      if (isStatic) this.fail(staticToken!, "A constructor cannot be 'static'");
      const start = this.advance();
      const ctor = this.parseConstructorRest(start.span.start, start.span);
      if (visibility) ctor.visibility = visibility;
      if (startToken) ctor.span = { start: startToken.span.start, end: ctor.span.end };
      return ctor;
    }

    // get/set accessors
    if ((token.kind === "identifier" && (token.lexeme === "get" || token.lexeme === "set")) && (this.peek().kind === "identifier" || this.isNameToken(this.peek())) && this.peek().kind !== "(" ) {
      const accessorKind = this.advance().lexeme as "get" | "set";
      const nameInfo = this.parseNameWithQuestion();
      const params = this.parseParameterList(false);
      let returnType: TypeNode | undefined;
      if (this.match(":")) returnType = this.parseType();
      const body = this.parseStatementBody();
      return {
        kind: "AccessorDeclaration",
        accessor: accessorKind,
        name: nameInfo.name,
        params,
        returnType,
        body,
        static: isStatic,
        visibility,
        span: { start: (startToken ?? token).span.start, end: body.span.end },
      } as AccessorDeclaration;
    }

    // method shorthand: name(...) { ... }
    if (this.isNameToken(token) && (this.peek().kind === "(" || this.peek().kind === "?")) {
      const nameInfo = this.parseNameWithQuestion();
      const params = this.parseParameterList(false);
      let returnType: TypeNode | undefined;
      if (this.match(":")) returnType = this.parseType();
      const body = this.parseStatementBody();
      const method: MethodDeclaration = {
        kind: "MethodDeclaration",
        name: nameInfo.name,
        params,
        returnType,
        body,
        span: { start: (startToken ?? token).span.start, end: body.span.end },
      };
      if (isStatic) method.static = true;
      if (visibility) method.visibility = visibility;
      if (isAsync) method.async = true;
      return method;
    }

    if (isStatic) {
      this.fail(
        token,
        `Expected a field or method after 'static', but found ${describeToken(token)}`,
      );
    }
    if (visibility) {
      this.fail(
        token,
        `Expected a field, method, or constructor after '${visibility}', but found ${describeToken(token)}`,
      );
    }

    if (UNSUPPORTED_DECLARATION_KEYWORDS.has(token.kind)) {
      this.fail(token, `'${token.lexeme}' class members are not supported in Phase 2`);
    }

    this.fail(token, `Expected a field, method, or constructor, but found ${describeToken(token)}`);
  }

  private parseConstructorRest(start: SourceLocation, _startSpan: SourceSpan): ConstructorDeclaration {
    const params = this.parseParameterList(true);
    let returnType: TypeNode | undefined;
    if (this.match(":")) returnType = this.parseType();
    const body = this.parseStatementBody();
    return {
      kind: "ConstructorDeclaration",
      params,
      returnType,
      body,
      span: { start, end: body.span.end },
    };
  }

  private parseFieldDeclaration(): FieldDeclaration {
    const keyword = this.advance();
    const declarationKind: DeclarationKind = keyword.kind === "var" ? "var" : "const";
    const nameInfo = this.parseNameWithQuestion();

    let typeAnnotation: TypeNode | undefined;
    if (this.match(":")) typeAnnotation = this.parseType();

    let initializer: Expression | undefined;
    if (this.match("=") || this.matchLeftArrow()) initializer = this.parseExpression();

    this.consumeStatementTerminator();

    return {
      kind: "FieldDeclaration",
      name: nameInfo.name,
      declarationKind,
      typeAnnotation,
      initializer,
      span: { start: keyword.span.start, end: this.previous().span.end },
    };
  }

  // -------------------------------------------------------------------------
  // New declarations (enum/struct/impl/interface/type/guard/defer/match)
  // -------------------------------------------------------------------------

  private parseTypeParams(): string[] | undefined {
    if (!this.check("<")) return undefined;
    // disambiguate generic params vs comparison: <T, U> where T is identifier
    const save = this.pos;
    this.advance(); // <
    const names: string[] = [];
    let ok = true;
    if (!this.check("identifier")) ok = false;
    while (ok && !this.check(">")) {
      if (!this.check("identifier")) { ok = false; break; }
      names.push(this.advance().lexeme);
      if (this.match(",")) continue;
      if (this.check(">")) break;
      ok = false; break;
    }
    if (ok && this.check(">")) {
      this.advance();
      return names;
    }
    this.pos = save;
    return undefined;
  }

  private parseInterfaceDeclaration(exported = false): InterfaceDeclaration {
    const start = this.expect("interface");
    const name = this.expect("identifier", "Expected interface name").lexeme;
    const typeParams = this.parseTypeParams();
    const closeKind = this.parseBodyOpen("after interface name");
    const members: any[] = [];
    while (!this.isBodyClose(closeKind) && !this.check("eof")) {
      const mStart = this.current();
      // Method signature: optional 'function' keyword, name, '(', ... ')'
      const isFn = this.isFunctionKeyword(this.current());
      if (isFn) {
        this.advance();
        const mName = this.parseNameWithQuestion().name;
        const params = this.parseParameterList(false);
        let returnType: TypeNode | undefined;
        if (this.match(":")) returnType = this.parseType();
        this.match(";");
        this.match(",");
        members.push({ kind: "InterfaceMethodSignature", name: mName, params, returnType, span: { start: mStart.span.start, end: (returnType?.span.end ?? params.at(-1)?.span.end ?? mStart.span.end) } });
        continue;
      }
      // Could be a field `x: double` or a method `draw(): void`
      if (this.isNameToken(this.current())) {
        const mName = this.parseNameWithQuestion().name;
        if (this.check("(") ) {
          const params = this.parseParameterList(false);
          let returnType: TypeNode | undefined;
          if (this.match(":")) returnType = this.parseType();
          this.match(";");
          this.match(",");
          members.push({ kind: "InterfaceMethodSignature", name: mName, params, returnType, span: { start: mStart.span.start, end: (returnType?.span.end ?? params.at(-1)?.span.end ?? mStart.span.end) } });
        } else {
          // field
          let typeAnnotation: TypeNode | undefined;
          if (this.match(":")) typeAnnotation = this.parseType();
          this.match(";");
          this.match(",");
          members.push({ kind: "InterfaceField", name: mName, typeAnnotation, span: { start: mStart.span.start, end: (typeAnnotation?.span.end ?? mStart.span.end) } });
        }
        continue;
      }
      this.fail(this.current(), `Unexpected token in interface body: ${describeToken(this.current())}`);
    }
    const end = this.expectBodyClose(closeKind, "interface");
    const methods = members.filter((m:any)=>m.kind==="InterfaceMethodSignature");
    return { kind: "InterfaceDeclaration", name, typeParams, members, methods, exported, span: { start: start.span.start, end: end.span.end } } as any;
  }

  private parseTypeAliasDeclaration(exported = false): TypeAliasDeclaration {
    const start = this.expectWord("type");
    const name = this.expect("identifier", "Expected type alias name").lexeme;
    const typeParams = this.parseTypeParams();
    this.expect("=", "Expected '=' in type alias");
    const type = this.parseType();
    this.consumeStatementTerminator();
    return { kind: "TypeAliasDeclaration", name, typeParams, type, exported, span: { start: start.span.start, end: type.span.end } };
  }

  private parseEnumDeclaration(exported = false): EnumDeclaration {
    const start = this.expectWord("enum");
    const name = this.expect("identifier", "Expected enum name").lexeme;
    const closeKind = this.parseBodyOpen("after enum name");
    const variants: EnumVariant[] = [];
    while (!this.isBodyClose(closeKind) && !this.check("eof")) {
      const vStart = this.current();
      const vName = this.expect("identifier", "Expected enum variant name").lexeme;
      let fields: Parameter[] = [];
      if (this.check("(")) {
        fields = this.parseParameterList(false);
      }
      variants.push({ name: vName, fields, span: { start: vStart.span.start, end: (fields.at(-1)?.span.end ?? vStart.span.end) } });
      this.match(",");
    }
    const end = this.expectBodyClose(closeKind, "enum");
    return { kind: "EnumDeclaration", name, variants, exported, span: { start: start.span.start, end: end.span.end } };
  }

  private parseStructDeclaration(exported = false): StructDeclaration {
    const start = this.expectWord("struct");
    const name = this.expect("identifier", "Expected struct name").lexeme;
    const typeParams = this.parseTypeParams();
    const closeKind = this.parseBodyOpen("after struct name");
    const fields: StructField[] = [];
    while (!this.isBodyClose(closeKind) && !this.check("eof")) {
      const fStart = this.current();
      const fName = this.parseNameWithQuestion().name;
      let typeAnnotation: TypeNode | undefined;
      if (this.match(":")) typeAnnotation = this.parseType();
      if (!this.match(",") && !this.match(";")) this.consumeStatementTerminator();
      this.match(",");
      this.match(";");
      fields.push({ name: fName, typeAnnotation, span: { start: fStart.span.start, end: (typeAnnotation?.span.end ?? fStart.span.end) } });
    }
    const end = this.expectBodyClose(closeKind, "struct");
    return { kind: "StructDeclaration", name, typeParams, fields, exported, span: { start: start.span.start, end: end.span.end } };
  }

  private parseImplDeclaration(): ImplDeclaration {
    const start = this.expectWord("impl");
    const name = this.expect("identifier", "Expected struct name after 'impl'").lexeme;
    const closeKind = this.parseBodyOpen("after impl name");
    const methods: MethodDeclaration[] = [];
    while (!this.isBodyClose(closeKind) && !this.check("eof")) {
      let isAsync = false;
      if (this.check("async")) { this.advance(); isAsync = true; }
      if (this.isFunctionKeyword(this.current()) || (this.current().kind === "identifier" && this.peek().kind === "(") || (this.current().kind === "identifier" && this.peek().kind === "?")) {
        // allow `fn name(...)` or shorthand `name(...)`
        if (this.isFunctionKeyword(this.current())) this.advance();
        const mStart = this.current();
        const mNameInfo = this.parseNameWithQuestion();
        const params = this.parseParameterList(false);
        let returnType: TypeNode | undefined;
        if (this.match(":")) returnType = this.parseType();
        const body = this.parseStatementBody();
        methods.push({ kind: "MethodDeclaration", name: mNameInfo.name, params, returnType, body, async: isAsync, span: { start: mStart.span.start, end: body.span.end } });
      } else {
        this.fail(this.current(), "Expected method declaration in impl block");
      }
    }
    const end = this.expectBodyClose(closeKind, "impl");
    return { kind: "ImplDeclaration", name, methods, span: { start: start.span.start, end: end.span.end } };
  }

  private parseGuardStatement(): GuardStatement {
    const start = this.expectWord("guard");
    const test = this.parseCondition();
    this.expect("else", "Expected 'else' after guard condition");
    const elseBlock = this.parseStatementBody();
    // enforce early exit
    const last = elseBlock.statements[elseBlock.statements.length - 1];
    if (!last || !["Return", "Break", "Continue", "Throw"].includes(last.kind)) {
      this.fail(start, "guard else block must exit early (return/break/continue/throw)");
    }
    return { kind: "Guard", test, elseBlock, span: { start: start.span.start, end: elseBlock.span.end } };
  }



  private parseSchemaDeclaration(): Statement {
    // schema Name { ... }  => class Name { ... }
    this.advance(); // schema
    // build a synthetic "class" token flow by delegating: parse class body manually
    const nameToken = this.expect("identifier", "Expected schema name");
    let superClass: string | undefined;
    if (this.match("extends")) {
      const superToken = this.expect("identifier", "Expected superclass name after 'extends'");
      superClass = superToken.lexeme;
    }
    const closeKind = this.parseBodyOpen("after schema name");
    const members: any[] = [];
    while (!this.isBodyClose(closeKind) && !this.check("eof")) {
      if (this.match(";")) continue;
      const currentToken = this.current();
      if (currentToken.kind === "identifier" && currentToken.lexeme === "pass" && (this.peek().kind === ";" || this.peek().kind === "}" || this.peek().kind === "eof" || this.peek().leadingNewline)) {
        this.advance(); this.consumeStatementTerminator(); continue;
      }
      members.push(this.parseClassMember(nameToken.lexeme));
    }
    const close = this.expectBodyClose(closeKind, "schema body");
    return { kind: "ClassDeclaration", name: nameToken.lexeme, superClass, members, span: { start: nameToken.span.start, end: close.span.end } } as any;
  }

  private parseOperationDeclaration(): Statement {
    const start = this.advance(); // operation
    const nameInfo = this.parseNameWithQuestion();
    this.parseTypeParams();
    const params = this.parseParameterList(false);
    let returnType: any = undefined;
    if (this.match(":")) returnType = this.parseType();
    const body = this.parseStatementBody();
    return { kind: "FunctionDeclaration", name: nameInfo.name, params, returnType, body, span: { start: start.span.start, end: body.span.end } } as any;
  }

  private parseMutDeclaration(): Statement {
    const start = this.advance(); // mut
    const nameTok = this.expect("identifier", "Expected variable name after 'mut'");
    let typeAnnotation: any = undefined;
    if (this.match(":")) typeAnnotation = this.parseType();
    let initializer: any = undefined;
    if (this.match("=") || this.matchLeftArrow()) initializer = this.parseExpression();
    this.consumeStatementTerminator();
    return { kind: "VarDecl", declarationKind: "var", bindings: [{ name: nameTok.lexeme, typeAnnotation, initializer }], span: { start: start.span.start, end: (initializer?.span.end ?? nameTok.span.end) } } as any;
  }

  private parseAssertStatement(): Statement {
    const start = this.advance(); // assert
    const cond = this.parseExpression();
    let msg: any = undefined;
    if (this.match(",")) msg = this.parseExpression();
    this.consumeStatementTerminator();
    const args = msg ? [cond, msg] : [cond, { kind: "StringLiteral", value: "Assertion failed", span: cond.span } as any];
    const call: any = { kind: "CallExpression", callee: { kind: "Identifier", name: "require", span: start.span }, args, span: { start: start.span.start, end: (msg ?? cond).span.end } };
    return { kind: "ExpressionStatement", expression: call, span: call.span } as any;
  }

  private parseDisplayStatement(_keyword: string): Statement {
    const start = this.advance();
    const value = this.parseExpression();
    this.consumeStatementTerminator();
    const call: any = { kind: "CallExpression", callee: { kind: "Identifier", name: "puts", span: start.span }, args: [value], span: { start: start.span.start, end: value.span.end } };
    return { kind: "ExpressionStatement", expression: call, span: call.span } as any;
  }

  private parseStopStatement(): Statement {
    const start = this.advance();
    this.consumeStatementTerminator();
    return { kind: "Return", value: undefined, span: start.span } as any;
  }

  private parseMoveStatement(): Statement {
    const start = this.advance(); // MOVE
    const value = this.parseExpression();
    // expect TO
    const toTok = this.current();
    if (!(toTok.kind === "identifier" && (toTok as any).lexeme === "TO")) this.fail(toTok, "Expected 'TO' in MOVE statement");
    this.advance();
    const targetTok = this.expect("identifier", "Expected target after TO");
    this.consumeStatementTerminator();
    const target: any = { kind: "Identifier", name: targetTok.lexeme, span: targetTok.span };
    return { kind: "Assignment", operator: "=", target, value, span: { start: start.span.start, end: targetTok.span.end } } as any;
  }

  private looksLikeCobolMath(): boolean {
    let i = this.pos + 1;
    let depth = 0;
    while (i < this.tokens.length) {
      const t = this.tokens[i]!;
      if (t.kind === "eof") return false;
      if (t.kind === "(" || t.kind === "[" || t.kind === "{") depth++;
      if (t.kind === ")" || t.kind === "]" || t.kind === "}") { if (depth === 0) break; depth--; }
      if (depth === 0) {
        if (t.kind === "identifier" && ((t as any).lexeme === "TO" || (t as any).lexeme === "FROM")) return true;
        if (t.kind === ";" || t.leadingNewline) return false;
      }
      i++;
    }
    return false;
  }

  private parseCobolMathStatement(): Statement {
    const start = this.advance(); // ADD/SUBTRACT
    const opWord = (start as any).lexeme;
    const value = this.parseExpression();
    const kw = opWord === "ADD" ? "TO" : "FROM";
    const kwTok = this.current();
    if (!(kwTok.kind === "identifier" && (kwTok as any).lexeme === kw)) this.fail(kwTok, `Expected '${kw}'`);
    this.advance();
    const targetTok = this.expect("identifier", `Expected target after ${kw}`);
    this.consumeStatementTerminator();
    const target: any = { kind: "Identifier", name: targetTok.lexeme, span: targetTok.span };
    return { kind: "Assignment", operator: opWord === "ADD" ? "+=" : "-=", target, value, span: { start: start.span.start, end: targetTok.span.end } } as any;
  }

  private looksLikeNaturalEnglishStatement(): boolean {
    const t = this.current();
    if (t.kind !== "identifier") return false;
    const next = this.peek();
    if (next.kind === "identifier" && ((next as any).lexeme === "equals" || (next as any).lexeme === "gains" || (next as any).lexeme === "loses")) return true;
    return false;
  }

  private parseNaturalEnglishStatement(): Statement {
    const nameTok = this.advance();
    const verb = this.advance();
    const value = this.parseExpression();
    // In natural loops, clauses may be comma/and separated.
    if (!(this.check(",") || (this.current().kind === "identifier" && (this.current() as any).lexeme === "and") || this.isEndOfLoop())) {
      this.consumeStatementTerminator();
    }
    const target: any = { kind: "Identifier", name: (nameTok as any).lexeme, span: nameTok.span };
    if ((verb as any).lexeme === "equals") {
      return { kind: "VarDecl", declarationKind: "var", bindings: [{ name: (nameTok as any).lexeme, initializer: value }], span: { start: nameTok.span.start, end: value.span.end } } as any;
    }
    const op = (verb as any).lexeme === "gains" ? "+=" : "-=";
    return { kind: "Assignment", operator: op, target, value, span: { start: nameTok.span.start, end: value.span.end } } as any;
  }

  private parseNaturalLoopStatement(): Statement {
    const start = this.advance(); // in
    const aTok = this.current(); if (aTok.kind === "identifier" && (aTok as any).lexeme === "a") this.advance();
    const loopTok = this.current(); if (loopTok.kind === "identifier" && (loopTok as any).lexeme === "loop") this.advance();
    const statements: any[] = [];
    while (!this.isEndOfLoop()) {
      if (this.match(",")) continue;
      if (this.current().kind === "identifier" && (this.current() as any).lexeme === "and") { this.advance(); continue; }
      const t = this.current();
      if (t.kind === "identifier" && (t as any).lexeme === "puts") {
        this.advance();
        const expr = this.parseExpression();
        const call: any = { kind: "CallExpression", callee: { kind: "Identifier", name: "puts", span: t.span }, args: [expr], span: { start: t.span.start, end: expr.span.end } };
        statements.push({ kind: "ExpressionStatement", expression: call, span: call.span });
        continue;
      }
      if (t.kind === "identifier" && (t as any).lexeme === "breaks") {
        this.advance();
        const ifTok = this.current(); if (ifTok.kind === "identifier" && (ifTok as any).lexeme === "if") this.advance(); else this.fail(ifTok, "Expected 'if' after 'breaks'");
        const test = this.parseExpression();
        statements.push({ kind: "If", test, consequent: { kind: "Block", statements: [{ kind: "Break", span: t.span }], span: t.span }, alternate: undefined, span: { start: t.span.start, end: test.span.end } });
        continue;
      }
      if (t.kind === "identifier" && this.peek().kind === "identifier" && (((this.peek() as any).lexeme === "gains") || ((this.peek() as any).lexeme === "loses") || ((this.peek() as any).lexeme === "equals"))) {
        statements.push(this.parseNaturalEnglishStatement());
        continue;
      }
      statements.push(this.parseStatement());
    }
    // consume end of loop
    this.advance(); // end
    this.advance(); // of
    this.advance(); // loop
    this.consumeStatementTerminator();
    const body: any = { kind: "Block", statements, span: { start: start.span.start, end: this.previous().span.end } };
    const test: any = { kind: "BooleanLiteral", value: true, span: start.span };
    return { kind: "While", test, body, span: { start: start.span.start, end: body.span.end } } as any;
  }

  private isEndOfLoop(): boolean {
    const t = this.current();
    const n = this.peek();
    return (t as any).lexeme === "end" && ((n as any).lexeme === "of" || n.kind === "of");
  }

  private parseFromImportDeclaration(): ImportDeclaration {
    const start = this.advance(); // from
    const specTok = this.expect("string", "Expected module specifier after 'from'");
    const specifier = (specTok as any).string?.parts?.map((p:any)=>p.kind==="text"?p.value:"").join("") ?? (specTok as any).lexeme ?? "";
    const importTok = this.current();
    if (!(importTok.kind === "identifier" && (importTok as any).lexeme === "import") && importTok.kind !== "import") this.fail(importTok, "Expected 'import'");
    this.advance();
    const bindings: any[] = [];
    if (this.match("*")) {
      const asTok = this.current(); if (asTok.kind === "identifier" && (asTok as any).lexeme === "as") this.advance();
      const local = this.expect("identifier", "Expected local name");
      bindings.push({ kind: "namespace", local: (local as any).lexeme, span: local.span });
    } else {
      do {
        const imported = this.expect("identifier", "Expected imported name");
        let local = imported;
        if (this.current().kind === "identifier" && (this.current() as any).lexeme === "as") { this.advance(); local = this.expect("identifier", "Expected local name"); }
        bindings.push({ kind: "named", imported: (imported as any).lexeme, local: (local as any).lexeme, span: imported.span });
      } while (this.match(","));
    }
    this.consumeStatementTerminator();
    return { kind: "ImportDeclaration", specifier, specifierSpan: (specTok as any).span, bindings, span: { start: start.span.start, end: this.previous().span.end } } as any;
  }
  private parseDeferStatement(): DeferStatement {
    const start = this.expectWord("defer");
    const body = this.parseStatementBody();
    return { kind: "Defer", body, span: { start: start.span.start, end: body.span.end } };
  }

  private parseIfExprBranch(): Expression | BlockStatement {
    if (this.check("{")) {
      // If block contains a single expression statement, use it as expression; else block.
      const block = this.parseBlockStatement();
      if (block.statements.length === 1 && block.statements[0]!.kind === "ExpressionStatement") {
        return (block.statements[0] as ExpressionStatement).expression;
      }
      // Also support { return expr; } or last expr statement — but keep block as block; codegen will handle.
      return block;
    }
    return this.parseExpression();
  }

  private parseMatchExpression(): MatchExpression {
    const start = this.advance();
    const value = this.parseExpression();
    this.expect("{", "Expected '{' after match value");
    const cases: MatchCase[] = [];
    while (!this.check("}") && !this.check("eof")) {
      let isElse = false;
      let pStart = this.current();
      if (this.match("case")) {
        pStart = this.tokens[this.pos - 1]!;
      }
      let pattern: Expression;
      if (this.check("else") && this.peek().kind === "=>") {
        const t = this.advance();
        pattern = { kind: "Identifier", name: "_", span: t.span } as Identifier;
        isElse = true;
      } else if ((this.check("default") || (this.current().kind === "identifier" && this.current().lexeme === "default")) && (this.peek().kind === "=>" || this.peek().kind === "if")) {
        const t = this.advance();
        pattern = { kind: "Identifier", name: "_", span: t.span } as Identifier;
        isElse = true;
      } else if (this.current().kind === "identifier" && this.current().lexeme === "_" && (this.peek().kind === "=>" || this.peek().kind === "if")) {
        const t = this.advance();
        pattern = { kind: "Identifier", name: "_", span: t.span } as Identifier;
      } else {
        // Parse pattern: identifier, literal, or variant destructure Name(a,b)
        if (this.current().kind === "identifier" && this.peek().kind === "(") {
          const id = this.advance();
          const { args, close } = this.parseArgumentList();
          pattern = { kind: "CallExpression", callee: { kind: "Identifier", name: id.lexeme, span: id.span }, args, span: { start: id.span.start, end: close.span.end } } as any;
        } else if (this.current().kind === "identifier" && this.peek().kind === ".") {
          // State.Moving or State.Moving(...)
          pattern = this.parseExpression();
        } else if (this.current().kind === "identifier" && (this.peek().kind === "=>" || this.peek().kind === "if")) {
          const id = this.advance();
          pattern = { kind: "Identifier", name: id.lexeme, span: id.span } as Identifier;
        } else {
          pattern = this.parseExpression();
        }
      }
      let guard: Expression | undefined;
      if (this.check("if")) { this.advance(); guard = this.parseExpression(); }
      if (!this.check("=>")) {
        // fallback: maybe pattern parsed too little
        // try to continue parsing if current is '('
        if (this.check("(") && (pattern as any).kind === "Identifier") {
          const { args, close } = this.parseArgumentList();
          pattern = { kind: "CallExpression", callee: pattern, args, span: { start: (pattern as any).span.start, end: close.span.end } } as any;
        }
      }
      this.expect("=>", "Expected '=>' in match case");
      let body: Expression | BlockStatement | ReturnStatement;
      if (this.check("{")) body = this.parseBlockStatement();
      else if (this.check("return")) {
        const ret = this.parseReturnOrPostfix();
        if (ret.kind === "Return") {
          body = ret;
        } else {
          // Postfix-if on return (`return x if cond`) — wrap as a block.
          body = { kind: "Block", statements: [ret], span: ret.span } as BlockStatement;
        }
      } else body = this.parseExpression();
      cases.push({ pattern, guard, body, span: { start: pStart.span.start, end: (body as any).span.end } });
      this.match(",");
      this.match(";");
    }
    const end = this.expect("}", "Expected '}' to close match");
    if (start.lexeme === "switch" && cases.length === 0) {
      this.fail(start, "'switch' statements are not supported in Phase 2");
    }
    return { kind: "MatchExpression", value, cases, span: { start: start.span.start, end: end.span.end } };
  }

  // -------------------------------------------------------------------------
  // Control flow
  // -------------------------------------------------------------------------

  private parseIfStatement(unless: boolean): IfStatement {
    const startToken = unless ? this.expect("unless") : this.expect("if");
    return this.parseIfRest(startToken, unless);
  }

  private parseElsifStatement(): IfStatement {
    const startToken = this.expect("elsif");
    return this.parseIfRest(startToken, false);
  }

  private parseIfRest(startToken: Token, unless: boolean): IfStatement {
    let test = this.parseCondition();
    if (unless) test = this.negate(test);

    if (this.check("do")) {
      return this.parseDoIfChain(startToken, test, true);
    }

    const consequent = this.parseStatementBody();
    let alternate: BlockStatement | undefined;

    if (this.match("else")) {
      if (this.check("if") || this.check("unless")) {
        const nested = this.parseIfStatement(this.check("unless"));
        alternate = this.syntheticBlock(nested);
      } else if (this.check("elsif")) {
        const nested = this.parseElsifStatement();
        alternate = this.syntheticBlock(nested);
      } else {
        alternate = this.parseStatementBody();
      }
    } else if (this.check("elsif")) {
      const nested = this.parseElsifStatement();
      alternate = this.syntheticBlock(nested);
    }

    return {
      kind: "If",
      test,
      consequent,
      alternate,
      span: {
        start: startToken.span.start,
        end: (alternate ?? consequent).span.end,
      },
    };
  }

  private parseDoIfChain(startToken: Token, test: Expression, outer: boolean): IfStatement {
    this.match("do");
    const consequent = this.parseDoClauseBody(["elsif", "else"]);
    let alternate: BlockStatement | undefined;
    if (this.check("elsif")) {
      const elsifToken = this.advance();
      const elsifTest = this.parseCondition();
      const nested = this.parseDoIfChain(elsifToken, elsifTest, false);
      alternate = this.syntheticBlock(nested);
    } else if (this.check("else")) {
      this.advance();
      if (this.check("if") || this.check("unless")) {
        const nested = this.parseIfStatement(this.check("unless"));
        alternate = this.syntheticBlock(nested);
      } else if (this.check("elsif")) {
        const nested = this.parseElsifStatement();
        alternate = this.syntheticBlock(nested);
      } else {
        if (this.check("do")) this.advance();
        alternate = this.parseDoClauseBody([]);
      }
    }
    let endLoc = (alternate ?? consequent).span.end;
    if (outer) {
      if (!this.isEndToken()) {
        this.fail(this.current(), "Expected 'end' to close 'if' block");
      }
      endLoc = this.advance().span.end;
    }
    return {
      kind: "If",
      test,
      consequent,
      alternate,
      span: { start: startToken.span.start, end: endLoc },
    };
  }

  private negate(expression: Expression): UnaryExpression {
    return {
      kind: "UnaryExpression",
      operator: "!",
      operand: expression,
      span: expression.span,
    };
  }

  private parseCondition(): Expression {
    // Parse a full expression. This naturally supports parenthesized conditions
    // and also compound forms like `if (a) and (b) { ... }`.
    return this.parseExpression();
  }

  private parseWhileStatement(): WhileStatement {
    const start = this.expect("while");
    let test = this.parseCondition();
    if (start.lexeme === "until") {
      test = {
        kind: "UnaryExpression",
        operator: "!",
        operand: test,
        span: test.span,
      };
    }
    const body = this.parseStatementBody();
    return {
      kind: "While",
      test,
      body,
      span: { start: start.span.start, end: body.span.end },
    };
  }

  private parseLoopStatement(): WhileStatement {
    const start = this.expect("loop");
    const body = this.parseStatementBody();
    const test: Expression = {
      kind: "BooleanLiteral",
      value: true,
      span: start.span,
    };
    return {
      kind: "While",
      test,
      body,
      loop: true,
      span: { start: start.span.start, end: body.span.end },
    };
  }

  private parseForStatement(): ForInStatement | ForOfStatement {
    const start = this.expect("for");
    const hasParen = this.match("(");

    let declarationKind: DeclarationKind | undefined;
    if (this.check("const") || this.check("let") || this.check("var")) {
      const kw = this.advance();
      declarationKind = kw.kind === "var" ? "var" : "const";
    }

    const variableToken = this.expectAliasableName("Expected loop variable name");

    let variableTypeAnnotation: TypeNode | undefined;
    if (this.match(":")) variableTypeAnnotation = this.parseType();

    const isOf = this.check("of") || (this.current().kind === "identifier" && this.current().lexeme === "of");
    if (isOf) {
      this.advance();
      const iterable = this.parseExpression();
      if (hasParen) this.expect(")", "Expected ')' after for..of header");
      const body = this.parseStatementBody();
      return {
        kind: "ForOf",
        variable: variableToken.lexeme,
        declarationKind,
        variableTypeAnnotation,
        variableSpan: variableToken.span,
        iterable,
        body,
        span: { start: start.span.start, end: body.span.end },
      };
    }

    this.expectWord("in", "Expected 'in' in for..in loop");
    const iterable = this.parseExpression();
    if (hasParen) this.expect(")", "Expected ')' after for..in header");
    const body = this.parseStatementBody();
    return {
      kind: "ForIn",
      variable: variableToken.lexeme,
      variableTypeAnnotation,
      variableSpan: variableToken.span,
      iterable,
      body,
      span: { start: start.span.start, end: body.span.end },
    };
  }

  private parseBreakContinueOrPostfix(): BreakStatement | ContinueStatement | IfStatement {
    const token = this.advance();
    const statement: BreakStatement | ContinueStatement =
      token.kind === "break"
        ? { kind: "Break", span: token.span }
        : { kind: "Continue", span: token.span };
    return this.parsePostfixModifiers(statement);
  }

  private parseReturnOrPostfix(): ReturnStatement | IfStatement {
    const start = this.expect("return");
    let value: Expression | undefined;

    const terminator = this.current();
    if (
      !this.check(";") &&
      !this.check("}") &&
      !this.check("eof") &&
      !this.check("else") &&
      !this.check("elsif") &&
      !this.check("catch") &&
      !this.check("finally") &&
      !this.check("if") &&
      !this.check("unless") &&
      terminator.lexeme !== "end" &&
      terminator.lexeme !== "elsif" &&
      terminator.lexeme !== "catch" &&
      terminator.lexeme !== "finally" &&
      !terminator.leadingNewline
    ) {
      value = this.parseExpression();
    }

    const statement: ReturnStatement = {
      kind: "Return",
      value,
      span: { start: start.span.start, end: value?.span.end ?? start.span.end },
    };

    return this.parsePostfixModifiers(statement);
  }

  private parsePostfixModifiers<T extends Statement>(statement: T): T | IfStatement {
    let result: T | IfStatement = statement;

    while (
      !this.current().leadingNewline &&
      (this.check("if") || this.check("unless"))
    ) {
      const keyword = this.advance();
      let test = this.parseExpression();
      if (keyword.kind === "unless") test = this.negate(test);

      const consequent = this.syntheticBlock(result);
      result = {
        kind: "If",
        test,
        consequent,
        span: { start: result.span.start, end: test.span.end },
      };
    }

    this.consumeStatementTerminator();
    return result;
  }

  private parseExpressionOrAssignmentOrPostfix(): AssignmentStatement | ExpressionStatement | IfStatement {
    const statement = this.parseExpressionOrAssignmentCore();
    return this.parsePostfixModifiers(statement);
  }

  private parseExpressionOrAssignmentCore(): AssignmentStatement | ExpressionStatement {
    let expr = this.parseExpression();
    // trailing block for times/upto/downto: `5.times { ... }` / `1.upto(5) { (i) => ... }`
    if (this.check("{")) {
      const calleeNode: any = expr.kind === "CallExpression" ? (expr as any).callee : expr;
      const name = calleeNode?.kind === "MemberExpression" ? calleeNode.property : undefined;
      if (name === "times" || name === "upto" || name === "downto" || name === "each" || name === "map" || name === "filter" || name === "select") {
        const block = this.parseBlockStatement();
        const stmts = block.statements;
        let fnExpr: any;
        if (stmts.length === 1 && stmts[0]!.kind === "ExpressionStatement" && (stmts[0] as any).expression?.kind === "FunctionExpression") {
          fnExpr = (stmts[0] as any).expression;
        } else {
          fnExpr = { kind: "FunctionExpression", params: [], returnType: undefined, body: block, span: block.span };
        }
        if (expr.kind === "CallExpression") {
          (expr as any).args = [...(expr as any).args, fnExpr];
        } else {
          expr = { kind: "CallExpression", callee: expr, args: [fnExpr], span: { start: (expr as any).span.start, end: block.span.end } } as any;
        }
      }
    }
    const token = this.current();

    const isWordAssign =
      token.kind === "identifier" &&
      (token.lexeme === "gains" || token.lexeme === "loses" ||
       ((token.lexeme === "increases" || token.lexeme === "decreases") && this.peek().kind === "identifier" && this.peek().lexeme === "by"));

    const isLeftArrow = this.current().kind === "<" && this.peek().kind === "-" && !this.peek().leadingNewline && this.peek().span.start.offset === this.current().span.end.offset;
    if (ASSIGNMENT_OPERATORS.has(token.kind) || isWordAssign || isLeftArrow) {
      if (
        (expr.kind !== "Identifier" &&
          expr.kind !== "MemberExpression" &&
          expr.kind !== "IndexExpression") ||
        ((expr.kind === "MemberExpression" || expr.kind === "IndexExpression") &&
          expr.optional)
      ) {
        this.fail(token, "Invalid assignment target");
      }
      let operator: AssignmentOperator;
      if (isLeftArrow) {
        this.advance(); this.advance();
        operator = "=" as AssignmentOperator;
      } else if (isWordAssign) {
        const w = this.advance().lexeme;
        if (w === "increases" || w === "decreases") {
          this.advance(); // by
          operator = w === "increases" ? "+=" : "-=";
        } else {
          operator = w === "gains" ? "+=" : "-=";
        }
      } else {
        operator = this.advance().kind as AssignmentOperator;
      }
      const value = this.parseExpression();
      return {
        kind: "Assignment",
        target: expr as AssignmentTarget,
        operator,
        value,
        span: { start: expr.span.start, end: value.span.end },
      };
    }

    if (UNSUPPORTED_ASSIGNMENT_OPERATORS.has(token.kind)) {
      this.fail(token, `Assignment operator '${token.lexeme}' is not supported`);
    }

    return {
      kind: "ExpressionStatement",
      expression: expr,
      span: expr.span,
    };
  }

  private consumeStatementTerminator(): void {
    if (this.match(";")) return;

    const token = this.current();
    if (
      token.kind === "}" ||
      token.kind === "eof" ||
      token.kind === "else" ||
      token.kind === "elsif" ||
      token.kind === "catch" ||
      token.kind === "finally" ||
      token.lexeme === "end" ||
      token.lexeme === "elsif" ||
      token.lexeme === "catch" ||
      token.lexeme === "finally" ||
      token.leadingNewline
    ) {
      return;
    }

    this.fail(token, `Expected ';' or a line break after statement, but found ${describeToken(token)}`);
  }

  // -------------------------------------------------------------------------
  // Expressions
  // -------------------------------------------------------------------------

  parseExpression(): Expression {
    return this.parsePipe();
  }

  private parsePipe(): Expression {
    let left = this.parseConditional();
    while (this.check("|>")) {
      this.advance();
      const right = this.parseConditional();
      // expr |> fn(a,b) => fn(expr,a,b) ; expr |> fn => fn(expr)
      if (right.kind === "CallExpression") {
        left = { ...right, args: [left, ...right.args], span: { start: left.span.start, end: right.span.end } } as CallExpression;
      } else {
        left = { kind: "CallExpression", callee: right, args: [left], span: { start: left.span.start, end: right.span.end } } as CallExpression;
      }
    }
    return left;
  }

  private parseConditional(): Expression {
    const test = this.parseNullishCoalescing();
    if (!this.match("?")) return test;

    const consequent = this.parseExpression();
    this.expect(":", "Expected ':' in conditional expression");
    const alternate = this.parseExpression();

    return {
      kind: "ConditionalExpression",
      test,
      consequent,
      alternate,
      span: { start: test.span.start, end: alternate.span.end },
    };
  }

  private parseNullishCoalescing(): Expression {
    let left = this.parseRange();
    while (this.check("??")) {
      this.advance();
      const right = this.parseRange();
      left = {
        kind: "BinaryExpression",
        operator: "??",
        left,
        right,
        span: { start: left.span.start, end: right.span.end },
      };
    }
    return left;
  }

  private parseRange(): Expression {
    const start = this.parseLogicalOr();
    if (!this.check("..") && !this.check("...") && !this.check("..<")) return start;
    const operator = this.advance();
    const end = this.parseLogicalOr();
    let step: Expression | undefined;
    if (
      this.current().kind === "identifier" &&
      this.current().lexeme === "step" &&
      !this.current().leadingNewline
    ) {
      this.advance();
      step = this.parseLogicalOr();
    }
    const node: RangeExpression = {
      kind: "RangeExpression",
      start,
      end,
      inclusive: operator.kind === "..",
      ...(step ? { step } : {}),
      span: { start: start.span.start, end: (step ?? end).span.end },
    };
    return node;
  }

  private parseBinaryLevel(
    operators: ReadonlySet<TokenKind>,
    next: BinaryPrecedenceFunction,
  ): Expression {
    let left = next();

    while (operators.has(this.current().kind)) {
      const operator = this.advance();
      const right = next();
      left = {
        kind: "BinaryExpression",
        operator: operator.kind as BinaryOperator,
        left,
        right,
        span: { start: left.span.start, end: right.span.end },
      };
    }

    return left;
  }

  private parseLogicalOr(): Expression {
    let left = this.parseLogicalAnd();
    while (true) {
      if (this.check("||") || (this.current().kind === "identifier" && this.current().lexeme === "or")) {
        this.advance();
        const right = this.parseLogicalAnd();
        left = { kind: "BinaryExpression", operator: "||", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      if (this.current().kind === "identifier" && this.current().lexeme === "nor") {
        this.advance();
        const right = this.parseLogicalAnd();
        left = { kind: "BinaryExpression", operator: "nor", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      if (this.current().kind === "identifier" && this.current().lexeme === "xor") {
        this.advance();
        const right = this.parseLogicalAnd();
        left = { kind: "BinaryExpression", operator: "xor", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      if (this.current().kind === "identifier" && this.current().lexeme === "xnor") {
        this.advance();
        const right = this.parseLogicalAnd();
        left = { kind: "BinaryExpression", operator: "xnor", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      break;
    }
    return left;
  }

  private parseLogicalAnd(): Expression {
    let left = this.parseBitwiseOr();
    while (true) {
      if (this.check("&&") || (this.current().kind === "identifier" && this.current().lexeme === "and")) {
        this.advance();
        const right = this.parseBitwiseOr();
        left = { kind: "BinaryExpression", operator: "&&", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      if (this.current().kind === "identifier" && this.current().lexeme === "nand") {
        this.advance();
        const right = this.parseBitwiseOr();
        left = { kind: "BinaryExpression", operator: "nand", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      break;
    }
    return left;
  }

  private parseBitwiseOr(): Expression {
    let left = this.parseBitwiseXor();
    while (this.check("|") || (this.current().kind === "identifier" && this.current().lexeme === "bitor")) {
      this.advance();
      const right = this.parseBitwiseXor();
      left = { kind: "BinaryExpression", operator: "|", left, right, span: { start: left.span.start, end: right.span.end } };
    }
    return left;
  }

  private parseBitwiseXor(): Expression {
    let left = this.parseBitwiseAnd();
    while (this.check("^") || (this.current().kind === "identifier" && this.current().lexeme === "bitxor")) {
      this.advance();
      const right = this.parseBitwiseAnd();
      left = { kind: "BinaryExpression", operator: "^", left, right, span: { start: left.span.start, end: right.span.end } };
    }
    return left;
  }

  private parseBitwiseAnd(): Expression {
    let left = this.parseEquality();
    while (this.check("&") || (this.current().kind === "identifier" && this.current().lexeme === "bitand")) {
      this.advance();
      const right = this.parseEquality();
      left = { kind: "BinaryExpression", operator: "&", left, right, span: { start: left.span.start, end: right.span.end } };
    }
    return left;
  }

  private parseEquality(): Expression {
    let left = this.parseRelational();
    while (true) {
      if (this.check("==") || this.check("!=") || this.check("===") || this.check("!==")) {
        const op = this.advance();
        const right = this.parseRelational();
        left = { kind: "BinaryExpression", operator: op.kind as BinaryOperator, left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      // `is not` / `isnt` / `is`
      if (this.current().kind === "identifier" && this.current().lexeme === "isnt") {
        this.advance();
        const right = this.parseRelational();
        left = { kind: "BinaryExpression", operator: "!==", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      if (this.current().kind === "is" || (this.current().kind === "identifier" && this.current().lexeme === "is")) {
        // could be `is not` or `is`
        const isTok = this.advance();
        if (this.current().kind === "identifier" && this.current().lexeme === "not") {
          this.advance();
          const right = this.parseRelational();
          left = { kind: "BinaryExpression", operator: "!==", left, right, span: { start: left.span.start, end: right.span.end } };
          continue;
        }
        const right = this.parseRelational();
        left = { kind: "BinaryExpression", operator: "===", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      if (this.current().kind === "identifier" && (this.current() as any).lexeme === "equals") {
        this.advance();
        const right = this.parseRelational();
        left = { kind: "BinaryExpression", operator: "===", left, right, span: { start: left.span.start, end: right.span.end } };
        continue;
      }
      break;
    }
    return left;
  }

  private parseRelational(): Expression {
    let left = this.parseShift();
    while (
      (this.check("<") && !(this.peek().kind === "-" && !this.peek().leadingNewline && this.peek().span.start.offset === this.current().span.end.offset)) ||
      this.check("<=") ||
      this.check(">") ||
      this.check(">=") ||
      this.check("instanceof") ||
      this.check("in") ||
      (this.current().kind === "identifier" && (this.current() as any).lexeme === "not" && this.peek().kind === "in")
    ) {
      // membership: x in arr / x not in arr
      if (this.check("in") || (this.current().kind === "identifier" && (this.current() as any).lexeme === "not" && this.peek().kind === "in")) {
        let negated = false;
        if (this.current().kind === "identifier" && (this.current() as any).lexeme === "not") { this.advance(); negated = true; }
        this.advance(); // in
        const right = this.parseShift();
        const call: any = { kind: "CallExpression", callee: { kind: "Identifier", name: negated ? "__not_in" : "__in", span: right.span }, args: [left, right], span: { start: left.span.start, end: right.span.end } };
        left = call;
        continue;
      }
      const op = this.advance();
      if (op.kind === "instanceof") {
        const right = this.expect("identifier", "Expected class name after 'instanceof'");
        left = {
          kind: "InstanceofExpression",
          left,
          right: right.lexeme,
          rightSpan: right.span,
          span: { start: left.span.start, end: right.span.end },
        };
        continue;
      }
      const right = this.parseShift();
      left = {
        kind: "BinaryExpression",
        operator: op.kind as BinaryOperator,
        left,
        right,
        span: { start: left.span.start, end: right.span.end },
      };
    }
    return left;
  }

  private parseShift(): Expression {
    let left = this.parseAdditive();
    while (
      this.check("<<") || this.check(">>") || this.check(">>>") ||
      (this.current().kind === "identifier" && (this.current().lexeme === "shl" || this.current().lexeme === "shr" || this.current().lexeme === "ushr"))
    ) {
      const op = this.advance();
      const right = this.parseAdditive();
      const opKind = (op.kind === "identifier" ? ({ shl: "<<", shr: ">>", ushr: ">>>" } as const)[op.lexeme as "shl"|"shr"|"ushr"] : op.kind) as BinaryOperator;
      left = { kind: "BinaryExpression", operator: opKind, left, right, span: { start: left.span.start, end: right.span.end } };
    }
    return left;
  }

  private parseAdditive(): Expression {
    return this.parseBinaryLevel(new Set<TokenKind>(["+", "-"]), () => this.parseMultiplicative());
  }

  private parseMultiplicative(): Expression {
    return this.parseBinaryLevel(new Set<TokenKind>(["*", "/", "%"]), () => this.parseUnary());
  }

  private parseUnary(): Expression {
    const token = this.current();
    if (token.kind === "+" || token.kind === "-" || token.kind === "!" || token.kind === "~") {
      this.advance();
      const operand = this.parseUnary();
      const node: UnaryExpression = {
        kind: "UnaryExpression",
        operator: token.kind as UnaryOperator,
        operand,
        span: { start: token.span.start, end: operand.span.end },
      };
      return node;
    }
    // word-form unary operators: `not expr`, `bitnot expr`
    if (token.kind === "identifier" && (token.lexeme === "not" || token.lexeme === "bitnot")) {
      this.advance();
      const operand = this.parseUnary();
      const node: UnaryExpression = {
        kind: "UnaryExpression",
        operator: token.lexeme === "not" ? "!" : "~",
        operand,
        span: { start: token.span.start, end: operand.span.end },
      };
      return node;
    }
    if (token.kind === "typeof") {
      const start = this.advance();
      const argument = this.parseUnary();
      return {
        kind: "TypeofExpression",
        argument,
        span: { start: start.span.start, end: argument.span.end },
      };
    }
    if (token.kind === "await") {
      const start = this.advance();
      const argument = this.parseUnary();
      const node: AwaitExpression = {
        kind: "AwaitExpression",
        argument,
        span: { start: start.span.start, end: argument.span.end },
      };
      return node;
    }
    return this.parseExponentiation();
  }

  private parseExponentiation(): Expression {
    let left = this.parsePostfix();
    if (this.check("**")) {
      const op = this.advance();
      const right = this.parseUnary();
      left = {
        kind: "BinaryExpression",
        operator: "**",
        left,
        right,
        span: { start: left.span.start, end: right.span.end },
      };
    }
    return left;
  }

  private questionCallAhead(): boolean {
    // current is '?', next is '(' ; decide if this is name?() call rather than ternary
    let depth = 0;
    let i = this.pos;
    if (this.tokens[i]?.kind !== "?") return false;
    i++;
    if (this.tokens[i]?.kind !== "(") return false;
    for (; i < this.tokens.length; i++) {
      const k = this.tokens[i]!.kind;
      if (k === "(" || k === "[" || k === "{") depth++;
      else if (k === ")" || k === "]" || k === "}") {
        depth--;
        if (depth === 0) {
          const after = this.tokens[i + 1];
          return after?.kind !== ":";
        }
      } else if (k === "eof") return false;
    }
    return false;
  }

  private parsePostfix(): Expression {
    let expr = this.parsePrimary();

    while (true) {
      // Question-mark function name call sugar: blocked?(...)
      if (
        expr.kind === "Identifier" &&
        this.check("?") &&
        !this.current().leadingNewline &&
        this.current().span.start.offset === (expr.span.end.offset) &&
        this.peek().kind === "(" &&
        this.questionCallAhead()
      ) {
        const q = this.advance();
        expr = { ...expr, name: `${expr.name}?`, span: { start: expr.span.start, end: q.span.end } };
        continue;
      }
      // Postfix try operator: expr?
      if (
        this.check("?") &&
        !this.current().leadingNewline &&
        this.peek().kind !== "." &&
        this.peek().kind !== "("
      ) {
        const next = this.peek();
        const nextIsTerminator =
          next.kind === ";" || next.kind === ")" || next.kind === "]" || next.kind === "}" ||
          next.kind === "," || next.kind === "eof" || next.kind === "else" ||
          next.leadingNewline || next.kind === "=>" || next.kind === "|>";
        if (nextIsTerminator) {
          const q = this.advance();
          expr = { kind: "TryExpression", argument: expr, span: { start: expr.span.start, end: q.span.end } } as TryExpression;
          continue;
        }
      }
      if (this.check("(") && !this.current().leadingNewline) {
        const { args, close } = this.parseArgumentList();
        const call: CallExpression = {
          kind: "CallExpression",
          callee: expr,
          args,
          span: { start: expr.span.start, end: close.span.end },
        };
        expr = call;
        continue;
      }

      if (this.check("?.")) {
        this.advance();
        if (this.check("(")) {
          const { args, close } = this.parseArgumentList();
          const call: CallExpression = {
            kind: "CallExpression",
            callee: expr,
            args,
            optional: true,
            span: { start: expr.span.start, end: close.span.end },
          };
          expr = call;
          continue;
        }
        if (this.match("[")) {
          const index = this.parseExpression();
          const close = this.expect("]", "Expected ']' after index expression");
          const indexed: IndexExpression = {
            kind: "IndexExpression",
            object: expr,
            index,
            optional: true,
            span: { start: expr.span.start, end: close.span.end },
          };
          expr = indexed;
          continue;
        }
        const propertyInfo = this.parseNameWithQuestion();
        const member: MemberExpression = {
          kind: "MemberExpression",
          object: expr,
          property: propertyInfo.name,
          propertySpan: propertyInfo.span,
          optional: true,
          span: { start: expr.span.start, end: propertyInfo.span.end },
        };
        expr = member;
        continue;
      }

      if (this.match(".")) {
        const propertyInfo = this.parseNameWithQuestion();
        const member: MemberExpression = {
          kind: "MemberExpression",
          object: expr,
          property: propertyInfo.name,
          propertySpan: propertyInfo.span,
          span: { start: expr.span.start, end: propertyInfo.span.end },
        };
        expr = member;
        continue;
      }

      if (this.check("[") && !this.current().leadingNewline) {
        this.advance();
        const index = this.parseExpression();
        const close = this.expect("]", "Expected ']' after index expression");
        const indexed: IndexExpression = {
          kind: "IndexExpression",
          object: expr,
          index,
          span: { start: expr.span.start, end: close.span.end },
        };
        expr = indexed;
        continue;
      }

      break;
    }

    if (this.check("do")) {
      const calleeNode: any = expr.kind === "CallExpression" ? (expr as any).callee : expr;
      const blockName = calleeNode?.kind === "MemberExpression" ? calleeNode.property : undefined;
      if (
        blockName === "times" ||
        blockName === "upto" ||
        blockName === "downto" ||
        blockName === "each" ||
        blockName === "forEach" ||
        blockName === "map" ||
        blockName === "collect" ||
        blockName === "filter" ||
        blockName === "select"
      ) {
        expr = this.parseRubyCallBlock(expr, blockName);
      }
    }

    return expr;
  }

  private parseRubyCallBlock(expr: Expression, blockName: string): Expression {
    const start = this.expect("do");
    let params: Parameter[] = [];
    if (this.match("|")) {
      if (!this.check("|")) {
        while (true) {
          const nameToken = this.expectAliasableName("Expected block parameter name");
          let typeAnnotation: TypeNode | undefined;
          if (this.match(":")) typeAnnotation = this.parseType();
          params.push({
            name: nameToken.lexeme,
            typeAnnotation,
            span: { start: nameToken.span.start, end: typeAnnotation?.span.end ?? nameToken.span.end },
          });
          if (!this.match(",")) break;
        }
      }
      this.expect("|", "Expected '|' after block parameters");
    } else if (this.check("(")) {
      params = this.parseParameterList(false);
    }
    const statements: Statement[] = [];
    while (!this.isEndToken() && !this.check("}") && !this.check("eof")) {
      if (this.match(";")) continue;
      statements.push(this.parseStatement());
    }
    if (!this.isEndToken()) {
      this.fail(this.current(), "Expected 'end' to close block");
    }
    const close = this.advance();
    if (
      (blockName === "map" ||
        blockName === "collect" ||
        blockName === "filter" ||
        blockName === "select") &&
      statements.length > 0
    ) {
      const last = statements[statements.length - 1]!;
      if (last.kind === "ExpressionStatement") {
        statements[statements.length - 1] = {
          kind: "Return",
          value: last.expression,
          span: last.span,
        };
      }
    }
    const body: BlockStatement = {
      kind: "Block",
      statements,
      span: { start: start.span.start, end: close.span.end },
    };
    const fnExpr: FunctionExpression = {
      kind: "FunctionExpression",
      params,
      body,
      span: { start: start.span.start, end: close.span.end },
    };
    if (expr.kind === "CallExpression") {
      return {
        ...expr,
        args: [...expr.args, fnExpr],
        span: { start: expr.span.start, end: close.span.end },
      };
    }
    return {
      kind: "CallExpression",
      callee: expr,
      args: [fnExpr],
      span: { start: expr.span.start, end: close.span.end },
    };
  }

  private parseArgumentList(): { args: Expression[]; close: Token } {
    this.expect("(");
    const args: Expression[] = [];

    if (!this.check(")")) {
      while (true) {
        args.push(this.parseExpression());
        if (!this.match(",")) break;
        if (this.check(")")) break;
      }
    }

    const close = this.expect(")", "Expected ')' after arguments");
    return { args, close };
  }

  private isArrowStart(): boolean {
    if (this.current().kind === "async") {
      return this.isArrowStartAfterAsync();
    }
    if (this.current().kind === "identifier" && this.peek().kind === "=>") {
      return true;
    }
    if (!this.check("(")) return false;
    const closeIndex = this.matchingParenIndex(this.pos);
    if (closeIndex === null) return false;
    const after = this.tokens[closeIndex + 1];
    return after?.kind === "=>" || after?.kind === ":";
  }

  private isArrowStartAfterAsync(): boolean {
    const next = this.peek();
    if (next.kind === "identifier" && this.peek(2).kind === "=>") return true;
    if (next.kind !== "(") return false;
    const closeIndex = this.matchingParenIndex(this.pos + 1);
    if (closeIndex === null) return false;
    const after = this.tokens[closeIndex + 1];
    return after?.kind === "=>" || after?.kind === ":";
  }

  private parseArrowFunction(asyncFlag = false): FunctionExpression {
    let start = this.current().span.start;
    if (this.check("async")) {
      start = this.advance().span.start;
      asyncFlag = true;
    }
    let params: Parameter[];

    if (this.current().kind === "identifier") {
      const nameToken = this.advance();
      params = [
        {
          name: nameToken.lexeme,
          span: nameToken.span,
        },
      ];
    } else {
      params = this.parseParameterList(false);
    }

    let returnType: TypeNode | undefined;
    if (this.match(":")) {
      returnType = this.parseType();
    }

    this.expect("=>", "Expected '=>' in arrow function");

    if (this.check("{")) {
      const body = this.parseBlockStatement();
      return {
        kind: "FunctionExpression",
        params,
        returnType,
        body,
        ...(asyncFlag ? { async: true } : {}),
        span: { start, end: body.span.end },
      };
    }

    const expressionBody = this.parseExpression();
    return {
      kind: "FunctionExpression",
      params,
      returnType,
      body: {
        kind: "Block",
        statements: [],
        span: expressionBody.span,
      },
      expressionBody,
      ...(asyncFlag ? { async: true } : {}),
      span: { start, end: expressionBody.span.end },
    };
  }

  private parsePrimary(): Expression {
    const token = this.current();

    if (this.isArrowStart()) {
      return this.parseArrowFunction();
    }

    if (token.kind === "number") {
      this.advance();
      const numeric = token.numeric;
      const node: NumberLiteral = {
        kind: "NumberLiteral",
        raw: token.lexeme,
        value: numeric?.value ?? Number(token.lexeme.replace(/_/g, "")),
        isFloat: numeric?.isFloat ?? false,
        isHex: numeric?.isHex ?? false,
        span: token.span,
      };
      return node;
    }

    if (token.kind === "string") {
      if (token.string?.selector) return this.parseSelectorStringToken(token);
      return this.parseStringToken(token);
    }

    if (token.kind === "regex") {
      this.advance();
      const regex: RegexLiteral = {
        kind: "RegexLiteral",
        pattern: token.regex?.pattern ?? "",
        flags: token.regex?.flags ?? "",
        raw: token.lexeme,
        span: token.span,
      };
      return regex;
    }

    if (token.kind === "true" || token.kind === "false") {
      this.advance();
      return {
        kind: "BooleanLiteral",
        value: token.kind === "true",
        span: token.span,
      };
    }

    if (token.kind === "null") {
      this.advance();
      return { kind: "NullLiteral", span: token.span };
    }

    if (token.kind === "this") {
      this.advance();
      return { kind: "ThisExpression", span: token.span };
    }

    if (token.kind === "super") {
      this.advance();
      return { kind: "SuperExpression", span: token.span };
    }

    if (
      token.kind === "switch" ||
      (token.kind === "identifier" && (token.lexeme === "match" || token.lexeme === "when"))
    ) {
      return this.parseMatchExpression();
    }

    if (token.kind === "if") {
      // expression-oriented if
      const start = this.advance();
      const test = this.parseCondition();
      const consequent = this.parseIfExprBranch();
      let alternate: Expression | BlockStatement | undefined;
      if (this.match("else")) {
        if (this.check("if")) {
          alternate = this.parsePrimary(); // nested if expression
        } else {
          alternate = this.parseIfExprBranch();
        }
      }
      if (!alternate) this.fail(start, "Expression-form 'if' requires an 'else' branch");
      return { kind: "IfExpression", test, consequent, alternate, span: { start: start.span.start, end: (alternate as any).span.end } } as IfExpression;
    }

    if (token.kind === "async") {
      this.advance();
      if (this.isFunctionKeyword(this.current())) {
        return this.parseFunctionExpression(true);
      }
      if (this.isArrowStartAfterAsync()) {
        return this.parseArrowFunction(true);
      }
      this.fail(this.current(), "Expected 'function' or arrow parameters after 'async'");
    }

    if (this.isFunctionKeyword(token)) {
      return this.parseFunctionExpression();
    }

    if (token.kind === "identifier" || ALIAS_IDENTIFIER_LEXEMES.has(token.lexeme)) {
      this.advance();
      const identifier: Identifier = {
        kind: "Identifier",
        name: token.lexeme,
        span: token.span,
      };
      return identifier;
    }

    if (token.kind === "[") {
      return this.parseArrayLiteral();
    }

    if (token.kind === "{") {
      return this.parseObjectLiteral();
    }

    if (token.kind === "new") {
      return this.parseNewExpression();
    }

    if (token.kind === "(") {
      this.advance();
      const expression = this.parseExpression();
      this.expect(")", "Expected ')' after expression");
      return expression;
    }

    this.fail(token, `Expected an expression, but found ${describeToken(token)}`);
  }

  private parseArrayLiteral(): Expression {
    const open = this.expect("[");
    const elements: Expression[] = [];

    if (!this.check("]")) {
      while (true) {
        if (this.check("...")) {
          const dots = this.advance();
          const argument = this.parseExpression();
          elements.push({ kind: "SpreadExpression", argument, span: { start: dots.span.start, end: argument.span.end } } as SpreadExpression);
        } else {
          elements.push(this.parseExpression());
        }
        if (!this.match(",")) break;
        if (this.check("]")) break;
      }
    }

    const close = this.expect("]", "Expected ']' to close array literal");
    return {
      kind: "ArrayLiteral",
      elements,
      span: { start: open.span.start, end: close.span.end },
    };
  }

  private parseObjectLiteral(): ObjectLiteral {
    const open = this.expect("{");
    const properties: ObjectLiteral["properties"] = [];

    if (!this.check("}")) {
      while (true) {
        if (this.check("...")) {
          const dots = this.advance();
          const argument = this.parseExpression();
          properties.push({ kind: "spread", argument, span: { start: dots.span.start, end: argument.span.end } });
          if (!this.match(",")) break;
          if (this.check("}")) break;
          continue;
        }
        const keyToken = this.current();
        let key: string;
        if (this.isNameToken(keyToken)) {
          key = keyToken.lexeme;
          this.advance();
        } else if (keyToken.kind === "string") {
          key = this.plainStringValue(keyToken);
          this.advance();
        } else {
          this.fail(keyToken, "Expected an object property name");
        }

        // Shorthand: { x, y }
        if (!this.check(":") && (this.check(",") || this.check("}"))) {
          properties.push({
            kind: "property",
            key,
            value: { kind: "Identifier", name: key, span: keyToken.span } as Identifier,
            shorthand: true,
            span: keyToken.span,
          });
        } else {
          this.expect(":", "Expected ':' after object property name");
          const value = this.parseExpression();
          properties.push({
            kind: "property",
            key,
            value,
            span: { start: keyToken.span.start, end: value.span.end },
          });
        }

        if (!this.match(",")) break;
        if (this.check("}")) break;
      }
    }

    const close = this.expect("}", "Expected '}' to close object literal");
    return {
      kind: "ObjectLiteral",
      properties,
      span: { start: open.span.start, end: close.span.end },
    };
  }

  private parseNewExpression(): NewExpression {
    const start = this.expect("new");
    let callee: Expression = this.parsePrimary();
    // Allow member chains: new a.b.C() / new a?.b()
    while (this.check(".") || this.check("?.")) {
      if (this.match("?.")) {
        const prop = this.parseNameWithQuestion();
        callee = { kind: "MemberExpression", object: callee, property: prop.name, propertySpan: prop.span, optional: true, span: { start: callee.span.start, end: prop.span.end } } as MemberExpression;
        continue;
      }
      if (this.match(".")) {
        const prop = this.parseNameWithQuestion();
        callee = { kind: "MemberExpression", object: callee, property: prop.name, propertySpan: prop.span, span: { start: callee.span.start, end: prop.span.end } } as MemberExpression;
        continue;
      }
      break;
    }

    let args: Expression[] = [];
    let end = callee.span.end;
    if (this.check("(")) {
      const parsed = this.parseArgumentList();
      args = parsed.args;
      end = parsed.close.span.end;
    }

    return {
      kind: "NewExpression",
      callee,
      args,
      span: { start: start.span.start, end },
    };
  }

  private parseSelectorStringToken(token: Token): CallExpression {
    const arg = this.parseStringToken(token);
    const callee: MemberExpression = {
      kind: "MemberExpression",
      object: { kind: "Identifier", name: "document", span: token.span },
      property: "querySelector",
      propertySpan: token.span,
      span: token.span,
    };
    return {
      kind: "CallExpression",
      callee,
      args: [arg],
      span: token.span,
    };
  }

  private parseStringToken(token: Token): StringLiteral | InterpolatedString {
    this.advance();
    const rawParts = token.string?.parts ?? [];
    const parts: InterpolatedString["parts"] = [];
    let hasExpression = false;

    for (const part of rawParts) {
      if (part.kind === "text") {
        parts.push({ kind: "text", value: part.value });
      } else {
        hasExpression = true;
        parts.push({
          kind: "expr",
          expression: this.parseInterpolationExpression(part.source, part.start),
        });
      }
    }

    if (!hasExpression) {
      const value = parts
        .map((part) => (part.kind === "text" ? part.value : ""))
        .join("");
      const literal: StringLiteral = {
        kind: "StringLiteral",
        value,
        span: token.span,
      };
      return literal;
    }

    return {
      kind: "InterpolatedString",
      parts,
      span: token.span,
    };
  }

  private parseInterpolationExpression(source: string, start: SourceLocation): Expression {
    const tokens = tokenize(source, { file: this.file, start });
    const subParser = new Parser(tokens, this.file);
    const expression = subParser.parseExpression();
    if (!subParser.check("eof")) {
      subParser.fail(
        subParser.current(),
        `Unexpected token ${describeToken(subParser.current())} in string interpolation`,
      );
    }
    return expression;
  }
}

export function parse(tokens: Token[], file = "<input>"): Program {
  return new Parser(tokens, file).parseProgram();
}

export type { SourceSpan };
