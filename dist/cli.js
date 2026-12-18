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
function formatDiagnostic(diagnostic) {
  return `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}: error: ${diagnostic.message}`;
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
  "MouseEvent"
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
    default:
      return;
  }
}
function isStringAliasName(name) {
  return name === "downcase" || name === "upcase" || name === "include?" || name === "empty?";
}
function isArrayAliasName(name) {
  return name === "include?" || name === "empty?" || name === "join";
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
  if (statement.kind === "Return")
    return true;
  if (statement.kind === "Block")
    return blockDefinitelyReturns(statement);
  if (statement.kind === "If") {
    return statement.alternate !== undefined && blockDefinitelyReturns(statement.consequent) && blockDefinitelyReturns(statement.alternate);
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
  return name === "each" || name === "map" || name === "select";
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
            returnType: symbol.returnType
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
          this.addError(binding.span.start, `Module '${statement.specifier}' does not export '${binding.imported}'`);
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
        this.addError(location, `Unknown superclass '${superName}'`);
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
          if (info.fields.has(member.name)) {
            this.addError(member.span.start, `Duplicate field '${member.name}' in class '${info.name}'`);
            break;
          }
          if (info.methods.has(member.name)) {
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
          info.fields.set(member.name, {
            name: member.name,
            type,
            mutable: member.declarationKind === "var",
            declaration: member,
            owner: info
          });
          break;
        }
        case "MethodDeclaration": {
          if (info.methods.has(member.name)) {
            this.addError(member.span.start, `Duplicate method '${member.name}' in class '${info.name}'`);
            break;
          }
          if (info.fields.has(member.name)) {
            this.addError(member.span.start, `Class '${info.name}' already has a field named '${member.name}'`);
          }
          const params = this.prepareParameterTypes(member.params);
          let returnType = DYNAMIC;
          if (member.returnType) {
            returnType = this.resolveTypeNode(member.returnType, "return");
          }
          info.methods.set(member.name, {
            name: member.name,
            signature: {
              params,
              minArgs: this.minArgsOf(member.params),
              returnType
            },
            declaration: member,
            owner: info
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
              returnType: VOID
            },
            declaration: member,
            owner: info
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
              owner: info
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
    const field = info.fields.get(member.name);
    if (!field || field.declaration !== member) {
      if (member.initializer)
        this.checkValueExpression(member.initializer, scope);
      return;
    }
    this.thisStack.push({ classInfo: info, kind: "field" });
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
      returnType: VOID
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
    const method = info.methods.get(member.name);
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
    this.thisStack.push({ classInfo: info, kind: "method" });
    this.functionStack.push(context);
    this.checkBlockContents(member.body, paramResult.scope);
    this.functionStack.pop();
    this.thisStack.pop();
    this.loopDepth = savedLoopDepth;
    const finalReturnType = this.finalizeCallable(context, blockDefinitelyReturns(member.body), member.span, true);
    method.signature = {
      params: paramResult.types,
      minArgs: paramResult.minArgs,
      returnType: finalReturnType
    };
    if (info.base) {
      const baseMethod = this.findMethod(info.base, member.name);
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
        this.addError(node.span.start, `Unknown type '${node.name}'`);
        return ERROR_TYPE;
      }
    }
  }
  checkStatement(statement, scope) {
    switch (statement.kind) {
      case "VarDecl":
        this.checkVarDecl(statement, scope);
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
      if (minArgs === maxArgs) {
        this.addError(span.start, `${display} expects ${maxArgs} argument(s), but got ${args.length}`);
      } else {
        this.addError(span.start, `${display} expects ${minArgs} to ${maxArgs} argument(s), but got ${args.length}`);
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
      this.addError(callee.propertySpan.start, `Base class '${base.name}' has no method '${callee.property}'`);
      return ERROR_TYPE;
    }
    const functionValue = functionType(method.signature.params, method.signature.returnType, method.signature.minArgs);
    this.info.expressionTypes.set(callee, functionValue);
    return this.checkCallArguments(method.signature, expr.args, scope, `Method '${base.name}.${callee.property}'`, `'${base.name}.${callee.property}'`, expr.span);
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
      this.addError(callee.propertySpan.start, `Type 'String' has no method '${callee.property}'`);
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
      this.addError(callee.propertySpan.start, `Array has no method '${callee.property}'`);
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
        this.info.expressionTypes.set(callee, functionType([], field.type, 0));
        return this.checkMemberValueCall(field.type, expr, scope, `${receiverType.name}.${callee.property}`, callee.propertySpan);
      }
      const method = this.findMethod(info, callee.property);
      if (method) {
        this.info.expressionTypes.set(callee, functionType(method.signature.params, method.signature.returnType, method.signature.minArgs));
        return this.checkCallArguments(method.signature, expr.args, scope, `Method '${receiverType.name}.${callee.property}'`, `'${receiverType.name}.${callee.property}'`, expr.span);
      }
      this.checkUntypedArguments(expr.args, scope);
      this.addError(callee.propertySpan.start, `Class '${receiverType.name}' has no method '${callee.property}'`);
      return ERROR_TYPE;
    }
    if (receiverType.kind === "object") {
      const fieldType = receiverType.fields.get(callee.property);
      if (!fieldType) {
        this.checkUntypedArguments(expr.args, scope);
        this.addError(callee.propertySpan.start, `Property '${callee.property}' does not exist on type '${typeToString(receiverType)}'`);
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
        if (name === "include?") {
          if (argTypes.length !== 1) {
            this.addError(expr.span.start, `Ruby helper '.include?' expects 1 argument, but got ${argTypes.length}`);
          }
          return BOOL;
        }
        if (argTypes.length !== 0) {
          this.addError(expr.span.start, `Ruby helper '.${name}' expects 0 arguments, but got ${argTypes.length}`);
        }
        return name === "empty?" ? BOOL : STRING;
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
      this.addError(callee.propertySpan.start, `Module namespace '${namespace.name}' does not export '${callee.property}'`);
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
        returnType: exported.returnType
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
    switch (name) {
      case "downcase":
      case "upcase":
        return this.checkCallArguments({ params: [], minArgs: 0, returnType: STRING }, expr.args, scope, `String method '.${name}'`, `'.${name}'`, expr.span);
      case "empty?":
        return this.checkCallArguments({ params: [], minArgs: 0, returnType: BOOL }, expr.args, scope, "String method '.empty?'", "'.empty?'", expr.span);
      case "include?":
        return this.checkCallArguments({ params: [STRING], minArgs: 1, returnType: BOOL }, expr.args, scope, "String method '.include?'", "'.include?'", expr.span);
    }
  }
  checkArrayAliasCall(receiver, name, expr, scope) {
    this.info.callTargets.set(expr, { kind: "arrayAlias", name });
    switch (name) {
      case "include?":
        return this.checkCallArguments({ params: [receiver.element], minArgs: 1, returnType: BOOL }, expr.args, scope, "Array method '.include?'", "'.include?'", expr.span);
      case "empty?":
        return this.checkCallArguments({ params: [], minArgs: 0, returnType: BOOL }, expr.args, scope, "Array method '.empty?'", "'.empty?'", expr.span);
      case "join":
        return this.checkCallArguments({ params: [STRING], minArgs: 0, returnType: STRING }, expr.args, scope, "Array method '.join'", "'.join'", expr.span);
    }
  }
  checkArrayHelperCall(receiver, helper, expr, scope) {
    this.info.callTargets.set(expr, { kind: "arrayHelper", name: helper });
    const fallback = () => {
      if (helper === "each")
        return VOID;
      if (helper === "map")
        return arrayType(DYNAMIC);
      return receiver;
    };
    if (expr.args.length !== 1) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(expr.span.start, `Array helper '.${helper}' expects 1 argument, but got ${expr.args.length}`);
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
    if (helper === "each")
      return VOID;
    if (helper === "select") {
      if (callbackType.returnType.kind !== "error" && callbackType.returnType.kind !== "dynamic" && !(callbackType.returnType.kind === "primitive" && callbackType.returnType.name === "bool")) {
        this.addError(callbackArg.span.start, `Callback for '.select' must return 'bool', but returns '${typeToString(callbackType.returnType)}'`);
      }
      return receiver;
    }
    if (callbackType.returnType.kind === "void") {
      this.addError(callbackArg.span.start, "Callback for '.map' must return a value");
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
        this.checkUntypedArguments(expr.args, scope);
        this.addError(callee.span.start, `Cannot find function '${name}'`);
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
          returnType: symbol.returnType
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
          this.addError(expr.span.start, `Cannot find name '${expr.name}'`);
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
      case "CallExpression":
        return this.recordExpression(expr, this.checkCallExpression(expr, scope));
      case "NewExpression": {
        const symbol = scope.lookup(expr.callee.name);
        if (!symbol) {
          this.checkUntypedArguments(expr.args, scope);
          this.addError(expr.callee.span.start, `Cannot find class '${expr.callee.name}'`);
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
      this.addError(expr.propertySpan.start, `Module namespace '${namespace.name}' does not export '${expr.property}'`);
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
    }
    const objectTypeValue = this.checkValueExpression(expr.object, scope);
    if (objectTypeValue.kind === "error")
      return ERROR_TYPE;
    if (objectTypeValue.kind === "dynamic") {
      if (expr.property === "downcase" || expr.property === "upcase" || expr.property === "empty?") {
        this.info.memberTargets.set(expr, {
          kind: "stringAlias",
          name: expr.property
        });
        return expr.property === "empty?" ? BOOL : STRING;
      }
      return DYNAMIC;
    }
    if (objectTypeValue.kind === "object") {
      const fieldType = objectTypeValue.fields.get(expr.property);
      if (fieldType)
        return fieldType;
      this.addError(expr.propertySpan.start, `Property '${expr.property}' does not exist on type '${typeToString(objectTypeValue)}'`);
      return ERROR_TYPE;
    }
    if (objectTypeValue.kind === "instance") {
      const info = this.classes.get(objectTypeValue.id);
      if (!info)
        return ERROR_TYPE;
      const field = this.findField(info, expr.property);
      if (field)
        return field.type;
      const method = this.findMethod(info, expr.property);
      if (method) {
        this.addError(expr.propertySpan.start, `Method '${objectTypeValue.name}.${expr.property}' must be called`);
        return ERROR_TYPE;
      }
      this.addError(expr.propertySpan.start, `Class '${objectTypeValue.name}' has no member '${expr.property}'`);
      return ERROR_TYPE;
    }
    if (objectTypeValue.kind === "string") {
      if (expr.property === "downcase" || expr.property === "upcase" || expr.property === "empty?") {
        this.info.memberTargets.set(expr, {
          kind: "stringAlias",
          name: expr.property
        });
        return expr.property === "empty?" ? BOOL : STRING;
      }
      if (expr.property === "include?") {
        this.addError(expr.propertySpan.start, "Method 'String.include?' must be called");
        return ERROR_TYPE;
      }
      this.addError(expr.propertySpan.start, `Type 'String' has no property '${expr.property}'`);
      return ERROR_TYPE;
    }
    if (objectTypeValue.kind === "array") {
      if (expr.property === "length")
        return INT;
      if (expr.property === "empty?" || expr.property === "join") {
        this.info.memberTargets.set(expr, {
          kind: "arrayAlias",
          name: expr.property
        });
        return expr.property === "empty?" ? BOOL : STRING;
      }
      if (expr.property === "include?") {
        this.addError(expr.propertySpan.start, "Method 'Array.include?' must be called");
        return ERROR_TYPE;
      }
      if (isArrayHelperName(expr.property)) {
        this.addError(expr.propertySpan.start, `Collection helper '.${expr.property}' must be called`);
        return ERROR_TYPE;
      }
      this.addError(expr.propertySpan.start, `Property '${expr.property}' does not exist on type '${typeToString(objectTypeValue)}'`);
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
      this.addError(expr.index.span.start, `Property '${expr.index.value}' does not exist on type '${typeToString(objectTypeValue)}'`);
      return ERROR_TYPE;
    }
    this.addError(expr.span.start, `Type '${typeToString(objectTypeValue)}' cannot be indexed`);
    return ERROR_TYPE;
  }
  checkArrayLiteral(expr, scope, expected) {
    if (expected?.kind === "array") {
      for (const element of expr.elements) {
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
      const current = this.checkValueExpression(element, scope);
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
        this.addError(target.span.start, `Cannot find name '${target.name}'`);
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
      } else {
        immutableMessage = `Cannot assign to immutable binding '${target.name}'`;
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
          this.addError(target.propertySpan.start, `Property '${target.property}' does not exist on type '${typeToString(objectTypeValue)}'`);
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
          this.addError(target.propertySpan.start, `Class '${objectTypeValue.name}' has no assignable member '${target.property}'`);
          return { type: ERROR_TYPE, mutable: true, label };
        }
        this.info.expressionTypes.set(target, field.type);
        if (!field.mutable) {
          return {
            type: field.type,
            mutable: false,
            immutableMessage: `Cannot assign to immutable field '${field.owner.name}.${field.name}'`,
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
        this.addError(target.index.span.start, `Property '${target.index.value}' does not exist on type '${typeToString(objectTypeValue)}'`);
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
      case "*":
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
  LOGICAL_OR: 2,
  LOGICAL_AND: 3,
  BITWISE_OR: 4,
  BITWISE_XOR: 5,
  BITWISE_AND: 6,
  EQUALITY: 7,
  RELATIONAL: 8,
  SHIFT: 9,
  ADDITIVE: 10,
  MULTIPLICATIVE: 11,
  UNARY: 12,
  POSTFIX: 13,
  PRIMARY: 14
};
var BINARY_PRECEDENCE = {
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
function propertyAccess(object, property) {
  return IDENTIFIER_PATTERN.test(property) ? `${object}.${property}` : `${object}[${JSON.stringify(property)}]`;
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
  constructor(info, options = {}) {
    this.info = info;
    this.indentUnit = options.indent ?? "  ";
  }
  generate(program) {
    this.collectUsedNames(program);
    const lines = this.emitStatementLines(program.body, 0);
    return lines.length > 0 ? `${lines.join(`
`)}
` : "";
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
      case "Break":
        return `${this.indent(level)}break;`;
      case "Continue":
        return `${this.indent(level)}continue;`;
      case "Return":
        return this.emitReturn(statement, level);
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
    return `${this.indent(level)}import ${clause} from ${JSON.stringify(rewriteModuleSpecifier(statement.specifier))};`;
  }
  emitVarDecl(statement, level) {
    const keyword = statement.declarationKind === "var" ? "let" : "const";
    const prefix = statement.exported ? "export " : "";
    const parts = statement.bindings.map((binding) => {
      const initializer = binding.initializer ? this.emitExpression(binding.initializer, 0, level) : this.defaultInitializer(binding);
      return `${binding.name} = ${initializer}`;
    });
    return `${this.indent(level)}${prefix}${keyword} ${parts.join(", ")};`;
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
    return `${this.indent(level)}${propertyKey(field.name)} = ${initializer};`;
  }
  emitMethodDeclaration(method, level) {
    const params = this.emitParameterList(method.params, level);
    const header = `${this.indent(level)}${propertyKey(method.name)}(${params})`;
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
    lines.push(`${this.indent(innerLevel)}const ${statement.variable} = ${temps.i};`);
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
        if (memberTarget) {
          const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
          if (memberTarget.kind === "stringAlias") {
            switch (memberTarget.name) {
              case "downcase":
                return { code: `${object}.toLowerCase()`, precedence: PRECEDENCE.POSTFIX };
              case "upcase":
                return { code: `${object}.toUpperCase()`, precedence: PRECEDENCE.POSTFIX };
              case "empty?":
                return { code: `(${object}.length === 0)`, precedence: PRECEDENCE.PRIMARY };
            }
          }
          switch (memberTarget.name) {
            case "empty?":
              return { code: `(${object}.length === 0)`, precedence: PRECEDENCE.PRIMARY };
            case "join":
              return { code: `${object}.join(",")`, precedence: PRECEDENCE.POSTFIX };
          }
        }
        if (expr.object.kind === "SuperExpression") {
          return {
            code: propertyAccess("super", expr.property),
            precedence: PRECEDENCE.POSTFIX
          };
        }
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        return {
          code: propertyAccess(object, expr.property),
          precedence: PRECEDENCE.POSTFIX
        };
      }
      case "IndexExpression": {
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        const index = this.emitExpression(expr.index, 0, level);
        return {
          code: `${object}[${index}]`,
          precedence: PRECEDENCE.POSTFIX
        };
      }
      case "ArrayLiteral": {
        const elements = expr.elements.map((element) => this.emitExpression(element, 0, level)).join(", ");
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
      case "BinaryExpression": {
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
        const consequent = this.emitExpression(expr.consequent, 2, level);
        const alternate = this.emitExpression(expr.alternate, 1, level);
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
      const method = target.name === "each" ? "forEach" : target.name === "map" ? "map" : "filter";
      return {
        code: `${object}.${method}(${args})`,
        precedence: PRECEDENCE.POSTFIX
      };
    }
    if (target?.kind === "stringAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(expr.callee.object, PRECEDENCE.POSTFIX, level);
      switch (target.name) {
        case "downcase":
          return {
            code: `${object}.toLowerCase()`,
            precedence: PRECEDENCE.POSTFIX
          };
        case "upcase":
          return {
            code: `${object}.toUpperCase()`,
            precedence: PRECEDENCE.POSTFIX
          };
        case "include?":
          return {
            code: `${object}.includes(${args})`,
            precedence: PRECEDENCE.POSTFIX
          };
        case "empty?":
          return {
            code: `(${object}.length === 0)`,
            precedence: PRECEDENCE.PRIMARY
          };
      }
    }
    if (target?.kind === "arrayAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(expr.callee.object, PRECEDENCE.POSTFIX, level);
      switch (target.name) {
        case "include?":
          return {
            code: `${object}.includes(${args})`,
            precedence: PRECEDENCE.POSTFIX
          };
        case "join": {
          const separator = expr.args.length === 0 ? '","' : args;
          return {
            code: `${object}.join(${separator})`,
            precedence: PRECEDENCE.POSTFIX
          };
        }
        case "empty?":
          return {
            code: `(${object}.length === 0)`,
            precedence: PRECEDENCE.PRIMARY
          };
      }
    }
    const callee = this.emitExpression(expr.callee, PRECEDENCE.POSTFIX, level);
    return {
      code: `${callee}(${args})`,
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
  "default",
  "defer",
  "do",
  "else",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "interface",
  "internal",
  "is",
  "let",
  "native",
  "new",
  "null",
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
  ".",
  ":",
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
    const alias = Object.hasOwn(WORD_OPERATOR_ALIASES, lexeme) ? WORD_OPERATOR_ALIASES[lexeme] : undefined;
    const kind = KEYWORD_SET.has(lexeme) ? lexeme : alias ?? "identifier";
    return {
      kind,
      lexeme,
      span: { start, end: this.location() },
      leadingNewline: sawNewline
    };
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
        if (this.peek() === ".") {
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
  "try",
  "catch",
  "finally",
  "throw",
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
  "static",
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
  isContextualExport() {
    if (!this.isContextualWord("export"))
      return false;
    const next = this.peek();
    return next.kind === "var" || next.kind === "let" || next.kind === "const" || next.kind === "function" || next.kind === "class";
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
    if (token.kind === "identifier" && token.lexeme === word)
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
      case "function":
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
        return this.parseForInStatement();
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
    if (exported.kind === "function") {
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
    if (!value.startsWith("./") && !value.startsWith("../")) {
      this.fail(token, "Module paths must be relative (start with './' or '../')");
    }
    if (!value.endsWith(".trag") && !value.endsWith(".tragscript")) {
      this.fail(token, "Module paths must end with '.trag' or '.tragscript'");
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
  parseVarDecl() {
    const keyword = this.advance();
    const declarationKind = keyword.kind === "var" ? "var" : "const";
    const bindings = [];
    do {
      const nameToken = this.expect("identifier", "Expected variable name");
      let typeAnnotation;
      if (this.match(":")) {
        typeAnnotation = this.parseType();
      }
      let initializer;
      if (this.match("=")) {
        initializer = this.parseExpression();
      }
      const bindingEnd = initializer?.span ?? typeAnnotation?.span ?? nameToken.span;
      bindings.push({
        name: nameToken.lexeme,
        typeAnnotation,
        initializer,
        span: { start: nameToken.span.start, end: bindingEnd.end }
      });
    } while (this.match(","));
    this.consumeStatementTerminator();
    return {
      kind: "VarDecl",
      declarationKind,
      bindings,
      span: { start: keyword.span.start, end: this.previous().span.end }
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
        if (keyToken.kind === "identifier") {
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
    const start = this.expect("function");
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
    const start = this.expect("function");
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
    const token = this.expect("identifier", "Expected name");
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
  parseClassMember(className) {
    const token = this.current();
    if (token.kind === "var" || token.kind === "let" || token.kind === "const") {
      return this.parseFieldDeclaration();
    }
    if (token.kind === "function") {
      const start = this.advance();
      const nameInfo = this.parseNameWithQuestion();
      if (nameInfo.name === className) {
        return this.parseConstructorRest(start.span.start, start.span);
      }
      const params = this.parseParameterList(false);
      let returnType;
      if (this.match(":"))
        returnType = this.parseType();
      const body = this.parseBlockStatement();
      return {
        kind: "MethodDeclaration",
        name: nameInfo.name,
        params,
        returnType,
        body,
        span: { start: start.span.start, end: body.span.end }
      };
    }
    if (token.kind === "identifier" && token.lexeme === "constructor") {
      const start = this.advance();
      return this.parseConstructorRest(start.span.start, start.span);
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
    let test = this.parseCondition();
    if (unless)
      test = this.negate(test);
    const consequent = this.parseStatementBody();
    let alternate;
    if (this.match("else")) {
      if (this.check("if") || this.check("unless")) {
        const nested = this.parseIfStatement(this.check("unless"));
        alternate = this.syntheticBlock(nested);
      } else {
        alternate = this.parseStatementBody();
      }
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
  parseForInStatement() {
    const start = this.expect("for");
    this.expect("(", "Expected '(' after 'for'");
    const variableToken = this.expect("identifier", "Expected loop variable name");
    let variableTypeAnnotation;
    if (this.match(":"))
      variableTypeAnnotation = this.parseType();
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
      if (expr.kind !== "Identifier" && expr.kind !== "MemberExpression" && expr.kind !== "IndexExpression") {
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
    const test = this.parseLogicalOr();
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
    return this.parseBinaryLevel(new Set(["<", "<=", ">", ">="]), () => this.parseShift());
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
    if (token.kind === "function") {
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
        if (keyToken.kind === "identifier") {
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
    const tokens = tokenize(moduleSource, { file: diagnosticName });
    const ast = parse(tokens, diagnosticName);
    visiting.push(id);
    const imports = new Map;
    for (const statement of ast.body) {
      if (statement.kind !== "ImportDeclaration")
        continue;
      const location = statement.specifierSpan.start;
      if (placeholder) {
        failAt(diagnosticName, {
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
        failAt(diagnosticName, {
          line: location.line,
          column: location.column,
          message: `Circular import detected: ${chain}`,
          phase: "type"
        });
      }
      const targetSource = host.readFile(targetId);
      if (targetSource === undefined) {
        failAt(diagnosticName, {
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
    try {
      code = compile(readFileSync2(filePath, "utf8"), { fileName: filePath }).code;
    } catch (error) {
      failed.push(filePath);
      if (error instanceof CompileError) {
        addDiagnostic(error.message);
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
var VERSION = "0.2.0";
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
      stderr(`${error.message}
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
