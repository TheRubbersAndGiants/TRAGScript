import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildProject } from "../src/build.ts";
import { main as runMain } from "../src/cli.ts";
import { compile } from "../src/compiler.ts";
import { tokenize } from "../src/lexer.ts";
import { parse } from "../src/parser.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tragc-modules-test-"));
  tempDirs.push(dir);
  return dir;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function compileFile(path: string): ReturnType<typeof compile> {
  return compile(readFileSync(path, "utf8"), { fileName: path });
}

function compileError(path: string): string {
  try {
    compileFile(path);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error(`Expected compilation of '${path}' to fail`);
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("TRAGScript modules", () => {
  test("parses top-level import and export declarations", () => {
    const ast = parse(
      tokenize(
        [
          'import { add, Thing as Renamed } from "./lib.trag"',
          'import * as Utils from "./utils.tragscript";',
          "export const answer: int = 42",
          "export function twice(n: int): int { return n * 2 }",
          "export class Box { var value: int = 1 }",
        ].join("\n"),
        { file: "modules.trag" },
      ),
      "modules.trag",
    );

    const [named, namespace, answer, twice, box] = ast.body;
    expect(named?.kind).toBe("ImportDeclaration");
    if (named?.kind !== "ImportDeclaration") throw new Error("Expected import");
    expect(named.specifier).toBe("./lib.trag");
    expect(named.bindings).toEqual([
      expect.objectContaining({ kind: "named", imported: "add", local: "add" }),
      expect.objectContaining({ kind: "named", imported: "Thing", local: "Renamed" }),
    ]);

    if (namespace?.kind !== "ImportDeclaration") throw new Error("Expected import");
    expect(namespace.specifier).toBe("./utils.tragscript");
    expect(namespace.bindings).toEqual([
      expect.objectContaining({ kind: "namespace", local: "Utils" }),
    ]);

    expect(answer?.kind === "VarDecl" && answer.exported).toBe(true);
    expect(twice?.kind === "FunctionDeclaration" && twice.exported).toBe(true);
    expect(box?.kind === "ClassDeclaration" && box.exported).toBe(true);
  });

  test("rejects nested imports/exports and invalid module paths", () => {
    const errors = (source: string): string => {
      try {
        compile(source, { fileName: "test.trag" });
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
      return "";
    };

    expect(errors('function f(): void { import { x } from "./x.trag" }')).toContain(
      "Import declarations can only appear at the top level",
    );
    expect(errors('function f(): void { export const x = 1 }')).toContain(
      "Export declarations can only appear at the top level",
    );
    // v0.3.1: external package / Node built-in specifiers are allowed.
    expect(() => compile('import { x } from "pkg"', { fileName: "test.trag" })).not.toThrow();
    expect(() => compile('import * as fs from "node:fs"', { fileName: "test.trag" })).not.toThrow();
    expect(errors('import { x } from "./x.js"')).toContain(
      "Module paths must end with '.tgs', '.trag', or '.tragscript'",
    );
    expect(errors('import { x } from "./#{name}.trag"')).toContain(
      "Module paths cannot contain interpolation",
    );
    expect(errors("export default function f(): void {}")).toContain(
      "Expected a function, class, or variable declaration after 'export'",
    );
  });

  test("type-checks named and namespace imports across .trag and .tragscript files", () => {
    const dir = tempDir();
    const lib = join(dir, "lib.trag");
    const geometry = join(dir, "geometry.tragscript");
    const main = join(dir, "main.trag");

    writeFile(
      lib,
      [
        "const secret = 7",
        "export const answer: int = 42",
        "export function add(a: int, b: int): int { return a + b + secret }",
      ].join("\n"),
    );
    writeFile(
      geometry,
      [
        'import { add } from "./lib.trag"',
        "export class Point {",
        "  constructor(var x: int, var y: int) {}",
        "  function sum(): int { return add(this.x, this.y) }",
        "}",
        "export function twice(n: int): int { return n * 2 }",
      ].join("\n"),
    );
    writeFile(
      main,
      [
        'import { answer, add } from "./lib.trag"',
        'import * as Geo from "./geometry.tragscript"',
        "const point = Geo.Point(2, 3)",
        "const total: int = add(answer, Geo.twice(point.sum()))",
        "const viaNamespace: int = Geo.twice(5)",
        "puts(total + viaNamespace)",
      ].join("\n"),
    );

    const result = compileFile(main);
    expect(result.code).toContain('import { answer, add } from "./lib.js";');
    expect(result.code).toContain('import * as Geo from "./geometry.js";');
    expect(result.code).toContain("const point = new Geo.Point(2, 3);");
    expect(result.code).toContain("const viaNamespace = ((Geo.twice(5)) | 0);");

    const out = join(dir, "out.js");
    const moduleDir = join(dir, "modules.trag");
    writeFile(moduleDir, 'import { secret } from "./lib.trag"\nputs(secret)');
    expect(compileError(moduleDir)).toContain("does not export 'secret'");

    const badCall = join(dir, "bad-call.trag");
    writeFile(badCall, 'import { add } from "./lib.trag"\nadd("x", 1)');
    expect(compileError(badCall)).toContain("Argument 1 to 'add' must be of type 'int'");

    const badField = join(dir, "bad-field.trag");
    writeFile(
      badField,
      'import { Point } from "./geometry.tragscript"\nconst p = new Point(1, 2)\nconst s: String = p.sum()',
    );
    expect(compileError(badField)).toContain("Cannot assign value of type 'int' to 's' of type 'String'");
    expect(existsSync(out)).toBe(false);
  });

  test("keeps imported classes with the same name distinct and supports cross-file inheritance", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "a.trag"),
      [
        "export class Item {",
        "  var label: String = \"A\"",
        "  function fromA(): int { return 1 }",
        "}",
      ].join("\n"),
    );
    writeFile(
      join(dir, "b.trag"),
      [
        "export class Item {",
        "  var label: String = \"B\"",
        "  function fromB(): int { return 2 }",
        "}",
      ].join("\n"),
    );
    writeFile(
      join(dir, "base.trag"),
      [
        "export class Base {",
        "  constructor(var value: int) {}",
        "  function doubled(): int { return this.value * 2 }",
        "}",
      ].join("\n"),
    );
    const main = join(dir, "main.trag");
    writeFile(
      main,
      [
        'import { Item as A } from "./a.trag"',
        'import { Item as B } from "./b.trag"',
        'import { Base } from "./base.trag"',
        "class Child extends Base {",
        "  constructor(value: int) { super(value) }",
        "  function quadrupled(): int { return this.doubled() * 2 }",
        "}",
        "const a = new A()",
        "const b = new B()",
        "const c = new Child(3)",
        "puts(a.fromA() + b.fromB() + c.quadrupled())",
      ].join("\n"),
    );

    expect(() => compileFile(main)).not.toThrow();

    const mixed = join(dir, "mixed.trag");
    writeFile(
      mixed,
      [
        'import { Item as A } from "./a.trag"',
        'import { Item as B } from "./b.trag"',
        "const wrong: A = new B()",
      ].join("\n"),
    );
    expect(compileError(mixed)).toContain("Cannot assign value of type 'Item' to 'wrong' of type 'Item'");
  });

  test("reports direct and indirect circular imports cleanly", () => {
    const direct = tempDir();
    const self = join(direct, "self.trag");
    writeFile(self, 'import { x } from "./self.trag"\nputs(x)');
    expect(compileError(self)).toContain("Circular import detected: self.trag -> self.trag");

    const dir = tempDir();
    const main = join(dir, "main.tragscript");
    writeFile(main, 'import { a } from "./a.tragscript"\nputs(a)');
    writeFile(
      join(dir, "a.tragscript"),
      'import { b } from "./b.trag"\nexport const a = b + 1',
    );
    writeFile(
      join(dir, "b.trag"),
      'import { a } from "./a.tragscript"\nexport const b = 1',
    );
    const message = compileError(main);
    expect(message).toContain("Circular import detected:");
    expect(message).toContain("a.tragscript -> b.trag -> a.tragscript");
  });

  test("reports missing modules and unresolved entry imports", () => {
    const dir = tempDir();
    const missing = join(dir, "main.trag");
    writeFile(missing, 'import { x } from "./missing.trag"\nputs(x)');
    const message = compileError(missing);
    expect(message).toContain("Cannot resolve module './missing.trag'");
    expect(message).toContain(join(dir, "missing.trag"));

    let placeholderError = "";
    try {
      compile('import { x } from "./x.trag"\nputs(x)');
    } catch (error) {
      placeholderError = error instanceof Error ? error.message : String(error);
    }
    expect(placeholderError).toContain("requires a source file name");
  });

  test("build emits and runs multi-file libraries using both extensions", () => {
    const dir = tempDir();
    writeFile(join(dir, "package.json"), JSON.stringify({ type: "module" }));
    const src = join(dir, "src");
    const main = join(src, "main.trag");
    writeFile(
      main,
      [
        'import { add } from "./lib.tragscript"',
        'import * as Extra from "./extra.trag"',
        "export function compute(): int { return add(2, 3) }",
        'puts("result=#{compute()} #{Extra.label}")',
      ].join("\n"),
    );
    writeFile(
      join(src, "lib.tragscript"),
      "export function add(a: int, b: int): int { return a + b }",
    );
    writeFile(
      join(src, "extra.trag"),
      'export const label: String = "ok"\nexport function helper(): String { return label }',
    );

    const built = buildProject({ cwd: dir, inputArg: src });
    expect(built.diagnostics).toEqual([]);
    expect(built.failed).toEqual([]);
    expect(built.compiled).toEqual([
      join(src, "extra.js"),
      join(src, "lib.js"),
      join(src, "main.js"),
    ]);
    const mainJs = readFileSync(join(src, "main.js"), "utf8");
    expect(mainJs).toContain('import { add } from "./lib.js";');
    expect(mainJs).toContain('import * as Extra from "./extra.js";');
    expect(mainJs).toContain("export function compute()");
    expect(readFileSync(join(src, "lib.js"), "utf8")).toContain("export function add");
    expect(readFileSync(join(src, "extra.js"), "utf8")).toContain("export const label");

    const viaBun = spawnSync("bun", [join(src, "main.js")], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(viaBun.status).toBe(0);
    expect(viaBun.stdout).toBe("result=5 ok\n");

    if (spawnSync("node", ["--version"]).status === 0) {
      const viaNode = spawnSync("node", [join(src, "main.js")], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(viaNode.status).toBe(0);
      expect(viaNode.stdout).toBe("result=5 ok\n");
    }
  });

  test("CLI accepts .tragscript inputs and emits .js next to the source", () => {
    const dir = tempDir();
    const input = join(dir, "app.tragscript");
    writeFile(input, 'import { label } from "./lib.tragscript"\nputs(label)');
    writeFile(join(dir, "lib.tragscript"), 'export const label: String = "cli-ok"');

    let stdout = "";
    let stderr = "";
    const exitCode = runMain([input], {
      cwd: dir,
      stdout: (text) => {
        stdout += text;
      },
      stderr: (text) => {
        stderr += text;
      },
    });
    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toBe("");
    expect(existsSync(join(dir, "app.js"))).toBe(true);
    expect(readFileSync(join(dir, "app.js"), "utf8")).toBe(
      'import { label } from "./lib.js";\nconsole.log(label);\n',
    );
  });
});
