import { describe, expect, test } from "bun:test";
import type {
  AmbientDeclaration,
  AssignmentStatement,
  BinaryExpression,
  BlockStatement,
  CallExpression,
  ClassDeclaration,
  ConstructorDeclaration,
  ForInStatement,
  FunctionDeclaration,
  FunctionExpression,
  IfStatement,
  InterpolatedString,
  MemberExpression,
  MethodDeclaration,
  NumberLiteral,
  ObjectLiteral,
  Program,
  ReturnStatement,
  VarDeclStatement,
  WhileStatement,
} from "../src/ast.ts";
import { CompileError } from "../src/diagnostics.ts";
import { tokenize } from "../src/lexer.ts";
import { parse } from "../src/parser.ts";

function parseSource(source: string): Program {
  return parse(tokenize(source, { file: "test.trag" }), "test.trag");
}

function parseError(source: string): CompileError {
  try {
    parseSource(source);
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("Expected parsing to fail");
}

describe("parser", () => {
  test("parses programs with optional and explicit semicolons", () => {
    const program = parseSource(
      [
        "var a: int = 1;",
        "const b = a + 2",
        "let c = true",
        "puts(b)",
      ].join("\n"),
    );

    expect(program.body).toHaveLength(4);
    const a = program.body[0] as VarDeclStatement;
    expect(a.kind).toBe("VarDecl");
    expect(a.declarationKind).toBe("var");
    expect(a.bindings[0]!.name).toBe("a");
    expect(a.bindings[0]!.typeAnnotation?.kind).toBe("NamedType");

    const b = program.body[1] as VarDeclStatement;
    expect(b.declarationKind).toBe("const");
    expect(b.bindings[0]!.initializer?.kind).toBe("BinaryExpression");

    const c = program.body[2] as VarDeclStatement;
    expect(c.declarationKind).toBe("const");
    expect(c.bindings[0]!.typeAnnotation).toBeUndefined();
  });

  test("normalizes let to const and supports comma-separated bindings", () => {
    const program = parseSource("let a: int = 1, b = 2\n");
    const decl = program.body[0] as VarDeclStatement;
    expect(decl.declarationKind).toBe("const");
    expect(decl.bindings.map((binding) => binding.name)).toEqual(["a", "b"]);
    const b = decl.bindings[1]!;
    expect(b.typeAnnotation).toBeUndefined();
    expect(b.initializer?.kind).toBe("NumberLiteral");
  });

  test("parses function declarations, parameters, return types, and returns", () => {
    const program = parseSource(
      "function add(a: int, b: int): int {\n  return a + b\n}\nfunction nope(): void {}\n",
    );

    const add = program.body[0] as FunctionDeclaration;
    expect(add.kind).toBe("FunctionDeclaration");
    expect(add.name).toBe("add");
    expect(add.params.map((param) => param.name)).toEqual(["a", "b"]);
    expect(add.params[0]!.typeAnnotation).toMatchObject({
      kind: "NamedType",
      name: "int",
    });
    expect(add.returnType).toMatchObject({ kind: "NamedType", name: "int" });
    expect(add.body.kind).toBe("Block");
    const ret = add.body.statements[0] as ReturnStatement;
    expect(ret.kind).toBe("Return");
    expect(ret.value?.kind).toBe("BinaryExpression");

    const nope = program.body[1] as FunctionDeclaration;
    expect(nope.returnType).toMatchObject({ kind: "NamedType", name: "void" });
    expect(nope.body.statements).toHaveLength(0);
  });

  test("parses parameter without a type annotation as dynamic", () => {
    const program = parseSource("function f(x) { return x }");
    const fn = program.body[0] as FunctionDeclaration;
    expect(fn.params[0]!.typeAnnotation).toBeUndefined();
    expect(fn.returnType).toBeUndefined();
  });

  test("allows bare return and return with a newline before the value", () => {
    const program = parseSource(
      "function f(): void {\n  return\n  return\n}\n",
    );
    const fn = program.body[0] as FunctionDeclaration;
    expect(fn.body.statements).toHaveLength(2);
    expect((fn.body.statements[0] as ReturnStatement).value).toBeUndefined();
    expect((fn.body.statements[1] as ReturnStatement).value).toBeUndefined();
  });

  test("parses return with value on the same line and via semicolon", () => {
    const program = parseSource(
      "function f(): int { return 1; }\nfunction g(): int {\n  return\n  2\n}",
    );
    const f = program.body[0] as FunctionDeclaration;
    expect((f.body.statements[0] as ReturnStatement).value?.kind).toBe("NumberLiteral");
    const g = program.body[1] as FunctionDeclaration;
    // `return` is terminated by the newline; `2` is a separate expression statement.
    expect((g.body.statements[0] as ReturnStatement).value).toBeUndefined();
    expect(g.body.statements[1]!.kind).toBe("ExpressionStatement");
  });

  test("parses nested blocks", () => {
    const program = parseSource("{\n  var x = 1\n  { const y = x }\n}");
    const outer = program.body[0] as BlockStatement;
    expect(outer.kind).toBe("Block");
    expect(outer.statements).toHaveLength(2);
    const inner = outer.statements[1] as BlockStatement;
    expect(inner.kind).toBe("Block");
    expect(inner.statements).toHaveLength(1);
  });

  test("parses assignments and compound assignments", () => {
    const program = parseSource(
      "var x = 1\nx = 2\nx += 3\nx -= 1\nx *= 2\nx /= 4\nx %= 3\nx <<= 1\nx >>= 1\nx &= 7\nx ^= 1\nx |= 8\n",
    );
    const assignments = program.body.slice(1) as AssignmentStatement[];
    expect(assignments.map((stmt) => stmt.kind)).toEqual(
      Array(11).fill("Assignment"),
    );
    expect(assignments.map((stmt) => stmt.operator)).toEqual([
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
  });

  test("respects binary operator precedence and associativity", () => {
    const program = parseSource("const x = 1 + 2 * 3 - 4\n");
    const init = (program.body[0] as VarDeclStatement).bindings[0]!.initializer as BinaryExpression;
    expect(init.operator).toBe("-");
    expect(init.left.kind).toBe("BinaryExpression");
    expect((init.left as BinaryExpression).operator).toBe("+");
    expect((init.left as BinaryExpression).right.kind).toBe("BinaryExpression");
    expect(((init.left as BinaryExpression).right as BinaryExpression).operator).toBe("*");
    expect(init.right.kind).toBe("NumberLiteral");

    const power = parseSource("const y = 1 - 2 - 3");
    const yInit = (power.body[0] as VarDeclStatement).bindings[0]!.initializer as BinaryExpression;
    expect(yInit.operator).toBe("-");
    expect((yInit.left as BinaryExpression).operator).toBe("-");
  });

  test("parses conditional expressions right-associatively", () => {
    const program = parseSource("const x = a ? b : c ? d : e\n");
    const cond = (program.body[0] as VarDeclStatement).bindings[0]!.initializer;
    expect(cond?.kind).toBe("ConditionalExpression");
    if (cond?.kind !== "ConditionalExpression") return;
    expect(cond.test.kind).toBe("Identifier");
    expect(cond.alternate.kind).toBe("ConditionalExpression");
  });

  test("parses calls with zero, one, many, and trailing-comma arguments", () => {
    const program = parseSource("f()\nf(1)\nf(1, 2, 3,)\n");
    const counts = program.body.map((stmt) => {
      if (stmt.kind !== "ExpressionStatement" || stmt.expression.kind !== "CallExpression") {
        throw new Error("Expected call expression");
      }
      return stmt.expression.args.length;
    });
    expect(counts).toEqual([0, 1, 3]);
  });

  test("stops calls at a newline before '('", () => {
    const program = parseSource("foo\n(bar)");
    expect(program.body).toHaveLength(2);
    expect(program.body[0]!.kind).toBe("ExpressionStatement");
    expect(program.body[1]!.kind).toBe("ExpressionStatement");
  });

  test("continues binary expressions across newlines", () => {
    const program = parseSource("const x = 1\n  + 2\nconst y = 3");
    expect(program.body).toHaveLength(2);
    const x = (program.body[0] as VarDeclStatement).bindings[0]!.initializer;
    expect(x?.kind).toBe("BinaryExpression");
  });

  test("parses interpolated strings into expression nodes", () => {
    const program = parseSource('const msg = "Hello, #{name}! #{count + 1}"');
    const init = (program.body[0] as VarDeclStatement).bindings[0]!.initializer;
    expect(init?.kind).toBe("InterpolatedString");
    const interp = init as InterpolatedString;
    expect(interp.parts.map((part) => part.kind)).toEqual([
      "text",
      "expr",
      "text",
      "expr",
    ]);
    const second = interp.parts[3]!;
    expect(second.kind === "expr" ? second.expression.kind : "").toBe("BinaryExpression");
  });

  test("parses single-quoted interpolated strings", () => {
    const program = parseSource("const msg = 'Hi #{who}'\n");
    const init = (program.body[0] as VarDeclStatement).bindings[0]!.initializer;
    expect(init?.kind).toBe("InterpolatedString");
  });

  test("parses all primary literal kinds", () => {
    const program = parseSource(
      "const a = 0xFF\nconst b = 1.5e2\nconst c = true\nconst d = false\nconst e = null\n",
    );
    const kinds = program.body.map(
      (stmt) =>
        (stmt as VarDeclStatement).bindings[0]!.initializer?.kind,
    );
    expect(kinds).toEqual([
      "NumberLiteral",
      "NumberLiteral",
      "BooleanLiteral",
      "BooleanLiteral",
      "NullLiteral",
    ]);
    const hex = (program.body[0] as VarDeclStatement).bindings[0]!
      .initializer as NumberLiteral;
    expect(hex.isHex).toBe(true);
    expect(hex.isFloat).toBe(false);
    expect(hex.value).toBe(255);
  });

  test("reports missing statement separators on the same line", () => {
    const error = parseError("var a = 1 var b = 2");
    expect(error.diagnostics[0]!.phase).toBe("parse");
    expect(error.diagnostics[0]!.message).toContain("Expected ';' or a line break");
    expect(error.diagnostics[0]!.line).toBe(1);
    expect(error.diagnostics[0]!.column).toBe(11);
  });

  test("reports invalid assignment targets", () => {
    const error = parseError("1 = 2");
    expect(error.diagnostics[0]!.message).toContain("Invalid assignment target");
  });

  test("parses and normalizes control flow, unless, and postfix modifiers", () => {
    const program = parseSource(
      [
        "if flag { puts(1) }",
        "if (a) { puts(1) } else if (b) { puts(2) } else { puts(3) }",
        'unless (ready) { puts("wait") }',
        "puts(1) if flag",
        "puts(2) unless flag",
        "while (i < 3) { i += 1 }",
        "break if done",
        "continue unless done",
        "for (index: uint in values) { puts(index) }",
      ].join("\n"),
    );

    const first = program.body[0] as IfStatement;
    expect(first.kind).toBe("If");
    expect(first.test.kind).toBe("Identifier");
    expect(first.consequent.statements).toHaveLength(1);
    expect(first.alternate).toBeUndefined();

    const second = program.body[1] as IfStatement;
    expect(second.alternate?.statements).toHaveLength(1);
    const nested = second.alternate!.statements[0] as IfStatement;
    expect(nested.kind).toBe("If");
    expect(nested.alternate?.kind).toBe("Block");

    const unlessStatement = program.body[2] as IfStatement;
    expect(unlessStatement.test.kind).toBe("UnaryExpression");
    if (unlessStatement.test.kind === "UnaryExpression") {
      expect(unlessStatement.test.operator).toBe("!");
      expect(unlessStatement.test.operand.kind).toBe("Identifier");
    }

    const postfixIf = program.body[3] as IfStatement;
    expect(postfixIf.kind).toBe("If");
    expect(postfixIf.consequent.statements[0]!.kind).toBe("ExpressionStatement");

    const postfixUnless = program.body[4] as IfStatement;
    expect(postfixUnless.test.kind).toBe("UnaryExpression");
    expect(postfixUnless.test.kind === "UnaryExpression" ? postfixUnless.test.operator : "").toBe("!");

    const loop = program.body[5] as WhileStatement;
    expect(loop.kind).toBe("While");
    expect(loop.test.kind).toBe("BinaryExpression");

    const postfixBreak = program.body[6] as IfStatement;
    expect(postfixBreak.kind).toBe("If");
    expect(postfixBreak.consequent.statements[0]!.kind).toBe("Break");

    const postfixContinue = program.body[7] as IfStatement;
    expect(postfixContinue.test.kind).toBe("UnaryExpression");
    expect(postfixContinue.consequent.statements[0]!.kind).toBe("Continue");

    const forIn = program.body[8] as ForInStatement;
    expect(forIn.kind).toBe("ForIn");
    expect(forIn.variable).toBe("index");
    expect(forIn.variableTypeAnnotation).toMatchObject({ kind: "NamedType", name: "uint" });
    expect(forIn.iterable.kind).toBe("Identifier");
  });

  test("parses classes, constructors, parameter properties, methods, and super", () => {
    const program = parseSource(
      [
        "class Animal {",
        "  var name: String",
        '  const kind: String = "animal"',
        "  function Animal(name: String) {",
        "    this.name = name",
        "  }",
        "  function speak(): String { return this.name }",
        "}",
        "class Dog extends Animal {",
        "  constructor(name: String, var tricks: int = 0) {",
        "    super(name)",
        "  }",
        "  function speak(): String { return super.speak() }",
        "}",
      ].join("\n"),
    );

    const animal = program.body[0] as ClassDeclaration;
    expect(animal.name).toBe("Animal");
    expect(animal.superClass).toBeUndefined();
    expect(animal.members.map((member) => member.kind)).toEqual([
      "FieldDeclaration",
      "FieldDeclaration",
      "ConstructorDeclaration",
      "MethodDeclaration",
    ]);
    const nameField = animal.members[0]!;
    expect(nameField.kind).toBe("FieldDeclaration");
    if (nameField.kind === "FieldDeclaration") {
      expect(nameField.declarationKind).toBe("var");
      expect(nameField.typeAnnotation).toMatchObject({ kind: "NamedType", name: "String" });
    }
    const constructor = animal.members[2] as ConstructorDeclaration;
    expect(constructor.params[0]!.name).toBe("name");
    expect(constructor.body.statements[0]!.kind).toBe("Assignment");

    const dog = program.body[1] as ClassDeclaration;
    expect(dog.superClass).toBe("Animal");
    const dogConstructor = dog.members[0] as ConstructorDeclaration;
    const tricksParam = dogConstructor.params[1]!;
    expect(tricksParam.propertyKind).toBe("var");
    expect(tricksParam.defaultValue?.kind).toBe("NumberLiteral");
    expect(dogConstructor.body.statements[0]!.kind).toBe("ExpressionStatement");
    const superCall = (dogConstructor.body.statements[0] as { expression: CallExpression }).expression;
    expect(superCall.kind).toBe("CallExpression");
    expect(superCall.callee.kind).toBe("SuperExpression");
    const method = dog.members[1] as MethodDeclaration;
    expect(method.kind).toBe("MethodDeclaration");
    expect(method.returnType).toMatchObject({ kind: "NamedType", name: "String" });
  });

  test("parses arrays, objects, new, indexing, and function expressions", () => {
    const program = parseSource(
      [
        "const nums = [1, 2, 3]",
        'const obj = { key: "value", "other-key": 2 }',
        "const first = nums[0]",
        "const field = obj.key",
        "const giant = new Giant(1)",
        "const giant2 = Giant(1)",
        "const double = x => x * 2",
        "const add = (a: int, b: int = 1) => a + b",
        "const block = (x: int) => { return x }",
        "const anon = function(x: int) { return x }",
      ].join("\n"),
    );

    const numsInit = (program.body[0] as VarDeclStatement).bindings[0]!.initializer;
    expect(numsInit?.kind).toBe("ArrayLiteral");
    const objInit = (program.body[1] as VarDeclStatement).bindings[0]!.initializer as ObjectLiteral;
    expect(objInit.kind).toBe("ObjectLiteral");
    expect(objInit.properties.map((property: any) => property.key)).toEqual(["key", "other-key"]);
    const firstInit = (program.body[2] as VarDeclStatement).bindings[0]!.initializer;
    expect(firstInit?.kind).toBe("IndexExpression");
    const fieldInit = (program.body[3] as VarDeclStatement).bindings[0]!.initializer;
    expect(fieldInit?.kind).toBe("MemberExpression");
    const newInit = (program.body[4] as VarDeclStatement).bindings[0]!.initializer;
    expect(newInit?.kind).toBe("NewExpression");
    const bareCall = (program.body[5] as VarDeclStatement).bindings[0]!.initializer;
    expect(bareCall?.kind).toBe("CallExpression");
    const double = (program.body[6] as VarDeclStatement).bindings[0]!.initializer as FunctionExpression;
    expect(double.kind).toBe("FunctionExpression");
    expect(double.params[0]!.name).toBe("x");
    expect(double.expressionBody?.kind).toBe("BinaryExpression");
    const add = (program.body[7] as VarDeclStatement).bindings[0]!.initializer as FunctionExpression;
    expect(add.params[1]!.defaultValue?.kind).toBe("NumberLiteral");
    const block = (program.body[8] as VarDeclStatement).bindings[0]!.initializer as FunctionExpression;
    expect(block.expressionBody).toBeUndefined();
    expect(block.body.statements[0]!.kind).toBe("Return");
    const anon = (program.body[9] as VarDeclStatement).bindings[0]!.initializer as FunctionExpression;
    expect(anon.kind).toBe("FunctionExpression");
    expect(anon.expressionBody).toBeUndefined();
  });

  test("parses array, function, and object type annotation spellings", () => {
    const program = parseSource(
      [
        "const a: int[] = [1]",
        "const b: Array<int> = [1]",
        "const c: Array.<int> = [1]",
        "const d: []int = [1]",
        "const e: Array<Array<int>> = [[1]]",
        "const f: (int, String) => bool = true",
        "const g: { x: int, fn: (int) => int } = null",
        "const h: int[][] = [[1]]",
      ].join("\n"),
    );
    const typeOf = (index: number) =>
      (program.body[index] as VarDeclStatement).bindings[0]!.typeAnnotation!;

    expect(typeOf(0)).toMatchObject({ kind: "ArrayType", elementType: { kind: "NamedType", name: "int" } });
    expect(typeOf(1)).toMatchObject({ kind: "ArrayType", elementType: { kind: "NamedType", name: "int" } });
    expect(typeOf(2)).toMatchObject({ kind: "ArrayType", elementType: { kind: "NamedType", name: "int" } });
    expect(typeOf(3)).toMatchObject({ kind: "ArrayType", elementType: { kind: "NamedType", name: "int" } });
    const e = typeOf(4);
    expect(e.kind).toBe("ArrayType");
    if (e.kind === "ArrayType") {
      expect(e.elementType.kind).toBe("ArrayType");
    }
    const f = typeOf(5);
    expect(f.kind).toBe("FunctionType");
    if (f.kind === "FunctionType") {
      expect(f.params).toHaveLength(2);
      expect(f.returnType).toMatchObject({ kind: "NamedType", name: "bool" });
    }
    const g = typeOf(6);
    expect(g.kind).toBe("ObjectType");
    if (g.kind === "ObjectType") {
      expect(g.fields.map((field) => field.name)).toEqual(["x", "fn"]);
      expect(g.fields[1]!.type.kind).toBe("FunctionType");
    }
    const h = typeOf(7);
    expect(h.kind).toBe("ArrayType");
    if (h.kind === "ArrayType") expect(h.elementType.kind).toBe("ArrayType");
  });

  test("reports unsupported later-phase constructs", () => {
    expect(parseError("switch (x) {}").message).toContain("'switch' statements are not supported in Phase 2");
    // v0.6.0: interface/enum/defer are supported.
    expect(() => parseSource("interface Foo { fn bar(): int }")).not.toThrow();
    expect(() => parseSource("enum Color { Red, Green }")).not.toThrow();
    expect(() => parseSource("function f() { defer cleanup() }")).not.toThrow();
  });

  test("reports syntax errors for malformed expressions and declarations", () => {
    expect(parseError("const x = ").message).toContain("Expected an expression");
    expect(parseError("function (x) {}").message).toContain("Expected name");
    expect(parseError("const x = (1 + 2").message).toContain("Expected ')'");
    expect(parseError("const x = 1 ? 2").message).toContain("Expected ':'");
  });

  test("reports errors inside string interpolations with outer location", () => {
    const error = parseError('const s = "hello #{1 +}"\n');
    expect(error.diagnostics[0]!.phase).toBe("parse");
    expect(error.diagnostics[0]!.line).toBe(1);
    expect(error.diagnostics[0]!.message).toContain("Expected an expression");
  });

  test("parses ambient declare var/let/const declarations", () => {
    const program = parseSource(
      [
        "declare var myLib: dynamic",
        "declare let count: int, label: String",
        "declare const version: String",
      ].join("\n"),
    );

    expect(program.body).toHaveLength(3);
    const first = program.body[0] as AmbientDeclaration;
    expect(first.kind).toBe("AmbientDeclaration");
    expect(first.declarationKind).toBe("var");
    expect(first.bindings).toHaveLength(1);
    expect(first.bindings[0]!.name).toBe("myLib");
    expect(first.bindings[0]!.typeAnnotation).toMatchObject({
      kind: "NamedType",
      name: "dynamic",
    });

    const second = program.body[1] as AmbientDeclaration;
    expect(second.declarationKind).toBe("const");
    expect(second.bindings.map((binding) => binding.name)).toEqual(["count", "label"]);

    const third = program.body[2] as AmbientDeclaration;
    expect(third.declarationKind).toBe("const");
    expect(third.bindings[0]!.name).toBe("version");
  });

  test("allows untyped ambient declarations and rejects initializers", () => {
    const program = parseSource("declare var external\n");
    const ambient = program.body[0] as AmbientDeclaration;
    expect(ambient.bindings[0]!.typeAnnotation).toBeUndefined();
    expect(parseError("declare var x: int = 1").message).toContain(
      "Ambient declarations cannot have an initializer",
    );
  });

  test("parses Ruby-style question-mark method, field, and member names", () => {
    const program = parseSource(
      [
        "class Custom {",
        "  var ready?: bool = true",
        "  function empty?(): bool { return this.ready? }",
        "}",
        "const c = Custom()",
        'const a = c.empty?()',
        'const b = "text".include?("ext")',
        "const d = c.ready?",
      ].join("\n"),
    );

    const cls = program.body[0] as ClassDeclaration;
    expect(cls.members).toHaveLength(2);
    const field = cls.members[0] as { kind: string; name: string };
    expect(field.name).toBe("ready?");
    const method = cls.members[1] as MethodDeclaration;
    expect(method.name).toBe("empty?");
    const returnValue = (method.body.statements[0] as ReturnStatement).value as MemberExpression;
    expect(returnValue.kind).toBe("MemberExpression");
    expect(returnValue.property).toBe("ready?");

    const call = (program.body[2] as VarDeclStatement).bindings[0]!.initializer as CallExpression;
    expect(call.kind).toBe("CallExpression");
    expect((call.callee as MemberExpression).property).toBe("empty?");
    const include = (program.body[3] as VarDeclStatement).bindings[0]!.initializer as CallExpression;
    expect((include.callee as MemberExpression).property).toBe("include?");
    const ready = (program.body[4] as VarDeclStatement).bindings[0]!.initializer as MemberExpression;
    expect(ready.property).toBe("ready?");
  });
});
