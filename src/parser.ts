import type {
  AmbientBinding,
  AmbientDeclaration,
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
import type { SourceLocation, SourceSpan, Token, TokenKind } from "./token.ts";

type BinaryPrecedenceFunction = () => Expression;

const ASSIGNMENT_OPERATORS = new Set<TokenKind>([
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
]);

const UNSUPPORTED_ASSIGNMENT_OPERATORS = new Set<TokenKind>(["&&=", "||="]);

const UNSUPPORTED_CONTROL_KEYWORDS = new Set<TokenKind>([
  "do",
  "switch",
  "case",
  "default",
  "defer",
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
      next.kind === "class"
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

  private expect(kind: TokenKind, message?: string): Token {
    if (this.check(kind)) return this.advance();
    this.fail(
      this.current(),
      message ?? `Expected ${kind === "identifier" ? "an identifier" : `'${kind}'`}, but found ${describeToken(this.current())}`,
    );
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
      default:
        break;
    }

    if (
      token.kind === "identifier" &&
      token.lexeme === "declare" &&
      (this.peek().kind === "var" ||
        this.peek().kind === "let" ||
        this.peek().kind === "const")
    ) {
      return this.parseAmbientDeclaration();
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

    this.fail(exported, "Expected a function, class, or variable declaration after 'export'");
  }

  private parseImportDeclaration(): ImportDeclaration {
    const importToken = this.expect("import");
    const bindings: ImportBinding[] = [];

    if (this.match("{")) {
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
    } else {
      this.fail(
        this.current(),
        "Expected '{ ... }' or '* as Name' after 'import'",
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
      if (!value.endsWith(".trag") && !value.endsWith(".tragscript")) {
        this.fail(token, "Module paths must end with '.trag' or '.tragscript'");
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

  private syntheticBlock(statement: Statement): BlockStatement {
    return {
      kind: "Block",
      statements: [statement],
      span: statement.span,
    };
  }

  private parseStatementBody(): BlockStatement {
    if (this.check("{")) return this.parseBlockStatement();
    return this.syntheticBlock(this.parseStatement());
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
        const nameToken = this.expect("identifier", "Expected variable name");
        name = nameToken.lexeme;
        bindingStart = nameToken.span.start;
      }
      let typeAnnotation: TypeNode | undefined;
      if (this.match(":")) {
        typeAnnotation = this.parseType();
      }

      let initializer: Expression | undefined;
      if (this.match("=")) {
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
    const block = this.parseBlockStatement();
    let catchClause: CatchClause | undefined;
    let finallyBlock: BlockStatement | undefined;

    if (this.check("catch")) {
      const catchToken = this.advance();
      let name: string | undefined;
      let nameSpan: SourceSpan | undefined;
      if (this.match("(")) {
        if (!this.check(")")) {
          const nameToken = this.expect("identifier", "Expected catch parameter name");
          name = nameToken.lexeme;
          nameSpan = nameToken.span;
          if (this.match(":")) {
            // Type annotation is accepted syntactically but catch binding is dynamic.
            this.parseType();
          }
        }
        this.expect(")", "Expected ')' after catch parameter");
      }
      const catchBody = this.parseBlockStatement();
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
      finallyBlock = this.parseBlockStatement();
    }

    if (!catchClause && !finallyBlock) {
      this.fail(start, "A 'try' statement requires a 'catch' or 'finally' clause");
    }

    const end = (finallyBlock ?? catchClause!.body).span.end;
    return {
      kind: "Try",
      block,
      catchClause,
      finallyBlock,
      span: { start: start.span.start, end },
    };
  }

  private parseAmbientDeclaration(): AmbientDeclaration {
    const declareToken = this.expectWord("declare");
    const keyword = this.current();
    if (keyword.kind !== "var" && keyword.kind !== "let" && keyword.kind !== "const") {
      this.fail(keyword, "Expected 'var', 'let', or 'const' after 'declare'");
    }
    this.advance();
    const declarationKind: DeclarationKind = keyword.kind === "var" ? "var" : "const";
    const bindings: AmbientBinding[] = [];

    do {
      const nameToken = this.expect("identifier", "Expected ambient variable name");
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
    return {
      kind: "NamedType",
      name: token.lexeme,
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

        const paramName = this.expect("identifier", "Expected parameter name");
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
    const nameToken = this.expect("identifier", "Expected function name");
    const params = this.parseParameterList(false);

    let returnType: TypeNode | undefined;
    if (this.match(":")) {
      returnType = this.parseType();
    }

    const body = this.parseBlockStatement();

    return {
      kind: "FunctionDeclaration",
      name: nameToken.lexeme,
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

    const body = this.parseBlockStatement();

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

    let superClass: string | undefined;
    let superClassSpan: SourceSpan | undefined;
    if (this.match("extends")) {
      const superToken = this.expect("identifier", "Expected superclass name after 'extends'");
      superClass = superToken.lexeme;
      superClassSpan = superToken.span;
    }

    this.expect("{", "Expected '{' after class name");
    const members: ClassMember[] = [];

    while (!this.check("}") && !this.check("eof")) {
      if (this.match(";")) continue;
      members.push(this.parseClassMember(nameToken.lexeme));
    }

    const close = this.expect("}", "Expected '}' to close class body");
    return {
      kind: "ClassDeclaration",
      name: nameToken.lexeme,
      superClass,
      superClassSpan,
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
      const body = this.parseBlockStatement();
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

    if (token.kind === "identifier" && token.lexeme === "constructor") {
      if (isStatic) this.fail(staticToken!, "A constructor cannot be 'static'");
      const start = this.advance();
      const ctor = this.parseConstructorRest(start.span.start, start.span);
      if (visibility) ctor.visibility = visibility;
      if (startToken) ctor.span = { start: startToken.span.start, end: ctor.span.end };
      return ctor;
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
    const body = this.parseBlockStatement();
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
    if (this.match("=")) initializer = this.parseExpression();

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

  private negate(expression: Expression): UnaryExpression {
    return {
      kind: "UnaryExpression",
      operator: "!",
      operand: expression,
      span: expression.span,
    };
  }

  private parseCondition(): Expression {
    if (this.match("(")) {
      const expression = this.parseExpression();
      this.expect(")", "Expected ')' after condition");
      return expression;
    }
    return this.parseExpression();
  }

  private parseWhileStatement(): WhileStatement {
    const start = this.expect("while");
    const test = this.parseCondition();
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
    const body = this.check("{") ? this.parseBlockStatement() : this.parseStatementBody();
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
    this.expect("(", "Expected '(' after 'for'");

    let declarationKind: DeclarationKind | undefined;
    if (this.check("const") || this.check("let") || this.check("var")) {
      const kw = this.advance();
      declarationKind = kw.kind === "var" ? "var" : "const";
    }

    const variableToken = this.expect("identifier", "Expected loop variable name");

    let variableTypeAnnotation: TypeNode | undefined;
    if (this.match(":")) variableTypeAnnotation = this.parseType();

    const isOf = this.check("of") || (this.current().kind === "identifier" && this.current().lexeme === "of");
    if (isOf) {
      // consume 'of' (keyword or contextual identifier)
      this.advance();
      const iterable = this.parseExpression();
      this.expect(")", "Expected ')' after for..of header");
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

    // for..in (existing semantics)
    this.expectWord("in", "Expected 'in' in for..in loop");
    const iterable = this.parseExpression();
    this.expect(")", "Expected ')' after for..in header");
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

    if (
      !this.check(";") &&
      !this.check("}") &&
      !this.check("eof") &&
      !this.check("else") &&
      !this.check("if") &&
      !this.check("unless") &&
      !this.current().leadingNewline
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
    const expr = this.parseExpression();
    const token = this.current();

    if (ASSIGNMENT_OPERATORS.has(token.kind)) {
      if (
        (expr.kind !== "Identifier" &&
          expr.kind !== "MemberExpression" &&
          expr.kind !== "IndexExpression") ||
        ((expr.kind === "MemberExpression" || expr.kind === "IndexExpression") &&
          expr.optional)
      ) {
        this.fail(token, "Invalid assignment target");
      }
      this.advance();
      const value = this.parseExpression();
      return {
        kind: "Assignment",
        target: expr as AssignmentTarget,
        operator: token.kind as AssignmentOperator,
        value,
        span: { start: expr.span.start, end: value.span.end },
      };
    }

    if (UNSUPPORTED_ASSIGNMENT_OPERATORS.has(token.kind)) {
      this.fail(token, `Assignment operator '${token.lexeme}' is not supported in Phase 2`);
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
    return this.parseConditional();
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
    if (!this.check("..") && !this.check("...")) return start;
    const operator = this.advance();
    const end = this.parseLogicalOr();
    const node: RangeExpression = {
      kind: "RangeExpression",
      start,
      end,
      inclusive: operator.kind === "..",
      span: { start: start.span.start, end: end.span.end },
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
    return this.parseBinaryLevel(new Set<TokenKind>(["||"]), () => this.parseLogicalAnd());
  }

  private parseLogicalAnd(): Expression {
    return this.parseBinaryLevel(new Set<TokenKind>(["&&"]), () => this.parseBitwiseOr());
  }

  private parseBitwiseOr(): Expression {
    return this.parseBinaryLevel(new Set<TokenKind>(["|"]), () => this.parseBitwiseXor());
  }

  private parseBitwiseXor(): Expression {
    return this.parseBinaryLevel(new Set<TokenKind>(["^"]), () => this.parseBitwiseAnd());
  }

  private parseBitwiseAnd(): Expression {
    return this.parseBinaryLevel(new Set<TokenKind>(["&"]), () => this.parseEquality());
  }

  private parseEquality(): Expression {
    return this.parseBinaryLevel(
      new Set<TokenKind>(["==", "!=", "===", "!=="]),
      () => this.parseRelational(),
    );
  }

  private parseRelational(): Expression {
    let left = this.parseShift();
    while (
      this.check("<") ||
      this.check("<=") ||
      this.check(">") ||
      this.check(">=") ||
      this.check("instanceof")
    ) {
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
    return this.parseBinaryLevel(new Set<TokenKind>(["<<", ">>"]), () => this.parseAdditive());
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
    return this.parsePostfix();
  }

  private parsePostfix(): Expression {
    let expr = this.parsePrimary();

    while (true) {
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

      if (this.match("[")) {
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

    return expr;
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
        value: Number(token.lexeme),
        isFloat: numeric?.isFloat ?? false,
        isHex: numeric?.isHex ?? false,
        span: token.span,
      };
      return node;
    }

    if (token.kind === "string") {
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

    if (token.kind === "identifier") {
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

    if (this.isFunctionKeyword(token)) {
      return this.parseFunctionExpression();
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
        elements.push(this.parseExpression());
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
    const properties: ObjectLiteralProperty[] = [];

    if (!this.check("}")) {
      while (true) {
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

        this.expect(":", "Expected ':' after object property name");
        const value = this.parseExpression();
        properties.push({
          key,
          value,
          span: { start: keyToken.span.start, end: value.span.end },
        });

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
    const callee = this.expect("identifier", "Expected class name after 'new'");

    let args: Expression[] = [];
    let end = callee.span.end;
    if (this.check("(")) {
      const parsed = this.parseArgumentList();
      args = parsed.args;
      end = parsed.close.span.end;
    }

    return {
      kind: "NewExpression",
      callee: {
        kind: "Identifier",
        name: callee.lexeme,
        span: callee.span,
      },
      args,
      span: { start: start.span.start, end },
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
