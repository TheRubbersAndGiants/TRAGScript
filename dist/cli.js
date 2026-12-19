#!/usr/bin/env node

// src/cli.ts
import {
  mkdirSync as mkdirSync2,
  readFileSync as readFileSync3,
  realpathSync,
  watch as fsWatch,
  writeFileSync as writeFileSync2
} from "node:fs";
import { dirname as dirname3, resolve as resolve3 } from "node:path";
import { fileURLToPath } from "node:url";

// src/build.ts
import {
  existsSync,
  mkdirSync,
  readFileSync as readFileSync2,
  readdirSync,
  statSync,
  writeFileSync
} from "node:fs";
import { dirname as dirname2, join, relative as relative2, resolve as resolve2, sep as sep2 } from "node:path";

// src/modules.ts
import { readFileSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";

// src/diagnostics.ts
function levenshtein(a, b) {
  if (a === b)
    return 0;
  if (a.length === 0)
    return b.length;
  if (b.length === 0)
    return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let current = new Array(b.length + 1);
  for (let i = 1;i <= a.length; i++) {
    current[0] = i;
    for (let j = 1;j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    [previous, current] = [current, previous];
  }
  return previous[b.length];
}
function findClosestMatch(name, candidates) {
  let best;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    if (candidate === name)
      continue;
    let distance;
    if (candidate.toLowerCase() === name.toLowerCase()) {
      distance = 0;
    } else if (candidate.toLowerCase().startsWith(name.toLowerCase()) || name.toLowerCase().startsWith(candidate.toLowerCase())) {
      distance = Math.abs(candidate.length - name.length);
    } else {
      distance = levenshtein(name, candidate);
    }
    const maxLen = Math.max(name.length, candidate.length);
    const threshold = maxLen <= 5 ? 2 : Math.max(2, Math.floor(maxLen / 3));
    if (distance <= threshold && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      if (bestDistance === 0)
        break;
    }
  }
  return best;
}
function suggestionSuffix(name, candidates) {
  const suggestion = findClosestMatch(name, candidates);
  return suggestion === undefined ? "" : `; did you mean '${suggestion}'?`;
}
function formatDiagnostic(diagnostic) {
  const header = `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}: error: ${diagnostic.message}`;
  if (diagnostic.sourceLine === undefined)
    return header;
  const sourceLine = diagnostic.sourceLine.replace(/\r$/, "");
  const caretOffset = Math.max(0, diagnostic.column - 1);
  const prefix = sourceLine.slice(0, caretOffset).replace(/[^\t]/g, " ");
  return `${header}
${sourceLine}
${prefix}^`;
}
function attachSourceLine(diagnostic, source) {
  if (diagnostic.sourceLine !== undefined)
    return diagnostic;
  const lines = source.split(/\r\n|\n|\r/);
  const line = lines[diagnostic.line - 1];
  if (line === undefined)
    return diagnostic;
  return { ...diagnostic, sourceLine: line };
}
class CompileError extends Error {
  diagnostics;
  constructor(diagnostics) {
    const list = Array.isArray(diagnostics) ? diagnostics : [diagnostics];
    super(list.map(formatDiagnostic).join(`
`));
    this.name = "CompileError";
    this.diagnostics = list;
  }
}

// src/types.ts
function primitive(name) {
  return { kind: "primitive", name };
}
var BOOL = primitive("bool");
var BYTE = primitive("byte");
var INT = primitive("int");
var UINT = primitive("uint");
var LONG = primitive("long");
var ULONG = primitive("ulong");
var FLOAT = primitive("float");
var DOUBLE = primitive("double");
var STRING = { kind: "string" };
var DYNAMIC = { kind: "dynamic" };
var VOID = { kind: "void" };
var NULL = { kind: "null" };
var ERROR_TYPE = { kind: "error" };
var NAMED_TYPES = {
  bool: BOOL,
  byte: BYTE,
  int: INT,
  uint: UINT,
  long: LONG,
  ulong: ULONG,
  float: FLOAT,
  double: DOUBLE,
  String: STRING
};
function arrayType(element) {
  return { kind: "array", element };
}
function objectType(fields) {
  return { kind: "object", fields };
}
function functionType(params, returnType, minArgs = params.length) {
  return { kind: "function", params, minArgs, returnType };
}
function instanceType(name, base, id = name) {
  return base ? { kind: "instance", name, id, base } : { kind: "instance", name, id };
}
function isReferenceType(type) {
  return type.kind === "string" || type.kind === "array" || type.kind === "object" || type.kind === "function" || type.kind === "instance";
}
function needsArrayElementParens(type) {
  return type.kind === "function";
}
function typeToString(type) {
  switch (type.kind) {
    case "primitive":
      return type.name;
    case "string":
      return "String";
    case "dynamic":
      return "*";
    case "void":
      return "void";
    case "null":
      return "null";
    case "error":
      return "<error>";
    case "array": {
      const element = typeToString(type.element);
      return `${needsArrayElementParens(type.element) ? `(${element})` : element}[]`;
    }
    case "object": {
      const fields = [];
      for (const [name, fieldType] of type.fields) {
        fields.push(`${name}: ${typeToString(fieldType)}`);
      }
      return fields.length > 0 ? `{ ${fields.join(", ")} }` : "{}";
    }
    case "function":
      return `(${type.params.map(typeToString).join(", ")}) => ${typeToString(type.returnType)}`;
    case "instance":
      return type.name;
  }
}
function typesEqual(a, b) {
  if (a === b)
    return true;
  if (a.kind !== b.kind)
    return false;
  switch (a.kind) {
    case "primitive":
      return b.kind === "primitive" && a.name === b.name;
    case "array":
      return b.kind === "array" && typesEqual(a.element, b.element);
    case "object": {
      if (b.kind !== "object" || a.fields.size !== b.fields.size)
        return false;
      for (const [name, fieldType] of a.fields) {
        const other = b.fields.get(name);
        if (!other || !typesEqual(fieldType, other))
          return false;
      }
      return true;
    }
    case "function": {
      if (b.kind !== "function" || a.params.length !== b.params.length)
        return false;
      if (a.minArgs !== b.minArgs)
        return false;
      if (!typesEqual(a.returnType, b.returnType))
        return false;
      return a.params.every((param, index) => typesEqual(param, b.params[index]));
    }
    case "instance":
      return b.kind === "instance" && a.id === b.id;
    default:
      return true;
  }
}
function isNumeric(type) {
  return type.kind === "primitive" && type.name !== "bool";
}
function isIntegral(type) {
  return type.kind === "primitive" && (type.name === "byte" || type.name === "int" || type.name === "uint" || type.name === "long" || type.name === "ulong");
}
function numericLUB(a, b) {
  if (a.name === "bool" || b.name === "bool")
    return null;
  if (a.name === b.name)
    return a;
  if (a.name === "byte")
    return b;
  if (b.name === "byte")
    return a;
  if (a.name === "double" || b.name === "double")
    return DOUBLE;
  if (a.name === "float" || b.name === "float")
    return FLOAT;
  if (a.name === "ulong" || b.name === "ulong") {
    const other = a.name === "ulong" ? b : a;
    if (other.name === "ulong" || other.name === "uint")
      return ULONG;
    return null;
  }
  if (a.name === "long" || b.name === "long")
    return LONG;
  if (a.name === "int" && b.name === "uint" || a.name === "uint" && b.name === "int") {
    return LONG;
  }
  return null;
}
function commonInstanceType(a, b) {
  const aChain = [];
  for (let current = a;current; current = current.base) {
    aChain.push(current);
  }
  for (let current = b;current; current = current.base) {
    const match = aChain.find((candidate) => candidate.id === current.id);
    if (match)
      return match;
  }
  return null;
}
function joinTypes(a, b) {
  if (a.kind === "error" || b.kind === "error")
    return ERROR_TYPE;
  if (typesEqual(a, b))
    return a;
  if (a.kind === "dynamic" || b.kind === "dynamic")
    return DYNAMIC;
  if (a.kind === "null")
    return isReferenceType(b) ? b : null;
  if (b.kind === "null")
    return isReferenceType(a) ? a : null;
  if (a.kind === "primitive" && b.kind === "primitive") {
    return numericLUB(a, b);
  }
  if (a.kind === "array" && b.kind === "array") {
    const element = joinTypes(a.element, b.element);
    return element ? arrayType(element) : null;
  }
  if (a.kind === "instance" && b.kind === "instance") {
    return commonInstanceType(a, b);
  }
  if (a.kind === "object" && b.kind === "object") {
    const fields = new Map;
    for (const [name, type] of a.fields) {
      const other = b.fields.get(name);
      if (other === undefined)
        continue;
      const joined = joinTypes(type, other);
      if (!joined)
        return null;
      fields.set(name, joined);
    }
    return objectType(fields);
  }
  return null;
}
var UINT_MAX = 4294967295;
var TWO_24 = 16777216;
var TWO_31 = 2147483648;
var TWO_53 = 9007199254740992;
var TWO_63 = 9223372036854776000;
function isIntegerLiteral(literal) {
  return literal !== undefined && !literal.isFloat;
}
function isAssignable(source, target, literal) {
  if (source.kind === "error" || target.kind === "error")
    return true;
  if (source.kind === "void" || target.kind === "void") {
    return source.kind === "void" && target.kind === "void";
  }
  if (typesEqual(source, target))
    return true;
  if (target.kind === "dynamic")
    return true;
  if (source.kind === "dynamic")
    return true;
  if (source.kind === "null")
    return isReferenceType(target);
  if (source.kind === "array" && target.kind === "array") {
    return isAssignable(source.element, target.element);
  }
  if (source.kind === "object" && target.kind === "object") {
    for (const [name, targetField] of target.fields) {
      const sourceField = source.fields.get(name);
      if (!sourceField)
        return false;
      if (!isAssignable(sourceField, targetField))
        return false;
    }
    return true;
  }
  if (source.kind === "instance" && target.kind === "instance") {
    for (let current = source;current; current = current.base) {
      if (current.id === target.id)
        return true;
    }
    return false;
  }
  if (source.kind === "function" && target.kind === "function") {
    if (target.params.length > source.params.length)
      return false;
    if (source.minArgs > target.minArgs)
      return false;
    for (let i = 0;i < target.params.length; i++) {
      if (!isAssignable(target.params[i], source.params[i]))
        return false;
    }
    return isAssignable(source.returnType, target.returnType);
  }
  if (source.kind === "string" || target.kind === "string")
    return false;
  if (source.kind !== "primitive" || target.kind !== "primitive")
    return false;
  const from = source.name;
  const to = target.name;
  if (from === "bool" || to === "bool")
    return false;
  if (from === to)
    return true;
  switch (from) {
    case "byte":
      return ["int", "uint", "long", "ulong", "float", "double"].includes(to);
    case "int":
      if (to === "long" || to === "double")
        return true;
      if (to === "float") {
        return isIntegerLiteral(literal) && literal.value >= -TWO_24 && literal.value < TWO_24;
      }
      if (to === "uint" || to === "ulong") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value <= UINT_MAX;
      }
      return false;
    case "uint":
      if (to === "long" || to === "double")
        return true;
      if (to === "float") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value < TWO_24;
      }
      if (to === "int") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value < TWO_31;
      }
      return false;
    case "long":
      if (to === "double") {
        return isIntegerLiteral(literal) && Math.abs(literal.value) < TWO_53;
      }
      if (to === "ulong") {
        return isIntegerLiteral(literal) && literal.value >= 0;
      }
      return false;
    case "ulong":
      if (to === "double") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value < TWO_53;
      }
      if (to === "long") {
        return isIntegerLiteral(literal) && literal.value >= 0 && literal.value < TWO_63;
      }
      return false;
    case "float":
      return to === "double";
    case "double":
      return to === "float" && literal !== undefined && literal.isFloat;
    default:
      return false;
  }
}

// src/checker.ts
var SORT_NAMES = [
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
  "countsort"
];
var NUMERIC_SORT_NAMES = SORT_NAMES.filter((name) => name !== "alphabeticalsort");
var BROWSER_GLOBAL_NAMES = [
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
  "performance",
  "globalThis",
  "crypto",
  "Map",
  "Set",
  "Error",
  "TypeError",
  "RangeError",
  "Number",
  "String",
  "Boolean",
  "Object",
  "THREE",
  "process",
  "Buffer",
  "__dirname",
  "__filename",
  "require",
  "module",
  "exports",
  "Bun",
  "Deno"
];
function browserEventFields() {
  return new Map([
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
    ["stopPropagation", functionType([], VOID)]
  ]);
}
function browserTypeForName(name) {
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
    case "HTMLElement":
      return objectType(new Map([
        ["innerHTML", STRING],
        ["textContent", STRING],
        ["addEventListener", functionType([STRING, DYNAMIC, DYNAMIC], VOID, 2)],
        ["removeEventListener", functionType([STRING, DYNAMIC, DYNAMIC], VOID, 2)],
        ["appendChild", functionType([DYNAMIC], VOID)],
        ["focus", functionType([], VOID)],
        ["click", functionType([], VOID)],
        ["style", DYNAMIC],
        ["classList", DYNAMIC]
      ]));
    case "Array":
      return arrayType(DYNAMIC);
    case "RegExp":
    case "URL":
    case "URLSearchParams":
    case "Date":
    case "Promise":
      return DYNAMIC;
    default:
      return;
  }
}
var STRING_METHOD_NAMES = [
  "downcase",
  "upcase",
  "include?",
  "includes",
  "empty?",
  "isEmpty",
  "trim",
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
  "length"
];
var ARRAY_METHOD_NAMES = [
  "include?",
  "includes",
  "empty?",
  "isEmpty",
  "join",
  "push",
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
  "size",
  "count",
  "length",
  ...SORT_NAMES
];
var STRING_ZERO_ARG_NAMES = new Set([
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
  "count"
]);
var ARRAY_ZERO_ARG_NAMES = new Set([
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
  ...SORT_NAMES
]);
function isStringAliasName(name) {
  return STRING_METHOD_NAMES.includes(name);
}
function isArrayAliasName(name) {
  return ARRAY_METHOD_NAMES.includes(name);
}
function isSortName(name) {
  return SORT_NAMES.includes(name);
}
class Scope {
  parent;
  symbols = new Map;
  constructor(parent) {
    this.parent = parent;
  }
  lookup(name) {
    let scope = this;
    while (scope) {
      const symbol = scope.symbols.get(name);
      if (symbol)
        return symbol;
      scope = scope.parent;
    }
    return;
  }
  hasCurrent(name) {
    return this.symbols.has(name);
  }
  allNames() {
    const names = [];
    let scope = this;
    while (scope) {
      for (const name of scope.symbols.keys())
        names.push(name);
      scope = scope.parent;
    }
    return names;
  }
  define(symbol) {
    this.symbols.set(symbol.name, symbol);
  }
}
var INT_MAX_BIGINT = 2147483647n;
var LONG_MAX_BIGINT = 9223372036854775807n;
function createBuiltinScope() {
  const scope = new Scope;
  for (const name of ["trace", "puts", "print"]) {
    scope.define({
      kind: "function",
      name,
      params: [],
      minArgs: 0,
      returnType: VOID,
      builtin: name
    });
  }
  for (const name of BROWSER_GLOBAL_NAMES) {
    scope.define({
      kind: "variable",
      name,
      type: DYNAMIC,
      mutable: false,
      immutableReason: "const"
    });
  }
  return scope;
}
function numericLiteralOf(expr) {
  if (!expr)
    return;
  if (expr.kind === "NumberLiteral") {
    return { value: expr.value, isFloat: expr.isFloat };
  }
  if (expr.kind === "UnaryExpression" && (expr.operator === "-" || expr.operator === "+")) {
    const inner = numericLiteralOf(expr.operand);
    if (!inner)
      return;
    return {
      value: expr.operator === "-" ? -inner.value : inner.value,
      isFloat: inner.isFloat
    };
  }
  return;
}
function statementDefinitelyReturns(statement) {
  if (statement.kind === "Return" || statement.kind === "Throw")
    return true;
  if (statement.kind === "Block")
    return blockDefinitelyReturns(statement);
  if (statement.kind === "If") {
    return statement.alternate !== undefined && blockDefinitelyReturns(statement.consequent) && blockDefinitelyReturns(statement.alternate);
  }
  if (statement.kind === "Try") {
    const tryReturns = blockDefinitelyReturns(statement.block);
    const catchReturns = statement.catchClause ? blockDefinitelyReturns(statement.catchClause.body) : false;
    const finallyReturns = statement.finallyBlock ? blockDefinitelyReturns(statement.finallyBlock) : false;
    if (finallyReturns)
      return true;
    if (statement.catchClause)
      return tryReturns && catchReturns;
    return tryReturns;
  }
  return false;
}
function blockDefinitelyReturns(block) {
  const last = block.statements[block.statements.length - 1];
  return last ? statementDefinitelyReturns(last) : false;
}
function assignmentBinaryOperator(operator) {
  return operator.slice(0, -1);
}
function isIntegerPrimitiveName(type, names) {
  return type.kind === "primitive" && names.includes(type.name);
}
function isArrayHelperName(name) {
  return name === "each" || name === "forEach" || name === "map" || name === "collect" || name === "select" || name === "filter";
}
function paramNamesOf(params) {
  return params.map((param) => param.name);
}
function normalizeVisibility(v) {
  return v ?? "public";
}
function expressionLabel(expr) {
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

class TypeChecker {
  file;
  info = {
    expressionTypes: new Map,
    bindingTypes: new Map,
    parameterTypes: new Map,
    fieldTypes: new Map,
    callTargets: new Map,
    memberTargets: new Map,
    functionReturnTypes: new Map
  };
  diagnostics = [];
  functionStack = [];
  thisStack = [];
  loopDepth = 0;
  globalScope;
  classes = new Map;
  classByBindingName = new Map;
  classInfoByDeclaration = new Map;
  handledTopLevelAmbients = new Set;
  programBody = [];
  constructor(file = "<input>") {
    this.file = file;
  }
  check(program, imports = new Map) {
    this.programBody = program.body;
    this.globalScope = new Scope(createBuiltinScope());
    this.prepareImports(program.body, imports, this.globalScope);
    this.prepareClasses(program.body, this.globalScope);
    this.prepareTopLevelAmbients(program.body, this.globalScope);
    for (const statement of program.body) {
      if (statement.kind === "ClassDeclaration") {
        this.checkTopLevelClassStatement(statement, this.globalScope);
      } else if (statement.kind === "ImportDeclaration") {
        continue;
      } else if (statement.kind === "AmbientDeclaration" && this.handledTopLevelAmbients.has(statement)) {
        continue;
      } else {
        this.checkStatement(statement, this.globalScope);
      }
    }
    if (this.diagnostics.length > 0) {
      throw new CompileError(this.diagnostics);
    }
    return this.info;
  }
  classRegistry() {
    return this.classes;
  }
  collectExports() {
    const exports = new Map;
    for (const statement of this.programBody) {
      if (statement.kind !== "VarDecl" && statement.kind !== "FunctionDeclaration" && statement.kind !== "ClassDeclaration") {
        continue;
      }
      if (!statement.exported)
        continue;
      if (statement.kind === "VarDecl") {
        for (const binding of statement.bindings) {
          const symbol = this.globalScope.lookup(binding.name);
          if (symbol?.kind === "variable") {
            exports.set(binding.name, {
              kind: "variable",
              name: binding.name,
              type: symbol.type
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
            paramNames: paramNamesOf(statement.params)
          });
        }
      } else if (statement.kind === "ClassDeclaration") {
        const info = this.classInfoByDeclaration.get(statement);
        if (info) {
          exports.set(statement.name, { kind: "class", name: statement.name, info });
        }
      }
    }
    return exports;
  }
  prepareImports(body, imports, scope) {
    for (const statement of body) {
      if (statement.kind !== "ImportDeclaration")
        continue;
      const moduleInterface = imports.get(statement);
      if (!moduleInterface) {
        this.addError(statement.specifierSpan.start, `Module '${statement.specifier}' was not resolved`);
        continue;
      }
      const moduleExports = moduleInterface.exports;
      for (const [id, info] of moduleInterface.classes) {
        if (!this.classes.has(id))
          this.classes.set(id, info);
      }
      for (const binding of statement.bindings) {
        if (scope.hasCurrent(binding.local)) {
          this.addError(binding.span.start, `Cannot redeclare '${binding.local}' in the same scope`);
          continue;
        }
        if (moduleInterface.external) {
          scope.define({
            kind: "variable",
            name: binding.local,
            type: DYNAMIC,
            mutable: false,
            immutableReason: "import"
          });
          continue;
        }
        if (binding.kind === "namespace") {
          scope.define({
            kind: "namespace",
            name: binding.local,
            exports: moduleExports
          });
          continue;
        }
        const exported = moduleExports.get(binding.imported);
        if (!exported) {
          this.addError(binding.span.start, `Module '${statement.specifier}' does not export '${binding.imported}'${suggestionSuffix(binding.imported, moduleExports.keys())}`);
          continue;
        }
        if (exported.kind === "variable") {
          scope.define({
            kind: "variable",
            name: binding.local,
            type: exported.type,
            mutable: false,
            immutableReason: "import"
          });
        } else if (exported.kind === "function") {
          scope.define({
            kind: "function",
            name: binding.local,
            params: exported.params,
            minArgs: exported.minArgs,
            paramNames: exported.paramNames,
            returnType: exported.returnType
          });
        } else {
          this.registerImportedClass(binding.local, exported.info);
          scope.define({
            kind: "class",
            name: binding.local,
            info: exported.info
          });
        }
      }
    }
  }
  registerImportedClass(localName, info) {
    if (!this.classes.has(info.id)) {
      this.classes.set(info.id, info);
    }
    this.classByBindingName.set(localName, info);
  }
  addError(location, message) {
    this.diagnostics.push({
      file: this.file,
      line: location.line,
      column: location.column,
      message,
      phase: "type"
    });
  }
  currentFunction() {
    return this.functionStack[this.functionStack.length - 1];
  }
  currentThisContext() {
    return this.thisStack[this.thisStack.length - 1];
  }
  prepareTopLevelAmbients(body, globalScope) {
    for (const statement of body) {
      if (statement.kind !== "AmbientDeclaration")
        continue;
      this.handledTopLevelAmbients.add(statement);
      this.checkAmbientDeclaration(statement, globalScope);
    }
  }
  checkAmbientDeclaration(statement, scope) {
    for (const binding of statement.bindings) {
      const type = binding.typeAnnotation ? this.resolveTypeNode(binding.typeAnnotation, "value") : DYNAMIC;
      if (scope.hasCurrent(binding.name)) {
        const existing = scope.lookup(binding.name);
        if (existing?.kind === "variable" && BROWSER_GLOBAL_NAMES.includes(binding.name)) {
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
        immutableReason: statement.declarationKind === "const" ? "const" : undefined
      });
    }
  }
  prepareClasses(body, globalScope) {
    for (const statement of body) {
      if (statement.kind !== "ClassDeclaration")
        continue;
      const name = statement.name;
      if (globalScope.hasCurrent(name)) {
        this.addError(statement.span.start, `Cannot redeclare '${name}' in the same scope`);
        continue;
      }
      const id = `${this.file}#${name}`;
      const info = {
        name,
        id,
        declaration: statement,
        instanceType: instanceType(name, undefined, id),
        fields: new Map,
        methods: new Map,
        staticFields: new Map,
        staticMethods: new Map,
        analyzed: false,
        analyzing: false
      };
      this.classes.set(id, info);
      this.classByBindingName.set(name, info);
      this.classInfoByDeclaration.set(statement, info);
      globalScope.define({ kind: "class", name, info });
    }
    const localClasses = [...this.classInfoByDeclaration.values()];
    for (const info of localClasses) {
      const superName = info.declaration.superClass;
      if (!superName)
        continue;
      const location = info.declaration.superClassSpan?.start ?? info.declaration.span.start;
      const base = this.classByBindingName.get(superName);
      if (!base) {
        this.addError(location, `Unknown superclass '${superName}'${suggestionSuffix(superName, this.classByBindingName.keys())}`);
        continue;
      }
      if (base === info) {
        this.addError(location, `Class '${info.name}' cannot extend itself`);
        continue;
      }
      info.base = base;
    }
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
        const location = info.declaration.superClassSpan?.start ?? info.declaration.span.start;
        this.addError(location, `Cyclic inheritance involving '${info.name}'`);
        info.base = undefined;
      }
    }
    for (const info of localClasses) {
      info.instanceType = this.buildInstanceType(info);
    }
    for (const info of localClasses) {
      this.prepareClassMembers(info);
    }
    for (const info of localClasses) {
      for (const fieldName of info.fields.keys()) {
        let base = info.base;
        while (base) {
          if (base.fields.has(fieldName)) {
            this.addError(info.declaration.span.start, `Field '${fieldName}' in class '${info.name}' conflicts with a field in base class '${base.name}'`);
            break;
          }
          base = base.base;
        }
      }
    }
  }
  buildInstanceType(info) {
    const base = info.base ? this.buildInstanceType(info.base) : undefined;
    return instanceType(info.name, base, info.id);
  }
  simpleDefaultType(expr) {
    switch (expr.kind) {
      case "NumberLiteral": {
        if (expr.isFloat)
          return DOUBLE;
        try {
          const value = BigInt(expr.raw);
          if (value > LONG_MAX_BIGINT)
            return DYNAMIC;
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
        const fields = new Map;
        for (const property of expr.properties) {
          fields.set(property.key, this.simpleDefaultType(property.value));
        }
        return objectType(fields);
      }
      case "FunctionExpression":
        return functionType(expr.params.map(() => DYNAMIC), DYNAMIC, this.minArgsOf(expr.params));
      case "UnaryExpression":
        if (expr.operator === "+" || expr.operator === "-") {
          return this.simpleDefaultType(expr.operand);
        }
        return DYNAMIC;
      default:
        return DYNAMIC;
    }
  }
  minArgsOf(params) {
    let minArgs = 0;
    for (let i = 0;i < params.length; i++) {
      if (!params[i].defaultValue)
        minArgs = i + 1;
    }
    return minArgs;
  }
  prepareClassMembers(info) {
    for (const member of info.declaration.members) {
      switch (member.kind) {
        case "FieldDeclaration": {
          const fieldMap = member.static ? info.staticFields : info.fields;
          const methodMap = member.static ? info.staticMethods : info.methods;
          if (fieldMap.has(member.name)) {
            this.addError(member.span.start, `Duplicate field '${member.name}' in class '${info.name}'`);
            break;
          }
          if (methodMap.has(member.name)) {
            this.addError(member.span.start, `Class '${info.name}' already has a method named '${member.name}'`);
          }
          let type;
          if (member.typeAnnotation) {
            type = this.resolveTypeNode(member.typeAnnotation, "value");
          } else if (member.initializer) {
            type = this.simpleDefaultType(member.initializer);
          } else {
            type = DYNAMIC;
          }
          this.info.fieldTypes.set(member, type);
          if (member.declarationKind === "const" && !member.initializer) {
            this.addError(member.span.start, `Immutable field '${info.name}.${member.name}' requires an initializer or constructor parameter property`);
          }
          fieldMap.set(member.name, {
            name: member.name,
            type,
            mutable: member.declarationKind === "var",
            declaration: member,
            owner: info,
            visibility: normalizeVisibility(member.visibility)
          });
          break;
        }
        case "MethodDeclaration": {
          const methodMap = member.static ? info.staticMethods : info.methods;
          const fieldMap = member.static ? info.staticFields : info.fields;
          if (methodMap.has(member.name)) {
            this.addError(member.span.start, `Duplicate method '${member.name}' in class '${info.name}'`);
            break;
          }
          if (fieldMap.has(member.name)) {
            this.addError(member.span.start, `Class '${info.name}' already has a field named '${member.name}'`);
          }
          const params = this.prepareParameterTypes(member.params);
          let returnType = DYNAMIC;
          if (member.returnType) {
            returnType = this.resolveTypeNode(member.returnType, "return");
          }
          methodMap.set(member.name, {
            name: member.name,
            signature: {
              params,
              minArgs: this.minArgsOf(member.params),
              returnType,
              paramNames: paramNamesOf(member.params)
            },
            declaration: member,
            owner: info,
            visibility: normalizeVisibility(member.visibility)
          });
          break;
        }
        case "ConstructorDeclaration": {
          if (info.constructorInfo) {
            this.addError(member.span.start, `Class '${info.name}' has more than one constructor`);
            break;
          }
          const params = this.prepareParameterTypes(member.params);
          if (member.returnType) {
            const returnType = this.resolveTypeNode(member.returnType, "return");
            if (returnType.kind !== "void" && returnType.kind !== "error") {
              this.addError(member.returnType.span.start, `Constructor return type must be 'void'`);
            }
          }
          info.constructorInfo = {
            signature: {
              params,
              minArgs: this.minArgsOf(member.params),
              returnType: VOID,
              paramNames: paramNamesOf(member.params)
            },
            declaration: member,
            owner: info,
            visibility: normalizeVisibility(member.visibility)
          };
          for (let i = 0;i < member.params.length; i++) {
            const param = member.params[i];
            if (!param.propertyKind)
              continue;
            if (info.fields.has(param.name)) {
              this.addError(param.span.start, `Duplicate field '${param.name}' in class '${info.name}'`);
              continue;
            }
            info.fields.set(param.name, {
              name: param.name,
              type: params[i] ?? DYNAMIC,
              mutable: param.propertyKind === "var",
              parameter: param,
              owner: info,
              visibility: "public"
            });
          }
          break;
        }
      }
    }
  }
  prepareParameterTypes(params) {
    const types = [];
    for (const param of params) {
      let type;
      if (param.typeAnnotation) {
        type = this.resolveTypeNode(param.typeAnnotation, "value");
      } else if (param.defaultValue) {
        type = this.simpleDefaultType(param.defaultValue);
      } else {
        type = DYNAMIC;
      }
      this.info.parameterTypes.set(param, type);
      types.push(type);
    }
    return types;
  }
  checkTopLevelClassStatement(statement, scope) {
    const info = this.classInfoByDeclaration.get(statement);
    if (!info)
      return;
    if (scope !== this.globalScope) {
      this.addError(statement.span.start, "Classes can only be declared at the top level");
      return;
    }
    this.checkClass(info, scope);
  }
  checkClass(info, scope) {
    if (info.analyzed || info.analyzing)
      return;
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
      }
    }
    if (info.base && !info.constructorInfo) {
      const baseSig = this.constructorSignature(info.base);
      if (baseSig.minArgs > 0) {
        this.addError(info.declaration.span.start, `Class '${info.name}' has no constructor and base class '${info.base.name}' requires arguments to its constructor`);
      }
    }
    info.analyzing = false;
    info.analyzed = true;
  }
  checkFieldMember(info, member, scope) {
    const field = info.fields.get(member.name) ?? info.staticFields.get(member.name);
    if (!field || field.declaration !== member) {
      if (member.initializer)
        this.checkValueExpression(member.initializer, scope);
      return;
    }
    this.thisStack.push({ classInfo: info, kind: "field", isStatic: member.static });
    if (member.initializer) {
      if (member.typeAnnotation) {
        const valueType = this.checkValueExpression(member.initializer, scope, field.type);
        if (valueType.kind !== "error" && field.type.kind !== "error" && !isAssignable(valueType, field.type, numericLiteralOf(member.initializer))) {
          this.addError(member.initializer.span.start, `Cannot assign value of type '${typeToString(valueType)}' to field '${info.name}.${member.name}' of type '${typeToString(field.type)}'`);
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
  }
  checkConstructorMember(info, member, scope) {
    if (info.constructorInfo?.declaration !== member)
      return;
    const paramResult = this.checkParameters(member.params, scope);
    info.constructorInfo.signature = {
      params: paramResult.types,
      minArgs: paramResult.minArgs,
      returnType: VOID,
      paramNames: paramNamesOf(member.params)
    };
    for (let i = 0;i < member.params.length; i++) {
      const param = member.params[i];
      if (!param.propertyKind)
        continue;
      const field = info.fields.get(param.name);
      if (field && field.parameter === param) {
        field.type = paramResult.types[i] ?? DYNAMIC;
        this.info.parameterTypes.set(param, field.type);
      }
    }
    const firstStatement = member.body.statements[0];
    let allowedSuperCall;
    if (firstStatement?.kind === "ExpressionStatement" && firstStatement.expression.kind === "CallExpression" && firstStatement.expression.callee.kind === "SuperExpression") {
      allowedSuperCall = firstStatement.expression;
    }
    if (info.base && !allowedSuperCall) {
      const baseSig = this.constructorSignature(info.base);
      if (baseSig.minArgs > 0) {
        this.addError(member.span.start, `Derived class '${info.name}' must call 'super(...)' because base constructor '${info.base.name}' requires arguments`);
      }
    }
    const callable = {
      kind: "constructor",
      name: info.name,
      className: info.name,
      explicitReturnType: VOID,
      inferredReturnTypes: [],
      sawBareReturn: false
    };
    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.thisStack.push({
      classInfo: info,
      kind: "constructor",
      allowedSuperCall
    });
    this.functionStack.push(callable);
    this.checkBlockContents(member.body, paramResult.scope);
    this.functionStack.pop();
    this.thisStack.pop();
    this.loopDepth = savedLoopDepth;
  }
  checkMethodMember(info, member, scope) {
    const method = info.methods.get(member.name) ?? info.staticMethods.get(member.name);
    if (!method || method.declaration !== member)
      return;
    const paramResult = this.checkParameters(member.params, scope);
    let explicitReturnType;
    if (member.returnType) {
      explicitReturnType = method.signature.returnType;
      if (explicitReturnType.kind === "dynamic" && member.returnType.kind === "NamedType") {}
    }
    const context = {
      kind: "method",
      name: member.name,
      className: info.name,
      explicitReturnType,
      inferredReturnTypes: [],
      sawBareReturn: false
    };
    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.thisStack.push({ classInfo: info, kind: "method", isStatic: member.static });
    this.functionStack.push(context);
    this.checkBlockContents(member.body, paramResult.scope);
    this.functionStack.pop();
    this.thisStack.pop();
    this.loopDepth = savedLoopDepth;
    const finalReturnType = this.finalizeCallable(context, blockDefinitelyReturns(member.body), member.span, true);
    method.signature = {
      params: paramResult.types,
      minArgs: paramResult.minArgs,
      returnType: finalReturnType,
      paramNames: paramNamesOf(member.params)
    };
    if (info.base) {
      const baseMethod = member.static ? this.findStaticMethod(info.base, member.name) : this.findMethod(info.base, member.name);
      if (baseMethod) {
        const subType = functionType(method.signature.params, method.signature.returnType, method.signature.minArgs);
        const baseType = functionType(baseMethod.signature.params, baseMethod.signature.returnType, baseMethod.signature.minArgs);
        if (!isAssignable(subType, baseType)) {
          this.addError(member.span.start, `Method '${info.name}.${member.name}' is not compatible with overridden method '${baseMethod.owner.name}.${baseMethod.name}'`);
        }
      }
    }
  }
  findField(info, name) {
    let current = info;
    while (current) {
      const field = current.fields.get(name);
      if (field)
        return field;
      current = current.base;
    }
    return;
  }
  findMethod(info, name) {
    let current = info;
    while (current) {
      const method = current.methods.get(name);
      if (method)
        return method;
      current = current.base;
    }
    return;
  }
  findStaticField(info, name) {
    let current = info;
    while (current) {
      const field = current.staticFields.get(name);
      if (field)
        return field;
      current = current.base;
    }
    return;
  }
  findStaticMethod(info, name) {
    let current = info;
    while (current) {
      const method = current.staticMethods.get(name);
      if (method)
        return method;
      current = current.base;
    }
    return;
  }
  instanceMemberNames(info) {
    const names = [];
    let current = info;
    while (current) {
      names.push(...current.fields.keys(), ...current.methods.keys());
      current = current.base;
    }
    return names;
  }
  staticMemberNames(info) {
    const names = [];
    let current = info;
    while (current) {
      names.push(...current.staticFields.keys(), ...current.staticMethods.keys());
      current = current.base;
    }
    return names;
  }
  isSubclassOf(info, possibleBase) {
    let current = info;
    while (current) {
      if (current.id === possibleBase.id)
        return true;
      current = current.base;
    }
    return false;
  }
  checkMemberVisibility(owner, visibility, name, span) {
    if (visibility === "public" || visibility === "internal")
      return true;
    const from = this.currentThisContext()?.classInfo;
    if (visibility === "private") {
      if (from && from.id === owner.id)
        return true;
      this.addError(span.start, `Property '${name}' is private and only accessible within class '${owner.name}'`);
      return false;
    }
    if (from && this.isSubclassOf(from, owner))
      return true;
    this.addError(span.start, `Property '${name}' is protected and only accessible within class '${owner.name}' or its subclasses`);
    return false;
  }
  typeCandidateNames() {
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
      ...this.classByBindingName.keys()
    ];
  }
  validateSortReceiver(receiver, name, span) {
    const element = receiver.element;
    if (name === "alphabeticalsort") {
      if (element.kind === "string" || element.kind === "dynamic" || element.kind === "error") {
        return true;
      }
      this.addError(span.start, `Sort method '.alphabeticalsort' requires a 'String' array element type, but got '${typeToString(receiver)}'; did you mean '.numericalsort'?`);
      return false;
    }
    if (element.kind === "string") {
      this.addError(span.start, `Sort method '.${name}' cannot be used on 'String[]'; use '.alphabeticalsort' for string arrays`);
      return false;
    }
    if (element.kind === "dynamic" || element.kind === "error" || element.kind === "primitive" && isNumeric(element)) {
      return true;
    }
    this.addError(span.start, `Sort method '.${name}' requires a numeric array element type, but got '${typeToString(receiver)}'`);
    return false;
  }
  constructorSignature(info) {
    if (info.constructorInfo)
      return info.constructorInfo.signature;
    return { params: [], minArgs: 0, returnType: VOID };
  }
  resolveTypeNode(node, position) {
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
        const fields = new Map;
        for (const field of node.fields) {
          if (fields.has(field.name)) {
            this.addError(field.span.start, `Duplicate object type property '${field.name}'`);
            continue;
          }
          fields.set(field.name, this.resolveTypeNode(field.type, "value"));
        }
        return objectType(fields);
      }
      case "NamedType": {
        if (node.name === "void") {
          if (position === "return")
            return VOID;
          this.addError(node.span.start, "Type 'void' is only allowed as a function return type");
          return ERROR_TYPE;
        }
        if (node.name === "dynamic")
          return DYNAMIC;
        const named = NAMED_TYPES[node.name];
        if (named)
          return named;
        const classInfo = this.classByBindingName.get(node.name);
        if (classInfo)
          return classInfo.instanceType;
        const browserType = browserTypeForName(node.name);
        if (browserType)
          return browserType;
        this.addError(node.span.start, `Unknown type '${node.name}'${suggestionSuffix(node.name, this.typeCandidateNames())}`);
        return ERROR_TYPE;
      }
    }
  }
  checkStatement(statement, scope) {
    switch (statement.kind) {
      case "VarDecl":
        this.checkVarDecl(statement, scope);
        break;
      case "JsCode":
        break;
      case "AmbientDeclaration":
        this.checkAmbientDeclaration(statement, scope);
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
    }
  }
  checkBlockContents(block, scope) {
    for (const statement of block.statements) {
      this.checkStatement(statement, scope);
    }
  }
  checkCondition(expr, scope) {
    const type = this.checkValueExpression(expr, scope);
    if (type.kind !== "error" && type.kind !== "dynamic" && !(type.kind === "primitive" && type.name === "bool")) {
      this.addError(expr.span.start, `Condition must have type 'bool', but got '${typeToString(type)}'`);
    }
  }
  checkIfStatement(statement, scope) {
    this.checkCondition(statement.test, scope);
    this.checkStatement(statement.consequent, scope);
    if (statement.alternate)
      this.checkStatement(statement.alternate, scope);
  }
  checkWhileStatement(statement, scope) {
    this.checkCondition(statement.test, scope);
    this.loopDepth++;
    this.checkStatement(statement.body, scope);
    this.loopDepth--;
  }
  checkForInStatement(statement, scope) {
    const iterableType = this.checkValueExpression(statement.iterable, scope);
    let variableType = INT;
    if (statement.variableTypeAnnotation) {
      variableType = this.resolveTypeNode(statement.variableTypeAnnotation, "value");
      if (variableType.kind !== "error" && !isIntegerPrimitiveName(variableType, ["int", "uint"])) {
        this.addError(statement.variableTypeAnnotation.span.start, `for..in variable must have type 'int' or 'uint', but got '${typeToString(variableType)}'`);
        variableType = INT;
      }
    }
    if (iterableType.kind !== "array" && iterableType.kind !== "dynamic" && iterableType.kind !== "error") {
      this.addError(statement.iterable.span.start, `Cannot iterate over value of type '${typeToString(iterableType)}'`);
    }
    const bodyScope = new Scope(scope);
    bodyScope.define({
      kind: "variable",
      name: statement.variable,
      type: variableType,
      mutable: false,
      immutableReason: "loop"
    });
    this.loopDepth++;
    this.checkBlockContents(statement.body, bodyScope);
    this.loopDepth--;
  }
  checkForOfStatement(statement, scope) {
    const iterableType = this.checkValueExpression(statement.iterable, scope);
    let elementType = DYNAMIC;
    if (iterableType.kind === "array") {
      elementType = iterableType.element;
    } else if (iterableType.kind === "string") {
      elementType = STRING;
    } else if (iterableType.kind === "dynamic" || iterableType.kind === "error") {
      elementType = DYNAMIC;
    } else {
      this.addError(statement.iterable.span.start, `Cannot iterate over value of type '${typeToString(iterableType)}' with for..of`);
      elementType = ERROR_TYPE;
    }
    let variableType = elementType;
    if (statement.variableTypeAnnotation) {
      variableType = this.resolveTypeNode(statement.variableTypeAnnotation, "value");
      if (variableType.kind !== "error" && elementType.kind !== "error" && !isAssignable(elementType, variableType)) {
        this.addError(statement.variableTypeAnnotation.span.start, `for..of variable type '${typeToString(variableType)}' is not compatible with element type '${typeToString(elementType)}'`);
      }
    }
    const bodyScope = new Scope(scope);
    bodyScope.define({
      kind: "variable",
      name: statement.variable,
      type: variableType,
      mutable: false,
      immutableReason: "loop"
    });
    this.loopDepth++;
    this.checkBlockContents(statement.body, bodyScope);
    this.loopDepth--;
  }
  checkTryStatement(statement, scope) {
    this.checkStatement(statement.block, new Scope(scope));
    if (statement.catchClause) {
      const catchScope = new Scope(scope);
      if (statement.catchClause.name) {
        catchScope.define({
          kind: "variable",
          name: statement.catchClause.name,
          type: DYNAMIC,
          mutable: false,
          immutableReason: "const"
        });
      }
      this.checkBlockContents(statement.catchClause.body, catchScope);
    }
    if (statement.finallyBlock) {
      this.checkStatement(statement.finallyBlock, new Scope(scope));
    }
  }
  checkThrowStatement(statement, scope) {
    this.checkValueExpression(statement.value, scope);
  }
  checkVarDecl(statement, scope) {
    for (const binding of statement.bindings) {
      let annotatedType;
      if (binding.typeAnnotation) {
        annotatedType = this.resolveTypeNode(binding.typeAnnotation, "value");
      }
      let initializerType;
      if (binding.initializer) {
        initializerType = this.checkValueExpression(binding.initializer, scope, annotatedType);
      }
      if (statement.declarationKind === "const" && !binding.initializer) {
        this.addError(binding.span.start, `Immutable 'const'/'let' declaration '${binding.name}' requires an initializer`);
      }
      let bindingType;
      if (annotatedType) {
        bindingType = annotatedType;
        if (binding.initializer && initializerType) {
          const literal = numericLiteralOf(binding.initializer);
          if (initializerType.kind !== "error" && annotatedType.kind !== "error" && !isAssignable(initializerType, annotatedType, literal)) {
            this.addError(binding.initializer.span.start, `Cannot assign value of type '${typeToString(initializerType)}' to '${binding.name}' of type '${typeToString(annotatedType)}'`);
          }
        }
      } else if (initializerType) {
        bindingType = initializerType;
      } else {
        bindingType = DYNAMIC;
      }
      this.info.bindingTypes.set(binding, bindingType);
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
        immutableReason: statement.declarationKind === "const" ? "const" : undefined
      });
    }
  }
  checkBindingPattern(pattern, sourceType, scope, declarationKind) {
    const mutable = declarationKind === "var";
    const define = (name, type, span) => {
      if (scope.hasCurrent(name)) {
        this.addError(span.start, `Cannot redeclare '${name}' in the same scope`);
        return;
      }
      scope.define({
        kind: "variable",
        name,
        type,
        mutable,
        immutableReason: mutable ? undefined : "const"
      });
    };
    const checkDefault = (patternNode) => {
      if (!("defaultValue" in patternNode) || !patternNode.defaultValue)
        return;
      const expected = sourceType.kind === "error" ? undefined : sourceType;
      const defaultType = this.checkValueExpression(patternNode.defaultValue, scope, expected);
      if (defaultType.kind !== "error" && sourceType.kind !== "error" && sourceType.kind !== "dynamic" && !isAssignable(defaultType, sourceType, numericLiteralOf(patternNode.defaultValue))) {
        this.addError(patternNode.defaultValue.span.start, `Default value of type '${typeToString(defaultType)}' is not assignable to destructured type '${typeToString(sourceType)}'`);
      }
    };
    const bind = (node, type) => {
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
          let elementType;
          if (type.kind === "array") {
            elementType = type.element;
          } else if (type.kind === "dynamic") {
            elementType = DYNAMIC;
          } else if (type.kind === "error") {
            elementType = ERROR_TYPE;
          } else {
            this.addError(node.span.start, `Cannot destructure value of type '${typeToString(type)}' as an array pattern`);
            elementType = ERROR_TYPE;
          }
          for (const element of node.elements) {
            if (!element)
              continue;
            if (element.kind === "RestPattern") {
              if ("defaultValue" in element) {}
              bind(element.target, arrayType(elementType));
            } else {
              if ("defaultValue" in element && element.defaultValue) {
                const savedType = type;
                const defaultType = this.checkValueExpression(element.defaultValue, scope, elementType.kind === "array" ? elementType : undefined);
                if (defaultType.kind !== "error" && elementType.kind !== "error" && elementType.kind !== "dynamic" && !(element.kind === "ArrayPattern" || element.kind === "ObjectPattern") && !isAssignable(defaultType, elementType, numericLiteralOf(element.defaultValue))) {
                  this.addError(element.defaultValue.span.start, `Default value of type '${typeToString(defaultType)}' is not assignable to destructured type '${typeToString(elementType)}'`);
                }
              }
              bind(element, elementType);
            }
          }
          return;
        }
        case "ObjectPattern": {
          for (const property of node.properties) {
            let propertyType;
            if (type.kind === "object") {
              const fieldType = type.fields.get(property.key);
              const hasDefault = "defaultValue" in property.target && property.target.defaultValue;
              if (!fieldType && hasDefault) {
                propertyType = DYNAMIC;
              } else if (!fieldType) {
                this.addError(property.span.start, `Property '${property.key}' does not exist on type '${typeToString(type)}'${suggestionSuffix(property.key, type.fields.keys())}`);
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
              const hasDefault = "defaultValue" in property.target && property.target.defaultValue;
              if (!field && hasDefault) {
                propertyType = DYNAMIC;
              } else if (!field) {
                this.addError(property.span.start, `Class '${type.name}' has no member '${property.key}'${suggestionSuffix(property.key, info ? this.instanceMemberNames(info) : [])}`);
                propertyType = ERROR_TYPE;
              } else {
                propertyType = field.type;
              }
            } else if (type.kind === "array" || type.kind === "string") {
              if (property.key === "length") {
                propertyType = INT;
              } else {
                this.addError(property.span.start, `Property '${property.key}' does not exist on type '${typeToString(type)}'`);
                propertyType = ERROR_TYPE;
              }
            } else {
              this.addError(node.span.start, `Cannot destructure value of type '${typeToString(type)}' as an object pattern`);
              bind(property.target, ERROR_TYPE);
              continue;
            }
            const target = property.target;
            if ("defaultValue" in target && target.defaultValue) {
              const defaultType = this.checkValueExpression(target.defaultValue, scope);
              if (defaultType.kind !== "error" && propertyType.kind !== "error" && propertyType.kind !== "dynamic" && target.kind === "NamePattern" && !isAssignable(defaultType, propertyType, numericLiteralOf(target.defaultValue))) {
                this.addError(target.defaultValue.span.start, `Default value of type '${typeToString(defaultType)}' is not assignable to destructured type '${typeToString(propertyType)}'`);
              }
            }
            bind(target, propertyType);
          }
          return;
        }
      }
    };
    bind(pattern, sourceType);
  }
  checkParameters(params, outerScope, contextualTypes) {
    const scope = new Scope(outerScope);
    const types = [];
    const seen = new Set;
    let minArgs = 0;
    for (let i = 0;i < params.length; i++) {
      const param = params[i];
      let type;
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
      if (!type)
        type = DYNAMIC;
      if (param.defaultValue) {
        if (!defaultAlreadyChecked) {
          const defaultType = this.checkValueExpression(param.defaultValue, scope, type);
          if (defaultType.kind !== "error" && type.kind !== "error" && !isAssignable(defaultType, type, numericLiteralOf(param.defaultValue))) {
            this.addError(param.defaultValue.span.start, `Default value of type '${typeToString(defaultType)}' is not assignable to parameter '${param.name}' of type '${typeToString(type)}'`);
          }
        }
      } else {
        minArgs = i + 1;
      }
      this.info.parameterTypes.set(param, type);
      types.push(type);
      if (seen.has(param.name)) {
        this.addError(param.span.start, `Duplicate parameter name '${param.name}'`);
        continue;
      }
      seen.add(param.name);
      scope.define({
        kind: "variable",
        name: param.name,
        type,
        mutable: false,
        immutableReason: "parameter"
      });
    }
    return { scope, types, minArgs };
  }
  checkFunctionDeclaration(declaration, scope) {
    if (scope.hasCurrent(declaration.name)) {
      this.addError(declaration.span.start, `Cannot redeclare '${declaration.name}' in the same scope`);
    }
    const explicitReturnType = declaration.returnType ? this.resolveTypeNode(declaration.returnType, "return") : undefined;
    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.thisStack.push(undefined);
    const paramResult = this.checkParameters(declaration.params, scope);
    const symbol = {
      kind: "function",
      name: declaration.name,
      params: paramResult.types,
      minArgs: paramResult.minArgs,
      paramNames: paramNamesOf(declaration.params),
      returnType: explicitReturnType,
      declaration
    };
    if (!scope.hasCurrent(declaration.name)) {
      scope.define(symbol);
    }
    const context = {
      kind: "function",
      name: declaration.name,
      explicitReturnType,
      inferredReturnTypes: [],
      sawBareReturn: false
    };
    this.loopDepth = 0;
    this.functionStack.push(context);
    this.checkBlockContents(declaration.body, paramResult.scope);
    this.functionStack.pop();
    this.thisStack.pop();
    this.loopDepth = savedLoopDepth;
    const finalReturnType = this.finalizeCallable(context, blockDefinitelyReturns(declaration.body), declaration.span, true);
    symbol.returnType = finalReturnType;
    this.info.functionReturnTypes.set(declaration, finalReturnType);
  }
  checkFunctionExpression(expr, scope, expected) {
    const expectedFunction = expected?.kind === "function" ? expected : undefined;
    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    const paramResult = this.checkParameters(expr.params, scope, expectedFunction?.params);
    const explicitReturnType = expr.returnType ? this.resolveTypeNode(expr.returnType, "return") : undefined;
    const context = {
      kind: expr.expressionBody ? "arrow" : "anonymous",
      name: "",
      explicitReturnType,
      inferredReturnTypes: [],
      sawBareReturn: false
    };
    this.functionStack.push(context);
    let definitelyReturns = true;
    if (expr.expressionBody) {
      const bodyExpected = explicitReturnType ?? expectedFunction?.returnType;
      const bodyType = this.checkExpression(expr.expressionBody, paramResult.scope, bodyExpected);
      if (explicitReturnType) {
        if (explicitReturnType.kind === "void") {
          if (bodyType.kind !== "void" && bodyType.kind !== "error") {
            this.addError(expr.expressionBody.span.start, "A 'void' function cannot return a value");
          }
        } else if (bodyType.kind !== "error" && explicitReturnType.kind !== "error" && !isAssignable(bodyType, explicitReturnType, numericLiteralOf(expr.expressionBody))) {
          this.addError(expr.expressionBody.span.start, `Cannot return value of type '${typeToString(bodyType)}' from a function returning '${typeToString(explicitReturnType)}'`);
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
    const returnType = this.finalizeCallable(context, definitelyReturns, expr.span, true);
    return functionType(paramResult.types, returnType, paramResult.minArgs);
  }
  callableLabel(context) {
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
  callableLowerDescription(context) {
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
  finalizeCallable(context, definitelyReturns, span, _isBlock) {
    const label = this.callableLabel(context);
    if (context.explicitReturnType) {
      const explicit = context.explicitReturnType;
      if (explicit.kind !== "void" && explicit.kind !== "error" && !definitelyReturns) {
        this.addError(span.start, `${label} must return a value of type '${typeToString(explicit)}' on all paths`);
      }
      return explicit;
    }
    if (context.inferredReturnTypes.length === 0) {
      if (context.sawBareReturn)
        return VOID;
      return VOID;
    }
    if (context.sawBareReturn) {
      this.addError(span.start, `${label} mixes bare returns with value returns; add an explicit return type`);
      return ERROR_TYPE;
    }
    let inferred = context.inferredReturnTypes[0];
    if (inferred.kind === "error")
      return ERROR_TYPE;
    for (let i = 1;i < context.inferredReturnTypes.length; i++) {
      const next = context.inferredReturnTypes[i];
      if (next.kind === "error")
        return ERROR_TYPE;
      const joined = joinTypes(inferred, next);
      if (!joined) {
        this.addError(span.start, `Cannot infer return type of ${this.callableLowerDescription(context)}: incompatible return types '${typeToString(inferred)}' and '${typeToString(next)}'`);
        return ERROR_TYPE;
      }
      inferred = joined;
    }
    if (inferred.kind !== "void" && inferred.kind !== "error" && !definitelyReturns) {
      this.addError(span.start, `${label} must return a value on all paths (inferred return type '${typeToString(inferred)}')`);
    }
    return inferred;
  }
  checkReturnStatement(statement, scope) {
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
        if (context.explicitReturnType.kind !== "void" && context.explicitReturnType.kind !== "error") {
          this.addError(statement.span.start, `A function returning '${typeToString(context.explicitReturnType)}' must return a value`);
        }
      } else {
        context.sawBareReturn = true;
      }
      return;
    }
    const expected = context.explicitReturnType && context.explicitReturnType.kind !== "void" ? context.explicitReturnType : undefined;
    const valueType = this.checkValueExpression(statement.value, scope, expected);
    if (context.explicitReturnType) {
      if (context.explicitReturnType.kind === "void") {
        if (valueType.kind !== "error") {
          this.addError(statement.span.start, "A 'void' function cannot return a value");
        }
      } else if (valueType.kind !== "error" && context.explicitReturnType.kind !== "error" && !isAssignable(valueType, context.explicitReturnType, numericLiteralOf(statement.value))) {
        this.addError(statement.value.span.start, `Cannot return value of type '${typeToString(valueType)}' from a function returning '${typeToString(context.explicitReturnType)}'`);
      }
      return;
    }
    context.inferredReturnTypes.push(valueType.kind === "error" ? ERROR_TYPE : valueType);
  }
  checkUntypedArguments(args, scope) {
    return args.map((arg) => this.checkValueExpression(arg, scope));
  }
  checkCallArguments(signature, args, scope, display, argumentTarget, span) {
    const argTypes = [];
    for (let i = 0;i < args.length; i++) {
      const expected = i < signature.params.length ? signature.params[i] : undefined;
      argTypes.push(this.checkValueExpression(args[i], scope, expected));
    }
    const minArgs = signature.minArgs;
    const maxArgs = signature.params.length;
    if (args.length < minArgs || args.length > maxArgs) {
      const detail = signature.params.length === 0 ? " (parameters: none)" : ` (parameters: ${signature.params.map((paramType, i) => {
        const paramName = signature.paramNames?.[i];
        const label = paramName ? `${paramName}: ` : "";
        const optional = i >= minArgs ? "?" : "";
        return `${label}${typeToString(paramType)}${optional}`;
      }).join(", ")})`;
      if (minArgs === maxArgs) {
        this.addError(span.start, `${display} expects ${maxArgs} argument(s), but got ${args.length}${detail}`);
      } else {
        this.addError(span.start, `${display} expects ${minArgs} to ${maxArgs} argument(s), but got ${args.length}${detail}`);
      }
    }
    const compared = Math.min(argTypes.length, signature.params.length);
    for (let i = 0;i < compared; i++) {
      const argType = argTypes[i];
      const paramType = signature.params[i];
      if (argType.kind === "error" || paramType.kind === "error")
        continue;
      const argExpr = args[i];
      if (!isAssignable(argType, paramType, numericLiteralOf(argExpr))) {
        this.addError(argExpr.span.start, `Argument ${i + 1} to ${argumentTarget} must be of type '${typeToString(paramType)}', but got '${typeToString(argType)}'`);
      }
    }
    return signature.returnType;
  }
  checkValueCallable(type, expr, scope, labelWithQuotes) {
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
    return this.checkCallArguments({
      params: type.params,
      minArgs: type.minArgs,
      returnType: type.returnType
    }, expr.args, scope, `Function value ${labelWithQuotes}`, labelWithQuotes, expr.span);
  }
  checkClassInstantiation(info, args, scope, span, bareCall) {
    if (bareCall) {
      this.info.callTargets.set(bareCall, {
        kind: "classConstructor",
        name: info.name
      });
    }
    this.checkCallArguments(this.constructorSignature(info), args, scope, `Constructor of class '${info.name}'`, `constructor of '${info.name}'`, span);
    return info.instanceType;
  }
  checkSuperConstructorCall(expr, scope) {
    const thisContext = this.currentThisContext();
    if (!thisContext || thisContext.kind !== "constructor") {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(expr.span.start, "'super()' can only be called inside a constructor");
      return ERROR_TYPE;
    }
    if (!thisContext.classInfo.base) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(expr.span.start, `Class '${thisContext.classInfo.name}' has no base class to call 'super()' on`);
      return ERROR_TYPE;
    }
    if (thisContext.allowedSuperCall !== expr) {
      this.addError(expr.span.start, "Call to 'super()' must be the first statement in a derived constructor");
    }
    this.checkCallArguments(this.constructorSignature(thisContext.classInfo.base), expr.args, scope, `Constructor of class '${thisContext.classInfo.base.name}'`, `constructor of '${thisContext.classInfo.base.name}'`, expr.span);
    return VOID;
  }
  checkSuperMethodCall(callee, expr, scope) {
    const thisContext = this.currentThisContext();
    if (!thisContext) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(callee.object.span.start, "'super' can only be used inside a class");
      return ERROR_TYPE;
    }
    const base = thisContext.classInfo.base;
    if (!base) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(callee.object.span.start, `Class '${thisContext.classInfo.name}' has no base class`);
      return ERROR_TYPE;
    }
    const method = this.findMethod(base, callee.property);
    if (!method) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(callee.propertySpan.start, `Base class '${base.name}' has no method '${callee.property}'${suggestionSuffix(callee.property, this.instanceMemberNames(base))}`);
      return ERROR_TYPE;
    }
    const functionValue = functionType(method.signature.params, method.signature.returnType, method.signature.minArgs);
    this.info.expressionTypes.set(callee, functionValue);
    return this.checkCallArguments(method.signature, expr.args, scope, `Method '${base.name}.${callee.property}'`, `'${base.name}.${callee.property}'`, expr.span);
  }
  checkStaticClassMemberCall(info, callee, expr, scope) {
    const staticMethod = this.findStaticMethod(info, callee.property);
    if (staticMethod) {
      this.checkMemberVisibility(staticMethod.owner, staticMethod.visibility, callee.property, callee.propertySpan);
      this.info.expressionTypes.set(callee, functionType(staticMethod.signature.params, staticMethod.signature.returnType, staticMethod.signature.minArgs));
      return this.checkCallArguments(staticMethod.signature, expr.args, scope, `Method '${info.name}.${callee.property}'`, `'${info.name}.${callee.property}'`, expr.span);
    }
    const staticField = this.findStaticField(info, callee.property);
    if (staticField) {
      this.checkMemberVisibility(staticField.owner, staticField.visibility, callee.property, callee.propertySpan);
      this.info.expressionTypes.set(callee, functionType([], staticField.type, 0));
      return this.checkMemberValueCall(staticField.type, expr, scope, `${info.name}.${callee.property}`, callee.propertySpan);
    }
    this.checkUntypedArguments(expr.args, scope);
    if (this.findField(info, callee.property) || this.findMethod(info, callee.property)) {
      this.addError(callee.propertySpan.start, `Instance member '${callee.property}' of class '${info.name}' cannot be accessed via the class; declare it 'static' or create an instance`);
    } else {
      this.addError(callee.propertySpan.start, `Class '${info.name}' has no static method '${callee.property}'${suggestionSuffix(callee.property, [
        ...this.staticMemberNames(info),
        ...this.instanceMemberNames(info)
      ])}`);
    }
    return ERROR_TYPE;
  }
  checkMemberCall(expr, callee, scope) {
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
    }
    const receiverType = this.checkValueExpression(callee.object, scope);
    if (receiverType.kind === "error") {
      this.checkUntypedArguments(expr.args, scope);
      return ERROR_TYPE;
    }
    if (receiverType.kind === "string") {
      if (isStringAliasName(callee.property)) {
        return this.checkStringAliasCall(callee.property, expr, scope);
      }
      this.checkUntypedArguments(expr.args, scope);
      this.addError(callee.propertySpan.start, `Type 'String' has no method '${callee.property}'${suggestionSuffix(callee.property, STRING_METHOD_NAMES)}`);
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
      this.addError(callee.propertySpan.start, `Array has no method '${callee.property}'${suggestionSuffix(callee.property, [...ARRAY_METHOD_NAMES, ...Object.values({ each: "each", forEach: "forEach", map: "map", collect: "collect", select: "select", filter: "filter" })])}`);
      return ERROR_TYPE;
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
        this.info.expressionTypes.set(callee, functionType([], field.type, 0));
        return this.checkMemberValueCall(field.type, expr, scope, `${receiverType.name}.${callee.property}`, callee.propertySpan);
      }
      const method = this.findMethod(info, callee.property);
      if (method) {
        this.checkMemberVisibility(method.owner, method.visibility, callee.property, callee.propertySpan);
        this.info.expressionTypes.set(callee, functionType(method.signature.params, method.signature.returnType, method.signature.minArgs));
        return this.checkCallArguments(method.signature, expr.args, scope, `Method '${receiverType.name}.${callee.property}'`, `'${receiverType.name}.${callee.property}'`, expr.span);
      }
      if (callee.object.kind === "ThisExpression") {
        const staticMethod = this.findStaticMethod(info, callee.property);
        if (staticMethod) {
          this.info.memberTargets.set(callee, {
            kind: "staticThis",
            className: receiverType.name,
            name: callee.property
          });
          this.info.expressionTypes.set(callee, functionType(staticMethod.signature.params, staticMethod.signature.returnType, staticMethod.signature.minArgs));
          return this.checkCallArguments(staticMethod.signature, expr.args, scope, `Method '${receiverType.name}.${callee.property}'`, `'${receiverType.name}.${callee.property}'`, expr.span);
        }
        const staticField = this.findStaticField(info, callee.property);
        if (staticField) {
          this.info.memberTargets.set(callee, {
            kind: "staticThis",
            className: receiverType.name,
            name: callee.property
          });
          this.info.expressionTypes.set(callee, functionType([], staticField.type, 0));
          return this.checkMemberValueCall(staticField.type, expr, scope, `${receiverType.name}.${callee.property}`, callee.propertySpan);
        }
      }
      this.checkUntypedArguments(expr.args, scope);
      this.addError(callee.propertySpan.start, `Class '${receiverType.name}' has no method '${callee.property}'${suggestionSuffix(callee.property, this.instanceMemberNames(info))}`);
      return ERROR_TYPE;
    }
    if (receiverType.kind === "object") {
      const fieldType = receiverType.fields.get(callee.property);
      if (!fieldType) {
        this.checkUntypedArguments(expr.args, scope);
        this.addError(callee.propertySpan.start, `Property '${callee.property}' does not exist on type '${typeToString(receiverType)}'${suggestionSuffix(callee.property, receiverType.fields.keys())}`);
        return ERROR_TYPE;
      }
      this.info.expressionTypes.set(callee, functionType([], fieldType, 0));
      return this.checkMemberValueCall(fieldType, expr, scope, callee.property, callee.propertySpan);
    }
    if (receiverType.kind === "dynamic") {
      if (isStringAliasName(callee.property)) {
        const name = callee.property;
        this.info.callTargets.set(expr, { kind: "stringAlias", name });
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        const arity = (min, max) => {
          if (argTypes.length < min || argTypes.length > max) {
            if (min === max) {
              this.addError(expr.span.start, `Ruby helper '.${name}' expects ${min} argument${min === 1 ? "" : "s"}, but got ${argTypes.length}`);
            } else {
              this.addError(expr.span.start, `Ruby helper '.${name}' expects ${min} to ${max} arguments, but got ${argTypes.length}`);
            }
          }
        };
        switch (name) {
          case "include?":
          case "includes":
            arity(1, 1);
            return BOOL;
          case "empty?":
          case "isEmpty":
            arity(0, 0);
            return BOOL;
          case "size":
          case "count":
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
          this.addError(expr.span.start, `Array helper '.${helper}' expects 1 argument, but got ${argTypes.length}`);
        }
        if (helper === "each" || helper === "forEach")
          return VOID;
        return DYNAMIC;
      }
      if (isArrayAliasName(callee.property)) {
        const name = callee.property;
        this.info.callTargets.set(expr, { kind: "arrayAlias", name });
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        const count = argTypes.length;
        const arityError = (expected) => {
          this.addError(expr.span.start, `Method '.${name}' expects ${expected}, but got ${count}`);
        };
        switch (name) {
          case "include?":
          case "includes":
            if (count !== 1)
              arityError("1 argument");
            return BOOL;
          case "empty?":
          case "isEmpty":
            if (count !== 0)
              arityError("0 arguments");
            return BOOL;
          case "size":
          case "count":
          case "length":
            if (count !== 0)
              arityError("0 arguments");
            return INT;
          case "join":
            if (count > 1)
              arityError("0 to 1 arguments");
            return STRING;
          case "push":
          case "unshift":
            return INT;
          case "pop":
          case "shift":
            if (count !== 0)
              arityError("0 arguments");
            return DYNAMIC;
          case "slice":
            if (count > 2)
              arityError("0 to 2 arguments");
            return DYNAMIC;
          case "concat":
            return DYNAMIC;
          case "first":
          case "last":
            if (count !== 0)
              arityError("0 arguments");
            return DYNAMIC;
          default:
            if (count !== 0)
              arityError("0 arguments");
            return DYNAMIC;
        }
      }
      this.checkUntypedArguments(expr.args, scope);
      if (callee.property === "each")
        return VOID;
      return DYNAMIC;
    }
    this.checkUntypedArguments(expr.args, scope);
    this.addError(callee.propertySpan.start, `Type '${typeToString(receiverType)}' has no method '${callee.property}'`);
    return ERROR_TYPE;
  }
  checkNamespaceMemberCall(namespace, callee, expr, scope) {
    const exported = namespace.exports.get(callee.property);
    if (!exported) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(callee.propertySpan.start, `Module namespace '${namespace.name}' does not export '${callee.property}'${suggestionSuffix(callee.property, namespace.exports.keys())}`);
      return ERROR_TYPE;
    }
    if (exported.kind === "class") {
      const result = this.checkClassInstantiation(exported.info, expr.args, scope, expr.span, expr);
      this.info.callTargets.set(expr, {
        kind: "classConstructor",
        name: `${namespace.name}.${callee.property}`
      });
      return result;
    }
    if (exported.kind === "function") {
      this.info.expressionTypes.set(callee, functionType(exported.params, exported.returnType, exported.minArgs));
      return this.checkCallArguments({
        params: exported.params,
        minArgs: exported.minArgs,
        returnType: exported.returnType,
        paramNames: exported.paramNames
      }, expr.args, scope, `Function '${namespace.name}.${callee.property}'`, `'${namespace.name}.${callee.property}'`, expr.span);
    }
    this.info.expressionTypes.set(callee, exported.type);
    return this.checkValueCallable(exported.type, expr, scope, `'${namespace.name}.${callee.property}'`);
  }
  checkMemberValueCall(memberType, expr, scope, description, location) {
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
    return this.checkCallArguments({
      params: memberType.params,
      minArgs: memberType.minArgs,
      returnType: memberType.returnType
    }, expr.args, scope, `Function value '${description}'`, `'${description}'`, expr.span);
  }
  checkStringAliasCall(name, expr, scope) {
    this.info.callTargets.set(expr, { kind: "stringAlias", name });
    const zeroString = () => this.checkCallArguments({ params: [], minArgs: 0, returnType: STRING }, expr.args, scope, `String method '.${name}'`, `'.${name}'`, expr.span);
    switch (name) {
      case "downcase":
      case "upcase":
      case "trim":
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
      case "length":
        return this.checkCallArguments({ params: [], minArgs: 0, returnType: INT }, expr.args, scope, `String method '.${name}'`, `'.${name}'`, expr.span);
      case "empty?":
      case "isEmpty":
        return this.checkCallArguments({ params: [], minArgs: 0, returnType: BOOL }, expr.args, scope, `String method '.${name}'`, `'.${name}'`, expr.span);
      case "include?":
      case "includes":
        return this.checkCallArguments({ params: [STRING], minArgs: 1, returnType: BOOL }, expr.args, scope, `String method '.${name}'`, `'.${name}'`, expr.span);
      case "replace":
      case "replaceAll":
        return this.checkCallArguments({ params: [STRING, STRING], minArgs: 2, returnType: STRING }, expr.args, scope, `String method '.${name}'`, `'.${name}'`, expr.span);
      case "split":
        return this.checkCallArguments({ params: [STRING], minArgs: 0, returnType: arrayType(STRING) }, expr.args, scope, "String method '.split'", "'.split'", expr.span);
      case "startsWith":
      case "endsWith":
        return this.checkCallArguments({ params: [STRING, INT], minArgs: 1, returnType: BOOL }, expr.args, scope, `String method '.${name}'`, `'.${name}'`, expr.span);
      case "substring":
        return this.checkCallArguments({ params: [INT, INT], minArgs: 1, returnType: STRING }, expr.args, scope, "String method '.substring'", "'.substring'", expr.span);
    }
  }
  checkArrayAliasCall(receiver, name, expr, scope) {
    this.info.callTargets.set(expr, { kind: "arrayAlias", name });
    const zero = (returnType) => this.checkCallArguments({ params: [], minArgs: 0, returnType }, expr.args, scope, `Array method '.${name}'`, `'.${name}'`, expr.span);
    if (isSortName(name)) {
      const valid = this.validateSortReceiver(receiver, name, expr.callee.span);
    }
    switch (name) {
      case "include?":
      case "includes":
        return this.checkCallArguments({ params: [receiver.element], minArgs: 1, returnType: BOOL }, expr.args, scope, `Array method '.${name}'`, `'.${name}'`, expr.span);
      case "empty?":
      case "isEmpty":
        return zero(BOOL);
      case "size":
      case "count":
      case "length":
        return zero(INT);
      case "join":
        return this.checkCallArguments({ params: [STRING], minArgs: 0, returnType: STRING }, expr.args, scope, "Array method '.join'", "'.join'", expr.span);
      case "first":
      case "last":
      case "pop":
      case "shift":
        return zero(receiver.element);
      case "uniq":
      case "compact":
      case "reverse":
      case "shuffle":
        return zero(receiver);
      case "slice":
        return this.checkCallArguments({ params: [INT, INT], minArgs: 0, returnType: receiver }, expr.args, scope, "Array method '.slice'", "'.slice'", expr.span);
      case "push":
      case "unshift": {
        for (let i = 0;i < expr.args.length; i++) {
          const arg = expr.args[i];
          const argType = this.checkValueExpression(arg, scope, receiver.element);
          if (argType.kind !== "error" && receiver.element.kind !== "error" && !isAssignable(argType, receiver.element, numericLiteralOf(arg))) {
            this.addError(arg.span.start, `Argument ${i + 1} to '.${name}' must be of type '${typeToString(receiver.element)}', but got '${typeToString(argType)}'`);
          }
        }
        return INT;
      }
      case "concat": {
        for (let i = 0;i < expr.args.length; i++) {
          const arg = expr.args[i];
          const argType = this.checkValueExpression(arg, scope);
          const asArray = argType.kind === "array" && (argType.element.kind === "dynamic" || receiver.element.kind === "dynamic" || argType.element.kind === "error" || isAssignable(argType.element, receiver.element) || isAssignable(receiver.element, argType.element));
          const asElement = argType.kind !== "error" && receiver.element.kind !== "error" && (argType.kind === "dynamic" || receiver.element.kind === "dynamic" || isAssignable(argType, receiver.element, numericLiteralOf(arg)));
          if (argType.kind !== "error" && !asArray && !asElement) {
            this.addError(arg.span.start, `Argument ${i + 1} to '.concat' must be of type '${typeToString(receiver.element)}' or '${typeToString(receiver)}', but got '${typeToString(argType)}'`);
          }
        }
        return receiver;
      }
      default:
        return zero(receiver);
    }
  }
  checkArrayHelperCall(receiver, helper, expr, scope) {
    this.info.callTargets.set(expr, { kind: "arrayHelper", name: helper });
    const fallback = () => {
      if (helper === "each" || helper === "forEach")
        return VOID;
      if (helper === "map" || helper === "collect")
        return arrayType(DYNAMIC);
      return receiver;
    };
    if (expr.args.length !== 1) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(expr.span.start, `Array helper '.${helper}' expects 1 argument, but got ${expr.args.length} (parameters: callback)`);
      return fallback();
    }
    const callbackArg = expr.args[0];
    const expectedCallback = functionType([receiver.element], DYNAMIC, 0);
    const callbackType = this.checkValueExpression(callbackArg, scope, expectedCallback);
    if (callbackType.kind === "error")
      return fallback();
    if (callbackType.kind === "dynamic")
      return fallback();
    if (callbackType.kind !== "function") {
      this.addError(callbackArg.span.start, `Callback for '.${helper}' must be a function, but got '${typeToString(callbackType)}'`);
      return fallback();
    }
    if (callbackType.params.length > 1) {
      this.addError(callbackArg.span.start, `Callback for '.${helper}' must accept at most one parameter, but has ${callbackType.params.length}`);
    } else if (callbackType.params.length === 1) {
      const paramType = callbackType.params[0];
      if (paramType.kind !== "error" && receiver.element.kind !== "error" && !isAssignable(receiver.element, paramType)) {
        this.addError(callbackArg.span.start, `Callback parameter of type '${typeToString(paramType)}' cannot accept array elements of type '${typeToString(receiver.element)}'`);
      }
    }
    if (helper === "each" || helper === "forEach")
      return VOID;
    if (helper === "select" || helper === "filter") {
      if (callbackType.returnType.kind !== "error" && callbackType.returnType.kind !== "dynamic" && !(callbackType.returnType.kind === "primitive" && callbackType.returnType.name === "bool")) {
        this.addError(callbackArg.span.start, `Callback for '.${helper}' must return 'bool', but returns '${typeToString(callbackType.returnType)}'`);
      }
      return receiver;
    }
    if (callbackType.returnType.kind === "void") {
      this.addError(callbackArg.span.start, `Callback for '.${helper}' must return a value`);
      return arrayType(DYNAMIC);
    }
    return arrayType(callbackType.returnType);
  }
  checkCallExpression(expr, scope) {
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
        if (name === "js") {
          if (expr.args.length !== 1 || expr.args[0].kind !== "StringLiteral") {
            this.checkUntypedArguments(expr.args, scope);
            this.addError(expr.span.start, "Built-in 'js(...)' expects 1 plain string literal argument (no interpolation)");
            return ERROR_TYPE;
          }
          this.info.callTargets.set(expr, { kind: "jsIntrinsic" });
          return DYNAMIC;
        }
        this.checkUntypedArguments(expr.args, scope);
        this.addError(callee.span.start, `Cannot find function '${name}'${suggestionSuffix(name, [...scope.allNames(), "trace", "puts", "print"])}`);
        return ERROR_TYPE;
      }
      if (symbol.kind === "class") {
        return this.checkClassInstantiation(symbol.info, expr.args, scope, expr.span, expr);
      }
      if (symbol.kind === "namespace") {
        this.checkUntypedArguments(expr.args, scope);
        this.addError(callee.span.start, `Module namespace '${name}' is not callable`);
        return ERROR_TYPE;
      }
      if (symbol.kind === "function") {
        if (symbol.builtin) {
          this.checkUntypedArguments(expr.args, scope);
          this.info.callTargets.set(expr, {
            kind: "builtin",
            name: symbol.builtin
          });
          return VOID;
        }
        if (symbol.returnType === undefined) {
          this.checkUntypedArguments(expr.args, scope);
          this.addError(callee.span.start, `Recursive call to '${name}' requires an explicit return type`);
          return ERROR_TYPE;
        }
        this.info.callTargets.set(expr, { kind: "function", name });
        return this.checkCallArguments({
          params: symbol.params,
          minArgs: symbol.minArgs,
          returnType: symbol.returnType,
          paramNames: symbol.paramNames
        }, expr.args, scope, `Function '${name}'`, `'${name}'`, expr.span);
      }
      this.info.expressionTypes.set(callee, symbol.type);
      return this.checkValueCallable(symbol.type, expr, scope, `'${name}'`);
    }
    const calleeType = this.checkValueExpression(callee, scope);
    return this.checkValueCallable(calleeType, expr, scope, "Expression");
  }
  recordExpression(expr, type) {
    this.info.expressionTypes.set(expr, type);
    return type;
  }
  checkValueExpression(expr, scope, expected) {
    const type = this.checkExpression(expr, scope, expected);
    if (type.kind === "void") {
      this.addError(expr.span.start, "Expression of type 'void' cannot be used as a value");
      return ERROR_TYPE;
    }
    return type;
  }
  checkExpression(expr, scope, expected) {
    switch (expr.kind) {
      case "NumberLiteral": {
        if (expr.isFloat) {
          return this.recordExpression(expr, DOUBLE);
        }
        let value;
        try {
          value = BigInt(expr.raw);
        } catch {
          this.addError(expr.span.start, `Invalid numeric literal '${expr.raw}'`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (value > LONG_MAX_BIGINT) {
          this.addError(expr.span.start, `Integer literal '${expr.raw}' is out of range for 'long'`);
          return this.recordExpression(expr, ERROR_TYPE);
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
      case "Identifier": {
        const symbol = scope.lookup(expr.name);
        if (!symbol) {
          this.addError(expr.span.start, `Cannot find name '${expr.name}'${suggestionSuffix(expr.name, scope.allNames())}`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (symbol.kind === "function") {
          this.addError(expr.span.start, `Function '${expr.name}' cannot be used as a value; call it directly`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (symbol.kind === "class") {
          this.addError(expr.span.start, `Class '${expr.name}' cannot be used as a value`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (symbol.kind === "namespace") {
          this.addError(expr.span.start, `Module namespace '${expr.name}' cannot be used as a value`);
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
        return this.recordExpression(expr, this.checkFunctionExpression(expr, scope, expected));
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
        const classInfo = this.classByBindingName.get(expr.right);
        if (!classInfo) {
          this.addError(expr.rightSpan.start, `Cannot find class '${expr.right}'${suggestionSuffix(expr.right, this.classByBindingName.keys())}`);
        }
        return this.recordExpression(expr, BOOL);
      }
      case "BinaryExpression": {
        const leftType = this.checkValueExpression(expr.left, scope);
        const rightType = this.checkValueExpression(expr.right, scope);
        const result = this.checkBinaryOperation(expr.operator, leftType, rightType, expr.span);
        return this.recordExpression(expr, result);
      }
      case "ConditionalExpression": {
        const testType = this.checkValueExpression(expr.test, scope);
        if (testType.kind !== "error" && testType.kind !== "dynamic" && !(testType.kind === "primitive" && testType.name === "bool")) {
          this.addError(expr.test.span.start, `Conditional test must have type 'bool', but got '${typeToString(testType)}'`);
        }
        const consequentType = this.checkValueExpression(expr.consequent, scope, expected);
        const alternateType = this.checkValueExpression(expr.alternate, scope, expected);
        if (consequentType.kind === "error" || alternateType.kind === "error") {
          return this.recordExpression(expr, ERROR_TYPE);
        }
        const joined = joinTypes(consequentType, alternateType);
        if (!joined) {
          this.addError(expr.span.start, `Conditional branches have incompatible types '${typeToString(consequentType)}' and '${typeToString(alternateType)}'`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        return this.recordExpression(expr, joined);
      }
      case "RangeExpression": {
        const startType = this.checkValueExpression(expr.start, scope);
        const endType = this.checkValueExpression(expr.end, scope);
        const intBoundOk = (type) => type.kind === "error" || type.kind === "dynamic" || type.kind === "primitive" && isIntegral(type);
        if (!intBoundOk(startType) || !intBoundOk(endType)) {
          this.addError(expr.span.start, `Range bounds must have integer types ('byte', 'int', 'uint', 'long', 'ulong', or 'dynamic'), but got '${typeToString(startType)}' and '${typeToString(endType)}'`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        let element = INT;
        if (startType.kind === "primitive" && endType.kind === "primitive") {
          element = numericLUB(startType, endType) ?? DOUBLE;
        } else if ((startType.kind === "primitive" && isNumeric(startType) ? startType : undefined) ?? (endType.kind === "primitive" && isNumeric(endType) ? endType : undefined)) {
          const bound = startType.kind === "primitive" && isNumeric(startType) ? startType : endType;
          element = bound;
        } else if (startType.kind === "dynamic" || endType.kind === "dynamic") {
          element = DYNAMIC;
        }
        return this.recordExpression(expr, arrayType(element));
      }
      case "CallExpression":
        return this.recordExpression(expr, this.checkCallExpression(expr, scope));
      case "NewExpression": {
        const symbol = scope.lookup(expr.callee.name);
        if (!symbol) {
          this.checkUntypedArguments(expr.args, scope);
          this.addError(expr.callee.span.start, `Cannot find class '${expr.callee.name}'${suggestionSuffix(expr.callee.name, [
            ...this.classByBindingName.keys(),
            ...BROWSER_GLOBAL_NAMES
          ])}`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        if (symbol.kind === "variable" && symbol.type.kind === "dynamic") {
          this.checkUntypedArguments(expr.args, scope);
          return this.recordExpression(expr, DYNAMIC);
        }
        if (symbol.kind !== "class") {
          this.checkUntypedArguments(expr.args, scope);
          this.addError(expr.callee.span.start, `'${expr.callee.name}' is not a class`);
          return this.recordExpression(expr, ERROR_TYPE);
        }
        return this.recordExpression(expr, this.checkClassInstantiation(symbol.info, expr.args, scope, expr.span));
      }
    }
  }
  checkNamespaceMemberExpression(namespace, expr) {
    const exported = namespace.exports.get(expr.property);
    if (!exported) {
      this.addError(expr.propertySpan.start, `Module namespace '${namespace.name}' does not export '${expr.property}'${suggestionSuffix(expr.property, namespace.exports.keys())}`);
      return ERROR_TYPE;
    }
    if (exported.kind === "variable")
      return exported.type;
    if (exported.kind === "function") {
      return functionType(exported.params, exported.returnType, exported.minArgs);
    }
    return DYNAMIC;
  }
  checkMemberExpression(expr, scope) {
    if (expr.object.kind === "SuperExpression") {
      this.checkExpression(expr.object, scope);
      return ERROR_TYPE;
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
          this.addError(expr.propertySpan.start, `Method '${info.name}.${expr.property}' must be called`);
          return ERROR_TYPE;
        }
        if (this.findField(info, expr.property) || this.findMethod(info, expr.property)) {
          this.addError(expr.propertySpan.start, `Instance member '${expr.property}' of class '${info.name}' cannot be accessed via the class; declare it 'static' or create an instance`);
        } else {
          this.addError(expr.propertySpan.start, `Class '${info.name}' has no static member '${expr.property}'${suggestionSuffix(expr.property, [
            ...this.staticMemberNames(info),
            ...this.instanceMemberNames(info)
          ])}`);
        }
        return ERROR_TYPE;
      }
    }
    const objectTypeValue = this.checkValueExpression(expr.object, scope);
    if (objectTypeValue.kind === "error")
      return ERROR_TYPE;
    if (objectTypeValue.kind === "dynamic") {
      if (ARRAY_ZERO_ARG_NAMES.has(expr.property)) {
        this.info.memberTargets.set(expr, {
          kind: "arrayAlias",
          name: expr.property
        });
        if (expr.property === "empty?" || expr.property === "isEmpty")
          return BOOL;
        if (expr.property === "size" || expr.property === "count")
          return INT;
        return DYNAMIC;
      }
      if (STRING_ZERO_ARG_NAMES.has(expr.property)) {
        this.info.memberTargets.set(expr, {
          kind: "stringAlias",
          name: expr.property
        });
        return expr.property === "empty?" || expr.property === "isEmpty" ? BOOL : expr.property === "size" || expr.property === "count" ? INT : STRING;
      }
      if (expr.property === "join") {
        this.info.memberTargets.set(expr, { kind: "arrayAlias", name: "join" });
        return STRING;
      }
      if (expr.property === "length")
        return INT;
      return DYNAMIC;
    }
    if (objectTypeValue.kind === "object") {
      const fieldType = objectTypeValue.fields.get(expr.property);
      if (fieldType)
        return fieldType;
      this.addError(expr.propertySpan.start, `Property '${expr.property}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(expr.property, objectTypeValue.fields.keys())}`);
      return ERROR_TYPE;
    }
    if (objectTypeValue.kind === "instance") {
      const info = this.classes.get(objectTypeValue.id);
      if (!info)
        return ERROR_TYPE;
      const field = this.findField(info, expr.property);
      if (field) {
        this.checkMemberVisibility(field.owner, field.visibility, expr.property, expr.propertySpan);
        return field.type;
      }
      const method = this.findMethod(info, expr.property);
      if (method) {
        this.checkMemberVisibility(method.owner, method.visibility, expr.property, expr.propertySpan);
        this.addError(expr.propertySpan.start, `Method '${objectTypeValue.name}.${expr.property}' must be called`);
        return ERROR_TYPE;
      }
      if (expr.object.kind === "ThisExpression") {
        const staticField = this.findStaticField(info, expr.property);
        if (staticField) {
          this.info.memberTargets.set(expr, {
            kind: "staticThis",
            className: objectTypeValue.name,
            name: expr.property
          });
          return staticField.type;
        }
        const staticMethod = this.findStaticMethod(info, expr.property);
        if (staticMethod) {
          this.addError(expr.propertySpan.start, `Method '${objectTypeValue.name}.${expr.property}' must be called`);
          return ERROR_TYPE;
        }
      }
      this.addError(expr.propertySpan.start, `Class '${objectTypeValue.name}' has no member '${expr.property}'${suggestionSuffix(expr.property, this.instanceMemberNames(info))}`);
      return ERROR_TYPE;
    }
    if (objectTypeValue.kind === "string") {
      if (STRING_ZERO_ARG_NAMES.has(expr.property)) {
        this.info.memberTargets.set(expr, {
          kind: "stringAlias",
          name: expr.property
        });
        if (expr.property === "empty?" || expr.property === "isEmpty")
          return BOOL;
        if (expr.property === "size" || expr.property === "count")
          return INT;
        return STRING;
      }
      if (expr.property === "length")
        return INT;
      if (isStringAliasName(expr.property)) {
        this.addError(expr.propertySpan.start, `Method 'String.${expr.property}' must be called`);
        return ERROR_TYPE;
      }
      this.addError(expr.propertySpan.start, `Type 'String' has no property '${expr.property}'${suggestionSuffix(expr.property, STRING_METHOD_NAMES)}`);
      return ERROR_TYPE;
    }
    if (objectTypeValue.kind === "array") {
      if (expr.property === "length")
        return INT;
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
          name: expr.property
        });
        if (expr.property === "empty?" || expr.property === "isEmpty")
          return BOOL;
        if (expr.property === "size" || expr.property === "count")
          return INT;
        if (expr.property === "first" || expr.property === "last") {
          return objectTypeValue.element;
        }
        return objectTypeValue;
      }
      if (isArrayHelperName(expr.property)) {
        this.addError(expr.propertySpan.start, `Collection helper '.${expr.property}' must be called`);
        return ERROR_TYPE;
      }
      if (isArrayAliasName(expr.property)) {
        this.addError(expr.propertySpan.start, `Method 'Array.${expr.property}' must be called`);
        return ERROR_TYPE;
      }
      this.addError(expr.propertySpan.start, `Property '${expr.property}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(expr.property, [...ARRAY_METHOD_NAMES, "each", "forEach", "map", "collect", "select", "filter"])}`);
      return ERROR_TYPE;
    }
    this.addError(expr.propertySpan.start, `Type '${typeToString(objectTypeValue)}' has no property '${expr.property}'`);
    return ERROR_TYPE;
  }
  validateArrayIndex(indexType, span) {
    if (indexType.kind === "error" || indexType.kind === "dynamic" || indexType.kind === "primitive" && (indexType.name === "int" || indexType.name === "uint")) {
      return;
    }
    this.addError(span.start, `Array index must have type 'int' or 'uint', but got '${typeToString(indexType)}'`);
  }
  checkIndexExpression(expr, scope) {
    const objectTypeValue = this.checkValueExpression(expr.object, scope);
    const indexType = this.checkValueExpression(expr.index, scope);
    if (objectTypeValue.kind === "error")
      return ERROR_TYPE;
    if (objectTypeValue.kind === "dynamic")
      return DYNAMIC;
    if (objectTypeValue.kind === "array") {
      this.validateArrayIndex(indexType, expr.index.span);
      return objectTypeValue.element;
    }
    if (objectTypeValue.kind === "object") {
      if (expr.index.kind !== "StringLiteral") {
        this.addError(expr.index.span.start, "Object indexing requires a string literal key");
        return ERROR_TYPE;
      }
      const fieldType = objectTypeValue.fields.get(expr.index.value);
      if (fieldType)
        return fieldType;
      this.addError(expr.index.span.start, `Property '${expr.index.value}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(expr.index.value, objectTypeValue.fields.keys())}`);
      return ERROR_TYPE;
    }
    this.addError(expr.span.start, `Type '${typeToString(objectTypeValue)}' cannot be indexed`);
    return ERROR_TYPE;
  }
  checkArrayLiteral(expr, scope, expected) {
    if (expected?.kind === "array") {
      for (const element of expr.elements) {
        if (element.kind === "RangeExpression") {
          const rangeType = this.checkValueExpression(element, scope);
          const scalarType = rangeType.kind === "array" ? rangeType.element : DYNAMIC;
          if (scalarType.kind !== "error" && expected.element.kind !== "error" && !isAssignable(scalarType, expected.element)) {
            this.addError(element.span.start, `Array element of type '${typeToString(scalarType)}' is not assignable to expected element type '${typeToString(expected.element)}'`);
          }
          continue;
        }
        const elementType = this.checkValueExpression(element, scope, expected.element);
        if (elementType.kind !== "error" && expected.element.kind !== "error" && !isAssignable(elementType, expected.element, numericLiteralOf(element))) {
          this.addError(element.span.start, `Array element of type '${typeToString(elementType)}' is not assignable to expected element type '${typeToString(expected.element)}'`);
        }
      }
      return expected;
    }
    if (expr.elements.length === 0) {
      return arrayType(DYNAMIC);
    }
    let elementType;
    let dynamicElement = false;
    for (const element of expr.elements) {
      const checked = this.checkValueExpression(element, scope);
      const current = element.kind === "RangeExpression" && checked.kind === "array" ? checked.element : checked;
      if (current.kind === "error") {
        if (!elementType)
          elementType = ERROR_TYPE;
        continue;
      }
      if (!elementType) {
        elementType = current;
        continue;
      }
      if (dynamicElement)
        continue;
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
  checkObjectLiteral(expr, scope, expected) {
    const expectedObject = expected?.kind === "object" ? expected : undefined;
    const fields = new Map;
    for (const property of expr.properties) {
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
  resolveAssignmentTarget(target, scope) {
    if (target.kind === "Identifier") {
      const symbol = scope.lookup(target.name);
      if (!symbol) {
        this.addError(target.span.start, `Cannot find name '${target.name}'${suggestionSuffix(target.name, scope.allNames())}`);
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
      let immutableMessage;
      if (symbol.immutableReason === "parameter") {
        immutableMessage = `Cannot assign to parameter '${target.name}'; parameters are immutable`;
      } else if (symbol.immutableReason === "loop") {
        immutableMessage = `Cannot assign to loop variable '${target.name}'; loop variables are immutable`;
      } else if (symbol.immutableReason === "import") {
        immutableMessage = `Cannot assign to imported binding '${target.name}'`;
      } else if (BROWSER_GLOBAL_NAMES.includes(target.name)) {
        immutableMessage = `Cannot assign to immutable binding '${target.name}'; built-in globals are immutable`;
      } else {
        immutableMessage = `Cannot assign to immutable binding '${target.name}'; 'const'/'let' bindings are immutable, so declare '${target.name}' with 'var' for a mutable binding`;
      }
      return {
        type: symbol.type,
        mutable: false,
        immutableMessage,
        label: target.name
      };
    }
    if (target.kind === "MemberExpression") {
      const label = expressionLabel(target);
      if (target.object.kind === "Identifier") {
        const objectSymbol = scope.lookup(target.object.name);
        if (objectSymbol?.kind === "class") {
          const info = objectSymbol.info;
          const staticField = this.findStaticField(info, target.property);
          if (!staticField) {
            this.addError(target.propertySpan.start, `Class '${info.name}' has no static member '${target.property}'${suggestionSuffix(target.property, [
              ...this.staticMemberNames(info),
              ...this.instanceMemberNames(info)
            ])}`);
            this.info.expressionTypes.set(target, ERROR_TYPE);
            return { type: ERROR_TYPE, mutable: true, label };
          }
          this.info.expressionTypes.set(target, staticField.type);
          if (!staticField.mutable) {
            return {
              type: staticField.type,
              mutable: false,
              immutableMessage: `Cannot assign to immutable field '${info.name}.${staticField.name}'; 'const'/'let' fields are immutable, so declare '${staticField.name}' with 'var' for a mutable field`,
              label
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
          this.addError(target.propertySpan.start, `Property '${target.property}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(target.property, objectTypeValue.fields.keys())}`);
          return { type: ERROR_TYPE, mutable: true, label };
        }
        this.info.expressionTypes.set(target, fieldType);
        return { type: fieldType, mutable: true, label };
      }
      if (objectTypeValue.kind === "instance") {
        const info = this.classes.get(objectTypeValue.id);
        if (!info)
          return { type: ERROR_TYPE, mutable: true, label };
        const field = this.findField(info, target.property);
        if (!field) {
          if (target.object.kind === "ThisExpression") {
            const staticField = this.findStaticField(info, target.property);
            if (staticField) {
              this.info.memberTargets.set(target, {
                kind: "staticThis",
                className: objectTypeValue.name,
                name: target.property
              });
              this.info.expressionTypes.set(target, staticField.type);
              if (!staticField.mutable) {
                return {
                  type: staticField.type,
                  mutable: false,
                  immutableMessage: `Cannot assign to immutable field '${info.name}.${staticField.name}'; 'const'/'let' fields are immutable, so declare '${staticField.name}' with 'var' for a mutable field`,
                  label
                };
              }
              return { type: staticField.type, mutable: true, label };
            }
          }
          this.addError(target.propertySpan.start, `Class '${objectTypeValue.name}' has no assignable member '${target.property}'${suggestionSuffix(target.property, this.instanceMemberNames(info))}`);
          return { type: ERROR_TYPE, mutable: true, label };
        }
        this.info.expressionTypes.set(target, field.type);
        if (!field.mutable) {
          return {
            type: field.type,
            mutable: false,
            immutableMessage: `Cannot assign to immutable field '${field.owner.name}.${field.name}'; 'const'/'let' fields are immutable, so declare '${field.name}' with 'var' for a mutable field`,
            label
          };
        }
        return { type: field.type, mutable: true, label };
      }
      if (objectTypeValue.kind === "array") {
        if (target.property === "length") {
          this.addError(target.propertySpan.start, "Cannot assign to read-only property 'length'");
        } else {
          this.addError(target.propertySpan.start, `Array has no assignable property '${target.property}'`);
        }
        return { type: ERROR_TYPE, mutable: true, label };
      }
      this.addError(target.propertySpan.start, `Cannot assign to property '${target.property}' of type '${typeToString(objectTypeValue)}'`);
      return { type: ERROR_TYPE, mutable: true, label };
    }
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
        this.addError(target.index.span.start, "Object indexing requires a string literal key");
        return { type: ERROR_TYPE, mutable: true, label };
      }
      const fieldType = objectTypeValue.fields.get(target.index.value);
      if (!fieldType) {
        this.addError(target.index.span.start, `Property '${target.index.value}' does not exist on type '${typeToString(objectTypeValue)}'${suggestionSuffix(target.index.value, objectTypeValue.fields.keys())}`);
        return { type: ERROR_TYPE, mutable: true, label };
      }
      this.info.expressionTypes.set(target, fieldType);
      return { type: fieldType, mutable: true, label };
    }
    this.addError(target.span.start, `Type '${typeToString(objectTypeValue)}' cannot be indexed`);
    return { type: ERROR_TYPE, mutable: true, label };
  }
  checkAssignmentStatement(statement, scope) {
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
      if (!isAssignable(valueType, targetInfo.type, numericLiteralOf(statement.value))) {
        this.addError(statement.span.start, `Cannot assign value of type '${typeToString(valueType)}' to '${targetInfo.label}' of type '${typeToString(targetInfo.type)}'`);
      }
      return;
    }
    const binaryOperator = assignmentBinaryOperator(statement.operator);
    const resultType = this.checkBinaryOperation(binaryOperator, targetInfo.type, valueType, statement.span);
    if (resultType.kind !== "error" && !isAssignable(resultType, targetInfo.type)) {
      this.addError(statement.span.start, `Result of '${statement.operator}' has type '${typeToString(resultType)}', which cannot be assigned to '${targetInfo.label}' of type '${typeToString(targetInfo.type)}'`);
    }
  }
  checkUnaryOperation(operator, operandType, span) {
    if (operandType.kind === "error")
      return ERROR_TYPE;
    if (operator === "!") {
      if (operandType.kind === "primitive" && operandType.name === "bool")
        return BOOL;
      if (operandType.kind === "dynamic")
        return BOOL;
      this.addError(span.start, `Operator '!' requires a 'bool' operand, but got '${typeToString(operandType)}'`);
      return ERROR_TYPE;
    }
    if (operator === "+" || operator === "-") {
      if (operandType.kind === "dynamic")
        return DYNAMIC;
      if (isNumeric(operandType)) {
        if (operandType.name === "byte") {
          this.addError(span.start, `Unary '${operator}' cannot be applied to type 'byte'`);
          return ERROR_TYPE;
        }
        return operandType;
      }
      this.addError(span.start, `Unary '${operator}' cannot be applied to type '${typeToString(operandType)}'`);
      return ERROR_TYPE;
    }
    if (operandType.kind === "dynamic")
      return DYNAMIC;
    if (isIntegral(operandType)) {
      if (operandType.name === "byte") {
        this.addError(span.start, "Unary '~' cannot be applied to type 'byte'");
        return ERROR_TYPE;
      }
      return operandType;
    }
    this.addError(span.start, `Unary '~' cannot be applied to type '${typeToString(operandType)}'`);
    return ERROR_TYPE;
  }
  checkBinaryOperation(operator, left, right, span) {
    if (left.kind === "error" || right.kind === "error")
      return ERROR_TYPE;
    const fail = (message) => {
      this.addError(span.start, message ?? `Operator '${operator}' cannot be applied to types '${typeToString(left)}' and '${typeToString(right)}'`);
      return ERROR_TYPE;
    };
    const leftDynamic = left.kind === "dynamic";
    const rightDynamic = right.kind === "dynamic";
    switch (operator) {
      case "??": {
        if (left.kind === "null")
          return right;
        if (right.kind === "null")
          return left;
        if (leftDynamic || rightDynamic)
          return DYNAMIC;
        const joined = joinTypes(left, right);
        if (joined)
          return joined;
        return fail();
      }
      case "*": {
        if (left.kind === "string") {
          if (right.kind === "dynamic" || right.kind === "primitive" && isIntegral(right)) {
            return STRING;
          }
          return fail(`Operator '*' cannot repeat a 'String' by a value of type '${typeToString(right)}'`);
        }
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other))
            return DYNAMIC;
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
        if (left.kind === "string" || right.kind === "string")
          return STRING;
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other))
            return DYNAMIC;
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
          if (other.kind === "dynamic" || isNumeric(other))
            return DYNAMIC;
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
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isIntegral(other))
            return DYNAMIC;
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
      case ">>": {
        const rightIsShiftCount = (type) => type.kind === "dynamic" || type.kind === "primitive" && (type.name === "int" || type.name === "byte");
        if (leftDynamic) {
          if (rightIsShiftCount(right))
            return DYNAMIC;
          return fail();
        }
        if (isIntegral(left)) {
          if (left.name === "byte") {
            return fail(`Operator '${operator}' cannot be applied to a 'byte' left operand`);
          }
          if (!rightIsShiftCount(right)) {
            return fail(`Right operand of '${operator}' must be an 'int', but got '${typeToString(right)}'`);
          }
          return left;
        }
        return fail();
      }
      case "===":
      case "!==": {
        if (leftDynamic || rightDynamic)
          return BOOL;
        if (left.kind === "primitive" && right.kind === "primitive") {
          if (left.name === "bool" || right.name === "bool") {
            if (left.name === "bool" && right.name === "bool")
              return BOOL;
            return fail(`Operator '${operator}' cannot compare different value types '${typeToString(left)}' and '${typeToString(right)}'`);
          }
          if (left.name === right.name)
            return BOOL;
          return fail(`Operator '${operator}' requires operands of the same value type, but got '${typeToString(left)}' and '${typeToString(right)}'`);
        }
        if (this.areComparableReferences(left, right, true))
          return BOOL;
        return fail();
      }
      case "==":
      case "!=": {
        if (leftDynamic || rightDynamic)
          return BOOL;
        if (left.kind === "primitive" && right.kind === "primitive" && left.name === "bool" && right.name === "bool") {
          return BOOL;
        }
        if (left.kind === "primitive" && right.kind === "primitive") {
          if (left.name === "bool" || right.name === "bool") {
            return fail(`Operator '${operator}' cannot compare '${typeToString(left)}' and '${typeToString(right)}'`);
          }
          if (!numericLUB(left, right)) {
            return fail(`Operator '${operator}' cannot compare incompatible numeric types '${typeToString(left)}' and '${typeToString(right)}'`);
          }
          return BOOL;
        }
        if (this.areComparableReferences(left, right, false))
          return BOOL;
        return fail(`Operator '${operator}' cannot compare '${typeToString(left)}' and '${typeToString(right)}'`);
      }
      case "<":
      case "<=":
      case ">":
      case ">=": {
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other))
            return BOOL;
          return fail();
        }
        if (isNumeric(left) && isNumeric(right)) {
          if (left.name === "byte" && right.name === "byte") {
            return fail(`Operator '${operator}' cannot be applied to two 'byte' operands`);
          }
          if (!numericLUB(left, right))
            return fail();
          return BOOL;
        }
        return fail();
      }
      case "&&":
      case "||": {
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || other.kind === "primitive" && other.name === "bool") {
            return DYNAMIC;
          }
          return fail();
        }
        if (left.kind === "primitive" && left.name === "bool" && right.kind === "primitive" && right.name === "bool") {
          return BOOL;
        }
        return fail(`Operator '${operator}' requires 'bool' operands, but got '${typeToString(left)}' and '${typeToString(right)}'`);
      }
      default:
        return fail(`Unsupported operator '${operator}' in Phase 2`);
    }
  }
  areComparableReferences(left, right, strict) {
    if (left.kind === "null" && right.kind === "null")
      return true;
    if (left.kind === "null")
      return isReferenceType(right);
    if (right.kind === "null")
      return isReferenceType(left);
    if (left.kind === "string" && right.kind === "string")
      return true;
    if (left.kind === "string" || right.kind === "string")
      return false;
    if (left.kind === "array" && right.kind === "array") {
      return strict || isAssignable(left.element, right.element) || isAssignable(right.element, left.element);
    }
    if (left.kind === "array" || right.kind === "array")
      return false;
    if (left.kind === "function" && right.kind === "function") {
      return strict || isAssignable(left, right) || isAssignable(right, left);
    }
    if (left.kind === "function" || right.kind === "function")
      return false;
    if (left.kind === "object" && right.kind === "object") {
      return strict || isAssignable(left, right) || isAssignable(right, left);
    }
    if (left.kind === "object" || right.kind === "object")
      return false;
    if (left.kind === "instance" && right.kind === "instance") {
      return isAssignable(left, right) || isAssignable(right, left);
    }
    return false;
  }
}
function checkModule(program, file, imports) {
  const checker = new TypeChecker(file);
  const info = checker.check(program, imports);
  return {
    info,
    exports: checker.collectExports(),
    classes: checker.classRegistry()
  };
}

// src/codegen.ts
var PRECEDENCE = {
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
  PRIMARY: 15
};
var BINARY_PRECEDENCE = {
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
  "%": PRECEDENCE.MULTIPLICATIVE
};
var IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
function propertyKey(name) {
  return IDENTIFIER_PATTERN.test(name) ? name : JSON.stringify(name);
}
function isExternalModuleSpecifier(specifier) {
  return !specifier.startsWith(".") && !specifier.startsWith("/");
}
function propertyAccess(object, property) {
  return IDENTIFIER_PATTERN.test(property) ? `${object}.${property}` : `${object}[${JSON.stringify(property)}]`;
}
function optionalPropertyAccess(object, property) {
  return IDENTIFIER_PATTERN.test(property) ? `${object}?.${property}` : `${object}?.[${JSON.stringify(property)}]`;
}
function rewriteModuleSpecifier(specifier) {
  if (specifier.endsWith(".tragscript")) {
    return `${specifier.slice(0, -".tragscript".length)}.js`;
  }
  if (specifier.endsWith(".trag")) {
    return `${specifier.slice(0, -".trag".length)}.js`;
  }
  return specifier;
}
var HELPER_ORDER = [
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
  "countsort"
];
var SORT_HELPER_KEYS = {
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
  countsort: "countsort"
};
var STRING_CALL_ZERO = new Set([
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
  "length"
]);
var ARRAY_CALL_ZERO = new Set([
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
  ...Object.keys(SORT_HELPER_KEYS)
]);
function helperText(key, name) {
  const lines = {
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
      "}"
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
      "}"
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
      "}"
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
      "}"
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
      "}"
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
      "}"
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
      "}"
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
      "}"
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
      "}"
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
      "}"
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
      "}"
    ]
  };
  return lines[key].join(`
`);
}
function escapeTemplateText(text) {
  let out = "";
  for (let i = 0;i < text.length; i++) {
    const ch = text[i];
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
      case `
`:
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
      case "\x00":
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
        if (code < 32) {
          out += `\\x${code.toString(16).padStart(2, "0")}`;
        } else {
          out += ch;
        }
      }
    }
  }
  return out;
}

class CodeGenerator {
  info;
  indentUnit;
  usedNames = new Set;
  loopTempCounter = 0;
  helperNames = new Map;
  usedHelpers = new Set;
  constructor(info, options = {}) {
    this.info = info;
    this.indentUnit = options.indent ?? "  ";
  }
  generate(program) {
    this.collectUsedNames(program);
    const lines = this.emitStatementLines(program.body, 0);
    const helpers = HELPER_ORDER.filter((key) => this.usedHelpers.has(key)).map((key) => helperText(key, this.helperNames.get(key)));
    const all = [...helpers, ...lines];
    return all.length > 0 ? `${all.join(`
`)}
` : "";
  }
  ensureHelper(key) {
    const existing = this.helperNames.get(key);
    if (existing !== undefined)
      return existing;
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
  emitZeroArg(object, name, receiver) {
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
            precedence: PRECEDENCE.POSTFIX
          };
        case "first":
          return { code: `${object}[0]`, precedence: PRECEDENCE.POSTFIX };
        case "last":
          return {
            code: `${object}[${object}.length - 1]`,
            precedence: PRECEDENCE.POSTFIX
          };
        case "size":
        case "count":
        case "length":
          return { code: `${object}.length`, precedence: PRECEDENCE.POSTFIX };
      }
    }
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
          precedence: PRECEDENCE.POSTFIX
        };
      case "uniq":
        return { code: `[...new Set(${object})]`, precedence: PRECEDENCE.PRIMARY };
      case "compact":
        return {
          code: `${object}.filter((x) => x != null)`,
          precedence: PRECEDENCE.POSTFIX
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
          precedence: PRECEDENCE.POSTFIX
        };
      default: {
        const helperKey = SORT_HELPER_KEYS[name];
        if (helperKey !== undefined) {
          return {
            code: `${this.ensureHelper(helperKey)}(${object})`,
            precedence: PRECEDENCE.POSTFIX
          };
        }
        return { code: `${object}.${name}()`, precedence: PRECEDENCE.POSTFIX };
      }
    }
  }
  emitStatementLines(statements, level) {
    const lines = [];
    for (const statement of statements) {
      const code = this.emitStatement(statement, level);
      if (code !== "")
        lines.push(code);
    }
    return lines;
  }
  indent(level) {
    return this.indentUnit.repeat(level);
  }
  collectUsedNames(node) {
    if (node === null || typeof node !== "object")
      return;
    if (Array.isArray(node)) {
      for (const item of node)
        this.collectUsedNames(item);
      return;
    }
    const record = node;
    for (const key of ["name", "variable", "property", "superClass", "key", "local", "imported"]) {
      const value = record[key];
      if (typeof value === "string")
        this.usedNames.add(value);
    }
    for (const value of Object.values(record)) {
      if (value !== null && typeof value === "object") {
        this.collectUsedNames(value);
      }
    }
  }
  emitForOfStatement(statement, level) {
    const iterable = this.emitExpression(statement.iterable, 0, level);
    const kw = statement.declarationKind === "var" ? "let" : "const";
    const header = `${this.indent(level)}for (${kw} ${statement.variable} of ${iterable})`;
    return `${header}${this.emitBodyAfterHeader(statement.body, level)}`;
  }
  emitTryStatement(statement, level) {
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
  emitThrowStatement(statement, level) {
    const value = this.emitExpression(statement.value, 0, level);
    return `${this.indent(level)}throw ${value};`;
  }
  freshForInTemps() {
    while (true) {
      this.loopTempCounter++;
      const suffix = String(this.loopTempCounter);
      const arr = `__trag_arr${suffix}`;
      const len = `__trag_len${suffix}`;
      const i = `__trag_i${suffix}`;
      if (!this.usedNames.has(arr) && !this.usedNames.has(len) && !this.usedNames.has(i)) {
        this.usedNames.add(arr);
        this.usedNames.add(len);
        this.usedNames.add(i);
        return { arr, len, i };
      }
    }
  }
  defaultForType(type) {
    if (type?.kind === "primitive") {
      return type.name === "bool" ? "false" : "0";
    }
    return "null";
  }
  defaultInitializer(binding) {
    return this.defaultForType(this.info.bindingTypes.get(binding) ?? DYNAMIC);
  }
  defaultFieldInitializer(field) {
    return this.defaultForType(this.info.fieldTypes.get(field) ?? DYNAMIC);
  }
  emitStatement(statement, level) {
    switch (statement.kind) {
      case "VarDecl":
        return this.emitVarDecl(statement, level);
      case "JsCode": {
        const trimmed = statement.code.trim();
        return trimmed === "" ? "" : `${this.indent(level)}${trimmed}`;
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
        return this.emitTryStatement(statement, level);
      case "Throw":
        return this.emitThrowStatement(statement, level);
      case "Assignment":
        return this.emitAssignment(statement, level);
      case "ExpressionStatement": {
        const expression = this.emitExpression(statement.expression, 0, level);
        return `${this.indent(level)}${expression};`;
      }
    }
  }
  emitImportDeclaration(statement, level) {
    const namespace = statement.bindings.find((binding) => binding.kind === "namespace");
    let clause;
    if (namespace) {
      clause = `* as ${namespace.local}`;
    } else {
      const names = statement.bindings.map((binding) => {
        if (binding.kind !== "named")
          return "";
        return binding.imported === binding.local ? binding.imported : `${binding.imported} as ${binding.local}`;
      });
      clause = `{ ${names.join(", ")} }`;
    }
    const spec = isExternalModuleSpecifier(statement.specifier) ? statement.specifier : rewriteModuleSpecifier(statement.specifier);
    return `${this.indent(level)}import ${clause} from ${JSON.stringify(spec)};`;
  }
  emitVarDecl(statement, level) {
    const keyword = statement.declarationKind === "var" ? "let" : "const";
    const prefix = statement.exported ? "export " : "";
    const parts = statement.bindings.map((binding) => {
      if (binding.pattern) {
        const initializer = binding.initializer ? this.emitExpression(binding.initializer, 0, level) : binding.pattern.kind === "ObjectPattern" ? "{}" : "[]";
        return `${this.emitBindingPattern(binding.pattern, level)} = ${initializer}`;
      }
      const initializer = binding.initializer ? this.emitExpression(binding.initializer, 0, level) : this.defaultInitializer(binding);
      return `${binding.name} = ${initializer}`;
    });
    return `${this.indent(level)}${prefix}${keyword} ${parts.join(", ")};`;
  }
  emitBindingPattern(pattern, level) {
    const withDefault = (body, node) => ("defaultValue" in node) && node.defaultValue ? `${body} = ${this.emitExpression(node.defaultValue, 0, level)}` : body;
    switch (pattern.kind) {
      case "NamePattern":
        return withDefault(pattern.name, pattern);
      case "RestPattern":
        return `...${this.emitBindingPattern(pattern.target, level)}`;
      case "ArrayPattern": {
        const elements = pattern.elements.map((element) => element ? this.emitBindingPattern(element, level) : "").join(", ");
        return withDefault(`[${elements}]`, pattern);
      }
      case "ObjectPattern": {
        const properties = pattern.properties.map((property) => {
          const target = property.target;
          if (target.kind === "NamePattern" && !target.defaultValue && target.name === property.key && IDENTIFIER_PATTERN.test(property.key)) {
            return property.key;
          }
          return `${propertyKey(property.key)}: ${this.emitBindingPattern(target, level)}`;
        }).join(", ");
        return withDefault(`{ ${properties} }`, pattern);
      }
    }
  }
  emitParameterList(params, level) {
    return params.map((param) => {
      if (!param.defaultValue)
        return param.name;
      const value = this.emitExpression(param.defaultValue, 0, level);
      return `${param.name} = ${value}`;
    }).join(", ");
  }
  emitBodyAfterHeader(block, level) {
    const lines = this.emitStatementLines(block.statements, level + 1);
    if (lines.length === 0)
      return " {}";
    return ` {
${lines.join(`
`)}
${this.indent(level)}}`;
  }
  emitFunctionDeclaration(declaration, level) {
    const params = this.emitParameterList(declaration.params, level);
    const prefix = declaration.exported ? "export " : "";
    const header = `${this.indent(level)}${prefix}function ${declaration.name}(${params})`;
    return `${header}${this.emitBodyAfterHeader(declaration.body, level)}`;
  }
  emitClassDeclaration(declaration, level) {
    const heritage = declaration.superClass ? ` extends ${declaration.superClass}` : "";
    const prefix = declaration.exported ? "export " : "";
    const header = `${this.indent(level)}${prefix}class ${declaration.name}${heritage}`;
    if (declaration.members.length === 0)
      return `${header} {}`;
    const lines = declaration.members.map((member) => this.emitClassMember(member, declaration, level + 1));
    return `${header} {
${lines.join(`
`)}
${this.indent(level)}}`;
  }
  emitClassMember(member, declaration, level) {
    switch (member.kind) {
      case "FieldDeclaration":
        return this.emitFieldDeclaration(member, level);
      case "MethodDeclaration":
        return this.emitMethodDeclaration(member, level);
      case "ConstructorDeclaration":
        return this.emitConstructorDeclaration(member, declaration, level);
    }
  }
  emitFieldDeclaration(field, level) {
    const initializer = field.initializer ? this.emitExpression(field.initializer, 0, level) : this.defaultFieldInitializer(field);
    const prefix = field.static ? "static " : "";
    return `${this.indent(level)}${prefix}${propertyKey(field.name)} = ${initializer};`;
  }
  emitMethodDeclaration(method, level) {
    const params = this.emitParameterList(method.params, level);
    const prefix = method.static ? "static " : "";
    const header = `${this.indent(level)}${prefix}${propertyKey(method.name)}(${params})`;
    return `${header}${this.emitBodyAfterHeader(method.body, level)}`;
  }
  emitConstructorDeclaration(constructor, declaration, level) {
    const params = this.emitParameterList(constructor.params, level);
    const bodyLevel = level + 1;
    const lines = [];
    let remaining = constructor.body.statements;
    if (declaration.superClass) {
      const first = remaining[0];
      const callsSuper = first?.kind === "ExpressionStatement" && first.expression.kind === "CallExpression" && first.expression.callee.kind === "SuperExpression";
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
      if (code !== "")
        lines.push(code);
    }
    const header = `${this.indent(level)}constructor(${params})`;
    if (lines.length === 0)
      return `${header} {}`;
    return `${header} {
${lines.join(`
`)}
${this.indent(level)}}`;
  }
  emitBlock(block, level) {
    const lines = this.emitStatementLines(block.statements, level + 1);
    if (lines.length === 0) {
      return `${this.indent(level)}{}`;
    }
    return `${this.indent(level)}{
${lines.join(`
`)}
${this.indent(level)}}`;
  }
  emitIfStatement(statement, level) {
    const test = this.emitExpression(statement.test, 0, level);
    let code = `${this.indent(level)}if (${test})${this.emitBodyAfterHeader(statement.consequent, level)}`;
    if (statement.alternate) {
      const alternate = statement.alternate;
      const single = alternate.statements.length === 1 ? alternate.statements[0] : undefined;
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
  emitWhileStatement(statement, level) {
    const test = this.emitExpression(statement.test, 0, level);
    return `${this.indent(level)}while (${test})${this.emitBodyAfterHeader(statement.body, level)}`;
  }
  emitForInStatement(statement, level) {
    const temps = this.freshForInTemps();
    const iterable = this.emitExpression(statement.iterable, 0, level + 1);
    const loopLevel = level + 1;
    const innerLevel = level + 2;
    const lines = [];
    lines.push(`${this.indent(level)}{`);
    lines.push(`${this.indent(loopLevel)}const ${temps.arr} = ${iterable};`);
    lines.push(`${this.indent(loopLevel)}const ${temps.len} = ${temps.arr}.length;`);
    lines.push(`${this.indent(loopLevel)}for (let ${temps.i} = 0; ${temps.i} < ${temps.len}; ${temps.i}++) {`);
    const variableValue = statement.iterable.kind === "RangeExpression" ? `${temps.arr}[${temps.i}]` : temps.i;
    lines.push(`${this.indent(innerLevel)}const ${statement.variable} = ${variableValue};`);
    for (const child of statement.body.statements) {
      lines.push(this.emitStatement(child, innerLevel));
    }
    lines.push(`${this.indent(loopLevel)}}`);
    lines.push(`${this.indent(level)}}`);
    return lines.join(`
`);
  }
  emitReturn(statement, level) {
    if (!statement.value) {
      return `${this.indent(level)}return;`;
    }
    const value = this.emitExpression(statement.value, 0, level);
    return `${this.indent(level)}return ${value};`;
  }
  emitAssignment(statement, level) {
    const target = this.emitExpression(statement.target, 0, level);
    const value = this.emitExpression(statement.value, 0, level);
    if (statement.operator === "*=" && this.info.expressionTypes.get(statement.target)?.kind === "string") {
      return `${this.indent(level)}${target} = ${target}.repeat(${value});`;
    }
    return `${this.indent(level)}${target} ${statement.operator} ${value};`;
  }
  emitExpression(expr, minPrecedence, level = 0) {
    const { code, precedence } = this.emitExpressionRaw(expr, level);
    return precedence < minPrecedence ? `(${code})` : code;
  }
  emitExpressionRaw(expr, level) {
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
            precedence: PRECEDENCE.POSTFIX
          };
        }
        if (memberTarget) {
          const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
          return this.emitZeroArg(object, memberTarget.name, memberTarget.kind === "stringAlias" ? "string" : "array");
        }
        if (expr.object.kind === "SuperExpression") {
          return {
            code: propertyAccess("super", expr.property),
            precedence: PRECEDENCE.POSTFIX
          };
        }
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        return {
          code: expr.optional ? optionalPropertyAccess(object, expr.property) : propertyAccess(object, expr.property),
          precedence: PRECEDENCE.POSTFIX
        };
      }
      case "IndexExpression": {
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        const index = this.emitExpression(expr.index, 0, level);
        return {
          code: expr.optional ? `${object}?.[${index}]` : `${object}[${index}]`,
          precedence: PRECEDENCE.POSTFIX
        };
      }
      case "RangeExpression": {
        const start = this.emitExpression(expr.start, 0, level);
        const end = this.emitExpression(expr.end, 0, level);
        return {
          code: `${this.ensureHelper("range")}(${start}, ${end}, ${expr.inclusive ? "true" : "false"})`,
          precedence: PRECEDENCE.POSTFIX
        };
      }
      case "ArrayLiteral": {
        const elements = expr.elements.map((element) => {
          const code = this.emitExpression(element, 0, level);
          return element.kind === "RangeExpression" ? `...${code}` : code;
        }).join(", ");
        return { code: `[${elements}]`, precedence: PRECEDENCE.PRIMARY };
      }
      case "ObjectLiteral": {
        if (expr.properties.length === 0) {
          return { code: "{}", precedence: PRECEDENCE.PRIMARY };
        }
        const properties = expr.properties.map((property) => {
          const key = IDENTIFIER_PATTERN.test(property.key) ? property.key : JSON.stringify(property.key);
          return `${key}: ${this.emitExpression(property.value, 0, level)}`;
        }).join(", ");
        return { code: `{ ${properties} }`, precedence: PRECEDENCE.PRIMARY };
      }
      case "FunctionExpression":
        return this.emitFunctionExpression(expr, level);
      case "UnaryExpression": {
        let operand = this.emitExpression(expr.operand, PRECEDENCE.UNARY, level);
        if (expr.operator === "-" && operand.startsWith("-") || expr.operator === "+" && operand.startsWith("+")) {
          operand = `(${operand})`;
        }
        return {
          code: `${expr.operator}${operand}`,
          precedence: PRECEDENCE.UNARY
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
          precedence: PRECEDENCE.RELATIONAL
        };
      }
      case "BinaryExpression": {
        if (expr.operator === "*" && (this.info.expressionTypes.get(expr.left)?.kind === "string" || expr.left.kind === "StringLiteral" || expr.left.kind === "InterpolatedString")) {
          const left = this.emitExpression(expr.left, PRECEDENCE.POSTFIX, level);
          const right = this.emitExpression(expr.right, PRECEDENCE.MULTIPLICATIVE + 1, level);
          return { code: `${left}.repeat(${right})`, precedence: PRECEDENCE.POSTFIX };
        }
        const precedence = BINARY_PRECEDENCE[expr.operator];
        const left = this.emitExpression(expr.left, precedence, level);
        const right = this.emitExpression(expr.right, precedence + 1, level);
        return {
          code: `${left} ${expr.operator} ${right}`,
          precedence
        };
      }
      case "ConditionalExpression": {
        const test = this.emitExpression(expr.test, PRECEDENCE.LOGICAL_OR, level);
        const consequent = this.emitExpression(expr.consequent, PRECEDENCE.NULLISH, level);
        const alternate = this.emitExpression(expr.alternate, PRECEDENCE.CONDITIONAL, level);
        return {
          code: `${test} ? ${consequent} : ${alternate}`,
          precedence: PRECEDENCE.CONDITIONAL
        };
      }
      case "CallExpression":
        return this.emitCallExpression(expr, level);
      case "NewExpression": {
        const args = expr.args.map((arg) => this.emitExpression(arg, 0, level)).join(", ");
        return {
          code: `new ${expr.callee.name}(${args})`,
          precedence: PRECEDENCE.POSTFIX
        };
      }
    }
  }
  emitFunctionExpression(expr, level) {
    const singleBare = expr.params.length === 1 && !expr.params[0].defaultValue;
    const params = singleBare ? expr.params[0].name : `(${this.emitParameterList(expr.params, level)})`;
    if (expr.expressionBody) {
      let body = this.emitExpression(expr.expressionBody, 0, level);
      if (expr.expressionBody.kind === "ObjectLiteral") {
        body = `(${body})`;
      }
      return {
        code: `${params} => ${body}`,
        precedence: PRECEDENCE.ARROW
      };
    }
    const lines = this.emitStatementLines(expr.body.statements, level + 1);
    if (lines.length === 0) {
      return {
        code: `${params} => {}`,
        precedence: PRECEDENCE.ARROW
      };
    }
    return {
      code: `${params} => {
${lines.join(`
`)}
${this.indent(level)}}`,
      precedence: PRECEDENCE.ARROW
    };
  }
  emitCallExpression(expr, level) {
    const target = this.info.callTargets.get(expr);
    const args = expr.args.map((arg) => this.emitExpression(arg, 0, level)).join(", ");
    if (target?.kind === "jsIntrinsic") {
      const arg = expr.args[0];
      const raw = arg && arg.kind === "StringLiteral" ? arg.value : "";
      return { code: `(${raw})`, precedence: PRECEDENCE.PRIMARY };
    }
    if (target?.kind === "builtin") {
      return {
        code: `console.log(${args})`,
        precedence: PRECEDENCE.POSTFIX
      };
    }
    if (target?.kind === "classConstructor") {
      return {
        code: `new ${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX
      };
    }
    if (expr.callee.kind === "SuperExpression") {
      return {
        code: `super(${args})`,
        precedence: PRECEDENCE.POSTFIX
      };
    }
    if (target?.kind === "arrayHelper" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(expr.callee.object, PRECEDENCE.POSTFIX, level);
      const method = target.name === "each" || target.name === "forEach" ? "forEach" : target.name === "map" || target.name === "collect" ? "map" : "filter";
      return {
        code: `${object}.${method}(${args})`,
        precedence: PRECEDENCE.POSTFIX
      };
    }
    if (target?.kind === "stringAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(expr.callee.object, PRECEDENCE.POSTFIX, level);
      if (target.name === "include?" || target.name === "includes") {
        return {
          code: `${object}.includes(${args})`,
          precedence: PRECEDENCE.POSTFIX
        };
      }
      if (STRING_CALL_ZERO.has(target.name)) {
        return this.emitZeroArg(object, target.name, "string");
      }
      return {
        code: `${object}.${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX
      };
    }
    if (target?.kind === "arrayAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(expr.callee.object, PRECEDENCE.POSTFIX, level);
      if (target.name === "include?" || target.name === "includes") {
        return {
          code: `${object}.includes(${args})`,
          precedence: PRECEDENCE.POSTFIX
        };
      }
      if (target.name === "join") {
        const separator = expr.args.length === 0 ? '","' : args;
        return {
          code: `${object}.join(${separator})`,
          precedence: PRECEDENCE.POSTFIX
        };
      }
      if (ARRAY_CALL_ZERO.has(target.name)) {
        return this.emitZeroArg(object, target.name, "array");
      }
      return {
        code: `${object}.${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX
      };
    }
    const callee = this.emitExpression(expr.callee, PRECEDENCE.POSTFIX, level);
    return {
      code: expr.optional ? `${callee}?.(${args})` : `${callee}(${args})`,
      precedence: PRECEDENCE.POSTFIX
    };
  }
}
function generate(program, info, options = {}) {
  return new CodeGenerator(info, options).generate(program);
}

// src/token.ts
var KEYWORDS = [
  "as",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "def",
  "default",
  "defer",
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
  "while"
];
var KEYWORD_SET = new Set(KEYWORDS);

// src/lexer.ts
var PUNCTUATORS = [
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
  "=>"
].sort((a, b) => b.length - a.length);
var HEX_DIGITS = /^[0-9a-fA-F]$/;
var WORD_OPERATOR_ALIASES = {
  and: "&&",
  or: "||",
  not: "!"
};
function isWhitespace(ch) {
  return ch === " " || ch === "\t" || ch === "\v" || ch === "\f" || ch === " " || ch === "\uFEFF";
}
function isLineTerminator(ch) {
  return ch === `
` || ch === "\r" || ch === "\u2028" || ch === "\u2029";
}
function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}
function isIdentifierStart(ch) {
  return ch >= "a" && ch <= "z" || ch >= "A" && ch <= "Z" || ch === "_" || ch === "$" || ch.charCodeAt(0) > 127;
}
function isIdentifierPart(ch) {
  return isIdentifierStart(ch) || isDigit(ch);
}
function tokenize(source, options = {}) {
  return new Lexer(source, options).tokenize();
}

class Lexer {
  source;
  file;
  index = 0;
  offset;
  line;
  column;
  lastWasCR = false;
  constructor(source, options = {}) {
    this.source = source;
    this.file = options.file ?? "<input>";
    const start = options.start;
    this.offset = start?.offset ?? 0;
    this.line = start?.line ?? 1;
    this.column = start?.column ?? 1;
  }
  tokenize() {
    const tokens = [];
    while (true) {
      const sawNewline = this.skipTrivia();
      const start = this.location();
      if (this.atEnd()) {
        tokens.push({
          kind: "eof",
          lexeme: "",
          span: { start, end: this.location() },
          leadingNewline: sawNewline
        });
        return tokens;
      }
      const ch = this.peek();
      let token;
      if (isIdentifierStart(ch)) {
        token = this.scanIdentifier(start, sawNewline);
      } else if (isDigit(ch) || ch === "." && isDigit(this.peek(1))) {
        token = this.scanNumber(start, sawNewline);
      } else if (ch === '"' || ch === "'") {
        token = this.scanString(start, sawNewline);
      } else {
        const punctuator = this.matchPunctuator();
        if (!punctuator) {
          this.fail(start, `Unexpected character '${ch}'`);
        }
        for (let i = 0;i < punctuator.length; i++) {
          this.advance();
        }
        token = {
          kind: punctuator,
          lexeme: punctuator,
          span: { start, end: this.location() },
          leadingNewline: sawNewline
        };
      }
      tokens.push(token);
    }
  }
  location() {
    return { offset: this.offset, line: this.line, column: this.column };
  }
  atEnd() {
    return this.index >= this.source.length;
  }
  peek(ahead = 0) {
    return this.source[this.index + ahead] ?? "";
  }
  advance() {
    const ch = this.source[this.index] ?? "";
    if (ch === "")
      return "";
    this.index++;
    this.offset++;
    if (ch === "\r") {
      this.line++;
      this.column = 1;
      this.lastWasCR = true;
    } else if (ch === `
`) {
      if (!this.lastWasCR)
        this.line++;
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
  skipTrivia() {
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
          if (isLineTerminator(c))
            sawNewline = true;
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
  matchPunctuator() {
    for (const punct of PUNCTUATORS) {
      if (this.source.startsWith(punct, this.index))
        return punct;
    }
    return null;
  }
  scanIdentifier(start, sawNewline) {
    const startIndex = this.index;
    this.advance();
    while (!this.atEnd() && isIdentifierPart(this.peek())) {
      this.advance();
    }
    const lexeme = this.source.slice(startIndex, this.index);
    if (lexeme === "jscode") {
      const jsToken = this.tryScanJsCodeBlock(start, sawNewline, startIndex);
      if (jsToken)
        return jsToken;
    }
    const alias = Object.hasOwn(WORD_OPERATOR_ALIASES, lexeme) ? WORD_OPERATOR_ALIASES[lexeme] : undefined;
    const kind = KEYWORD_SET.has(lexeme) ? lexeme : alias ?? "identifier";
    return {
      kind,
      lexeme,
      span: { start, end: this.location() },
      leadingNewline: sawNewline
    };
  }
  tryScanJsCodeBlock(start, sawNewline, startIndex) {
    const saved = {
      index: this.index,
      offset: this.offset,
      line: this.line,
      column: this.column,
      lastWasCR: this.lastWasCR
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
    this.advance();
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
        while (!this.atEnd() && !isLineTerminator(this.peek()))
          this.advance();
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
        if (!closed)
          this.fail(commentStart, "Unterminated block comment");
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
            jscode: code
          };
        }
        this.advance();
        continue;
      }
      this.advance();
    }
    this.fail(start, "Unterminated jscode block");
  }
  skipJsQuoted(quote, blockStart) {
    this.advance();
    while (!this.atEnd()) {
      const ch = this.peek();
      if (ch === "\\") {
        this.advance();
        if (!this.atEnd())
          this.advance();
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
  scanNumber(start, sawNewline) {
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
        while (isDigit(this.peek()))
          this.advance();
      } else {
        while (isDigit(this.peek()))
          this.advance();
        if (this.peek() === "." && this.peek(1) !== ".") {
          isFloat = true;
          this.advance();
          while (isDigit(this.peek()))
            this.advance();
        }
      }
      if (this.peek() === "e" || this.peek() === "E") {
        isFloat = true;
        this.advance();
        if (this.peek() === "+" || this.peek() === "-")
          this.advance();
        if (!isDigit(this.peek())) {
          this.fail(start, "Invalid exponent in numeric literal");
        }
        while (isDigit(this.peek()))
          this.advance();
      }
    }
    if (isIdentifierStart(this.peek())) {
      this.fail(start, "Invalid numeric literal");
    }
    const raw = this.source.slice(startIndex, this.index);
    const numeric = { isFloat, isHex };
    return {
      kind: "number",
      lexeme: raw,
      span: { start, end: this.location() },
      leadingNewline: sawNewline,
      numeric
    };
  }
  scanString(start, sawNewline) {
    const quote = this.peek();
    const startIndex = this.index;
    this.advance();
    const parts = [];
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
        const info = { quote, parts };
        return {
          kind: "string",
          lexeme: this.source.slice(startIndex, this.index),
          span: { start, end: this.location() },
          leadingNewline: sawNewline,
          string: info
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
        this.advance();
        this.advance();
        const exprStart = this.location();
        const exprStartIndex = this.index;
        this.scanInterpolationBody(start);
        const source = this.source.slice(exprStartIndex, this.index - 1);
        parts.push({ kind: "expr", source, start: exprStart });
        continue;
      }
      text += ch;
      this.advance();
    }
    this.fail(start, "Unterminated string literal");
  }
  readEscape(stringStart) {
    this.advance();
    if (this.atEnd()) {
      this.fail(stringStart, "Unterminated string literal");
    }
    const ch = this.peek();
    this.advance();
    switch (ch) {
      case "n":
        return `
`;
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
        return "\x00";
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
        if (this.peek() === `
`)
          this.advance();
        return "";
      case `
`:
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
          this.advance();
          const codePoint = parseInt(digits, 16);
          if (codePoint > 1114111) {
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
  readHexDigits(count) {
    let digits = "";
    for (let i = 0;i < count; i++) {
      const ch = this.peek();
      if (!HEX_DIGITS.test(ch))
        return null;
      digits += ch;
      this.advance();
    }
    return digits;
  }
  scanInterpolationBody(outerStart) {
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
        if (depth === 0)
          return;
        continue;
      }
      this.advance();
    }
    this.fail(outerStart, "Unterminated string interpolation");
  }
  skipNestedString(quote) {
    const start = this.location();
    this.advance();
    while (!this.atEnd()) {
      const ch = this.peek();
      if (ch === quote) {
        this.advance();
        return;
      }
      if (ch === "\\") {
        this.advance();
        if (!this.atEnd())
          this.advance();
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
  fail(location, message) {
    throw new CompileError({
      file: this.file,
      line: location.line,
      column: location.column,
      message,
      phase: "lex"
    });
  }
}

// src/parser.ts
var ASSIGNMENT_OPERATORS = new Set([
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
  "|="
]);
var UNSUPPORTED_ASSIGNMENT_OPERATORS = new Set(["&&=", "||="]);
var UNSUPPORTED_CONTROL_KEYWORDS = new Set([
  "do",
  "switch",
  "case",
  "default",
  "defer"
]);
var UNSUPPORTED_DECLARATION_KEYWORDS = new Set([
  "interface",
  "implements",
  "package",
  "public",
  "private",
  "protected",
  "internal",
  "native",
  "override"
]);
function describeToken(token) {
  if (token.kind === "eof")
    return "end of file";
  if (token.kind === "identifier")
    return `identifier '${token.lexeme}'`;
  if (token.kind === "number" || token.kind === "string")
    return token.lexeme;
  return `'${token.lexeme}'`;
}

class Parser {
  tokens;
  file;
  pos = 0;
  constructor(tokens, file = "<input>") {
    this.tokens = tokens;
    this.file = file;
  }
  parseProgram() {
    const start = this.current().span.start;
    const body = [];
    while (!this.check("eof")) {
      if (this.match(";"))
        continue;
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
      span: { start, end: this.current().span.end }
    };
  }
  isContextualWord(word) {
    const token = this.current();
    return token.kind === "identifier" && token.lexeme === word;
  }
  isFunctionKeyword(token) {
    return token.kind === "function" || token.kind === "fn" || token.kind === "def";
  }
  isNameToken(token) {
    if (token.kind === "identifier")
      return true;
    if (token.kind === "number" || token.kind === "string" || token.kind === "eof")
      return false;
    if (token.kind === "jscode")
      return true;
    return /^[A-Za-z_$]/.test(token.lexeme);
  }
  isContextualExport() {
    if (!this.isContextualWord("export"))
      return false;
    const next = this.peek();
    return next.kind === "var" || next.kind === "let" || next.kind === "const" || this.isFunctionKeyword(next) || next.kind === "class";
  }
  current() {
    return this.tokens[this.pos] ?? this.tokens[this.tokens.length - 1];
  }
  peek(ahead = 1) {
    return this.tokens[Math.min(this.pos + ahead, this.tokens.length - 1)] ?? this.current();
  }
  previous() {
    return this.tokens[Math.max(0, this.pos - 1)] ?? this.tokens[0];
  }
  check(kind) {
    return this.current().kind === kind;
  }
  match(kind) {
    if (this.check(kind)) {
      return this.advance();
    }
    return null;
  }
  advance() {
    const token = this.current();
    if (this.pos < this.tokens.length - 1)
      this.pos++;
    return token;
  }
  expect(kind, message) {
    if (this.check(kind))
      return this.advance();
    this.fail(this.current(), message ?? `Expected ${kind === "identifier" ? "an identifier" : `'${kind}'`}, but found ${describeToken(this.current())}`);
  }
  expectWord(word, message) {
    const token = this.current();
    if ((token.kind === "identifier" || /^[A-Za-z_$]/.test(token.lexeme)) && token.lexeme === word)
      return this.advance();
    this.fail(token, message ?? `Expected '${word}', but found ${describeToken(token)}`);
  }
  fail(token, message) {
    const loc = "span" in token ? token.span.start : token;
    throw new CompileError({
      file: this.file,
      line: loc.line,
      column: loc.column,
      message,
      phase: "parse"
    });
  }
  parseStatement() {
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
      case "for":
        return this.parseForStatement();
      case "try":
        return this.parseTryStatement();
      case "throw":
        return this.parseThrowStatement();
      default:
        break;
    }
    if (token.kind === "identifier" && token.lexeme === "declare" && (this.peek().kind === "var" || this.peek().kind === "let" || this.peek().kind === "const")) {
      return this.parseAmbientDeclaration();
    }
    if (token.kind === "import") {
      this.fail(token, "Import declarations can only appear at the top level");
    }
    if (this.isContextualExport()) {
      this.fail(token, "Export declarations can only appear at the top level");
    }
    if (this.isContextualWord("export") && this.peek().lexeme === "default") {
      this.fail(this.peek(), "Expected a function, class, or variable declaration after 'export'");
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
  parseExportDeclaration() {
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
    if (exported.kind === "class") {
      const declaration = this.parseClassDeclaration();
      declaration.exported = true;
      declaration.span = { start: exportToken.span.start, end: declaration.span.end };
      return declaration;
    }
    this.fail(exported, "Expected a function, class, or variable declaration after 'export'");
  }
  parseImportDeclaration() {
    const importToken = this.expect("import");
    const bindings = [];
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
          span
        });
        if (!this.match(","))
          break;
        if (this.check("}"))
          break;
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
        span: localToken.span
      });
    } else {
      this.fail(this.current(), "Expected '{ ... }' or '* as Name' after 'import'");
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
      span: { start: importToken.span.start, end: this.previous().span.end }
    };
  }
  parseModuleSpecifier(token) {
    const parts = token.string?.parts ?? [];
    if (parts.some((part) => part.kind !== "text")) {
      this.fail(token, "Module paths cannot contain interpolation");
    }
    const value = parts.map((part) => part.kind === "text" ? part.value : "").join("");
    const isRelative = value.startsWith("./") || value.startsWith("../");
    if (isRelative) {
      if (!value.endsWith(".trag") && !value.endsWith(".tragscript")) {
        this.fail(token, "Module paths must end with '.trag' or '.tragscript'");
      }
    } else if (value.length === 0) {
      this.fail(token, "Module path cannot be empty");
    }
    return value;
  }
  parseBlockStatement() {
    const open = this.expect("{");
    const statements = [];
    while (!this.check("}") && !this.check("eof")) {
      if (this.match(";"))
        continue;
      statements.push(this.parseStatement());
    }
    const close = this.expect("}", "Expected '}' to close block");
    return {
      kind: "Block",
      statements,
      span: { start: open.span.start, end: close.span.end }
    };
  }
  syntheticBlock(statement) {
    return {
      kind: "Block",
      statements: [statement],
      span: statement.span
    };
  }
  parseStatementBody() {
    if (this.check("{"))
      return this.parseBlockStatement();
    return this.syntheticBlock(this.parseStatement());
  }
  parseVarDecl(consumeTerminator = true) {
    const keyword = this.advance();
    const declarationKind = keyword.kind === "var" ? "var" : "const";
    const bindings = [];
    do {
      let name = "";
      let pattern;
      let bindingStart;
      if (this.check("[") || this.check("{")) {
        pattern = this.parseBindingPattern(false);
        name = this.firstPatternName(pattern) ?? "";
        bindingStart = pattern.span.start;
      } else {
        const nameToken = this.expect("identifier", "Expected variable name");
        name = nameToken.lexeme;
        bindingStart = nameToken.span.start;
      }
      let typeAnnotation;
      if (this.match(":")) {
        typeAnnotation = this.parseType();
      }
      let initializer;
      if (this.match("=")) {
        initializer = this.parseExpression();
      }
      const bindingEnd = initializer?.span ?? typeAnnotation?.span ?? (pattern ? pattern.span : this.previous().span);
      bindings.push({
        name,
        pattern,
        typeAnnotation,
        initializer,
        span: { start: bindingStart, end: bindingEnd.end }
      });
    } while (this.match(","));
    if (consumeTerminator)
      this.consumeStatementTerminator();
    return {
      kind: "VarDecl",
      declarationKind,
      bindings,
      span: { start: keyword.span.start, end: this.previous().span.end }
    };
  }
  firstPatternName(pattern) {
    switch (pattern.kind) {
      case "NamePattern":
        return pattern.name;
      case "RestPattern":
        return this.firstPatternName(pattern.target);
      case "ArrayPattern":
        for (const element of pattern.elements) {
          if (!element)
            continue;
          const name = this.firstPatternName(element);
          if (name !== undefined)
            return name;
        }
        return;
      case "ObjectPattern":
        for (const property of pattern.properties) {
          const name = this.firstPatternName(property.target);
          if (name !== undefined)
            return name;
        }
        return;
    }
  }
  parseBindingPattern(allowDefault = true) {
    if (this.check("[")) {
      const open = this.advance();
      const elements = [];
      let restSeen = false;
      if (!this.check("]")) {
        while (true) {
          if (restSeen) {
            this.fail(this.current(), "Rest element must be the last element in an array pattern");
          }
          if (this.check(",")) {
            elements.push(null);
            this.advance();
            if (this.check("]"))
              break;
            continue;
          }
          if (this.check("...")) {
            const restToken = this.advance();
            const target = this.parseBindingPattern(false);
            const rest = {
              kind: "RestPattern",
              target,
              span: { start: restToken.span.start, end: target.span.end }
            };
            elements.push(rest);
            restSeen = true;
          } else {
            elements.push(this.parseBindingPattern());
          }
          if (!this.match(","))
            break;
          if (this.check("]"))
            break;
        }
      }
      const close = this.expect("]", "Expected ']' to close array pattern");
      const node = {
        kind: "ArrayPattern",
        elements,
        span: { start: open.span.start, end: close.span.end }
      };
      if (allowDefault && this.match("=")) {
        node.defaultValue = this.parseExpression();
        node.span = { start: open.span.start, end: node.defaultValue.span.end };
      }
      return node;
    }
    if (this.check("{")) {
      const open = this.advance();
      const properties = [];
      if (!this.check("}")) {
        while (true) {
          const keyToken = this.current();
          let key;
          if (this.isNameToken(keyToken)) {
            key = keyToken.lexeme;
            this.advance();
          } else if (keyToken.kind === "string") {
            key = this.plainStringValue(keyToken);
            this.advance();
          } else {
            this.fail(keyToken, "Expected a property name in object pattern");
          }
          let target;
          if (this.match(":")) {
            target = this.parseBindingPattern();
          } else {
            if (!this.isNameToken(keyToken)) {
              this.fail(keyToken, "Expected ':' after a string property name in object pattern");
            }
            const namePattern = {
              kind: "NamePattern",
              name: key,
              span: keyToken.span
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
          if (!this.match(","))
            break;
          if (this.check("}"))
            break;
        }
      }
      const close = this.expect("}", "Expected '}' to close object pattern");
      const node = {
        kind: "ObjectPattern",
        properties,
        span: { start: open.span.start, end: close.span.end }
      };
      if (allowDefault && this.match("=")) {
        node.defaultValue = this.parseExpression();
        node.span = { start: open.span.start, end: node.defaultValue.span.end };
      }
      return node;
    }
    const nameInfo = this.parseNameWithQuestion();
    const node = {
      kind: "NamePattern",
      name: nameInfo.name,
      span: nameInfo.span
    };
    if (this.match("=")) {
      node.defaultValue = this.parseExpression();
      node.span = { start: nameInfo.span.start, end: node.defaultValue.span.end };
    }
    return node;
  }
  parseJsCodeStatement() {
    const token = this.expect("jscode");
    return {
      kind: "JsCode",
      code: token.jscode ?? "",
      span: token.span
    };
  }
  parseThrowStatement() {
    const start = this.expect("throw");
    if (this.check(";") || this.check("}") || this.check("eof") || this.current().leadingNewline) {
      this.fail(start, "Expected an expression after 'throw'");
    }
    const value = this.parseExpression();
    this.consumeStatementTerminator();
    return {
      kind: "Throw",
      value,
      span: { start: start.span.start, end: this.previous().span.end }
    };
  }
  parseTryStatement() {
    const start = this.expect("try");
    const block = this.parseBlockStatement();
    let catchClause;
    let finallyBlock;
    if (this.check("catch")) {
      const catchToken = this.advance();
      let name;
      let nameSpan;
      if (this.match("(")) {
        if (!this.check(")")) {
          const nameToken = this.expect("identifier", "Expected catch parameter name");
          name = nameToken.lexeme;
          nameSpan = nameToken.span;
          if (this.match(":")) {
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
        span: { start: catchToken.span.start, end: catchBody.span.end }
      };
    }
    if (this.check("finally")) {
      this.advance();
      finallyBlock = this.parseBlockStatement();
    }
    if (!catchClause && !finallyBlock) {
      this.fail(start, "A 'try' statement requires a 'catch' or 'finally' clause");
    }
    const end = (finallyBlock ?? catchClause.body).span.end;
    return {
      kind: "Try",
      block,
      catchClause,
      finallyBlock,
      span: { start: start.span.start, end }
    };
  }
  parseAmbientDeclaration() {
    const declareToken = this.expectWord("declare");
    const keyword = this.current();
    if (keyword.kind !== "var" && keyword.kind !== "let" && keyword.kind !== "const") {
      this.fail(keyword, "Expected 'var', 'let', or 'const' after 'declare'");
    }
    this.advance();
    const declarationKind = keyword.kind === "var" ? "var" : "const";
    const bindings = [];
    do {
      const nameToken = this.expect("identifier", "Expected ambient variable name");
      let typeAnnotation;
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
          end: typeAnnotation?.span.end ?? nameToken.span.end
        }
      });
    } while (this.match(","));
    this.consumeStatementTerminator();
    return {
      kind: "AmbientDeclaration",
      declarationKind,
      bindings,
      span: { start: declareToken.span.start, end: this.previous().span.end }
    };
  }
  parseType() {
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
        span: { start: type.span.start, end: close.span.end }
      };
    }
    for (let i = 0;i < prefixArrays; i++) {
      type = {
        kind: "ArrayType",
        elementType: type,
        span: type.span
      };
    }
    return type;
  }
  matchingParenIndex(startIndex) {
    let depth = 0;
    for (let i = startIndex;i < this.tokens.length; i++) {
      const kind = this.tokens[i].kind;
      if (kind === "(")
        depth++;
      else if (kind === ")") {
        depth--;
        if (depth === 0)
          return i;
      } else if (kind === "eof")
        return null;
    }
    return null;
  }
  parseTypeBase() {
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
        const params = [];
        if (!this.check(")")) {
          while (true) {
            params.push(this.parseType());
            if (!this.match(","))
              break;
            if (this.check(")"))
              break;
          }
        }
        this.expect(")", "Expected ')' after function type parameters");
        this.expect("=>", "Expected '=>' in function type");
        const returnType = this.parseType();
        return {
          kind: "FunctionType",
          params,
          returnType,
          span: { start: open.span.start, end: returnType.span.end }
        };
      }
      this.advance();
      const inner = this.parseType();
      this.expect(")", "Expected ')' after type");
      return inner;
    }
    if (this.check("[")) {
      this.fail(this.current(), "Expected ']' in array type");
    }
    if (this.current().kind === "identifier" && this.current().lexeme === "Array" && (this.peek().kind === "<" || this.peek().kind === "." && this.peek(2).kind === "<")) {
      const arrayToken = this.advance();
      this.match(".");
      this.expect("<", "Expected '<' after 'Array'");
      const elementType = this.parseType();
      const close = this.consumeClosingAngle();
      return {
        kind: "ArrayType",
        elementType,
        span: { start: arrayToken.span.start, end: close.span.end }
      };
    }
    const token = this.check("void") ? this.advance() : this.expect("identifier", "Expected a type name");
    return {
      kind: "NamedType",
      name: token.lexeme,
      span: token.span
    };
  }
  consumeClosingAngle() {
    if (this.check(">"))
      return this.advance();
    if (this.check(">>")) {
      const token = this.advance();
      const start = token.span.start;
      const secondStart = {
        offset: start.offset + 1,
        line: start.line,
        column: start.column + 1
      };
      const first = {
        kind: ">",
        lexeme: ">",
        span: { start, end: secondStart },
        leadingNewline: token.leadingNewline
      };
      const second = {
        kind: ">",
        lexeme: ">",
        span: { start: secondStart, end: token.span.end },
        leadingNewline: false
      };
      this.tokens.splice(this.pos, 0, first, second);
      this.advance();
      return first;
    }
    this.fail(this.current(), "Expected '>' to close type argument list");
  }
  parseObjectType() {
    const open = this.expect("{");
    const fields = [];
    if (!this.check("}")) {
      while (true) {
        const keyToken = this.current();
        let name;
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
          span: { start: keyToken.span.start, end: type.span.end }
        });
        if (!this.match(","))
          break;
        if (this.check("}"))
          break;
      }
    }
    const close = this.expect("}", "Expected '}' to close object type");
    return {
      kind: "ObjectType",
      fields,
      span: { start: open.span.start, end: close.span.end }
    };
  }
  plainStringValue(token) {
    const parts = token.string?.parts ?? [];
    if (parts.some((part) => part.kind !== "text")) {
      this.fail(token, "Interpolated strings are not allowed as object property names");
    }
    return parts.map((part) => part.kind === "text" ? part.value : "").join("");
  }
  parseParameterList(allowProperties) {
    this.expect("(", "Expected '(' before parameter list");
    const params = [];
    if (!this.check(")")) {
      while (true) {
        let propertyKind;
        let startToken = this.current();
        if (allowProperties && (this.check("var") || this.check("let") || this.check("const"))) {
          startToken = this.advance();
          propertyKind = startToken.kind === "var" ? "var" : "const";
        }
        const paramName = this.expect("identifier", "Expected parameter name");
        let typeAnnotation;
        if (this.match(":")) {
          typeAnnotation = this.parseType();
        }
        let defaultValue;
        if (this.match("=")) {
          defaultValue = this.parseExpression();
        }
        const paramEnd = defaultValue?.span ?? typeAnnotation?.span ?? paramName.span;
        params.push({
          name: paramName.lexeme,
          typeAnnotation,
          defaultValue,
          propertyKind,
          span: { start: startToken.span.start, end: paramEnd.end }
        });
        if (!this.match(","))
          break;
        if (this.check(")"))
          break;
      }
    }
    this.expect(")", "Expected ')' after parameters");
    return params;
  }
  parseFunctionDeclaration() {
    if (!this.isFunctionKeyword(this.current())) {
      this.fail(this.current(), "Expected 'function', 'fn', or 'def'");
    }
    const start = this.advance();
    const nameToken = this.expect("identifier", "Expected function name");
    const params = this.parseParameterList(false);
    let returnType;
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
      span: { start: start.span.start, end: body.span.end }
    };
  }
  parseFunctionExpression() {
    if (!this.isFunctionKeyword(this.current())) {
      this.fail(this.current(), "Expected 'function', 'fn', or 'def'");
    }
    const start = this.advance();
    const params = this.parseParameterList(false);
    let returnType;
    if (this.match(":")) {
      returnType = this.parseType();
    }
    const body = this.parseBlockStatement();
    return {
      kind: "FunctionExpression",
      params,
      returnType,
      body,
      span: { start: start.span.start, end: body.span.end }
    };
  }
  parseNameWithQuestion() {
    const token = this.isNameToken(this.current()) ? this.advance() : this.expect("identifier", "Expected name");
    let name = token.lexeme;
    let end = token.span.end;
    const next = this.current();
    if (next.kind === "?" && !next.leadingNewline && next.span.start.offset === end.offset) {
      const question = this.advance();
      name += "?";
      end = question.span.end;
    }
    return { name, span: { start: token.span.start, end } };
  }
  parseClassDeclaration() {
    const start = this.expect("class");
    const nameToken = this.expect("identifier", "Expected class name");
    let superClass;
    let superClassSpan;
    if (this.match("extends")) {
      const superToken = this.expect("identifier", "Expected superclass name after 'extends'");
      superClass = superToken.lexeme;
      superClassSpan = superToken.span;
    }
    this.expect("{", "Expected '{' after class name");
    const members = [];
    while (!this.check("}") && !this.check("eof")) {
      if (this.match(";"))
        continue;
      members.push(this.parseClassMember(nameToken.lexeme));
    }
    const close = this.expect("}", "Expected '}' to close class body");
    return {
      kind: "ClassDeclaration",
      name: nameToken.lexeme,
      superClass,
      superClassSpan,
      members,
      span: { start: start.span.start, end: close.span.end }
    };
  }
  isVisibilityKeyword(kind) {
    return kind === "public" || kind === "private" || kind === "protected" || kind === "internal";
  }
  parseClassMember(className) {
    let token = this.current();
    let visibility;
    let visibilityToken;
    let isStatic = false;
    let staticToken;
    for (let i = 0;i < 2; i++) {
      if (!visibility && this.isVisibilityKeyword(this.current().kind)) {
        visibilityToken = this.advance();
        visibility = visibilityToken.kind;
        token = this.current();
        continue;
      }
      if (!isStatic && this.current().kind === "static") {
        staticToken = this.advance();
        isStatic = true;
        token = this.current();
        continue;
      }
      break;
    }
    const startToken = visibilityToken ?? staticToken;
    if (token.kind === "var" || token.kind === "let" || token.kind === "const") {
      const field = this.parseFieldDeclaration();
      if (isStatic)
        field.static = true;
      if (visibility)
        field.visibility = visibility;
      if (startToken)
        field.span = { start: startToken.span.start, end: field.span.end };
      return field;
    }
    if (this.isFunctionKeyword(token)) {
      const start = this.advance();
      const nameInfo = this.parseNameWithQuestion();
      if (nameInfo.name === className) {
        if (isStatic) {
          this.fail(staticToken, "A constructor cannot be 'static'");
        }
        const ctor = this.parseConstructorRest(start.span.start, start.span);
        if (visibility)
          ctor.visibility = visibility;
        if (startToken)
          ctor.span = { start: startToken.span.start, end: ctor.span.end };
        return ctor;
      }
      const params = this.parseParameterList(false);
      let returnType;
      if (this.match(":"))
        returnType = this.parseType();
      const body = this.parseBlockStatement();
      const method = {
        kind: "MethodDeclaration",
        name: nameInfo.name,
        params,
        returnType,
        body,
        span: {
          start: startToken?.span.start ?? start.span.start,
          end: body.span.end
        }
      };
      if (isStatic)
        method.static = true;
      if (visibility)
        method.visibility = visibility;
      return method;
    }
    if (token.kind === "identifier" && token.lexeme === "constructor") {
      if (isStatic)
        this.fail(staticToken, "A constructor cannot be 'static'");
      const start = this.advance();
      const ctor = this.parseConstructorRest(start.span.start, start.span);
      if (visibility)
        ctor.visibility = visibility;
      if (startToken)
        ctor.span = { start: startToken.span.start, end: ctor.span.end };
      return ctor;
    }
    if (isStatic) {
      this.fail(token, `Expected a field or method after 'static', but found ${describeToken(token)}`);
    }
    if (visibility) {
      this.fail(token, `Expected a field, method, or constructor after '${visibility}', but found ${describeToken(token)}`);
    }
    if (UNSUPPORTED_DECLARATION_KEYWORDS.has(token.kind)) {
      this.fail(token, `'${token.lexeme}' class members are not supported in Phase 2`);
    }
    this.fail(token, `Expected a field, method, or constructor, but found ${describeToken(token)}`);
  }
  parseConstructorRest(start, _startSpan) {
    const params = this.parseParameterList(true);
    let returnType;
    if (this.match(":"))
      returnType = this.parseType();
    const body = this.parseBlockStatement();
    return {
      kind: "ConstructorDeclaration",
      params,
      returnType,
      body,
      span: { start, end: body.span.end }
    };
  }
  parseFieldDeclaration() {
    const keyword = this.advance();
    const declarationKind = keyword.kind === "var" ? "var" : "const";
    const nameInfo = this.parseNameWithQuestion();
    let typeAnnotation;
    if (this.match(":"))
      typeAnnotation = this.parseType();
    let initializer;
    if (this.match("="))
      initializer = this.parseExpression();
    this.consumeStatementTerminator();
    return {
      kind: "FieldDeclaration",
      name: nameInfo.name,
      declarationKind,
      typeAnnotation,
      initializer,
      span: { start: keyword.span.start, end: this.previous().span.end }
    };
  }
  parseIfStatement(unless) {
    const startToken = unless ? this.expect("unless") : this.expect("if");
    return this.parseIfRest(startToken, unless);
  }
  parseElsifStatement() {
    const startToken = this.expect("elsif");
    return this.parseIfRest(startToken, false);
  }
  parseIfRest(startToken, unless) {
    let test = this.parseCondition();
    if (unless)
      test = this.negate(test);
    const consequent = this.parseStatementBody();
    let alternate;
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
        end: (alternate ?? consequent).span.end
      }
    };
  }
  negate(expression) {
    return {
      kind: "UnaryExpression",
      operator: "!",
      operand: expression,
      span: expression.span
    };
  }
  parseCondition() {
    if (this.match("(")) {
      const expression = this.parseExpression();
      this.expect(")", "Expected ')' after condition");
      return expression;
    }
    return this.parseExpression();
  }
  parseWhileStatement() {
    const start = this.expect("while");
    const test = this.parseCondition();
    const body = this.parseStatementBody();
    return {
      kind: "While",
      test,
      body,
      span: { start: start.span.start, end: body.span.end }
    };
  }
  parseForStatement() {
    const start = this.expect("for");
    this.expect("(", "Expected '(' after 'for'");
    let declarationKind;
    if (this.check("const") || this.check("let") || this.check("var")) {
      const kw = this.advance();
      declarationKind = kw.kind === "var" ? "var" : "const";
    }
    const variableToken = this.expect("identifier", "Expected loop variable name");
    let variableTypeAnnotation;
    if (this.match(":"))
      variableTypeAnnotation = this.parseType();
    const isOf = this.check("of") || this.current().kind === "identifier" && this.current().lexeme === "of";
    if (isOf) {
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
        span: { start: start.span.start, end: body.span.end }
      };
    }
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
      span: { start: start.span.start, end: body.span.end }
    };
  }
  parseBreakContinueOrPostfix() {
    const token = this.advance();
    const statement = token.kind === "break" ? { kind: "Break", span: token.span } : { kind: "Continue", span: token.span };
    return this.parsePostfixModifiers(statement);
  }
  parseReturnOrPostfix() {
    const start = this.expect("return");
    let value;
    if (!this.check(";") && !this.check("}") && !this.check("eof") && !this.check("else") && !this.check("if") && !this.check("unless") && !this.current().leadingNewline) {
      value = this.parseExpression();
    }
    const statement = {
      kind: "Return",
      value,
      span: { start: start.span.start, end: value?.span.end ?? start.span.end }
    };
    return this.parsePostfixModifiers(statement);
  }
  parsePostfixModifiers(statement) {
    let result = statement;
    while (!this.current().leadingNewline && (this.check("if") || this.check("unless"))) {
      const keyword = this.advance();
      let test = this.parseExpression();
      if (keyword.kind === "unless")
        test = this.negate(test);
      const consequent = this.syntheticBlock(result);
      result = {
        kind: "If",
        test,
        consequent,
        span: { start: result.span.start, end: test.span.end }
      };
    }
    this.consumeStatementTerminator();
    return result;
  }
  parseExpressionOrAssignmentOrPostfix() {
    const statement = this.parseExpressionOrAssignmentCore();
    return this.parsePostfixModifiers(statement);
  }
  parseExpressionOrAssignmentCore() {
    const expr = this.parseExpression();
    const token = this.current();
    if (ASSIGNMENT_OPERATORS.has(token.kind)) {
      if (expr.kind !== "Identifier" && expr.kind !== "MemberExpression" && expr.kind !== "IndexExpression" || (expr.kind === "MemberExpression" || expr.kind === "IndexExpression") && expr.optional) {
        this.fail(token, "Invalid assignment target");
      }
      this.advance();
      const value = this.parseExpression();
      return {
        kind: "Assignment",
        target: expr,
        operator: token.kind,
        value,
        span: { start: expr.span.start, end: value.span.end }
      };
    }
    if (UNSUPPORTED_ASSIGNMENT_OPERATORS.has(token.kind)) {
      this.fail(token, `Assignment operator '${token.lexeme}' is not supported in Phase 2`);
    }
    return {
      kind: "ExpressionStatement",
      expression: expr,
      span: expr.span
    };
  }
  consumeStatementTerminator() {
    if (this.match(";"))
      return;
    const token = this.current();
    if (token.kind === "}" || token.kind === "eof" || token.kind === "else" || token.leadingNewline) {
      return;
    }
    this.fail(token, `Expected ';' or a line break after statement, but found ${describeToken(token)}`);
  }
  parseExpression() {
    return this.parseConditional();
  }
  parseConditional() {
    const test = this.parseNullishCoalescing();
    if (!this.match("?"))
      return test;
    const consequent = this.parseExpression();
    this.expect(":", "Expected ':' in conditional expression");
    const alternate = this.parseExpression();
    return {
      kind: "ConditionalExpression",
      test,
      consequent,
      alternate,
      span: { start: test.span.start, end: alternate.span.end }
    };
  }
  parseNullishCoalescing() {
    let left = this.parseRange();
    while (this.check("??")) {
      this.advance();
      const right = this.parseRange();
      left = {
        kind: "BinaryExpression",
        operator: "??",
        left,
        right,
        span: { start: left.span.start, end: right.span.end }
      };
    }
    return left;
  }
  parseRange() {
    const start = this.parseLogicalOr();
    if (!this.check("..") && !this.check("..."))
      return start;
    const operator = this.advance();
    const end = this.parseLogicalOr();
    const node = {
      kind: "RangeExpression",
      start,
      end,
      inclusive: operator.kind === "..",
      span: { start: start.span.start, end: end.span.end }
    };
    return node;
  }
  parseBinaryLevel(operators, next) {
    let left = next();
    while (operators.has(this.current().kind)) {
      const operator = this.advance();
      const right = next();
      left = {
        kind: "BinaryExpression",
        operator: operator.kind,
        left,
        right,
        span: { start: left.span.start, end: right.span.end }
      };
    }
    return left;
  }
  parseLogicalOr() {
    return this.parseBinaryLevel(new Set(["||"]), () => this.parseLogicalAnd());
  }
  parseLogicalAnd() {
    return this.parseBinaryLevel(new Set(["&&"]), () => this.parseBitwiseOr());
  }
  parseBitwiseOr() {
    return this.parseBinaryLevel(new Set(["|"]), () => this.parseBitwiseXor());
  }
  parseBitwiseXor() {
    return this.parseBinaryLevel(new Set(["^"]), () => this.parseBitwiseAnd());
  }
  parseBitwiseAnd() {
    return this.parseBinaryLevel(new Set(["&"]), () => this.parseEquality());
  }
  parseEquality() {
    return this.parseBinaryLevel(new Set(["==", "!=", "===", "!=="]), () => this.parseRelational());
  }
  parseRelational() {
    let left = this.parseShift();
    while (this.check("<") || this.check("<=") || this.check(">") || this.check(">=") || this.check("instanceof")) {
      const op = this.advance();
      if (op.kind === "instanceof") {
        const right = this.expect("identifier", "Expected class name after 'instanceof'");
        left = {
          kind: "InstanceofExpression",
          left,
          right: right.lexeme,
          rightSpan: right.span,
          span: { start: left.span.start, end: right.span.end }
        };
        continue;
      }
      const right = this.parseShift();
      left = {
        kind: "BinaryExpression",
        operator: op.kind,
        left,
        right,
        span: { start: left.span.start, end: right.span.end }
      };
    }
    return left;
  }
  parseShift() {
    return this.parseBinaryLevel(new Set(["<<", ">>"]), () => this.parseAdditive());
  }
  parseAdditive() {
    return this.parseBinaryLevel(new Set(["+", "-"]), () => this.parseMultiplicative());
  }
  parseMultiplicative() {
    return this.parseBinaryLevel(new Set(["*", "/", "%"]), () => this.parseUnary());
  }
  parseUnary() {
    const token = this.current();
    if (token.kind === "+" || token.kind === "-" || token.kind === "!" || token.kind === "~") {
      this.advance();
      const operand = this.parseUnary();
      const node = {
        kind: "UnaryExpression",
        operator: token.kind,
        operand,
        span: { start: token.span.start, end: operand.span.end }
      };
      return node;
    }
    if (token.kind === "typeof") {
      const start = this.advance();
      const argument = this.parseUnary();
      return {
        kind: "TypeofExpression",
        argument,
        span: { start: start.span.start, end: argument.span.end }
      };
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let expr = this.parsePrimary();
    while (true) {
      if (this.check("(") && !this.current().leadingNewline) {
        const { args, close } = this.parseArgumentList();
        const call = {
          kind: "CallExpression",
          callee: expr,
          args,
          span: { start: expr.span.start, end: close.span.end }
        };
        expr = call;
        continue;
      }
      if (this.check("?.")) {
        this.advance();
        if (this.check("(")) {
          const { args, close } = this.parseArgumentList();
          const call = {
            kind: "CallExpression",
            callee: expr,
            args,
            optional: true,
            span: { start: expr.span.start, end: close.span.end }
          };
          expr = call;
          continue;
        }
        if (this.match("[")) {
          const index = this.parseExpression();
          const close = this.expect("]", "Expected ']' after index expression");
          const indexed = {
            kind: "IndexExpression",
            object: expr,
            index,
            optional: true,
            span: { start: expr.span.start, end: close.span.end }
          };
          expr = indexed;
          continue;
        }
        const propertyInfo = this.parseNameWithQuestion();
        const member = {
          kind: "MemberExpression",
          object: expr,
          property: propertyInfo.name,
          propertySpan: propertyInfo.span,
          optional: true,
          span: { start: expr.span.start, end: propertyInfo.span.end }
        };
        expr = member;
        continue;
      }
      if (this.match(".")) {
        const propertyInfo = this.parseNameWithQuestion();
        const member = {
          kind: "MemberExpression",
          object: expr,
          property: propertyInfo.name,
          propertySpan: propertyInfo.span,
          span: { start: expr.span.start, end: propertyInfo.span.end }
        };
        expr = member;
        continue;
      }
      if (this.match("[")) {
        const index = this.parseExpression();
        const close = this.expect("]", "Expected ']' after index expression");
        const indexed = {
          kind: "IndexExpression",
          object: expr,
          index,
          span: { start: expr.span.start, end: close.span.end }
        };
        expr = indexed;
        continue;
      }
      break;
    }
    return expr;
  }
  parseArgumentList() {
    this.expect("(");
    const args = [];
    if (!this.check(")")) {
      while (true) {
        args.push(this.parseExpression());
        if (!this.match(","))
          break;
        if (this.check(")"))
          break;
      }
    }
    const close = this.expect(")", "Expected ')' after arguments");
    return { args, close };
  }
  isArrowStart() {
    if (this.current().kind === "identifier" && this.peek().kind === "=>") {
      return true;
    }
    if (!this.check("("))
      return false;
    const closeIndex = this.matchingParenIndex(this.pos);
    if (closeIndex === null)
      return false;
    const after = this.tokens[closeIndex + 1];
    return after?.kind === "=>" || after?.kind === ":";
  }
  parseArrowFunction() {
    const start = this.current().span.start;
    let params;
    if (this.current().kind === "identifier") {
      const nameToken = this.advance();
      params = [
        {
          name: nameToken.lexeme,
          span: nameToken.span
        }
      ];
    } else {
      params = this.parseParameterList(false);
    }
    let returnType;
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
        span: { start, end: body.span.end }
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
        span: expressionBody.span
      },
      expressionBody,
      span: { start, end: expressionBody.span.end }
    };
  }
  parsePrimary() {
    const token = this.current();
    if (this.isArrowStart()) {
      return this.parseArrowFunction();
    }
    if (token.kind === "number") {
      this.advance();
      const numeric = token.numeric;
      const node = {
        kind: "NumberLiteral",
        raw: token.lexeme,
        value: Number(token.lexeme),
        isFloat: numeric?.isFloat ?? false,
        isHex: numeric?.isHex ?? false,
        span: token.span
      };
      return node;
    }
    if (token.kind === "string") {
      return this.parseStringToken(token);
    }
    if (token.kind === "true" || token.kind === "false") {
      this.advance();
      return {
        kind: "BooleanLiteral",
        value: token.kind === "true",
        span: token.span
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
    if (token.kind === "identifier") {
      this.advance();
      const identifier = {
        kind: "Identifier",
        name: token.lexeme,
        span: token.span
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
  parseArrayLiteral() {
    const open = this.expect("[");
    const elements = [];
    if (!this.check("]")) {
      while (true) {
        elements.push(this.parseExpression());
        if (!this.match(","))
          break;
        if (this.check("]"))
          break;
      }
    }
    const close = this.expect("]", "Expected ']' to close array literal");
    return {
      kind: "ArrayLiteral",
      elements,
      span: { start: open.span.start, end: close.span.end }
    };
  }
  parseObjectLiteral() {
    const open = this.expect("{");
    const properties = [];
    if (!this.check("}")) {
      while (true) {
        const keyToken = this.current();
        let key;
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
          span: { start: keyToken.span.start, end: value.span.end }
        });
        if (!this.match(","))
          break;
        if (this.check("}"))
          break;
      }
    }
    const close = this.expect("}", "Expected '}' to close object literal");
    return {
      kind: "ObjectLiteral",
      properties,
      span: { start: open.span.start, end: close.span.end }
    };
  }
  parseNewExpression() {
    const start = this.expect("new");
    const callee = this.expect("identifier", "Expected class name after 'new'");
    let args = [];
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
        span: callee.span
      },
      args,
      span: { start: start.span.start, end }
    };
  }
  parseStringToken(token) {
    this.advance();
    const rawParts = token.string?.parts ?? [];
    const parts = [];
    let hasExpression = false;
    for (const part of rawParts) {
      if (part.kind === "text") {
        parts.push({ kind: "text", value: part.value });
      } else {
        hasExpression = true;
        parts.push({
          kind: "expr",
          expression: this.parseInterpolationExpression(part.source, part.start)
        });
      }
    }
    if (!hasExpression) {
      const value = parts.map((part) => part.kind === "text" ? part.value : "").join("");
      const literal = {
        kind: "StringLiteral",
        value,
        span: token.span
      };
      return literal;
    }
    return {
      kind: "InterpolatedString",
      parts,
      span: token.span
    };
  }
  parseInterpolationExpression(source, start) {
    const tokens = tokenize(source, { file: this.file, start });
    const subParser = new Parser(tokens, this.file);
    const expression = subParser.parseExpression();
    if (!subParser.check("eof")) {
      subParser.fail(subParser.current(), `Unexpected token ${describeToken(subParser.current())} in string interpolation`);
    }
    return expression;
  }
}
function parse(tokens, file = "<input>") {
  return new Parser(tokens, file).parseProgram();
}

// src/modules.ts
function hasModuleExtension(path) {
  return path.endsWith(".trag") || path.endsWith(".tragscript");
}
function stripModuleExtension(path) {
  if (path.endsWith(".tragscript")) {
    return path.slice(0, -".tragscript".length);
  }
  if (path.endsWith(".trag")) {
    return path.slice(0, -".trag".length);
  }
  return;
}
function createFileSystemModuleHost(cache = new Map) {
  return {
    readFile(path) {
      const cached = cache.get(path);
      if (cached !== undefined)
        return cached;
      try {
        const source = readFileSync(path, "utf8");
        cache.set(path, source);
        return source;
      } catch {
        return;
      }
    }
  };
}
function isPlaceholderFileName(fileName) {
  return /^<.*>$/.test(fileName);
}
function compileModuleGraph(source, fileName, options = {}) {
  const host = options.moduleHost ?? createFileSystemModuleHost();
  const placeholder = isPlaceholderFileName(fileName);
  const entryId = placeholder ? fileName : resolve(fileName);
  const entryDir = placeholder ? process.cwd() : dirname(entryId);
  const cache = new Map;
  const visiting = [];
  const displayForCycle = (id) => {
    if (placeholder && id === entryId)
      return basename(fileName) || fileName;
    const rel = relative(entryDir, id).split(sep).join("/");
    return rel === "" ? basename(id) : rel;
  };
  const failAt = (file, diag) => {
    throw new CompileError({ ...diag, file });
  };
  const load = (id, diagnosticName, providedSource) => {
    const cached = cache.get(id);
    if (cached)
      return cached;
    const moduleSource = providedSource ?? host.readFile(id);
    if (moduleSource === undefined) {
      failAt(diagnosticName, {
        line: 1,
        column: 1,
        message: `Cannot read module '${id}'`,
        phase: "type"
      });
    }
    const enrichError = (error) => {
      if (!(error instanceof CompileError))
        return error;
      return new CompileError(error.diagnostics.map((diagnostic) => diagnostic.file === diagnosticName ? attachSourceLine(diagnostic, moduleSource) : diagnostic));
    };
    const failHere = (diag) => {
      throw new CompileError(attachSourceLine({ ...diag, file: diagnosticName }, moduleSource));
    };
    let tokens;
    let ast;
    try {
      tokens = tokenize(moduleSource, { file: diagnosticName });
      ast = parse(tokens, diagnosticName);
    } catch (error) {
      throw enrichError(error);
    }
    visiting.push(id);
    const imports = new Map;
    for (const statement of ast.body) {
      if (statement.kind !== "ImportDeclaration")
        continue;
      const location = statement.specifierSpan.start;
      const isExternal = !statement.specifier.startsWith(".") && !statement.specifier.startsWith("/");
      if (isExternal) {
        imports.set(statement, { exports: new Map, classes: new Map, external: true });
        continue;
      }
      if (placeholder) {
        failHere({
          line: location.line,
          column: location.column,
          message: `Relative module import '${statement.specifier}' requires a source file name`,
          phase: "type"
        });
      }
      const targetId = resolve(dirname(id), statement.specifier);
      const cycleStart = visiting.indexOf(targetId);
      if (cycleStart !== -1) {
        const chain = [...visiting.slice(cycleStart), targetId].map(displayForCycle).join(" -> ");
        failHere({
          line: location.line,
          column: location.column,
          message: `Circular import detected: ${chain}`,
          phase: "type"
        });
      }
      const targetSource = host.readFile(targetId);
      if (targetSource === undefined) {
        failHere({
          line: location.line,
          column: location.column,
          message: `Cannot resolve module '${statement.specifier}' (looked for '${targetId}')`,
          phase: "type"
        });
      }
      const dependency = load(targetId, targetId, targetSource);
      imports.set(statement, dependency);
    }
    let info;
    let exports;
    let classes;
    try {
      const checked = checkModule(ast, diagnosticName, imports);
      info = checked.info;
      exports = checked.exports;
      classes = checked.classes;
    } catch (error) {
      throw enrichError(error);
    } finally {
      visiting.pop();
    }
    const result = {
      code: generate(ast, info),
      ast,
      info,
      exports,
      classes
    };
    cache.set(id, result);
    return result;
  };
  return load(entryId, fileName, source);
}

// src/compiler.ts
function compile(source, options = {}) {
  const fileName = options.fileName ?? "<input>";
  const result = compileModuleGraph(source, fileName, {
    moduleHost: options.moduleHost
  });
  return { code: result.code, ast: result.ast, info: result.info };
}

// src/build.ts
class BuildError extends Error {
  constructor(message) {
    super(message);
    this.name = "BuildError";
  }
}
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}
function loadBuildConfig(cwd) {
  const configPath = join(cwd, "trag.config.json");
  if (!existsSync(configPath))
    return {};
  let parsed;
  try {
    parsed = JSON.parse(readFileSync2(configPath, "utf8"));
  } catch (error) {
    throw new BuildError(`cannot parse '${configPath}': ${messageOf(error)}`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new BuildError(`invalid config '${configPath}': expected a JSON object`);
  }
  const record = parsed;
  const config = {};
  if (record.inputDir !== undefined) {
    if (typeof record.inputDir !== "string" || record.inputDir.length === 0) {
      throw new BuildError(`invalid config '${configPath}': 'inputDir' must be a non-empty string`);
    }
    config.inputDir = record.inputDir;
  }
  if (record.outputDir !== undefined) {
    if (typeof record.outputDir !== "string" || record.outputDir.length === 0) {
      throw new BuildError(`invalid config '${configPath}': 'outputDir' must be a non-empty string`);
    }
    config.outputDir = record.outputDir;
  }
  if (record.exclude !== undefined) {
    if (!Array.isArray(record.exclude) || record.exclude.some((entry) => typeof entry !== "string")) {
      throw new BuildError(`invalid config '${configPath}': 'exclude' must be an array of strings`);
    }
    config.exclude = record.exclude;
  }
  return config;
}
function resolveBuildSettings(cwd, inputArg) {
  const config = loadBuildConfig(cwd);
  let inputDir;
  if (inputArg !== undefined) {
    inputDir = resolve2(cwd, inputArg);
  } else if (config.inputDir !== undefined) {
    inputDir = resolve2(cwd, config.inputDir);
  } else {
    const defaultAssetsDir = join(cwd, "assets", "trag");
    inputDir = existsSync(defaultAssetsDir) ? defaultAssetsDir : cwd;
  }
  const outputDir = config.outputDir !== undefined ? resolve2(cwd, config.outputDir) : undefined;
  return {
    cwd,
    inputDir,
    outputDir,
    exclude: config.exclude ?? []
  };
}
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function globToRegExp(pattern) {
  let source = "";
  for (let i = 0;i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        i++;
        if (pattern[i + 1] === "/") {
          i++;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += escapeRegExp(ch);
    }
  }
  return new RegExp(`^${source}$`);
}
function normalizePattern(pattern) {
  let normalized = pattern.replace(/\\/g, "/").trim();
  while (normalized.startsWith("./"))
    normalized = normalized.slice(2);
  while (normalized.length > 1 && normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}
function isExcluded(relativePath, patterns) {
  const normalizedPath = relativePath.split(sep2).join("/").replace(/^\.\//, "");
  if (normalizedPath.length === 0)
    return false;
  for (const rawPattern of patterns) {
    const pattern = normalizePattern(rawPattern);
    if (pattern.length === 0)
      continue;
    if (/[*?[]/.test(pattern)) {
      if (globToRegExp(pattern).test(normalizedPath))
        return true;
      if (normalizedPath.endsWith("/") && globToRegExp(pattern).test(normalizedPath.slice(0, -1))) {
        return true;
      }
      continue;
    }
    if (pattern.includes("/")) {
      if (normalizedPath === pattern)
        return true;
      if (normalizedPath.startsWith(`${pattern}/`))
        return true;
      if (normalizedPath.endsWith("/") && normalizedPath.slice(0, -1) === pattern) {
        return true;
      }
    } else if (normalizedPath.split("/").includes(pattern)) {
      return true;
    }
  }
  return false;
}
function collectTragFiles(inputDir, exclude, outputDir) {
  const files = [];
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      const relPath = relative2(inputDir, fullPath).split(sep2).join("/");
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git")
          continue;
        if (outputDir !== undefined && resolve2(fullPath) === resolve2(outputDir)) {
          continue;
        }
        if (isExcluded(relPath, exclude) || isExcluded(`${relPath}/`, exclude)) {
          continue;
        }
        walk(fullPath);
        continue;
      }
      if (!entry.isFile())
        continue;
      if (!hasModuleExtension(entry.name))
        continue;
      if (isExcluded(relPath, exclude))
        continue;
      files.push(fullPath);
    }
  };
  walk(inputDir);
  return files;
}
function outputPathFor(filePath, inputDir, outputDir) {
  if (outputDir === undefined) {
    return `${stripModuleExtension(filePath) ?? filePath}.js`;
  }
  const relativePath = relative2(inputDir, filePath);
  const relJs = `${stripModuleExtension(relativePath) ?? relativePath}.js`;
  return join(outputDir, relJs);
}
function buildProject(options) {
  const settings = resolveBuildSettings(options.cwd, options.inputArg);
  if (!existsSync(settings.inputDir)) {
    throw new BuildError(`cannot read directory '${settings.inputDir}': no such file or directory`);
  }
  let isDirectory = false;
  try {
    isDirectory = statSync(settings.inputDir).isDirectory();
  } catch (error) {
    throw new BuildError(`cannot read directory '${settings.inputDir}': ${messageOf(error)}`);
  }
  if (!isDirectory) {
    throw new BuildError(`cannot read directory '${settings.inputDir}': not a directory`);
  }
  let files;
  try {
    files = collectTragFiles(settings.inputDir, settings.exclude, settings.outputDir);
  } catch (error) {
    throw new BuildError(`cannot read directory '${settings.inputDir}': ${messageOf(error)}`);
  }
  const compiled = [];
  const failed = [];
  const diagnostics = [];
  const seenDiagnostics = new Set;
  const addDiagnostic = (message) => {
    if (seenDiagnostics.has(message))
      return;
    seenDiagnostics.add(message);
    diagnostics.push(message);
  };
  for (const filePath of files) {
    let code;
    let sourceForFile = "";
    try {
      sourceForFile = readFileSync2(filePath, "utf8");
      code = compile(sourceForFile, { fileName: filePath }).code;
    } catch (error) {
      failed.push(filePath);
      if (error instanceof CompileError) {
        const enriched = error.diagnostics.map((diagnostic) => diagnostic.file === filePath ? attachSourceLine(diagnostic, sourceForFile) : diagnostic);
        addDiagnostic(enriched.map(formatDiagnostic).join(`
`));
      } else {
        addDiagnostic(`tragc: cannot compile '${filePath}': ${messageOf(error)}`);
      }
      continue;
    }
    const outputPath = outputPathFor(filePath, settings.inputDir, settings.outputDir);
    try {
      mkdirSync(dirname2(outputPath), { recursive: true });
      writeFileSync(outputPath, code, "utf8");
    } catch (error) {
      failed.push(filePath);
      addDiagnostic(`tragc: cannot write '${outputPath}': ${messageOf(error)}`);
      continue;
    }
    compiled.push(outputPath);
  }
  return { settings, compiled, failed, diagnostics };
}

// src/cli.ts
var VERSION = "0.4.0";
var USAGE = `Usage: tragc <input.trag|input.tragscript> [options]
       tragc build [dir] [--watch]

Options:
  -o, --output <file>  Write generated JavaScript to <file>
  --stdout             Write generated JavaScript to stdout
  --check              Type-check only; do not emit JavaScript
  -h, --help           Show this help
  -V, --version        Show version

Build options:
  [dir]                Input directory (default: ./assets/trag if present, otherwise .)
  -w, --watch          Rebuild .trag and .tragscript files when sources change
  trag.config.json     Optional inputDir, outputDir, and exclude settings
`;
function defaultOutputPath(input) {
  const stripped = stripModuleExtension(input);
  return stripped !== undefined ? `${stripped}.js` : `${input}.js`;
}
function writeDiagnostics(diagnostics, stderr) {
  for (const message of diagnostics) {
    stderr(message.endsWith(`
`) ? message : `${message}
`);
  }
}
function runBuildCommand(argv, stdout, stderr, cwd) {
  let inputArg;
  let watch = false;
  for (const arg of argv) {
    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
        return 0;
      case "-w":
      case "--watch":
        watch = true;
        break;
      default:
        if (arg.startsWith("-")) {
          stderr(`tragc: unknown option '${arg}'
${USAGE}`);
          return 1;
        }
        if (inputArg !== undefined) {
          stderr(`tragc: multiple build directories are not supported
${USAGE}`);
          return 1;
        }
        inputArg = arg;
        break;
    }
  }
  let initial;
  try {
    initial = buildProject({ cwd, inputArg });
  } catch (error) {
    if (error instanceof BuildError) {
      stderr(`tragc: ${error.message}
`);
      return 1;
    }
    throw error;
  }
  writeDiagnostics(initial.diagnostics, stderr);
  if (!watch)
    return initial.diagnostics.length > 0 ? 1 : 0;
  const inputDir = initial.settings.inputDir;
  stdout(`tragc: watching ${inputDir}
`);
  let timer;
  const scheduleRebuild = () => {
    if (timer !== undefined)
      clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      try {
        const result = buildProject({ cwd, inputArg });
        writeDiagnostics(result.diagnostics, stderr);
        if (result.diagnostics.length === 0) {
          stdout(`tragc: rebuilt ${result.compiled.length} file(s)
`);
        }
      } catch (error) {
        if (error instanceof BuildError) {
          stderr(`tragc: ${error.message}
`);
        } else {
          stderr(`tragc: ${error instanceof Error ? error.message : String(error)}
`);
        }
      }
    }, 50);
  };
  const watchCallback = (_event, filename) => {
    const name = filename === null ? "" : String(filename);
    if (name !== "" && !hasModuleExtension(name))
      return;
    scheduleRebuild();
  };
  try {
    fsWatch(inputDir, { recursive: true }, watchCallback);
  } catch {
    fsWatch(inputDir, watchCallback);
  }
  return 0;
}
function main(argv, io = {}) {
  const stdout = io.stdout ?? ((text) => process.stdout.write(text));
  const stderr = io.stderr ?? ((text) => process.stderr.write(text));
  const cwd = io.cwd ?? process.cwd();
  if (argv[0] === "build") {
    return runBuildCommand(argv.slice(1), stdout, stderr, cwd);
  }
  let input;
  let output;
  let toStdout = false;
  let checkOnly = false;
  for (let i = 0;i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "-h":
      case "--help":
        stdout(USAGE);
        return 0;
      case "-V":
      case "--version":
        stdout(`tragc ${VERSION}
`);
        return 0;
      case "-o":
      case "--output": {
        const next = argv[++i];
        if (!next) {
          stderr(`tragc: option '${arg}' requires a file path
`);
          return 1;
        }
        output = next;
        break;
      }
      case "--stdout":
        toStdout = true;
        break;
      case "--check":
        checkOnly = true;
        break;
      default:
        if (arg.startsWith("-")) {
          stderr(`tragc: unknown option '${arg}'
${USAGE}`);
          return 1;
        }
        if (input !== undefined) {
          stderr(`tragc: multiple input files are not supported
${USAGE}`);
          return 1;
        }
        input = arg;
        break;
    }
  }
  if (!input) {
    stderr(`tragc: missing input file
${USAGE}`);
    return 1;
  }
  if (toStdout && output) {
    stderr(`tragc: '--stdout' cannot be combined with '-o/--output'
`);
    return 1;
  }
  if (checkOnly && (toStdout || output)) {
    stderr(`tragc: '--check' cannot be combined with '-o/--output' or '--stdout'
`);
    return 1;
  }
  let source;
  try {
    source = readFileSync3(input, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`tragc: cannot read '${input}': ${message}
`);
    return 1;
  }
  let result;
  try {
    result = compile(source, { fileName: input });
  } catch (error) {
    if (error instanceof CompileError) {
      const enriched = error.diagnostics.map((diagnostic) => diagnostic.file === input ? attachSourceLine(diagnostic, source) : diagnostic);
      stderr(`${enriched.map(formatDiagnostic).join(`
`)}
`);
      return 1;
    }
    throw error;
  }
  if (checkOnly)
    return 0;
  if (toStdout) {
    stdout(result.code);
    return 0;
  }
  const outputPath = output ?? defaultOutputPath(input);
  try {
    mkdirSync2(dirname3(outputPath), { recursive: true });
    writeFileSync2(outputPath, result.code, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr(`tragc: cannot write '${outputPath}': ${message}
`);
    return 1;
  }
  return 0;
}
function isMainModule() {
  const meta = import.meta;
  if (typeof meta.main === "boolean")
    return meta.main;
  const entry = process.argv[1];
  if (entry === undefined)
    return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(entry) === realpathSync(selfPath);
  } catch {
    return resolve3(entry) === resolve3(selfPath);
  }
}
if (isMainModule()) {
  process.exitCode = main(process.argv.slice(2));
}
export {
  main
};
