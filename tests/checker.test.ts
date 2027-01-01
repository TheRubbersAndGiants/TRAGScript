import { describe, expect, test } from "bun:test";
import { check } from "../src/checker.ts";
import { compile } from "../src/compiler.ts";
import { CompileError } from "../src/diagnostics.ts";
import { tokenize } from "../src/lexer.ts";
import { parse } from "../src/parser.ts";
import { joinTypes, typeToString } from "../src/types.ts";
import { INT, LONG, DOUBLE, BOOL, STRING } from "../src/types.ts";

function compileError(source: string): CompileError {
  try {
    compile(source, { fileName: "test.trag" });
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("Expected compilation to fail");
}

function messages(source: string): string[] {
  return compileError(source).diagnostics.map((diagnostic) => diagnostic.message);
}

function checkSource(source: string) {
  const ast = parse(tokenize(source, { file: "test.trag" }), "test.trag");
  return { ast, info: check(ast, "test.trag") };
}

function initType(source: string) {
  const { ast, info } = checkSource(source);
  const stmt = ast.body[0]!;
  if (stmt.kind !== "VarDecl") throw new Error("Expected var decl");
  const init = stmt.bindings[0]!.initializer!;
  return info.expressionTypes.get(init)!;
}

describe("type checker", () => {
  test("infers literal types per AS4", () => {
    expect(typeToString(initType("const a = 1"))).toBe("int");
    expect(typeToString(initType("const a = 2147483648"))).toBe("long");
    expect(typeToString(initType("const a = 1.5"))).toBe("double");
    expect(typeToString(initType("const a = true"))).toBe("bool");
    expect(typeToString(initType('const a = "hi"'))).toBe("String");
    expect(typeToString(initType("const a = null"))).toBe("null");
  });

  test("infers arithmetic and string concatenation result types", () => {
    expect(typeToString(initType("const a = 1 + 2"))).toBe("int");
    expect(typeToString(initType("const a = 1 + 2.5"))).toBe("double");
    expect(typeToString(initType('const a = "x" + 1'))).toBe("String");
  });

  test("handles numeric widening LUB", () => {
    expect(joinTypes(INT, LONG)).toEqual(LONG);
    expect(joinTypes(INT, DOUBLE)).toEqual(DOUBLE);
    expect(joinTypes(INT, BOOL)).toBeNull();
    expect(joinTypes(STRING, { kind: "null" })).toEqual(STRING);
  });

  test("supports explicit annotations with widening conversions", () => {
    const { info, ast } = checkSource(
      "const a: double = 1\nconst b: long = 2\nconst c: float = 1.5\nconst d: uint = 3\n",
    );
    const types = ast.body.map((stmt) => {
      if (stmt.kind !== "VarDecl") throw new Error("Expected var decl");
      return typeToString(info.bindingTypes.get(stmt.bindings[0]!)!);
    });
    expect(types).toEqual(["double", "long", "float", "uint"]);
  });

  test("rejects narrowing conversions without a valid literal", () => {
    const [message] = messages("const y: double = 1\nconst z: float = y");
    expect(message).toContain("Cannot assign value of type 'double' to 'z' of type 'float'");
  });

  test("rejects incompatible initializer types", () => {
    expect(messages('const x: int = "nope"')[0]).toContain(
      "Cannot assign value of type 'String' to 'x' of type 'int'",
    );
    expect(messages("const x: bool = 1")[0]).toContain(
      "Cannot assign value of type 'int' to 'x' of type 'bool'",
    );
    expect(messages("const x: int = null")[0]).toContain(
      "Cannot assign value of type 'null' to 'x' of type 'int'",
    );
  });

  test("allows null to initialize String", () => {
    expect(() => compile("const s: String = null")).not.toThrow();
  });

  test("enforces const and let immutability", () => {
    expect(messages("let x = 1\nx = 2")[0]).toContain(
      "Cannot assign to immutable binding 'x'",
    );
    expect(messages("const x = 1\nx += 1")[0]).toContain(
      "Cannot assign to immutable binding 'x'",
    );
  });

  test("parameters are immutable", () => {
    expect(messages("function f(x: int) {\n  x = 2\n}")[0]).toContain(
      "Cannot assign to parameter 'x'; parameters are immutable",
    );
  });

  test("requires initializers for const and let", () => {
    expect(messages("const x: int")[0]).toContain(
      "Immutable 'const'/'let' declaration 'x' requires an initializer",
    );
    expect(messages("let x: int")[0]).toContain(
      "Immutable 'const'/'let' declaration 'x' requires an initializer",
    );
    expect(() => compile("var x: int\nvar y: String\nvar z")).not.toThrow();
  });

  test("anonymous initializer types are inferred as *", () => {
    const { info, ast } = checkSource("var x");
    const stmt = ast.body[0]!;
    if (stmt.kind !== "VarDecl") throw new Error("Expected var decl");
    expect(info.bindingTypes.get(stmt.bindings[0]!)?.kind).toBe("dynamic");
  });

  test("allows var reassignment with compatible values", () => {
    expect(() => compile("var x: double = 1\nx = 2.5\nx += 1")).not.toThrow();
    // fixed-width int assignment wraps at runtime (v1.10.0 semantics)
    expect(() => compile("var x: int = 1\nx = 2.5")).not.toThrow();
  });

  test("checks compound assignment result types", () => {
    // fixed-width int compound assignment wraps at runtime (v1.10.0 semantics)
    expect(() => compile("var x: int = 1\nx += 2.5")).not.toThrow();
    expect(messages("function f(a: byte, b: byte) { return a + b }")[0]).toContain(
      "Operator '+' cannot be applied to two 'byte' operands",
    );
  });

  test("validates unary operators", () => {
    expect(typeToString(initType("const a = -1"))).toBe("int");
    expect(typeToString(initType("const a = !true"))).toBe("bool");
    expect(typeToString(initType("const a = ~1"))).toBe("int");
    expect(initType("const a = ~1").kind).toBe("primitive");
    expect(messages("const a = !1")[0]).toContain("Operator '!' requires a 'bool' operand");
    expect(messages("const a = -true")[0]).toContain("Unary '-' cannot be applied to type 'bool'");
    expect(messages('const a = ~"x"')[0]).toContain("Unary '~' cannot be applied to type 'String'");
  });

  test("validates binary operator operand types", () => {
    expect(typeToString(initType("const a = 1 + 2.5"))).toBe("double");
    expect(typeToString(initType('const a = "x" + 1'))).toBe("String");
    expect(typeToString(initType("const a = 1 == 2"))).toBe("bool");
    expect(typeToString(initType("const a = 1 < 2"))).toBe("bool");
    expect(typeToString(initType("const a = true && false"))).toBe("bool");
    expect(messages('const a = "x" - 1')[0]).toContain(
      "Operator '-' cannot be applied to types 'String' and 'int'",
    );
    // v0.6.0: truthy and/or are supported.
    expect(() => initType("const a = 1 && 2")).not.toThrow();
    expect(() => initType("const a = 0 || 2")).not.toThrow();
    expect(messages("const a = 1 << true")[0]).toContain("Right operand of '<<'");
    expect(typeToString(initType("const a = 1 == 2.5"))).toBe("bool");
    expect(messages("const a = 1 === 2.5")[0]).toContain(
      "requires operands of the same value type",
    );
  });

  test("rejects mixed bool and numeric equality in numeric operators", () => {
    expect(messages("const a = 1 < true")[0]).toContain("cannot be applied");
  });

  test("validates conditional expression test and branch types", () => {
    expect(typeToString(initType("const a = true ? 1 : 2"))).toBe("int");
    expect(typeToString(initType("const a = true ? 1 : 2.5"))).toBe("double");
    expect(messages("const a = 1 ? 2 : 3")[0]).toContain(
      "Conditional test must have type 'bool', but got 'int'",
    );
    expect(messages('const a = true ? 1 : "x"')[0]).toContain(
      "Conditional branches have incompatible types 'int' and 'String'",
    );
  });

  test("supports dynamic * operands conservatively", () => {
    const { ast, info } = checkSource(
      "var x\nconst a = x + 1\nconst b = x == 2\nconst c = !x\nconst d = x ? 1 : 2",
    );
    const typeOf = (index: number) => {
      const stmt = ast.body[index]!;
      if (stmt.kind !== "VarDecl") throw new Error("Expected var decl");
      return typeToString(info.expressionTypes.get(stmt.bindings[0]!.initializer!)!);
    };
    expect(typeOf(1)).toBe("*");
    expect(typeOf(2)).toBe("bool");
    expect(typeOf(3)).toBe("bool");
  });

  test("reports unknown identifiers and type names", () => {
    expect(messages("const x = missing")[0]).toContain("Cannot find name 'missing'");
    expect(messages("const x: Widget = 1")[0]).toContain("Unknown type 'Widget'");
  });

  test("rejects void outside function return position", () => {
    expect(messages("const x: void = 1")[0]).toContain(
      "Type 'void' is only allowed as a function return type",
    );
    expect(messages("function f(x: void) {}")[0]).toContain(
      "Type 'void' is only allowed as a function return type",
    );
  });

  test("rejects use of void call results as values", () => {
    const [message] = messages("const x = trace(1)");
    expect(message).toContain("Expression of type 'void' cannot be used as a value");
    expect(messages("function f(x: int) {}\nf(trace(1))")[0]).toContain(
      "Expression of type 'void' cannot be used as a value",
    );
  });

  test("allows void call expression statements", () => {
    expect(() =>
      compile("function log(x: int): void {\n  trace(x)\n  return\n}\ntrace(1)\nputs(2)\nprint(3)"),
    ).not.toThrow();
  });

  test("validates function returns against explicit annotation", () => {
    expect(messages("function f(): int {\n  return 1.5\n}")[0]).toContain(
      "Cannot return value of type 'double' from a function returning 'int'",
    );
    expect(messages("function f(): int {\n}")[0]).toContain(
      "Function 'f' must return a value of type 'int' on all paths",
    );
    expect(messages("function f(): int {\n  return\n}")[0]).toContain(
      "A function returning 'int' must return a value",
    );
    expect(messages("function f(): void {\n  return 1\n}")[0]).toContain(
      "A 'void' function cannot return a value",
    );
    expect(() => compile("function f(): int {\n  return 1\n}")).not.toThrow();
  });

  test("infers return types for unannotated functions", () => {
    const { info, ast } = checkSource(
      "function one() {\n  return 1\n}\nfunction scalar() {\n  return 2.5\n}\nfunction nothing() {\n}\n",
    );
    const functions = ast.body.filter((stmt) => stmt.kind === "FunctionDeclaration");
    const types = functions.map((fn) =>
      fn.kind === "FunctionDeclaration"
        ? typeToString(info.functionReturnTypes.get(fn)!)
        : "",
    );
    expect(types).toEqual(["int", "double", "void"]);
  });

  test("infers long / double LUB for multiple returns and rejects incompatible returns", () => {
    const { info, ast } = checkSource(
      "function mix() {\n  return 1\n  return 2.5\n}",
    );
    const fn = ast.body[0]!;
    if (fn.kind !== "FunctionDeclaration") throw new Error("Expected function");
    expect(typeToString(info.functionReturnTypes.get(fn)!)).toBe("double");

    expect(messages('function bad() {\n  return 1\n  return "x"\n}')[0]).toContain(
      "incompatible return types 'int' and 'String'",
    );
  });

  test("rejects functions that do not return on all paths", () => {
    expect(messages("function f(): int {\n  var x = 1\n}")[0]).toContain(
      "must return a value of type 'int' on all paths",
    );
    expect(messages("function f(flag: bool) {\n  return 1\n  var x = 2\n}")[0]).toContain(
      "must return a value on all paths",
    );
  });

  test("requires explicit return types for recursive calls", () => {
    expect(messages("function fib(n: int) {\n  return fib(n - 1)\n}")[0]).toContain(
      "Recursive call to 'fib' requires an explicit return type",
    );
    expect(() =>
      compile("function fib(n: int): int {\n  return fib(n - 1)\n}"),
    ).not.toThrow();
  });

  test("rejects mixing bare returns with value returns", () => {
    expect(messages("function f() {\n  return\n  return 1\n}")[0]).toContain(
      "mixes bare returns with value returns",
    );
  });

  test("reports return outside functions", () => {
    expect(messages("return 1")[0]).toContain(
      "A 'return' statement can only be used inside a function",
    );
  });

  test("checks function call arity and argument types", () => {
    expect(messages("function add(a: int, b: int): int {\n  return a + b\n}\nadd(1)")[0]).toContain(
      "Function 'add' expects 2 argument(s), but got 1",
    );
    expect(
      messages('function add(a: int, b: int): int {\n  return a + b\n}\nadd(1, "x")')[0],
    ).toContain(
      "Argument 2 to 'add' must be of type 'int', but got 'String'",
    );
  });

  test("allows numeric literal conversions at call boundaries", () => {
    expect(() =>
      compile("function takesFloat(x: float): void {}\ntakesFloat(1)\ntakesFloat(1.5)"),
    ).not.toThrow();
    expect(messages("function takesInt(x: int): void {}\ntakesInt(1.5)")[0]).toContain(
      "Argument 1 to 'takesInt' must be of type 'int', but got 'double'",
    );
  });

  test("rejects calling non-functions and assigning to functions", () => {
    expect(messages("const x = 1\nx()")[0]).toContain("'x' is not callable");
    expect(messages("function f() {}\nf = 1")[0]).toContain("Cannot assign to function 'f'");
    expect(messages("f()")[0]).toContain("Cannot find function 'f'");
  });

  test("builtin output functions are recognized and return void", () => {
    const { ast, info } = checkSource("trace(1)\nputs(2)\nprint(3)");
    const targets = ast.body.map((stmt) => {
      if (stmt.kind !== "ExpressionStatement" || stmt.expression.kind !== "CallExpression") {
        throw new Error("Expected call");
      }
      return info.callTargets.get(stmt.expression);
    });
    expect(targets).toEqual([
      { kind: "builtin", name: "trace" },
      { kind: "builtin", name: "puts" },
      { kind: "builtin", name: "print" },
    ]);
  });

  test("user declarations can shadow builtins", () => {
    const { ast, info } = checkSource(
      "function trace(x: int): int {\n  return x + 1\n}\nconst y = trace(1)\n",
    );
    const fn = ast.body[0]!;
    if (fn.kind !== "FunctionDeclaration") throw new Error("Expected function");
    const decl = ast.body[1]!;
    if (decl.kind !== "VarDecl") throw new Error("Expected var decl");
    const init = decl.bindings[0]!.initializer!;
    expect(init.kind).toBe("CallExpression");
    if (init.kind === "CallExpression") {
      expect(info.callTargets.get(init)).toEqual({ kind: "function", name: "trace" });
    }
  });

  test("rejects redeclaration in the same scope but permits block shadowing", () => {
    expect(messages("const x = 1\nconst x = 2")[0]).toContain(
      "Cannot redeclare 'x' in the same scope",
    );
    expect(messages("function f(a: int, a: int) {}")[0]).toContain(
      "Duplicate parameter name 'a'",
    );
    expect(() =>
      compile("const x = 1\n{\n  const x = 2\n  puts(x)\n}\nputs(x)"),
    ).not.toThrow();
  });

  test("rejects unknown function calls but permits forward function calls only after declaration", () => {
    expect(messages("const x = later()\nfunction later(): int { return 1 }")[0]).toContain(
      "Cannot find function 'later'",
    );
    expect(() => compile("function later(): int { return 1 }\nconst x = later()")).not.toThrow();
  });

  test("rejects function names used as values", () => {
    expect(messages("function f() {}\nconst x = f")[0]).toContain(
      "Function 'f' cannot be used as a value; call it directly",
    );
  });

  test("collects multiple type errors in one pass", () => {
    const error = compileError("const a: int = \"x\"\nconst b: bool = 1\n");
    expect(error.diagnostics.length).toBeGreaterThanOrEqual(2);
    expect(error.diagnostics.every((diagnostic) => diagnostic.phase === "type")).toBe(true);
    expect(error.diagnostics[0]!.line).toBe(1);
    expect(error.diagnostics[1]!.line).toBe(2);
  });

  test("checks constraints on long literals", () => {
    // Oversized integer literals are accepted; fixed-width targets apply runtime wrapping (v1.10.0).
    expect(typeToString(initType("const x = 9223372036854775808"))).toBe("long");
    expect(typeToString(initType("const x = 9223372036854775807"))).toBe("long");
  });

  test("string interpolation requires usable value expressions", () => {
    expect(messages('const s = "x #{missing}"')[0]).toContain("Cannot find name 'missing'");
    expect(messages('const s = "x #{trace(1)}"')[0]).toContain(
      "Expression of type 'void' cannot be used as a value",
    );
  });

  test("String equality operators are supported", () => {
    expect(typeToString(initType('const a = "x" == "y"'))).toBe("bool");
    expect(typeToString(initType('const a = "x" === "y"'))).toBe("bool");
    expect(typeToString(initType('const a = null == "y"'))).toBe("bool");
  });

  test("named type resolution covers all primitive and String types", () => {
    expect(() =>
      compile(
        'function takesByte(b: byte): byte { return b }\nconst a: bool = true\nconst c: int = 1\nconst d: uint = 1\nconst e: long = 1\nconst f: ulong = 1\nconst g: float = 1.5\nconst h: double = 1.5\nconst i: String = "s"\nconst j: * = null',
      ),
    ).not.toThrow();
  });
});

describe("phase 2 type checker", () => {
  test("checks control flow, for..in loops, and word aliases", () => {
    expect(() =>
      compile(
        [
          "const values = [1, 2, 3]",
          "var total = 0",
          "for (index: uint in values) {",
          "  total += values[index]",
          "}",
          "while (total > 0) {",
          "  total -= 1",
          "  continue if total == 2",
          "  break if total == 1",
          "}",
          "if (true and not false or false) { puts(total) }",
        ].join("\n"),
      ),
    ).not.toThrow();
    expect(messages("if (1) {}")[0]).toContain("Condition must have type 'bool', but got 'int'");
    expect(messages("while (1) {}")[0]).toContain("Condition must have type 'bool', but got 'int'");
    expect(messages("break")[0]).toContain("'break' can only be used inside a loop");
    expect(messages("continue")[0]).toContain("'continue' can only be used inside a loop");
    expect(messages("for (i: String in [1]) {}")[0]).toContain(
      "for..in variable must have type 'int' or 'uint', but got 'String'",
    );
    expect(messages("for (i in 1) {}")[0]).toContain("Cannot iterate over value of type 'int'");
    expect(messages("const a = [1]\nfor (i in a) { i = 2 }")[0]).toContain(
      "Cannot assign to loop variable 'i'; loop variables are immutable",
    );
  });

  test("infers array types and checks array operations and collection helpers", () => {
    expect(typeToString(initType("const a = [1, 2]"))).toBe("int[]");
    expect(typeToString(initType("const a = [1, 2.5]"))).toBe("double[]");
    expect(typeToString(initType('const a = [1, "x"]'))).toBe("*[]");
    expect(typeToString(initType("const a: Array<int> = [1]"))).toBe("int[]");
    expect(typeToString(initType("const a: Array.<int> = [1]"))).toBe("int[]");
    expect(typeToString(initType("const a: []int = [1]"))).toBe("int[]");
    expect(typeToString(initType("const a = [[1]]"))).toBe("int[][]");
    expect(typeToString(initType("const a = [1, 2].map(x => x * 2)"))).toBe("int[]");
    expect(typeToString(initType("const a = [1, 2].select(x => x > 1)"))).toBe("int[]");
    expect(() => compile("const a = [1, 2]\na.each(x => puts(x))\nconst b = a.map(x => x + 1)\nconst c = b.select(x => x > 2)")).not.toThrow();

    expect(messages('const a: int[] = [1, "x"]')[0]).toContain(
      "Array element of type 'String' is not assignable to expected element type 'int'",
    );
    expect(messages('const a = [1]\nputs(a["x"])')[0]).toContain(
      "Array index must have type 'int' or 'uint', but got 'String'",
    );
    expect(messages("var a = [1]\na.length = 2")[0]).toContain(
      "Cannot assign to read-only property 'length'",
    );
    expect(messages("const a = [1]\na.each((x: int, y: int) => puts(x))")[0]).toContain(
      "Callback for '.each' must accept at most one parameter, but has 2",
    );
    expect(messages("const a = [1]\na.map(x => puts(x))")[0]).toContain(
      "Callback for '.map' must return a value",
    );
    expect(messages("const a = [1]\na.select(x => x + 1)")[0]).toContain(
      "Callback for '.select' must return 'bool', but returns 'int'",
    );
    expect(() => compile("var a = [1]\nconst n = a.push(2)")).not.toThrow();
    expect(messages("const a = [1]\na.emojify()")[0]).toContain("Array has no method 'emojify'");
  });

  test("checks structural objects and width subtyping", () => {
    expect(typeToString(initType('const p = { x: 1, y: "s" }'))).toBe(
      "{ x: int, y: String }",
    );
    expect(() =>
      compile(
        [
          "const wide = { x: 1, y: 2 }",
          "const narrow: { x: int } = wide",
          "wide.x += 1",
          "const pair = { a: 1, b: 2 }",
          'pair["b"] = 3',
        ].join("\n"),
      ),
    ).not.toThrow();

    expect(messages("const p = { x: 1, x: 2 }")[0]).toContain(
      "Duplicate object property 'x'",
    );
    expect(messages("const p = { x: 1 }\nputs(p.y)")[0]).toContain(
      "Property 'y' does not exist on type '{ x: int }'",
    );
    expect(messages('const p = { x: 1 }\np.x = "s"')[0]).toContain(
      "Cannot assign value of type 'String' to 'p.x' of type 'int'",
    );
    expect(messages("const p: { x: int, y: int } = { x: 1 }")[0]).toContain(
      "Cannot assign value of type '{ x: int }' to 'p' of type '{ x: int, y: int }'",
    );
    expect(messages('const p = { x: 1 }\nputs(p["y"])')[0]).toContain(
      "Property 'y' does not exist on type '{ x: int }'",
    );
  });

  test("checks first-class function expressions, defaults, and function types", () => {
    expect(() =>
      compile(
        [
          "const add = (a: int, b: int = 10) => a + b",
          "const x = add(1)",
          "const y = add(1, 2)",
          "function apply(f: (int) => int, x: int): int { return f(x) }",
          "const z = apply(v => v * 2, 3)",
          "const anon = function(x: int): int { return x + 1 }",
          "const w = anon(2)",
        ].join("\n"),
      ),
    ).not.toThrow();

    expect(messages("const f = (a: int, b: int = 1) => a + b\nf(1, 2, 3)")[0]).toContain(
      "Function value 'f' expects 1 to 2 argument(s), but got 3",
    );
    expect(messages('const f = (a: int) => a\nf("x")')[0]).toContain(
      "Argument 1 to 'f' must be of type 'int', but got 'String'",
    );
    expect(messages("const f: (int) => int = (x: String) => 1")[0]).toContain(
      "Cannot assign value of type '(String) => int' to 'f' of type '(int) => int'",
    );
    expect(messages('const f: (int) => int = (x: int) => "s"')[0]).toContain(
      "Cannot assign value of type '(int) => String' to 'f' of type '(int) => int'",
    );
    expect(messages("const x = [1].each(v => puts(v))")[0]).toContain(
      "Expression of type 'void' cannot be used as a value",
    );
  });

  test("checks classes, inheritance, constructors, and parameter properties", () => {
    expect(() =>
      compile(
        [
          "class Animal {",
          "  constructor(var name: String, var strength: int = 10) {}",
          "  function describe(): String { return this.name }",
          "}",
          "class Dog extends Animal {",
          "  constructor(name: String, var tricks: int) {",
          "    super(name, 12)",
          "  }",
          "  function describe(): String { return super.describe() }",
          "}",
          "const a = new Dog(\"Rex\", 2)",
          "const b = Dog(\"Spot\", 3)",
          "puts(a.describe())",
          "puts(b.describe())",
        ].join("\n"),
      ),
    ).not.toThrow();

    const { ast, info } = checkSource("class A {}\nconst a = A()\nconst b = new A()");
    const typeOfInit = (index: number) => {
      const stmt = ast.body[index]!;
      if (stmt.kind !== "VarDecl") throw new Error("Expected var decl");
      return typeToString(info.expressionTypes.get(stmt.bindings[0]!.initializer!)!);
    };
    expect(typeOfInit(1)).toBe("A");
    expect(typeOfInit(2)).toBe("A");

    expect(messages("class A extends Missing {}")[0]).toContain("Unknown superclass 'Missing'");
    expect(messages("class A extends A {}")[0]).toContain("Class 'A' cannot extend itself");
    expect(messages("class A extends B {}\nclass B extends A {}")[0]).toContain(
      "Cyclic inheritance involving",
    );
    expect(messages("class A { var x: int\nvar x: int }")[0]).toContain(
      "Duplicate field 'x' in class 'A'",
    );
    expect(messages("class A { function f() {}\nfunction f() {} }")[0]).toContain(
      "Duplicate method 'f' in class 'A'",
    );
    expect(messages("class A { const x: int = 1\nfunction f() { this.x = 2 } }")[0]).toContain(
      "Cannot assign to immutable field 'A.x'",
    );
    expect(messages("class A { var x: int\nfunction f() { this.x = \"s\" } }")[0]).toContain(
      "Cannot assign value of type 'String'",
    );
    expect(messages("class A { function f() {} }\nconst a = A()\nconst x = a.f")[0]).toContain(
      "Method 'A.f' must be called",
    );
    expect(messages("class A { constructor() { return 1 } }")[0]).toContain(
      "Constructor cannot return a value",
    );
    expect(
      messages("class A { constructor() {} }\nclass B extends A { constructor() { puts(1)\nsuper() } }")[0],
    ).toContain("Call to 'super()' must be the first statement in a derived constructor");
    expect(messages("class A { constructor(x: int) {} }\nclass B extends A { constructor() {} }")[0]).toContain(
      "Derived class 'B' must call 'super(...)' because base constructor 'A' requires arguments",
    );
    expect(messages("class A { constructor(x: int) {} }\nclass B extends A {}")[0]).toContain(
      "Class 'B' has no constructor and base class 'A' requires arguments to its constructor",
    );
    expect(messages("class A { constructor() { super() } }")[0]).toContain(
      "Class 'A' has no base class to call 'super()' on",
    );
    expect(messages("class A { var x: int }\nclass B extends A { var x: int }")[0]).toContain(
      "Field 'x' in class 'B' conflicts with a field in base class 'A'",
    );
    expect(
      messages("class A { function f(x: int): int { return x } }\nclass B extends A { function f(x: String): int { return 1 } }")[0],
    ).toContain("Method 'B.f' is not compatible with overridden method 'A.f'");
    expect(messages("class A { constructor(x: int) {} }\nconst a = A()")[0]).toContain(
      "Constructor of class 'A' expects 1 argument(s), but got 0",
    );
    expect(messages('class A { constructor(x: int) {} }\nconst a = new A("x")')[0]).toContain(
      "Argument 1 to constructor of 'A' must be of type 'int', but got 'String'",
    );
    expect(messages("const a = new Missing()")[0]).toContain("Cannot find class 'Missing'");
    expect(messages("{ class A {} }")[0]).toContain("Classes can only be declared at the top level");
    expect(messages("const x = this")[0]).toContain(
      "'this' can only be used inside a class instance context",
    );
    expect(messages("const x = super.foo()")[0]).toContain(
      "'super' can only be used inside a class",
    );
    expect(messages("class A { var x: int }\nconst o = { x: 1 }\nconst a: A = o")[0]).toContain(
      "Cannot assign value of type '{ x: int }' to 'a' of type 'A'",
    );
  });
});

describe("phase 3 type checker", () => {
  test("checks ambient declarations and treats dynamic as assignable anywhere", () => {
    const { ast, info } = checkSource(
      [
        "declare var analytics: dynamic",
        "declare const limit: int",
        "declare var count: int",
        'analytics.track("open", count)',
        "count = limit",
      ].join("\n"),
    );

    expect(ast.body[0]!.kind).toBe("AmbientDeclaration");
    const track = ast.body[3]!;
    if (track.kind !== "ExpressionStatement" || track.expression.kind !== "CallExpression") {
      throw new Error("Expected call statement");
    }
    expect(typeToString(info.expressionTypes.get(track.expression)!)).toBe("*");

    expect(() =>
      compile(
        [
          "declare var external: dynamic",
          "function load() {",
          "  declare var local: dynamic",
          "  local.start()",
          "  external.stop()",
          "}",
          "const value: int = external",
          "load()",
        ].join("\n"),
      ),
    ).not.toThrow();

    expect(messages("declare var count: int\ncount = \"x\"")[0]).toContain(
      "Cannot assign value of type 'String' to 'count' of type 'int'",
    );
    expect(messages("declare const limit: int\nlimit = 1")[0]).toContain(
      "Cannot assign to immutable binding 'limit'",
    );
    expect(messages("declare var bad: Missing")[0]).toContain("Unknown type 'Missing'");
    expect(messages("declare var x: int\ndeclare var x: String")[0]).toContain(
      "Cannot redeclare 'x' in the same scope",
    );
  });

  test("registers browser globals and types as built-in ambient symbols", () => {
    expect(() =>
      compile(
        [
          'const app: HTMLElement = document.getElementById("app")',
          "const event: KeyboardEvent = window.event",
          'const mouse: MouseEvent = document.getElementById("canvas").onclick',
          'const loaded = new Event("load")',
          'window.addEventListener("load", (e: Event) => e.preventDefault())',
          'document.addEventListener("keydown", (e: KeyboardEvent) => {',
          '  if (e.key == "Escape") { e.stopPropagation() }',
          "})",
          'document.addEventListener("click", (e: MouseEvent) => puts("#{e.clientX},#{e.clientY}"))',
          'const theme: String = localStorage.getItem("theme")',
          'const token = sessionStorage.getItem("token")',
          "const agent = navigator.userAgent",
          "const href = location.href",
        ].join("\n"),
      ),
    ).not.toThrow();

    const { ast, info } = checkSource(
      'const e = new Event("click")\nconst k = new KeyboardEvent("keydown", {})\n',
    );
    for (const stmt of ast.body) {
      if (stmt.kind !== "VarDecl") throw new Error("Expected var decl");
      expect(typeToString(info.expressionTypes.get(stmt.bindings[0]!.initializer!)!)).toBe("*");
    }

    expect(
      messages("const e: Event = window.event\nconst n: int = e.type")[0],
    ).toContain("Cannot assign value of type 'String' to 'n' of type 'int'");
    expect(
      messages("const e: Event = window.event\nconst k = e.key")[0],
    ).toContain("Property 'key' does not exist");
    expect(
      messages("const k: KeyboardEvent = window.event\nconst x = k.missing")[0],
    ).toContain("Property 'missing' does not exist");
    expect(messages("document = null")[0]).toContain(
      "Cannot assign to immutable binding 'document'",
    );
    expect(messages("const x = 1\nnew x()")[0]).toContain("'x' is not a class");
  });

  test("allows user declarations to shadow browser globals and types", () => {
    expect(() =>
      compile(
        [
          'const document = { title: "Site" }',
          "const title: String = document.title",
          "puts(title)",
          "function readWindow(): int {",
          "  const window = 1",
          "  return window + 1",
          "}",
          "class Event {",
          '  var type: String = "custom"',
          "}",
          "const event = Event()",
          "puts(event.type)",
          "readWindow()",
        ].join("\n"),
      ),
    ).not.toThrow();

    expect(() =>
      compile(
        'declare var document: int\nconst value: int = document\nconst total: int = value + 1',
      ),
    ).not.toThrow();
    expect(messages("const document = 1\nconst x: String = document")[0]).toContain(
      "Cannot assign value of type 'int' to 'x' of type 'String'",
    );
  });

  test("checks Ruby String helpers and their argument types", () => {
    const { ast, info } = checkSource(
      [
        'const s = "Hello"',
        "const lower = s.downcase",
        "const upper = s.upcase()",
        'const has = s.include?("ell")',
        "const empty1 = s.empty?()",
        "const empty2 = s.empty?",
      ].join("\n"),
    );
    const types = ast.body.slice(1).map((stmt) => {
      if (stmt.kind !== "VarDecl") throw new Error("Expected var decl");
      return typeToString(info.expressionTypes.get(stmt.bindings[0]!.initializer!)!);
    });
    expect(types).toEqual(["String", "String", "bool", "bool", "bool"]);

    expect(messages('const s = "x"\ns.include?()')[0]).toContain(
      "String method '.include?' expects 1 argument(s), but got 0",
    );
    expect(messages('const s = "x"\ns.include?(1)')[0]).toContain(
      "Argument 1 to '.include?' must be of type 'String', but got 'int'",
    );
    expect(messages('const s = "x"\ns.include?')[0]).toContain(
      "Method 'String.include?' must be called",
    );
    expect(messages('const s = "x"\ns.empty?(1)')[0]).toContain(
      "String method '.empty?' expects 0 argument(s), but got 1",
    );
    expect(messages('const s = "x"\ns.downcase(1)')[0]).toContain(
      "String method '.downcase' expects 0 argument(s), but got 1",
    );
    expect(messages('const s = "x"\ns.upcase(1)')[0]).toContain(
      "String method '.upcase' expects 0 argument(s), but got 1",
    );
    expect(messages('const s = "x"\ns.unknown()')[0]).toContain(
      "Type 'String' has no method 'unknown'",
    );
    expect(messages('const s = "x"\ns.unknown')[0]).toContain(
      "Type 'String' has no property 'unknown'",
    );
  });

  test("checks Ruby Array helpers, defaults, and element types", () => {
    const { ast, info } = checkSource(
      [
        "const xs: int[] = [1, 2]",
        "const joinedDefault = xs.join()",
        'const joined = xs.join("-")',
        "const has = xs.include?(2)",
        "const empty1 = xs.empty?()",
        "const empty2 = xs.empty?",
      ].join("\n"),
    );
    const types = ast.body.slice(1).map((stmt) => {
      if (stmt.kind !== "VarDecl") throw new Error("Expected var decl");
      return typeToString(info.expressionTypes.get(stmt.bindings[0]!.initializer!)!);
    });
    expect(types).toEqual(["String", "String", "bool", "bool", "bool"]);

    expect(messages('const xs: int[] = [1, 2]\nxs.include?("2")')[0]).toContain(
      "Argument 1 to '.include?' must be of type 'int', but got 'String'",
    );
    expect(messages("const xs: int[] = [1, 2]\nxs.include?()")[0]).toContain(
      "Array method '.include?' expects 1 argument(s), but got 0",
    );
    expect(messages("const xs: int[] = [1, 2]\nxs.include?")[0]).toContain(
      "Method 'Array.include?' must be called",
    );
    expect(messages("const xs: int[] = [1, 2]\nxs.join(1)")[0]).toContain(
      "Argument 1 to '.join' must be of type 'String', but got 'int'",
    );
    expect(messages("const xs: int[] = [1, 2]\nxs.empty?(1)")[0]).toContain(
      "Array method '.empty?' expects 0 argument(s), but got 1",
    );
    expect(messages("const xs: int[] = [1, 2]\nxs.nope()")[0]).toContain(
      "Array has no method 'nope'",
    );
    expect(messages("const xs: int[] = [1, 2]\nxs.nope")[0]).toContain(
      "Property 'nope' does not exist on type 'int[]'",
    );
  });

  test("gives user-defined class fields and methods precedence over Ruby helpers", () => {
    const { ast, info } = checkSource(
      [
        "class Methods {",
        '  function downcase(): String { return "D" }',
        '  function upcase(): String { return "U" }',
        "  function include?(x: String): bool { return false }",
        "  function empty?(): bool { return false }",
        '  function join(sep: String = ","): String { return sep }',
        '  function each(): String { return "each" }',
        "}",
        "class Fields {",
        '  var downcase: String = "down"',
        "  var include?: bool = true",
        "  var empty?: bool = false",
        '  var join: String = "field"',
        "}",
        "const m = Methods()",
        "const f = Fields()",
        "const a = m.downcase()",
        "const b = m.upcase()",
        'const c = m.include?("x")',
        "const d = m.empty?()",
        'const e = m.join("-")',
        "const g = m.each()",
        "const h = f.downcase",
        "const i = f.include?",
        "const j = f.empty?",
        "const k = f.join",
      ].join("\n"),
    );

    const initializerOf = (name: string) => {
      for (const stmt of ast.body) {
        if (stmt.kind !== "VarDecl") continue;
        for (const binding of stmt.bindings) {
          if (binding.name === name) return binding.initializer!;
        }
      }
      throw new Error(`Missing binding '${name}'`);
    };

    const expectedTypes: Record<string, string> = {
      a: "String",
      b: "String",
      c: "bool",
      d: "bool",
      e: "String",
      g: "String",
      h: "String",
      i: "bool",
      j: "bool",
      k: "String",
    };
    for (const [name, type] of Object.entries(expectedTypes)) {
      expect(typeToString(info.expressionTypes.get(initializerOf(name))!)).toBe(type);
    }
    for (const name of ["a", "b", "c", "d", "e", "g"]) {
      const init = initializerOf(name);
      expect(init.kind).toBe("CallExpression");
      if (init.kind === "CallExpression") {
        expect(info.callTargets.get(init)).toBeUndefined();
      }
    }
    for (const name of ["h", "i", "j", "k"]) {
      const init = initializerOf(name);
      expect(init.kind).toBe("MemberExpression");
      if (init.kind === "MemberExpression") {
        expect(info.memberTargets.get(init)).toBeUndefined();
      }
    }

    expect(
      messages(
        [
          "class Methods {",
          "  function include?(x: String): bool { return false }",
          "}",
          "const m = Methods()",
          "m.include?(1)",
        ].join("\n"),
      )[0],
    ).toContain("must be of type 'String', but got 'int'");
  });
});
