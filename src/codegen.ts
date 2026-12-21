import type {
  AssignmentStatement,
  BindingPattern,
  BinaryOperator,
  BlockStatement,
  CallExpression,
  ClassDeclaration,
  ClassMember,
  ConstructorDeclaration,
  Expression,
  FieldDeclaration,
  ForInStatement,
  ForOfStatement,
  FunctionDeclaration,
  FunctionExpression,
  IfStatement,
  ImportDeclaration,
  MethodDeclaration,
  Parameter,
  Program,
  ReturnStatement,
  Statement,
  TryStatement,
  ThrowStatement,
  VarBinding,
  VarDeclStatement,
  WhileStatement,
} from "./ast.ts";
import type { SemanticInfo } from "./checker.ts";
import { CompileError } from "./diagnostics.ts";
import { transformPolyglot } from "./polyglot.ts";
import { DYNAMIC, type Type } from "./types.ts";

const PRECEDENCE = {
  ARROW: 0,
  CONDITIONAL: 1,
  NULLISH: 2,
  LOGICAL_OR: 3,
  LOGICAL_AND: 4,
  BITWISE_OR: 5,
  BITWISE_XOR: 6,
  BITWISE_AND: 7,
  EQUALITY: 8,
  RELATIONAL: 9,
  SHIFT: 10,
  ADDITIVE: 11,
  MULTIPLICATIVE: 12,
  UNARY: 13,
  POSTFIX: 14,
  PRIMARY: 15,
} as const;

const BINARY_PRECEDENCE: Readonly<Record<BinaryOperator, number>> = {
  "??": PRECEDENCE.NULLISH,
  "||": PRECEDENCE.LOGICAL_OR,
  "&&": PRECEDENCE.LOGICAL_AND,
  "|": PRECEDENCE.BITWISE_OR,
  "^": PRECEDENCE.BITWISE_XOR,
  "&": PRECEDENCE.BITWISE_AND,
  "==": PRECEDENCE.EQUALITY,
  "!=": PRECEDENCE.EQUALITY,
  "===": PRECEDENCE.EQUALITY,
  "!==": PRECEDENCE.EQUALITY,
  "<": PRECEDENCE.RELATIONAL,
  "<=": PRECEDENCE.RELATIONAL,
  ">": PRECEDENCE.RELATIONAL,
  ">=": PRECEDENCE.RELATIONAL,
  "<<": PRECEDENCE.SHIFT,
  ">>": PRECEDENCE.SHIFT,
  "+": PRECEDENCE.ADDITIVE,
  "-": PRECEDENCE.ADDITIVE,
  "*": PRECEDENCE.MULTIPLICATIVE,
  "/": PRECEDENCE.MULTIPLICATIVE,
  "%": PRECEDENCE.MULTIPLICATIVE,
};

const IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function propertyKey(name: string): string {
  return IDENTIFIER_PATTERN.test(name) ? name : JSON.stringify(name);
}

function isExternalModuleSpecifier(specifier: string): boolean {
  return !specifier.startsWith(".") && !specifier.startsWith("/");
}

function propertyAccess(object: string, property: string): string {
  return IDENTIFIER_PATTERN.test(property)
    ? `${object}.${property}`
    : `${object}[${JSON.stringify(property)}]`;
}

function optionalPropertyAccess(object: string, property: string): string {
  return IDENTIFIER_PATTERN.test(property)
    ? `${object}?.${property}`
    : `${object}?.[${JSON.stringify(property)}]`;
}

/** Rewrites TRAGScript module extensions to emitted JavaScript extensions. */
export function rewriteModuleSpecifier(specifier: string): string {
  if (specifier.endsWith(".tragscript")) {
    return `${specifier.slice(0, -".tragscript".length)}.js`;
  }
  if (specifier.endsWith(".trag")) {
    return `${specifier.slice(0, -".trag".length)}.js`;
  }
  return specifier;
}

export type TragHelperName =
  | "sleep"
  | "range"
  | "shuffle"
  | "quicksort"
  | "mergesort"
  | "heapsort"
  | "bubblesort"
  | "insertionsort"
  | "selectionsort"
  | "shellsort"
  | "radixsort"
  | "countsort";

const HELPER_ORDER: readonly TragHelperName[] = [
  "sleep",
  "range",
  "shuffle",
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

const SORT_HELPER_KEYS: Readonly<Record<string, TragHelperName>> = {
  alphabeticalsort: "quicksort",
  numericalsort: "quicksort",
  quicksort: "quicksort",
  mergesort: "mergesort",
  heapsort: "heapsort",
  bubblesort: "bubblesort",
  insertionsort: "insertionsort",
  selectionsort: "selectionsort",
  shellsort: "shellsort",
  radixsort: "radixsort",
  countsort: "countsort",
};

const STRING_CALL_ZERO = new Set<string>([
  "downcase",
  "upcase",
  "trim",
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
  "length",
]);

const ARRAY_CALL_ZERO = new Set<string>([
  "empty?",
  "isEmpty",
  "first",
  "last",
  "uniq",
  "compact",
  "reverse",
  "shuffle",
  "size",
  "count",
  "length",
  ...Object.keys(SORT_HELPER_KEYS),
]);

function helperText(key: TragHelperName, name: string): string {
  const lines: Record<TragHelperName, string[]> = {
    sleep: [
      `function ${name}(seconds) {`,
      "  return new Promise((resolve) => setTimeout(resolve, Math.max(0, seconds) * 1000));",
      "}",
    ],
    range: [
      `function ${name}(start, end, inclusive) {`,
      "  const result = [];",
      "  if (start <= end) {",
      "    for (let i = start; inclusive ? i <= end : i < end; i++) {",
      "      result.push(i);",
      "    }",
      "  } else {",
      "    for (let i = start; inclusive ? i >= end : i > end; i--) {",
      "      result.push(i);",
      "    }",
      "  }",
      "  return result;",
      "}",
    ],
    shuffle: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let i = arr.length - 1; i > 0; i--) {",
      "    const j = Math.floor(Math.random() * (i + 1));",
      "    const tmp = arr[i];",
      "    arr[i] = arr[j];",
      "    arr[j] = tmp;",
      "  }",
      "  return arr;",
      "}",
    ],
    quicksort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  if (arr.length < 2) return arr;",
      "  const pivot = arr[Math.floor(arr.length / 2)];",
      "  const left = [];",
      "  const middle = [];",
      "  const right = [];",
      "  for (const value of arr) {",
      "    if (value < pivot) left.push(value);",
      "    else if (value > pivot) right.push(value);",
      "    else middle.push(value);",
      "  }",
      `  return [...${name}(left), ...middle, ...${name}(right)];`,
      "}",
    ],
    mergesort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  if (arr.length < 2) return arr;",
      "  const mid = Math.floor(arr.length / 2);",
      `  const left = ${name}(arr.slice(0, mid));`,
      `  const right = ${name}(arr.slice(mid));`,
      "  const result = [];",
      "  let i = 0;",
      "  let j = 0;",
      "  while (i < left.length && j < right.length) {",
      "    if (left[i] <= right[j]) result.push(left[i++]);",
      "    else result.push(right[j++]);",
      "  }",
      "  return [...result, ...left.slice(i), ...right.slice(j)];",
      "}",
    ],
    heapsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  const n = arr.length;",
      "  const siftDown = (start, end) => {",
      "    let root = start;",
      "    while (true) {",
      "      let child = root * 2 + 1;",
      "      if (child >= end) break;",
      "      if (child + 1 < end && arr[child] < arr[child + 1]) child++;",
      "      if (arr[root] < arr[child]) {",
      "        const tmp = arr[root];",
      "        arr[root] = arr[child];",
      "        arr[child] = tmp;",
      "        root = child;",
      "      } else break;",
      "    }",
      "  };",
      "  for (let i = Math.floor(n / 2) - 1; i >= 0; i--) siftDown(i, n);",
      "  for (let i = n - 1; i > 0; i--) {",
      "    const tmp = arr[0];",
      "    arr[0] = arr[i];",
      "    arr[i] = tmp;",
      "    siftDown(0, i);",
      "  }",
      "  return arr;",
      "}",
    ],
    bubblesort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let i = 0; i < arr.length; i++) {",
      "    let swapped = false;",
      "    for (let j = 0; j + 1 < arr.length - i; j++) {",
      "      if (arr[j] > arr[j + 1]) {",
      "        const tmp = arr[j];",
      "        arr[j] = arr[j + 1];",
      "        arr[j + 1] = tmp;",
      "        swapped = true;",
      "      }",
      "    }",
      "    if (!swapped) break;",
      "  }",
      "  return arr;",
      "}",
    ],
    insertionsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let i = 1; i < arr.length; i++) {",
      "    const value = arr[i];",
      "    let j = i - 1;",
      "    while (j >= 0 && arr[j] > value) {",
      "      arr[j + 1] = arr[j];",
      "      j--;",
      "    }",
      "    arr[j + 1] = value;",
      "  }",
      "  return arr;",
      "}",
    ],
    selectionsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let i = 0; i < arr.length; i++) {",
      "    let min = i;",
      "    for (let j = i + 1; j < arr.length; j++) {",
      "      if (arr[j] < arr[min]) min = j;",
      "    }",
      "    if (min !== i) {",
      "      const tmp = arr[i];",
      "      arr[i] = arr[min];",
      "      arr[min] = tmp;",
      "    }",
      "  }",
      "  return arr;",
      "}",
    ],
    shellsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let gap = Math.floor(arr.length / 2); gap > 0; gap = Math.floor(gap / 2)) {",
      "    for (let i = gap; i < arr.length; i++) {",
      "      const value = arr[i];",
      "      let j = i;",
      "      while (j >= gap && arr[j - gap] > value) {",
      "        arr[j] = arr[j - gap];",
      "        j -= gap;",
      "      }",
      "      arr[j] = value;",
      "    }",
      "  }",
      "  return arr;",
      "}",
    ],
    radixsort: [
      `function ${name}(input) {`,
      "  let arr = input.slice();",
      "  for (const value of arr) {",
      "    if (!Number.isInteger(value) || value < 0) {",
      '      throw new RangeError("__trag_radixsort requires non-negative integers");',
      "    }",
      "  }",
      "  let max = 0;",
      "  for (const value of arr) max = Math.max(max, value);",
      "  for (let exp = 1; Math.floor(max / exp) > 0; exp *= 10) {",
      "    const buckets = Array.from({ length: 10 }, () => []);",
      "    for (const value of arr) buckets[Math.floor(value / exp) % 10].push(value);",
      "    arr = buckets.flat();",
      "  }",
      "  return arr;",
      "}",
    ],
    countsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (const value of arr) {",
      "    if (!Number.isInteger(value) || value < 0) {",
      '      throw new RangeError("__trag_countsort requires non-negative integers");',
      "    }",
      "  }",
      "  if (arr.length === 0) return arr;",
      "  let max = 0;",
      "  for (const value of arr) max = Math.max(max, value);",
      "  const counts = new Array(max + 1).fill(0);",
      "  for (const value of arr) counts[value]++;",
      "  const result = [];",
      "  for (let value = 0; value <= max; value++) {",
      "    for (let i = 0; i < counts[value]; i++) result.push(value);",
      "  }",
      "  return result;",
      "}",
    ],
  };
  return lines[key].join("\n");
}

export interface CodeGeneratorOptions {
  indent?: string;
  fileName?: string;
}

function escapeTemplateText(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    switch (ch) {
      case "\\":
        out += "\\\\";
        break;
      case "`":
        out += "\\`";
        break;
      case "$":
        if (text[i + 1] === "{") {
          out += "\\$";
        } else {
          out += "$";
        }
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      case "\b":
        out += "\\b";
        break;
      case "\f":
        out += "\\f";
        break;
      case "\v":
        out += "\\v";
        break;
      case "\0":
        out += "\\x00";
        break;
      case "\u2028":
        out += "\\u2028";
        break;
      case "\u2029":
        out += "\\u2029";
        break;
      default: {
        const code = ch.charCodeAt(0);
        if (code < 0x20) {
          out += `\\x${code.toString(16).padStart(2, "0")}`;
        } else {
          out += ch;
        }
      }
    }
  }
  return out;
}

export class CodeGenerator {
  private readonly info: SemanticInfo;
  private readonly indentUnit: string;
  private readonly fileName: string;
  private readonly usedNames = new Set<string>();
  private loopTempCounter = 0;
  private readonly helperNames = new Map<TragHelperName, string>();
  private readonly usedHelpers = new Set<TragHelperName>();

  constructor(info: SemanticInfo, options: CodeGeneratorOptions = {}) {
    this.info = info;
    this.indentUnit = options.indent ?? "  ";
    this.fileName = options.fileName ?? "<input>";
  }

  generate(program: Program): string {
    this.collectUsedNames(program);
    const lines = this.emitStatementLines(program.body, 0);
    const helpers = HELPER_ORDER.filter((key) => this.usedHelpers.has(key)).map(
      (key) => helperText(key, this.helperNames.get(key)!),
    );
    const all = [...helpers, ...lines];
    return all.length > 0 ? `${all.join("\n")}\n` : "";
  }

  /** Registers a `__trag_*` helper for emission at the top of the file. */
  private ensureHelper(key: TragHelperName): string {
    const existing = this.helperNames.get(key);
    if (existing !== undefined) return existing;
    const base = `__trag_${key}`;
    let candidate = base;
    let suffix = 2;
    while (this.usedNames.has(candidate)) {
      candidate = `${base}${suffix}`;
      suffix++;
    }
    this.helperNames.set(key, candidate);
    this.usedNames.add(candidate);
    this.usedHelpers.add(key);
    return candidate;
  }

  private emitZeroArg(
    object: string,
    name: string,
    receiver: "string" | "array",
  ): { code: string; precedence: number } {
    if (receiver === "string") {
      switch (name) {
        case "downcase":
        case "toLowerCase":
          return { code: `${object}.toLowerCase()`, precedence: PRECEDENCE.POSTFIX };
        case "upcase":
        case "toUpperCase":
          return { code: `${object}.toUpperCase()`, precedence: PRECEDENCE.POSTFIX };
        case "trim":
          return { code: `${object}.trim()`, precedence: PRECEDENCE.POSTFIX };
        case "trimStart":
          return { code: `${object}.trimStart()`, precedence: PRECEDENCE.POSTFIX };
        case "trimEnd":
          return { code: `${object}.trimEnd()`, precedence: PRECEDENCE.POSTFIX };
        case "empty?":
        case "isEmpty":
          return { code: `(${object}.length === 0)`, precedence: PRECEDENCE.PRIMARY };
        case "reverse":
          return {
            code: `[...${object}].reverse().join("")`,
            precedence: PRECEDENCE.POSTFIX,
          };
        case "first":
          return { code: `${object}[0]`, precedence: PRECEDENCE.POSTFIX };
        case "last":
          return {
            code: `${object}[${object}.length - 1]`,
            precedence: PRECEDENCE.POSTFIX,
          };
        case "size":
        case "count":
        case "length":
          return { code: `${object}.length`, precedence: PRECEDENCE.POSTFIX };
      }
    }
    // Array zero-argument helpers (also used for dynamic receivers).
    switch (name) {
      case "empty?":
      case "isEmpty":
        return { code: `(${object}.length === 0)`, precedence: PRECEDENCE.PRIMARY };
      case "join":
        return { code: `${object}.join(",")`, precedence: PRECEDENCE.POSTFIX };
      case "first":
        return { code: `${object}[0]`, precedence: PRECEDENCE.POSTFIX };
      case "last":
        return {
          code: `${object}[${object}.length - 1]`,
          precedence: PRECEDENCE.POSTFIX,
        };
      case "uniq":
        return { code: `[...new Set(${object})]`, precedence: PRECEDENCE.PRIMARY };
      case "compact":
        return {
          code: `${object}.filter((x) => x != null)`,
          precedence: PRECEDENCE.POSTFIX,
        };
      case "reverse":
        return { code: `${object}.slice().reverse()`, precedence: PRECEDENCE.POSTFIX };
      case "shuffle":
        return { code: `${this.ensureHelper("shuffle")}(${object})`, precedence: PRECEDENCE.POSTFIX };
      case "size":
      case "count":
      case "length":
        return { code: `${object}.length`, precedence: PRECEDENCE.POSTFIX };
      case "alphabeticalsort":
        return {
          code: `${object}.slice().sort((a, b) => a.localeCompare(b))`,
          precedence: PRECEDENCE.POSTFIX,
        };
      default: {
        const helperKey = SORT_HELPER_KEYS[name];
        if (helperKey !== undefined) {
          return {
            code: `${this.ensureHelper(helperKey)}(${object})`,
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        return { code: `${object}.${name}()`, precedence: PRECEDENCE.POSTFIX };
      }
    }
  }

  private emitStatementLines(statements: Statement[], level: number): string[] {
    const lines: string[] = [];
    for (const statement of statements) {
      const code = this.emitStatement(statement, level);
      if (code !== "") lines.push(code);
    }
    return lines;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private indent(level: number): string {
    return this.indentUnit.repeat(level);
  }

  private collectUsedNames(node: unknown): void {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) this.collectUsedNames(item);
      return;
    }
    const record = node as Record<string, unknown>;
    for (const key of ["name", "variable", "property", "superClass", "key", "local", "imported"]) {
      const value = record[key];
      if (typeof value === "string") this.usedNames.add(value);
    }
    for (const value of Object.values(record)) {
      if (value !== null && typeof value === "object") {
        this.collectUsedNames(value);
      }
    }
  }

  private emitForOfStatement(statement: ForOfStatement, level: number): string {
    const iterable = this.emitExpression(statement.iterable, 0, level);
    const kw = statement.declarationKind === "var" ? "let" : "const";
    const header = `${this.indent(level)}for (${kw} ${statement.variable} of ${iterable})`;
    return `${header}${this.emitBodyAfterHeader(statement.body, level)}`;
  }

  private emitTryStatement(statement: TryStatement, level: number): string {
    let out = `${this.indent(level)}try${this.emitBodyAfterHeader(statement.block, level)}`;
    if (statement.catchClause) {
      const name = statement.catchClause.name ?? "__trag_err";
      out += ` catch (${name})${this.emitBodyAfterHeader(statement.catchClause.body, level)}`;
    }
    if (statement.finallyBlock) {
      out += ` finally${this.emitBodyAfterHeader(statement.finallyBlock, level)}`;
    }
    return out;
  }

  private emitThrowStatement(statement: ThrowStatement, level: number): string {
    const value = this.emitExpression(statement.value, 0, level);
    return `${this.indent(level)}throw ${value};`;
  }

  private freshForInTemps(): { arr: string; len: string; i: string } {
    while (true) {
      this.loopTempCounter++;
      const suffix = String(this.loopTempCounter);
      const arr = `__trag_arr${suffix}`;
      const len = `__trag_len${suffix}`;
      const i = `__trag_i${suffix}`;
      if (
        !this.usedNames.has(arr) &&
        !this.usedNames.has(len) &&
        !this.usedNames.has(i)
      ) {
        this.usedNames.add(arr);
        this.usedNames.add(len);
        this.usedNames.add(i);
        return { arr, len, i };
      }
    }
  }

  private defaultForType(type: Type | undefined): string {
    if (type?.kind === "primitive") {
      return type.name === "bool" ? "false" : "0";
    }
    return "null";
  }

  private defaultInitializer(binding: VarBinding): string {
    return this.defaultForType(this.info.bindingTypes.get(binding) ?? DYNAMIC);
  }

  private defaultFieldInitializer(field: FieldDeclaration): string {
    return this.defaultForType(this.info.fieldTypes.get(field) ?? DYNAMIC);
  }

  // -------------------------------------------------------------------------
  // Statements
  // -------------------------------------------------------------------------

  private emitStatement(statement: Statement, level: number): string {
    switch (statement.kind) {
      case "VarDecl":
        return this.emitVarDecl(statement, level);
      case "JsCode": {
        let code: string;
        try {
          code = transformPolyglot(statement.language, statement.code);
        } catch (error) {
          throw new CompileError({
            file: this.fileName,
            line: statement.span.start.line,
            column: statement.span.start.column,
            message: `Polyglot block compilation failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
            phase: "codegen",
          });
        }
        const trimmed = code.replace(/^\s+|\s+$/g, "");
        if (trimmed === "") return "";
        return trimmed
          .split(/\r?\n/)
          .map((line) => `${this.indent(level)}${line}`)
          .join("\n");
      }
      case "AmbientDeclaration":
        return "";
      case "ImportDeclaration":
        return this.emitImportDeclaration(statement, level);
      case "FunctionDeclaration":
        return this.emitFunctionDeclaration(statement, level);
      case "ClassDeclaration":
        return this.emitClassDeclaration(statement, level);
      case "Block":
        return this.emitBlock(statement, level);
      case "If":
        return this.emitIfStatement(statement, level);
      case "While":
        return this.emitWhileStatement(statement, level);
      case "ForIn":
        return this.emitForInStatement(statement, level);
      case "ForOf":
        return this.emitForOfStatement(statement, level);
      case "Break":
        return `${this.indent(level)}break;`;
      case "Continue":
        return `${this.indent(level)}continue;`;
      case "Return":
        return this.emitReturn(statement, level);
      case "Try":
        return this.emitTryStatement(statement as any, level);
      case "Throw":
        return this.emitThrowStatement(statement as any, level);
      case "Assignment":
        return this.emitAssignment(statement, level);
      case "ExpressionStatement": {
        const expression = this.emitExpression(statement.expression, 0, level);
        return `${this.indent(level)}${expression};`;
      }
    }
  }

  private emitImportDeclaration(statement: ImportDeclaration, level: number): string {
    const namespace = statement.bindings.find((binding) => binding.kind === "namespace");
    let clause: string;
    if (namespace) {
      clause = `* as ${namespace.local}`;
    } else {
      const names = statement.bindings.map((binding) => {
        if (binding.kind !== "named") return "";
        return binding.imported === binding.local
          ? binding.imported
          : `${binding.imported} as ${binding.local}`;
      });
      clause = `{ ${names.join(", ")} }`;
    }
    const spec = isExternalModuleSpecifier(statement.specifier)
      ? statement.specifier
      : rewriteModuleSpecifier(statement.specifier);
    return `${this.indent(level)}import ${clause} from ${JSON.stringify(spec)};`;
  }

  private emitVarDecl(statement: VarDeclStatement, level: number): string {
    const keyword = statement.declarationKind === "var" ? "let" : "const";
    const prefix = statement.exported ? "export " : "";
    const parts = statement.bindings.map((binding) => {
      if (binding.pattern) {
        const initializer = binding.initializer
          ? this.emitExpression(binding.initializer, 0, level)
          : binding.pattern.kind === "ObjectPattern"
            ? "{}"
            : "[]";
        return `${this.emitBindingPattern(binding.pattern, level)} = ${initializer}`;
      }
      const initializer = binding.initializer
        ? this.emitExpression(binding.initializer, 0, level)
        : this.defaultInitializer(binding);
      return `${binding.name} = ${initializer}`;
    });
    return `${this.indent(level)}${prefix}${keyword} ${parts.join(", ")};`;
  }

  private emitBindingPattern(pattern: BindingPattern, level: number): string {
    const withDefault = (body: string, node: BindingPattern): string =>
      "defaultValue" in node && node.defaultValue
        ? `${body} = ${this.emitExpression(node.defaultValue, 0, level)}`
        : body;
    switch (pattern.kind) {
      case "NamePattern":
        return withDefault(pattern.name, pattern);
      case "RestPattern":
        return `...${this.emitBindingPattern(pattern.target, level)}`;
      case "ArrayPattern": {
        const elements = pattern.elements
          .map((element) => (element ? this.emitBindingPattern(element, level) : ""))
          .join(", ");
        return withDefault(`[${elements}]`, pattern);
      }
      case "ObjectPattern": {
        const properties = pattern.properties
          .map((property) => {
            const target = property.target;
            if (
              target.kind === "NamePattern" &&
              !target.defaultValue &&
              target.name === property.key &&
              IDENTIFIER_PATTERN.test(property.key)
            ) {
              return property.key;
            }
            return `${propertyKey(property.key)}: ${this.emitBindingPattern(target, level)}`;
          })
          .join(", ");
        return withDefault(`{ ${properties} }`, pattern);
      }
    }
  }

  private emitParameterList(params: Parameter[], level: number): string {
    return params
      .map((param) => {
        const name = param.rest ? `...${param.name}` : param.name;
        if (!param.defaultValue) return name;
        const value = this.emitExpression(param.defaultValue, 0, level);
        return `${name} = ${value}`;
      })
      .join(", ");
  }

  private emitBodyAfterHeader(block: BlockStatement, level: number): string {
    const lines = this.emitStatementLines(block.statements, level + 1);
    if (lines.length === 0) return " {}";
    return ` {\n${lines.join("\n")}\n${this.indent(level)}}`;
  }

  private emitFunctionDeclaration(declaration: FunctionDeclaration, level: number): string {
    const params = this.emitParameterList(declaration.params, level);
    const prefix = declaration.exported ? "export " : "";
    const asyncPrefix =
      this.info.asyncFunctions.has(declaration) || declaration.async ? "async " : "";
    const header = `${this.indent(level)}${prefix}${asyncPrefix}function ${declaration.name}(${params})`;
    return `${header}${this.emitBodyAfterHeader(declaration.body, level)}`;
  }

  private emitClassDeclaration(declaration: ClassDeclaration, level: number): string {
    const heritage = declaration.superClass ? ` extends ${declaration.superClass}` : "";
    const prefix = declaration.exported ? "export " : "";
    const header = `${this.indent(level)}${prefix}class ${declaration.name}${heritage}`;
    if (declaration.members.length === 0) return `${header} {}`;
    const lines = declaration.members.map((member) =>
      this.emitClassMember(member, declaration, level + 1),
    );
    return `${header} {\n${lines.join("\n")}\n${this.indent(level)}}`;
  }

  private emitClassMember(
    member: ClassMember,
    declaration: ClassDeclaration,
    level: number,
  ): string {
    switch (member.kind) {
      case "FieldDeclaration":
        return this.emitFieldDeclaration(member, level);
      case "MethodDeclaration":
        return this.emitMethodDeclaration(member, level);
      case "ConstructorDeclaration":
        return this.emitConstructorDeclaration(member, declaration, level);
    }
  }

  private emitFieldDeclaration(field: FieldDeclaration, level: number): string {
    const initializer = field.initializer
      ? this.emitExpression(field.initializer, 0, level)
      : this.defaultFieldInitializer(field);
    const prefix = field.static ? "static " : "";
    return `${this.indent(level)}${prefix}${propertyKey(field.name)} = ${initializer};`;
  }

  private emitMethodDeclaration(method: MethodDeclaration, level: number): string {
    const params = this.emitParameterList(method.params, level);
    const prefix = method.static ? "static " : "";
    const asyncPrefix =
      this.info.asyncFunctions.has(method) || method.async ? "async " : "";
    const header = `${this.indent(level)}${prefix}${asyncPrefix}${propertyKey(method.name)}(${params})`;
    return `${header}${this.emitBodyAfterHeader(method.body, level)}`;
  }

  private emitConstructorDeclaration(
    constructor: ConstructorDeclaration,
    declaration: ClassDeclaration,
    level: number,
  ): string {
    const params = this.emitParameterList(constructor.params, level);
    const bodyLevel = level + 1;
    const lines: string[] = [];
    let remaining = constructor.body.statements;

    if (declaration.superClass) {
      const first = remaining[0];
      const callsSuper =
        first?.kind === "ExpressionStatement" &&
        first.expression.kind === "CallExpression" &&
        first.expression.callee.kind === "SuperExpression";
      if (callsSuper && first) {
        lines.push(this.emitStatement(first, bodyLevel));
        remaining = remaining.slice(1);
      } else {
        lines.push(`${this.indent(bodyLevel)}super();`);
      }
    }

    for (const param of constructor.params) {
      if (param.propertyKind) {
        lines.push(`${this.indent(bodyLevel)}this.${param.name} = ${param.name};`);
      }
    }

    for (const statement of remaining) {
      const code = this.emitStatement(statement, bodyLevel);
      if (code !== "") lines.push(code);
    }

    const header = `${this.indent(level)}constructor(${params})`;
    if (lines.length === 0) return `${header} {}`;
    return `${header} {\n${lines.join("\n")}\n${this.indent(level)}}`;
  }

  private emitBlock(block: BlockStatement, level: number): string {
    const lines = this.emitStatementLines(block.statements, level + 1);
    if (lines.length === 0) {
      return `${this.indent(level)}{}`;
    }
    return `${this.indent(level)}{\n${lines.join("\n")}\n${this.indent(level)}}`;
  }

  private emitIfStatement(statement: IfStatement, level: number): string {
    const test = this.emitExpression(statement.test, 0, level);
    let code = `${this.indent(level)}if (${test})${this.emitBodyAfterHeader(
      statement.consequent,
      level,
    )}`;

    if (statement.alternate) {
      const alternate = statement.alternate;
      const single =
        alternate.statements.length === 1 ? alternate.statements[0] : undefined;
      if (single?.kind === "If") {
        const nested = this.emitIfStatement(single, level);
        const prefix = this.indent(level);
        const trimmed = nested.startsWith(prefix) ? nested.slice(prefix.length) : nested;
        code += ` else ${trimmed}`;
      } else {
        code += ` else${this.emitBodyAfterHeader(alternate, level)}`;
      }
    }

    return code;
  }

  private emitWhileStatement(statement: WhileStatement, level: number): string {
    const test = this.emitExpression(statement.test, 0, level);
    return `${this.indent(level)}while (${test})${this.emitBodyAfterHeader(
      statement.body,
      level,
    )}`;
  }

  private emitForInStatement(statement: ForInStatement, level: number): string {
    const temps = this.freshForInTemps();
    const iterable = this.emitExpression(statement.iterable, 0, level + 1);
    const loopLevel = level + 1;
    const innerLevel = level + 2;
    const lines: string[] = [];
    lines.push(`${this.indent(level)}{`);
    lines.push(`${this.indent(loopLevel)}const ${temps.arr} = ${iterable};`);
    lines.push(`${this.indent(loopLevel)}const ${temps.len} = ${temps.arr}.length;`);
    lines.push(
      `${this.indent(loopLevel)}for (let ${temps.i} = 0; ${temps.i} < ${temps.len}; ${temps.i}++) {`,
    );
    // Ranges iterate by value (`for (i in 1..5)` yields 1, 2, 3, 4, 5);
    // other iterables iterate by index, matching existing for..in semantics.
    const variableValue =
      statement.iterable.kind === "RangeExpression"
        ? `${temps.arr}[${temps.i}]`
        : temps.i;
    lines.push(`${this.indent(innerLevel)}const ${statement.variable} = ${variableValue};`);
    for (const child of statement.body.statements) {
      lines.push(this.emitStatement(child, innerLevel));
    }
    lines.push(`${this.indent(loopLevel)}}`);
    lines.push(`${this.indent(level)}}`);
    return lines.join("\n");
  }

  private emitReturn(statement: ReturnStatement, level: number): string {
    if (!statement.value) {
      return `${this.indent(level)}return;`;
    }
    const value = this.emitExpression(statement.value, 0, level);
    return `${this.indent(level)}return ${value};`;
  }

  private emitAssignment(statement: AssignmentStatement, level: number): string {
    const target = this.emitExpression(statement.target, 0, level);
    const value = this.emitExpression(statement.value, 0, level);
    if (
      statement.operator === "*=" &&
      this.info.expressionTypes.get(statement.target)?.kind === "string"
    ) {
      return `${this.indent(level)}${target} = ${target}.repeat(${value});`;
    }
    return `${this.indent(level)}${target} ${statement.operator} ${value};`;
  }

  // -------------------------------------------------------------------------
  // Expressions
  // -------------------------------------------------------------------------

  private emitExpression(expr: Expression, minPrecedence: number, level = 0): string {
    const { code, precedence } = this.emitExpressionRaw(expr, level);
    return precedence < minPrecedence ? `(${code})` : code;
  }

  private emitExpressionRaw(
    expr: Expression,
    level: number,
  ): { code: string; precedence: number } {
    switch (expr.kind) {
      case "NumberLiteral":
        return { code: expr.raw, precedence: PRECEDENCE.PRIMARY };

      case "StringLiteral":
        return { code: JSON.stringify(expr.value), precedence: PRECEDENCE.PRIMARY };

      case "InterpolatedString": {
        let code = "`";
        for (const part of expr.parts) {
          if (part.kind === "text") {
            code += escapeTemplateText(part.value);
          } else {
            code += `\${${this.emitExpression(part.expression, 0, level)}}`;
          }
        }
        code += "`";
        return { code, precedence: PRECEDENCE.PRIMARY };
      }

      case "BooleanLiteral":
        return { code: expr.value ? "true" : "false", precedence: PRECEDENCE.PRIMARY };

      case "NullLiteral":
        return { code: "null", precedence: PRECEDENCE.PRIMARY };

      case "RegexLiteral":
        return { code: expr.raw, precedence: PRECEDENCE.PRIMARY };

      case "AwaitExpression": {
        let argument: string;
        if (
          expr.argument.kind === "CallExpression" &&
          this.info.asyncCalls.has(expr.argument)
        ) {
          const call = this.emitCallExpression(expr.argument, level);
          argument =
            call.precedence < PRECEDENCE.UNARY ? `(${call.code})` : call.code;
        } else {
          argument = this.emitExpression(expr.argument, PRECEDENCE.UNARY, level);
        }
        return { code: `await ${argument}`, precedence: PRECEDENCE.UNARY };
      }

      case "Identifier":
        return { code: expr.name, precedence: PRECEDENCE.PRIMARY };

      case "ThisExpression":
        return { code: "this", precedence: PRECEDENCE.PRIMARY };

      case "SuperExpression":
        return { code: "super", precedence: PRECEDENCE.PRIMARY };

      case "MemberExpression": {
        const memberTarget = this.info.memberTargets.get(expr);
        if (memberTarget?.kind === "staticThis") {
          return {
            code: propertyAccess(memberTarget.className, memberTarget.name),
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        if (memberTarget) {
          const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
          return this.emitZeroArg(
            object,
            memberTarget.name,
            memberTarget.kind === "stringAlias" ? "string" : "array",
          );
        }
        if (expr.object.kind === "SuperExpression") {
          return {
            code: propertyAccess("super", expr.property),
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        return {
          code: expr.optional
            ? optionalPropertyAccess(object, expr.property)
            : propertyAccess(object, expr.property),
          precedence: PRECEDENCE.POSTFIX,
        };
      }

      case "IndexExpression": {
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        const index = this.emitExpression(expr.index, 0, level);
        return {
          code: expr.optional ? `${object}?.[${index}]` : `${object}[${index}]`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }

      case "RangeExpression": {
        const start = this.emitExpression(expr.start, 0, level);
        const end = this.emitExpression(expr.end, 0, level);
        return {
          code: `${this.ensureHelper("range")}(${start}, ${end}, ${expr.inclusive ? "true" : "false"})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }

      case "ArrayLiteral": {
        const elements = expr.elements
          .map((element) => {
            const code = this.emitExpression(element, 0, level);
            return element.kind === "RangeExpression" ? `...${code}` : code;
          })
          .join(", ");
        return { code: `[${elements}]`, precedence: PRECEDENCE.PRIMARY };
      }

      case "ObjectLiteral": {
        if (expr.properties.length === 0) {
          return { code: "{}", precedence: PRECEDENCE.PRIMARY };
        }
        const properties = expr.properties
          .map((property) => {
            const key = IDENTIFIER_PATTERN.test(property.key)
              ? property.key
              : JSON.stringify(property.key);
            return `${key}: ${this.emitExpression(property.value, 0, level)}`;
          })
          .join(", ");
        return { code: `{ ${properties} }`, precedence: PRECEDENCE.PRIMARY };
      }

      case "FunctionExpression":
        return this.emitFunctionExpression(expr, level);

      case "UnaryExpression": {
        let operand = this.emitExpression(expr.operand, PRECEDENCE.UNARY, level);
        if (
          (expr.operator === "-" && operand.startsWith("-")) ||
          (expr.operator === "+" && operand.startsWith("+"))
        ) {
          operand = `(${operand})`;
        }
        return {
          code: `${expr.operator}${operand}`,
          precedence: PRECEDENCE.UNARY,
        };
      }

      case "TypeofExpression": {
        const argument = this.emitExpression(expr.argument, PRECEDENCE.UNARY, level);
        return { code: `typeof ${argument}`, precedence: PRECEDENCE.UNARY };
      }

      case "InstanceofExpression": {
        const left = this.emitExpression(expr.left, PRECEDENCE.RELATIONAL, level);
        return {
          code: `${left} instanceof ${expr.right}`,
          precedence: PRECEDENCE.RELATIONAL,
        };
      }

      case "BinaryExpression": {
        if (
          expr.operator === "*" &&
          (this.info.expressionTypes.get(expr.left)?.kind === "string" ||
            expr.left.kind === "StringLiteral" ||
            expr.left.kind === "InterpolatedString")
        ) {
          const left = this.emitExpression(expr.left, PRECEDENCE.POSTFIX, level);
          const right = this.emitExpression(
            expr.right,
            PRECEDENCE.MULTIPLICATIVE + 1,
            level,
          );
          return { code: `${left}.repeat(${right})`, precedence: PRECEDENCE.POSTFIX };
        }
        const precedence = BINARY_PRECEDENCE[expr.operator];
        const left = this.emitExpression(expr.left, precedence, level);
        const right = this.emitExpression(expr.right, precedence + 1, level);
        return {
          code: `${left} ${expr.operator} ${right}`,
          precedence,
        };
      }

      case "ConditionalExpression": {
        const test = this.emitExpression(expr.test, PRECEDENCE.LOGICAL_OR, level);
        const consequent = this.emitExpression(expr.consequent, PRECEDENCE.NULLISH, level);
        const alternate = this.emitExpression(expr.alternate, PRECEDENCE.CONDITIONAL, level);
        return {
          code: `${test} ? ${consequent} : ${alternate}`,
          precedence: PRECEDENCE.CONDITIONAL,
        };
      }

      case "CallExpression": {
        const result = this.emitCallExpression(expr, level);
        if (this.info.asyncCalls.has(expr)) {
          return {
            code: `await ${result.code}`,
            precedence: PRECEDENCE.UNARY,
          };
        }
        return result;
      }

      case "NewExpression": {
        const args = expr.args
          .map((arg) => this.emitExpression(arg, 0, level))
          .join(", ");
        return {
          code: `new ${expr.callee.name}(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
    }
  }

  private emitFunctionExpression(
    expr: FunctionExpression,
    level: number,
  ): { code: string; precedence: number } {
    const singleBare =
      expr.params.length === 1 &&
      !expr.params[0]!.defaultValue &&
      !expr.params[0]!.rest;
    const params = singleBare
      ? expr.params[0]!.name
      : `(${this.emitParameterList(expr.params, level)})`;
    const asyncPrefix =
      this.info.asyncFunctions.has(expr) || expr.async ? "async " : "";

    if (expr.expressionBody) {
      let body = this.emitExpression(expr.expressionBody, 0, level);
      if (expr.expressionBody.kind === "ObjectLiteral") {
        body = `(${body})`;
      }
      return {
        code: `${asyncPrefix}${params} => ${body}`,
        precedence: PRECEDENCE.ARROW,
      };
    }

    const lines = this.emitStatementLines(expr.body.statements, level + 1);
    if (lines.length === 0) {
      return {
        code: `${asyncPrefix}${params} => {}`,
        precedence: PRECEDENCE.ARROW,
      };
    }

    return {
      code: `${asyncPrefix}${params} => {\n${lines.join("\n")}\n${this.indent(level)}}`,
      precedence: PRECEDENCE.ARROW,
    };
  }

  private emitCallExpression(
    expr: CallExpression,
    level: number,
  ): { code: string; precedence: number } {
    const target = this.info.callTargets.get(expr);
    const args = expr.args
      .map((arg) => this.emitExpression(arg, 0, level))
      .join(", ");

    if (target?.kind === "jsIntrinsic") {
      const arg = expr.args[0];
      const raw = arg && arg.kind === "StringLiteral" ? arg.value : "";
      return { code: `(${raw})`, precedence: PRECEDENCE.PRIMARY };
    }

    if (target?.kind === "builtin") {
      if (target.name === "sleep" || target.name === "wait") {
        return {
          code: `${this.ensureHelper("sleep")}(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      return {
        code: `console.log(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (target?.kind === "classConstructor") {
      return {
        code: `new ${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (expr.callee.kind === "SuperExpression") {
      return {
        code: `super(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (target?.kind === "arrayHelper" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(
        expr.callee.object,
        PRECEDENCE.POSTFIX,
        level,
      );
      const method =
        target.name === "each" || target.name === "forEach"
          ? "forEach"
          : target.name === "map" || target.name === "collect"
            ? "map"
            : "filter";
      return {
        code: `${object}.${method}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (target?.kind === "stringAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(
        expr.callee.object,
        PRECEDENCE.POSTFIX,
        level,
      );
      if (target.name === "include?" || target.name === "includes") {
        return {
          code: `${object}.includes(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      if (STRING_CALL_ZERO.has(target.name)) {
        return this.emitZeroArg(object, target.name, "string");
      }
      // Native string methods pass through: replace, replaceAll, split,
      // startsWith, endsWith, substring.
      return {
        code: `${object}.${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (target?.kind === "arrayAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(
        expr.callee.object,
        PRECEDENCE.POSTFIX,
        level,
      );
      if (target.name === "include?" || target.name === "includes") {
        return {
          code: `${object}.includes(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      if (target.name === "join") {
        const separator = expr.args.length === 0 ? '","' : args;
        return {
          code: `${object}.join(${separator})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      if (ARRAY_CALL_ZERO.has(target.name)) {
        return this.emitZeroArg(object, target.name, "array");
      }
      // Native array methods pass through: push, pop, shift, unshift, slice, concat.
      return {
        code: `${object}.${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    const callee = this.emitExpression(expr.callee, PRECEDENCE.POSTFIX, level);
    return {
      code: expr.optional ? `${callee}?.(${args})` : `${callee}(${args})`,
      precedence: PRECEDENCE.POSTFIX,
    };
  }
}

export function generate(
  program: Program,
  info: SemanticInfo,
  options: CodeGeneratorOptions = {},
): string {
  return new CodeGenerator(info, options).generate(program);
}
