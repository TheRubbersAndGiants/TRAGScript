import { afterAll, describe, expect, it } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { compile } from "../src/compiler.ts";
import { formatSource } from "../src/fmt.ts";
import { convertSource } from "../src/switch.ts";
import { main } from "../src/cli.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const CLI_PATH = join(REPO_ROOT, "src", "cli.ts");
const TEMP_DIRS: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v150-"));
  TEMP_DIRS.push(dir);
  return dir;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function runCli(argv: string[], cwd = REPO_ROOT) {
  let stdout = "";
  let stderr = "";
  const exitCode = main(argv, {
    cwd,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { exitCode, stdout, stderr };
}

function runCliProcess(args: string[], cwd = REPO_ROOT, env?: Record<string, string>) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 60000,
  });
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("v1.5.0 switch command", () => {
  it("converts TypeScript to TRAGScript", () => {
    const result = convertSource(
      [
        "interface User { name: string; age: number }",
        "function greet(name: string): string {",
        '  if (name === "Trag") console.log(name)',
        '  return "hi " + name',
        "}",
        'import { thing } from "./foo.ts"',
      ].join("\n"),
      "ts",
    );
    expect(result.source).toContain("declare class User");
    expect(result.source).toContain("name: String");
    expect(result.source).toContain("age: double");
    expect(result.source).toContain("function greet(name: String): String");
    expect(result.source).toContain('is "Trag"');
    expect(result.source).toContain("say(name)");
    expect(result.source).toContain('from "./foo.trag"');

    // Compile a self-contained subset (the import target doesn't exist).
    const compilable = convertSource(
      [
        "function greet(name: string): string {",
        '  if (name === "Trag") console.log(name)',
        '  return "hi " + name',
        "}",
        "const n: number = 1",
        "console.log(greet(\"Trag\"))",
      ].join("\n"),
      "ts",
    );
    expect(() => compile(compilable.source, { fileName: "out.trag", sourceMap: false })).not.toThrow();
  });

  it("converts Python to TRAGScript", () => {
    const result = convertSource(
      [
        "# greet",
        "def greet(name):",
        "    print(f\"Hello {name}\")",
        "",
        "for i in range(0, 3):",
        "    print(i)",
        "",
        "items = [1, 2]",
        "for item in items:",
        "    print(item)",
        "",
        "name = None",
        "if name == None:",
        "    print(True)",
        "elif name == \"x\":",
        "    print(False)",
        "else:",
        "    print(name)",
      ].join("\n"),
      "python",
    );
    expect(result.source).toContain("fn greet(name) {");
    expect(result.source).toContain('say("Hello #{name}")');
    expect(result.source).toContain("for (i in 0..<3) {");
    expect(result.source).toContain("for (item of items) {");
    expect(result.source).toContain("var name = null");
    expect(result.source).toContain("if (name == null) {");
    expect(result.source).toContain("} elsif (name == \"x\") {");
    expect(result.source).toContain("say(true)");
    expect(result.source).toContain("say(false)");
    expect(() => compile(result.source, { fileName: "out.trag", sourceMap: false })).not.toThrow();
  });

  it("converts Ruby to TRAGScript", () => {
    const result = convertSource(
      [
        "# sample",
        "def greet(name)",
        '  puts "Hello #{name}"',
        "end",
        "",
        "x = 5",
        "unless x > 3",
        '  puts "small"',
        "else",
        '  puts "big"',
        "end",
      ].join("\n"),
      "ruby",
    );
    expect(result.source).toContain("fn greet(name) do");
    expect(result.source).toContain('say("Hello #{name}")');
    expect(result.source).toContain("if not (x > 3) do");
    expect(result.source).toContain("var x = 5");
    expect(result.source).toContain("end");
    expect(() => compile(result.source, { fileName: "out.trag", sourceMap: false })).not.toThrow();
  });

  it("converts Lua to TRAGScript", () => {
    const result = convertSource(
      [
        "-- sample",
        "local x = 1",
        "function greet(name)",
        '  print("Hello " .. name)',
        "end",
        "if x ~= 2 then",
        "  print(x)",
        "elseif x == 2 then",
        '  print("two")',
        "end",
      ].join("\n"),
      "lua",
    );
    expect(result.source).toContain("var x = 1");
    expect(result.source).toContain("fn greet(name) do");
    expect(result.source).toContain('say("Hello " + name)');
    expect(result.source).toContain("if x isnt 2 do");
    expect(result.source).toContain("elsif x == 2 do");
    expect(() => compile(result.source, { fileName: "out.trag", sourceMap: false })).not.toThrow();
  });

  it("runs tragc switch on a directory and writes .trag files", () => {
    const dir = tempDir();
    writeFile(join(dir, "main.ts"), "const n: number = 1\nconsole.log(n)\n");
    writeFile(join(dir, "nested", "tool.py"), "def hi():\n    print(\"hi\")\n");
    const out = join(dir, "out");
    const result = runCli(["switch", dir, "--out", out], dir);
    expect(result.exitCode).toBe(0);
    expect(existsSync(join(out, "main.trag"))).toBe(true);
    expect(existsSync(join(out, "nested", "tool.trag"))).toBe(true);
    const converted = readFileSync(join(out, "main.trag"), "utf8");
    expect(converted).toContain("double");
    expect(converted).toContain("say(n)");
    expect(result.stdout).toContain("converted");
  });
});

describe("v1.5.0 formatter", () => {
  it("formats source with 2-space indentation and normalized spacing", () => {
    const formatted = formatSource("function foo() {\nconst x=1\nif(x===2){\nreturn x+1\n}\n}\n");
    expect(formatted).toBe(
      [
        "function foo() {",
        "  const x = 1",
        "  if(x === 2){",
        "    return x + 1",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("tragc fmt --check reports files needing formatting", () => {
    const dir = tempDir();
    const file = join(dir, "bad.trag");
    writeFile(file, "function foo() {\nconst x=1\n}\n");
    const check = runCli(["fmt", file, "--check"], dir);
    expect(check.exitCode).toBe(1);
    expect(check.stdout).toContain("would reformat");
    const fmt = runCli(["fmt", file], dir);
    expect(fmt.exitCode).toBe(0);
    const check2 = runCli(["fmt", file, "--check"], dir);
    expect(check2.exitCode).toBe(0);
  });
});

describe("v1.5.0 test runner and trag/test", () => {
  it("compiles and runs trag/test assertions", () => {
    const source = [
      'import { test, describe, assert, assertEqual, assertNotEqual, assertThrows } from "trag/test"',
      'describe("math", () => {',
      '  test("adds", () => {',
      "    assertEqual(1 + 1, 2)",
      "    assert(true)",
      "    assertNotEqual(1, 2)",
      "  })",
      '  test("throws", () => {',
      '    assertThrows(() => { throw new Error("boom") })',
      "  })",
      "})",
    ].join("\n");
    const result = compile(source, { fileName: "math.test.trag", sourceMap: false });
    expect(result.code).toContain('from "trag/test"');
  });

  it("runs passing test files with tragc test", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "math.test.trag"),
      [
        'import { test, assertEqual } from "trag/test"',
        'test("adds", () => {',
        "  assertEqual(2 + 2, 4)",
        "})",
        "",
      ].join("\n"),
    );
    const result = runCli(["test", dir], dir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("✓");
    expect(result.stdout).toContain("1 passed");
  });

  it("fails with exit code 1 and source-mapped output on test failure", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "fail.test.trag"),
      [
        'import { test, assertEqual } from "trag/test"',
        'test("fails", () => {',
        "  assertEqual(1, 2)",
        "})",
        "",
      ].join("\n"),
    );
    const result = runCli(["test", dir], dir);
    expect(result.exitCode).toBe(1);
    expect(result.stdout + result.stderr).toContain("✗");
    expect(result.stdout + result.stderr).toContain("fail.test.trag");
  });
});

describe("v1.5.0 LSP", () => {
  it("serves initialize, diagnostics, hover, and completion over stdio", async () => {
    const proc = spawn(process.execPath, [CLI_PATH, "lsp"], {
      cwd: REPO_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buffer = Buffer.alloc(0);
    const messages: any[] = [];
    proc.stdout.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (true) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) break;
        const header = buffer.slice(0, headerEnd).toString("utf8");
        const match = /Content-Length:\s*(\d+)/i.exec(header);
        if (!match) break;
        const length = Number(match[1]);
        const total = headerEnd + 4 + length;
        if (buffer.length < total) break;
        const body = buffer.slice(headerEnd + 4, total).toString("utf8");
        buffer = buffer.slice(total);
        messages.push(JSON.parse(body));
      }
    });

    const send = (message: unknown) => {
      const body = JSON.stringify(message);
      proc.stdin.write(`Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`);
    };
    const waitFor = async (predicate: () => any, timeoutMs = 4000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const value = predicate();
        if (value) return value;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`Timed out waiting for LSP message. Got: ${JSON.stringify(messages)}`);
    };

    const uri = "file:///tmp/trag-v150-lsp.trag";
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {} } });
    send({ jsonrpc: "2.0", method: "initialized", params: {} });
    send({
      jsonrpc: "2.0",
      method: "textDocument/didOpen",
      params: {
        textDocument: {
          uri,
          languageId: "tragscript",
          version: 1,
          text: [
            'import { nowMs } from "trag/time"',
            "function greet(name: String): String { return \"hi \" + name }",
            "const total = nowMs()",
            "const bad: int = \"oops\"",
            "",
          ].join("\n"),
        },
      },
    });

    const init = await waitFor(() => messages.find((m) => m.id === 1));
    expect(init.result.capabilities.hoverProvider).toBe(true);
    expect(init.result.serverInfo.name).toBe("tragscript-lsp");

    const diag = await waitFor(() =>
      messages.find((m) => m.method === "textDocument/publishDiagnostics" && m.params?.uri === uri),
    );
    expect(Array.isArray(diag.params.diagnostics)).toBe(true);
    expect(
      diag.params.diagnostics.some((d: any) => String(d.message).includes("String")),
    ).toBe(true);

    send({
      jsonrpc: "2.0",
      id: 2,
      method: "textDocument/hover",
      params: { textDocument: { uri }, position: { line: 1, character: 10 } },
    });
    const hover = await waitFor(() => messages.find((m) => m.id === 2));
    expect(JSON.stringify(hover.result)).toContain("greet");

    send({
      jsonrpc: "2.0",
      id: 3,
      method: "textDocument/completion",
      params: { textDocument: { uri }, position: { line: 4, character: 0 } },
    });
    const completion = await waitFor(() => messages.find((m) => m.id === 3));
    const labels = (completion.result.items ?? []).map((item: any) => item.label);
    expect(labels).toContain("function");
    expect(labels).toContain("greet");
    expect(labels).toContain("trag/time");

    proc.kill();
  }, 15000);
});

describe("v1.5.0 metadata and browser safety", () => {
  it("bumps package and VS Code versions", () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as { version: string };
    const vscode = JSON.parse(readFileSync(join(REPO_ROOT, "editors/vscode/package.json"), "utf8")) as { version: string };
    expect(pkg.version).toBe("1.7.0");
    expect(vscode.version).toBe("1.7.0");
    const version = runCliProcess(["--version"]);
    expect(version.status).toBe(0);
    expect(version.stdout.trim()).toBe("tragc 1.7.0");
  });

  it("bundles the compiler for browsers", () => {
    const dir = tempDir();
    const out = join(dir, "compiler.browser.js");
    const result = spawnSync(
      "bun",
      ["build", "src/compiler.ts", "--target=browser", "--format=esm", "--outfile=" + out],
      { cwd: REPO_ROOT, encoding: "utf8", timeout: 60000 },
    );
    expect(result.status).toBe(0);
    expect(existsSync(out)).toBe(true);
  }, 30000);
});
