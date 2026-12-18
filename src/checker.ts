import type {
  ArrayLiteral,
  AssignmentStatement,
  BlockStatement,
  CallExpression,
  ClassDeclaration,
  ConstructorDeclaration,
  Expression,
  FieldDeclaration,
  FunctionDeclaration,
  FunctionExpression,
  Identifier,
  ImportDeclaration,
  IndexExpression,
  MemberExpression,
  MethodDeclaration,
  NewExpression,
  ObjectLiteral,
  Parameter,
  ReturnStatement,
  Statement,
  SuperExpression,
  TypeNode,
  VarBinding,
  VarDeclStatement,
} from "./ast.ts";
import { CompileError, type Diagnostic } from "./diagnostics.ts";
import {
  BOOL,
  DOUBLE,
  DYNAMIC,
  ERROR_TYPE,
  INT,
  LONG,
  NAMED_TYPES,
  NULL,
  STRING,
  UINT,
  VOID,
  arrayType,
  functionType,
  instanceType,
  isAssignable,
  isIntegral,
  isNumeric,
  isReferenceType,
  joinTypes,
  numericLUB,
  objectType,
  type FunctionType,
  type InstanceType,
  type NumericLiteralValue,
  type ObjectType,
  type PrimitiveType,
  type Type,
  typeToString,
} from "./types.ts";
import type { SourceLocation, SourceSpan } from "./token.ts";

export type BuiltinName = "trace" | "puts" | "print";
export type CollectionHelperName = "each" | "map" | "select";
export type StringAliasName = "downcase" | "upcase" | "include?" | "empty?";
export type ArrayAliasName = "include?" | "empty?" | "join";

export type MemberTarget =
  | { kind: "stringAlias"; name: "downcase" | "upcase" | "empty?" }
  | { kind: "arrayAlias"; name: "empty?" | "join" };

export type CallTarget =
  | { kind: "builtin"; name: BuiltinName }
  | { kind: "function"; name: string }
  | { kind: "classConstructor"; name: string }
  | { kind: "arrayHelper"; name: CollectionHelperName }
  | { kind: "stringAlias"; name: StringAliasName }
  | { kind: "arrayAlias"; name: ArrayAliasName };

export interface SemanticInfo {
  expressionTypes: Map<Expression, Type>;
  bindingTypes: Map<VarBinding, Type>;
  parameterTypes: Map<Parameter, Type>;
  fieldTypes: Map<FieldDeclaration, Type>;
  callTargets: Map<CallExpression, CallTarget>;
  memberTargets: Map<MemberExpression, MemberTarget>;
  functionReturnTypes: Map<FunctionDeclaration, Type>;
}

export type ExportedBinding =
  | { kind: "variable"; name: string; type: Type }
  | {
      kind: "function";
      name: string;
      params: Type[];
      minArgs: number;
      returnType: Type;
    }
  | { kind: "class"; name: string; info: ClassInfo };

export type ModuleExports = Map<string, ExportedBinding>;

export interface ModuleInterface {
  exports: ModuleExports;
  /** All class metadata declared by the module, including non-exported helper classes. */
  classes: ReadonlyMap<string, ClassInfo>;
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
    case "HTMLElement":
      return objectType(
        new Map<string, Type>([
          ["innerHTML", STRING],
          ["textContent", STRING],
          ["addEventListener", functionType([STRING, DYNAMIC, DYNAMIC], VOID, 2)],
          ["removeEventListener", functionType([STRING, DYNAMIC, DYNAMIC], VOID, 2)],
          ["appendChild", functionType([DYNAMIC], VOID)],
          ["focus", functionType([], VOID)],
          ["click", functionType([], VOID)],
          ["style", DYNAMIC],
          ["classList", DYNAMIC],
        ]),
      );
    default:
      return undefined;
  }
}

function isStringAliasName(name: string): name is StringAliasName {
  return (
    name === "downcase" ||
    name === "upcase" ||
    name === "include?" ||
    name === "empty?"
  );
}

function isArrayAliasName(name: string): name is ArrayAliasName {
  return name === "include?" || name === "empty?" || name === "join";
}

interface VariableSymbol {
  kind: "variable";
  name: string;
  type: Type;
  mutable: boolean;
  immutableReason?: "const" | "parameter" | "loop" | "import";
}

interface CallableSignature {
  params: Type[];
  minArgs: number;
  returnType: Type;
}

interface FunctionSymbol {
  kind: "function";
  name: string;
  params: Type[];
  minArgs: number;
  /** Undefined while the return type of an unannotated function is being inferred. */
  returnType: Type | undefined;
  builtin?: BuiltinName;
  declaration?: FunctionDeclaration;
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
}

interface MethodInfo {
  name: string;
  signature: CallableSignature;
  declaration: MethodDeclaration;
  owner: ClassInfo;
}

interface ConstructorInfo {
  signature: CallableSignature;
  declaration: ConstructorDeclaration;
  owner: ClassInfo;
}

export interface ClassInfo {
  name: string;
  id: string;
  declaration: ClassDeclaration;
  base?: ClassInfo;
  instanceType: InstanceType;
  fields: Map<string, FieldInfo>;
  methods: Map<string, MethodInfo>;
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
}

type ThisContextKind = "method" | "constructor" | "field";

interface ThisContext {
  classInfo: ClassInfo;
  kind: ThisContextKind;
  allowedSuperCall?: CallExpression;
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
  for (const name of ["trace", "puts", "print"] as const) {
    scope.define({
      kind: "function",
      name,
      params: [],
      minArgs: 0,
      returnType: VOID,
      builtin: name,
    });
  }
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
  if (statement.kind === "Return") return true;
  if (statement.kind === "Block") return blockDefinitelyReturns(statement);
  if (statement.kind === "If") {
    return (
      statement.alternate !== undefined &&
      blockDefinitelyReturns(statement.consequent) &&
      blockDefinitelyReturns(statement.alternate)
    );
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
  return name === "each" || name === "map" || name === "select";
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
  };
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
  private readonly handledTopLevelAmbients = new Set<Statement>();
  private programBody: Statement[] = [];

  constructor(file = "<input>") {
    this.file = file;
  }

  check(
    program: { body: Statement[] },
    imports: ResolvedModuleImports = new Map(),
  ): SemanticInfo {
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
      } else if (
        statement.kind === "AmbientDeclaration" &&
        this.handledTopLevelAmbients.has(statement)
      ) {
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

  classRegistry(): ReadonlyMap<string, ClassInfo> {
    return this.classes;
  }

  collectExports(): ModuleExports {
    const exports: ModuleExports = new Map();
    for (const statement of this.programBody) {
      if (
        statement.kind !== "VarDecl" &&
        statement.kind !== "FunctionDeclaration" &&
        statement.kind !== "ClassDeclaration"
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

        if (binding.kind === "namespace") {
          scope.define({
            kind: "namespace",
            name: binding.local,
            exports: moduleExports,
          });
          continue;
        }

        const exported = moduleExports.get(binding.imported);
        if (!exported) {
          this.addError(
            binding.span.start,
            `Module '${statement.specifier}' does not export '${binding.imported}'`,
          );
          continue;
        }

        if (exported.kind === "variable") {
          scope.define({
            kind: "variable",
            name: binding.local,
            type: exported.type,
            mutable: false,
            immutableReason: "import",
          });
        } else if (exported.kind === "function") {
          scope.define({
            kind: "function",
            name: binding.local,
            params: exported.params,
            minArgs: exported.minArgs,
            returnType: exported.returnType,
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
      if (statement.kind !== "AmbientDeclaration") continue;
      this.handledTopLevelAmbients.add(statement);
      this.checkAmbientDeclaration(statement, globalScope);
    }
  }

  private checkAmbientDeclaration(statement: Statement & { kind: "AmbientDeclaration" }, scope: Scope): void {
    for (const binding of statement.bindings) {
      const type = binding.typeAnnotation
        ? this.resolveTypeNode(binding.typeAnnotation, "value")
        : DYNAMIC;
      if (scope.hasCurrent(binding.name)) {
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

  // -------------------------------------------------------------------------
  // Class preparation (two-pass so classes may reference each other)
  // -------------------------------------------------------------------------

  private prepareClasses(body: Statement[], globalScope: Scope): void {
    for (const statement of body) {
      if (statement.kind !== "ClassDeclaration") continue;
      const name = statement.name;
      if (globalScope.hasCurrent(name)) {
        this.addError(statement.span.start, `Cannot redeclare '${name}' in the same scope`);
        continue;
      }
      const id = `${this.file}#${name}`;
      const info: ClassInfo = {
        name,
        id,
        declaration: statement,
        instanceType: instanceType(name, undefined, id),
        fields: new Map(),
        methods: new Map(),
        analyzed: false,
        analyzing: false,
      };
      this.classes.set(id, info);
      this.classByBindingName.set(name, info);
      this.classInfoByDeclaration.set(statement, info);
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
        this.addError(location, `Unknown superclass '${superName}'`);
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
        for (const property of expr.properties) {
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
      if (!params[i]!.defaultValue) minArgs = i + 1;
    }
    return minArgs;
  }

  private prepareClassMembers(info: ClassInfo): void {
    for (const member of info.declaration.members) {
      switch (member.kind) {
        case "FieldDeclaration": {
          if (info.fields.has(member.name)) {
            this.addError(
              member.span.start,
              `Duplicate field '${member.name}' in class '${info.name}'`,
            );
            break;
          }
          if (info.methods.has(member.name)) {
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
          info.fields.set(member.name, {
            name: member.name,
            type,
            mutable: member.declarationKind === "var",
            declaration: member,
            owner: info,
          });
          break;
        }

        case "MethodDeclaration": {
          if (info.methods.has(member.name)) {
            this.addError(
              member.span.start,
              `Duplicate method '${member.name}' in class '${info.name}'`,
            );
            break;
          }
          if (info.fields.has(member.name)) {
            this.addError(
              member.span.start,
              `Class '${info.name}' already has a field named '${member.name}'`,
            );
          }
          const params = this.prepareParameterTypes(member.params);
          let returnType: Type = DYNAMIC;
          if (member.returnType) {
            returnType = this.resolveTypeNode(member.returnType, "return");
          }
          info.methods.set(member.name, {
            name: member.name,
            signature: {
              params,
              minArgs: this.minArgsOf(member.params),
              returnType,
            },
            declaration: member,
            owner: info,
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
            },
            declaration: member,
            owner: info,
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
      this.info.parameterTypes.set(param, type);
      types.push(type);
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

  private checkFieldMember(info: ClassInfo, member: FieldDeclaration, scope: Scope): void {
    const field = info.fields.get(member.name);
    if (!field || field.declaration !== member) {
      if (member.initializer) this.checkValueExpression(member.initializer, scope);
      return;
    }

    this.thisStack.push({ classInfo: info, kind: "field" });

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

  private checkMethodMember(info: ClassInfo, member: MethodDeclaration, scope: Scope): void {
    const method = info.methods.get(member.name);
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
    };

    const savedLoopDepth = this.loopDepth;
    this.loopDepth = 0;
    this.thisStack.push({ classInfo: info, kind: "method" });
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
    };

    // Override compatibility is checked once both signatures are finalized.
    if (info.base) {
      const baseMethod = this.findMethod(info.base, member.name);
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

      case "NamedType": {
        if (node.name === "void") {
          if (position === "return") return VOID;
          this.addError(node.span.start, "Type 'void' is only allowed as a function return type");
          return ERROR_TYPE;
        }

        if (node.name === "dynamic") return DYNAMIC;

        const named = NAMED_TYPES[node.name];
        if (named) return named;

        const classInfo = this.classByBindingName.get(node.name);
        if (classInfo) return classInfo.instanceType;

        const browserType = browserTypeForName(node.name);
        if (browserType) return browserType;

        this.addError(node.span.start, `Unknown type '${node.name}'`);
        return ERROR_TYPE;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Statements
  // -------------------------------------------------------------------------

  private checkStatement(statement: Statement, scope: Scope): void {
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

  private checkBlockContents(block: BlockStatement, scope: Scope): void {
    for (const statement of block.statements) {
      this.checkStatement(statement, scope);
    }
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
    this.checkStatement(statement.consequent, scope);
    if (statement.alternate) this.checkStatement(statement.alternate, scope);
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
        this.addError(
          statement.variableTypeAnnotation.span.start,
          `for..in variable must have type 'int' or 'uint', but got '${typeToString(variableType)}'`,
        );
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
          if (
            initializerType.kind !== "error" &&
            annotatedType.kind !== "error" &&
            !isAssignable(initializerType, annotatedType, literal)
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
      });
    }
  }

  // -------------------------------------------------------------------------
  // Functions and callable checking
  // -------------------------------------------------------------------------

  private checkParameters(
    params: Parameter[],
    outerScope: Scope,
    contextualTypes?: Array<Type | undefined>,
  ): { scope: Scope; types: Type[]; minArgs: number } {
    const scope = new Scope(outerScope);
    const types: Type[] = [];
    const seen = new Set<string>();
    let minArgs = 0;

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
        immutableReason: "parameter",
      });
    }

    return { scope, types, minArgs };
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

    const symbol: FunctionSymbol = {
      kind: "function",
      name: declaration.name,
      params: paramResult.types,
      minArgs: paramResult.minArgs,
      returnType: explicitReturnType,
      declaration,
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

    const context: CallableContext = {
      kind: expr.expressionBody ? "arrow" : "anonymous",
      name: "",
      explicitReturnType,
      inferredReturnTypes: [],
      sawBareReturn: false,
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
          !isAssignable(bodyType, explicitReturnType, numericLiteralOf(expr.expressionBody))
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
    return functionType(paramResult.types, returnType, paramResult.minArgs);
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
        !isAssignable(
          valueType,
          context.explicitReturnType,
          numericLiteralOf(statement.value),
        )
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

  private checkCallArguments(
    signature: CallableSignature,
    args: Expression[],
    scope: Scope,
    display: string,
    argumentTarget: string,
    span: SourceSpan,
  ): Type {
    const argTypes: Type[] = [];
    for (let i = 0; i < args.length; i++) {
      const expected = i < signature.params.length ? signature.params[i] : undefined;
      argTypes.push(this.checkValueExpression(args[i]!, scope, expected));
    }

    const minArgs = signature.minArgs;
    const maxArgs = signature.params.length;
    if (args.length < minArgs || args.length > maxArgs) {
      if (minArgs === maxArgs) {
        this.addError(
          span.start,
          `${display} expects ${maxArgs} argument(s), but got ${args.length}`,
        );
      } else {
        this.addError(
          span.start,
          `${display} expects ${minArgs} to ${maxArgs} argument(s), but got ${args.length}`,
        );
      }
    }

    const compared = Math.min(argTypes.length, signature.params.length);
    for (let i = 0; i < compared; i++) {
      const argType = argTypes[i]!;
      const paramType = signature.params[i]!;
      if (argType.kind === "error" || paramType.kind === "error") continue;
      const argExpr = args[i]!;
      if (!isAssignable(argType, paramType, numericLiteralOf(argExpr))) {
        this.addError(
          argExpr.span.start,
          `Argument ${i + 1} to ${argumentTarget} must be of type '${typeToString(paramType)}', but got '${typeToString(argType)}'`,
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
    this.checkCallArguments(
      this.constructorSignature(info),
      args,
      scope,
      `Constructor of class '${info.name}'`,
      `constructor of '${info.name}'`,
      span,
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
        `Base class '${base.name}' has no method '${callee.property}'`,
      );
      return ERROR_TYPE;
    }
    const functionValue = functionType(
      method.signature.params,
      method.signature.returnType,
      method.signature.minArgs,
    );
    this.info.expressionTypes.set(callee, functionValue);
    return this.checkCallArguments(
      method.signature,
      expr.args,
      scope,
      `Method '${base.name}.${callee.property}'`,
      `'${base.name}.${callee.property}'`,
      expr.span,
    );
  }

  private checkMemberCall(
    expr: CallExpression,
    callee: MemberExpression,
    scope: Scope,
  ): Type {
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
      this.addError(
        callee.propertySpan.start,
        `Type 'String' has no method '${callee.property}'`,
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
        this.info.expressionTypes.set(
          callee,
          functionType([], field.type, 0),
        );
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
        this.info.expressionTypes.set(
          callee,
          functionType(
            method.signature.params,
            method.signature.returnType,
            method.signature.minArgs,
          ),
        );
        return this.checkCallArguments(
          method.signature,
          expr.args,
          scope,
          `Method '${receiverType.name}.${callee.property}'`,
          `'${receiverType.name}.${callee.property}'`,
          expr.span,
        );
      }

      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        callee.propertySpan.start,
        `Class '${receiverType.name}' has no method '${callee.property}'`,
      );
      return ERROR_TYPE;
    }

    if (receiverType.kind === "object") {
      const fieldType = receiverType.fields.get(callee.property);
      if (!fieldType) {
        this.checkUntypedArguments(expr.args, scope);
        this.addError(
          callee.propertySpan.start,
          `Property '${callee.property}' does not exist on type '${typeToString(receiverType)}'`,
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

    if (receiverType.kind === "dynamic") {
      if (isStringAliasName(callee.property)) {
        const name = callee.property;
        this.info.callTargets.set(expr, { kind: "stringAlias", name });
        const argTypes = this.checkUntypedArguments(expr.args, scope);
        if (name === "include?") {
          if (argTypes.length !== 1) {
            this.addError(
              expr.span.start,
              `Ruby helper '.include?' expects 1 argument, but got ${argTypes.length}`,
            );
          }
          return BOOL;
        }
        if (argTypes.length !== 0) {
          this.addError(
            expr.span.start,
            `Ruby helper '.${name}' expects 0 arguments, but got ${argTypes.length}`,
          );
        }
        return name === "empty?" ? BOOL : STRING;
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
    const exported = namespace.exports.get(callee.property);
    if (!exported) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        callee.propertySpan.start,
        `Module namespace '${namespace.name}' does not export '${callee.property}'`,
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
        functionType(exported.params, exported.returnType, exported.minArgs),
      );
      return this.checkCallArguments(
        {
          params: exported.params,
          minArgs: exported.minArgs,
          returnType: exported.returnType,
        },
        expr.args,
        scope,
        `Function '${namespace.name}.${callee.property}'`,
        `'${namespace.name}.${callee.property}'`,
        expr.span,
      );
    }

    this.info.expressionTypes.set(callee, exported.type);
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
    return this.checkCallArguments(
      {
        params: memberType.params,
        minArgs: memberType.minArgs,
        returnType: memberType.returnType,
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
    switch (name) {
      case "downcase":
      case "upcase":
        return this.checkCallArguments(
          { params: [], minArgs: 0, returnType: STRING },
          expr.args,
          scope,
          `String method '.${name}'`,
          `'.${name}'`,
          expr.span,
        );
      case "empty?":
        return this.checkCallArguments(
          { params: [], minArgs: 0, returnType: BOOL },
          expr.args,
          scope,
          "String method '.empty?'",
          "'.empty?'",
          expr.span,
        );
      case "include?":
        return this.checkCallArguments(
          { params: [STRING], minArgs: 1, returnType: BOOL },
          expr.args,
          scope,
          "String method '.include?'",
          "'.include?'",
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
    switch (name) {
      case "include?":
        return this.checkCallArguments(
          { params: [receiver.element], minArgs: 1, returnType: BOOL },
          expr.args,
          scope,
          "Array method '.include?'",
          "'.include?'",
          expr.span,
        );
      case "empty?":
        return this.checkCallArguments(
          { params: [], minArgs: 0, returnType: BOOL },
          expr.args,
          scope,
          "Array method '.empty?'",
          "'.empty?'",
          expr.span,
        );
      case "join":
        return this.checkCallArguments(
          { params: [STRING], minArgs: 0, returnType: STRING },
          expr.args,
          scope,
          "Array method '.join'",
          "'.join'",
          expr.span,
        );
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
      if (helper === "each") return VOID;
      if (helper === "map") return arrayType(DYNAMIC);
      return receiver;
    };

    if (expr.args.length !== 1) {
      this.checkUntypedArguments(expr.args, scope);
      this.addError(
        expr.span.start,
        `Array helper '.${helper}' expects 1 argument, but got ${expr.args.length}`,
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

    if (helper === "each") return VOID;

    if (helper === "select") {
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
          `Callback for '.select' must return 'bool', but returns '${typeToString(callbackType.returnType)}'`,
        );
      }
      return receiver;
    }

    if (callbackType.returnType.kind === "void") {
      this.addError(
        callbackArg.span.start,
        "Callback for '.map' must return a value",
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
        this.checkUntypedArguments(expr.args, scope);
        this.addError(callee.span.start, `Cannot find function '${name}'`);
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
          this.checkUntypedArguments(expr.args, scope);
          this.info.callTargets.set(expr, {
            kind: "builtin",
            name: symbol.builtin,
          });
          return VOID;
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
        return this.checkCallArguments(
          {
            params: symbol.params,
            minArgs: symbol.minArgs,
            returnType: symbol.returnType,
          },
          expr.args,
          scope,
          `Function '${name}'`,
          `'${name}'`,
          expr.span,
        );
      }

      this.info.expressionTypes.set(callee, symbol.type);
      return this.checkValueCallable(symbol.type, expr, scope, `'${name}'`);
    }

    const calleeType = this.checkValueExpression(callee, scope);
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
        return this.recordExpression(
          expr,
          this.checkClassInstantiation(symbol.info, expr.args, scope, expr.span),
        );
      }
    }
  }

  private checkNamespaceMemberExpression(
    namespace: NamespaceSymbol,
    expr: MemberExpression,
  ): Type {
    const exported = namespace.exports.get(expr.property);
    if (!exported) {
      this.addError(
        expr.propertySpan.start,
        `Module namespace '${namespace.name}' does not export '${expr.property}'`,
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

    if (expr.object.kind === "Identifier") {
      const objectSymbol = scope.lookup(expr.object.name);
      if (objectSymbol?.kind === "namespace") {
        return this.checkNamespaceMemberExpression(objectSymbol, expr);
      }
    }

    const objectTypeValue = this.checkValueExpression(expr.object, scope);
    if (objectTypeValue.kind === "error") return ERROR_TYPE;
    if (objectTypeValue.kind === "dynamic") {
      if (
        expr.property === "downcase" ||
        expr.property === "upcase" ||
        expr.property === "empty?"
      ) {
        this.info.memberTargets.set(expr, {
          kind: "stringAlias",
          name: expr.property,
        });
        return expr.property === "empty?" ? BOOL : STRING;
      }
      return DYNAMIC;
    }

    if (objectTypeValue.kind === "object") {
      const fieldType = objectTypeValue.fields.get(expr.property);
      if (fieldType) return fieldType;
      this.addError(
        expr.propertySpan.start,
        `Property '${expr.property}' does not exist on type '${typeToString(objectTypeValue)}'`,
      );
      return ERROR_TYPE;
    }

    if (objectTypeValue.kind === "instance") {
      const info = this.classes.get(objectTypeValue.id);
      if (!info) return ERROR_TYPE;
      const field = this.findField(info, expr.property);
      if (field) return field.type;
      const method = this.findMethod(info, expr.property);
      if (method) {
        this.addError(
          expr.propertySpan.start,
          `Method '${objectTypeValue.name}.${expr.property}' must be called`,
        );
        return ERROR_TYPE;
      }
      this.addError(
        expr.propertySpan.start,
        `Class '${objectTypeValue.name}' has no member '${expr.property}'`,
      );
      return ERROR_TYPE;
    }

    if (objectTypeValue.kind === "string") {
      if (
        expr.property === "downcase" ||
        expr.property === "upcase" ||
        expr.property === "empty?"
      ) {
        this.info.memberTargets.set(expr, {
          kind: "stringAlias",
          name: expr.property,
        });
        return expr.property === "empty?" ? BOOL : STRING;
      }
      if (expr.property === "include?") {
        this.addError(
          expr.propertySpan.start,
          "Method 'String.include?' must be called",
        );
        return ERROR_TYPE;
      }
      this.addError(
        expr.propertySpan.start,
        `Type 'String' has no property '${expr.property}'`,
      );
      return ERROR_TYPE;
    }

    if (objectTypeValue.kind === "array") {
      if (expr.property === "length") return INT;
      if (expr.property === "empty?" || expr.property === "join") {
        this.info.memberTargets.set(expr, {
          kind: "arrayAlias",
          name: expr.property,
        });
        return expr.property === "empty?" ? BOOL : STRING;
      }
      if (expr.property === "include?") {
        this.addError(
          expr.propertySpan.start,
          "Method 'Array.include?' must be called",
        );
        return ERROR_TYPE;
      }
      if (isArrayHelperName(expr.property)) {
        this.addError(
          expr.propertySpan.start,
          `Collection helper '.${expr.property}' must be called`,
        );
        return ERROR_TYPE;
      }
      this.addError(
        expr.propertySpan.start,
        `Property '${expr.property}' does not exist on type '${typeToString(objectTypeValue)}'`,
      );
      return ERROR_TYPE;
    }

    this.addError(
      expr.propertySpan.start,
      `Type '${typeToString(objectTypeValue)}' has no property '${expr.property}'`,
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
    const objectTypeValue = this.checkValueExpression(expr.object, scope);
    const indexType = this.checkValueExpression(expr.index, scope);

    if (objectTypeValue.kind === "error") return ERROR_TYPE;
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
        `Property '${expr.index.value}' does not exist on type '${typeToString(objectTypeValue)}'`,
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
      const current = this.checkValueExpression(element, scope);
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
      let immutableMessage: string;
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
        label: target.name,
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
          this.addError(
            target.propertySpan.start,
            `Property '${target.property}' does not exist on type '${typeToString(objectTypeValue)}'`,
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
          this.addError(
            target.propertySpan.start,
            `Class '${objectTypeValue.name}' has no assignable member '${target.property}'`,
          );
          return { type: ERROR_TYPE, mutable: true, label };
        }
        this.info.expressionTypes.set(target, field.type);
        if (!field.mutable) {
          return {
            type: field.type,
            mutable: false,
            immutableMessage: `Cannot assign to immutable field '${field.owner.name}.${field.name}'`,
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
          `Property '${target.index.value}' does not exist on type '${typeToString(objectTypeValue)}'`,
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
      if (!isAssignable(valueType, targetInfo.type, numericLiteralOf(statement.value))) {
        this.addError(
          statement.span.start,
          `Cannot assign value of type '${typeToString(valueType)}' to '${targetInfo.label}' of type '${typeToString(targetInfo.type)}'`,
        );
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
    if (resultType.kind !== "error" && !isAssignable(resultType, targetInfo.type)) {
      this.addError(
        statement.span.start,
        `Result of '${statement.operator}' has type '${typeToString(resultType)}', which cannot be assigned to '${targetInfo.label}' of type '${typeToString(targetInfo.type)}'`,
      );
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
      case "+": {
        if (left.kind === "string" || right.kind === "string") return STRING;

        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || isNumeric(other)) return DYNAMIC;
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
      case ">>": {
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
        if (leftDynamic || rightDynamic) {
          const other = leftDynamic ? right : left;
          if (other.kind === "dynamic" || (other.kind === "primitive" && other.name === "bool")) {
            return DYNAMIC;
          }
          return fail();
        }
        if (
          left.kind === "primitive" &&
          left.name === "bool" &&
          right.kind === "primitive" &&
          right.name === "bool"
        ) {
          return BOOL;
        }
        return fail(
          `Operator '${operator}' requires 'bool' operands, but got '${typeToString(left)}' and '${typeToString(right)}'`,
        );
      }

      default:
        return fail(`Unsupported operator '${operator}' in Phase 2`);
    }
  }

  private areComparableReferences(left: Type, right: Type, strict: boolean): boolean {
    if (left.kind === "null" && right.kind === "null") return true;
    if (left.kind === "null") return isReferenceType(right);
    if (right.kind === "null") return isReferenceType(left);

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
): {
  info: SemanticInfo;
  exports: ModuleExports;
  classes: ReadonlyMap<string, ClassInfo>;
} {
  const checker = new TypeChecker(file);
  const info = checker.check(program, imports);
  return {
    info,
    exports: checker.collectExports(),
    classes: checker.classRegistry(),
  };
}
