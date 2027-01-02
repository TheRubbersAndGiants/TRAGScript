// TRAGScript Language Server Protocol implementation (JSON-RPC over stdio).
import type { Program, Statement } from "./ast.ts";
import { compile, type CompileResult } from "./compiler.ts";
import { CompileError, type Diagnostic } from "./diagnostics.ts";
import { tokenize } from "./lexer.ts";
import { parse } from "./parser.ts";
import { EMBEDDED_LIBRARY_NAMES, EMBEDDED_LIBRARY_SOURCES } from "./stdlib.ts";
import { typeToString, type Type } from "./types.ts";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";

type JsonValue = unknown;

export interface LspPosition {
  line: number;
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

export interface LspDiagnostic {
  range: LspRange;
  severity: 1 | 2;
  source: string;
  message: string;
  code?: string;
}

interface DocumentState {
  uri: string;
  text: string;
  version?: number;
}

interface SignatureEntry {
  name: string;
  signature: string;
  kind: "variable" | "function" | "class" | "module" | "parameter" | "type";
}

interface ImportBindingInfo {
  specifier: string;
  imported?: string;
  namespace?: boolean;
  local: string;
}

interface ParseCache {
  ast?: Program;
  info?: CompileResult["info"];
  result?: CompileResult;
}

const KEYWORDS = [
  "const", "var", "let", "function", "fn", "def", "if", "else", "elsif",
  "for", "in", "of", "while", "loop", "return", "break", "continue", "class",
  "struct", "enum", "impl", "interface", "type", "import", "export", "from",
  "as", "match", "switch", "case", "default", "try", "catch", "finally",
  "throw", "async", "await", "new", "this", "super", "true", "false", "null",
  "unless", "do", "end", "declare", "static", "public", "private", "protected",
  "is", "isnt", "extends", "instanceof", "typeof", "void", "pass", "say",
  "puts", "print", "trace", "echo", "sleep", "wait", "guard", "defer",
];

const BUILTIN_METHODS = [
  // Array helpers
  "push", "pop", "shift", "unshift", "slice", "splice", "concat", "join",
  "map", "filter", "reduce", "forEach", "each", "collect", "select", "find",
  "findIndex", "some", "every", "includes", "indexOf", "lastIndexOf", "sort",
  "reverse", "flat", "flatMap", "fill", "splice", "length",
  // String helpers
  "trim", "trimStart", "trimEnd", "strip", "split", "replace", "replaceAll",
  "toLowerCase", "toUpperCase", "upcase", "downcase", "startsWith", "endsWith",
  "substring", "substr", "charAt", "charCodeAt", "padStart", "padEnd", "repeat",
  "match", "search", "toString", "includes",
];

function uriToPath(uri: string): string {
  if (!uri.startsWith("file://")) return uri;
  let pathname = uri.slice("file://".length);
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // Leave as-is if decoding fails.
  }
  // Windows drive paths look like /C:/...
  if (/^\/[A-Za-z]:\//.test(pathname)) pathname = pathname.slice(1);
  return pathname;
}

function diagnosticRange(line: number, column: number, text?: string): LspRange {
  const startLine = Math.max(0, line - 1);
  const startChar = Math.max(0, column - 1);
  let length = 1;
  if (text) {
    const sourceLine = text.split(/\r?\n/)[startLine] ?? "";
    const match = /^[A-Za-z_$][\w$]*|^\d+/.exec(sourceLine.slice(startChar));
    if (match) length = Math.max(1, match[0].length);
  }
  return {
    start: { line: startLine, character: startChar },
    end: { line: startLine, character: startChar + length },
  };
}

function typeNodeToString(node: any): string {
  if (!node) return "dynamic";
  switch (node.kind) {
    case "NamedType":
      return String(node.name);
    case "StarType":
      return "*";
    case "ArrayType":
      return `${typeNodeToString(node.elementType)}[]`;
    case "FunctionType":
      return `(${(node.params ?? []).map(typeNodeToString).join(", ")}) => ${typeNodeToString(node.returnType)}`;
    case "ObjectType":
      return `{ ${(node.fields ?? []).map((f: any) => `${f.name}: ${typeNodeToString(f.type)}`).join(", ")} }`;
    default:
      return "dynamic";
  }
}

function typeForBinding(info: CompileResult["info"] | undefined, binding: any): string {
  if (binding?.typeAnnotation) return typeNodeToString(binding.typeAnnotation);
  if (info) {
    const type = info.bindingTypes.get(binding);
    if (type) return typeToString(type);
    if (binding?.initializer) {
      const exprType = info.expressionTypes.get(binding.initializer);
      if (exprType) return typeToString(exprType);
    }
  }
  return "dynamic";
}

function typeForParameter(info: CompileResult["info"] | undefined, param: any): string {
  if (param?.typeAnnotation) return typeNodeToString(param.typeAnnotation);
  if (info) {
    const type = info.parameterTypes.get(param);
    if (type) return typeToString(type);
  }
  return "dynamic";
}

function functionSignature(
  info: CompileResult["info"] | undefined,
  name: string,
  params: any[],
  returnTypeNode: any,
  functionReturn: Type | undefined,
  prefix = "function",
  asyncFlag = false,
): string {
  const paramText = (params ?? [])
    .map((param: any) => {
      const rest = param.rest ? "..." : "";
      return `${rest}${param.name}: ${typeForParameter(info, param)}`;
    })
    .join(", ");
  let ret = "dynamic";
  if (returnTypeNode) ret = typeNodeToString(returnTypeNode);
  else if (functionReturn) ret = typeToString(functionReturn);
  return `${asyncFlag ? "async " : ""}${prefix} ${name}(${paramText}): ${ret}`;
}

function classSignature(info: CompileResult["info"] | undefined, node: any): string {
  const lines = [`class ${node.name}${node.superClass ? ` extends ${node.superClass}` : ""} {`];
  for (const member of node.members ?? []) {
    if (member.kind === "FieldDeclaration") {
      const type = member.typeAnnotation
        ? typeNodeToString(member.typeAnnotation)
        : info?.fieldTypes.get(member)
          ? typeToString(info.fieldTypes.get(member)!)
          : "dynamic";
      lines.push(`  ${member.declarationKind ?? "var"} ${member.name}: ${type}`);
    } else if (member.kind === "ConstructorDeclaration") {
      const params = (member.params ?? [])
        .map((p: any) => `${p.name}: ${typeForParameter(info, p)}`)
        .join(", ");
      lines.push(`  constructor(${params})`);
    } else if (member.kind === "MethodDeclaration") {
      const params = (member.params ?? [])
        .map((p: any) => `${p.name}: ${typeForParameter(info, p)}`)
        .join(", ");
      const ret = member.returnType ? typeNodeToString(member.returnType) : "dynamic";
      lines.push(`  ${member.static ? "static " : ""}${member.name}(${params}): ${ret}`);
    }
  }
  lines.push("}");
  return lines.join("\n");
}

function structSignature(info: CompileResult["info"] | undefined, node: any): string {
  const fields = (node.fields ?? []).map((field: any) => {
    const type = field.typeAnnotation ? typeNodeToString(field.typeAnnotation) : "dynamic";
    return `  ${field.name}: ${type}`;
  });
  return [`struct ${node.name} {`, ...fields, "}"].join("\n");
}

function collectDeclarations(
  program: Program,
  info: CompileResult["info"] | undefined,
  entries: SignatureEntry[],
  imports: Map<string, ImportBindingInfo>,
): void {
  const add = (name: string, signature: string, kind: SignatureEntry["kind"]) => {
    if (name) entries.push({ name, signature, kind });
  };

  for (const statement of program.body as Statement[]) {
    if (statement.kind === "ImportDeclaration") {
      for (const binding of statement.bindings) {
        if (binding.kind === "namespace") {
          imports.set(binding.local, {
            specifier: statement.specifier,
            namespace: true,
            local: binding.local,
          });
          add(
            binding.local,
            resolveImportSignature(statement.specifier, undefined, true) ??
              `import * as ${binding.local} from "${statement.specifier}"`,
            "module",
          );
        } else if (binding.kind === "default") {
          imports.set(binding.local, {
            specifier: statement.specifier,
            imported: "default",
            local: binding.local,
          });
          add(
            binding.local,
            resolveImportSignature(statement.specifier, "default", false) ??
              `import ${binding.local} from "${statement.specifier}"`,
            "module",
          );
        } else {
          imports.set(binding.local, {
            specifier: statement.specifier,
            imported: binding.imported,
            local: binding.local,
          });
          add(
            binding.local,
            resolveImportSignature(statement.specifier, binding.imported, false) ??
              `import { ${binding.imported} } from "${statement.specifier}"`,
            "module",
          );
        }
      }
    }
  }

  const walk = (node: any): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    switch (node.kind) {
      case "VarDecl": {
        const declarationKind = node.declarationKind ?? "const";
        for (const binding of node.bindings ?? []) {
          if (binding.name) {
            const type = typeForBinding(info, binding);
            add(binding.name, `${declarationKind} ${binding.name}: ${type}`, "variable");
          } else if (binding.pattern) {
            for (const name of patternNames(binding.pattern)) {
              add(name, `${declarationKind} ${name}: dynamic`, "variable");
            }
          }
        }
        break;
      }
      case "FunctionDeclaration": {
        const ret = info?.functionReturnTypes.get(node);
        add(
          node.name,
          functionSignature(info, node.name, node.params, node.returnType, ret, "function", node.async),
          "function",
        );
        for (const param of node.params ?? []) {
          add(param.name, `${param.name}: ${typeForParameter(info, param)}`, "parameter");
        }
        break;
      }
      case "ClassDeclaration": {
        add(node.name, classSignature(info, node), "class");
        for (const member of node.members ?? []) {
          if (member.kind === "MethodDeclaration") {
            add(
              member.name,
              functionSignature(info, member.name, member.params, member.returnType, undefined, `${node.name}.`),
              "function",
            );
            for (const param of member.params ?? []) {
              add(param.name, `${param.name}: ${typeForParameter(info, param)}`, "parameter");
            }
          } else if (member.kind === "ConstructorDeclaration") {
            for (const param of member.params ?? []) {
              add(param.name, `${param.name}: ${typeForParameter(info, param)}`, "parameter");
            }
          } else if (member.kind === "FieldDeclaration" && member.name) {
            const type = member.typeAnnotation
              ? typeNodeToString(member.typeAnnotation)
              : info?.fieldTypes.get(member)
                ? typeToString(info.fieldTypes.get(member)!)
                : "dynamic";
            add(member.name, `${node.name}.${member.name}: ${type}`, "variable");
          }
        }
        break;
      }
      case "StructDeclaration":
        add(node.name, structSignature(info, node), "class");
        for (const field of node.fields ?? []) {
          const type = field.typeAnnotation ? typeNodeToString(field.typeAnnotation) : "dynamic";
          add(field.name, `${node.name}.${field.name}: ${type}`, "variable");
        }
        break;
      case "EnumDeclaration":
        add(node.name, `enum ${node.name}`, "type");
        break;
      case "InterfaceDeclaration":
        add(node.name, `interface ${node.name}`, "type");
        break;
      case "TypeAliasDeclaration":
        add(node.name, `type ${node.name} = ${typeNodeToString(node.type)}`, "type");
        break;
      default:
        break;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "span" || key === "kind") continue;
      if (key === "params" || key === "bindings") continue;
      walk(value);
    }
  };

  walk(program);
}

function patternNames(pattern: any, acc: string[] = []): string[] {
  if (!pattern) return acc;
  switch (pattern.kind) {
    case "NamePattern":
      if (pattern.name) acc.push(pattern.name);
      break;
    case "RestPattern":
      patternNames(pattern.target, acc);
      break;
    case "ArrayPattern":
      for (const element of pattern.elements ?? []) patternNames(element, acc);
      break;
    case "ObjectPattern":
      for (const prop of pattern.properties ?? []) patternNames(prop.target, acc);
      break;
  }
  return acc;
}

// ---------------------------------------------------------------------------
// Built-in module hover support
// ---------------------------------------------------------------------------

function parseModuleSource(source: string): Program | undefined {
  try {
    return parse(tokenize(source, { file: "<library>" }), "<library>");
  } catch {
    return undefined;
  }
}

function moduleExportSignatures(specifier: string): Map<string, string> | undefined {
  if (!specifier.startsWith("trag/")) return undefined;
  const subpath = specifier.slice("trag/".length);
  const source = EMBEDDED_LIBRARY_SOURCES.get(subpath);
  if (source === undefined) return undefined;
  const ast = parseModuleSource(source);
  if (!ast) return undefined;
  const out = new Map<string, string>();
  for (const statement of ast.body as any[]) {
    if (!statement.exported) continue;
    switch (statement.kind) {
      case "FunctionDeclaration": {
        const params = (statement.params ?? [])
          .map((p: any) => `${p.name}: ${p.typeAnnotation ? typeNodeToString(p.typeAnnotation) : "dynamic"}`)
          .join(", ");
        const ret = statement.returnType ? typeNodeToString(statement.returnType) : "dynamic";
        out.set(
          statement.name,
          `${statement.async ? "async " : ""}function ${statement.name}(${params}): ${ret}`,
        );
        break;
      }
      case "ClassDeclaration":
        out.set(statement.name, classSignature(undefined, statement));
        break;
      case "StructDeclaration":
        out.set(statement.name, structSignature(undefined, statement));
        break;
      case "VarDecl":
        for (const binding of statement.bindings ?? []) {
          if (binding.name) {
            const type = binding.typeAnnotation ? typeNodeToString(binding.typeAnnotation) : "dynamic";
            out.set(binding.name, `${statement.declarationKind} ${binding.name}: ${type}`);
          }
        }
        break;
      default:
        break;
    }
  }
  return out;
}

function resolveImportSignature(
  specifier: string,
  imported: string | undefined,
  namespace: boolean,
): string | undefined {
  const exports = moduleExportSignatures(specifier);
  if (namespace) {
    if (exports) {
      return `module "${specifier}" { ${[...exports.keys()].join(", ")} }`;
    }
    return `module "${specifier}"`;
  }
  if (imported && exports) {
    return exports.get(imported) ?? `import { ${imported} } from "${specifier}"`;
  }
  return undefined;
}

function moduleHover(specifier: string): string | undefined {
  const exports = moduleExportSignatures(specifier);
  if (exports) {
    const names = [...exports.keys()];
    return `module "${specifier}"\nexports: ${names.join(", ")}`;
  }
  if (specifier.startsWith("trag/")) {
    return `module "${specifier}"`;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Position helpers and lexical fallback
// ---------------------------------------------------------------------------

function wordAt(line: string, character: number): { word: string; start: number; end: number } | undefined {
  if (line.length === 0) return undefined;
  const isWordChar = (ch: string | undefined): boolean => ch !== undefined && /[A-Za-z0-9_$?]/.test(ch);
  let index = Math.min(Math.max(character, 0), line.length);
  if (!isWordChar(line[index]) && isWordChar(line[index - 1])) index -= 1;
  if (!isWordChar(line[index])) return undefined;
  let start = index;
  let end = index + 1;
  while (start > 0 && isWordChar(line[start - 1])) start -= 1;
  while (end < line.length && isWordChar(line[end])) end += 1;
  let word = line.slice(start, end);
  if (word.endsWith("?")) word = word.slice(0, -1);
  return { word, start, end };
}

function stringAt(line: string, character: number): string | undefined {
  let quote: string | undefined;
  let start = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) {
        if (character > start && character <= i) {
          return line.slice(start + 1, i);
        }
        quote = undefined;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      start = i;
    }
  }
  return undefined;
}

function lexicalSignatures(source: string): SignatureEntry[] {
  const entries: SignatureEntry[] = [];
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let m: RegExpExecArray | null;
    if ((m = /^\s*(?:export\s+)?(?:async\s+)?(?:function|fn|def)\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*([^{=\n]+))?/.exec(line))) {
      const name = m[1]!;
      const params = (m[2] ?? "").trim();
      const ret = (m[3] ?? "dynamic").trim();
      entries.push({ name, signature: `function ${name}(${params}): ${ret}`, kind: "function" });
    } else if ((m = /^\s*(?:export\s+)?(?:declare\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(line))) {
      entries.push({ name: m[1]!, signature: `class ${m[1]}`, kind: "class" });
    } else if ((m = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*([^=\n]+))?/.exec(line))) {
      entries.push({
        name: m[1]!,
        signature: `const ${m[1]}: ${(m[2] ?? "dynamic").trim()}`,
        kind: "variable",
      });
    } else if ((m = /^\s*(?:export\s+)?struct\s+([A-Za-z_$][\w$]*)/.exec(line))) {
      entries.push({ name: m[1]!, signature: `struct ${m[1]}`, kind: "class" });
    } else if ((m = /^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][\w$]*)/.exec(line))) {
      entries.push({ name: m[1]!, signature: `${m[0].trim()}`, kind: "type" });
    }
    // Import aliases.
    if ((m = /^\s*import\s*(?:\*\s*as\s+([A-Za-z_$][\w$]*)|(?:default\s+)?([A-Za-z_$][\w$]*)|(?:\{([^}]+)\}))?\s*from\s*["']([^"']+)["']/.exec(line))) {
      const specifier = m[4]!;
      if (m[1]) {
        entries.push({
          name: m[1],
          signature: resolveImportSignature(specifier, undefined, true) ?? `module "${specifier}"`,
          kind: "module",
        });
      } else if (m[2]) {
        entries.push({
          name: m[2],
          signature: resolveImportSignature(specifier, "default", false) ?? `import ${m[2]} from "${specifier}"`,
          kind: "module",
        });
      } else if (m[3]) {
        for (const part of m[3].split(",")) {
          const trimmed = part.trim();
          if (!trimmed) continue;
          const [imported, alias] = trimmed.split(/\s+as\s+/);
          const local = (alias ?? imported ?? "").trim();
          const importedName = (imported ?? "").trim();
          if (!local) continue;
          entries.push({
            name: local,
            signature:
              resolveImportSignature(specifier, importedName, false) ??
              `import { ${importedName} } from "${specifier}"`,
            kind: "module",
          });
        }
      }
    }
  }
  return entries;
}

export class LspServer {
  private readonly documents = new Map<string, DocumentState>();
  private shutdownRequested = false;
  public exited = false;

  constructor(
    private readonly send: (message: JsonValue) => void,
    private readonly onExit?: () => void,
  ) {}

  handleMessage(message: any): void {
    if (!message || typeof message !== "object") return;
    const { id, method, params } = message;
    const isRequest = id !== undefined && id !== null;

    try {
      if (method === "initialize") {
        this.respond(id, {
          capabilities: {
            textDocumentSync: {
              openClose: true,
              change: 1,
              save: { includeText: true },
            },
            hoverProvider: true,
            completionProvider: {
              triggerCharacters: [".", ":", "/", '"', "'"],
              resolveProvider: false,
            },
            definitionProvider: true,
            referencesProvider: true,
            renameProvider: { prepareProvider: true },
          },
          serverInfo: { name: "tragscript-lsp", version: "1.12.0" },
        });
        return;
      }
      if (method === "initialized") return;
      if (method === "shutdown") {
        this.shutdownRequested = true;
        this.respond(id, null);
        return;
      }
      if (method === "exit") {
        this.exited = true;
        this.onExit?.();
        return;
      }
      if (method === "textDocument/didOpen") {
        const doc = params?.textDocument;
        if (doc?.uri) {
          this.documents.set(doc.uri, {
            uri: doc.uri,
            text: String(doc.text ?? ""),
            version: doc.version,
          });
          this.publishDiagnostics(doc.uri);
        }
        return;
      }
      if (method === "textDocument/didChange") {
        const uri = params?.textDocument?.uri;
        if (typeof uri !== "string") return;
        const doc = this.documents.get(uri) ?? { uri, text: "" };
        const changes = params?.contentChanges ?? [];
        for (const change of changes) {
          if (change?.range) {
            doc.text = applyContentChange(doc.text, change.range, String(change.text ?? ""));
          } else {
            doc.text = String(change?.text ?? "");
          }
        }
        if (params?.textDocument?.version !== undefined) {
          doc.version = params.textDocument.version;
        }
        this.documents.set(uri, doc);
        this.publishDiagnostics(uri);
        return;
      }
      if (method === "textDocument/didSave") {
        const uri = params?.textDocument?.uri;
        if (typeof uri === "string") {
          const doc = this.documents.get(uri);
          if (doc && typeof params?.text === "string") {
            doc.text = params.text;
          }
          if (doc) this.publishDiagnostics(uri);
        }
        return;
      }
      if (method === "textDocument/hover") {
        const uri = params?.textDocument?.uri;
        const position = params?.position;
        this.respond(id, this.hover(uri, position));
        return;
      }
      if (method === "textDocument/completion") {
        const uri = params?.textDocument?.uri;
        this.respond(id, this.completion(uri));
        return;
      }
      if (method === "textDocument/definition") {
        const uri = params?.textDocument?.uri;
        this.respond(id, this.definition(uri, params?.position));
        return;
      }
      if (method === "textDocument/references") {
        const uri = params?.textDocument?.uri;
        this.respond(id, this.references(uri, params?.position, params?.context));
        return;
      }
      if (method === "textDocument/prepareRename") {
        const uri = params?.textDocument?.uri;
        this.respond(id, this.prepareRename(uri, params?.position));
        return;
      }
      if (method === "textDocument/rename") {
        const uri = params?.textDocument?.uri;
        this.respond(id, this.rename(uri, params?.position, params?.newName));
        return;
      }
      if (isRequest) {
        this.respondError(id, -32601, `Method not found: ${String(method)}`);
      }
    } catch (error) {
      if (isRequest) {
        this.respondError(id, -32603, error instanceof Error ? error.message : String(error));
      }
    }
  }

  private respond(id: unknown, result: unknown): void {
    this.send({ jsonrpc: "2.0", id, result });
  }

  private respondError(id: unknown, code: number, message: string): void {
    this.send({ jsonrpc: "2.0", id, error: { code, message } });
  }

  private analyzeDocument(uri: string): ParseCache {
    const doc = this.documents.get(uri);
    if (!doc) return {};
    const fileName = uriToPath(uri);
    const cache: ParseCache = {};
    try {
      cache.result = compile(doc.text, { fileName, sourceMap: false });
      cache.ast = cache.result.ast;
      cache.info = cache.result.info;
      return cache;
    } catch {
      // Fall back to a syntax-only parse so hover/completion still work on
      // documents that have type errors.
      try {
        const tokens = tokenize(doc.text, { file: fileName });
        cache.ast = parse(tokens, fileName);
      } catch {
        // Ignore parse failures too.
      }
      return cache;
    }
  }

  private publishDiagnostics(uri: string): void {
    const doc = this.documents.get(uri);
    if (!doc) return;
    const diagnostics: LspDiagnostic[] = [];
    const fileName = uriToPath(uri);
    try {
      const result = compile(doc.text, { fileName, sourceMap: false });
      for (const warning of result.warnings) {
        diagnostics.push({
          range: diagnosticRange(warning.line, warning.column, doc.text),
          severity: 2,
          source: "tragscript",
          message: warning.message,
          code: warning.code,
        });
      }
    } catch (error) {
      if (error instanceof CompileError) {
        for (const diagnostic of error.diagnostics) {
          // Keep diagnostics for this file (or all diagnostics when only one
          // file is involved, e.g. unresolved imports).
          if (
            diagnostic.file &&
            diagnostic.file !== fileName &&
            !diagnostic.file.startsWith("<")
          ) {
            continue;
          }
          diagnostics.push(this.toLspDiagnostic(diagnostic, doc.text));
        }
        if (diagnostics.length === 0) {
          diagnostics.push(...error.diagnostics.map((d) => this.toLspDiagnostic(d, doc.text)));
        }
      } else {
        const message = error instanceof Error ? error.message : String(error);
        diagnostics.push({
          range: diagnosticRange(1, 1, doc.text),
          severity: 1,
          source: "tragscript",
          message,
        });
      }
    }
    this.send({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: { uri, diagnostics },
    });
  }

  private toLspDiagnostic(diagnostic: Diagnostic, text: string): LspDiagnostic {
    return {
      range: diagnosticRange(diagnostic.line, diagnostic.column, text),
      severity: 1,
      source: "tragscript",
      message: diagnostic.message,
      code: diagnostic.phase,
    };
  }

  private hover(uri: unknown, position: unknown): unknown {
    if (typeof uri !== "string" || !position || typeof position !== "object") return null;
    const doc = this.documents.get(uri);
    if (!doc) return null;
    const pos = position as LspPosition;
    const lines = doc.text.split(/\r?\n/);
    const lineText = lines[pos.line] ?? "";
    if (lineText.length === 0) return null;

    // Hover over an import specifier string (e.g. "trag/math").
    const stringValue = stringAt(lineText, pos.character);
    if (stringValue && (stringValue.startsWith("trag/") || stringValue.startsWith("."))) {
      const signature = moduleHover(stringValue);
      if (signature) {
        return hoverResult(signature, pos.line, pos.character, pos.character);
      }
    }

    const wordInfo = wordAt(lineText, pos.character);
    if (!wordInfo) return null;
    const name = wordInfo.word;

    const cache = this.analyzeDocument(uri);
    const entries: SignatureEntry[] = [];
    const imports = new Map<string, ImportBindingInfo>();
    if (cache.ast) collectDeclarations(cache.ast, cache.info, entries, imports);
    entries.push(...lexicalSignatures(doc.text));

    const found = entries.find((entry) => entry.name === name);
    const signature = found?.signature;
    if (!signature) return null;

    return {
      contents: { kind: "markdown", value: "```trag\n" + signature + "\n```" },
      range: {
        start: { line: pos.line, character: wordInfo.start },
        end: { line: pos.line, character: wordInfo.end },
      },
    };
  }

  private completion(uri: unknown): unknown {
    const items: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    const add = (
      label: string,
      kind: number,
      detail: string,
      documentation?: string,
    ): void => {
      if (seen.has(label)) return;
      seen.add(label);
      items.push({
        label,
        kind,
        detail,
        ...(documentation ? { documentation } : {}),
      });
    };

    // Keywords.
    for (const keyword of KEYWORDS) {
      add(keyword, 14, "keyword");
    }

    // Document declarations / in-scope variables and functions.
    if (typeof uri === "string") {
      const doc = this.documents.get(uri);
      if (doc) {
        const cache = this.analyzeDocument(uri);
        const entries: SignatureEntry[] = [];
        const imports = new Map<string, ImportBindingInfo>();
        if (cache.ast) collectDeclarations(cache.ast, cache.info, entries, imports);
        entries.push(...lexicalSignatures(doc.text));
        for (const entry of entries) {
          const kind =
            entry.kind === "function"
              ? 3
              : entry.kind === "class"
                ? 7
                : entry.kind === "module"
                  ? 9
                  : entry.kind === "type"
                    ? 25
                    : 6;
          add(entry.name, kind, entry.signature);
        }
      }
    }

    // Built-in array/string methods.
    for (const method of BUILTIN_METHODS) {
      add(method, 2, "built-in array/string method");
    }

    // TRAGScript standard library modules.
    for (const name of EMBEDDED_LIBRARY_NAMES) {
      add(`trag/${name}`, 9, "TRAGScript standard library", `import ... from \"trag/${name}\"`);
    }

    return { isIncomplete: false, items };
  }

  private getWordAtPosition(uri: unknown, position: unknown): { uri: string; name: string; start: number; end: number; line: number } | null {
    if (typeof uri !== "string" || !position || typeof position !== "object") return null;
    const doc = this.documents.get(uri);
    if (!doc) return null;
    const pos = position as LspPosition;
    const lines = doc.text.split(/\r?\n/);
    const lineText = lines[pos.line] ?? "";
    const wordInfo = wordAt(lineText, pos.character);
    if (!wordInfo) return null;
    return { uri, name: wordInfo.word, start: wordInfo.start, end: wordInfo.end, line: pos.line };
  }

  private getTextForUri(uri: string): string | undefined {
    const doc = this.documents.get(uri);
    if (doc) return doc.text;
    const path = uriToPath(uri);
    try {
      if (existsSyncLike(path)) return readFileSync(path, "utf8");
    } catch {}
    return undefined;
  }

  private collectRelevantUris(uri: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (u: string) => { if (!seen.has(u)) { seen.add(u); out.push(u); } };
    add(uri);

    const text = this.getTextForUri(uri) ?? "";
    const basePath = uriToPath(uri);
    for (const spec of extractImportSpecifiers(text)) {
      const resolved = resolveImportPath(basePath, spec);
      if (!resolved) continue;
      const u = pathToUri(resolved);
      if (this.getTextForUri(u) !== undefined) add(u);
    }
    // include other open docs (workspace/open files)
    for (const other of this.documents.keys()) add(other);
    return out;
  }

  private scanIdentifierOccurrences(uri: string, name: string): Array<{ uri: string; range: LspRange; isDeclaration: boolean }> {
    const text = this.getTextForUri(uri);
    if (text === undefined) return [];
    const lines = text.split(/\r?\n/);
    const occs: Array<{ uri: string; range: LspRange; isDeclaration: boolean }> = [];
    const re = new RegExp(`\\b${escapeRegExp(name)}\\b`, "g");
    for (let line = 0; line < lines.length; line++) {
      const lineText = lines[line] ?? "";
      let m: RegExpExecArray | null;
      while ((m = re.exec(lineText))) {
        const start = m.index;
        const end = start + name.length;
        // skip if inside simple string literal on this line (best-effort)
        if (isInLineString(lineText, start)) continue;
        const isDeclaration = isDeclarationOccurrence(lineText, name, start, end, lines, line);
        occs.push({ uri, range: { start: { line, character: start }, end: { line, character: end } }, isDeclaration });
      }
    }
    return occs;
  }

  private allOccurrences(uri: string, name: string): Array<{ uri: string; range: LspRange; isDeclaration: boolean }> {
    const uris = this.collectRelevantUris(uri);
    const all: Array<{ uri: string; range: LspRange; isDeclaration: boolean }> = [];
    for (const u of uris) all.push(...this.scanIdentifierOccurrences(u, name));
    return all;
  }

  private definition(uri: unknown, position: unknown): unknown {
    const word = this.getWordAtPosition(uri, position);
    if (!word) return null;
    const occs = this.allOccurrences(word.uri, word.name);
    const decls = occs.filter((o) => o.isDeclaration);
    const targets = decls.length > 0 ? decls : occs;
    if (targets.length === 0) return null;
    // Prefer actual declarations over import bindings; then prefer same-file.
    targets.sort((a, b) => {
      const aImport = this.lineLooksLikeImport(a.uri, a.range.start.line) ? 1 : 0;
      const bImport = this.lineLooksLikeImport(b.uri, b.range.start.line) ? 1 : 0;
      if (aImport !== bImport) return aImport - bImport;
      const aSame = a.uri === word.uri ? 0 : 1;
      const bSame = b.uri === word.uri ? 0 : 1;
      return aSame - bSame;
    });
    const t = targets[0]!;
    return { uri: t.uri, range: t.range };
  }

  private lineLooksLikeImport(uri: string, line: number): boolean {
    const text = this.getTextForUri(uri);
    if (text === undefined) return false;
    const lineText = text.split(/\r?\n/)[line] ?? "";
    return /^\s*(import|from)\b/.test(lineText);
  }

  private references(uri: unknown, position: unknown, context: unknown): unknown {
    const word = this.getWordAtPosition(uri, position);
    if (!word) return [];
    const includeDecl = (context as any)?.includeDeclaration !== false;
    const occs = this.allOccurrences(word.uri, word.name).filter((o) => includeDecl || !o.isDeclaration);
    return occs.map((o) => ({ uri: o.uri, range: o.range }));
  }

  private prepareRename(uri: unknown, position: unknown): unknown {
    const word = this.getWordAtPosition(uri, position);
    if (!word) return null;
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(word.name)) return null;
    return {
      range: { start: { line: word.line, character: word.start }, end: { line: word.line, character: word.end } },
      placeholder: word.name,
    };
  }

  private rename(uri: unknown, position: unknown, newName: unknown): unknown {
    const word = this.getWordAtPosition(uri, position);
    if (!word || typeof newName !== "string") return null;
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(newName)) return null;
    const occs = this.allOccurrences(word.uri, word.name);
    const changes: Record<string, Array<{ range: LspRange; newText: string }>> = {};
    for (const occ of occs) {
      (changes[occ.uri] ??= []).push({ range: occ.range, newText: newName });
    }
    return { changes };
  }
}

function hoverResult(signature: string, line: number, startChar: number, endChar: number): unknown {
  return {
    contents: { kind: "markdown", value: "```trag\n" + signature + "\n```" },
    range: {
      start: { line, character: Math.max(0, startChar) },
      end: { line, character: Math.max(startChar + 1, endChar) },
    },
  };
}

function applyContentChange(text: string, range: LspRange, replacement: string): string {
  const lines = text.split("\n");
  const offsetAt = (pos: LspPosition): number => {
    let offset = 0;
    const maxLine = Math.min(pos.line, lines.length);
    for (let i = 0; i < maxLine; i++) offset += (lines[i]?.length ?? 0) + 1;
    offset += Math.min(pos.character, lines[maxLine]?.length ?? 0);
    return offset;
  };
  const start = offsetAt(range.start);
  const end = offsetAt(range.end);
  return text.slice(0, start) + replacement + text.slice(end);
}

function pathToUri(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  if (/^[A-Za-z]:\//.test(normalized)) return `file:///${encodeURI(normalized)}`;
  return `file://${encodeURI(normalized)}`;
}

function existsSyncLike(path: string): boolean {
  try { return existsSync(path); } catch { return false; }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isInLineString(line: string, index: number): boolean {
  let quote: string | null = null;
  for (let i = 0; i < index && i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === "\\") { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    if (ch === "/" && line[i + 1] === "/") return false;
  }
  return quote !== null;
}

function extractImportSpecifiers(text: string): string[] {
  const specs: string[] = [];
  const re = /\b(?:import|from)\s+(?:[^"'\n]*?\s+from\s+)?["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) specs.push(m[1]!);
  const re2 = /\bfrom\s+["']([^"']+)["']\s+import\b/g;
  while ((m = re2.exec(text))) specs.push(m[1]!);
  return specs;
}

function resolveImportPath(baseFile: string, spec: string): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const base = dirname(baseFile);
  const candidates = [resolvePath(base, spec)];
  if (!/\.(tgs|trag|tragscript)$/i.test(spec)) {
    candidates.push(resolvePath(base, spec + ".tgs"));
    candidates.push(resolvePath(base, spec + ".trag"));
    candidates.push(resolvePath(base, spec + ".tragscript"));
  } else {
    const noExt = spec.replace(/\.(tgs|trag|tragscript)$/i, "");
    candidates.push(resolvePath(base, noExt + ".tgs"));
    candidates.push(resolvePath(base, noExt + ".trag"));
    candidates.push(resolvePath(base, noExt + ".tragscript"));
  }
  for (const c of candidates) if (existsSyncLike(c)) return c;
  return candidates[0];
}

function isDeclarationOccurrence(lineText: string, name: string, start: number, end: number, lines: string[], line: number): boolean {
  const before = lineText.slice(0, start);
  const after = lineText.slice(end);
  if (/\b(?:function|fn|def|class|struct|enum|interface|type|impl|schema|operation)\s+$/.test(before)) return true;
  if (/\b(?:const|let|var|mut|val|local)\s+$/.test(before)) return true;
  if (/\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|fn|def|class|struct|enum|interface|type|const|let|var)?\s*$/.test(before)) return true;
  if (/\bimport\s+(?:\*\s+as\s+)?$/.test(before)) return true;
  if (/\bimport\s*\{[^}]*$/.test(before)) {
    if (/\b(?:as\s+)$/.test(before)) return true;
    if (/^\s*(?:,|\}|$)/.test(after) || /^\s+as\s+/.test(after)) return true;
  }
  if (/^\s*$/.test(before) && (/^\s*\(/.test(after) || /^\s*:/.test(after) || /^\s*=/.test(after))) return true;
  if (/[(,]\s*$/.test(before) && (/^\s*:/.test(after) || /^\s*[),=]/.test(after))) {
    // only treat as param decl in function/method/constructor signature contexts
    if (/\b(?:function|fn|def|constructor|get|set)\b/.test(lineText)) return true;
    // method shorthand with typed signature: name(a: T): R { ... }
    if (/^\s*(?:async\s+)?[A-Za-z_$][\w$?]*\s*\(/.test(lineText) && /\)\s*[:{]/.test(lineText)) return true;
    return false;
  }
  if (/\b(?:get|set)\s+$/.test(before) && /^\s*\(/.test(after)) return true;
  if (/\bfor\s*\(\s*(?:const|let|var)?\s*$/.test(before)) return true;
  if (/\bcatch\s*\(\s*$/.test(before)) return true;
  // top-level-ish `name = ...` at line start is ambiguous; don't mark as decl
  return false;
}

// ---------------------------------------------------------------------------
// JSON-RPC stdio transport (Content-Length framing)
// ---------------------------------------------------------------------------

export interface LspTransportIo {
  input?: any;
  output?: any;
  onExit?: () => void;
}

export function runLspServer(io: LspTransportIo = {}): void {
  const input = io.input ?? process.stdin;
  const output = io.output ?? process.stdout;

  const send = (message: JsonValue): void => {
    const body = JSON.stringify(message);
    const header = `Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n`;
    output.write(header + body);
  };

  const server = new LspServer(send, () => {
    if (io.onExit) io.onExit();
    else {
      // Give pending writes a moment to flush before exiting.
      setImmediate(() => process.exit(0));
    }
  });

  let buffer = Buffer.alloc(0);

  const processBuffer = (): void => {
    while (true) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      let separatorLength = 4;
      let end = headerEnd;
      if (headerEnd === -1) {
        const lfEnd = buffer.indexOf("\n\n");
        if (lfEnd === -1) return;
        end = lfEnd;
        separatorLength = 2;
      }
      const headerText = buffer.slice(0, end).toString("utf8");
      const lengthMatch = /Content-Length:\s*(\d+)/i.exec(headerText);
      if (!lengthMatch) {
        // Drop malformed header block.
        buffer = buffer.slice(end + separatorLength);
        continue;
      }
      const contentLength = Number(lengthMatch[1]);
      const bodyStart = end + separatorLength;
      if (buffer.length < bodyStart + contentLength) return;
      const bodyText = buffer.slice(bodyStart, bodyStart + contentLength).toString("utf8");
      buffer = buffer.slice(bodyStart + contentLength);
      try {
        const message = JSON.parse(bodyText);
        server.handleMessage(message);
      } catch {
        // Ignore invalid JSON frames.
      }
    }
  };

  input.on("data", (chunk: Buffer | string) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    buffer = Buffer.concat([buffer, buf]);
    processBuffer();
  });

  input.on("end", () => {
    if (!server.exited) {
      // stdin closed; nothing more to serve.
    }
  });
}

if (typeof process !== "undefined" && process.argv?.[1]?.endsWith("lsp.ts")) {
  runLspServer();
}
