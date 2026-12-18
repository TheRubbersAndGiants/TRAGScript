import type {
  AssignmentStatement,
  BinaryOperator,
  BlockStatement,
  CallExpression,
  ClassDeclaration,
  ClassMember,
  ConstructorDeclaration,
  Expression,
  FieldDeclaration,
  ForInStatement,
  FunctionDeclaration,
  FunctionExpression,
  IfStatement,
  ImportDeclaration,
  MethodDeclaration,
  Parameter,
  Program,
  ReturnStatement,
  Statement,
  VarBinding,
  VarDeclStatement,
  WhileStatement,
} from "./ast.ts";
import type { SemanticInfo } from "./checker.ts";
import { DYNAMIC, type Type } from "./types.ts";

const PRECEDENCE = {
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
  PRIMARY: 14,
} as const;

const BINARY_PRECEDENCE: Readonly<Record<BinaryOperator, number>> = {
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

function propertyAccess(object: string, property: string): string {
  return IDENTIFIER_PATTERN.test(property)
    ? `${object}.${property}`
    : `${object}[${JSON.stringify(property)}]`;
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

export interface CodeGeneratorOptions {
  indent?: string;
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
  private readonly usedNames = new Set<string>();
  private loopTempCounter = 0;

  constructor(info: SemanticInfo, options: CodeGeneratorOptions = {}) {
    this.info = info;
    this.indentUnit = options.indent ?? "  ";
  }

  generate(program: Program): string {
    this.collectUsedNames(program);
    const lines = this.emitStatementLines(program.body, 0);
    return lines.length > 0 ? `${lines.join("\n")}\n` : "";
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
    return `${this.indent(level)}import ${clause} from ${JSON.stringify(
      rewriteModuleSpecifier(statement.specifier),
    )};`;
  }

  private emitVarDecl(statement: VarDeclStatement, level: number): string {
    const keyword = statement.declarationKind === "var" ? "let" : "const";
    const prefix = statement.exported ? "export " : "";
    const parts = statement.bindings.map((binding) => {
      const initializer = binding.initializer
        ? this.emitExpression(binding.initializer, 0, level)
        : this.defaultInitializer(binding);
      return `${binding.name} = ${initializer}`;
    });
    return `${this.indent(level)}${prefix}${keyword} ${parts.join(", ")};`;
  }

  private emitParameterList(params: Parameter[], level: number): string {
    return params
      .map((param) => {
        if (!param.defaultValue) return param.name;
        const value = this.emitExpression(param.defaultValue, 0, level);
        return `${param.name} = ${value}`;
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
    const header = `${this.indent(level)}${prefix}function ${declaration.name}(${params})`;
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
    return `${this.indent(level)}${propertyKey(field.name)} = ${initializer};`;
  }

  private emitMethodDeclaration(method: MethodDeclaration, level: number): string {
    const params = this.emitParameterList(method.params, level);
    const header = `${this.indent(level)}${propertyKey(method.name)}(${params})`;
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
    lines.push(`${this.indent(innerLevel)}const ${statement.variable} = ${temps.i};`);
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
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        return {
          code: propertyAccess(object, expr.property),
          precedence: PRECEDENCE.POSTFIX,
        };
      }

      case "IndexExpression": {
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        const index = this.emitExpression(expr.index, 0, level);
        return {
          code: `${object}[${index}]`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }

      case "ArrayLiteral": {
        const elements = expr.elements
          .map((element) => this.emitExpression(element, 0, level))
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

      case "BinaryExpression": {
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
        const consequent = this.emitExpression(expr.consequent, 2, level);
        const alternate = this.emitExpression(expr.alternate, 1, level);
        return {
          code: `${test} ? ${consequent} : ${alternate}`,
          precedence: PRECEDENCE.CONDITIONAL,
        };
      }

      case "CallExpression":
        return this.emitCallExpression(expr, level);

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
    const singleBare = expr.params.length === 1 && !expr.params[0]!.defaultValue;
    const params = singleBare
      ? expr.params[0]!.name
      : `(${this.emitParameterList(expr.params, level)})`;

    if (expr.expressionBody) {
      let body = this.emitExpression(expr.expressionBody, 0, level);
      if (expr.expressionBody.kind === "ObjectLiteral") {
        body = `(${body})`;
      }
      return {
        code: `${params} => ${body}`,
        precedence: PRECEDENCE.ARROW,
      };
    }

    const lines = this.emitStatementLines(expr.body.statements, level + 1);
    if (lines.length === 0) {
      return {
        code: `${params} => {}`,
        precedence: PRECEDENCE.ARROW,
      };
    }

    return {
      code: `${params} => {\n${lines.join("\n")}\n${this.indent(level)}}`,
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

    if (target?.kind === "builtin") {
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
        target.name === "each" ? "forEach" : target.name === "map" ? "map" : "filter";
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
      switch (target.name) {
        case "downcase":
          return {
            code: `${object}.toLowerCase()`,
            precedence: PRECEDENCE.POSTFIX,
          };
        case "upcase":
          return {
            code: `${object}.toUpperCase()`,
            precedence: PRECEDENCE.POSTFIX,
          };
        case "include?":
          return {
            code: `${object}.includes(${args})`,
            precedence: PRECEDENCE.POSTFIX,
          };
        case "empty?":
          return {
            code: `(${object}.length === 0)`,
            precedence: PRECEDENCE.PRIMARY,
          };
      }
    }

    if (target?.kind === "arrayAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(
        expr.callee.object,
        PRECEDENCE.POSTFIX,
        level,
      );
      switch (target.name) {
        case "include?":
          return {
            code: `${object}.includes(${args})`,
            precedence: PRECEDENCE.POSTFIX,
          };
        case "join": {
          const separator = expr.args.length === 0 ? '","' : args;
          return {
            code: `${object}.join(${separator})`,
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        case "empty?":
          return {
            code: `(${object}.length === 0)`,
            precedence: PRECEDENCE.PRIMARY,
          };
      }
    }

    const callee = this.emitExpression(expr.callee, PRECEDENCE.POSTFIX, level);
    return {
      code: `${callee}(${args})`,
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
