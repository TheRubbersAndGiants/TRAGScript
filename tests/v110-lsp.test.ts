import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LspServer } from "../src/lsp.ts";

const TEMP_DIRS: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v110-lsp-"));
  TEMP_DIRS.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

function makeServer() {
  const messages: any[] = [];
  const server = new LspServer((m) => messages.push(m));
  const req = (id: number, method: string, params: any) => {
    server.handleMessage({ jsonrpc: "2.0", id, method, params });
    return messages.find((m) => m.id === id);
  };
  const notify = (method: string, params: any) => {
    server.handleMessage({ jsonrpc: "2.0", method, params });
  };
  return { messages, server, req, notify };
}

describe("v1.10.0 LSP definition/references/rename", () => {
  it("reports definition, references, and rename for symbols in a document", () => {
    const { req, notify } = makeServer();
    const uri = "file:///virtual/main.tgs";
    const text = [
      "function add(a: int, b: int): int {",
      "  return a + b",
      "}",
      "const total: int = add(1, 2)",
      "puts(total)",
    ].join("\n");

    req(1, "initialize", { processId: null, rootUri: null, capabilities: {} });
    notify("initialized", {});
    notify("textDocument/didOpen", {
      textDocument: { uri, languageId: "tragscript", version: 1, text },
    });

    // definition of `add` from usage on line 3
    const def = req(2, "textDocument/definition", {
      textDocument: { uri },
      position: { line: 3, character: 20 }, // on "add"
    });
    expect(def.result.uri).toBe(uri);
    expect(def.result.range.start.line).toBe(0);
    expect(def.result.range.start.character).toBe(9);

    // references of `total` including declaration
    const refs = req(3, "textDocument/references", {
      textDocument: { uri },
      position: { line: 4, character: 5 }, // "total" in puts(total)
      context: { includeDeclaration: true },
    });
    expect(refs.result.length).toBe(2);
    expect(refs.result.some((r: any) => r.range.start.line === 3)).toBe(true);
    expect(refs.result.some((r: any) => r.range.start.line === 4)).toBe(true);

    // references excluding declaration
    const refsNoDecl = req(4, "textDocument/references", {
      textDocument: { uri },
      position: { line: 3, character: 6 }, // decl "total"
      context: { includeDeclaration: false },
    });
    expect(refsNoDecl.result.length).toBe(1);
    expect(refsNoDecl.result[0].range.start.line).toBe(4);

    // prepareRename
    const prep = req(5, "textDocument/prepareRename", {
      textDocument: { uri },
      position: { line: 3, character: 6 },
    });
    expect(prep.result.placeholder).toBe("total");
    expect(prep.result.range.start.line).toBe(3);

    // rename
    const ren = req(6, "textDocument/rename", {
      textDocument: { uri },
      position: { line: 3, character: 6 },
      newName: "sumTotal",
    });
    const edits = ren.result.changes[uri];
    expect(edits.length).toBe(2);
    expect(edits.every((e: any) => e.newText === "sumTotal")).toBe(true);
  });

  it("resolves definitions and renames across imported workspace files", () => {
    const dir = makeTempDir();
    const depPath = join(dir, "dep.tgs");
    const mainPath = join(dir, "main.tgs");
    writeFileSync(depPath, [
      "export function greet(name: string): string {",
      "  return name",
      "}",
      "export const answer: int = 42",
    ].join("\n"), "utf8");
    writeFileSync(mainPath, [
      "import { greet, answer } from \"./dep.tgs\"",
      "const msg = greet(\"hi\")",
      "puts(answer)",
    ].join("\n"), "utf8");

    const depUri = pathToFileURL(depPath).toString();
    const mainUri = pathToFileURL(mainPath).toString();

    const { req, notify } = makeServer();
    req(1, "initialize", { processId: null, rootUri: null, capabilities: {} });
    notify("initialized", {});
    notify("textDocument/didOpen", {
      textDocument: { uri: mainUri, languageId: "tragscript", version: 1, text: readFileText(mainPath) },
    });
    notify("textDocument/didOpen", {
      textDocument: { uri: depUri, languageId: "tragscript", version: 1, text: readFileText(depPath) },
    });

    // definition from imported usage in main -> dep
    const def = req(2, "textDocument/definition", {
      textDocument: { uri: mainUri },
      position: { line: 1, character: 13 }, // greet usage
    });
    expect(def.result.uri).toBe(depUri);
    expect(def.result.range.start.line).toBe(0);

    // references across both files
    const refs = req(3, "textDocument/references", {
      textDocument: { uri: mainUri },
      position: { line: 1, character: 13 },
      context: { includeDeclaration: true },
    });
    const uris = refs.result.map((r: any) => r.uri);
    expect(uris).toContain(mainUri);
    expect(uris).toContain(depUri);

    // rename across files
    const ren = req(4, "textDocument/rename", {
      textDocument: { uri: depUri },
      position: { line: 0, character: 16 }, // greet declaration
      newName: "hello",
    });
    const depEdits = ren.result.changes[depUri] ?? [];
    const mainEdits = ren.result.changes[mainUri] ?? [];
    expect(depEdits.length).toBeGreaterThan(0);
    expect(mainEdits.length).toBeGreaterThan(0);
    expect(depEdits.every((e: any) => e.newText === "hello")).toBe(true);
    expect(mainEdits.every((e: any) => e.newText === "hello")).toBe(true);
  });
});

function readFileText(path: string): string {
  return require("node:fs").readFileSync(path, "utf8");
}
