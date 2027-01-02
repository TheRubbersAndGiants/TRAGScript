import type {
  ArrayLiteral,
  AssignmentStatement,
  AwaitExpression,
  RegexLiteral,
  BindingPattern,
  BlockStatement,
  CallExpression,
  ClassDeclaration,
  ConstructorDeclaration,
  Expression,
  FieldDeclaration,
  ForOfStatement,
  FunctionDeclaration,
  FunctionExpression,
  Identifier,
  ImportDeclaration,
  ImplDeclaration,
  IndexExpression,
  MemberExpression,
  MethodDeclaration,
  NewExpression,
  ObjectLiteral,
  Parameter,
  ReturnStatement,
  Statement,
  StructDeclaration,
  SuperExpression,
  ThrowStatement,
  TryStatement,
  TypeNode,
  VarBinding,
  VarDeclStatement,
} from "./ast.ts";
import { CompileError, suggestionSuffix, type Diagnostic } from "./diagnostics.ts";
import {
  BOOL,
  BYTE,
  DOUBLE,
  DYNAMIC,
  ERROR_TYPE,
  INT,
  LONG,
  NAMED_TYPES,
  NULL,
  STRING,
  UINT,
  ULONG,
  VOID,
  arrayType,
  functionType,
  instanceType,
  interfaceType,
  isAssignable,
  isIntegral,
  isNumeric,
  isReferenceType,
  joinTypes,
  nullableType,
  nonNullableType,
  numericLUB,
  objectType,
  typesEqual,
  type FunctionType,
  type InstanceType,
  type InterfaceType,
  type NullableType,
  type NumericLiteralValue,
  type ObjectType,
  type PrimitiveType,
  type Type,
  typeToString,
} from "./types.ts";
import type { SourceLocation, SourceSpan } from "./token.ts";

export type BuiltinName =
  | "trace"
  | "puts"
  | "print"
  | "println"
  | "echo"
  | "say"
  | "sleep"
  | "wait"
  | "seq"
  | "til"
  | "avg"
  | "med"
  | "dev"
  | "prd"
  | "distinct"
  | "show"
  | "probe"
  | "rejoin"
  | "either"
  | "require"
  | "ensure"
  | "invariant"
  | "dump"
  | "measure"
  | "Fact"
  | "Message"
  | "$"
  | "$$";
export type CollectionHelperName =
  | "each"
  | "forEach"
  | "map"
  | "collect"
  | "select"
  | "filter";
export type SortName =
  | "alphabeticalsort"
  | "numericalsort"
  | "quicksort"
  | "mergesort"
  | "heapsort"
  | "bubblesort"
  | "insertionsort"
  | "selectionsort"
  | "shellsort"
  | "radixsort"
  | "countsort";
export const SORT_NAMES: readonly SortName[] = [
  "alphabeticalsort",
  "numericalsort",
  "quicksort",
  "mergesort",
  "heapsort",
  "bubblesort",
  "insertionsort",
  "selectionsort",
  "shellsort",
  "radixsort",
  "countsort",
];
export const NUMERIC_SORT_NAMES: readonly SortName[] = SORT_NAMES.filter(
  (name) => name !== "alphabeticalsort",
);
export type StringAliasName =
  | "downcase"
  | "upcase"
  | "include?"
  | "includes"
  | "contains"
  | "empty?"
  | "isEmpty"
  | "trim"
  | "strip"
  | "lower"
  | "upper"
  | "trimStart"
  | "trimEnd"
  | "toLowerCase"
  | "toUpperCase"
  | "replace"
  | "replaceAll"
  | "split"
  | "startsWith"
  | "endsWith"
  | "substring"
  | "reverse"
  | "first"
  | "last"
  | "size"
  | "count"
  | "len"
  | "length";
export type ArrayAliasName =
  | "include?"
  | "includes"
  | "contains"
  | "empty?"
  | "isEmpty"
  | "join"
  | "push"
  | "append"
  | "pop"
  | "shift"
  | "unshift"
  | "slice"
  | "concat"
  | "first"
  | "last"
  | "uniq"
  | "compact"
  | "reverse"
  | "shuffle"
  | "sample"
  | "tally"
  | "sum"
  | "min"
  | "max"
  | "average"
  | "flatten"
  | "size"
  | "count"
  | "len"
  | "length"
  | SortName;

export type StringZeroArgName =
  | "downcase"
  | "upcase"
  | "empty?"
  | "isEmpty"
  | "trim"
  | "strip"
  | "lower"
  | "upper"
  | "trimStart"
  | "trimEnd"
  | "toLowerCase"
  | "toUpperCase"
  | "reverse"
  | "first"
  | "last"
  | "size"
  | "count"
  | "len";

export type ArrayZeroArgName =
  | "empty?"
  | "isEmpty"
  | "first"
  | "last"
  | "uniq"
  | "compact"
  | "reverse"
  | "shuffle"
  | "sample"
  | "tally"
  | "sum"
  | "min"
  | "max"
  | "average"
  | "flatten"
  | "size"
  | "count"
  | "len"
  | SortName;

export type MemberTarget =
  | { kind: "stringAlias"; name: StringZeroArgName }
  | { kind: "arrayAlias"; name: ArrayZeroArgName | "join" | "length" }
  | { kind: "staticThis"; className: string; name: string }
  | { kind: "namespaceMember"; name: string }
  | { kind: "numericShort" };

export type CallTarget =
  | { kind: "builtin"; name: BuiltinName }
  | { kind: "function"; name: string }
  | { kind: "classConstructor"; name: string }
  | { kind: "arrayHelper"; name: CollectionHelperName }
  | { kind: "stringAlias"; name: StringAliasName }
  | { kind: "arrayAlias"; name: ArrayAliasName }
  | { kind: "jsIntrinsic" }
  | { kind: "numericShort" };

export interface CompileWarning {
  line: number;
  column: number;
  message: string;
  code: "INFINITE_LOOP" | "POTENTIALLY_MALICIOUS" | "INSECURE_CRYPTO" | "BITWISE_XOR_HINT";
}

export type AsyncFunctionNode =
  | FunctionDeclaration
  | FunctionExpression
  | MethodDeclaration;

export interface SemanticInfo {
  expressionTypes: Map<Expression, Type>;
  bindingTypes: Map<VarBinding, Type>;
  parameterTypes: Map<Parameter, Type>;
  fieldTypes: Map<FieldDeclaration, Type>;
  callTargets: Map<CallExpression, CallTarget>;
  memberTargets: Map<MemberExpression, MemberTarget>;
  functionReturnTypes: Map<FunctionDeclaration, Type>;
  warnings: CompileWarning[];
  asyncFunctions: Set<AsyncFunctionNode>;
  asyncCalls: Set<CallExpression>;
  explicitFixedWidth: Set<VarBinding | FieldDeclaration | Parameter>;
}

export type ExportedBinding =
  | { kind: "variable"; name: string; type: Type; isAsync?: boolean }
  | {
      kind: "function";
      name: string;
      params: Type[];
      minArgs: number;
      returnType: Type;
      paramNames?: string[];
      rest?: boolean;
      isAsync?: boolean;
    }
  | { kind: "class"; name: string; info: ClassInfo };

export type ModuleExports = Map<string, ExportedBinding>;

export interface ModuleInterface {
  exports: ModuleExports;
  /** All class metadata declared by the module, including non-exported helper classes. */
  classes: ReadonlyMap<string, ClassInfo>;
  /** External package/builtin module (e.g. "three", "node:fs"); exports treated as dynamic. */
  external?: boolean;
  /** Static safety warnings collected while checking this module and its dependencies. */
  warnings?: CompileWarning[];
}

export type ResolvedModuleImports = ReadonlyMap<ImportDeclaration, ModuleInterface>;

export const BROWSER_GLOBAL_NAMES = [
  "document",
  "window",
  "localStorage",
  "sessionStorage",
  "navigator",
  "location",
  "Math",
  "JSON",
  "HTMLElement",
  "Event",
  "KeyboardEvent",
  "MouseEvent",
  "Array",
  "RegExp",
  "fetch",
  "URL",
  "URLSearchParams",
  "Date",
  "Promise",
  "console",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  // v0.3.1 runtime / Node / Three.js / standard globals
  "performance",
  "globalThis",
  "crypto",
  "Map",
  "Set",
  "Error",
  "TypeError",
  "RangeError",
  // Typed arrays / binary buffers
  "ArrayBuffer",
  "DataView",
  "Uint8Array",
  "Int8Array",
  "Uint16Array",
  "Int16Array",
  "Uint32Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
  "Number",
  "String",
  "Boolean",
  "Object",
  "THREE",
  "Two",
  "process",
  "Buffer",
  "__dirname",
  "__filename",
  "require",
  "module",
  "exports",
  "Bun",
  "Deno",
  // v0.5.0 browser/native QoL globals
  "Function",
  "btoa",
  "atob",
  "encodeURIComponent",
  "decodeURIComponent",
  "encodeURI",
  "decodeURI",
  "history",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  // v1.4.0 complete JS/browser globals
  "parseInt",
  "parseFloat",
  "isNaN",
  "isFinite",
  "Symbol",
  "BigInt",
  "PointerEvent",
  "TouchEvent",
  "WheelEvent",
  "FocusEvent",
  "InputEvent",
  "CustomEvent",
  "ResizeObserver",
  "IntersectionObserver",
  "MutationObserver",
  "AbortController",
  "Blob",
  "File",
  "FileReader",
  "FormData",
  "Headers",
  "Request",
  "Response",
  "structuredClone",
  "queueMicrotask",
] as const;

function browserEventFields(): Map<string, Type> {
  return new Map<string, Type>([
    ["type", STRING],
    ["target", DYNAMIC],
    ["currentTarget", DYNAMIC],
    ["ctrlKey", BOOL],
    ["metaKey", BOOL],
    ["shiftKey", BOOL],
    ["altKey", BOOL],
    ["clientX", DOUBLE],
    ["clientY", DOUBLE],
    ["button", INT],
    ["which", INT],
    ["preventDefault", functionType([], VOID)],
    ["stopPropagation", functionType([], VOID)],
  ]);
}

function browserTypeForName(name: string): Type | undefined {
  switch (name) {
    case "Event":
      return objectType(browserEventFields());
    case "KeyboardEvent": {
      const fields = browserEventFields();
      fields.set("key", STRING);
      fields.set("code", STRING);
      return objectType(fields);
    }
    case "MouseEvent":
      return objectType(browserEventFields());
    case "PointerEvent": {
      const fields = browserEventFields();
      fields.set("pointerId", INT);
      fields.set("pointerType", STRING);
      fields.set("pressure", DOUBLE);
      return objectType(fields);
    }
    case "TouchEvent":
    case "WheelEvent": {
      const fields = browserEventFields();
      if (name === "WheelEvent") {
        fields.set("deltaX", DOUBLE);
        fields.set("deltaY", DOUBLE);
        fields.set("deltaZ", DOUBLE);
      } else {
        fields.set("touches", arrayType(DYNAMIC));
        fields.set("changedTouches", arrayType(DYNAMIC));
      }
      return objectType(fields);
    }
    case "FocusEvent": {
      const fields = browserEventFields();
      fields.set("relatedTarget", DYNAMIC);
      return objectType(fields);
    }
    case "InputEvent": {
      const fields = browserEventFields();
      fields.set("data", STRING);
      fields.set("inputType", STRING);
      return objectType(fields);
    }
    case "CustomEvent": {
      const fields = browserEventFields();
      fields.set("detail", DYNAMIC);
      return objectType(fields);
    }
    case "ResizeObserver":
    case "IntersectionObserver":
    case "MutationObserver":
      return objectType(
        new Map<string, Type>([
          ["observe", functionType([DYNAMIC, DYNAMIC], VOID, 1)],
          ["unobserve", functionType([DYNAMIC], VOID)],
          ["disconnect", functionType([], VOID)],
        ]),
      );
    case "AbortController":
      return objectType(
        new Map<string, Type>([
          ["signal", DYNAMIC],
          ["abort", functionType([DYNAMIC], VOID, 0)],
        ]),
      );
    case "Headers":
    case "FormData":
    case "URLSearchParams":
    case "Blob":
    case "File":
    case "FileReader":
    case "Request":
    case "Response":
    case "Symbol":
    case "BigInt":
    case "Date":
    case "Promise":
      return DYNAMIC;
    case "HTMLElement":
      return objectType(
        new Map<string, Type>([
          ["innerHTML", STRING],
          ["textContent", STRING],
          ["value", DYNAMIC],
          ["checked", BOOL],
          ["disabled", BOOL],
          ["selectionStart", INT],
          ["selectionEnd", INT],
          ["scrollTop", DOUBLE],
          ["scrollHeight", DOUBLE],
          ["addEventListener", functionType([STRING, DYNAMIC, DYNAMIC], VOID, 2)],
          ["removeEventListener", functionType([STRING, DYNAMIC, DYNAMIC], VOID, 2)],
          ["appendChild", functionType([DYNAMIC], VOID)],
          ["focus", functionType([], VOID)],
          ["click", functionType([], VOID)],
          ["querySelector", functionType([STRING], DYNAMIC, 1)],
          ["querySelectorAll", functionType([STRING], arrayType(DYNAMIC), 1)],
          ["prepend", functionType([DYNAMIC], VOID, 0)],
          ["remove", functionType([], VOID, 0)],
          ["setAttribute", functionType([STRING, STRING], VOID, 2)],
          ["getAttribute", functionType([STRING], DYNAMIC, 1)],
          ["closest", functionType([STRING], DYNAMIC, 1)],
          ["parentElement", DYNAMIC],
          ["style", DYNAMIC],
          ["classList", DYNAMIC],
        ]),
      );
    case "Array":
      return arrayType(DYNAMIC);
    case "RegExp":
    case "URL":
      return DYNAMIC;
    default:
      return undefined;
  }
}

const STRING_METHOD_NAMES: readonly string[] = [
  "downcase",
  "upcase",
  "include?",
  "includes",
  "contains",
  "empty?",
  "isEmpty",
  "trim",
  "strip",
  "lower",
  "upper",
  "trimStart",
  "trimEnd",
  "toLowerCase",
  "toUpperCase",
  "replace",
  "replaceAll",
  "split",
  "startsWith",
  "endsWith",
  "substring",
  "reverse",
  "first",
  "last",
  "size",
  "count",
  "len",
  "length",
];

const ARRAY_METHOD_NAMES: readonly string[] = [
  "include?",
  "includes",
  "contains",
  "empty?",
  "isEmpty",
  "join",
  "push",
  "append",
  "pop",
  "shift",
  "unshift",
  "slice",
  "concat",
  "first",
  "last",
  "uniq",
  "compact",
  "reverse",
  "shuffle",
  "sample",
  "tally",
  "sum",
  "min",
  "max",
  "average",
  "flatten",
  "size",
  "count",
  "len",
  "length",
  ...SORT_NAMES,
];

const STRING_ZERO_ARG_NAMES = new Set<string>([
  "downcase",
  "upcase",
  "trim",
  "strip",
  "lower",
  "upper",
  "trimStart",
  "trimEnd",
  "toLowerCase",
  "toUpperCase",
  "empty?",
  "isEmpty",
  "reverse",
  "first",
  "last",
  "size",
  "count",
  "len",
]);

const ARRAY_ZERO_ARG_NAMES = new Set<string>([
  "empty?",
  "isEmpty",
  "first",
  "last",
  "uniq",
  "compact",
  "reverse",
  "shuffle",
  "sample",
  "tally",
  "sum",
  "min",
  "max",
  "average",
  "flatten",
  "size",
  "count",
  "len",
  ...SORT_NAMES,
]);

function isStringAliasName(name: string): name is StringAliasName {
  return STRING_METHOD_NAMES.includes(name);
}

function isArrayAliasName(name: string): name is ArrayAliasName {
  return ARRAY_METHOD_NAMES.includes(name);
}

function isSortName(name: string): name is SortName {
  return (SORT_NAMES as readonly string[]).includes(name);
}

function isNumericSortName(name: string): name is SortName {
  return (NUMERIC_SORT_NAMES as readonly string[]).includes(name);
}

interface VariableSymbol {
  kind: "variable";
  name: string;
  type: Type;
  mutable: boolean;
  immutableReason?: "const" | "parameter" | "loop" | "import";
  /** Async callable identity when this binding holds a function value. */
  asyncCallable?: AsyncCallable;
}

interface CallableSignature {
  params: Type[];
  minArgs: number;
  returnType: Type;
  paramNames?: string[];
  rest?: boolean;
}

interface FunctionSymbol {
  kind: "function";
  name: string;
  params: Type[];
  minArgs: number;
  paramNames?: string[];
  rest?: boolean;
  /** Undefined while the return type of an unannotated function is being inferred. */
  returnType: Type | undefined;
  builtin?: BuiltinName;
  declaration?: FunctionDeclaration;
  isAsync?: boolean;
  asyncCallable?: AsyncCallable;
}

interface ClassSymbol {
  kind: "class";
  name: string;
  info: ClassInfo;
}

interface NamespaceSymbol {
  kind: "namespace";
  name: string;
  exports: ModuleExports;
}

type Symbol = VariableSymbol | FunctionSymbol | ClassSymbol | NamespaceSymbol;

class Scope {
  readonly symbols = new Map<string, Symbol>();

  constructor(readonly parent?: Scope) {}

  lookup(name: string): Symbol | undefined {
    let scope: Scope | undefined = this;
    while (scope) {
      const symbol = scope.symbols.get(name);
      if (symbol) return symbol;
      scope = scope.parent;
    }
    return undefined;
  }

  hasCurrent(name: string): boolean {
    return this.symbols.has(name);
  }

  allNames(): string[] {
    const names: string[] = [];
    let scope: Scope | undefined = this;
    while (scope) {
      for (const name of scope.symbols.keys()) names.push(name);
      scope = scope.parent;
    }
    return names;
  }

  define(symbol: Symbol): void {
    this.symbols.set(symbol.name, symbol);
  }
}

interface FieldInfo {
  name: string;
  type: Type;
  mutable: boolean;
  declaration?: FieldDeclaration;
  parameter?: Parameter;
  owner: ClassInfo;
  visibility: "public" | "private" | "protected" | "internal";
  asyncCallable?: AsyncCallable;
}

interface AsyncCallable {
  isAsync: boolean;
  callees: AsyncCallable[];
}

interface MethodInfo {
  name: string;
  signature: CallableSignature;
  declaration: MethodDeclaration;
  owner: ClassInfo;
  visibility: "public" | "private" | "protected" | "internal";
  asyncCallable?: AsyncCallable;
}

interface ConstructorInfo {
  signature: CallableSignature;
  declaration: ConstructorDeclaration;
  owner: ClassInfo;
  visibility: "public" | "private" | "protected" | "internal";
}

export interface ClassInfo {
  name: string;
  id: string;
  declaration: ClassDeclaration;
  base?: ClassInfo;
  instanceType: InstanceType;
  fields: Map<string, FieldInfo>;
  methods: Map<string, MethodInfo>;
  staticFields: Map<string, FieldInfo>;
  staticMethods: Map<string, MethodInfo>;
  constructorInfo?: ConstructorInfo;
  analyzed: boolean;
  analyzing: boolean;
}

type CallableKind = "function" | "method" | "constructor" | "arrow" | "anonymous";

interface CallableContext {
  kind: CallableKind;
  name: string;
  className?: string;
  explicitReturnType?: Type;
  inferredReturnTypes: Type[];
  sawBareReturn: boolean;
  asyncCallable?: AsyncCallable;
}

type ThisContextKind = "method" | "constructor" | "field";

interface ThisContext {
  classInfo: ClassInfo;
  kind: ThisContextKind;
  allowedSuperCall?: CallExpression;
  isStatic?: boolean;
}

interface AssignmentTargetInfo {
  type: Type;
  mutable: boolean;
  immutableMessage?: string;
  label: string;
}

const INT_MAX_BIGINT = 2_147_483_647n;
const LONG_MAX_BIGINT = 9_223_372_036_854_775_807n;
const INT_MAX = 2_147_483_647;
const LONG_MAX = 9_223_372_036_854_775_807;

function createBuiltinScope(): Scope {
  const scope = new Scope();
  for (const name of ["trace", "puts", "print", "println", "echo", "say"] as const) {
    scope.define({
      kind: "function",
      name,
      params: [],
      minArgs: 0,
      returnType: VOID,
      builtin: name,
    });
  }
  for (const name of ["sleep", "wait"] as const) {
    scope.define({
      kind: "function",
      name,
      params: [DOUBLE],
      minArgs: 1,
      returnType: VOID,
      builtin: name,
    });
  }
  // v1.8.0 ELIW / stdlib globals
  const addFn = (name: BuiltinName, params: Type[], returnType: Type, minArgs = params.length) => {
    scope.define({ kind: "function", name, params, minArgs, returnType, builtin: name });
  };
  addFn("seq", [DOUBLE, DOUBLE, DOUBLE], arrayType(DOUBLE), 2);
  addFn("til", [INT], arrayType(INT), 1);
  addFn("avg", [arrayType(DOUBLE)], DOUBLE, 1);
  addFn("med", [arrayType(DOUBLE)], DOUBLE, 1);
  addFn("dev", [arrayType(DOUBLE)], DOUBLE, 1);
  addFn("prd", [arrayType(DOUBLE)], DOUBLE, 1);
  addFn("distinct", [arrayType(DYNAMIC)], arrayType(DYNAMIC), 1);
  addFn("show", [DYNAMIC], DYNAMIC, 1);
  addFn("probe", [DYNAMIC], DYNAMIC, 1);
  addFn("rejoin", [arrayType(DYNAMIC)], STRING, 1);
  addFn("either", [BOOL, DYNAMIC, DYNAMIC], DYNAMIC, 3);
  addFn("require", [BOOL, STRING], VOID, 1);
  addFn("ensure", [BOOL, STRING], VOID, 1);
  addFn("invariant", [BOOL, STRING], VOID, 1);
  addFn("dump", [DYNAMIC], DYNAMIC, 1);
  addFn("measure", [DOUBLE], INT, 0);
  addFn("Fact", [BOOL, STRING], VOID, 1);
  addFn("Message", [DYNAMIC], VOID, 1);
  // DOM selector shorthands
  scope.define({
    kind: "function",
    name: "$",
    params: [STRING],
    minArgs: 1,
    returnType: nullableType(instanceType("HTMLElement")),
    builtin: "$",
  });
  scope.define({
    kind: "function",
    name: "$$",
    params: [STRING],
    minArgs: 1,
    returnType: arrayType(instanceType("HTMLElement")),
    builtin: "$$",
  });
  // membership helpers (internal)
  scope.define({ kind: "function", name: "__in", params: [DYNAMIC, DYNAMIC], minArgs: 2, returnType: BOOL, builtin: "show" as any });
  scope.define({ kind: "function", name: "__not_in", params: [DYNAMIC, DYNAMIC], minArgs: 2, returnType: BOOL, builtin: "show" as any });
  // Uppercase Speedcode math aliases
  for (const [name, alias] of [["SQRT","sqrt"],["SIN","sin"],["COS","cos"],["EXP","exp"],["LOG","log"],["ABS","abs"]] as const) {
    scope.define({ kind: "variable", name, type: DYNAMIC, mutable: false, immutableReason: "const" });
  }
  scope.define({ kind: "variable", name: "System", type: DYNAMIC, mutable: false, immutableReason: "const" });
  for (const name of BROWSER_GLOBAL_NAMES) {
    scope.define({
      kind: "variable",
      name,
      type: DYNAMIC,
      mutable: false,
      immutableReason: "const",
    });
  }
  return scope;
}

function numericLiteralOf(expr: Expression | undefined): NumericLiteralValue | undefined {
  if (!expr) return undefined;
  if (expr.kind === "NumberLiteral") {
    return { value: expr.value, isFloat: expr.isFloat };
  }
  if (
    expr.kind === "UnaryExpression" &&
    (expr.operator === "-" || expr.operator === "+")
  ) {
    const inner = numericLiteralOf(expr.operand);
    if (!inner) return undefined;
    return {
      value: expr.operator === "-" ? -inner.value : inner.value,
      isFloat: inner.isFloat,
    };
  }
  return undefined;
}

function statementDefinitelyReturns(statement: Statement): boolean {
  if (statement.kind === "Return" || statement.kind === "Throw") return true;
  if (statement.kind === "Block") return blockDefinitelyReturns(statement);
  if (statement.kind === "While") {
    const infinite =
      statement.loop === true ||
      (statement.test.kind === "BooleanLiteral" && statement.test.value === true);
    return infinite && blockDefinitelyReturns(statement.body);
  }
  if (statement.kind === "If") {
    return (
      statement.alternate !== undefined &&
      blockDefinitelyReturns(statement.consequent) &&
      blockDefinitelyReturns(statement.alternate)
    );
  }
  if (statement.kind === "Try") {
    const tryReturns = blockDefinitelyReturns(statement.block);
    const catchReturns = statement.catchClause
      ? blockDefinitelyReturns(statement.catchClause.body)
      : false;
    const finallyReturns = statement.finallyBlock
      ? blockDefinitelyReturns(statement.finallyBlock)
      : false;
    if (finallyReturns) return true;
    if (statement.catchClause) return tryReturns && catchReturns;
    return tryReturns;
  }
  return false;
}

function blockDefinitelyReturns(block: BlockStatement): boolean {
  const last = block.statements[block.statements.length - 1];
  return last ? statementDefinitelyReturns(last) : false;
}

function assignmentBinaryOperator(operator: string): string {
  return operator.slice(0, -1);
}

function isIntegerPrimitiveName(type: Type, names: readonly string[]): boolean {
  return type.kind === "primitive" && names.includes(type.name);
}

function isArrayHelperName(name: string): name is CollectionHelperName {
  return (
    name === "each" ||
    name === "forEach" ||
    name === "map" ||
    name === "collect" ||
    name === "select" ||
    name === "filter"
  );
}

function paramNamesOf(params: Parameter[]): string[] {
  return params.map((param) => param.name);
}

function normalizeVisibility(v: "public" | "private" | "protected" | "internal" | undefined): "public" | "private" | "protected" | "internal" {
  return v ?? "public";
}

function expressionLabel(expr: Expression): string {
  switch (expr.kind) {
    case "Identifier":
      return expr.name;
    case "ThisExpression":
      return "this";
    case "MemberExpression":
      return `${expressionLabel(expr.object)}.${expr.property}`;
    case "IndexExpression":
      return `${expressionLabel(expr.object)}[...]`;
    default:
      return "<expression>";
  }
}

export class TypeChecker {
  private readonly file: string;
  private readonly info: SemanticInfo = {
    expressionTypes: new Map(),
    bindingTypes: new Map(),
    parameterTypes: new Map(),
    fieldTypes: new Map(),
    callTargets: new Map(),
    memberTargets: new Map(),
    functionReturnTypes: new Map(),
    warnings: [],
    asyncFunctions: new Set(),
    asyncCalls: new Set(),
    explicitFixedWidth: new Set(),
  };
  private readonly asyncCallables: AsyncCallable[] = [];
  private readonly asyncByNode = new Map<AsyncFunctionNode, AsyncCallable>();
  private readonly asyncByFunctionTypes: Array<{
    type: FunctionType;
    callable: AsyncCallable;
  }> = [];
  private readonly asyncCallTargets = new Map<CallExpression, AsyncCallable>();
  private readonly diagnostics: Diagnostic[] = [];
  private readonly functionStack: CallableContext[] = [];
  private readonly thisStack: Array<ThisContext | undefined> = [];
  private loopDepth = 0;
  private globalScope!: Scope;
  /** Local class declarations and imported classes keyed by module-qualified id. */
  private readonly classes = new Map<string, ClassInfo>();
  /** Classes visible by unqualified type name within this module. */
  private readonly classByBindingName = new Map<string, ClassInfo>();
  private readonly classInfoByDeclaration = new Map<ClassDeclaration, ClassInfo>();
  private readonly structInfoByDeclaration = new Map<StructDeclaration, ClassInfo>();
  private readonly handledTopLevelAmbients = new Set<Statement>();
  private readonly enums = new Map<string, { name: string; variants: Array<{ name: string; fields: Parameter[] }> }>();
  private readonly interfaces = new Map<string, { name: string; type: InterfaceType; decl: any }>();
  private readonly pendingUnreachable: Array<{ location: SourceLocation; message: string }> = [];
  private programBody: Statement[] = [];

  constructor(file = "<input>") {
    this.file = file;
  }

  check(
    program: { body: Statement[] },
    imports: ResolvedModuleImports = new Map(),
    ambientPrelude: Statement[] = [],
  ): SemanticInfo {
    this.programBody = program.body;
    this.globalScope = new Scope(createBuiltinScope());
    // Ambient .d.trag prelude (types for external/npm packages).
    this.prepareTopLevelAmbients(ambientPrelude, this.globalScope);
    // Also register ambient classes/functions from prelude as classes? handled by prepareTopLevelAmbients.
    this.prepareImports(program.body, imports, this.globalScope);
    this.prepareEnums(program.body, this.globalScope);
    this.prepareInterfaces(program.body, this.globalScope);
    this.prepareClasses(program.body, this.globalScope);
    this.prepareTopLevelAmbients(program.body, this.globalScope);

    for (const statement of program.body) {
      if (statement.kind === "ClassDeclaration") {
        this.checkTopLevelClassStatement(statement, this.globalScope);
      } else if (statement.kind === "ImportDeclaration") {
        continue;
      } else if (
        (statement.kind === "AmbientDeclaration" ||
          statement.kind === "AmbientFunctionDeclaration" ||
          statement.kind === "AmbientClassDeclaration") &&
        this.handledTopLevelAmbients.has(statement)
      ) {
        continue;
      } else {
        this.checkStatement(statement, this.globalScope);
      }
    }

    this.finalizeAsyncAnalysis();
    this.collectStaticWarnings(program.body);

    for (const unreachable of this.pendingUnreachable) {
      this.addError(unreachable.location, unreachable.message);
    }

    if (this.diagnostics.length > 0) {
      throw new CompileError(this.diagnostics);
    }

    return this.info;
  }

  classRegistry(): ReadonlyMap<string, ClassInfo> {
    return this.classes;
  }

  collectExports(): ModuleExports {
    const exports: ModuleExports = new Map();
    for (const statement of this.programBody) {
      if (
        statement.kind !== "VarDecl" &&
        statement.kind !== "FunctionDeclaration" &&
        statement.kind !== "ClassDeclaration" &&
        statement.kind !== "StructDeclaration"
      ) {
        continue;
      }
      if (!statement.exported) continue;

      if (statement.kind === "VarDecl") {
        for (const binding of statement.bindings) {
          const symbol = this.globalScope.lookup(binding.name);
          if (symbol?.kind === "variable") {
            exports.set(binding.name, {
              kind: "variable",
              name: binding.name,
              type: symbol.type,
              ...(symbol.asyncCallable?.isAsync ? { isAsync: true } : {}),
            });
          }
        }
      } else if (statement.kind === "FunctionDeclaration") {
        const symbol = this.globalScope.lookup(statement.name);
        if (symbol?.kind === "function" && symbol.returnType !== undefined) {
          exports.set(statement.name, {
            kind: "function",
            name: statement.name,
            params: symbol.params,
            minArgs: symbol.minArgs,
            returnType: symbol.returnType,
            paramNames: paramNamesOf(statement.params),
            rest: symbol.rest,
            isAsync: this.info.asyncFunctions.has(statement),
          });
        }
      } else if (statement.kind === "ClassDeclaration") {
        const info = this.classInfoByDeclaration.get(statement);
        if (info) {
          exports.set(statement.name, { kind: "class", name: statement.name, info });
        }
      } else if (statement.kind === "StructDeclaration") {
        const info = this.structInfoByDeclaration.get(statement);
        if (info) {
          exports.set(statement.name, { kind: "class", name: statement.name, info });
        }
      }
    }
    return exports;
  }

  private prepareInterfaces(body: Statement[], scope: Scope): void {
    // Pass 1: register names so they resolve.
    for (const statement of body as any[]) {
      if (statement.kind !== "InterfaceDeclaration") continue;
      const name = statement.name as string;
      if (!this.interfaces.has(name)) {
        this.interfaces.set(name, { name, type: interfaceType(name, new Map(), `iface:${name}`), decl: statement });
      }
    }
    // Pass 2: resolve members (classes/enums may not be fully ready, but names resolve).
    for (const statement of body as any[]) {
      if (statement.kind !== "InterfaceDeclaration") continue;
      const name = statement.name as string;
      const members = new Map<string, any>();
      const rawMembers = (statement.members ?? statement.methods ?? []) as any[];
      for (const m of rawMembers) {
        if (m.kind === "InterfaceField") {
          const t = m.typeAnnotation ? this.resolveTypeNode(m.typeAnnotation, "value") : DYNAMIC;
          members.set(m.name, { name: m.name, type: t });
        } else if (m.kind === "InterfaceMethodSignature") {
          const params = (m.params ?? []).map((p: any) => p.typeAnnotation ? this.resolveTypeNode(p.typeAnnotation, "value") : DYNAMIC);
          const ret = m.returnType ? this.resolveTypeNode(m.returnType, "return") : VOID;
          const minArgs = (m.params ?? []).filter((p:any)=>!p.rest && !p.defaultValue).length;
          members.set(m.name, { name: m.name, type: functionType(params, ret, minArgs, (m.params??[]).some((p:any)=>p.rest)) });
        }
      }
      const t = interfaceType(name, members, `iface:${name}`);
      this.interfaces.set(name, { name, type: t, decl: statement });
    }
  }

  private prepareEnums(body: Statement[], scope: Scope): void {
    for (const statement of body) {
      if (statement.kind !== "EnumDeclaration") continue;
      const name = statement.name;
      this.enums.set(name, {
        name,
        variants: statement.variants.map((variant) => ({
          name: variant.name,
          fields: variant.fields,
        })),
      });
      if (!scope.hasCurrent(name)) {
        scope.define({
          kind: "variable",
          name,
          type: DYNAMIC,
          mutable: false,
          immutableReason: "const",
        });
      }
    }
  }

  private prepareImports(
    body: Statement[],
    imports: ResolvedModuleImports,
    scope: Scope,
  ): void {
    for (const statement of body) {
      if (statement.kind !== "ImportDeclaration") continue;
      const moduleInterface = imports.get(statement);
      if (!moduleInterface) {
        this.addError(statement.specifierSpan.start, `Module '${statement.specifier}' was not resolved`);
        continue;
      }
      const moduleExports = moduleInterface.exports;

      // Make metadata for every class in the dependency available by id so
      // methods returning non-imported helper classes still type-check.
      for (const [id, info] of moduleInterface.classes) {
        if (!this.classes.has(id)) this.classes.set(id, info);
      }

      for (const binding of statement.bindings) {
        if (scope.hasCurrent(binding.local)) {
          this.addError(binding.span.start, `Cannot redeclare '${binding.local}' in the same scope`);
          continue;
        }

        if (moduleInterface.external) {
          // External packages / Node built-ins: bind as dynamic.
          scope.define({
            kind: "variable",
            name: binding.local,
            type: DYNAMIC,
            mutable: false,
            immutableReason: "import",
          });
          continue;
        }

        if (binding.kind === "namespace") {
          scope.define({
            kind: "namespace",
            name: binding.local,
            exports: moduleExports,
          });
          continue;
        }

        const importedName = binding.kind === "default" ? "default" : binding.imported;
        const exported = moduleExports.get(importedName);
        if (!exported) {
          this.addError(
            binding.span.start,
            `Module '${statement.specifier}' does not export '${importedName}'${suggestionSuffix(importedName, moduleExports.keys())}`,
          );
          continue;
        }

        if (exported.kind === "variable") {
          const importedCallable: AsyncCallable | undefined = exported.isAsync
            ? { isAsync: true, callees: [] }
            : undefined;
          if (importedCallable) this.asyncCallables.push(importedCallable);
          scope.define({
            kind: "variable",
            name: binding.local,
            type: exported.type,
            mutable: false,
            immutableReason: "import",
            asyncCallable: importedCallable,
          });
        } else if (exported.kind === "function") {
          const importedCallable: AsyncCallable = {
            isAsync: Boolean(exported.isAsync),
            callees: [],
          };
          if (importedCallable.isAsync) this.asyncCallables.push(importedCallable);
          scope.define({
            kind: "function",
            name: binding.local,
            params: exported.params,
            minArgs: exported.minArgs,
            paramNames: exported.paramNames,
            rest: exported.rest,
            returnType: exported.returnType,
            isAsync: exported.isAsync,
            asyncCallable: importedCallable,
          });
        } else {
          this.registerImportedClass(binding.local, exported.info);
          scope.define({
            kind: "class",
            name: binding.local,
            info: exported.info,
          });
        }
      }
    }
  }

  private registerImportedClass(localName: string, info: ClassInfo): void {
    if (!this.classes.has(info.id)) {
      this.classes.set(info.id, info);
    }
    this.classByBindingName.set(localName, info);
  }

  // -------------------------------------------------------------------------
  // Diagnostics, contexts and scopes
  // -------------------------------------------------------------------------

  private addError(location: SourceLocation, message: string): void {
    this.diagnostics.push({
      file: this.file,
      line: location.line,
      column: location.column,
      message,
      phase: "type",
    });
  }

  private currentFunction(): CallableContext | undefined {
    return this.functionStack[this.functionStack.length - 1];
  }

  private currentThisContext(): ThisContext | undefined {
    return this.thisStack[this.thisStack.length - 1];
  }

  private prepareTopLevelAmbients(body: Statement[], globalScope: Scope): void {
    for (const statement of body) {
      if (
        statement.kind !== "AmbientDeclaration" &&
        statement.kind !== "AmbientFunctionDeclaration" &&
        statement.kind !== "AmbientClassDeclaration"
      ) continue;
      this.handledTopLevelAmbients.add(statement);
      if (statement.kind === "AmbientDeclaration") {
        this.checkAmbientDeclaration(statement, globalScope);
      } else if (statement.kind === "AmbientFunctionDeclaration") {
        this.checkAmbientFunctionDeclaration(statement, globalScope);
      } else {
        this.checkAmbientClassDeclaration(statement, globalScope);
      }
    }
  }

  private checkAmbientDeclaration(statement: Statement & { kind: "AmbientDeclaration" }, scope: Scope): void {
    for (const binding of statement.bindings) {
      const type = binding.typeAnnotation
        ? this.resolveTypeNode(binding.typeAnnotation, "value")
        : DYNAMIC;
      if (scope.hasCurrent(binding.name)) {
        const existing = scope.lookup(binding.name);
        // Idempotent for already-registered ambient globals/built-ins.
        if (
          existing?.kind === "variable" &&
          (BROWSER_GLOBAL_NAMES as readonly string[]).includes(binding.name)
        ) {
          // Keep existing binding (pre-registered global may have richer type).
          continue;
        }
        this.addError(binding.span.start, `Cannot redeclare '${binding.name}' in the same scope`);
        continue;
      }
      scope.define({
        kind: "variable",
        name: binding.name,
        type,
        mutable: statement.declarationKind === "var",
        immutableReason: statement.declarationKind === "const" ? "const" : undefined,
      });
    }
  }

  private checkAmbientFunctionDeclaration(statement: Statement & { kind: "AmbientFunctionDeclaration" }, scope: Scope): void {
    if (scope.hasCurrent(statement.name)) return;
    const params = statement.params.map((p) => (p.typeAnnotation ? this.resolveTypeNode(p.typeAnnotation, "value") : DYNAMIC));
    const returnType = statement.returnType ? this.resolveTypeNode(statement.returnType, "return") : DYNAMIC;
    const minArgs = statement.params.filter((p) => !p.defaultValue && !p.rest).length;
    scope.define({
      kind: "function",
      name: statement.name,
      params,
      minArgs,
      paramNames: paramNamesOf(statement.params),
      rest: statement.params.some((p) => p.rest),
      returnType,
      isAsync: false,
    } as any);
  }

  private checkAmbientClassDeclaration(statement: Statement & { kind: "AmbientClassDeclaration" }, scope: Scope): void {
    if (scope.hasCurrent(statement.name)) return;
    const id = `${this.file}#ambient#${statement.name}`;
    const info: ClassInfo = {
      name: statement.name,
      id,
      declaration: {
        kind: "ClassDeclaration",
        name: statement.name,
        superClass: statement.superClass,
        superClassSpan: statement.superClassSpan,
        typeParams: statement.typeParams,
        members: [],
        span: statement.span,
      } as any,
      instanceType: instanceType(statement.name, undefined, id),
      fields: new Map(),
      methods: new Map(),
      staticFields: new Map(),
      staticMethods: new Map(),
      analyzed: true,
      analyzing: false,
    };
    this.classes.set(id, info);
    this.classByBindingName.set(statement.name, info);
    scope.define({ kind: "class", name: statement.name, info });

    for (const member of statement.members) {
      if (member.kind === "AmbientClassField") {
        const type = member.typeAnnotation ? this.resolveTypeNode(member.typeAnnotation, "value") : DYNAMIC;
        const fieldInfo: FieldInfo = {
          name: member.name,
          type,
          mutable: true,
          declaration: { kind: "FieldDeclaration", name: member.name, declarationKind: "var", typeAnnotation: member.typeAnnotation, span: member.span } as any,
          owner: info,
          visibility: "public",
        };
        if (member.static) info.staticFields.set(member.name, fieldInfo);
        else info.fields.set(member.name, fieldInfo);
      } else if (member.kind === "AmbientMethodSignature") {
        const params = member.params.map((p) => (p.typeAnnotation ? this.resolveTypeNode(p.typeAnnotation, "value") : DYNAMIC));
        const returnType = member.returnType ? this.resolveTypeNode(member.returnType, "return") : DYNAMIC;
        const minArgs = member.params.filter((p) => !p.defaultValue && !p.rest).length;
        const sig: CallableSignature = { params, minArgs, returnType, paramNames: paramNamesOf(member.params as any), rest: member.params.some((p) => p.rest) };
        const methodInfo: MethodInfo = {
          name: member.name,
          signature: sig,
          declaration: { kind: "MethodDeclaration", name: member.name, params: member.params, returnType: member.returnType, body: { kind: "Block", statements: [], span: member.span }, static: member.static, span: member.span } as any,
          owner: info,
          visibility: "public",
        };
        if (member.static) info.staticMethods.set(member.name, methodInfo);
        else info.methods.set(member.name, methodInfo);
      } else if (member.kind === "AmbientConstructorSignature") {
        const params = member.params.map((p) => (p.typeAnnotation ? this.resolveTypeNode(p.typeAnnotation, "value") : DYNAMIC));
        const minArgs = member.params.filter((p) => !p.defaultValue && !p.rest).length;
        info.constructorInfo = {
          signature: { params, minArgs, returnType: VOID, paramNames: paramNamesOf(member.params as any), rest: member.params.some((p) => p.rest) },
          declaration: { kind: "ConstructorDeclaration", params: member.params, body: { kind: "Block", statements: [], span: member.span }, span: member.span } as any,
          owner: info,
          visibility: "public",
        };
      }
    }
  }

  // -------------------------------------------------------------------------
  // Class preparation (two-pass so classes may reference each other)
  // -------------------------------------------------------------------------

  private syntheticStructClass(
    statement: StructDeclaration,
    impls: ImplDeclaration[],
  ): ClassDeclaration {
    const members: ClassDeclaration["members"] = [];
    const params: Parameter[] = [];
    for (const field of statement.fields) {
      members.push({
        kind: "FieldDeclaration",
        name: field.name,
        declarationKind: "var",
        typeAnnotation: field.typeAnnotation,
        visibility: "public",
        span: field.span,
      });
      params.push({
        name: field.name,
        typeAnnotation: field.typeAnnotation,
        span: field.span,
      });
    }
    if (params.length > 0) {
      members.push({
        kind: "ConstructorDeclaration",
        params,
        body: { kind: "Block", statements: [], span: statement.span },
        visibility: "public",
        span: statement.span,
      });
    }
    for (const impl of impls) {
      for (const method of impl.methods) members.push(method);
    }
    return {
      kind: "ClassDeclaration",
      name: statement.name,
      typeParams: statement.typeParams,
      members,
      exported: statement.exported,
      span: statement.span,
    };
  }

  private prepareClasses(body: Statement[], globalScope: Scope): void {
    const implsByTarget = new Map<string, ImplDeclaration[]>();
    for (const statement of body) {
      if (statement.kind !== "ImplDeclaration") continue;
      const list = implsByTarget.get(statement.name) ?? [];
      list.push(statement);
      implsByTarget.set(statement.name, list);
    }

    for (const statement of body) {
      let declaration: ClassDeclaration;
      let structDeclaration: StructDeclaration | undefined;
      if (statement.kind === "ClassDeclaration") {
        declaration = statement;
      } else if (statement.kind === "StructDeclaration") {
        structDeclaration = statement;
        declaration = this.syntheticStructClass(
          statement,
          implsByTarget.get(statement.name) ?? [],
        );
      } else {
        continue;
      }
      const name = declaration.name;
      if (globalScope.hasCurrent(name)) {
        this.addError(declaration.span.start, `Cannot redeclare '${name}' in the same scope`);
        continue;
      }
      const id = `${this.file}#${name}`;
      const info: ClassInfo = {
        name,
        id,
        declaration,
        instanceType: instanceType(name, undefined, id),
        fields: new Map(),
        methods: new Map(),
        staticFields: new Map(),
        staticMethods: new Map(),
        analyzed: false,
        analyzing: false,
      };
      this.classes.set(id, info);
      this.classByBindingName.set(name, info);
      this.classInfoByDeclaration.set(declaration, info);
      if (structDeclaration) this.structInfoByDeclaration.set(structDeclaration, info);
      globalScope.define({ kind: "class", name, info });
    }

    const localClasses = [...this.classInfoByDeclaration.values()];

    // Resolve direct superclass names.
    for (const info of localClasses) {
      const superName = info.declaration.superClass;
      if (!superName) continue;
      const location =
        info.declaration.superClassSpan?.start ?? info.declaration.span.start;
      const base = this.classByBindingName.get(superName);
      if (!base) {
        this.addError(
          location,
          `Unknown superclass '${superName}'${suggestionSuffix(superName, this.classByBindingName.keys())}`,
        );
        continue;
      }
      if (base === info) {
        this.addError(location, `Class '${info.name}' cannot extend itself`);
        continue;
      }
      info.base = base;
    }

    // Clear cyclic base links.
    for (const info of localClasses) {
      let current = info.base;
      let cyclic = false;
      while (current) {
        if (current === info) {
          cyclic = true;
          break;
        }
        current = current.base;
      }
      if (cyclic) {
        const location =
          info.declaration.superClassSpan?.start ?? info.declaration.span.start;
        this.addError(location, `Cyclic inheritance involving '${info.name}'`);
        info.base = undefined;
      }
    }

    // Materialize instance types with resolved ancestor chains.
    for (const info of localClasses) {
      info.instanceType = this.buildInstanceType(info);
    }

    // Build field/method/constructor metadata and parameter signatures.
    for (const info of localClasses) {
      this.prepareClassMembers(info);
    }

    // Detect fields that conflict with inherited fields.
    for (const info of localClasses) {
      for (const fieldName of info.fields.keys()) {
        let base = info.base;
        while (base) {
          if (base.fields.has(fieldName)) {
            this.addError(
              info.declaration.span.start,
              `Field '${fieldName}' in class '${info.name}' conflicts with a field in base class '${base.name}'`,
            );
            break;
          }
          base = base.base;
        }
      }
    }
  }

  private buildInstanceType(info: ClassInfo): InstanceType {
    const base = info.base ? this.buildInstanceType(info.base) : undefined;
    return instanceType(info.name, base, info.id);
  }

  private simpleDefaultType(expr: Expression): Type {
    switch (expr.kind) {
      case "NumberLiteral": {
        if (expr.isFloat) return DOUBLE;
        try {
          const value = BigInt(expr.raw);
          if (value > LONG_MAX_BIGINT) return DYNAMIC;
          return value <= INT_MAX_BIGINT ? INT : LONG;
        } catch {
          return DYNAMIC;
        }
      }
      case "StringLiteral":
      case "InterpolatedString":
        return STRING;
      case "BooleanLiteral":
        return BOOL;
      case "NullLiteral":
        return NULL;
      case "ArrayLiteral":
        return arrayType(DYNAMIC);
      case "ObjectLiteral": {
        const fields = new Map<string, Type>();
        for (const property of expr.properties as any[]) {
          if (property.kind === "spread") continue;
          fields.set(property.key, this.simpleDefaultType(property.value));
        }
        return objectType(fields);
      }
      case "FunctionExpression":
        return functionType(
          expr.params.map(() => DYNAMIC),
          DYNAMIC,
          this.minArgsOf(expr.params),
        );
      case "UnaryExpression":
        if (expr.operator === "+" || expr.operator === "-") {
          return this.simpleDefaultType(expr.operand);
        }
        return DYNAMIC;
      default:
        return DYNAMIC;
    }
  }

  private minArgsOf(params: Parameter[]): number {
    let minArgs = 0;
    for (let i = 0; i < params.length; i++) {
      const param = params[i]!;
      if (param.rest) continue;
      if (!param.defaultValue) minArgs = i + 1;
    }
    return minArgs;
  }

  private prepareClassMembers(info: ClassInfo): void {
    for (const member of info.declaration.members) {
      switch (member.kind) {
        case "AccessorDeclaration": {
          const isStatic = !!(member as any).static;
          const fieldMap = isStatic ? info.staticFields : info.fields;
          const methodMap = isStatic ? info.staticMethods : info.methods;
          const acc = member as any;
          const name = acc.name as string;
          if (acc.accessor === "get") {
            const ret = acc.returnType ? this.resolveTypeNode(acc.returnType, "return") : DYNAMIC;
            const existing = fieldMap.get(name);
            if (existing && (existing as any)._accessor) {
              // merge with setter
              (existing as any).type = ret;
              (existing as any)._hasGet = true;
              if (!(existing as any)._hasSet) existing.mutable = false;
            } else if (fieldMap.has(name)) {
              this.addError(member.span.start, `Duplicate field '${name}' in class '${info.name}'`);
            } else {
              fieldMap.set(name, { name, type: ret, mutable: false, declaration: member as any, owner: info, visibility: normalizeVisibility((member as any).visibility), _accessor: true, _hasGet: true, _hasSet: false } as any);
            }
          } else {
            // set
            const paramType = (acc.params && acc.params[0] && acc.params[0].typeAnnotation) ? this.resolveTypeNode(acc.params[0].typeAnnotation, "value") : DYNAMIC;
            const existing = fieldMap.get(name);
            if (existing && (existing as any)._accessor) {
              (existing as any)._hasSet = true;
              existing.mutable = true;
              // if no getter type, use setter param type
              if (!(existing as any)._hasGet) (existing as any).type = paramType;
            } else if (fieldMap.has(name)) {
              this.addError(member.span.start, `Duplicate field '${name}' in class '${info.name}'`);
            } else {
              fieldMap.set(name, { name, type: paramType, mutable: true, declaration: member as any, owner: info, visibility: normalizeVisibility((member as any).visibility), _accessor: true, _hasGet: false, _hasSet: true } as any);
            }
          }
          break;
        }
        case "FieldDeclaration": {
          const fieldMap = member.static ? info.staticFields : info.fields;
          const methodMap = member.static ? info.staticMethods : info.methods;
          if (fieldMap.has(member.name)) {
            this.addError(
              member.span.start,
              `Duplicate field '${member.name}' in class '${info.name}'`,
            );
            break;
          }
          if (methodMap.has(member.name)) {
            this.addError(
              member.span.start,
              `Class '${info.name}' already has a method named '${member.name}'`,
            );
          }
          let type: Type;
          if (member.typeAnnotation) {
            type = this.resolveTypeNode(member.typeAnnotation, "value");
          } else if (member.initializer) {
            type = this.simpleDefaultType(member.initializer);
          } else {
            type = DYNAMIC;
          }
          this.info.fieldTypes.set(member, type);
          if (member.declarationKind === "const" && !member.initializer) {
            this.addError(
              member.span.start,
              `Immutable field '${info.name}.${member.name}' requires an initializer or constructor parameter property`,
            );
          }
          fieldMap.set(member.name, {
            name: member.name,
            type,
            mutable: member.declarationKind === "var",
            declaration: member,
            owner: info,
            visibility: normalizeVisibility(member.visibility),
          });
          break;
        }

        case "MethodDeclaration": {
          const methodMap = member.static ? info.staticMethods : info.methods;
          const fieldMap = member.static ? info.staticFields : info.fields;
          if (methodMap.has(member.name)) {
            this.addError(
              member.span.start,
              `Duplicate method '${member.name}' in class '${info.name}'`,
            );
            break;
          }
          if (fieldMap.has(member.name)) {
            const existing: any = fieldMap.get(member.name);
            if (!existing || !(existing as any)._accessor) {
              this.addError(
                member.span.start,
                `Class '${info.name}' already has a field named '${member.name}'`,
              );
            }
          }
          const params = this.prepareParameterTypes(member.params);
          let returnType: Type = DYNAMIC;
          if (member.returnType) {
            returnType = this.resolveTypeNode(member.returnType, "return");
          }
          methodMap.set(member.name, {
            name: member.name,
            signature: {
              params,
              minArgs: this.minArgsOf(member.params),
              returnType,
              paramNames: paramNamesOf(member.params),
              rest: member.params.some((p) => p.rest),
            },
            declaration: member,
            owner: info,
            visibility: normalizeVisibility(member.visibility),
            asyncCallable: this.createAsyncCallable(Boolean(member.async), member),
          });
          break;
        }

        case "ConstructorDeclaration": {
          if (info.constructorInfo) {
            this.addError(
              member.span.start,
              `Class '${info.name}' has more than one constructor`,
            );
            break;
          }
          const params = this.prepareParameterTypes(member.params);
          if (member.returnType) {
            const returnType = this.resolveTypeNode(member.returnType, "return");
            if (returnType.kind !== "void" && returnType.kind !== "error") {
              this.addError(
                member.returnType.span.start,
                `Constructor return type must be 'void'`,
              );
            }
          }
          info.constructorInfo = {
            signature: {
              params,
              minArgs: this.minArgsOf(member.params),
              returnType: VOID,
              paramNames: paramNamesOf(member.params),
              rest: member.params.some((p) => p.rest),
            },
            declaration: member,
            owner: info,
            visibility: normalizeVisibility(member.visibility),
          };

          for (let i = 0; i < member.params.length; i++) {
            const param = member.params[i]!;
            if (!param.propertyKind) continue;
            if (info.fields.has(param.name)) {
              this.addError(
                param.span.start,
                `Duplicate field '${param.name}' in class '${info.name}'`,
              );
              continue;
            }
            info.fields.set(param.name, {
              name: param.name,
              type: params[i] ?? DYNAMIC,
              mutable: param.propertyKind === "var",
              parameter: param,
              owner: info,
              visibility: "public",
            });
          }
          break;
        }
      }
    }
  }

  private prepareParameterTypes(params: Parameter[]): Type[] {
    const types: Type[] = [];
    for (const param of params) {
      let type: Type;
      if (param.typeAnnotation) {
        type = this.resolveTypeNode(param.typeAnnotation, "value");
      } else if (param.defaultValue) {
        type = this.simpleDefaultType(param.defaultValue);
      } else {
        type = DYNAMIC;
      }
      if (param.rest) {
        const element = type.kind === "array" ? type.element : type;
        this.info.parameterTypes.set(param, arrayType(element));
        types.push(element);
      } else {
        this.info.parameterTypes.set(param, type);
        types.push(type);
      }
    }
    return types;
  }

  private checkTopLevelClassStatement(statement: ClassDeclaration, scope: Scope): void {
    const info = this.classInfoByDeclaration.get(statement);
    if (!info) return; // duplicate declaration already reported
    if (scope !== this.globalScope) {
      this.addError(statement.span.start, "Classes can only be declared at the top level");
      return;
    }
    this.checkClass(info, scope);
  }

  private checkClass(info: ClassInfo, scope: Scope): void {
    if (info.analyzed || info.analyzing) return;
    info.analyzing = true;

    if (info.base && !info.base.analyzed) {
      this.checkClass(info.base, scope);
    }

    for (const member of info.declaration.members) {
      switch (member.kind) {
        case "FieldDeclaration":
          this.checkFieldMember(info, member, scope);
          break;
        case "MethodDeclaration":
          this.checkMethodMember(info, member, scope);
          break;
        case "ConstructorDeclaration":
          this.checkConstructorMember(info, member, scope);
          break;
        case "AccessorDeclaration":
          this.checkAccessorMember(info, member as any, scope);
          break;
      }
    }

    // Implements conformance (structural)
    const implNames = (info.declaration as any).implementsNames as string[] | undefined;
    if (implNames && implNames.length > 0) {
      for (const ifaceName of implNames) {
        const iface = this.interfaces.get(ifaceName);
        if (!iface) {
          this.addError(info.declaration.span.start, `Unknown interface '${ifaceName}' in implements clause of '${info.name}'`);
          continue;
        }
        this.checkClassImplementsInterface(info, iface.type, info.declaration.span.start);
      }
    }

    // A derived class with no explicit constructor gets an implicit zero-arg
    // `super()`; reject it if the base constructor requires arguments.
    if (info.base && !info.constructorInfo) {
      const baseSig = this.constructorSignature(info.base);
      if (baseSig.minArgs > 0) {
        this.addError(
          info.declaration.span.start,
          `Class '${info.name}' has no constructor and base class '${info.base.name}' requires arguments to its constructor`,
        );
      }
    }

    info.analyzing = false;
    info.analyzed = true;
  }

  private classMemberType(info: ClassInfo, name: string): Type | undefined {
    let cur: ClassInfo | undefined = info;
    while (cur) {
      const m = cur.methods.get(name);
      if (m) return functionType(m.signature.params, m.signature.returnType, m.signature.minArgs, m.signature.rest);
      const f = cur.fields.get(name);
      if (f) return f.type;
      cur = cur.base;
    }
    return undefined;
  }

  private checkClassImplementsInterface(info: ClassInfo, iface: InterfaceType, at: SourceLocation): void {
    for (const [name, member] of iface.members) {
      const actual = this.classMemberType(info, name);
      if (!actual) {
        this.addError(at, `Class '${info.name}' does not implement interface '${iface.name}': missing member '${name}'`);
        continue;
      }
      if (!isAssignable(actual, member.type) && !isAssignable(member.type, actual)) {
        // be lenient for methods (return/param variance handled loosely), but flag obvious mismatches
        if (member.type.kind === 'function' && actual.kind === 'function') {
          // check return assignability and arity
          const want = member.type as FunctionType;
          const got = actual as FunctionType;
          if (got.minArgs > want.params.length) {
            this.addError(at, `Class '${info.name}' does not implement interface '${iface.name}': member '${name}' has incompatible signature`);
          }
          // allow return type dynamic/compatible
          if (want.returnType.kind !== 'void' && want.returnType.kind !== 'dynamic' && got.returnType.kind !== 'dynamic' && !isAssignable(got.returnType, want.returnType)) {
            this.addError(at, `Class '${info.name}' does not implement interface '${iface.name}': member '${name}' has incompatible return type '${typeToString(got.returnType)}' (expected '${typeToString(want.returnType)}')`);
          }
        } else if (!isAssignable(actual, member.type)) {
          this.addError(at, `Class '${info.name}' does not implement interface '${iface.name}': member '${name}' has type '${typeToString(actual)}' (expected '${typeToString(member.type)}')`);
        }
      }
    }
  }

  private isInterfaceCompatible(source: Type, target: InterfaceType): boolean {
    if (source.kind === 'dynamic' || source.kind === 'error') return true;
    if (source.kind === 'interface') {
      for (const [name, member] of target.members) {
        const got = source.members.get(name);
        if (!got) return false;
        if (!isAssignable(got.type, member.type) && !isAssignable(member.type, got.type)) return false;
      }
      return true;
    }
    if (source.kind === 'object') {
      for (const [name, member] of target.members) {
        const got = source.fields.get(name);
        if (!got) return false;
        if (!isAssignable(got, member.type)) return false;
      }
      return true;
    }
    if (source.kind === 'instance') {
      const classInfo = this.classes.get(source.id) ?? this.classByBindingName.get(source.name);
      if (!classInfo) return true; // unknown, be permissive
      for (const [name, member] of target.members) {
        const actual = this.classMemberType(classInfo, name);
        if (!actual) return false;
        if (member.type.kind === 'function' && actual.kind === 'function') {
          // loose method check
          continue;
        }
        if (!isAssignable(actual, member.type) && !(member.type.kind==='dynamic') && !(actual.kind==='dynamic')) {
          // allow number compat
          if (!(isNumeric(actual as any) && isNumeric(member.type as any))) return false;
        }
      }
      return true;
    }
    return false;
  }

  private checkFieldMember(info: ClassInfo, member: FieldDeclaration, scope: Scope): void {
    const field =
      info.fields.get(member.name) ?? info.staticFields.get(member.name);
    if (!field || field.declaration !== member) {
      if (member.initializer) this.checkValueExpression(member.initializer, scope);
      return;
    }

    this.thisStack.push({ classInfo: info, kind: "field", isStatic: member.static });

    if (member.initializer) {
      if (member.typeAnnotation) {
        const valueType = this.checkValueExpression(member.initializer, scope, field.type);
        if (
          valueType.kind !== "error" &&
          field.type.kind !== "error" &&
          !isAssignable(valueType, field.type, numericLiteralOf(member.initializer))
        ) {
          this.addError(
            member.initializer.span.start,
            `Cannot assign value of type '${typeToString(valueType)}' to field '${info.name}.${member.name}' of type '${typeToString(field.type)}'`,
          );
        }
      } else {
        const valueType = this.checkValueExpression(member.initializer, scope);
        field.type = valueType.kind === "error" ? ERROR_TYPE : valueType;
      }
    } else if (!member.typeAnnotation && field.type.kind === "dynamic") {
      field.type = DYNAMIC;
    }

    this.thisStack.pop();
    this.info.fieldTypes.set(member, field.type);
    field.asyncCallable = this.asyncCallableOfExpression(member.initializer, scope);
  }

  private checkConstructorMember(
    info: ClassInfo,
    member: ConstructorDeclaration,
    scope: Scope,
  ): void {
    if (info.constructorInfo?.declaration !== member) return;

    const paramResult = this.checkParameters(member.params, scope);
    info.constructorInfo.signature = {
      params: paramResult.types,
      minArgs: paramResult.minArgs,
      returnType: VOID,
      paramNames: paramNamesOf(member.params),
    };

    for (let i = 0; i < member.params.length; i++) {
      const param = member.params[i]!;
      if (!param.propertyKind) continue;
      const field = info.fields.get(param.name);
      if (field && field.parameter === param) {
        field.type = paramResult.types[i] ?? DYNAMIC;
        this.info.parameterTypes.set(param, field.type);
      }
    }

    const firstStatement = member.body.statements[0];
    let allowedSuperCall: CallExpression | undefined;
    if (
      firstStatement?.kind === "ExpressionStatement" &&
      firstStatement.expression.kind === "CallExpression" &&
      firstStatement.expression.callee.kind === "SuperExpression"
    ) {
      allowedSuperCall = firstStatement.expression;
    }

    if (info.base && !allowedSuperCall) {
      const baseSig = this.constructorSignature(info.base);
      if (baseSig.minArgs > 0) {
        this.addError(
          member.span.start,
          `Derived class '${info.name}' must call 'super(...)' because base constructor '${info.base.name}' requires arguments`,
        );
      }
    }

    const callable: CallableContext = {
      kind: "constructor",
      name: info.name,
      className: info.name,
      explicitReturnType: VOID,
      inferredReturnTypes: [],
      sawBareReturn: false,
      asyncCallable: this.createAsyncCallable(false),
    };

    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.thisStack.push({
      classInfo: info,
      kind: "constructor",
      allowedSuperCall,
    });
    this.functionStack.push(callable);
    this.checkBlockContents(member.body, paramResult.scope);
    this.functionStack.pop();
    this.thisStack.pop();
    this.loopDepth = savedLoopDepth;
  }

  private checkAccessorMember(info: ClassInfo, member: any, scope: Scope): void {
    const paramResult = this.checkParameters(member.params ?? [], scope);
    const isGetter = member.accessor === "get";
    if (isGetter) {
      if ((member.params ?? []).length !== 0) {
        this.addError(member.span.start, `Getter '${member.name}' must not have parameters`);
      }
    } else {
      if ((member.params ?? []).length !== 1) {
        this.addError(member.span.start, `Setter '${member.name}' must have exactly one parameter`);
      }
    }
    let explicitReturnType: Type | undefined;
    if (isGetter) {
      explicitReturnType = member.returnType ? this.resolveTypeNode(member.returnType, "return") : DYNAMIC;
    } else {
      // setter return type is void-ish; ignore/validate if present
      if (member.returnType) {
        const rt = this.resolveTypeNode(member.returnType, "return");
        if (rt.kind !== "void" && rt.kind !== "dynamic" && rt.kind !== "error") {
          // allow but not required
        }
      }
      explicitReturnType = VOID;
    }
    const context: CallableContext = {
      kind: "method",
      name: `${member.accessor} ${member.name}`,
      className: info.name,
      explicitReturnType,
      inferredReturnTypes: [],
      sawBareReturn: false,
    };
    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.thisStack.push({ classInfo: info, kind: "method", isStatic: !!member.static });
    this.functionStack.push(context);
    this.checkBlockContents(member.body, paramResult.scope);
    this.functionStack.pop();
    this.thisStack.pop();
    this.loopDepth = savedLoopDepth;
    if (isGetter) {
      this.finalizeCallable(context, blockDefinitelyReturns(member.body), member.span, true);
    }
  }

  private checkMethodMember(info: ClassInfo, member: MethodDeclaration, scope: Scope): void {
    const method =
      info.methods.get(member.name) ?? info.staticMethods.get(member.name);
    if (!method || method.declaration !== member) return;

    const paramResult = this.checkParameters(member.params, scope);
    let explicitReturnType: Type | undefined;
    if (member.returnType) {
      explicitReturnType = method.signature.returnType;
      if (explicitReturnType.kind === "dynamic" && member.returnType.kind === "NamedType") {
        // The skeleton stored DYNAMIC only for unresolved annotations; annotations
        // were already resolved in the prepass and will not hit this branch.
      }
    }

    const context: CallableContext = {
      kind: "method",
      name: member.name,
      className: info.name,
      explicitReturnType,
      inferredReturnTypes: [],
      sawBareReturn: false,
      asyncCallable: method.asyncCallable,
    };

    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.thisStack.push({ classInfo: info, kind: "method", isStatic: member.static });
    this.functionStack.push(context);
    this.checkBlockContents(member.body, paramResult.scope);
    this.functionStack.pop();
    this.thisStack.pop();
    this.loopDepth = savedLoopDepth;

    const finalReturnType = this.finalizeCallable(
      context,
      blockDefinitelyReturns(member.body),
      member.span,
      true,
    );
    method.signature = {
      params: paramResult.types,
      minArgs: paramResult.minArgs,
      returnType: finalReturnType,
      paramNames: paramNamesOf(member.params),
      rest: paramResult.rest,
    };

    // Override compatibility is checked once both signatures are finalized.
    if (info.base) {
      const baseMethod = member.static
        ? this.findStaticMethod(info.base, member.name)
        : this.findMethod(info.base, member.name);
      if (baseMethod) {
        const subType = functionType(
          method.signature.params,
          method.signature.returnType,
          method.signature.minArgs,
        );
        const baseType = functionType(
          baseMethod.signature.params,
          baseMethod.signature.returnType,
          baseMethod.signature.minArgs,
        );
        if (!isAssignable(subType, baseType)) {
          this.addError(
            member.span.start,
            `Method '${info.name}.${member.name}' is not compatible with overridden method '${baseMethod.owner.name}.${baseMethod.name}'`,
          );
        }
      }
    }
  }

  private findField(info: ClassInfo, name: string): FieldInfo | undefined {
    let current: ClassInfo | undefined = info;
    while (current) {
      const field = current.fields.get(name);
      if (field) return field;
      current = current.base;
    }
    return undefined;
  }

  private findMethod(info: ClassInfo, name: string): MethodInfo | undefined {
    let current: ClassInfo | undefined = info;
    while (current) {
      const method = current.methods.get(name);
      if (method) return method;
      current = current.base;
    }
    return undefined;
  }

  private findStaticField(info: ClassInfo, name: string): FieldInfo | undefined {
    let current: ClassInfo | undefined = info;
    while (current) {
      const field = current.staticFields.get(name);
      if (field) return field;
      current = current.base;
    }
    return undefined;
  }

  private findStaticMethod(info: ClassInfo, name: string): MethodInfo | undefined {
    let current: ClassInfo | undefined = info;
    while (current) {
      const method = current.staticMethods.get(name);
      if (method) return method;
      current = current.base;
    }
    return undefined;
  }

  private instanceMemberNames(info: ClassInfo): string[] {
    const names: string[] = [];
    let current: ClassInfo | undefined = info;
    while (current) {
      names.push(...current.fields.keys(), ...current.methods.keys());
      current = current.base;
    }
    return names;
  }

  private staticMemberNames(info: ClassInfo): string[] {
    const names: string[] = [];
    let current: ClassInfo | undefined = info;
    while (current) {
      names.push(...current.staticFields.keys(), ...current.staticMethods.keys());
      current = current.base;
    }
    return names;
  }

  private isSubclassOf(info: ClassInfo, possibleBase: ClassInfo): boolean {
    let current: ClassInfo | undefined = info;
    while (current) {
      if (current.id === possibleBase.id) return true;
      current = current.base;
    }
    return false;
  }

  private checkMemberVisibility(
    owner: ClassInfo,
    visibility: "public" | "private" | "protected" | "internal",
    name: string,
    span: SourceSpan,
  ): boolean {
    if (visibility === "public" || visibility === "internal") return true;
    const from = this.currentThisContext()?.classInfo;
    if (visibility === "private") {
      if (from && from.id === owner.id) return true;
      this.addError(span.start, `Property '${name}' is private and only accessible within class '${owner.name}'`);
      return false;
    }
    // protected
    if (from && this.isSubclassOf(from, owner)) return true;
    this.addError(span.start, `Property '${name}' is protected and only accessible within class '${owner.name}' or its subclasses`);
    return false;
  }

  private typeCandidateNames(): string[] {
    return [
      ...Object.keys(NAMED_TYPES),
      "String",
      "dynamic",
      "void",
      "Array",
      "RegExp",
      "Date",
      "Promise",
      "URL",
      "URLSearchParams",
      "HTMLElement",
      "Event",
      "KeyboardEvent",
      "MouseEvent",
      ...this.classByBindingName.keys(),
    ];
  }

  /** Validates sort element types, emitting a tailored hint on misuse. */
  private validateSortReceiver(
    receiver: Extract<Type, { kind: "array" }>,
    name: SortName,
    span: SourceSpan,
  ): boolean {
    const element = receiver.element;
    if (name === "alphabeticalsort") {
      if (element.kind === "string" || element.kind === "dynamic" || element.kind === "error") {
        return true;
      }
      this.addError(
        span.start,
        `Sort method '.alphabeticalsort' requires a 'String' array element type, but got '${typeToString(receiver)}'; did you mean '.numericalsort'?`,
      );
      return false;
    }
    if (element.kind === "string") {
      this.addError(
        span.start,
        `Sort method '.${name}' cannot be used on 'String[]'; use '.alphabeticalsort' for string arrays`,
      );
      return false;
    }
    if (
      element.kind === "dynamic" ||
      element.kind === "error" ||
      (element.kind === "primitive" && isNumeric(element))
    ) {
      return true;
    }
    this.addError(
      span.start,
      `Sort method '.${name}' requires a numeric array element type, but got '${typeToString(receiver)}'`,
    );
    return false;
  }

  private constructorSignature(info: ClassInfo): CallableSignature {
    if (info.constructorInfo) return info.constructorInfo.signature;
    return { params: [], minArgs: 0, returnType: VOID };
  }

  // -------------------------------------------------------------------------
  // Type resolution
  // -------------------------------------------------------------------------

  private resolveTypeNode(node: TypeNode, position: "value" | "return"): Type {
    switch (node.kind) {
      case "StarType":
        return DYNAMIC;

      case "ArrayType": {
        const element = this.resolveTypeNode(node.elementType, "value");
        if (element.kind === "void") {
          this.addError(node.elementType.span.start, "Array element type cannot be 'void'");
          return arrayType(ERROR_TYPE);
        }
        return arrayType(element);
      }

      case "FunctionType": {
        const params = node.params.map((param) => this.resolveTypeNode(param, "value"));
        const returnType = this.resolveTypeNode(node.returnType, "return");
        return functionType(params, returnType, params.length);
      }

      case "ObjectType": {
        const fields = new Map<string, Type>();
        for (const field of node.fields) {
          if (fields.has(field.name)) {
            this.addError(field.span.start, `Duplicate object type property '${field.name}'`);
            continue;
          }
          fields.set(field.name, this.resolveTypeNode(field.type, "value"));
        }
        return objectType(fields);
      }

      case "NullableType":
        return nullableType(this.resolveTypeNode(node.innerType, "value"));

      case "NamedType": {
        const typeNameAliases: Record<string, string> = {
          str: "String",
          Int: "int",
          UInt: "uint",
          Float: "float",
          Double: "double",
          Boolean: "bool",
          i32: "int",
          i64: "long",
          u32: "uint",
          u64: "ulong",
          f32: "float",
          f64: "double",
          Unit: "void",
          number: "double",
        };
        const normalizedName = Object.hasOwn(typeNameAliases, node.name)
          ? typeNameAliases[node.name]!
          : node.name;
        if (normalizedName === "void") {
          if (position === "return") return VOID;
          this.addError(node.span.start, "Type 'void' is only allowed as a function return type");
          return ERROR_TYPE;
        }

        if (normalizedName === "dynamic") return DYNAMIC;

        const named = NAMED_TYPES[normalizedName];
        if (named) return named;

        const classInfo = this.classByBindingName.get(normalizedName);
        if (classInfo) return classInfo.instanceType;

        const enumInfo = this.enums.get(normalizedName);
        if (enumInfo) return instanceType(enumInfo.name, undefined, `enum:${enumInfo.name}`);

        const iface = this.interfaces.get(normalizedName);
        if (iface) return iface.type;

        const browserType = browserTypeForName(normalizedName);
        if (browserType) return browserType;

        // Treat unknown type params as dynamic (supports generics).
        if (/^[A-Z]$/.test(node.name) || node.name === "Self" || node.name === "Option" || node.name === "Result" || node.name === "List") {
          return DYNAMIC;
        }
        this.addError(
          node.span.start,
          `Unknown type '${node.name}'${suggestionSuffix(node.name, this.typeCandidateNames())}`,
        );
        return ERROR_TYPE;
      }
    }
  }

  private createAsyncCallable(isAsync: boolean, node?: AsyncFunctionNode): AsyncCallable {
    const callable: AsyncCallable = { isAsync, callees: [] };
    if (isAsync || node) this.asyncCallables.push(callable);
    if (node) this.asyncByNode.set(node, callable);
    return callable;
  }

  private currentAsyncCallable(): AsyncCallable | undefined {
    return this.currentFunction()?.asyncCallable;
  }

  private markCurrentAsync(): void {
    const current = this.currentAsyncCallable();
    if (current) current.isAsync = true;
  }

  private registerAsyncFunctionType(type: FunctionType, callable: AsyncCallable): void {
    this.asyncByFunctionTypes.push({ type, callable });
  }

  private asyncCallableOfExpression(
    expr: Expression | undefined,
    scope: Scope,
  ): AsyncCallable | undefined {
    if (!expr) return undefined;
    switch (expr.kind) {
      case "FunctionExpression":
        return this.asyncByNode.get(expr);
      case "Identifier": {
        const symbol = scope.lookup(expr.name);
        if (symbol?.kind === "variable" || symbol?.kind === "function") {
          return symbol.asyncCallable;
        }
        return undefined;
      }
      case "ConditionalExpression":
        return (
          this.asyncCallableOfExpression(expr.consequent, scope) ??
          this.asyncCallableOfExpression(expr.alternate, scope)
        );
      case "AwaitExpression":
        return this.asyncCallableOfExpression(expr.argument, scope);
      default:
        return this.lookupAsyncFunctionType(this.info.expressionTypes.get(expr));
    }
  }

  private lookupAsyncFunctionType(type: Type | undefined): AsyncCallable | undefined {
    if (!type || type.kind !== "function") return undefined;
    let fallback: AsyncCallable | undefined;
    for (let i = this.asyncByFunctionTypes.length - 1; i >= 0; i--) {
      const entry = this.asyncByFunctionTypes[i]!;
      if (!typesEqual(entry.type, type)) continue;
      if (entry.callable.isAsync) return entry.callable;
      fallback ??= entry.callable;
    }
    return fallback;
  }

  private recordAsyncCall(expr: CallExpression, callee: AsyncCallable | undefined): void {
    if (!callee) return;
    if (!this.asyncCallTargets.has(expr)) {
      const current = this.currentAsyncCallable();
      if (current) {
        current.callees.push(callee);
        if (callee.isAsync) current.isAsync = true;
      }
      this.asyncCallTargets.set(expr, callee);
    }
  }

  private finalizeAsyncAnalysis(): void {
    let changed = true;
    while (changed) {
      changed = false;
      for (const callable of this.asyncCallables) {
        if (!callable.isAsync && callable.callees.some((callee) => callee.isAsync)) {
          callable.isAsync = true;
          changed = true;
        }
      }
    }
    for (const [node, callable] of this.asyncByNode) {
      if (callable.isAsync) this.info.asyncFunctions.add(node);
    }
    for (const [expr, callable] of this.asyncCallTargets) {
      if (callable.isAsync) this.info.asyncCalls.add(expr);
    }
  }

  private addWarning(
    location: SourceLocation,
    code: CompileWarning["code"],
    message: string,
  ): void {
    this.info.warnings.push({
      line: location.line,
      column: location.column,
      message,
      code,
    });
  }

  private staticMaliciousMessage =
    "Warning: This code may be malicious (detected destructive filesystem or shell call)";

  private collectStaticWarnings(body: Statement[]): void {
    const malicious = new RegExp(
      String.raw`(?:\bos\.(?:remove|unlink|rmdir|system|execute)\b|\bio\.popen\b|\bsubprocess\b|\bProcess\.Start\b|\b(?:rmSync|unlinkSync|rmdirSync|execSync|spawnSync)\b|\bfs\.(?:rm|unlink)\b|\bchild_process\b|\bBun\.spawn\b|\bDeno\.remove\b)`,
    );
    const maliciousPaths = [
      "os.remove",
      "os.unlink",
      "os.rmdir",
      "os.system",
      "os.execute",
      "io.popen",
      "subprocess",
      "Process.Start",
      "rmSync",
      "unlinkSync",
      "rmdirSync",
      "fs.rm",
      "fs.unlink",
      "child_process",
      "execSync",
      "spawnSync",
      "Bun.spawn",
      "Deno.remove",
    ];
    const maliciousSource = (text: string): boolean => malicious.test(text);
    const memberPath = (expr: Expression): string => {
      if (expr.kind === "Identifier") return expr.name;
      if (expr.kind === "MemberExpression") {
        const base = memberPath(expr.object);
        return base ? `${base}.${expr.property}` : expr.property;
      }
      return "";
    };
    const namespaceAliases = new Map<string, string>();
    const directAliases = new Map<string, string>();
    const libraryName = (specifier: string): string =>
      specifier.trim().replace(/^node:/, "");
    const collectAliases = (value: unknown): void => {
      if (value === null || typeof value !== "object") return;
      if (Array.isArray(value)) {
        for (const item of value) collectAliases(item);
        return;
      }
      const node = value as Record<string, unknown>;
      if (node.kind === "ImportDeclaration") {
        const specifier =
          typeof node.specifier === "string" ? node.specifier : "";
        const library = libraryName(specifier);
        if (library === "fs" || library === "os") {
          const bindings = (node.bindings as Array<Record<string, unknown>> | undefined) ?? [];
          for (const binding of bindings) {
            const local = typeof binding.local === "string" ? binding.local : "";
            if (!local) continue;
            if (binding.kind === "namespace") {
              namespaceAliases.set(local, library);
            } else if (binding.kind === "named" && typeof binding.imported === "string") {
              directAliases.set(local, `${library}.${binding.imported}`);
            }
          }
        }
      }
      if (node.kind === "VarDecl") {
        const bindings = (node.bindings as Array<Record<string, unknown>> | undefined) ?? [];
        for (const binding of bindings) {
          const initializer = binding.initializer as Record<string, unknown> | undefined;
          if (
            initializer?.kind === "CallExpression" &&
            (initializer.callee as Record<string, unknown> | undefined)?.kind === "Identifier" &&
            (initializer.callee as Record<string, unknown>).name === "require"
          ) {
            const first = (initializer.args as Array<Record<string, unknown>> | undefined)?.[0];
            if (first?.kind === "StringLiteral" && typeof first.value === "string") {
              const library = libraryName(first.value);
              if (
                (library === "fs" || library === "os") &&
                typeof binding.name === "string"
              ) {
                namespaceAliases.set(binding.name, library);
              }
            }
          }
        }
      }
      for (const child of Object.values(node)) collectAliases(child);
    };
    for (const statement of body) collectAliases(statement);
    const resolveAliasPath = (rawPath: string): string => {
      if (rawPath === "") return rawPath;
      const parts = rawPath.split(".");
      const root = parts[0]!;
      if (parts.length === 1) return directAliases.get(root) ?? root;
      const mappedRoot = namespaceAliases.get(root) ?? root;
      return [mappedRoot, ...parts.slice(1)].join(".");
    };
    const visited = new Set<unknown>();
    const warnMalicious = (location: SourceLocation): void => {
      if (
        this.info.warnings.some(
          (warning) =>
            warning.code === "POTENTIALLY_MALICIOUS" &&
            warning.line === location.line &&
            warning.column === location.column,
        )
      ) {
        return;
      }
      this.addWarning(
        location,
        "POTENTIALLY_MALICIOUS",
        this.staticMaliciousMessage,
      );
    };

    const walk = (value: unknown): void => {
      if (value === null || typeof value !== "object") return;
      if (visited.has(value)) return;
      visited.add(value);
      if (Array.isArray(value)) {
        for (const item of value) walk(item);
        return;
      }
      const node = value as Record<string, unknown>;
      const kind = node.kind;
      if (kind === "JsCode") {
        const code = typeof node.code === "string" ? node.code : "";
        if (maliciousSource(code)) {
          const span = node.span as SourceSpan | undefined;
          if (span) warnMalicious(span.start);
        }
      }
      if (kind === "ImportDeclaration") {
        const specifier = typeof node.specifier === "string" ? node.specifier : "";
        if (specifier.includes("child_process")) {
          const span = node.span as SourceSpan | undefined;
          if (span) warnMalicious(span.start);
        }
      }
      if (kind === "CallExpression") {
        const callee = node.callee as Expression | undefined;
        const path = resolveAliasPath(callee ? memberPath(callee) : "");
        const importArg = (node.args as Expression[] | undefined)?.[0];
        const literal =
          importArg?.kind === "StringLiteral"
            ? importArg.value
            : importArg?.kind === "InterpolatedString"
              ? importArg.parts
                  .map((part) => (part.kind === "text" ? part.value : ""))
                  .join("")
              : "";
        const suspicious =
          maliciousPaths.some(
            (target) =>
              path === target ||
              path.endsWith(`.${target}`) ||
              path.startsWith(`${target}.`) ||
              (target.includes(".") && path.endsWith(target)),
          ) || (path === "require" && literal.includes("child_process"));
        if (suspicious) {
          const span = node.span as SourceSpan | undefined;
          if (span) warnMalicious(span.start);
        }
      }
      for (const [key, child] of Object.entries(node)) {
        if (
          key === "span" ||
          key === "propertySpan" ||
          key === "variableSpan" ||
          key === "specifierSpan"
        ) {
          continue;
        }
        walk(child);
      }
    };
    for (const statement of body) walk(statement);

    const INFINITE_MESSAGE =
      "Potential infinite loop detected (no break, return, or sleep/wait)";
    const staticTruthiness = (expr: Expression | undefined): boolean | undefined => {
      if (!expr) return undefined;
      switch (expr.kind) {
        case "BooleanLiteral":
          return expr.value;
        case "NumberLiteral":
          return expr.value !== 0;
        case "StringLiteral":
          return expr.value.length > 0;
        case "NullLiteral":
          return false;
        case "UnaryExpression": {
          if (expr.operator === "!") {
            const inner = staticTruthiness(expr.operand);
            return inner === undefined ? undefined : !inner;
          }
          return undefined;
        }
        case "BinaryExpression": {
          const constant = (node: Expression): { kind: "number" | "string" | "boolean" | "null"; value: number | string | boolean | null } | undefined => {
            if (node.kind === "NumberLiteral") return { kind: "number", value: node.value };
            if (node.kind === "StringLiteral") return { kind: "string", value: node.value };
            if (node.kind === "BooleanLiteral") return { kind: "boolean", value: node.value };
            if (node.kind === "NullLiteral") return { kind: "null", value: null };
            if (node.kind === "UnaryExpression" && (node.operator === "-" || node.operator === "+")) {
              const inner = constant(node.operand);
              if (inner?.kind === "number" && typeof inner.value === "number") {
                return { kind: "number", value: node.operator === "-" ? -inner.value : inner.value };
              }
            }
            return undefined;
          };
          const left = constant(expr.left);
          const right = constant(expr.right);
          if (left && right) {
            const equal = left.kind === right.kind && left.value === right.value;
            switch (expr.operator) {
              case "==":
              case "===":
                return equal;
              case "!=":
              case "!==":
                return !equal;
            }
          }
          if (expr.operator === "&&") {
            const l = staticTruthiness(expr.left);
            if (l === false) return false;
            if (l === true) return staticTruthiness(expr.right);
          }
          if (expr.operator === "||") {
            const l = staticTruthiness(expr.left);
            if (l === true) return true;
            if (l === false) return staticTruthiness(expr.right);
          }
          return undefined;
        }
        default:
          return undefined;
      }
    };
    const isNonThrottlingSleep = (call: Record<string, unknown> | undefined): boolean => {
      if (!call || call.kind !== "CallExpression") return false;
      const callee = call.callee as Expression | undefined;
      if (
        callee?.kind !== "Identifier" ||
        (callee.name !== "sleep" && callee.name !== "wait")
      ) {
        return false;
      }
      const first = (call.args as Expression[] | undefined)?.[0];
      const literal = numericLiteralOf(first);
      return literal !== undefined && literal.value <= 0;
    };
    const checkBody = (
      body: BlockStatement,
      allowBreak: boolean,
    ): { terminating: boolean } => {
      let terminating = false;
      const walkStmt = (value: unknown, breakAllowed: boolean): void => {
        if (terminating || value === null || typeof value !== "object") return;
        if (Array.isArray(value)) {
          for (const item of value) walkStmt(item, breakAllowed);
          return;
        }
        const node = value as Record<string, unknown>;
        const kind = node.kind;
        if (
          kind === "FunctionDeclaration" ||
          kind === "FunctionExpression" ||
          kind === "ClassDeclaration"
        ) {
          return;
        }
        if (kind === "If") {
          const truth = staticTruthiness(node.test as Expression | undefined);
          if (truth === false) {
            if (node.alternate) walkStmt(node.alternate, breakAllowed);
            return;
          }
          if (truth === true) {
            if (node.consequent) walkStmt(node.consequent, breakAllowed);
            return;
          }
        }
        if (kind === "Return" || kind === "Throw") {
          terminating = true;
          return;
        }
        if (kind === "AwaitExpression") {
          const argument = node.argument as Record<string, unknown> | undefined;
          if (isNonThrottlingSleep(argument)) {
            return;
          }
          terminating = true;
          return;
        }
        if (kind === "Break") {
          if (breakAllowed) terminating = true;
          return;
        }
        if (kind === "CallExpression") {
          const callee = node.callee as Expression | undefined;
          if (
            callee?.kind === "Identifier" &&
            (callee.name === "sleep" || callee.name === "wait")
          ) {
            if (isNonThrottlingSleep(node)) {
              return;
            }
            terminating = true;
            return;
          }
          if (this.info.asyncCalls.has(value as CallExpression)) {
            terminating = true;
            return;
          }
        }
        const nextBreakAllowed =
          breakAllowed &&
          kind !== "While" &&
          kind !== "DoWhile" &&
          kind !== "ForIn" &&
          kind !== "ForOf";
        for (const [key, child] of Object.entries(node)) {
          if (key === "span") continue;
          walkStmt(child, nextBreakAllowed);
        }
      };
      for (const statement of body.statements) walkStmt(statement, allowBreak);
      return { terminating };
    };

    const findLoops = (value: unknown): void => {
      if (value === null || typeof value !== "object") return;
      if (Array.isArray(value)) {
        for (const item of value) findLoops(item);
        return;
      }
      const node = value as Record<string, unknown>;
      if (node.kind === "While") {
        const test = node.test as Expression | undefined;
        const isInfinite =
          node.loop === true ||
          (test?.kind === "BooleanLiteral" && test.value === true);
        if (isInfinite) {
          const body = node.body as BlockStatement;
          const span = node.span as SourceSpan;
          const { terminating } = checkBody(body, true);
          if (!terminating) {
            this.addWarning(span.start, "INFINITE_LOOP", INFINITE_MESSAGE);
          }
        }
      }
      for (const [key, child] of Object.entries(node)) {
        if (key === "span") continue;
        findLoops(child);
      }
    };
    for (const statement of body) findLoops(statement);
  }

  // -------------------------------------------------------------------------
  // Statements
  // -------------------------------------------------------------------------

  private checkStatement(statement: Statement, scope: Scope): void {
    switch (statement.kind) {
      case "VarDecl":
        this.checkVarDecl(statement, scope);
        break;
      case "JsCode":
        // Raw JavaScript is emitted verbatim and is not type-checked.
        break;
      case "AmbientDeclaration":
        this.checkAmbientDeclaration(statement, scope);
        break;
      case "AmbientFunctionDeclaration":
        this.checkAmbientFunctionDeclaration(statement as any, scope);
        break;
      case "AmbientClassDeclaration":
        this.checkAmbientClassDeclaration(statement as any, scope);
        break;
      case "ImportDeclaration":
        this.addError(statement.span.start, "Import declarations can only appear at the top level");
        break;
      case "FunctionDeclaration":
        this.checkFunctionDeclaration(statement, scope);
        break;
      case "ClassDeclaration":
        if (scope === this.globalScope) {
          this.checkTopLevelClassStatement(statement, scope);
        } else {
          this.addError(statement.span.start, "Classes can only be declared at the top level");
        }
        break;
      case "Block":
        this.checkBlockContents(statement, new Scope(scope));
        break;
      case "If":
        this.checkIfStatement(statement, scope);
        break;
      case "While":
        this.checkWhileStatement(statement, scope);
        break;
      case "DoWhile":
        this.checkCondition(statement.test, scope);
        this.loopDepth++;
        this.checkStatement(statement.body, scope);
        this.loopDepth--;
        break;
      case "ForIn":
        this.checkForInStatement(statement, scope);
        break;
      case "ForOf":
        this.checkForOfStatement(statement, scope);
        break;
      case "Break":
        if (this.loopDepth === 0) {
          this.addError(statement.span.start, "'break' can only be used inside a loop");
        }
        break;
      case "Continue":
        if (this.loopDepth === 0) {
          this.addError(statement.span.start, "'continue' can only be used inside a loop");
        }
        break;
      case "Return":
        this.checkReturnStatement(statement, scope);
        break;
      case "Try":
        this.checkTryStatement(statement, scope);
        break;
      case "Throw":
        this.checkThrowStatement(statement, scope);
        break;
      case "Assignment":
        this.checkAssignmentStatement(statement, scope);
        break;
      case "ExpressionStatement":
        this.checkExpression(statement.expression, scope);
        break;
      case "Guard":
        this.checkCondition(statement.test, scope);
        this.checkBlockContents(statement.elseBlock, scope);
        break;
      case "Defer":
        this.checkBlockContents(statement.body, scope);
        break;
      case "InterfaceDeclaration":
      case "TypeAliasDeclaration":
        // erased
        break;
      case "EnumDeclaration":
        this.checkEnumDeclaration(statement as any, scope);
        break;
      case "StructDeclaration":
        this.checkStructDeclaration(statement as any, scope);
        break;
      case "ImplDeclaration":
        this.checkImplDeclaration(statement as any, scope);
        break;
    }
  }

  private checkEnumDeclaration(statement: any, scope: Scope): void {
    const name = statement.name as string;
    const enumType = instanceType(name);
    scope.define({ kind: "type", name, type: enumType } as any);
    // also expose as variable/namespace-like value
    scope.define({ kind: "variable", name, type: DYNAMIC, mutable: false } as any);
    for (const variant of statement.variants ?? []) {
      const vName = variant.name as string;
      const fields = (variant.fields ?? []) as any[];
      if (fields.length === 0) {
        // unit variant: State.Idle
        // register nothing at top-level; member access handled via dynamic
      } else {
        // factory function: State.Moving(...)
        // no direct symbol needed; represented as property on enum object
      }
    }
  }

  private checkStructDeclaration(statement: StructDeclaration, scope: Scope): void {
    const info = this.structInfoByDeclaration.get(statement);
    if (!info) return;
    if (scope !== this.globalScope) {
      this.addError(statement.span.start, "Structs can only be declared at the top level");
      return;
    }
    this.checkClass(info, scope);
  }

  private checkImplDeclaration(statement: any, scope: Scope): void {
    // best-effort: skip deep checking to avoid false positives on `this`/return in v0.6.0 minimal impl.
    return;
  }

  private checkBlockContents(block: BlockStatement, scope: Scope): void {
    let terminatedBy: string | undefined;
    let unreachableRecorded = false;
    for (const statement of block.statements) {
      if (terminatedBy && !unreachableRecorded && statement.kind !== "Return") {
        this.pendingUnreachable.push({
          location: statement.span.start,
          message: `Unreachable code detected after '${terminatedBy}'`,
        });
        unreachableRecorded = true;
      } else if (terminatedBy && statement.kind === "Return") {
        unreachableRecorded = true;
      }
      this.checkStatement(statement, scope);
      if (!terminatedBy) {
        if (statement.kind === "Return") terminatedBy = "return";
        else if (statement.kind === "Throw") terminatedBy = "throw";
        else if (statement.kind === "Break") terminatedBy = "break";
        else if (statement.kind === "Continue") terminatedBy = "continue";
      }
    }
  }

  private nullComparisonNarrowing(
    test: Expression,
  ): { name: string; nonNullWhenTrue: boolean } | undefined {
    if (test.kind !== "BinaryExpression") return undefined;
    const operator = test.operator;
    if (
      operator !== "==" &&
      operator !== "!=" &&
      operator !== "===" &&
      operator !== "!=="
    ) {
      return undefined;
    }
    let name: string | undefined;
    if (test.left.kind === "Identifier" && test.right.kind === "NullLiteral") {
      name = test.left.name;
    } else if (test.right.kind === "Identifier" && test.left.kind === "NullLiteral") {
      name = test.right.name;
    }
    if (!name) return undefined;
    return { name, nonNullWhenTrue: operator === "!=" || operator === "!==" };
  }

  private scopeWithNonNull(scope: Scope, name: string): Scope {
    const symbol = scope.lookup(name);
    if (!symbol || symbol.kind !== "variable" || symbol.type.kind !== "nullable") {
      return scope;
    }
    const narrowed = new Scope(scope);
    narrowed.define({
      ...symbol,
      type: nonNullableType(symbol.type),
    });
    return narrowed;
  }

  private checkCondition(expr: Expression, scope: Scope): void {
    const type = this.checkValueExpression(expr, scope);
    if (
      type.kind !== "error" &&
      type.kind !== "dynamic" &&
      !(type.kind === "primitive" && type.name === "bool")
    ) {
      this.addError(
        expr.span.start,
        `Condition must have type 'bool', but got '${typeToString(type)}'`,
      );
    }
  }

  private checkIfStatement(statement: Extract<Statement, { kind: "If" }>, scope: Scope): void {
    this.checkCondition(statement.test, scope);
    const narrow = this.nullComparisonNarrowing(statement.test);
    const consequentScope =
      narrow && narrow.nonNullWhenTrue ? this.scopeWithNonNull(scope, narrow.name) : scope;
    this.checkStatement(statement.consequent, consequentScope);
    if (statement.alternate) {
      const alternateScope =
        narrow && !narrow.nonNullWhenTrue ? this.scopeWithNonNull(scope, narrow.name) : scope;
      this.checkStatement(statement.alternate, alternateScope);
    }
  }

  private checkWhileStatement(statement: Extract<Statement, { kind: "While" }>, scope: Scope): void {
    this.checkCondition(statement.test, scope);
    this.loopDepth++;
    this.checkStatement(statement.body, scope);
    this.loopDepth--;
  }

  private checkForInStatement(statement: Extract<Statement, { kind: "ForIn" }>, scope: Scope): void {
    const iterableType = this.checkValueExpression(statement.iterable, scope);

    let variableType: Type = INT;
    if (statement.variableTypeAnnotation) {
      variableType = this.resolveTypeNode(statement.variableTypeAnnotation, "value");
      if (
        variableType.kind !== "error" &&
        !isIntegerPrimitiveName(variableType, ["int", "uint"])
      ) {
        let message = `for..in variable must have type 'int' or 'uint', but got '${typeToString(variableType)}'`;
        if (
          iterableType.kind === "array" &&
          isAssignable(iterableType.element, variableType)
        ) {
          message +=
            ". for..in iterates indices; use 'for (x of array)' to iterate elements";
        }
        this.addError(statement.variableTypeAnnotation.span.start, message);
        variableType = INT;
      }
    }

    if (
      iterableType.kind !== "array" &&
      iterableType.kind !== "dynamic" &&
      iterableType.kind !== "error"
    ) {
      this.addError(
        statement.iterable.span.start,
        `Cannot iterate over value of type '${typeToString(iterableType)}'`,
      );
    }

    const bodyScope = new Scope(scope);
    bodyScope.define({
      kind: "variable",
      name: statement.variable,
      type: variableType,
      mutable: false,
      immutableReason: "loop",
    });

    this.loopDepth++;
    this.checkBlockContents(statement.body, bodyScope);
    this.loopDepth--;
  }

  private checkForOfStatement(statement: ForOfStatement, scope: Scope): void {
    const iterableType = this.checkValueExpression(statement.iterable, scope);

    let elementType: Type = DYNAMIC;
    if (iterableType.kind === "array") {
      elementType = iterableType.element;
    } else if (iterableType.kind === "string") {
      elementType = STRING;
    } else if (iterableType.kind === "dynamic" || iterableType.kind === "error") {
      elementType = DYNAMIC;
    } else {
      this.addError(
        statement.iterable.span.start,
        `Cannot iterate over value of type '${typeToString(iterableType)}' with for..of`,
      );
      elementType = ERROR_TYPE;
    }

    let variableType = elementType;
    if (statement.variableTypeAnnotation) {
      variableType = this.resolveTypeNode(statement.variableTypeAnnotation, "value");
      if (
        variableType.kind !== "error" &&
        elementType.kind !== "error" &&
        !isAssignable(elementType, variableType)
      ) {
        let message = `for..of variable type '${typeToString(variableType)}' is not compatible with element type '${typeToString(elementType)}'`;
        if (isIntegerPrimitiveName(variableType, ["int", "uint"])) {
          message +=
            ". for..of iterates elements; use 'for (i in array)' to iterate indices";
        }
        this.addError(statement.variableTypeAnnotation.span.start, message);
      }
    }

    const bodyScope = new Scope(scope);
    bodyScope.define({
      kind: "variable",
      name: statement.variable,
      type: variableType,
      mutable: false,
      immutableReason: "loop",
    });

    this.loopDepth++;
    this.checkBlockContents(statement.body, bodyScope);
    this.loopDepth--;
  }

  private checkTryStatement(statement: TryStatement, scope: Scope): void {
    this.checkStatement(statement.block, new Scope(scope));
    if (statement.catchClause) {
      const catchScope = new Scope(scope);
      if (statement.catchClause.name) {
        catchScope.define({
          kind: "variable",
          name: statement.catchClause.name,
          type: DYNAMIC,
          mutable: false,
          immutableReason: "const",
        });
      }
      this.checkBlockContents(statement.catchClause.body, catchScope);
    }
    if (statement.finallyBlock) {
      this.checkStatement(statement.finallyBlock, new Scope(scope));
    }
  }

  private checkThrowStatement(statement: ThrowStatement, scope: Scope): void {
    this.checkValueExpression(statement.value, scope);
  }

  private checkVarDecl(statement: VarDeclStatement, scope: Scope): void {
    for (const binding of statement.bindings) {
      let annotatedType: Type | undefined;
      if (binding.typeAnnotation) {
        annotatedType = this.resolveTypeNode(binding.typeAnnotation, "value");
      }

      let initializerType: Type | undefined;
      if (binding.initializer) {
        initializerType = this.checkValueExpression(
          binding.initializer,
          scope,
          annotatedType,
        );
      }

      if (statement.declarationKind === "const" && !binding.initializer) {
        this.addError(
          binding.span.start,
          `Immutable 'const'/'let' declaration '${binding.name}' requires an initializer`,
        );
      }

      let bindingType: Type;
      if (annotatedType) {
        bindingType = annotatedType;
        if (binding.initializer && initializerType) {
          const literal = numericLiteralOf(binding.initializer);
          const fixedTarget = annotatedType.kind === 'primitive' && ['byte','int','uint','long','ulong'].includes((annotatedType as any).name);
          const numericWrapOk = fixedTarget && initializerType.kind === 'primitive' && (initializerType as any).name !== 'bool';
          const ok = annotatedType.kind === 'interface'
            ? this.isInterfaceCompatible(initializerType, annotatedType)
            : (numericWrapOk || isAssignable(initializerType, annotatedType, literal));
          if (
            initializerType.kind !== "error" &&
            annotatedType.kind !== "error" &&
            !ok
          ) {
            this.addError(
              binding.initializer.span.start,
              `Cannot assign value of type '${typeToString(initializerType)}' to '${binding.name}' of type '${typeToString(annotatedType)}'`,
            );
          }
        }
      } else if (initializerType) {
        bindingType = initializerType;
      } else {
        bindingType = DYNAMIC;
      }

      this.info.bindingTypes.set(binding, bindingType);
      if (binding.typeAnnotation) {
        const at = this.resolveTypeNode(binding.typeAnnotation, "value");
        if (at.kind === "primitive" && ["byte","int","uint","long","ulong"].includes((at as any).name)) {
          this.info.explicitFixedWidth.add(binding);
        }
      }

      if (binding.pattern) {
        this.checkBindingPattern(binding.pattern, bindingType, scope, statement.declarationKind);
        continue;
      }

      if (scope.hasCurrent(binding.name)) {
        this.addError(binding.span.start, `Cannot redeclare '${binding.name}' in the same scope`);
        continue;
      }

      scope.define({
        kind: "variable",
        name: binding.name,
        type: bindingType,
        mutable: statement.declarationKind === "var",
        immutableReason: statement.declarationKind === "const" ? "const" : undefined,
        asyncCallable: this.asyncCallableOfExpression(binding.initializer, scope),
      });
    }
  }

  private checkBindingPattern(
    pattern: BindingPattern,
    sourceType: Type,
    scope: Scope,
    declarationKind: "var" | "const",
  ): void {
    const mutable = declarationKind === "var";
    const define = (name: string, type: Type, span: SourceSpan): void => {
      if (scope.hasCurrent(name)) {
        this.addError(span.start, `Cannot redeclare '${name}' in the same scope`);
        return;
      }
      scope.define({
        kind: "variable",
        name,
        type,
        mutable,
        immutableReason: mutable ? undefined : "const",
      });
    };

    const checkDefault = (patternNode: BindingPattern): void => {
      if (!("defaultValue" in patternNode) || !patternNode.defaultValue) return;
      const expected =
        sourceType.kind === "error" ? undefined : sourceType;
      const defaultType = this.checkValueExpression(
        patternNode.defaultValue,
        scope,
        expected,
      );
      if (
        defaultType.kind !== "error" &&
        sourceType.kind !== "error" &&
        sourceType.kind !== "dynamic" &&
        !isAssignable(defaultType, sourceType, numericLiteralOf(patternNode.defaultValue))
      ) {
        this.addError(
          patternNode.defaultValue.span.start,
          `Default value of type '${typeToString(defaultType)}' is not assignable to destructured type '${typeToString(sourceType)}'`,
        );
      }
    };

    const bind = (node: BindingPattern, type: Type): void => {
      // Defaults on nested nodes were already handled by the caller element
      // checks below via checkDefault for the node itself when recursing.
      switch (node.kind) {
        case "NamePattern": {
          define(node.name, type, node.span);
          return;
        }
        case "RestPattern": {
          bind(node.target, type);
          return;
        }
        case "ArrayPattern": {
          let elementType: Type;
          if (type.kind === "array") {
            elementType = type.element;
          } else if (type.kind === "dynamic") {
            elementType = DYNAMIC;
          } else if (type.kind === "error") {
            elementType = ERROR_TYPE;
          } else {
            this.addError(
              node.span.start,
              `Cannot destructure value of type '${typeToString(type)}' as an array pattern`,
            );
            elementType = ERROR_TYPE;
          }
          for (const element of node.elements) {
            if (!element) continue;
            if (element.kind === "RestPattern") {
              if ("defaultValue" in element) {
                // Rest patterns carry no default of their own.
              }
              bind(element.target, arrayType(elementType));
            } else {
              if ("defaultValue" in element && element.defaultValue) {
                const savedType = type;
                void savedType;
                const defaultType = this.checkValueExpression(
                  element.defaultValue,
                  scope,
                  elementType.kind === "array" ? elementType : undefined,
                );
                if (
                  defaultType.kind !== "error" &&
                  elementType.kind !== "error" &&
                  elementType.kind !== "dynamic" &&
                  !(element.kind === "ArrayPattern" || element.kind === "ObjectPattern") &&
                  !isAssignable(defaultType, elementType, numericLiteralOf(element.defaultValue))
                ) {
                  this.addError(
                    element.defaultValue.span.start,
                    `Default value of type '${typeToString(defaultType)}' is not assignable to destructured type '${typeToString(elementType)}'`,
                  );
                }
              }
              bind(element, elementType);
            }
          }
          return;
        }
        case "ObjectPattern": {
          for (const property of node.properties) {
            if (property.key === "...") {
              const restTarget =
                property.target.kind === "RestPattern"
                  ? property.target.target
                  : property.target;
              bind(restTarget, type.kind === "object" ? DYNAMIC : type.kind === "instance" ? DYNAMIC : DYNAMIC);
              continue;
            }
            let propertyType: Type;
            if (type.kind === "object") {
              const fieldType = type.fields.get(property.key);
              const hasDefault =
                "defaultValue" in property.target && property.target.defaultValue;
              if (!fieldType && hasDefault) {
                // `const { z = 99 } = obj` uses the default when `z` is absent.
                propertyType = DYNAMIC;
              } else if (!fieldType) {
                this.addError(
                  property.span.start,
                  `Property '${property.key}' does not exist on type '${typeToString(type)}'${suggestionSuffix(property.key, type.fields.keys())}`,
                );
                propertyType = ERROR_TYPE;
              } else {
                propertyType = fieldType;
              }
            } else if (type.kind === "dynamic") {
              propertyType = DYNAMIC;
            } else if (type.kind === "error") {
              propertyType = ERROR_TYPE;
            } else if (type.kind === "instance") {
              const info = this.classes.get(type.id);
              const field = info ? this.findField(info, property.key) : undefined;
              const hasDefault =
                "defaultValue" in property.target && property.target.defaultValue;
              if (!field && hasDefault) {
                propertyType = DYNAMIC;
              } else if (!field) {
                this.addError(
                  property.span.start,
                  `Class '${type.name}' has no member '${property.key}'${suggestionSuffix(property.key, info ? this.instanceMemberNames(info) : [])}`,
                );
                propertyType = ERROR_TYPE;
              } else {
                propertyType = field.type;
              }
            } else if (type.kind === "array" || type.kind === "string") {
              if (property.key === "length") {
                propertyType = INT;
              } else {
                this.addError(
                  property.span.start,
                  `Property '${property.key}' does not exist on type '${typeToString(type)}'`,
                );
                propertyType = ERROR_TYPE;
              }
            } else {
              this.addError(
                node.span.start,
                `Cannot destructure value of type '${typeToString(type)}' as an object pattern`,
              );
              bind(property.target, ERROR_TYPE);
              continue;
            }
            const target = property.target;
            if ("defaultValue" in target && target.defaultValue) {
              const defaultType = this.checkValueExpression(target.defaultValue, scope);
              if (
                defaultType.kind !== "error" &&
                propertyType.kind !== "error" &&
                propertyType.kind !== "dynamic" &&
                target.kind === "NamePattern" &&
                !isAssignable(defaultType, propertyType, numericLiteralOf(target.defaultValue))
              ) {
                this.addError(
                  target.defaultValue.span.start,
                  `Default value of type '${typeToString(defaultType)}' is not assignable to destructured type '${typeToString(propertyType)}'`,
                );
              }
            }
            bind(target, propertyType);
          }
          return;
        }
      }
    };

    void checkDefault;
    bind(pattern, sourceType);
  }

  // -------------------------------------------------------------------------
  // Functions and callable checking
  // -------------------------------------------------------------------------

  private checkParameters(
    params: Parameter[],
    outerScope: Scope,
    contextualTypes?: Array<Type | undefined>,
  ): { scope: Scope; types: Type[]; minArgs: number; rest: boolean } {
    const scope = new Scope(outerScope);
    const types: Type[] = [];
    const seen = new Set<string>();
    let minArgs = 0;
    let hasRest = false;

    for (let i = 0; i < params.length; i++) {
      const param = params[i]!;
      let type: Type | undefined;
      let defaultAlreadyChecked = false;

      if (param.typeAnnotation) {
        const stored = this.info.parameterTypes.get(param);
        type = stored ?? this.resolveTypeNode(param.typeAnnotation, "value");
      } else if (contextualTypes?.[i]) {
        type = contextualTypes[i];
      } else if (param.defaultValue) {
        const defaultType = this.checkValueExpression(param.defaultValue, scope);
        type = defaultType.kind === "error" ? ERROR_TYPE : defaultType;
        defaultAlreadyChecked = true;
      } else {
        type = this.info.parameterTypes.get(param) ?? DYNAMIC;
      }

      if (!type) type = DYNAMIC;
      if (param.rest) hasRest = true;

      if (param.defaultValue) {
        if (!defaultAlreadyChecked) {
          const defaultType = this.checkValueExpression(param.defaultValue, scope, type);
          if (
            defaultType.kind !== "error" &&
            type.kind !== "error" &&
            !isAssignable(defaultType, type, numericLiteralOf(param.defaultValue))
          ) {
            this.addError(
              param.defaultValue.span.start,
              `Default value of type '${typeToString(defaultType)}' is not assignable to parameter '${param.name}' of type '${typeToString(type)}'`,
            );
          }
        }
      } else if (!param.rest) {
        minArgs = i + 1;
      }

      const bindingType = param.rest
        ? type.kind === "array"
          ? type
          : arrayType(type)
        : type;
      this.info.parameterTypes.set(param, bindingType);
      types.push(param.rest && type.kind === "array" ? type.element : type);

      if (seen.has(param.name)) {
        this.addError(param.span.start, `Duplicate parameter name '${param.name}'`);
        continue;
      }
      seen.add(param.name);

      scope.define({
        kind: "variable",
        name: param.name,
        type: bindingType,
        mutable: false,
        immutableReason: "parameter",
        asyncCallable: this.asyncCallableOfExpression(param.defaultValue, scope),
      });
    }

    return { scope, types, minArgs, rest: hasRest };
  }

  private checkFunctionDeclaration(declaration: FunctionDeclaration, scope: Scope): void {
    if (scope.hasCurrent(declaration.name)) {
      this.addError(declaration.span.start, `Cannot redeclare '${declaration.name}' in the same scope`);
    }

    const explicitReturnType = declaration.returnType
      ? this.resolveTypeNode(declaration.returnType, "return")
      : undefined;

    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.thisStack.push(undefined);
    const paramResult = this.checkParameters(declaration.params, scope);

    const declarationCallable = this.createAsyncCallable(
      Boolean(declaration.async),
      declaration,
    );
    const symbol: FunctionSymbol = {
      kind: "function",
      name: declaration.name,
      params: paramResult.types,
      minArgs: paramResult.minArgs,
      paramNames: paramNamesOf(declaration.params),
      rest: paramResult.rest,
      returnType: explicitReturnType,
      declaration,
      isAsync: Boolean(declaration.async),
      asyncCallable: declarationCallable,
    };

    if (!scope.hasCurrent(declaration.name)) {
      scope.define(symbol);
    }

    const context: CallableContext = {
      kind: "function",
      name: declaration.name,
      explicitReturnType,
      inferredReturnTypes: [],
      sawBareReturn: false,
      asyncCallable: declarationCallable,
    };

    this.loopDepth = 0;
    this.functionStack.push(context);
    this.checkBlockContents(declaration.body, paramResult.scope);
    this.functionStack.pop();
    this.thisStack.pop();
    this.loopDepth = savedLoopDepth;

    const finalReturnType = this.finalizeCallable(
      context,
      blockDefinitelyReturns(declaration.body),
      declaration.span,
      true,
    );
    symbol.returnType = finalReturnType;
    this.info.functionReturnTypes.set(declaration, finalReturnType);
  }

  private checkFunctionExpression(
    expr: FunctionExpression,
    scope: Scope,
    expected?: Type,
  ): FunctionType {
    const expectedFunction = expected?.kind === "function" ? expected : undefined;
    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;

    const paramResult = this.checkParameters(
      expr.params,
      scope,
      expectedFunction?.params,
    );

    const explicitReturnType = expr.returnType
      ? this.resolveTypeNode(expr.returnType, "return")
      : undefined;

    const expressionCallable = this.createAsyncCallable(
      Boolean(expr.async),
      expr,
    );
    const context: CallableContext = {
      kind: expr.expressionBody ? "arrow" : "anonymous",
      name: "",
      explicitReturnType,
      inferredReturnTypes: [],
      sawBareReturn: false,
      asyncCallable: expressionCallable,
    };

    this.functionStack.push(context);
    let definitelyReturns = true;

    if (expr.expressionBody) {
      const bodyExpected = explicitReturnType ?? expectedFunction?.returnType;
      const bodyType = this.checkExpression(
        expr.expressionBody,
        paramResult.scope,
        bodyExpected,
      );
      if (explicitReturnType) {
        if (explicitReturnType.kind === "void") {
          if (bodyType.kind !== "void" && bodyType.kind !== "error") {
            this.addError(
              expr.expressionBody.span.start,
              "A 'void' function cannot return a value",
            );
          }
        } else if (
          bodyType.kind !== "error" &&
          explicitReturnType.kind !== "error" &&
          (explicitReturnType.kind === 'interface' ? !this.isInterfaceCompatible(bodyType, explicitReturnType as any) : !isAssignable(bodyType, explicitReturnType, numericLiteralOf(expr.expressionBody)))
        ) {
          this.addError(
            expr.expressionBody.span.start,
            `Cannot return value of type '${typeToString(bodyType)}' from a function returning '${typeToString(explicitReturnType)}'`,
          );
        }
      } else {
        context.inferredReturnTypes.push(bodyType.kind === "error" ? ERROR_TYPE : bodyType);
      }
    } else {
      this.checkBlockContents(expr.body, paramResult.scope);
      definitelyReturns = blockDefinitelyReturns(expr.body);
    }

    this.functionStack.pop();
    this.loopDepth = savedLoopDepth;

    const returnType = this.finalizeCallable(
      context,
      definitelyReturns,
      expr.span,
      true,
    );
    const fnType = functionType(
      paramResult.types,
      returnType,
      paramResult.minArgs,
      paramResult.rest,
    );
    this.registerAsyncFunctionType(fnType, expressionCallable);
    return fnType;
  }

  private callableLabel(context: CallableContext): string {
    switch (context.kind) {
      case "function":
        return `Function '${context.name}'`;
      case "method":
        return `Method '${context.className}.${context.name}'`;
      case "constructor":
        return `Constructor '${context.className}'`;
      case "arrow":
        return "Arrow function";
      case "anonymous":
        return "Function expression";
    }
  }

  private callableLowerDescription(context: CallableContext): string {
    switch (context.kind) {
      case "function":
        return `function '${context.name}'`;
      case "method":
        return `method '${context.className}.${context.name}'`;
      case "arrow":
        return "arrow function";
      case "anonymous":
        return "function expression";
      case "constructor":
        return `constructor '${context.className}'`;
    }
  }

  private finalizeCallable(
    context: CallableContext,
    definitelyReturns: boolean,
    span: SourceSpan,
    _isBlock: boolean,
  ): Type {
    const label = this.callableLabel(context);

    if (context.explicitReturnType) {
      const explicit = context.explicitReturnType;
      if (
        explicit.kind !== "void" &&
        explicit.kind !== "error" &&
        !definitelyReturns
      ) {
        this.addError(
          span.start,
          `${label} must return a value of type '${typeToString(explicit)}' on all paths`,
        );
      }
      return explicit;
    }

    if (context.inferredReturnTypes.length === 0) {
      if (context.sawBareReturn) return VOID;
      return VOID;
    }

    if (context.sawBareReturn) {
      this.addError(
        span.start,
        `${label} mixes bare returns with value returns; add an explicit return type`,
      );
      return ERROR_TYPE;
    }

    let inferred = context.inferredReturnTypes[0]!;
    if (inferred.kind === "error") return ERROR_TYPE;

    for (let i = 1; i < context.inferredReturnTypes.length; i++) {
      const next = context.inferredReturnTypes[i]!;
      if (next.kind === "error") return ERROR_TYPE;
      const joined = joinTypes(inferred, next);
      if (!joined) {
        this.addError(
          span.start,
          `Cannot infer return type of ${this.callableLowerDescription(context)}: incompatible return types '${typeToString(inferred)}' and '${typeToString(next)}'`,
        );
        return ERROR_TYPE;
      }
      inferred = joined;
    }

    if (
      inferred.kind !== "void" &&
      inferred.kind !== "error" &&
      !definitelyReturns
    ) {
      this.addError(
        span.start,
        `${label} must return a value on all paths (inferred return type '${typeToString(inferred)}')`,
      );
    }

    return inferred;
  }

  private checkReturnStatement(
    statement: ReturnStatement,
    scope: Scope,
  ): void {
    const context = this.currentFunction();

    if (!context) {
      if (statement.value) {
        this.checkValueExpression(statement.value, scope);
      }
      this.addError(statement.span.start, "A 'return' statement can only be used inside a function");
      return;
    }

    if (context.kind === "constructor") {
      if (statement.value) {
        this.checkValueExpression(statement.value, scope);
        this.addError(statement.span.start, "Constructor cannot return a value");
      }
      return;
    }

    if (!statement.value) {
      if (context.explicitReturnType) {
        if (
          context.explicitReturnType.kind !== "void" &&
          context.explicitReturnType.kind !== "error"
        ) {
          this.addError(
            statement.span.start,
            `A function returning '${typeToString(context.explicitReturnType)}' must return a value`,
          );
        }
      } else {
        context.sawBareReturn = true;
      }
      return;
    }

    const expected =
      context.explicitReturnType && context.explicitReturnType.kind !== "void"
        ? context.explicitReturnType
        : undefined;
    const valueType = this.checkValueExpression(statement.value, scope, expected);

    if (context.explicitReturnType) {
      if (context.explicitReturnType.kind === "void") {
        if (valueType.kind !== "error") {
          this.addError(statement.span.start, "A 'void' function cannot return a value");
        }
      } else if (
        valueType.kind !== "error" &&
        context.explicitReturnType.kind !== "error" &&
        (context.explicitReturnType.kind === 'interface' ? !this.isInterfaceCompatible(valueType, context.explicitReturnType as any) : !isAssignable(
          valueType,
          context.explicitReturnType,
          numericLiteralOf(statement.value),
        ))
      ) {
        this.addError(
          statement.value.span.start,
          `Cannot return value of type '${typeToString(valueType)}' from a function returning '${typeToString(context.explicitReturnType)}'`,
        );
      }
      return;
    }

    context.inferredReturnTypes.push(valueType.kind === "error" ? ERROR_TYPE : valueType);
  }

  // -------------------------------------------------------------------------
  // Call checking
  // -------------------------------------------------------------------------

  private checkUntypedArguments(args: Expression[], scope: Scope): Type[] {
    return args.map((arg) => this.checkValueExpression(arg, scope));
  }

  private matchEnumName(value: Expression, valueType?: Type): string | undefined {
    const type = valueType ?? this.info.expressionTypes.get(value);
    if (type && type.kind === "instance" && type.id.startsWith("enum:")) {
      return type.id.slice("enum:".length);
    }
    const fromExpr = (expr: Expression | undefined): string | undefined => {
      if (!expr) return undefined;
      if (expr.kind === "MemberExpression" && expr.object.kind === "Identifier") {
        if (this.enums.has(expr.object.name)) return expr.object.name;
      }
      if (expr.kind === "CallExpression") {
        return fromExpr(expr.callee as Expression);
      }
      if (expr.kind === "Identifier") {
        // A bare identifier that is itself an enum name is not a value.
      }
      return undefined;
    };
    return fromExpr(value);
  }

  private matchPatternVariantName(
    pattern: Expression,
    enumInfo: { name: string; variants: Array<{ name: string; fields: Parameter[] }> } | undefined,
  ): string | undefined {
    if (!enumInfo) return undefined;
    if (pattern.kind === "Identifier") {
      if (enumInfo.variants.some((v) => v.name === pattern.name)) return pattern.name;
      return undefined;
    }
    if (pattern.kind === "MemberExpression") {
      if (
        pattern.object.kind === "Identifier" &&
        pattern.object.name === enumInfo.name &&
        enumInfo.variants.some((v) => v.name === pattern.property)
      ) {
        return pattern.property;
      }
      return undefined;
    }
    if (pattern.kind === "CallExpression") {
      const callee = pattern.callee as Expression;
      if (callee.kind === "Identifier") {
        if (enumInfo.variants.some((v) => v.name === callee.name)) return callee.name;
      }
      if (callee.kind === "MemberExpression") {
        if (
          callee.object.kind === "Identifier" &&
          callee.object.name === enumInfo.name &&
          enumInfo.variants.some((v) => v.name === callee.property)
        ) {
          return callee.property;
        }
      }
    }
    return undefined;
  }

  private checkCallArguments(
    signature: CallableSignature,
    args: Expression[],
    scope: Scope,
    display: string,
    argumentTarget: string,
    span: SourceSpan,
    extraHint?: string,
  ): Type {
    const restIndex = signature.rest ? signature.params.length - 1 : -1;
    const argTypes: Type[] = [];
    for (let i = 0; i < args.length; i++) {
      let expected: Type | undefined;
      if (restIndex >= 0 && i >= restIndex) {
        expected = signature.params[restIndex];
      } else if (i < signature.params.length) {
        expected = signature.params[i];
      }
      argTypes.push(this.checkValueExpression(args[i]!, scope, expected));
    }

    const minArgs = signature.minArgs;
    const maxArgs = restIndex >= 0 ? Number.POSITIVE_INFINITY : signature.params.length;
    if (args.length < minArgs || args.length > maxArgs) {
      const detail =
        signature.params.length === 0
          ? " (parameters: none)"
          : ` (parameters: ${signature.params
              .map((paramType, i) => {
                const paramName = signature.paramNames?.[i];
                const label = paramName ? `${paramName}: ` : "";
                const optional = i >= minArgs ? "?" : "";
                return `${label}${typeToString(paramType)}${optional}`;
              })
              .join(", ")})`;
      const hintSuffix = extraHint ? `. ${extraHint}` : "";
      if (minArgs === maxArgs) {
        this.addError(
          span.start,
          `${display} expects ${maxArgs} argument(s), but got ${args.length}${detail}${hintSuffix}`,
        );
      } else {
        this.addError(
          span.start,
          `${display} expects ${minArgs} to ${maxArgs} argument(s), but got ${args.length}${detail}${hintSuffix}`,
        );
      }
    }

    const compared = restIndex >= 0 ? argTypes.length : Math.min(argTypes.length, signature.params.length);
    for (let i = 0; i < compared; i++) {
      const argType = argTypes[i]!;
      const paramType =
        restIndex >= 0 && i >= restIndex
          ? signature.params[restIndex]!
          : signature.params[i]!;
      if (argType.kind === "error" || paramType.kind === "error") continue;
      const argExpr = args[i]!;
      const argOk = paramType.kind === 'interface' ? this.isInterfaceCompatible(argType, paramType as any) : isAssignable(argType, paramType, numericLiteralOf(argExpr));
      if (!argOk) {
        const hintSuffix = extraHint ? `. ${extraHint}` : "";
        this.addError(
          argExpr.span.start,
          `Argument ${i + 1} to ${argumentTarget} must be of type '${typeToString(paramType)}', but got '${typeToString(argType)}'${hintSuffix}`,
        );
      }
    }

    return signature.returnType;
  }

  private checkValueCallable(
    type: Type,
    expr: CallExpression,
    scope: Scope,
    labelWithQuotes: string,
  ): Type {
    if (type.kind === "error") {
      this.checkUntypedArguments(expr.args, scope);
      return ERROR_TYPE;
    }
    if (type.kind === "dynamic") {
      this.checkUntypedArguments(expr.args, scope);
      return DYNAMIC;
    }
    if (type.kind !== "function") {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(expr.callee.span.start, `${labelWithQuotes} is not callable`);
      return ERROR_TYPE;
    }
    return this.checkCallArguments(
      {
        params: type.params,
        minArgs: type.minArgs,
        returnType: type.returnType,
        rest: type.rest,
      },
      expr.args,
      scope,
      `Function value ${labelWithQuotes}`,
      labelWithQuotes,
      expr.span,
    );
  }

  private checkClassInstantiation(
    info: ClassInfo,
    args: Expression[],
    scope: Scope,
    span: SourceSpan,
    bareCall?: CallExpression,
  ): Type {
    if (bareCall) {
      this.info.callTargets.set(bareCall, {
        kind: "classConstructor",
        name: info.name,
      });
    }
    const initMethod = info.methods.get("init");
    const hasInitHint = !!initMethod && !info.constructorInfo;
    const extraHint = hasInitHint
      ? `Class '${info.name}' defines an init(...) method, not a constructor; construct with matching constructor arguments or call init explicitly`
      : undefined;
    this.checkCallArguments(
      this.constructorSignature(info),
      args,
      scope,
      `Constructor of class '${info.name}'`,
      `constructor of '${info.name}'`,
      span,
      extraHint,
    );
    return info.instanceType;
  }

  private checkSuperConstructorCall(expr: CallExpression, scope: Scope): Type {
    const thisContext = this.currentThisContext();
    if (!thisContext || thisContext.kind !== "constructor") {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(expr.span.start, "'super()' can only be called inside a constructor");
      return ERROR_TYPE;
    }
    if (!thisContext.classInfo.base) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        expr.span.start,
        `Class '${thisContext.classInfo.name}' has no base class to call 'super()' on`,
      );
      return ERROR_TYPE;
    }
    if (thisContext.allowedSuperCall !== expr) {
      this.addError(
        expr.span.start,
        "Call to 'super()' must be the first statement in a derived constructor",
      );
    }
    this.checkCallArguments(
      this.constructorSignature(thisContext.classInfo.base),
      expr.args,
      scope,
      `Constructor of class '${thisContext.classInfo.base.name}'`,
      `constructor of '${thisContext.classInfo.base.name}'`,
      expr.span,
    );
    return VOID;
  }

  private checkSuperMethodCall(
    callee: MemberExpression,
    expr: CallExpression,
    scope: Scope,
  ): Type {
    const thisContext = this.currentThisContext();
    if (!thisContext) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(callee.object.span.start, "'super' can only be used inside a class");
      return ERROR_TYPE;
    }
    const base = thisContext.classInfo.base;
    if (!base) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        callee.object.span.start,
        `Class '${thisContext.classInfo.name}' has no base class`,
      );
      return ERROR_TYPE;
    }
    const method = this.findMethod(base, callee.property);
    if (!method) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        callee.propertySpan.start,
        `Base class '${base.name}' has no method '${callee.property}'${suggestionSuffix(callee.property, this.instanceMemberNames(base))}`,
      );
      return ERROR_TYPE;
    }
    const functionValue = functionType(
      method.signature.params,
      method.signature.returnType,
      method.signature.minArgs,
      method.signature.rest,
    );
    this.info.expressionTypes.set(callee, functionValue);
    this.recordAsyncCall(expr, method.asyncCallable);
    return this.checkCallArguments(
      method.signature,
      expr.args,
      scope,
      `Method '${base.name}.${callee.property}'`,
      `'${base.name}.${callee.property}'`,
      expr.span,
    );
  }

  private checkStaticClassMemberCall(
    info: ClassInfo,
    callee: MemberExpression,
    expr: CallExpression,
    scope: Scope,
  ): Type {
    const staticMethod = this.findStaticMethod(info, callee.property);
    if (staticMethod) {
      this.checkMemberVisibility(staticMethod.owner, staticMethod.visibility, callee.property, callee.propertySpan);
      this.info.expressionTypes.set(
        callee,
        functionType(
          staticMethod.signature.params,
          staticMethod.signature.returnType,
          staticMethod.signature.minArgs,
          staticMethod.signature.rest,
        ),
      );
      this.recordAsyncCall(expr, staticMethod.asyncCallable);
      return this.checkCallArguments(
        staticMethod.signature,
        expr.args,
        scope,
        `Method '${info.name}.${callee.property}'`,
        `'${info.name}.${callee.property}'`,
        expr.span,
      );
    }
    const staticField = this.findStaticField(info, callee.property);
    if (staticField) {
      this.checkMemberVisibility(staticField.owner, staticField.visibility, callee.property, callee.propertySpan);
      this.info.expressionTypes.set(
        callee,
        functionType([], staticField.type, 0),
      );
      this.recordAsyncCall(expr, staticField.asyncCallable);
      return this.checkMemberValueCall(
        staticField.type,
        expr,
        scope,
        `${info.name}.${callee.property}`,
        callee.propertySpan,
      );
    }
    this.checkUntypedArguments(expr.args, scope);
    if (this.findField(info, callee.property) || this.findMethod(info, callee.property)) {
      this.addError(
        callee.propertySpan.start,
        `Instance member '${callee.property}' of class '${info.name}' cannot be accessed via the class; declare it 'static' or create an instance`,
      );
    } else {
      this.addError(
        callee.propertySpan.start,
        `Class '${info.name}' has no static method '${callee.property}'${suggestionSuffix(callee.property, [
          ...this.staticMemberNames(info),
          ...this.instanceMemberNames(info),
        ])}`,
      );
    }
    return ERROR_TYPE;
  }

  private checkMemberCall(
    expr: CallExpression,
    callee: MemberExpression,
    scope: Scope,
  ): Type {
    if (callee.property === "tap") {
      const receiverType = this.checkValueExpression(callee.object, scope);
      if (expr.args.length !== 1) {
        this.checkUntypedArguments(expr.args, scope);
        this.addError(
          expr.span.start,
          `Method '.tap' expects 1 argument, but got ${expr.args.length}`,
        );
      } else {
        const tapParamType =
          receiverType.kind === "void" ||
          receiverType.kind === "dynamic" ||
          receiverType.kind === "object"
            ? DYNAMIC
            : receiverType;
        this.checkValueExpression(
          expr.args[0]!,
          scope,
          functionType([tapParamType], DYNAMIC),
        );
      }
      return receiverType;
    }
    if (["times","upto","downto","toBase","fromBase","toInt","toFloat","padStart","padEnd","repeat","slice","charAt","find","findIndex","findLast","findLastIndex","some","every","reduce","chunk","zip","groupBy","toSorted","toReversed","toSpliced","with","union","intersection","difference","symmetricDifference","isSubsetOf","isSupersetOf","isDisjointFrom"].includes(callee.property)) {
      this.checkUntypedArguments(expr.args, scope);
      this.checkValueExpression(callee.object, scope);
      return DYNAMIC;
    }
    if (callee.object.kind === "SuperExpression") {
      return this.checkSuperMethodCall(callee, expr, scope);
    }

    if (callee.object.kind === "Identifier") {
      const objectSymbol = scope.lookup(callee.object.name);
      if (objectSymbol?.kind === "namespace") {
        return this.checkNamespaceMemberCall(objectSymbol, callee, expr, scope);
      }
      if (objectSymbol?.kind === "class") {
        return this.checkStaticClassMemberCall(objectSymbol.info, callee, expr, scope);
      }
      const enumInfo = this.enums.get(callee.object.name);
      if (enumInfo) {
        const variant = enumInfo.variants.find((v) => v.name === callee.property);
        if (!variant) {
          this.checkUntypedArguments(expr.args, scope);
          this.addError(
            callee.propertySpan.start,
            `Enum '${enumInfo.name}' has no variant '${callee.property}'${suggestionSuffix(callee.property, enumInfo.variants.map((v) => v.name))}`,
          );
          return ERROR_TYPE;
        }
        if (variant.fields.length === 0) {
          this.checkUntypedArguments(expr.args, scope);
          this.addError(
            callee.propertySpan.start,
            `Enum variant '${enumInfo.name}.${callee.property}' is not callable; use '${enumInfo.name}.${callee.property}' without arguments`,
          );
          return instanceType(enumInfo.name, undefined, `enum:${enumInfo.name}`);
        }
        const params = variant.fields.map((field) =>
          field.typeAnnotation ? this.resolveTypeNode(field.typeAnnotation, "value") : DYNAMIC,
        );
        const paramNames = variant.fields.map((field) => field.name);
        const minArgs = variant.fields.filter((field) => !field.defaultValue && !field.rest).length;
        this.checkCallArguments(
          { params, minArgs, returnType: instanceType(enumInfo.name, undefined, `enum:${enumInfo.name}`), paramNames },
          expr.args,
          scope,
          `Enum variant '${enumInfo.name}.${callee.property}'`,
          `'${enumInfo.name}.${callee.property}'`,
          expr.span,
        );
        return instanceType(enumInfo.name, undefined, `enum:${enumInfo.name}`);
      }
    }

    const receiverTypeRaw = this.checkValueExpression(callee.object, scope);
    if (receiverTypeRaw.kind === "error") {
      this.checkUntypedArguments(expr.args, scope);
      return ERROR_TYPE;
    }
    let receiverType: Type = receiverTypeRaw;
    if (receiverTypeRaw.kind === "nullable") {
      if (!callee.optional) {
        this.addError(
          callee.propertySpan.start,
          `Cannot access '${callee.property}' on nullable type '${typeToString(receiverTypeRaw)}'; check for null first or use '?.'`,
        );
        // Continue against inner to avoid cascading "no method" noise.
        receiverType = receiverTypeRaw.inner;
      } else {
        // Optional member call on nullable receiver: allow and type best-effort.
        this.checkUntypedArguments(expr.args, scope);
        return DYNAMIC;
      }
    }

    if (receiverType.kind === "string") {
      if (isStringAliasName(callee.property)) {
        return this.checkStringAliasCall(callee.property, expr, scope);
      }
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        callee.propertySpan.start,
        `Type 'String' has no method '${callee.property}'${suggestionSuffix(callee.property, STRING_METHOD_NAMES)}`,
      );
      return ERROR_TYPE;
    }

    if (receiverType.kind === "array") {
      if (isArrayHelperName(callee.property)) {
        return this.checkArrayHelperCall(receiverType, callee.property, expr, scope);
      }
      if (isArrayAliasName(callee.property)) {
        return this.checkArrayAliasCall(receiverType, callee.property, expr, scope);
      }
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        callee.propertySpan.start,
        `Array has no method '${callee.property}'${suggestionSuffix(callee.property, [...ARRAY_METHOD_NAMES, ...Object.values({ each: "each", forEach: "forEach", map: "map", collect: "collect", select: "select", filter: "filter" })])}`,
      );
      return ERROR_TYPE;
    }

    if (receiverType.kind === "primitive" && receiverType.name !== "bool" && callee.property === "short") {
      this.info.callTargets.set(expr, { kind: "numericShort" });
      const argTypes = this.checkUntypedArguments(expr.args, scope);
      if (argTypes.length > 1) {
        this.addError(expr.span.start, `Method '.short' expects 0 to 1 arguments, but got ${argTypes.length}`);
      }
      return STRING;
    }

    if (receiverType.kind === "instance") {
      const info = this.classes.get(receiverType.id);
      if (!info) {
        this.checkUntypedArguments(expr.args, scope);
        return ERROR_TYPE;
      }

      const field = this.findField(info, callee.property);
      if (field) {
        this.checkMemberVisibility(field.owner, field.visibility, callee.property, callee.propertySpan);
        this.info.expressionTypes.set(
          callee,
          functionType([], field.type, 0),
        );
        this.recordAsyncCall(expr, field.asyncCallable);
        return this.checkMemberValueCall(
          field.type,
          expr,
          scope,
          `${receiverType.name}.${callee.property}`,
          callee.propertySpan,
        );
      }

      const method = this.findMethod(info, callee.property);
      if (method) {
        this.checkMemberVisibility(method.owner, method.visibility, callee.property, callee.propertySpan);
        this.info.expressionTypes.set(
          callee,
          functionType(
            method.signature.params,
            method.signature.returnType,
            method.signature.minArgs,
            method.signature.rest,
          ),
        );
        this.recordAsyncCall(expr, method.asyncCallable);
        return this.checkCallArguments(
          method.signature,
          expr.args,
          scope,
          `Method '${receiverType.name}.${callee.property}'`,
          `'${receiverType.name}.${callee.property}'`,
          expr.span,
        );
      }

      if (callee.object.kind === "ThisExpression") {
        const staticMethod = this.findStaticMethod(info, callee.property);
        if (staticMethod) {
          this.info.memberTargets.set(callee, {
            kind: "staticThis",
            className: receiverType.name,
            name: callee.property,
          });
          this.info.expressionTypes.set(
            callee,
            functionType(
              staticMethod.signature.params,
              staticMethod.signature.returnType,
              staticMethod.signature.minArgs,
              staticMethod.signature.rest,
            ),
          );
          this.recordAsyncCall(expr, staticMethod.asyncCallable);
          return this.checkCallArguments(
            staticMethod.signature,
            expr.args,
            scope,
            `Method '${receiverType.name}.${callee.property}'`,
            `'${receiverType.name}.${callee.property}'`,
            expr.span,
          );
        }
        const staticField = this.findStaticField(info, callee.property);
        if (staticField) {
          this.info.memberTargets.set(callee, {
            kind: "staticThis",
            className: receiverType.name,
            name: callee.property,
          });
          this.info.expressionTypes.set(
            callee,
            functionType([], staticField.type, 0),
          );
          this.recordAsyncCall(expr, staticField.asyncCallable);
          return this.checkMemberValueCall(
            staticField.type,
            expr,
            scope,
            `${receiverType.name}.${callee.property}`,
            callee.propertySpan,
          );
        }
      }

      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        callee.propertySpan.start,
        `Class '${receiverType.name}' has no method '${callee.property}'${suggestionSuffix(callee.property, this.instanceMemberNames(info))}`,
      );
      return ERROR_TYPE;
    }

    if (receiverType.kind === "object") {
      const fieldType = receiverType.fields.get(callee.property);
      if (!fieldType) {
        this.checkUntypedArguments(expr.args, scope);
        this.addError(
          callee.propertySpan.start,
          `Property '${callee.property}' does not exist on type '${typeToString(receiverType)}'${suggestionSuffix(callee.property, receiverType.fields.keys())}`,
        );
        return ERROR_TYPE;
      }
      this.info.expressionTypes.set(
        callee,
        functionType([], fieldType, 0),
      );
      return this.checkMemberValueCall(
        fieldType,
        expr,
        scope,
        callee.property,
        callee.propertySpan,
      );
    }

    if (receiverType.kind === "interface") {
      const member = receiverType.members.get(callee.property);
      if (!member) {
        this.checkUntypedArguments(expr.args, scope);
        this.addError(
          callee.propertySpan.start,
          `Type '${receiverType.name}' has no method '${callee.property}'${suggestionSuffix(callee.property, receiverType.members.keys())}`,
        );
        return ERROR_TYPE;
      }
      if (member.type.kind === "function") {
        // method call
        const sig = member.type as FunctionType;
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        // basic arity/type check
        const min = sig.minArgs ?? sig.params.length;
        if (argTypes.length < min || (!sig.rest && argTypes.length > sig.params.length)) {
          this.addError(expr.span.start, `Method '${receiverType.name}.${callee.property}' expects ${min} to ${sig.params.length} argument(s), but got ${argTypes.length}`);
        }
        for (let i = 0; i < Math.min(argTypes.length, sig.params.length); i++) {
          const pt = sig.params[i]!;
          const at = argTypes[i]!;
          if (at.kind !== "error" && pt.kind !== "error") {
            const ok = pt.kind === "interface" ? this.isInterfaceCompatible(at, pt as any) : isAssignable(at, pt);
            if (!ok) this.addError(expr.args[i]!.span.start, `Argument ${i + 1} to ${receiverType.name}.${callee.property} must be of type '${typeToString(pt)}', but got '${typeToString(at)}'`);
          }
        }
        return sig.returnType;
      }
      // field that is callable? treat as value call
      this.checkUntypedArguments(expr.args, scope);
      return this.checkMemberValueCall(member.type, expr, scope, `${receiverType.name}.${callee.property}`, callee.propertySpan);
    }

    if (receiverType.kind === "dynamic") {
      if (callee.property === "short") {
        this.info.callTargets.set(expr, { kind: "numericShort" });
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        if (argTypes.length > 1) {
          this.addError(expr.span.start, `Method '.short' expects 0 to 1 arguments, but got ${argTypes.length}`);
        }
        return STRING;
      }
      const ambiguousArrayNames = new Set(["sum","min","max","average","sample","tally","flatten"]);
      if ((isArrayAliasName(callee.property) || isArrayHelperName(callee.property)) && !(callee.object.kind === "Identifier" && callee.object.name === "Math") && !ambiguousArrayNames.has(callee.property)) {
        const name = callee.property as any;
        if (isArrayHelperName(callee.property)) {
          // treat as dynamic helper call
          this.checkUntypedArguments(expr.args, scope);
          return DYNAMIC;
        }
        this.info.callTargets.set(expr, { kind: "arrayAlias", name });
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        if (name === "empty?" || name === "isEmpty") {
          if (argTypes.length !== 0) this.addError(expr.span.start, `Ruby helper '.${name}' expects 0 arguments, but got ${argTypes.length}`);
          return BOOL;
        }
        if (name === "include?" || name === "includes") {
          if (argTypes.length !== 1) this.addError(expr.span.start, `Ruby helper '.${name}' expects 1 argument, but got ${argTypes.length}`);
          return BOOL;
        }
        if (name === "size" || name === "count" || name === "length") {
          if (argTypes.length !== 0) this.addError(expr.span.start, `Ruby helper '.${name}' expects 0 arguments, but got ${argTypes.length}`);
          return INT;
        }
        if (name === "join") {
          if (argTypes.length > 1) this.addError(expr.span.start, `Ruby helper '.${name}' expects 0 to 1 arguments, but got ${argTypes.length}`);
          return STRING;
        }
        if (["first","last","uniq","compact","reverse","shuffle","sample","tally","sum","min","max","average","flatten"].includes(name)) {
          if (argTypes.length !== 0) this.addError(expr.span.start, `Ruby helper '.${name}' expects 0 arguments, but got ${argTypes.length}`);
        }
        if (name === "sum" || name === "average") return DYNAMIC;
        if (name === "tally") return DYNAMIC;
        return DYNAMIC;
      }
      if (isStringAliasName(callee.property)) {
        const name = callee.property;
        this.info.callTargets.set(expr, { kind: "stringAlias", name });
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        const arity = (min: number, max: number): void => {
          if (argTypes.length < min || argTypes.length > max) {
            if (min === max) {
              this.addError(
                expr.span.start,
                `Ruby helper '.${name}' expects ${min} argument${min === 1 ? "" : "s"}, but got ${argTypes.length}`,
              );
            } else {
              this.addError(
                expr.span.start,
                `Ruby helper '.${name}' expects ${min} to ${max} arguments, but got ${argTypes.length}`,
              );
            }
          }
        };
        switch (name) {
          case "include?":
          case "includes":
          case "contains":
            arity(1, 1);
            return BOOL;
          case "empty?":
          case "isEmpty":
            arity(0, 0);
            return BOOL;
          case "size":
          case "count":
          case "len":
          case "length":
            arity(0, 0);
            return INT;
          case "replace":
          case "replaceAll":
            arity(2, 2);
            return STRING;
          case "startsWith":
          case "endsWith":
            arity(1, 2);
            return BOOL;
          case "substring":
            arity(1, 2);
            return STRING;
          case "split":
            arity(0, 1);
            return arrayType(STRING);
          case "first":
          case "last":
            arity(0, 0);
            return DYNAMIC;
          default:
            arity(0, 0);
            return STRING;
        }
      }
      if (isArrayHelperName(callee.property)) {
        const helper = callee.property;
        this.info.callTargets.set(expr, { kind: "arrayHelper", name: helper });
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        if (argTypes.length !== 1) {
          this.addError(
            expr.span.start,
            `Array helper '.${helper}' expects 1 argument, but got ${argTypes.length}`,
          );
        }
        if (helper === "each" || helper === "forEach") return VOID;
        return DYNAMIC;
      }
      if (isArrayAliasName(callee.property) && !(callee.object.kind === "Identifier" && callee.object.name === "Math") && !new Set(["sum","min","max","average","sample","tally","flatten"]).has(callee.property)) {
        const name = callee.property;
        this.info.callTargets.set(expr, { kind: "arrayAlias", name });
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        const count = argTypes.length;
        const arityError = (expected: string): void => {
          this.addError(
            expr.span.start,
            `Method '.${name}' expects ${expected}, but got ${count}`,
          );
        };
        switch (name) {
          case "include?":
          case "includes":
          case "contains":
            if (count !== 1) arityError("1 argument");
            return BOOL;
          case "empty?":
          case "isEmpty":
            if (count !== 0) arityError("0 arguments");
            return BOOL;
          case "size":
          case "count":
          case "len":
          case "length":
            if (count !== 0) arityError("0 arguments");
            return INT;
          case "join":
            if (count > 1) arityError("0 to 1 arguments");
            return STRING;
          case "push":
          case "append":
          case "unshift":
            return INT;
          case "pop":
          case "shift":
            if (count !== 0) arityError("0 arguments");
            return DYNAMIC;
          case "slice":
            if (count > 2) arityError("0 to 2 arguments");
            return DYNAMIC;
          case "concat":
            return DYNAMIC;
          case "first":
          case "last":
            if (count !== 0) arityError("0 arguments");
            return DYNAMIC;
          default:
            // Zero-argument helpers: uniq, compact, reverse, shuffle, and sorts.
            if (count !== 0) arityError("0 arguments");
            return DYNAMIC;
        }
      }
      this.checkUntypedArguments(expr.args, scope);
      if (callee.property === "each") return VOID;
      return DYNAMIC;
    }

    this.checkUntypedArguments(expr.args, scope);
    this.addError(
      callee.propertySpan.start,
      `Type '${typeToString(receiverType)}' has no method '${callee.property}'`,
    );
    return ERROR_TYPE;
  }

  private checkNamespaceMemberCall(
    namespace: NamespaceSymbol,
    callee: MemberExpression,
    expr: CallExpression,
    scope: Scope,
  ): Type {
    this.info.memberTargets.set(callee, {
      kind: "namespaceMember",
      name: callee.property,
    });
    const exported = namespace.exports.get(callee.property);
    if (!exported) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        callee.propertySpan.start,
        `Module namespace '${namespace.name}' does not export '${callee.property}'${suggestionSuffix(callee.property, namespace.exports.keys())}`,
      );
      return ERROR_TYPE;
    }

    if (exported.kind === "class") {
      const result = this.checkClassInstantiation(
        exported.info,
        expr.args,
        scope,
        expr.span,
        expr,
      );
      this.info.callTargets.set(expr, {
        kind: "classConstructor",
        name: `${namespace.name}.${callee.property}`,
      });
      return result;
    }

    if (exported.kind === "function") {
      this.info.expressionTypes.set(
        callee,
        functionType(exported.params, exported.returnType, exported.minArgs, exported.rest),
      );
      if (exported.isAsync) {
        this.info.asyncCalls.add(expr);
        this.markCurrentAsync();
      }
      return this.checkCallArguments(
        {
          params: exported.params,
          minArgs: exported.minArgs,
          returnType: exported.returnType,
          paramNames: exported.paramNames,
          rest: exported.rest,
        },
        expr.args,
        scope,
        `Function '${namespace.name}.${callee.property}'`,
        `'${namespace.name}.${callee.property}'`,
        expr.span,
      );
    }

    this.info.expressionTypes.set(callee, exported.type);
    if (exported.kind === "variable" && exported.isAsync) {
      this.info.asyncCalls.add(expr);
      this.markCurrentAsync();
    }
    return this.checkValueCallable(
      exported.type,
      expr,
      scope,
      `'${namespace.name}.${callee.property}'`,
    );
  }

  private checkMemberValueCall(
    memberType: Type,
    expr: CallExpression,
    scope: Scope,
    description: string,
    location: SourceSpan,
  ): Type {
    if (memberType.kind === "error") {
      this.checkUntypedArguments(expr.args, scope);
      return ERROR_TYPE;
    }
    if (memberType.kind === "dynamic") {
      this.checkUntypedArguments(expr.args, scope);
      return DYNAMIC;
    }
    if (memberType.kind !== "function") {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(location.start, `'${description}' is not callable`);
      return ERROR_TYPE;
    }
    this.recordAsyncCall(expr, this.lookupAsyncFunctionType(memberType));
    return this.checkCallArguments(
      {
        params: memberType.params,
        minArgs: memberType.minArgs,
        returnType: memberType.returnType,
        rest: memberType.rest,
      },
      expr.args,
      scope,
      `Function value '${description}'`,
      `'${description}'`,
      expr.span,
    );
  }

  private checkStringAliasCall(
    name: StringAliasName,
    expr: CallExpression,
    scope: Scope,
  ): Type {
    this.info.callTargets.set(expr, { kind: "stringAlias", name });
    const zeroString = (): Type =>
      this.checkCallArguments(
        { params: [], minArgs: 0, returnType: STRING },
        expr.args,
        scope,
        `String method '.${name}'`,
        `'.${name}'`,
        expr.span,
      );
    switch (name) {
      case "downcase":
      case "upcase":
      case "trim":
      case "strip":
      case "lower":
      case "upper":
      case "trimStart":
      case "trimEnd":
      case "toLowerCase":
      case "toUpperCase":
      case "reverse":
        return zeroString();
      case "first":
      case "last":
        return zeroString();
      case "size":
      case "count":
      case "len":
      case "length":
        return this.checkCallArguments(
          { params: [], minArgs: 0, returnType: INT },
          expr.args,
          scope,
          `String method '.${name}'`,
          `'.${name}'`,
          expr.span,
        );
      case "empty?":
      case "isEmpty":
        return this.checkCallArguments(
          { params: [], minArgs: 0, returnType: BOOL },
          expr.args,
          scope,
          `String method '.${name}'`,
          `'.${name}'`,
          expr.span,
        );
      case "include?":
      case "includes":
      case "contains":
        return this.checkCallArguments(
          { params: [STRING], minArgs: 1, returnType: BOOL },
          expr.args,
          scope,
          `String method '.${name}'`,
          `'.${name}'`,
          expr.span,
        );
      case "replace":
      case "replaceAll":
        return this.checkCallArguments(
          { params: [STRING, STRING], minArgs: 2, returnType: STRING },
          expr.args,
          scope,
          `String method '.${name}'`,
          `'.${name}'`,
          expr.span,
        );
      case "split":
        return this.checkCallArguments(
          { params: [STRING], minArgs: 0, returnType: arrayType(STRING) },
          expr.args,
          scope,
          "String method '.split'",
          "'.split'",
          expr.span,
        );
      case "startsWith":
      case "endsWith":
        return this.checkCallArguments(
          { params: [STRING, INT], minArgs: 1, returnType: BOOL },
          expr.args,
          scope,
          `String method '.${name}'`,
          `'.${name}'`,
          expr.span,
        );
      case "substring":
        return this.checkCallArguments(
          { params: [INT, INT], minArgs: 1, returnType: STRING },
          expr.args,
          scope,
          "String method '.substring'",
          "'.substring'",
          expr.span,
        );
    }
  }

  private checkArrayAliasCall(
    receiver: Extract<Type, { kind: "array" }>,
    name: ArrayAliasName,
    expr: CallExpression,
    scope: Scope,
  ): Type {
    this.info.callTargets.set(expr, { kind: "arrayAlias", name });
    const zero = (returnType: Type): Type =>
      this.checkCallArguments(
        { params: [], minArgs: 0, returnType },
        expr.args,
        scope,
        `Array method '.${name}'`,
        `'.${name}'`,
        expr.span,
      );
    // Sorting helpers validate element types (with a tailored hint for
    // numeric sorts used on String[]) before the zero-argument shape check.
    if (isSortName(name)) {
      const valid = this.validateSortReceiver(receiver, name, expr.callee.span);
      void valid;
    }
    switch (name) {
      case "include?":
      case "includes":
      case "contains":
        return this.checkCallArguments(
          { params: [receiver.element], minArgs: 1, returnType: BOOL },
          expr.args,
          scope,
          `Array method '.${name}'`,
          `'.${name}'`,
          expr.span,
        );
      case "empty?":
      case "isEmpty":
        return zero(BOOL);
      case "size":
      case "count":
      case "len":
      case "length":
        return zero(INT);
      case "join":
        return this.checkCallArguments(
          { params: [STRING], minArgs: 0, returnType: STRING },
          expr.args,
          scope,
          "Array method '.join'",
          "'.join'",
          expr.span,
        );
      case "first":
      case "last":
      case "pop":
      case "shift":
        return zero(receiver.element);
      case "uniq":
      case "compact":
      case "reverse":
      case "shuffle":
      case "flatten":
        return zero(receiver.kind === "array" ? { kind: "array", element: DYNAMIC } : receiver);
      case "sample":
      case "min":
      case "max":
        return zero(receiver.element);
      case "tally":
        return zero(DYNAMIC);
      case "sum":
      case "average":
        return zero(DYNAMIC);
      case "slice":
        return this.checkCallArguments(
          { params: [INT, INT], minArgs: 0, returnType: receiver },
          expr.args,
          scope,
          "Array method '.slice'",
          "'.slice'",
          expr.span,
        );
      case "push":
      case "append":
      case "unshift": {
        for (let i = 0; i < expr.args.length; i++) {
          const arg = expr.args[i]!;
          const argType = this.checkValueExpression(arg, scope, receiver.element);
          if (
            argType.kind !== "error" &&
            receiver.element.kind !== "error" &&
            !isAssignable(argType, receiver.element, numericLiteralOf(arg))
          ) {
            this.addError(
              arg.span.start,
              `Argument ${i + 1} to '.${name}' must be of type '${typeToString(receiver.element)}', but got '${typeToString(argType)}'`,
            );
          }
        }
        return INT;
      }
      case "concat": {
        for (let i = 0; i < expr.args.length; i++) {
          const arg = expr.args[i]!;
          const argType = this.checkValueExpression(arg, scope);
          const asArray =
            argType.kind === "array" &&
            (argType.element.kind === "dynamic" ||
              receiver.element.kind === "dynamic" ||
              argType.element.kind === "error" ||
              isAssignable(argType.element, receiver.element) ||
              isAssignable(receiver.element, argType.element));
          const asElement =
            argType.kind !== "error" &&
            receiver.element.kind !== "error" &&
            (argType.kind === "dynamic" ||
              receiver.element.kind === "dynamic" ||
              isAssignable(argType, receiver.element, numericLiteralOf(arg)));
          if (argType.kind !== "error" && !asArray && !asElement) {
            this.addError(
              arg.span.start,
              `Argument ${i + 1} to '.concat' must be of type '${typeToString(receiver.element)}' or '${typeToString(receiver)}', but got '${typeToString(argType)}'`,
            );
          }
        }
        return receiver;
      }
      default:
        // All sort helpers (already validated above) are zero-argument and
        // return a new array of the receiver's type.
        return zero(receiver);
    }
  }

  private checkArrayHelperCall(
    receiver: Extract<Type, { kind: "array" }>,
    helper: CollectionHelperName,
    expr: CallExpression,
    scope: Scope,
  ): Type {
    this.info.callTargets.set(expr, { kind: "arrayHelper", name: helper });

    const fallback = (): Type => {
      if (helper === "each" || helper === "forEach") return VOID;
      if (helper === "map" || helper === "collect") return arrayType(DYNAMIC);
      return receiver;
    };

    if (expr.args.length !== 1) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        expr.span.start,
        `Array helper '.${helper}' expects 1 argument, but got ${expr.args.length} (parameters: callback)`,
      );
      return fallback();
    }

    const callbackArg = expr.args[0]!;
    const expectedCallback = functionType([receiver.element], DYNAMIC, 0);
    const callbackType = this.checkValueExpression(
      callbackArg,
      scope,
      expectedCallback,
    );

    if (callbackType.kind === "error") return fallback();
    if (callbackType.kind === "dynamic") return fallback();

    if (callbackType.kind !== "function") {
      this.addError(
        callbackArg.span.start,
        `Callback for '.${helper}' must be a function, but got '${typeToString(callbackType)}'`,
      );
      return fallback();
    }

    if (callbackType.params.length > 1) {
      this.addError(
        callbackArg.span.start,
        `Callback for '.${helper}' must accept at most one parameter, but has ${callbackType.params.length}`,
      );
    } else if (callbackType.params.length === 1) {
      const paramType = callbackType.params[0]!;
      if (
        paramType.kind !== "error" &&
        receiver.element.kind !== "error" &&
        !isAssignable(receiver.element, paramType)
      ) {
        this.addError(
          callbackArg.span.start,
          `Callback parameter of type '${typeToString(paramType)}' cannot accept array elements of type '${typeToString(receiver.element)}'`,
        );
      }
    }

    if (helper === "each" || helper === "forEach") return VOID;

    if (helper === "select" || helper === "filter") {
      if (
        callbackType.returnType.kind !== "error" &&
        callbackType.returnType.kind !== "dynamic" &&
        !(
          callbackType.returnType.kind === "primitive" &&
          callbackType.returnType.name === "bool"
        )
      ) {
        this.addError(
          callbackArg.span.start,
          `Callback for '.${helper}' must return 'bool', but returns '${typeToString(callbackType.returnType)}'`,
        );
      }
      return receiver;
    }

    if (callbackType.returnType.kind === "void") {
      this.addError(
        callbackArg.span.start,
        `Callback for '.${helper}' must return a value`,
      );
      return arrayType(DYNAMIC);
    }
    return arrayType(callbackType.returnType);
  }

  private checkCallExpression(expr: CallExpression, scope: Scope): Type {
    const callee = expr.callee;

    if (callee.kind === "SuperExpression") {
      return this.checkSuperConstructorCall(expr, scope);
    }

    if (callee.kind === "MemberExpression") {
      return this.checkMemberCall(expr, callee, scope);
    }

    if (callee.kind === "Identifier") {
      const name = callee.name;
      const symbol = scope.lookup(name);

      if (!symbol) {
        // Built-in js("...") intrinsic: emits raw JS expression.
        if (name === "js") {
          if (expr.args.length !== 1 || expr.args[0]!.kind !== "StringLiteral") {
            this.checkUntypedArguments(expr.args, scope);
            this.addError(
              expr.span.start,
              "Built-in 'js(...)' expects 1 plain string literal argument (no interpolation)",
            );
            return ERROR_TYPE;
          }
          this.info.callTargets.set(expr, { kind: "jsIntrinsic" });
          return DYNAMIC;
        }
        // v0.6 builtins
        const fixedCast = new Set(["byte","Byte","int","Int","uint","UInt","long","Long","ulong","ULong","i32","u32","i64","u64"]);
        if (fixedCast.has(name)) {
          this.checkUntypedArguments(expr.args, scope);
          if (expr.args.length !== 1) {
            this.addError(expr.span.start, `Cast '${name}' expects 1 argument, but got ${expr.args.length}`);
          }
          this.info.callTargets.set(expr, { kind: "builtinCast" } as any);
          if (name === "byte" || name === "Byte") return BYTE;
          if (name === "int" || name === "Int" || name === "i32") return INT;
          if (name === "uint" || name === "UInt" || name === "u32") return UINT;
          if (name === "long" || name === "i64" || name === "Long") return LONG;
          return ULONG;
        }
        const builtin1 = new Set(["hex","unhex","base32","unbase32","base58","unbase58","base64","unbase64","base64Decode","base64url","unbase64url","pp","dbg","Some","None","Ok","Err"]);
        const asyncBuiltins = new Set(["sha1","sha256","sha512","aesEncrypt","aesDecrypt"]);
        if (builtin1.has(name) || asyncBuiltins.has(name)) {
          this.checkUntypedArguments(expr.args, scope);
          if (name === "sha1") {
            this.info.warnings.push({ line: callee.span.start.line, column: callee.span.start.column, message: "SHA-1 is cryptographically insecure; replace with sha256", code: "INSECURE_CRYPTO" as any });
          }
          if (name === "aesEncrypt" || name === "aesDecrypt") {
            const modeArg = expr.args[2];
            if (modeArg && modeArg.kind === "StringLiteral" && (modeArg.value === "ECB" || modeArg.value === "CBC")) {
              this.info.warnings.push({ line: callee.span.start.line, column: callee.span.start.column, message: `AES mode '${modeArg.value}' is insecure; use GCM`, code: "INSECURE_CRYPTO" as any });
            }
          }
          if (asyncBuiltins.has(name)) {
            // mark as async call so codegen awaits
            const callable = { isAsync: true, calls: new Set<any>(), dependencies: new Set<any>() };
            this.asyncCallables.push(callable as any);
            this.asyncCallTargets.set(expr as any, callable as any);
          }
          // return type heuristics
          if (name === "pp" || name === "dbg" || name === "Some" || name === "Ok" || name === "Err" || name === "None") return DYNAMIC;
          return STRING;
        }
        this.checkUntypedArguments(expr.args, scope);
        this.addError(
          callee.span.start,
          `Cannot find function '${name}'${suggestionSuffix(name, [...scope.allNames(), "trace", "puts", "print", "println", "echo", "say"])}`,
        );
        return ERROR_TYPE;
      }

      if (symbol.kind === "class") {
        return this.checkClassInstantiation(
          symbol.info,
          expr.args,
          scope,
          expr.span,
          expr,
        );
      }

      if (symbol.kind === "namespace") {
        this.checkUntypedArguments(expr.args, scope);
        this.addError(callee.span.start, `Module namespace '${name}' is not callable`);
        return ERROR_TYPE;
      }

      if (symbol.kind === "function") {
        if (symbol.builtin) {
          if (symbol.builtin === "sleep" || symbol.builtin === "wait") {
            this.info.callTargets.set(expr, {
              kind: "builtin",
              name: symbol.builtin,
            });
            const result = this.checkCallArguments(
              {
                params: symbol.params,
                minArgs: symbol.minArgs,
                returnType: VOID,
                rest: symbol.rest,
              },
              expr.args,
              scope,
              `Built-in '${symbol.builtin}'`,
              `'${symbol.builtin}'`,
              expr.span,
            );
            this.info.asyncCalls.add(expr);
            this.markCurrentAsync();
            return result;
          }
          this.info.callTargets.set(expr, {
            kind: "builtin",
            name: symbol.builtin,
          });
          const voidBuiltins = new Set(["trace","puts","print","println","echo","say","Message","require","ensure","invariant","Fact"]);
          if (voidBuiltins.has(symbol.builtin as string)) {
            this.checkUntypedArguments(expr.args, scope);
            return VOID;
          }
          // For value-returning builtins, use declared signature.
          return this.checkCallArguments(
            {
              params: symbol.params,
              minArgs: symbol.minArgs,
              returnType: symbol.returnType ?? DYNAMIC,
              rest: symbol.rest,
            },
            expr.args,
            scope,
            `Built-in '${symbol.builtin}'`,
            `'${symbol.builtin}'`,
            expr.span,
          );
        }

        if (symbol.returnType === undefined) {
          this.checkUntypedArguments(expr.args, scope);
          this.addError(
            callee.span.start,
            `Recursive call to '${name}' requires an explicit return type`,
          );
          return ERROR_TYPE;
        }

        this.info.callTargets.set(expr, { kind: "function", name });
        this.recordAsyncCall(expr, symbol.asyncCallable);
        return this.checkCallArguments(
          {
            params: symbol.params,
            minArgs: symbol.minArgs,
            returnType: symbol.returnType,
            paramNames: symbol.paramNames,
            rest: symbol.rest,
          },
          expr.args,
          scope,
          `Function '${name}'`,
          `'${name}'`,
          expr.span,
        );
      }

      this.info.expressionTypes.set(callee, symbol.type);
      this.recordAsyncCall(
        expr,
        symbol.asyncCallable ?? this.lookupAsyncFunctionType(symbol.type),
      );
      return this.checkValueCallable(symbol.type, expr, scope, `'${name}'`);
    }

    const calleeType = this.checkValueExpression(callee, scope);
    this.recordAsyncCall(expr, this.lookupAsyncFunctionType(calleeType));
    return this.checkValueCallable(calleeType, expr, scope, "Expression");
  }

  // -------------------------------------------------------------------------
  // Expressions
  // -------------------------------------------------------------------------

  private recordExpression(expr: Expression, type: Type): Type {
    this.info.expressionTypes.set(expr, type);
    return type;
  }

  private checkValueExpression(
    expr: Expression,
    scope: Scope,
    expected?: Type,
  ): Type {
    const type = this.checkExpression(expr, scope, expected);
    if (type.kind === "void") {
      this.addError(expr.span.start, "Expression of type 'void' cannot be used as a value");
      return ERROR_TYPE;
    }
    return type;
  }

  private checkExpression(
    expr: Expression,
    scope: Scope,
    expected?: Type,
  ): Type {
    switch (expr.kind) {
      case "NumberLiteral": {
        if (expr.isFloat) {
          return this.recordExpression(expr, DOUBLE);
        }
        let value: bigint;
        try {
          value = BigInt(expr.raw);
        } catch {
          this.addError(expr.span.start, `Invalid numeric literal '${expr.raw}'`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (value > LONG_MAX_BIGINT) {
          // Allow oversized integer literals; fixed-width targets apply runtime wrapping.
          return this.recordExpression(expr, LONG);
        }
        const type = value <= INT_MAX_BIGINT ? INT : LONG;
        return this.recordExpression(expr, type);
      }

      case "StringLiteral":
        return this.recordExpression(expr, STRING);

      case "InterpolatedString":
        for (const part of expr.parts) {
          if (part.kind === "expr") {
            this.checkValueExpression(part.expression, scope);
          }
        }
        return this.recordExpression(expr, STRING);

      case "BooleanLiteral":
        return this.recordExpression(expr, BOOL);

      case "NullLiteral":
        return this.recordExpression(expr, NULL);

      case "RegexLiteral":
        return this.recordExpression(expr, DYNAMIC);

      case "AwaitExpression": {
        this.markCurrentAsync();
        const argumentType = this.checkExpression(expr.argument, scope);
        return this.recordExpression(
          expr,
          argumentType.kind === "void" ? DYNAMIC : argumentType,
        );
      }

      case "Identifier": {
        const symbol = scope.lookup(expr.name);
        if (!symbol) {
          this.addError(
            expr.span.start,
            `Cannot find name '${expr.name}'${suggestionSuffix(expr.name, scope.allNames())}`,
          );
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (symbol.kind === "function") {
          this.addError(
            expr.span.start,
            `Function '${expr.name}' cannot be used as a value; call it directly`,
          );
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (symbol.kind === "class") {
          this.addError(
            expr.span.start,
            `Class '${expr.name}' cannot be used as a value`,
          );
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (symbol.kind === "namespace") {
          this.addError(
            expr.span.start,
            `Module namespace '${expr.name}' cannot be used as a value`,
          );
          return this.recordExpression(expr, ERROR_TYPE);
        }
        return this.recordExpression(expr, symbol.type);
      }

      case "ThisExpression": {
        const thisContext = this.currentThisContext();
        if (!thisContext) {
          this.addError(expr.span.start, "'this' can only be used inside a class instance context");
          return this.recordExpression(expr, ERROR_TYPE);
        }
        return this.recordExpression(expr, thisContext.classInfo.instanceType);
      }

      case "SuperExpression":
        this.addError(expr.span.start, "'super' can only be used in 'super(...)' or 'super.method(...)'");
        return this.recordExpression(expr, ERROR_TYPE);

      case "MemberExpression":
        return this.recordExpression(expr, this.checkMemberExpression(expr, scope));

      case "IndexExpression":
        return this.recordExpression(expr, this.checkIndexExpression(expr, scope));

      case "ArrayLiteral":
        return this.recordExpression(expr, this.checkArrayLiteral(expr, scope, expected));

      case "ObjectLiteral":
        return this.recordExpression(expr, this.checkObjectLiteral(expr, scope, expected));

      case "FunctionExpression":
        return this.recordExpression(
          expr,
          this.checkFunctionExpression(expr, scope, expected),
        );

      case "UnaryExpression": {
        const operandType = this.checkValueExpression(expr.operand, scope);
        return this.recordExpression(expr, this.checkUnaryOperation(expr.operator, operandType, expr.span));
      }

      case "TypeofExpression": {
        this.checkValueExpression(expr.argument, scope);
        return this.recordExpression(expr, STRING);
      }

      case "InstanceofExpression": {
        this.checkValueExpression(expr.left, scope);
        // right is a class name; resolve for diagnostics but result is bool.
        const classInfo = this.classByBindingName.get(expr.right);
        if (!classInfo) {
          this.addError(
            expr.rightSpan.start,
            `Cannot find class '${expr.right}'${suggestionSuffix(expr.right, this.classByBindingName.keys())}`,
          );
        }
        return this.recordExpression(expr, BOOL);
      }

      case "MatchExpression": {
        const matchValueType = this.checkValueExpression((expr as any).value, scope);
        const enumName = this.matchEnumName((expr as any).value, matchValueType);
        const enumInfo = enumName ? this.enums.get(enumName) : undefined;
        const covered = new Set<string>();
        let hasWildcard = false;
        let out: Type = DYNAMIC;
        for (const c of ((expr as any).cases ?? [])) {
          const guarded = !!c.guard;
          let caseScope = scope;
          // pattern/guard best-effort
          if (c.pattern) {
            const isWildcard =
              c.pattern.kind === "Identifier" &&
              (c.pattern.name === "_" || c.pattern.name === "else");
            if (isWildcard) {
              if (!guarded) hasWildcard = true;
            } else {
              const variantName = this.matchPatternVariantName(c.pattern, enumInfo);
              if (variantName && !guarded) covered.add(variantName);
              if (c.pattern.kind === "CallExpression") {
                // For variant destructures like Moving(x, y), don't treat binders as value refs.
                const calleeIsVariant =
                  (c.pattern.callee?.kind === "Identifier" &&
                    !!enumInfo &&
                    enumInfo.variants.some((v) => v.name === c.pattern.callee.name)) ||
                  (c.pattern.callee?.kind === "MemberExpression" &&
                    !!enumInfo &&
                    c.pattern.callee.object?.kind === "Identifier" &&
                    c.pattern.callee.object.name === enumInfo.name);
                if (!calleeIsVariant) {
                  this.checkExpression(c.pattern, scope);
                } else {
                  const cs = new Scope(scope);
                  for (const a of c.pattern.args ?? []) {
                    if (a.kind === "Identifier") {
                      if (a.name !== "_") {
                        cs.define({
                          kind: "variable",
                          name: a.name,
                          type: DYNAMIC,
                          mutable: false,
                          immutableReason: "const",
                        });
                      }
                    } else {
                      this.checkExpression(a, scope);
                    }
                  }
                  caseScope = cs;
                }
              } else {
                // Qualified variant like State.Idle is a member expression on the enum; skip normal checking.
                const isQualifiedVariant =
                  c.pattern.kind === "MemberExpression" &&
                  c.pattern.object?.kind === "Identifier" &&
                  !!enumInfo &&
                  c.pattern.object.name === enumInfo.name;
                const isBareVariant =
                  c.pattern.kind === "Identifier" &&
                  !!enumInfo &&
                  enumInfo.variants.some((v) => v.name === c.pattern.name);
                if (!isQualifiedVariant && !isBareVariant) {
                  this.checkExpression(c.pattern, scope);
                }
              }
            }
          }
          if (c.guard) this.checkValueExpression(c.guard, caseScope);
          if (c.body?.kind === "Block") {
            this.checkBlockContents(c.body, caseScope);
            // Block arms are treated as DYNAMIC today (last-expression inference is limited).
            out = out.kind === "dynamic" ? DYNAMIC : out;
          } else if (c.body?.kind === "Return") {
            this.checkReturnStatement(c.body, caseScope);
            // Return arms escape the enclosing function; they do not contribute to the match value type.
          } else {
            const t = this.checkValueExpression(c.body, caseScope);
            out =
              out.kind === "dynamic"
                ? t
                : t.kind === "dynamic"
                  ? out
                  : joinTypes(out, t) ?? DYNAMIC;
          }
        }
        if (enumInfo && !hasWildcard) {
          const missing = enumInfo.variants
            .map((v) => v.name)
            .filter((name) => !covered.has(name));
          if (missing.length > 0) {
            this.addError(
              (expr as any).span.start,
              `Non-exhaustive switch on enum '${enumInfo.name}'; missing case(s): ${missing.join(", ")}`,
            );
          }
        }
        return this.recordExpression(expr, out);
      }
      case "IfExpression": {
        this.checkValueExpression((expr as any).test, scope);
        const cons = (expr as any).consequent?.kind === "Block" ? (this.checkBlockContents((expr as any).consequent, scope), DYNAMIC) : this.checkValueExpression((expr as any).consequent, scope);
        const alt = (expr as any).alternate?.kind === "Block" ? (this.checkBlockContents((expr as any).alternate, scope), DYNAMIC) : this.checkValueExpression((expr as any).alternate, scope);
        return this.recordExpression(expr, joinTypes(cons, alt) ?? DYNAMIC);
      }
      case "TryExpression": {
        const inner = this.checkValueExpression((expr as any).argument, scope);
        // unwrap Ok/Some payloads best-effort as dynamic
        return this.recordExpression(expr, DYNAMIC);
      }
      case "SpreadExpression": {
        this.checkValueExpression((expr as any).argument, scope);
        return this.recordExpression(expr, DYNAMIC);
      }
      case "BinaryExpression": {
        const leftType = this.checkValueExpression(expr.left, scope);
        const rightType = this.checkValueExpression(expr.right, scope);
        const result = this.checkBinaryOperation(expr.operator, leftType, rightType, expr.span);
        return this.recordExpression(expr, result);
      }

      case "ConditionalExpression": {
        const testType = this.checkValueExpression(expr.test, scope);
        if (
          testType.kind !== "error" &&
          testType.kind !== "dynamic" &&
          !(testType.kind === "primitive" && testType.name === "bool")
        ) {
          this.addError(
            expr.test.span.start,
            `Conditional test must have type 'bool', but got '${typeToString(testType)}'`,
          );
        }
        const consequentType = this.checkValueExpression(expr.consequent, scope, expected);
        const alternateType = this.checkValueExpression(expr.alternate, scope, expected);
        if (consequentType.kind === "error" || alternateType.kind === "error") {
          return this.recordExpression(expr, ERROR_TYPE);
        }
        const joined = joinTypes(consequentType, alternateType);
        if (!joined) {
          this.addError(
            expr.span.start,
            `Conditional branches have incompatible types '${typeToString(consequentType)}' and '${typeToString(alternateType)}'`,
          );
          return this.recordExpression(expr, ERROR_TYPE);
        }
        return this.recordExpression(expr, joined);
      }

      case "RangeExpression": {
        const startType = this.checkValueExpression(expr.start, scope);
        const endType = this.checkValueExpression(expr.end, scope);
        const intBoundOk = (type: Type): boolean =>
          type.kind === "error" ||
          type.kind === "dynamic" ||
          (type.kind === "primitive" && isIntegral(type));
        if (!intBoundOk(startType) || !intBoundOk(endType)) {
          this.addError(
            expr.span.start,
            `Range bounds must have integer types ('byte', 'int', 'uint', 'long', 'ulong', or 'dynamic'), but got '${typeToString(startType)}' and '${typeToString(endType)}'`,
          );
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (expr.step) {
          const stepType = this.checkValueExpression(expr.step, scope);
          if (!intBoundOk(stepType)) {
            this.addError(
              expr.step.span.start,
              `Range step must have an integer type ('byte', 'int', 'uint', 'long', 'ulong', or 'dynamic'), but got '${typeToString(stepType)}'`,
            );
            return this.recordExpression(expr, ERROR_TYPE);
          }
          const stepLiteral = numericLiteralOf(expr.step);
          if (stepLiteral && stepLiteral.value === 0) {
            this.addError(expr.step.span.start, "Range step must not be zero");
            return this.recordExpression(expr, ERROR_TYPE);
          }
        }
        let element: Type = INT;
        if (startType.kind === "primitive" && endType.kind === "primitive") {
          element = numericLUB(startType, endType) ?? DOUBLE;
        } else if (
          (startType.kind === "primitive" && isNumeric(startType) ? startType : undefined) ??
          (endType.kind === "primitive" && isNumeric(endType) ? endType : undefined)
        ) {
          const bound =
            startType.kind === "primitive" && isNumeric(startType)
              ? startType
              : (endType as Extract<Type, { kind: "primitive" }>);
          element = bound;
        } else if (startType.kind === "dynamic" || endType.kind === "dynamic") {
          element = DYNAMIC;
        }
        return this.recordExpression(expr, arrayType(element));
      }

      case "CallExpression":
        return this.recordExpression(expr, this.checkCallExpression(expr, scope));

      case "NewExpression": {
        if (expr.callee.kind === "Identifier") {
          const symbol = scope.lookup(expr.callee.name);
          if (!symbol) {
            this.checkUntypedArguments(expr.args, scope);
            this.addError(
              expr.callee.span.start,
              `Cannot find class '${expr.callee.name}'${suggestionSuffix(expr.callee.name, [
                ...this.classByBindingName.keys(),
                ...BROWSER_GLOBAL_NAMES,
              ])}`,
            );
            return this.recordExpression(expr, ERROR_TYPE);
          }
          if (symbol.kind === "variable" && (symbol.type.kind === "dynamic" || symbol.type.kind === "instance")) {
            this.checkUntypedArguments(expr.args, scope);
            return this.recordExpression(expr, symbol.type.kind === "instance" ? symbol.type : DYNAMIC);
          }
          if (symbol.kind !== "class") {
            this.checkUntypedArguments(expr.args, scope);
            this.addError(expr.callee.span.start, `'${expr.callee.name}' is not a class`);
            return this.recordExpression(expr, ERROR_TYPE);
          }
          return this.recordExpression(
            expr,
            this.checkClassInstantiation(symbol.info, expr.args, scope, expr.span),
          );
        }
        // member/new expression callee (e.g. new THREE.Scene())
        this.checkExpression(expr.callee, scope);
        this.checkUntypedArguments(expr.args, scope);
        return this.recordExpression(expr, DYNAMIC);
      }
    }
  }

  private checkNamespaceMemberExpression(
    namespace: NamespaceSymbol,
    expr: MemberExpression,
  ): Type {
    this.info.memberTargets.set(expr, {
      kind: "namespaceMember",
      name: expr.property,
    });
    const exported = namespace.exports.get(expr.property);
    if (!exported) {
      this.addError(
        expr.propertySpan.start,
        `Module namespace '${namespace.name}' does not export '${expr.property}'${suggestionSuffix(expr.property, namespace.exports.keys())}`,
      );
      return ERROR_TYPE;
    }
    if (exported.kind === "variable") return exported.type;
    if (exported.kind === "function") {
      return functionType(exported.params, exported.returnType, exported.minArgs);
    }
    return DYNAMIC;
  }

  private checkMemberExpression(expr: MemberExpression, scope: Scope): Type {
    if (expr.object.kind === "SuperExpression") {
      this.checkExpression(expr.object, scope);
      return ERROR_TYPE;
    }

    if (expr.object.kind === "Identifier" && !scope.lookup(expr.object.name)) {
      // Unreachable in practice; enum value symbols are pre-registered.
    }
    if (expr.object.kind === "Identifier") {
      const enumInfo = this.enums.get(expr.object.name);
      if (enumInfo) {
        const variant = enumInfo.variants.find((v) => v.name === expr.property);
        if (!variant) {
          this.addError(
            expr.propertySpan.start,
            `Enum '${enumInfo.name}' has no variant '${expr.property}'${suggestionSuffix(expr.property, enumInfo.variants.map((v) => v.name))}`,
          );
          return ERROR_TYPE;
        }
        return instanceType(enumInfo.name, undefined, `enum:${enumInfo.name}`);
      }
    }

    if (expr.object.kind === "Identifier") {
      const objectSymbol = scope.lookup(expr.object.name);
      if (objectSymbol?.kind === "namespace") {
        return this.checkNamespaceMemberExpression(objectSymbol, expr);
      }
      if (objectSymbol?.kind === "class") {
        const info = objectSymbol.info;
        const staticField = this.findStaticField(info, expr.property);
        if (staticField) {
          this.checkMemberVisibility(staticField.owner, staticField.visibility, expr.property, expr.propertySpan);
          return staticField.type;
        }
        const staticMethod = this.findStaticMethod(info, expr.property);
        if (staticMethod) {
          this.checkMemberVisibility(staticMethod.owner, staticMethod.visibility, expr.property, expr.propertySpan);
          this.addError(
            expr.propertySpan.start,
            `Method '${info.name}.${expr.property}' must be called`,
          );
          return ERROR_TYPE;
        }
        if (this.findField(info, expr.property) || this.findMethod(info, expr.property)) {
          this.addError(
            expr.propertySpan.start,
            `Instance member '${expr.property}' of class '${info.name}' cannot be accessed via the class; declare it 'static' or create an instance`,
          );
        } else {
          this.addError(
            expr.propertySpan.start,
            `Class '${info.name}' has no static member '${expr.property}'${suggestionSuffix(expr.property, [
              ...this.staticMemberNames(info),
              ...this.instanceMemberNames(info),
            ])}`,
          );
        }
        return ERROR_TYPE;
      }
    }

    const objectTypeValue = this.checkValueExpression(expr.object, scope);
    if (objectTypeValue.kind === "error") return ERROR_TYPE;
    if (objectTypeValue.kind === "nullable") {
      if (!expr.optional) {
        this.addError(
          expr.propertySpan.start,
          `Cannot access '${expr.property}' on nullable type '${typeToString(objectTypeValue)}'; check for null first or use '?.'`,
        );
        return ERROR_TYPE;
      }
      const innerType = this.nullablePropertyType(
        objectTypeValue.inner,
        expr.property,
        expr.propertySpan,
      );
      if (innerType.kind === "error" || innerType.kind === "void") return innerType;
      return nullableType(innerType);
    }
    if (objectTypeValue.kind === "dynamic") {
      if (expr.property === "short") {
        this.info.memberTargets.set(expr, { kind: "numericShort" });
        return STRING;
      }
      const ambiguousArrayNames = new Set(["sum","min","max","average","sample","tally","flatten"]);
      if (ARRAY_ZERO_ARG_NAMES.has(expr.property) && !(expr.object.kind === "Identifier" && expr.object.name === "Math") && !ambiguousArrayNames.has(expr.property)) {
        this.info.memberTargets.set(expr, {
          kind: "arrayAlias",
          name: expr.property as ArrayZeroArgName,
        });
        if (expr.property === "empty?" || expr.property === "isEmpty") return BOOL;
        if (expr.property === "size" || expr.property === "count" || expr.property === "len") return INT;
        return DYNAMIC;
      }
      if (STRING_ZERO_ARG_NAMES.has(expr.property)) {
        this.info.memberTargets.set(expr, {
          kind: "stringAlias",
          name: expr.property as StringZeroArgName,
        });
        return expr.property === "empty?" || expr.property === "isEmpty"
          ? BOOL
          : expr.property === "size" || expr.property === "count" || expr.property === "len"
            ? INT
            : STRING;
      }
      if (expr.property === "join") {
        this.info.memberTargets.set(expr, { kind: "arrayAlias", name: "join" });
        return STRING;
      }
      if (expr.property === "length") return INT;
      return DYNAMIC;
    }

    if (objectTypeValue.kind === "object") {
      const fieldType = objectTypeValue.fields.get(expr.property);
      if (fieldType) return fieldType;
      this.addError(
        expr.propertySpan.start,
        `Property '${expr.property}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(expr.property, objectTypeValue.fields.keys())}`,
      );
      return ERROR_TYPE;
    }

    if (objectTypeValue.kind === "instance") {
      if (objectTypeValue.id.startsWith("enum:")) {
        if (expr.property === "tag") return STRING;
        return DYNAMIC;
      }
      const info = this.classes.get(objectTypeValue.id);
      if (!info) return ERROR_TYPE;
      const field = this.findField(info, expr.property);
      if (field) {
        this.checkMemberVisibility(field.owner, field.visibility, expr.property, expr.propertySpan);
        return field.type;
      }
      const method = this.findMethod(info, expr.property);
      if (method) {
        this.checkMemberVisibility(method.owner, method.visibility, expr.property, expr.propertySpan);
        if (expr.property === "short" && method.signature.minArgs === 0 && method.signature.params.length <= 1) {
          this.info.memberTargets.set(expr, { kind: "numericShort" });
          return STRING;
        }
        this.addError(
          expr.propertySpan.start,
          `Method '${objectTypeValue.name}.${expr.property}' must be called`,
        );
        return ERROR_TYPE;
      }
      if (expr.object.kind === "ThisExpression") {
        const staticField = this.findStaticField(info, expr.property);
        if (staticField) {
          this.info.memberTargets.set(expr, {
            kind: "staticThis",
            className: objectTypeValue.name,
            name: expr.property,
          });
          return staticField.type;
        }
        const staticMethod = this.findStaticMethod(info, expr.property);
        if (staticMethod) {
          this.addError(
            expr.propertySpan.start,
            `Method '${objectTypeValue.name}.${expr.property}' must be called`,
          );
          return ERROR_TYPE;
        }
      }
      this.addError(
        expr.propertySpan.start,
        `Class '${objectTypeValue.name}' has no member '${expr.property}'${suggestionSuffix(expr.property, this.instanceMemberNames(info))}`,
      );
      return ERROR_TYPE;
    }

    if (objectTypeValue.kind === "string") {
      if (STRING_ZERO_ARG_NAMES.has(expr.property)) {
        this.info.memberTargets.set(expr, {
          kind: "stringAlias",
          name: expr.property as StringZeroArgName,
        });
        if (expr.property === "empty?" || expr.property === "isEmpty") return BOOL;
        if (expr.property === "size" || expr.property === "count" || expr.property === "len") return INT;
        return STRING;
      }
      if (expr.property === "length" || expr.property === "size" || expr.property === "count" || expr.property === "len") return INT;
      if (expr.property === "lines" || expr.property === "words" || expr.property === "chars") return arrayType(STRING);
      if (expr.property === "toInt") return INT;
      if (expr.property === "toFloat") return DOUBLE;
      if (isStringAliasName(expr.property)) {
        this.addError(
          expr.propertySpan.start,
          `Method 'String.${expr.property}' must be called`,
        );
        return ERROR_TYPE;
      }
      this.addError(
        expr.propertySpan.start,
        `Type 'String' has no property '${expr.property}'${suggestionSuffix(expr.property, STRING_METHOD_NAMES)}`,
      );
      return ERROR_TYPE;
    }

    if (objectTypeValue.kind === "array") {
      if (expr.property === "length" || expr.property === "len") return INT;
      if (expr.property === "size" || expr.property === "count") {
        this.info.memberTargets.set(expr, { kind: "arrayAlias", name: expr.property as any });
        return INT;
      }
      if (expr.property === "sum" || expr.property === "min" || expr.property === "max" || expr.property === "average") {
        this.info.memberTargets.set(expr, { kind: "arrayAlias", name: expr.property as any });
        return DOUBLE;
      }
      if (expr.property === "lines" || expr.property === "words" || expr.property === "chars") return arrayType(STRING);
      if (expr.property === "join") {
        this.info.memberTargets.set(expr, { kind: "arrayAlias", name: "join" });
        return STRING;
      }
      if (ARRAY_ZERO_ARG_NAMES.has(expr.property)) {
        if (isSortName(expr.property)) {
          this.validateSortReceiver(objectTypeValue, expr.property, expr.propertySpan);
        }
        this.info.memberTargets.set(expr, {
          kind: "arrayAlias",
          name: expr.property as ArrayZeroArgName,
        });
        if (expr.property === "empty?" || expr.property === "isEmpty") return BOOL;
        if (expr.property === "size" || expr.property === "count" || expr.property === "len") return INT;
        if (expr.property === "first" || expr.property === "last") {
          return objectTypeValue.element;
        }
        return objectTypeValue;
      }
      if (isArrayHelperName(expr.property)) {
        this.addError(
          expr.propertySpan.start,
          `Collection helper '.${expr.property}' must be called`,
        );
        return ERROR_TYPE;
      }
      if (["sum","min","max","average","flatten","sample","tally","find","findIndex","findLast","findLastIndex","some","every","reduce","chunk","zip","groupBy","toSorted","toReversed","toSpliced","with","union","intersection","difference","symmetricDifference","isSubsetOf","isSupersetOf","isDisjointFrom","lines","words","chars","toInt","toFloat"].includes(expr.property)) return DYNAMIC;
      if (isArrayAliasName(expr.property)) {
        this.addError(
          expr.propertySpan.start,
          `Method 'Array.${expr.property}' must be called`,
        );
        return ERROR_TYPE;
      }
      this.addError(
        expr.propertySpan.start,
        `Property '${expr.property}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(expr.property, [...ARRAY_METHOD_NAMES, "each", "forEach", "map", "collect", "select", "filter"])}`,
      );
      return ERROR_TYPE;
    }

    if (objectTypeValue.kind === "interface") {
      const member = objectTypeValue.members.get(expr.property);
      if (!member) {
        this.addError(
          expr.propertySpan.start,
          `Type '${objectTypeValue.name}' has no property '${expr.property}'${suggestionSuffix(expr.property, objectTypeValue.members.keys())}`,
        );
        return ERROR_TYPE;
      }
      return member.type;
    }

    if ((objectTypeValue as any).kind === "primitive" && (objectTypeValue as any).name !== "bool") {
      if (expr.property === "short") {
        this.info.memberTargets.set(expr, { kind: "numericShort" });
        return STRING;
      }
      if (["times","upto","downto","toBase","hex","base64","base64url","base32","base58","sha1","sha256","sha512"].includes(expr.property)) return DYNAMIC;
    }
    this.addError(
      expr.propertySpan.start,
      `Type '${typeToString(objectTypeValue)}' has no property '${expr.property}'`,
    );
    return ERROR_TYPE;
  }

  private nullablePropertyType(
    inner: Type,
    property: string,
    propertySpan: SourceSpan,
  ): Type {
    if (inner.kind === "error") return ERROR_TYPE;
    if (inner.kind === "dynamic") return DYNAMIC;
    if (inner.kind === "string") {
      if (STRING_ZERO_ARG_NAMES.has(property)) {
        if (property === "empty?" || property === "isEmpty") return BOOL;
        if (property === "size" || property === "count" || property === "len") return INT;
        return STRING;
      }
      if (property === "length") return INT;
      if (property === "lines" || property === "words" || property === "chars") return arrayType(STRING);
      if (property === "toInt") return INT;
      if (property === "toFloat") return DOUBLE;
      this.addError(
        propertySpan.start,
        `Type 'String' has no property '${property}'${suggestionSuffix(property, STRING_METHOD_NAMES)}`,
      );
      return ERROR_TYPE;
    }
    if (inner.kind === "array") {
      if (property === "length" || property === "len" || property === "size" || property === "count") return INT;
      if (property === "first" || property === "last") return inner.element;
      if (property === "join") return STRING;
      if (["lines", "words", "chars"].includes(property)) return arrayType(STRING);
      if (["sum", "min", "max", "average"].includes(property)) return DOUBLE;
      if (property === "empty?" || property === "isEmpty") return BOOL;
      if (ARRAY_ZERO_ARG_NAMES.has(property)) {
        if (isSortName(property)) this.validateSortReceiver(inner, property, propertySpan);
        if (property === "empty?" || property === "isEmpty") return BOOL;
        if (property === "size" || property === "count" || property === "len") return INT;
        if (property === "first" || property === "last") return inner.element;
        return inner;
      }
      if (["sum","min","max","average","flatten","sample","tally"].includes(property)) return DYNAMIC;
      this.addError(
        propertySpan.start,
        `Property '${property}' does not exist on type '${typeToString(inner)}'`,
      );
      return ERROR_TYPE;
    }
    if (inner.kind === "object") {
      const fieldType = inner.fields.get(property);
      if (fieldType) return fieldType;
      this.addError(
        propertySpan.start,
        `Property '${property}' does not exist on type '${typeToString(inner)}'${suggestionSuffix(property, inner.fields.keys())}`,
      );
      return ERROR_TYPE;
    }
    if (inner.kind === "instance") {
      if (inner.id.startsWith("enum:")) {
        if (property === "tag") return STRING;
        return DYNAMIC;
      }
      const info = this.classes.get(inner.id);
      if (!info) return ERROR_TYPE;
      const field = this.findField(info, property);
      if (field) return field.type;
      const method = this.findMethod(info, property);
      if (method) {
        return functionType(
          method.signature.params,
          method.signature.returnType,
          method.signature.minArgs,
          method.signature.rest,
        );
      }
      this.addError(
        propertySpan.start,
        `Class '${inner.name}' has no member '${property}'${suggestionSuffix(property, this.instanceMemberNames(info))}`,
      );
      return ERROR_TYPE;
    }
    if (inner.kind === "nullable") {
      return this.nullablePropertyType(inner.inner, property, propertySpan);
    }
    this.addError(
      propertySpan.start,
      `Type '${typeToString(inner)}' has no property '${property}'`,
    );
    return ERROR_TYPE;
  }

  private validateArrayIndex(indexType: Type, span: SourceSpan): void {
    if (
      indexType.kind === "error" ||
      indexType.kind === "dynamic" ||
      (indexType.kind === "primitive" &&
        (indexType.name === "int" || indexType.name === "uint"))
    ) {
      return;
    }
    this.addError(
      span.start,
      `Array index must have type 'int' or 'uint', but got '${typeToString(indexType)}'`,
    );
  }

  private checkIndexExpression(expr: IndexExpression, scope: Scope): Type {
    let objectTypeValue = this.checkValueExpression(expr.object, scope);
    const indexType = this.checkValueExpression(expr.index, scope);

    if (objectTypeValue.kind === "error") return ERROR_TYPE;
    if (objectTypeValue.kind === "nullable") {
      if (!expr.optional) {
        this.addError(
          expr.span.start,
          `Cannot index nullable type '${typeToString(objectTypeValue)}'; check for null first or use '?.'`,
        );
        return ERROR_TYPE;
      }
      objectTypeValue = objectTypeValue.inner;
      // Optional nullable indexing: best-effort dynamic result.
      if (objectTypeValue.kind === "array") {
        this.validateArrayIndex(indexType, expr.index.span);
        return nullableType(objectTypeValue.element);
      }
      if (objectTypeValue.kind === "dynamic") return DYNAMIC;
      return DYNAMIC;
    }
    if (objectTypeValue.kind === "dynamic") return DYNAMIC;

    if (objectTypeValue.kind === "array") {
      this.validateArrayIndex(indexType, expr.index.span);
      return objectTypeValue.element;
    }

    if (objectTypeValue.kind === "object") {
      if (expr.index.kind !== "StringLiteral") {
        this.addError(
          expr.index.span.start,
          "Object indexing requires a string literal key",
        );
        return ERROR_TYPE;
      }
      const fieldType = objectTypeValue.fields.get(expr.index.value);
      if (fieldType) return fieldType;
      this.addError(
        expr.index.span.start,
        `Property '${expr.index.value}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(expr.index.value, objectTypeValue.fields.keys())}`,
      );
      return ERROR_TYPE;
    }

    this.addError(
      expr.span.start,
      `Type '${typeToString(objectTypeValue)}' cannot be indexed`,
    );
    return ERROR_TYPE;
  }

  private checkArrayLiteral(
    expr: ArrayLiteral,
    scope: Scope,
    expected?: Type,
  ): Type {
    if (expected?.kind === "array") {
      for (const element of expr.elements) {
        if (element.kind === "RangeExpression") {
          // `[1..5]` spreads the range's scalar values into the array.
          const rangeType = this.checkValueExpression(element, scope);
          const scalarType = rangeType.kind === "array" ? rangeType.element : DYNAMIC;
          if (
            scalarType.kind !== "error" &&
            expected.element.kind !== "error" &&
            !isAssignable(scalarType, expected.element)
          ) {
            this.addError(
              element.span.start,
              `Array element of type '${typeToString(scalarType)}' is not assignable to expected element type '${typeToString(expected.element)}'`,
            );
          }
          continue;
        }
        const elementType = this.checkValueExpression(element, scope, expected.element);
        if (
          elementType.kind !== "error" &&
          expected.element.kind !== "error" &&
          !isAssignable(elementType, expected.element, numericLiteralOf(element))
        ) {
          this.addError(
            element.span.start,
            `Array element of type '${typeToString(elementType)}' is not assignable to expected element type '${typeToString(expected.element)}'`,
          );
        }
      }
      return expected;
    }

    if (expr.elements.length === 0) {
      return arrayType(DYNAMIC);
    }

    let elementType: Type | undefined;
    let dynamicElement = false;
    for (const element of expr.elements) {
      const checked = this.checkValueExpression(element, scope);
      const current =
        element.kind === "RangeExpression" && checked.kind === "array"
          ? checked.element
          : checked;
      if (current.kind === "error") {
        if (!elementType) elementType = ERROR_TYPE;
        continue;
      }
      if (!elementType) {
        elementType = current;
        continue;
      }
      if (dynamicElement) continue;
      const joined = joinTypes(elementType, current);
      if (!joined) {
        dynamicElement = true;
        elementType = DYNAMIC;
      } else {
        elementType = joined;
      }
    }

    return arrayType(elementType ?? DYNAMIC);
  }

  private checkObjectLiteral(
    expr: ObjectLiteral,
    scope: Scope,
    expected?: Type,
  ): Type {
    const expectedObject = expected?.kind === "object" ? expected : undefined;
    const fields = new Map<string, Type>();

    for (const property of expr.properties as any[]) {
      if (property.kind === "spread") {
        this.checkValueExpression(property.argument, scope);
        continue;
      }
      if (fields.has(property.key)) {
        this.addError(property.span.start, `Duplicate object property '${property.key}'`);
      }
      const expectedField = expectedObject?.fields.get(property.key);
      const valueType = this.checkValueExpression(property.value, scope, expectedField);
      if (!fields.has(property.key)) {
        fields.set(property.key, valueType.kind === "error" ? ERROR_TYPE : valueType);
      }
    }

    return objectType(fields);
  }

  // -------------------------------------------------------------------------
  // Assignments and lvalues
  // -------------------------------------------------------------------------

  private resolveAssignmentTarget(
    target: Identifier | MemberExpression | IndexExpression,
    scope: Scope,
  ): AssignmentTargetInfo {
    if (target.kind === "Identifier") {
      const symbol = scope.lookup(target.name);
      if (!symbol) {
        this.addError(
          target.span.start,
          `Cannot find name '${target.name}'${suggestionSuffix(target.name, scope.allNames())}`,
        );
        return { type: ERROR_TYPE, mutable: true, label: target.name };
      }
      if (symbol.kind === "function") {
        this.addError(target.span.start, `Cannot assign to function '${target.name}'`);
        return { type: ERROR_TYPE, mutable: true, label: target.name };
      }
      if (symbol.kind === "class") {
        this.addError(target.span.start, `Cannot assign to class '${target.name}'`);
        return { type: ERROR_TYPE, mutable: true, label: target.name };
      }
      if (symbol.kind === "namespace") {
        this.addError(target.span.start, `Cannot assign to module namespace '${target.name}'`);
        return { type: ERROR_TYPE, mutable: true, label: target.name };
      }
      this.info.expressionTypes.set(target, symbol.type);
      if (symbol.mutable) {
        return { type: symbol.type, mutable: true, label: target.name };
      }
      let immutableMessage: string;
      if (symbol.immutableReason === "parameter") {
        immutableMessage = `Cannot assign to parameter '${target.name}'; parameters are immutable`;
      } else if (symbol.immutableReason === "loop") {
        immutableMessage = `Cannot assign to loop variable '${target.name}'; loop variables are immutable`;
      } else if (symbol.immutableReason === "import") {
        immutableMessage = `Cannot assign to imported binding '${target.name}'`;
      } else if ((BROWSER_GLOBAL_NAMES as readonly string[]).includes(target.name)) {
        immutableMessage = `Cannot assign to immutable binding '${target.name}'; built-in globals are immutable`;
      } else {
        immutableMessage = `Cannot assign to immutable binding '${target.name}'; 'const'/'let' bindings are immutable, so declare '${target.name}' with 'var' for a mutable binding`;
      }
      return {
        type: symbol.type,
        mutable: false,
        immutableMessage,
        label: target.name,
      };
    }

    if (target.kind === "MemberExpression") {
      const label = expressionLabel(target);
      // Static fields are assigned through the class (`Counter.total = 1`),
      // not through an instance.
      if (target.object.kind === "Identifier") {
        const objectSymbol = scope.lookup(target.object.name);
        if (objectSymbol?.kind === "class") {
          const info = objectSymbol.info;
          const staticField = this.findStaticField(info, target.property);
          if (!staticField) {
            this.addError(
              target.propertySpan.start,
              `Class '${info.name}' has no static member '${target.property}'${suggestionSuffix(target.property, [
                ...this.staticMemberNames(info),
                ...this.instanceMemberNames(info),
              ])}`,
            );
            this.info.expressionTypes.set(target, ERROR_TYPE);
            return { type: ERROR_TYPE, mutable: true, label };
          }
          this.info.expressionTypes.set(target, staticField.type);
          if (!staticField.mutable) {
            return {
              type: staticField.type,
              mutable: false,
              immutableMessage: `Cannot assign to immutable field '${info.name}.${staticField.name}'; 'const'/'let' fields are immutable, so declare '${staticField.name}' with 'var' for a mutable field`,
              label,
            };
          }
          return { type: staticField.type, mutable: true, label };
        }
      }
      const objectTypeValue = this.checkValueExpression(target.object, scope);
      this.info.expressionTypes.set(target, ERROR_TYPE);

      if (objectTypeValue.kind === "error") {
        return { type: ERROR_TYPE, mutable: true, label };
      }
      if (objectTypeValue.kind === "dynamic") {
        this.info.expressionTypes.set(target, DYNAMIC);
        return { type: DYNAMIC, mutable: true, label };
      }

      if (objectTypeValue.kind === "object") {
        const fieldType = objectTypeValue.fields.get(target.property);
        if (!fieldType) {
          this.addError(
            target.propertySpan.start,
            `Property '${target.property}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(target.property, objectTypeValue.fields.keys())}`,
          );
          return { type: ERROR_TYPE, mutable: true, label };
        }
        this.info.expressionTypes.set(target, fieldType);
        return { type: fieldType, mutable: true, label };
      }

      if (objectTypeValue.kind === "instance") {
        const info = this.classes.get(objectTypeValue.id);
        if (!info) return { type: ERROR_TYPE, mutable: true, label };
        const field = this.findField(info, target.property);
        if (!field) {
          if (target.object.kind === "ThisExpression") {
            const staticField = this.findStaticField(info, target.property);
            if (staticField) {
              this.info.memberTargets.set(target, {
                kind: "staticThis",
                className: objectTypeValue.name,
                name: target.property,
              });
              this.info.expressionTypes.set(target, staticField.type);
              if (!staticField.mutable) {
                return {
                  type: staticField.type,
                  mutable: false,
                  immutableMessage: `Cannot assign to immutable field '${info.name}.${staticField.name}'; 'const'/'let' fields are immutable, so declare '${staticField.name}' with 'var' for a mutable field`,
                  label,
                };
              }
              return { type: staticField.type, mutable: true, label };
            }
          }
          this.addError(
            target.propertySpan.start,
            `Class '${objectTypeValue.name}' has no assignable member '${target.property}'${suggestionSuffix(target.property, this.instanceMemberNames(info))}`,
          );
          return { type: ERROR_TYPE, mutable: true, label };
        }
        this.info.expressionTypes.set(target, field.type);
        if (!field.mutable) {
          return {
            type: field.type,
            mutable: false,
            immutableMessage: `Cannot assign to immutable field '${field.owner.name}.${field.name}'; 'const'/'let' fields are immutable, so declare '${field.name}' with 'var' for a mutable field`,
            label,
          };
        }
        return { type: field.type, mutable: true, label };
      }

      if (objectTypeValue.kind === "array") {
        if (target.property === "length") {
          this.addError(
            target.propertySpan.start,
            "Cannot assign to read-only property 'length'",
          );
        } else {
          this.addError(
            target.propertySpan.start,
            `Array has no assignable property '${target.property}'`,
          );
        }
        return { type: ERROR_TYPE, mutable: true, label };
      }

      this.addError(
        target.propertySpan.start,
        `Cannot assign to property '${target.property}' of type '${typeToString(objectTypeValue)}'`,
      );
      return { type: ERROR_TYPE, mutable: true, label };
    }

    // Index expression.
    const label = expressionLabel(target);
    const objectTypeValue = this.checkValueExpression(target.object, scope);
    const indexType = this.checkValueExpression(target.index, scope);
    this.info.expressionTypes.set(target, ERROR_TYPE);

    if (objectTypeValue.kind === "error") {
      return { type: ERROR_TYPE, mutable: true, label };
    }
    if (objectTypeValue.kind === "dynamic") {
      this.info.expressionTypes.set(target, DYNAMIC);
      return { type: DYNAMIC, mutable: true, label };
    }

    if (objectTypeValue.kind === "array") {
      this.validateArrayIndex(indexType, target.index.span);
      this.info.expressionTypes.set(target, objectTypeValue.element);
      return { type: objectTypeValue.element, mutable: true, label };
    }

    if (objectTypeValue.kind === "object") {
      if (target.index.kind !== "StringLiteral") {
        this.addError(
          target.index.span.start,
          "Object indexing requires a string literal key",
        );
        return { type: ERROR_TYPE, mutable: true, label };
      }
      const fieldType = objectTypeValue.fields.get(target.index.value);
      if (!fieldType) {
        this.addError(
          target.index.span.start,
          `Property '${target.index.value}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(target.index.value, objectTypeValue.fields.keys())}`,
        );
        return { type: ERROR_TYPE, mutable: true, label };
      }
      this.info.expressionTypes.set(target, fieldType);
      return { type: fieldType, mutable: true, label };
    }

    this.addError(
      target.span.start,
      `Type '${typeToString(objectTypeValue)}' cannot be indexed`,
    );
    return { type: ERROR_TYPE, mutable: true, label };
  }

  private checkAssignmentStatement(
    statement: AssignmentStatement,
    scope: Scope,
  ): void {
    const targetInfo = this.resolveAssignmentTarget(statement.target, scope);

    if (!targetInfo.mutable && targetInfo.immutableMessage) {
      this.addError(statement.target.span.start, targetInfo.immutableMessage);
    }

    const expected = targetInfo.type.kind === "error" ? undefined : targetInfo.type;
    const valueType = this.checkValueExpression(statement.value, scope, expected);

    if (targetInfo.type.kind === "error" || valueType.kind === "error") {
      return;
    }

    if (statement.operator === "=") {
      const targetType = targetInfo.type;
      if (targetType.kind === 'interface') {
        if (!this.isInterfaceCompatible(valueType, targetType)) {
          this.addError(
            statement.span.start,
            `Cannot assign value of type '${typeToString(valueType)}' to '${targetInfo.label}' of type '${typeToString(targetInfo.type)}'`,
          );
        }
      } else {
        const fixedTarget = targetType.kind === 'primitive' && ['byte','int','uint','long','ulong'].includes((targetType as any).name);
        const numericWrapOk = fixedTarget && valueType.kind === 'primitive' && (valueType as any).name !== 'bool';
        const ok = numericWrapOk || isAssignable(valueType, targetType, numericLiteralOf(statement.value));
        if (!ok) {
          this.addError(
            statement.span.start,
            `Cannot assign value of type '${typeToString(valueType)}' to '${targetInfo.label}' of type '${typeToString(targetInfo.type)}'`,
          );
        }
      }
      if (statement.target.kind === "Identifier") {
        const symbol = scope.lookup(statement.target.name);
        if (symbol?.kind === "variable") {
          const callable = this.asyncCallableOfExpression(statement.value, scope);
          if (callable) symbol.asyncCallable = callable;
        }
      }
      return;
    }

    const binaryOperator = assignmentBinaryOperator(statement.operator);
    const resultType = this.checkBinaryOperation(
      binaryOperator,
      targetInfo.type,
      valueType,
      statement.span,
    );
    if (resultType.kind !== "error") {
      const targetType = (targetInfo.type.kind === "null" && (statement.operator === "??=" || statement.operator === "||=")) ? DYNAMIC : targetInfo.type;
      const fixedTarget = targetType.kind === 'primitive' && ['byte','int','uint','long','ulong'].includes((targetType as any).name);
      const numericWrapOk = fixedTarget && resultType.kind === 'primitive' && (resultType as any).name !== 'bool';
      if (!(numericWrapOk || isAssignable(resultType, targetType))) {
        this.addError(
          statement.span.start,
          `Result of '${statement.operator}' has type '${typeToString(resultType)}', which cannot be assigned to '${targetInfo.label}' of type '${typeToString(targetInfo.type)}'`,
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // Operators
  // -------------------------------------------------------------------------

  private checkUnaryOperation(
    operator: "+" | "-" | "!" | "~",
    operandType: Type,
    span: SourceSpan,
  ): Type {
    if (operandType.kind === "error") return ERROR_TYPE;

    if (operator === "!") {
      if (operandType.kind === "primitive" && operandType.name === "bool") return BOOL;
      if (operandType.kind === "dynamic") return BOOL;
      this.addError(
        span.start,
        `Operator '!' requires a 'bool' operand, but got '${typeToString(operandType)}'`,
      );
      return ERROR_TYPE;
    }

    if (operator === "+" || operator === "-") {
      if (operandType.kind === "dynamic") return DYNAMIC;
      if (isNumeric(operandType)) {
        if (operandType.name === "byte") {
          this.addError(
            span.start,
            `Unary '${operator}' cannot be applied to type 'byte'`,
          );
          return ERROR_TYPE;
        }
        return operandType;
      }
      this.addError(
        span.start,
        `Unary '${operator}' cannot be applied to type '${typeToString(operandType)}'`,
      );
      return ERROR_TYPE;
    }

    if (operandType.kind === "dynamic") return DYNAMIC;
    if (isIntegral(operandType)) {
      if (operandType.name === "byte") {
        this.addError(span.start, "Unary '~' cannot be applied to type 'byte'");
        return ERROR_TYPE;
      }
      return operandType;
    }
    this.addError(
      span.start,
      `Unary '~' cannot be applied to type '${typeToString(operandType)}'`,
    );
    return ERROR_TYPE;
  }

  private checkBinaryOperation(
    operator: string,
    left: Type,
    right: Type,
    span: SourceSpan,
  ): Type {
    if (left.kind === "error" || right.kind === "error") return ERROR_TYPE;

    const fail = (message?: string): Type => {
      this.addError(
        span.start,
        message ??
          `Operator '${operator}' cannot be applied to types '${typeToString(left)}' and '${typeToString(right)}'`,
      );
      return ERROR_TYPE;
    };

    const leftDynamic = left.kind === "dynamic";
    const rightDynamic = right.kind === "dynamic";

    switch (operator) {
      case "??": {
        if (left.kind === "null") return right;
        if (right.kind === "null") return left;
        if (leftDynamic || rightDynamic) return DYNAMIC;
        const joined = joinTypes(left, right);
        if (joined) return joined;
        return fail();
      }

      case "**": {
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other)) return DYNAMIC;
          return fail();
        }
        if (isNumeric(left) && isNumeric(right)) {
          if (left.name === "int" && right.name === "int") return INT;
          return DOUBLE;
        }
        return fail();
      }

      case "*": {
        // String repetition: `"ha" * 3` compiles to `"ha".repeat(3)`.
        if (left.kind === "string") {
          if (
            right.kind === "dynamic" ||
            (right.kind === "primitive" && isIntegral(right))
          ) {
            return STRING;
          }
          return fail(
            `Operator '*' cannot repeat a 'String' by a value of type '${typeToString(right)}'`,
          );
        }
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other)) return DYNAMIC;
          return fail();
        }
        if (isNumeric(left) && isNumeric(right)) {
          if (left.name === "byte" && right.name === "byte") {
            return fail("Operator '*' cannot be applied to two 'byte' operands");
          }
          const lub = numericLUB(left, right);
          return lub ?? fail();
        }
        return fail();
      }

      case "+": {
        if (left.kind === "string" || right.kind === "string") return STRING;
        if (left.kind === "array" && right.kind === "array") {
          if (typesEqual(left.element, right.element)) return left;
          return arrayType(joinTypes(left.element, right.element) ?? DYNAMIC);
        }

        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other) || other.kind === "array" || (other as any).kind === "string") return DYNAMIC;
          return fail();
        }

        if (isNumeric(left) && isNumeric(right)) {
          if (left.name === "byte" && right.name === "byte") {
            return fail("Operator '+' cannot be applied to two 'byte' operands");
          }
          const lub = numericLUB(left, right);
          return lub ?? fail();
        }
        return fail();
      }

      case "-":
      case "/":
      case "%": {
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other)) return DYNAMIC;
          return fail();
        }
        if (isNumeric(left) && isNumeric(right)) {
          if (left.name === "byte" && right.name === "byte") {
            return fail(`Operator '${operator}' cannot be applied to two 'byte' operands`);
          }
          const lub = numericLUB(left, right);
          return lub ?? fail();
        }
        return fail();
      }

      case "&":
      case "|":
      case "^": {
        if (operator === "^") {
          const isIntLike = (t: Type) => t.kind === "dynamic" || isIntegral(t);
          if (isIntLike(left) && isIntLike(right)) {
            this.addWarning(
              span.start,
              "BITWISE_XOR_HINT",
              "Note: '^' is bitwise XOR in TRAGScript (and JavaScript); use '**' or '**=' for exponentiation.",
            );
          }
        }
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isIntegral(other)) return DYNAMIC;
          return fail();
        }
        if (isIntegral(left) && isIntegral(right)) {
          if (left.name === "byte" && right.name === "byte") {
            return fail(`Operator '${operator}' cannot be applied to two 'byte' operands`);
          }
          const lub = numericLUB(left, right);
          return lub ?? fail();
        }
        return fail();
      }

      case "<<":
      case ">>":
      case ">>>": {
        const rightIsShiftCount = (type: Type) =>
          type.kind === "dynamic" ||
          (type.kind === "primitive" && (type.name === "int" || type.name === "byte"));

        if (leftDynamic) {
          if (rightIsShiftCount(right)) return DYNAMIC;
          return fail();
        }

        if (isIntegral(left)) {
          if (left.name === "byte") {
            return fail(`Operator '${operator}' cannot be applied to a 'byte' left operand`);
          }
          if (!rightIsShiftCount(right)) {
            return fail(
              `Right operand of '${operator}' must be an 'int', but got '${typeToString(right)}'`,
            );
          }
          return left;
        }
        return fail();
      }

      case "===":
      case "!==": {
        if (leftDynamic || rightDynamic) return BOOL;

        if (left.kind === "primitive" && right.kind === "primitive") {
          if (left.name === "bool" || right.name === "bool") {
            if (left.name === "bool" && right.name === "bool") return BOOL;
            return fail(
              `Operator '${operator}' cannot compare different value types '${typeToString(left)}' and '${typeToString(right)}'`,
            );
          }
          if (left.name === right.name) return BOOL;
          return fail(
            `Operator '${operator}' requires operands of the same value type, but got '${typeToString(left)}' and '${typeToString(right)}'`,
          );
        }

        if (this.areComparableReferences(left, right, true)) return BOOL;
        return fail();
      }

      case "==":
      case "!=": {
        if (leftDynamic || rightDynamic) return BOOL;

        if (
          left.kind === "primitive" &&
          right.kind === "primitive" &&
          left.name === "bool" &&
          right.name === "bool"
        ) {
          return BOOL;
        }

        if (left.kind === "primitive" && right.kind === "primitive") {
          if (left.name === "bool" || right.name === "bool") {
            return fail(
              `Operator '${operator}' cannot compare '${typeToString(left)}' and '${typeToString(right)}'`,
            );
          }
          if (!numericLUB(left, right)) {
            return fail(
              `Operator '${operator}' cannot compare incompatible numeric types '${typeToString(left)}' and '${typeToString(right)}'`,
            );
          }
          return BOOL;
        }

        if (this.areComparableReferences(left, right, false)) return BOOL;

        return fail(
          `Operator '${operator}' cannot compare '${typeToString(left)}' and '${typeToString(right)}'`,
        );
      }

      case "<":
      case "<=":
      case ">":
      case ">=": {
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other)) return BOOL;
          return fail();
        }

        if (isNumeric(left) && isNumeric(right)) {
          if (left.name === "byte" && right.name === "byte") {
            return fail(`Operator '${operator}' cannot be applied to two 'byte' operands`);
          }
          if (!numericLUB(left, right)) return fail();
          return BOOL;
        }
        return fail();
      }

      case "&&":
      case "||": {
        // Truthy operators: allow any usable value types.
        if (leftDynamic || rightDynamic) return DYNAMIC;
        if (left.kind === "void" || right.kind === "void") {
          return fail(`Operator '${operator}' cannot be applied to 'void'`);
        }
        if (left.kind === "primitive" && left.name === "bool" && right.kind === "primitive" && right.name === "bool") {
          return BOOL;
        }
        return joinTypes(left, right) ?? DYNAMIC;
      }

      case "xor":
      case "nand":
      case "nor":
      case "xnor": {
        if (left.kind === "void" || right.kind === "void") {
          return fail(`Operator '${operator}' cannot be applied to 'void'`);
        }
        return BOOL;
      }

      default:
        return fail(`Unsupported operator '${operator}' in Phase 2`);
    }
  }

  private areComparableReferences(left: Type, right: Type, strict: boolean): boolean {
    if (left.kind === "null" && right.kind === "null") return true;
    if (left.kind === "null") {
      return right.kind === "nullable" || isReferenceType(right);
    }
    if (right.kind === "null") {
      return left.kind === "nullable" || isReferenceType(left);
    }
    if (left.kind === "nullable" || right.kind === "nullable") {
      const innerLeft = nonNullableType(left);
      const innerRight = nonNullableType(right);
      if (innerLeft.kind === "dynamic" || innerRight.kind === "dynamic") return true;
      return this.areComparableReferences(innerLeft, innerRight, strict);
    }

    if (left.kind === "string" && right.kind === "string") return true;
    if (left.kind === "string" || right.kind === "string") return false;

    if (left.kind === "array" && right.kind === "array") {
      return strict || isAssignable(left.element, right.element) || isAssignable(right.element, left.element);
    }
    if (left.kind === "array" || right.kind === "array") return false;

    if (left.kind === "function" && right.kind === "function") {
      return strict || isAssignable(left, right) || isAssignable(right, left);
    }
    if (left.kind === "function" || right.kind === "function") return false;

    if (left.kind === "object" && right.kind === "object") {
      return strict || isAssignable(left, right) || isAssignable(right, left);
    }
    if (left.kind === "object" || right.kind === "object") return false;

    if (left.kind === "instance" && right.kind === "instance") {
      return isAssignable(left, right) || isAssignable(right, left);
    }

    return false;
  }
}

export function check(program: { body: Statement[] }, file = "<input>"): SemanticInfo {
  return new TypeChecker(file).check(program);
}

export function checkModule(
  program: { body: Statement[] },
  file: string,
  imports: ResolvedModuleImports,
  ambientPrelude: Statement[] = [],
): {
  info: SemanticInfo;
  exports: ModuleExports;
  classes: ReadonlyMap<string, ClassInfo>;
} {
  const checker = new TypeChecker(file);
  const info = checker.check(program, imports, ambientPrelude);
  return {
    info,
    exports: checker.collectExports(),
    classes: checker.classRegistry(),
  };
}
