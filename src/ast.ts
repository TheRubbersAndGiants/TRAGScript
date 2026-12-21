import type { SourceSpan } from "./token.ts";

export interface BaseNode {
  span: SourceSpan;
}

export type Program = {
  kind: "Program";
  body: Statement[];
} & BaseNode;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface NamedTypeNode extends BaseNode {
  kind: "NamedType";
  name: string;
}

export interface StarTypeNode extends BaseNode {
  kind: "StarType";
}

export interface ArrayTypeNode extends BaseNode {
  kind: "ArrayType";
  elementType: TypeNode;
}

export interface FunctionTypeNode extends BaseNode {
  kind: "FunctionType";
  params: TypeNode[];
  returnType: TypeNode;
}

export interface ObjectTypeFieldNode {
  name: string;
  type: TypeNode;
  span: SourceSpan;
}

export interface ObjectTypeNode extends BaseNode {
  kind: "ObjectType";
  fields: ObjectTypeFieldNode[];
}

export type TypeNode =
  | NamedTypeNode
  | StarTypeNode
  | ArrayTypeNode
  | FunctionTypeNode
  | ObjectTypeNode;

// ---------------------------------------------------------------------------
// Statements and declarations
// ---------------------------------------------------------------------------

export type DeclarationKind = "var" | "const";

export interface NameBindingPattern extends BaseNode {
  kind: "NamePattern";
  name: string;
  defaultValue?: Expression;
}

export interface ArrayBindingPattern extends BaseNode {
  kind: "ArrayPattern";
  /** Null entries are holes (`[a, , c]`); a `RestPattern` may appear last. */
  elements: Array<BindingPattern | null>;
  defaultValue?: Expression;
}

export interface ObjectBindingPatternProperty {
  key: string;
  target: BindingPattern;
  span: SourceSpan;
}

export interface ObjectBindingPattern extends BaseNode {
  kind: "ObjectPattern";
  properties: ObjectBindingPatternProperty[];
  defaultValue?: Expression;
}

export interface RestBindingPattern extends BaseNode {
  kind: "RestPattern";
  target: BindingPattern;
}

export type BindingPattern =
  | NameBindingPattern
  | ArrayBindingPattern
  | ObjectBindingPattern
  | RestBindingPattern;

export interface VarBinding {
  name: string;
  /** Present for destructuring bindings (`const [a, b] = ...`, `const { x } = ...`). */
  pattern?: BindingPattern;
  typeAnnotation?: TypeNode;
  initializer?: Expression;
  span: SourceSpan;
}

/** Inline raw JavaScript escape hatch: `jscode { ... }`. Emitted verbatim. */
export interface JsCodeStatement extends BaseNode {
  kind: "JsCode";
  code: string;
  /** Polyglot language identifier (js, ecma, jscript, ts, flow, assembly, coffee, as). */
  language?: string;
}

export interface VarDeclStatement extends BaseNode {
  kind: "VarDecl";
  /** `let` is normalized to `const`; both are immutable bindings. */
  declarationKind: DeclarationKind;
  bindings: VarBinding[];
  exported?: boolean;
}

export type ImportBinding =
  | {
      kind: "named";
      /** Name exported by the target module. */
      imported: string;
      /** Local binding name (same as `imported` unless aliased). */
      local: string;
      span: SourceSpan;
    }
  | {
      kind: "namespace";
      local: string;
      span: SourceSpan;
    };

/** ES module import declaration. Module specifiers always use `.trag`/`.tragscript`. */
export interface ImportDeclaration extends BaseNode {
  kind: "ImportDeclaration";
  specifier: string;
  specifierSpan: SourceSpan;
  bindings: ImportBinding[];
}

export interface AmbientBinding {
  name: string;
  typeAnnotation?: TypeNode;
  span: SourceSpan;
}

/** Ambient host declaration such as `declare var analytics: dynamic`. Emits no JavaScript. */
export interface AmbientDeclaration extends BaseNode {
  kind: "AmbientDeclaration";
  declarationKind: DeclarationKind;
  bindings: AmbientBinding[];
}

export type Visibility = "public" | "private" | "protected" | "internal";

export interface Parameter {
  name: string;
  typeAnnotation?: TypeNode;
  defaultValue?: Expression;
  /** True for a rest parameter (`...args`). */
  rest?: boolean;
  /** Present for AS4 constructor parameter properties (`var`/`const`/`let`). */
  propertyKind?: DeclarationKind;
  span: SourceSpan;
}

export interface FunctionDeclaration extends BaseNode {
  kind: "FunctionDeclaration";
  name: string;
  params: Parameter[];
  returnType?: TypeNode;
  body: BlockStatement;
  exported?: boolean;
  async?: boolean;
}

export interface FieldDeclaration extends BaseNode {
  kind: "FieldDeclaration";
  name: string;
  /** `let` is normalized to `const`. */
  declarationKind: DeclarationKind;
  typeAnnotation?: TypeNode;
  initializer?: Expression;
  static?: boolean;
  visibility?: Visibility;
}

export interface ConstructorDeclaration extends BaseNode {
  kind: "ConstructorDeclaration";
  params: Parameter[];
  returnType?: TypeNode;
  body: BlockStatement;
  visibility?: Visibility;
}

export interface MethodDeclaration extends BaseNode {
  kind: "MethodDeclaration";
  name: string;
  params: Parameter[];
  returnType?: TypeNode;
  body: BlockStatement;
  static?: boolean;
  visibility?: Visibility;
  async?: boolean;
}

export interface ClassDeclaration extends BaseNode {
  kind: "ClassDeclaration";
  name: string;
  superClass?: string;
  superClassSpan?: SourceSpan;
  members: ClassMember[];
  exported?: boolean;
}

export type ClassMember = FieldDeclaration | ConstructorDeclaration | MethodDeclaration;

export interface BlockStatement extends BaseNode {
  kind: "Block";
  statements: Statement[];
}

export interface IfStatement extends BaseNode {
  kind: "If";
  test: Expression;
  consequent: BlockStatement;
  alternate?: BlockStatement;
}

export interface WhileStatement extends BaseNode {
  kind: "While";
  test: Expression;
  body: BlockStatement;
  /** True when written as `loop { ... }` rather than `while (...)`. */
  loop?: boolean;
}

export interface ForInStatement extends BaseNode {
  kind: "ForIn";
  variable: string;
  variableTypeAnnotation?: TypeNode;
  variableSpan: SourceSpan;
  iterable: Expression;
  body: BlockStatement;
}

/** Value-based iteration: `for (item of collection)` / `for (const item of collection)`. */
export interface ForOfStatement extends BaseNode {
  kind: "ForOf";
  variable: string;
  declarationKind?: DeclarationKind;
  variableTypeAnnotation?: TypeNode;
  variableSpan: SourceSpan;
  iterable: Expression;
  body: BlockStatement;
}

export interface BreakStatement extends BaseNode {
  kind: "Break";
}

export interface ContinueStatement extends BaseNode {
  kind: "Continue";
}

export interface ReturnStatement extends BaseNode {
  kind: "Return";
  value?: Expression;
}

export interface CatchClause extends BaseNode {
  kind: "CatchClause";
  name?: string;
  nameSpan?: SourceSpan;
  body: BlockStatement;
}

export interface TryStatement extends BaseNode {
  kind: "Try";
  block: BlockStatement;
  catchClause?: CatchClause;
  finallyBlock?: BlockStatement;
}

export interface ThrowStatement extends BaseNode {
  kind: "Throw";
  value: Expression;
}

export type AssignmentOperator =
  | "="
  | "+="
  | "-="
  | "*="
  | "/="
  | "%="
  | "<<="
  | ">>="
  | "&="
  | "^="
  | "|=";

export interface AssignmentStatement extends BaseNode {
  kind: "Assignment";
  target: AssignmentTarget;
  operator: AssignmentOperator;
  value: Expression;
}

export interface ExpressionStatement extends BaseNode {
  kind: "ExpressionStatement";
  expression: Expression;
}

export type Statement =
  | VarDeclStatement
  | JsCodeStatement
  | AmbientDeclaration
  | ImportDeclaration
  | FunctionDeclaration
  | ClassDeclaration
  | BlockStatement
  | IfStatement
  | WhileStatement
  | ForInStatement
  | ForOfStatement
  | BreakStatement
  | ContinueStatement
  | ReturnStatement
  | TryStatement
  | ThrowStatement
  | AssignmentStatement
  | ExpressionStatement;

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

export interface NumberLiteral extends BaseNode {
  kind: "NumberLiteral";
  raw: string;
  value: number;
  isFloat: boolean;
  isHex: boolean;
}

export interface StringLiteral extends BaseNode {
  kind: "StringLiteral";
  value: string;
}

export interface InterpolatedStringPart {
  kind: "text" | "expr";
  value?: string;
  expression?: Expression;
}

export interface InterpolatedString extends BaseNode {
  kind: "InterpolatedString";
  parts: Array<
    | { kind: "text"; value: string }
    | { kind: "expr"; expression: Expression }
  >;
}

export interface BooleanLiteral extends BaseNode {
  kind: "BooleanLiteral";
  value: boolean;
}

export interface NullLiteral extends BaseNode {
  kind: "NullLiteral";
}

export interface RegexLiteral extends BaseNode {
  kind: "RegexLiteral";
  pattern: string;
  flags: string;
  raw: string;
}

export interface AwaitExpression extends BaseNode {
  kind: "AwaitExpression";
  argument: Expression;
}

export interface Identifier extends BaseNode {
  kind: "Identifier";
  name: string;
}

export interface ThisExpression extends BaseNode {
  kind: "ThisExpression";
}

export interface SuperExpression extends BaseNode {
  kind: "SuperExpression";
}

export interface MemberExpression extends BaseNode {
  kind: "MemberExpression";
  object: Expression;
  property: string;
  propertySpan: SourceSpan;
  optional?: boolean;
}

export interface IndexExpression extends BaseNode {
  kind: "IndexExpression";
  object: Expression;
  index: Expression;
  optional?: boolean;
}

/** Inclusive (`1..5`) or exclusive (`1...5`) integer range. */
export interface RangeExpression extends BaseNode {
  kind: "RangeExpression";
  start: Expression;
  end: Expression;
  inclusive: boolean;
}

export interface ArrayLiteral extends BaseNode {
  kind: "ArrayLiteral";
  elements: Expression[];
}

export interface ObjectLiteralProperty {
  key: string;
  value: Expression;
  span: SourceSpan;
}

export interface ObjectLiteral extends BaseNode {
  kind: "ObjectLiteral";
  properties: ObjectLiteralProperty[];
}

export interface FunctionExpression extends BaseNode {
  kind: "FunctionExpression";
  params: Parameter[];
  returnType?: TypeNode;
  body: BlockStatement;
  /** Present for concise arrow bodies such as `x => x * 2`. */
  expressionBody?: Expression;
  async?: boolean;
}

export type UnaryOperator = "+" | "-" | "!" | "~";

export interface UnaryExpression extends BaseNode {
  kind: "UnaryExpression";
  operator: UnaryOperator;
  operand: Expression;
}

export interface TypeofExpression extends BaseNode {
  kind: "TypeofExpression";
  argument: Expression;
}

export interface InstanceofExpression extends BaseNode {
  kind: "InstanceofExpression";
  left: Expression;
  right: string;
  rightSpan: SourceSpan;
}

export type BinaryOperator =
  | "+"
  | "-"
  | "*"
  | "/"
  | "%"
  | "<<"
  | ">>"
  | "<"
  | "<="
  | ">"
  | ">="
  | "=="
  | "!="
  | "==="
  | "!=="
  | "&"
  | "^"
  | "|"
  | "&&"
  | "||"
  | "??";

export interface BinaryExpression extends BaseNode {
  kind: "BinaryExpression";
  operator: BinaryOperator;
  left: Expression;
  right: Expression;
}

export interface ConditionalExpression extends BaseNode {
  kind: "ConditionalExpression";
  test: Expression;
  consequent: Expression;
  alternate: Expression;
}

export interface CallExpression extends BaseNode {
  kind: "CallExpression";
  callee: Expression;
  args: Expression[];
  optional?: boolean;
}

export interface NewExpression extends BaseNode {
  kind: "NewExpression";
  callee: Identifier;
  args: Expression[];
}

export type AssignmentTarget = Identifier | MemberExpression | IndexExpression;

export type Expression =
  | NumberLiteral
  | StringLiteral
  | InterpolatedString
  | BooleanLiteral
  | NullLiteral
  | RegexLiteral
  | AwaitExpression
  | Identifier
  | ThisExpression
  | SuperExpression
  | MemberExpression
  | IndexExpression
  | RangeExpression
  | ArrayLiteral
  | ObjectLiteral
  | FunctionExpression
  | UnaryExpression
  | TypeofExpression
  | InstanceofExpression
  | BinaryExpression
  | ConditionalExpression
  | CallExpression
  | NewExpression;
