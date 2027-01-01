// One-command language switcher: converts TypeScript/JavaScript, Python, Ruby,
// and Lua sources into idiomatic TRAGScript (.trag).
//
// This module is Node-oriented (it reads/writes files for the CLI) but the
// pure `convertSource()` helper has no Node dependencies.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { writeFileSafe } from "./fs-safe.ts";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

export type SourceLanguage = "typescript" | "javascript" | "python" | "ruby" | "lua";

export interface SwitchConversion {
  source: string;
  language: SourceLanguage;
  notes: string[];
}

export interface SwitchFileResult {
  input: string;
  output?: string;
  language?: SourceLanguage;
  status: "converted" | "skipped" | "error";
  notes: string[];
  error?: string;
}

export interface SwitchRunResult {
  results: SwitchFileResult[];
  notes: string[];
  exitCode: number;
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".trag_modules"]);

const EXTENSION_LANGUAGE: Readonly<Record<string, SourceLanguage>> = {
  ".ts": "typescript",
  ".tsx": "typescript",
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".py": "python",
  ".pyw": "python",
  ".rb": "ruby",
  ".lua": "lua",
};

export function detectLanguage(filePath: string): SourceLanguage | undefined {
  if (filePath.endsWith(".d.ts")) return "typescript";
  return EXTENSION_LANGUAGE[extname(filePath).toLowerCase()];
}

function normalizeLanguage(language: string): SourceLanguage {
  switch (language.toLowerCase()) {
    case "ts":
    case "tsx":
    case "typescript":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
    case "javascript":
      return "javascript";
    case "py":
    case "python":
      return "python";
    case "rb":
    case "ruby":
      return "ruby";
    case "lua":
      return "lua";
    default:
      throw new Error(`Unsupported source language: ${language}`);
  }
}

interface TransformScanOptions {
  commentStyle: "slash" | "hash" | "lua";
  tripleQuotes?: boolean;
  transformString?: (raw: string) => string;
}

/**
 * Applies `transformCode` to the parts of a source string that are not string
 * literals or comments. Comment markers from Python/Ruby (`#`) and Lua (`--`)
 * are normalized to `//`.
 */
function transformCodeOnly(
  source: string,
  options: TransformScanOptions,
  transformCode: (code: string) => string,
): string {
  let out = "";
  let code = "";
  const flushCode = () => {
    if (code.length > 0) {
      out += transformCode(code);
      code = "";
    }
  };

  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    // Comments.
    if (options.commentStyle === "slash" && ch === "/" && next === "/") {
      flushCode();
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      out += source.slice(i, stop);
      i = stop;
      continue;
    }
    if (options.commentStyle === "slash" && ch === "/" && next === "*") {
      flushCode();
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop);
      i = stop;
      continue;
    }
    if (options.commentStyle === "hash" && ch === "#") {
      flushCode();
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      out += "//" + source.slice(i + 1, stop);
      i = stop;
      continue;
    }
    if (options.commentStyle === "lua" && ch === "-" && next === "-") {
      flushCode();
      if (source.startsWith("--[[", i)) {
        const end = source.indexOf("]]", i + 4);
        const stop = end === -1 ? source.length : end + 2;
        out += "/*" + source.slice(i + 4, end === -1 ? stop : end) + (end === -1 ? "" : "*/");
        i = stop;
        continue;
      }
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      out += "//" + source.slice(i + 2, stop);
      i = stop;
      continue;
    }

    // Triple-quoted strings (Python).
    if (
      options.tripleQuotes &&
      (ch === '"' || ch === "'") &&
      source.startsWith(ch.repeat(3), i)
    ) {
      flushCode();
      const marker = ch.repeat(3);
      const end = source.indexOf(marker, i + 3);
      const stop = end === -1 ? source.length : end + 3;
      const raw = source.slice(i, stop);
      out += options.transformString ? options.transformString(raw) : raw;
      i = stop;
      continue;
    }

    // Single/double/template strings.
    if (ch === '"' || ch === "'" || ch === "`") {
      flushCode();
      let j = i + 1;
      while (j < source.length) {
        const c = source[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === ch) {
          j += 1;
          break;
        }
        if (c === "\n" && ch !== "`") break;
        j += 1;
      }
      const raw = source.slice(i, Math.min(j, source.length));
      out += options.transformString ? options.transformString(raw) : raw;
      i = Math.min(j, source.length);
      continue;
    }

    code += ch;
    i += 1;
  }
  flushCode();
  return out;
}

function appendBeforeLineComment(line: string, suffix: string): string {
  const idx = line.indexOf("//");
  if (idx === -1) {
    return line.replace(/\s+$/, "") + suffix;
  }
  const code = line.slice(0, idx).replace(/\s+$/, "");
  const comment = line.slice(idx);
  return `${code}${suffix} ${comment}`;
}

function ensureFinalNewline(text: string): string {
  if (text.length === 0) return text;
  return text.replace(/\n+$/, "") + "\n";
}

// ---------------------------------------------------------------------------
// TypeScript / JavaScript
// ---------------------------------------------------------------------------

function stripTsTypeAliases(source: string, notes: string[]): string {
  const lines = source.split("\n");
  const out: string[] = [];
  let removing = false;
  let balance = 0;
  let typeName = "";
  for (const line of lines) {
    if (removing) {
      const opened = (line.match(/[{([]/g) ?? []).length;
      const closed = (line.match(/[})\]]/g) ?? []).length;
      balance += opened - closed;
      const endsWithContinuation = /(?:\||&|,|=|\()\s*$/.test(line.trimEnd());
      if (balance <= 0 && !endsWithContinuation) {
        removing = false;
        if (typeName) notes.push(`Stripped TypeScript type alias '${typeName}' (types are structural in TRAGScript).`);
      }
      continue;
    }
    const match = /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*=/.exec(line);
    if (!match) {
      out.push(line);
      continue;
    }
    typeName = match[1] ?? "type";
    const rest = line.slice(match.index + match[0].length);
    const opened = (rest.match(/[{([]/g) ?? []).length;
    const closed = (rest.match(/[})\]]/g) ?? []).length;
    balance = opened - closed;
    const endsWithContinuation = /(?:\||&|,|=|\()\s*$/.test(rest.trimEnd());
    if (balance > 0 || endsWithContinuation) {
      removing = true;
    } else {
      notes.push(`Stripped TypeScript type alias '${typeName}' (types are structural in TRAGScript).`);
    }
  }
  if (removing) {
    notes.push(`Stripped TypeScript type alias '${typeName}' (types are structural in TRAGScript).`);
  }
  return out.join("\n");
}

function countNetBraces(line: string): number {
  let protectedLine = "";
  transformCodeOnly(line, { commentStyle: "slash" }, (code) => {
    protectedLine += code;
    return code;
  });
  let net = 0;
  for (const ch of protectedLine) {
    if (ch === "{") net += 1;
    else if (ch === "}") net -= 1;
  }
  return net;
}

function convertTsClassMembers(source: string): string {
  const lines = source.split("\n");
  const out: string[] = [];
  let depth = 0;
  const classDepths: number[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    let current = line;
    const insideClass =
      classDepths.length > 0 && depth === classDepths[classDepths.length - 1];

    if (
      insideClass &&
      trimmed.length > 0 &&
      !trimmed.startsWith("//") &&
      !trimmed.startsWith("/*") &&
      !trimmed.startsWith("*") &&
      !/^(?:public|private|protected|internal|static|async)?\s*(?:constructor|function|fn|def|get|set)\b/.test(trimmed) &&
      !/\bfunction\b|=>/.test(trimmed)
    ) {
      // TS class field without a declaration keyword: `name: string = "x"`.
      const fieldMatch =
        /^(\s*)((?:(?:public|private|protected|internal)\s+)?(?:static\s+)?(?:readonly\s+)?)([A-Za-z_$][\w$]*)(\??\s*:\s*[^(){}]+?(?:=\s*[^;]+)?)(;?)\s*$/.exec(
          line,
        );
      if (fieldMatch) {
        const indent = fieldMatch[1] ?? "";
        const modifiers = (fieldMatch[2] ?? "").replace(/\breadonly\s+/g, "");
        const name = fieldMatch[3] ?? "";
        const typeAndInit = fieldMatch[4] ?? "";
        const semi = fieldMatch[5] ?? "";
        current = `${indent}${modifiers}var ${name}${typeAndInit}${semi}`;
      }
    }

    // Constructor parameter properties: `constructor(public x: number)`.
    current = current.replace(
      /\b(constructor|function)\s*\(([^)]*)\)/g,
      (_match, keyword: string, params: string) => {
        const converted = params.replace(
          /\b(?:public|private|protected|readonly)\s+([A-Za-z_$][\w$]*)/g,
          "var $1",
        );
        return `${keyword}(${converted})`;
      },
    );

    out.push(current);

    const classHeader = /^\s*(?:export\s+)?class\b/.test(line);
    depth += countNetBraces(current);
    if (classHeader) classDepths.push(depth);
    while (classDepths.length > 0 && depth < classDepths[classDepths.length - 1]!) {
      classDepths.pop();
    }
  }
  return out.join("\n");
}

function rewriteRelativeImports(source: string): string {
  const toTrag = (specifier: string): string =>
    specifier.replace(/\.(?:tsx?|jsx?|mjs|cjs)$/i, ".tgs");
  let out = source.replace(
    /(\bfrom\s*["'])(\.[^"']+)(["'])/g,
    (_m, before: string, spec: string, after: string) =>
      `${before}${toTrag(spec)}${after}`,
  );
  out = out.replace(
    /(\bimport\s*["'])(\.[^"']+)(["'])/g,
    (_m, before: string, spec: string, after: string) =>
      `${before}${toTrag(spec)}${after}`,
  );
  out = out.replace(
    /(\b(?:require|import)\s*\(\s*["'])(\.[^"']+)(["']\s*\))/g,
    (_m, before: string, spec: string, after: string) =>
      `${before}${toTrag(spec)}${after}`,
  );
  return out;
}

// ---------------------------------------------------------------------------
// Python
// ---------------------------------------------------------------------------

function convertPythonType(typeText: string): string {
  const t = typeText.trim();
  switch (t) {
    case "str":
      return "String";
    case "int":
      return "int";
    case "float":
      return "double";
    case "bool":
      return "bool";
    case "None":
      return "void";
    case "list":
      return "dynamic[]";
    case "dict":
      return "dynamic";
    case "any":
    case "Any":
      return "*";
    default:
      if (t.startsWith("list[") && t.endsWith("]")) {
        return `${convertPythonType(t.slice(5, -1))}[]`;
      }
      if (t.startsWith("List[") && t.endsWith("]")) {
        return `${convertPythonType(t.slice(5, -1))}[]`;
      }
      if (t.startsWith("Optional[") && t.endsWith("]")) {
        return convertPythonType(t.slice(9, -1));
      }
      return t;
  }
}

function convertPythonParams(paramsText: string): { params: string; names: string[] } {
  const trimmed = paramsText.trim();
  if (trimmed.length === 0) return { params: "", names: [] };
  const rawParams: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of trimmed) {
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      rawParams.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) rawParams.push(current);

  const converted: string[] = [];
  const names: string[] = [];
  for (let index = 0; index < rawParams.length; index++) {
    let param = rawParams[index]!.trim();
    if (param.length === 0) continue;
    // Drop the Python `self` receiver.
    if (index === 0 && param === "self") continue;
    const defaultSplit = param.split("=");
    const left = defaultSplit[0]!.trim();
    const defaultValue = defaultSplit.length > 1 ? defaultSplit.slice(1).join("=").trim() : undefined;
    const colon = left.indexOf(":");
    let name = left;
    let type: string | undefined;
    if (colon !== -1) {
      name = left.slice(0, colon).trim();
      type = convertPythonType(left.slice(colon + 1));
    }
    name = name.replace(/^\*+/, "");
    names.push(name);
    let out = name;
    if (type) out += `: ${type}`;
    if (defaultValue !== undefined) out += ` = ${convertPythonTokens(defaultValue)}`;
    converted.push(out);
  }
  return { params: converted.join(", "), names };
}

function convertFStrings(line: string): string {
  return line.replace(
    /(\b[fF])(["'])((?:\\.|(?!\2).)*)\2/g,
    (_m, _prefix: string, quote: string, body: string) => {
      const placeholderOpen = "\u0001";
      const placeholderClose = "\u0002";
      let converted = body
        .replace(/\{\{/g, placeholderOpen)
        .replace(/\}\}/g, placeholderClose)
        .replace(/\{([^{}]+)\}/g, (_all, expr: string) => `#{${expr}}`)
        .replace(/\u0001/g, "{")
        .replace(/\u0002/g, "}");
      return `${quote}${converted}${quote}`;
    },
  );
}

function convertPythonTokens(code: string): string {
  let out = code;
  out = out.replace(/\bNone\b/g, "null");
  out = out.replace(/\bTrue\b/g, "true");
  out = out.replace(/\bFalse\b/g, "false");
  out = out.replace(/\bprint\s*\(/g, "say(");
  out = out.replace(/\bis\s+not\b/g, "isnt");
  out = out.replace(/\bself\./g, "this.");
  return out;
}

function splitPythonComment(line: string): { code: string; comment?: string } {
  let inString: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inString) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === inString) inString = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === "#") {
      return {
        code: line.slice(0, i),
        comment: "//" + line.slice(i + 1),
      };
    }
  }
  return { code: line };
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) parts.push(current.trim());
  return parts;
}

interface PyBlock {
  indent: number;
  isFunction?: boolean;
  savedDeclared?: Set<string>;
}

function convertPython(source: string): SwitchConversion {
  const notes: string[] = [];
  const rawLines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  const blocks: PyBlock[] = [];
  let declared = new Set<string>();
  let statementDepth = 0;
  let sawImport = false;
  let sawSelf = false;

  const indentForLevel = (level: number): string => "  ".repeat(Math.max(0, level));

  const popBlock = () => {
    const block = blocks.pop()!;
    if (block.isFunction && block.savedDeclared) declared = block.savedDeclared;
    return block;
  };

  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex++) {
    const rawLine = rawLines[lineIndex]!.replace(/\t/g, "    ");
    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      out.push("");
      continue;
    }

    const indent = rawLine.length - rawLine.trimStart().length;

    // Full-line comments.
    if (trimmed.startsWith("#")) {
      let level = blocks.length;
      while (blocks.length > 0 && indent <= blocks[blocks.length - 1]!.indent) {
        // Comments at a lower indentation visually align with the outer block.
        level = blocks.length - 1;
        break;
      }
      out.push(`${indentForLevel(Math.max(0, level))}//${trimmed.slice(1)}`);
      continue;
    }

    const { code: codePart, comment } = splitPythonComment(trimmed);
    const codeTrim = codePart.trim();
    if (codeTrim.length === 0) {
      out.push(comment ?? "");
      continue;
    }

    const isClause = /^(?:else\s*:|elif\b|except\b|finally\s*:)/.test(codeTrim);
    let closingPrefix = "";
    let closedCount = 0;

    if (isClause) {
      while (blocks.length > 0 && blocks[blocks.length - 1]!.indent >= indent) {
        popBlock();
        closedCount += 1;
      }
      if (closedCount > 0) closingPrefix = `${indentForLevel(blocks.length)}} `;
    } else {
      while (blocks.length > 0 && indent <= blocks[blocks.length - 1]!.indent) {
        popBlock();
        out.push(`${indentForLevel(blocks.length)}}`);
      }
    }
    void statementDepth;

    let convertedHeader: string | undefined;
    let opensBlock = false;
    let isFunctionHeader = false;
    let functionParams: string[] = [];
    let headerComment = comment;

    // Header forms.
    let m: RegExpExecArray | null;
    if ((m = /^async\s+def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?:->\s*(.+?))?\s*:$/.exec(codeTrim))) {
      sawSelf = sawSelf || /\bself\b/.test(codeTrim);
      const convertedParams = convertPythonParams(m[2] ?? "");
      functionParams = convertedParams.names;
      const ret = m[3] ? `: ${convertPythonType(m[3])}` : "";
      convertedHeader = `async function ${m[1]}(${convertedParams.params})${ret} {`;
      opensBlock = true;
      isFunctionHeader = true;
    } else if ((m = /^def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*(?:->\s*(.+?))?\s*:$/.exec(codeTrim))) {
      sawSelf = sawSelf || /\bself\b/.test(codeTrim);
      const convertedParams = convertPythonParams(m[2] ?? "");
      functionParams = convertedParams.names;
      const ret = m[3] ? `: ${convertPythonType(m[3])}` : "";
      convertedHeader = `fn ${m[1]}(${convertedParams.params})${ret} {`;
      opensBlock = true;
      isFunctionHeader = true;
    } else if ((m = /^class\s+([A-Za-z_]\w*)\s*(?:\((.*?)\))?\s*:$/.exec(codeTrim))) {
      const bases = (m[2] ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && part !== "object");
      const base = bases.length > 0 ? ` extends ${bases[0]}` : "";
      convertedHeader = `class ${m[1]}${base} {`;
      opensBlock = true;
    } else if ((m = /^elif\s+(.+?)\s*:$/.exec(codeTrim))) {
      convertedHeader = `elsif (${convertPythonTokens(m[1] ?? "")}) {`;
      opensBlock = true;
    } else if (/^else\s*:$/.test(codeTrim)) {
      convertedHeader = `else {`;
      opensBlock = true;
    } else if ((m = /^if\s+(.+?)\s*:$/.exec(codeTrim))) {
      convertedHeader = `if (${convertPythonTokens(m[1] ?? "")}) {`;
      opensBlock = true;
    } else if ((m = /^while\s+(.+?)\s*:$/.exec(codeTrim))) {
      convertedHeader = `while (${convertPythonTokens(m[1] ?? "")}) {`;
      opensBlock = true;
    } else if ((m = /^for\s+([A-Za-z_]\w*)\s+in\s+(.+?)\s*:$/.exec(codeTrim))) {
      const variable = m[1] ?? "item";
      const iterable = (m[2] ?? "").trim();
      const rangeMatch = /^range\s*\((.*)\)$/.exec(iterable);
      if (rangeMatch) {
        const args = splitTopLevelCommas(rangeMatch[1] ?? "");
        let start = "0";
        let end = "0";
        let step: string | undefined;
        if (args.length === 1) {
          end = args[0]!;
        } else if (args.length >= 2) {
          start = args[0]!;
          end = args[1]!;
          if (args.length >= 3) step = args[2]!;
        }
        const stepPart = step !== undefined ? ` step ${convertPythonTokens(step)}` : "";
        convertedHeader = `for (${variable} in ${convertPythonTokens(start)}..<${convertPythonTokens(end)}${stepPart}) {`;
      } else {
        convertedHeader = `for (${variable} of ${convertPythonTokens(iterable)}) {`;
      }
      declared.add(variable);
      opensBlock = true;
    } else if (/^try\s*:$/.test(codeTrim)) {
      convertedHeader = `try {`;
      opensBlock = true;
    } else if ((m = /^except\s+(.+?)\s+as\s+([A-Za-z_]\w*)\s*:$/.exec(codeTrim))) {
      convertedHeader = `catch (${m[2]}) {`;
      declared.add(m[2] ?? "");
      opensBlock = true;
    } else if (/^except(?:\s+.+)?\s*:$/.test(codeTrim)) {
      convertedHeader = `catch {`;
      opensBlock = true;
    } else if (/^finally\s*:$/.test(codeTrim)) {
      convertedHeader = `finally {`;
      opensBlock = true;
    } else if (/^(?:import|from)\s+/.test(codeTrim)) {
      sawImport = true;
      notes.push(`Python import '${codeTrim}' requires manual conversion to TRAGScript import syntax (line ${lineIndex + 1}).`);
      out.push(`${indentForLevel(blocks.length)}// TODO(switch): ${codeTrim}${headerComment ? ` ${headerComment}` : ""}`);
      continue;
    } else if (/^with\s+.+:$/.test(codeTrim)) {
      notes.push(`Python 'with' block on line ${lineIndex + 1} was converted to a plain block; review resource cleanup manually.`);
      convertedHeader = `{`;
      opensBlock = true;
    } else if (/^@/.test(codeTrim)) {
      notes.push(`Python decorator '${codeTrim}' requires manual review (line ${lineIndex + 1}).`);
      out.push(`${indentForLevel(blocks.length)}// ${codeTrim}`);
      continue;
    }

    if (convertedHeader !== undefined) {
      const level = blocks.length;
      const lineOut = closingPrefix.length > 0
        ? `${closingPrefix}${convertedHeader}${headerComment ? ` ${headerComment}` : ""}`
        : `${indentForLevel(level)}${convertedHeader}${headerComment ? ` ${headerComment}` : ""}`;
      out.push(lineOut);
      const block: PyBlock = { indent };
      if (isFunctionHeader) {
        block.isFunction = true;
        block.savedDeclared = declared;
        declared = new Set(functionParams);
      }
      blocks.push(block);
      continue;
    }

    // Regular body line.
    if (/^[A-Za-z_]\w*\s*=(?!=)/.test(codeTrim)) {
      const assign = /^([A-Za-z_]\w*)\s*=(?!=)\s*(.*)$/.exec(codeTrim)!;
      const name = assign[1]!;
      if (!declared.has(name)) {
        declared.add(name);
        const commentSuffix = comment ?? "";
        const converted = convertFStrings(assign[2] ?? "");
        let body = transformCodeOnly(
          converted,
          { commentStyle: "hash" },
          (code) => convertPythonTokens(code),
        );
        out.push(
          `${indentForLevel(blocks.length)}var ${name} = ${body}${commentSuffix ? ` ${commentSuffix}` : ""}`.replace(/\s+$/, ""),
        );
        continue;
      }
    }
    if (/^[A-Za-z_]\w*\s*:\s*[^=]+=/.test(codeTrim)) {
      const typed = /^([A-Za-z_]\w*)\s*:\s*([^=]+?)\s*=(?!=)\s*(.*)$/.exec(codeTrim);
      if (typed) {
        const name = typed[1]!;
        const type = convertPythonType(typed[2] ?? "");
        const value = transformCodeOnly(
          convertFStrings(typed[3] ?? ""),
          { commentStyle: "hash" },
          (code) => convertPythonTokens(code),
        );
        const suffix = comment ? ` ${comment}` : "";
        if (!declared.has(name)) {
          declared.add(name);
          out.push(`${indentForLevel(blocks.length)}var ${name}: ${type} = ${value}${suffix}`);
        } else {
          out.push(`${indentForLevel(blocks.length)}${name} = ${value}${suffix}`);
        }
        continue;
      }
    }

    const withF = convertFStrings(codeTrim);
    const convertedBody = transformCodeOnly(
      withF,
      { commentStyle: "hash" },
      (code) => convertPythonTokens(code),
    );
    const commentOut = headerComment ? ` ${headerComment}` : "";
    out.push(`${closingPrefix}${indentForLevel(blocks.length)}${convertedBody}${commentOut}`);
  }

  while (blocks.length > 0) {
    popBlock();
    out.push(`${indentForLevel(blocks.length)}}`);
  }

  if (sawImport) {
    // Per-line import notes are already recorded.
  }
  if (sawSelf) {
    notes.push("Converted Python 'self.' to TRAGScript 'this.' and removed the self parameter.");
  }
  if (/\b(?:lambda|yield|with|global|nonlocal)\b/.test(source)) {
    notes.push("Review Python-only features (lambda/yield/with/global/nonlocal) where used.");
  }

  return {
    source: ensureFinalNewline(out.join("\n").replace(/\n{3,}/g, "\n\n")),
    language: "python",
    notes,
  };
}

// ---------------------------------------------------------------------------
// Ruby
// ---------------------------------------------------------------------------

function convertRubyCode(code: string): string {
  let out = code;
  out = out.replace(/(?<![\w$])@([A-Za-z_]\w*)/g, "this.$1");
  out = out.replace(/\bnil\b/g, "null");
  out = out.replace(/\bputs\s*\(/g, "say(");
  return out;
}

function convertRuby(source: string): SwitchConversion {
  const notes: string[] = [];
  let text = source.replace(/\r\n?/g, "\n");

  text = transformCodeOnly(
    text,
    {
      commentStyle: "hash",
      transformString: (raw) =>
        raw.replace(/#\{([^}]*)\}/g, (_m, expr: string) => `#{${convertRubyCode(expr)}}`),
    },
    (code) => convertRubyCode(code),
  );

  const lines = text.split("\n");
  const out: string[] = [];
  let sawRequire = false;
  const declared = new Set<string>();

  for (const line of lines) {
    let current = line;
    const leading = /^(\s*)/.exec(current)?.[1] ?? "";
    const trimmed = current.trimStart();

    if (/^require(?:_relative)?\b/.test(trimmed)) {
      sawRequire = true;
      notes.push(`Ruby '${trimmed.trim()}' requires conversion to a TRAGScript import.`);
      out.push(`${leading}// TODO(switch): ${trimmed}`);
      continue;
    }

    // Bare `puts "hello"` / `puts value` calls.
    const barePuts = /^(\s*)puts(?:\s+(.*))?$/.exec(current);
    if (barePuts) {
      const args = (barePuts[2] ?? "").trim();
      current = `${barePuts[1] ?? ""}say(${args})`;
    } else {
      current = current.replace(/\bputs\b/g, "say");
    }

    // `def foo(a, b)` -> `fn foo(a, b) do`
    const defMatch = /^(\s*)def\s+(?:self\.)?([A-Za-z_]\w*[!?=]?)\s*(\([^)]*\))?\s*$/.exec(current);
    if (defMatch) {
      const params = defMatch[3] ?? "";
      current = `${defMatch[1] ?? ""}fn ${defMatch[2]}${params} do`;
      for (const param of params.replace(/[()]/g, "").split(",")) {
        const name = param.trim().split(/[=:]/)[0]?.trim();
        if (name && /^[A-Za-z_][\w]*$/.test(name)) declared.add(name);
      }
    } else {
      current = current.replace(/^(\s*)def\s+(?:self\.)?([A-Za-z_]\w*[!?=]?)/, "$1fn $2");
    }

    // `unless cond` -> `if not (cond) do`
    const unlessMatch = /^(\s*)unless\s+(.+?)(?:\s+do)?\s*$/.exec(current);
    if (unlessMatch) {
      const body = (unlessMatch[2] ?? "").replace(/\s+then\s*$/, "");
      current = `${unlessMatch[1] ?? ""}if not (${body}) do`;
    }

    // Ensure Ruby `if`/`elsif`/`while`/`until`/`class` block headers have `do`.
    const blockHeader =
      /^(\s*)((?:if|elsif|while|until|class)\b.+?)(?:\s+then)?\s*$/.exec(current);
    if (blockHeader) {
      const head = (blockHeader[2] ?? "").trimEnd();
      if (!/\bdo\s*$/.test(head) && !head.endsWith("{")) {
        current = appendBeforeLineComment(`${blockHeader[1] ?? ""}${head}`, " do");
      }
    }

    // Ruby bare assignment: declare local variables with `var` on first use.
    const bareAssign = /^(\s*)([A-Za-z_]\w*)\s*=(?!=)\s*(.*)$/.exec(current);
    if (
      bareAssign &&
      !/^(?:var|const|let|if|unless|while|until|for|return|case|when|elsif|else)\b/.test(
        (bareAssign[2] ?? ""),
      )
    ) {
      const name = bareAssign[2] ?? "";
      if (!declared.has(name)) {
        declared.add(name);
        current = `${bareAssign[1] ?? ""}var ${name} = ${bareAssign[3] ?? ""}`;
      }
    }

    out.push(current);
  }

  if (sawRequire) {
    // Notes already recorded per line.
  }
  if (/\b(?:module|attr_accessor|attr_reader|attr_writer|yield|lambda|proc)\b/.test(source)) {
    notes.push("Review Ruby-only constructs (modules/attr_*/yield/lambda) after conversion.");
  }
  if (/\bputs\s+[^\s(]/.test(source)) {
    notes.push("Converted bare Ruby `puts` calls to `say(...)`.");
  }

  return {
    source: ensureFinalNewline(out.join("\n")),
    language: "ruby",
    notes,
  };
}

// ---------------------------------------------------------------------------
// Lua
// ---------------------------------------------------------------------------

function convertLuaCode(code: string): string {
  let out = code;
  out = out.replace(/\blocal\s+function\s+/g, "fn ");
  out = out.replace(/\bfunction\s+([A-Za-z_]\w*)/g, "fn $1");
  out = out.replace(/\blocal\s+/g, "var ");
  out = out.replace(/\belseif\b/g, "elsif");
  out = out.replace(/\bthen\b/g, "do");
  out = out.replace(/~=/g, "isnt");
  out = out.replace(/(?<!\.)\.\.(?!\.)/g, "+");
  out = out.replace(/\bprint\s*\(/g, "say(");
  out = out.replace(/\bnil\b/g, "null");
  return out;
}

function convertLua(source: string): SwitchConversion {
  const notes: string[] = [];
  let text = source.replace(/\r\n?/g, "\n");

  text = transformCodeOnly(
    text,
    { commentStyle: "lua" },
    (code) => convertLuaCode(code),
  );

  const lines = text.split("\n");
  const out: string[] = [];
  for (const line of lines) {
    let current = line;
    const leading = /^(\s*)/.exec(current)?.[1] ?? "";
    const trimmed = current.trimStart();

    if (/^fn\s+[A-Za-z_]\w*\s*\(/.test(trimmed)) {
      const codeBeforeComment = current.split("//")[0] ?? current;
      if (!/\bdo\s*$/.test(codeBeforeComment.trimEnd()) && !codeBeforeComment.includes("=")) {
        current = appendBeforeLineComment(current, " do");
      }
    }

    // Numeric Lua for loop: `for i = 1, 10 do` -> `for (i in 1..10) do`.
    const numericFor = /^(\s*)for\s+([A-Za-z_]\w*)\s*=\s*(.+?)\s*,\s*(.+?)\s+do\b(.*)$/.exec(
      current,
    );
    if (numericFor) {
      current = `${numericFor[1] ?? ""}for (${numericFor[2]} in ${numericFor[3]}..${numericFor[4]}) do${numericFor[5] ?? ""}`;
    } else if (/^for\s+/.test(trimmed)) {
      // Generic Lua for loops may need manual review.
    }
    out.push(current);
    void leading;
  }

  if (/\b(?:metatable|setmetatable|require|coroutine|pcall|xpcall|ipairs|pairs)\b/.test(source)) {
    notes.push("Review Lua-specific runtime features (metatables/require/pcall/coroutines/ipairs/pairs) after conversion.");
  }
  if (/\bfor\s+/.test(source) && !/for\s*\(/.test(text)) {
    notes.push("Review Lua for-loop forms that could not be fully converted.");
  }

  return {
    source: ensureFinalNewline(out.join("\n")),
    language: "lua",
    notes,
  };
}

// ---------------------------------------------------------------------------
// Public conversion API
// ---------------------------------------------------------------------------

export function convertSource(source: string, language: SourceLanguage | string): SwitchConversion {
  const normalized = normalizeLanguage(language);
  switch (normalized) {
    case "typescript":
    case "javascript":
      return convertTypeScriptImpl(source, normalized);
    case "python":
      return convertPython(source);
    case "ruby":
      return convertRuby(source);
    case "lua":
      return convertLua(source);
  }
}

export function convertTypeScript(source: string): SwitchConversion {
  return convertTypeScriptImpl(source, "typescript");
}

function expandInlineInterfaceBody(line: string, indent: string): string[] {
  // Split an inline TS interface body (`interface X { a: string; b: number }`)
  // into one member per line so the ambient-class parser accepts it.
  const trimmed = line.trim();
  const open = trimmed.indexOf("{");
  const close = trimmed.lastIndexOf("}");
  if (open === -1 || close === -1 || close <= open) return [line];
  const header = trimmed.slice(0, open + 1);
  const body = trimmed.slice(open + 1, close).trim();
  const result = [`${indent}${header}`];
  if (body.length > 0) {
    const members: string[] = [];
    let depth = 0;
    let current = "";
    for (const ch of body) {
      if (ch === "(" || ch === "[" || ch === "{" || ch === "<") depth += 1;
      if (ch === ")" || ch === "]" || ch === "}" || ch === ">") depth -= 1;
      if ((ch === ";" || ch === ",") && depth === 0) {
        if (current.trim().length > 0) members.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    if (current.trim().length > 0) members.push(current.trim());
    for (const member of members) {
      result.push(`${indent}  ${member}`);
    }
  }
  result.push(`${indent}}`);
  return result;
}

function convertTypeScriptImpl(source: string, language: SourceLanguage): SwitchConversion {
  const notes: string[] = [];
  let text = source.replace(/\r\n?/g, "\n");

  text = stripTsTypeAliases(text, notes);

  {
    const expanded: string[] = [];
    for (const line of text.split("\n")) {
      const interfaceMatch =
        /^(\s*)(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (!interfaceMatch) {
        expanded.push(line);
        continue;
      }
      const indent = interfaceMatch[1] ?? "";
      const name = interfaceMatch[2] ?? "";
      const converted = `${indent}declare class ${name}${line.slice(interfaceMatch[0].length)}`;
      notes.push(`Converted interface '${name}' to 'declare class ${name}'.`);
      expanded.push(...expandInlineInterfaceBody(converted, indent));
    }
    text = expanded.join("\n");
  }

  let sawAny = false;
  text = transformCodeOnly(text, { commentStyle: "slash" }, (code) => {
    let out = code;
    out = out.replace(/:\s*number\b/g, ": double");
    out = out.replace(/:\s*boolean\b/g, ": bool");
    out = out.replace(/:\s*string\b/g, ": String");
    if (/:\s*any\b/.test(out)) sawAny = true;
    out = out.replace(/:\s*any\b/g, ": *");
    out = out.replace(/\bArray<(?:number|string|boolean|any)>/g, (m) => {
      const inner = m.slice("Array<".length, -1);
      const mapped =
        inner === "number" ? "double" : inner === "string" ? "String" : inner === "boolean" ? "bool" : "*";
      return `${mapped}[]`;
    });
    out = out.replace(/[ \t]*!==[ \t]*/g, " isnt ");
    out = out.replace(/[ \t]*===[ \t]*/g, " is ");
    out = out.replace(/\bconsole\.log\s*\(/g, "say(");
    out = out.replace(/\bexport\s+default\s+(?=(?:async\s+)?(?:function|fn|class)\b)/g, "export ");
    out = out.replace(/\s+as\s+(?:number|string|boolean|any)\b/g, "");
    return out;
  });
  if (sawAny) notes.push("Mapped TypeScript 'any' to TRAGScript dynamic type '*'. Review dynamic values manually.");

  text = convertTsClassMembers(text);
  text = rewriteRelativeImports(text);

  if (/\b(?:enum|namespace|declare\s+module|decorator)\b/.test(source)) {
    notes.push("Review TypeScript-only constructs (enums/namespaces/decorators) after conversion.");
  }

  return { source: ensureFinalNewline(text), language, notes };
}

export function convertPythonSource(source: string): SwitchConversion {
  return convertPython(source);
}

export function convertRubySource(source: string): SwitchConversion {
  return convertRuby(source);
}

export function convertLuaSource(source: string): SwitchConversion {
  return convertLua(source);
}

// ---------------------------------------------------------------------------
// Files and directories
// ---------------------------------------------------------------------------

function collectSourceFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      const full = join(dir, entry);
      let stats;
      try {
        stats = statSync(full);
      } catch {
        continue;
      }
      if (stats.isDirectory()) {
        if (SKIP_DIRS.has(entry)) continue;
        walk(full);
      } else if (stats.isFile() && detectLanguage(full)) {
        files.push(full);
      }
    }
  };
  walk(root);
  return files;
}

function replaceWithTragExtension(path: string): string {
  const ext = extname(path);
  return ext.length > 0 ? `${path.slice(0, -ext.length)}.tgs` : `${path}.tgs`;
}

export interface SwitchFileOptions {
  cwd?: string;
  outDir?: string;
  overwrite?: boolean;
}

export function switchPath(inputPath: string, options: SwitchFileOptions = {}): SwitchRunResult {
  const cwd = options.cwd ?? process.cwd();
  const absoluteInput = resolve(cwd, inputPath);
  const results: SwitchFileResult[] = [];
  const allNotes: string[] = [];

  if (!existsSync(absoluteInput)) {
    return {
      results: [],
      notes: [`Input path does not exist: ${inputPath}`],
      exitCode: 1,
    };
  }

  const stats = statSync(absoluteInput);
  const isDirectory = stats.isDirectory();
  let files: string[];
  let rootDir: string;

  if (isDirectory) {
    rootDir = absoluteInput;
    files = collectSourceFiles(rootDir);
  } else {
    rootDir = dirname(absoluteInput);
    const language = detectLanguage(absoluteInput);
    if (!language) {
      return {
        results: [
          {
            input: absoluteInput,
            status: "error",
            notes: [],
            error: `Unsupported source file extension '${extname(absoluteInput) || "(none)"}'`,
          },
        ],
        notes: [],
        exitCode: 1,
      };
    }
    files = [absoluteInput];
  }

  const outRoot = options.outDir ? resolve(cwd, options.outDir) : undefined;
  const singleFile = !isDirectory;

  for (const file of files) {
    const language = detectLanguage(file);
    if (!language) continue;
    let output: string;
    if (singleFile && outRoot) {
      // `--out` is a directory, unless an explicit .tgs/.trag file was given.
      if (extname(outRoot) === ".tgs" || extname(outRoot) === ".trag" || extname(outRoot) === ".tragscript") {
        output = outRoot;
      } else {
        output = join(outRoot, `${basename(replaceWithTragExtension(file))}`);
      }
    } else if (outRoot) {
      const rel = relative(rootDir, file);
      output = join(outRoot, replaceWithTragExtension(rel));
    } else {
      output = replaceWithTragExtension(file);
    }

    if (existsSync(output) && !options.overwrite) {
      results.push({
        input: file,
        output,
        language,
        status: "skipped",
        notes: [],
        error: `output already exists: ${output} (use --overwrite to replace)`,
      });
      continue;
    }

    try {
      const source = readFileSync(file, "utf8");
      const converted = convertSource(source, language);
      mkdirSync(dirname(output), { recursive: true });
      writeFileSafe(output, converted.source);
      const notes = converted.notes.map((note) => `${file}: ${note}`);
      allNotes.push(...notes);
      results.push({
        input: file,
        output,
        language,
        status: "converted",
        notes: converted.notes,
      });
    } catch (error) {
      results.push({
        input: file,
        output,
        language,
        status: "error",
        notes: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (files.length === 0) {
    return {
      results: [],
      notes: [`No convertible source files found in ${inputPath}`],
      exitCode: 1,
    };
  }

  const hasError = results.some((r) => r.status !== "converted");
  const convertedCount = results.filter((r) => r.status === "converted").length;
  const exitCode = hasError ? 1 : convertedCount > 0 ? 0 : 1;
  return { results, notes: allNotes, exitCode };
}

export interface SwitchCommandIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  cwd: string;
}

export function runSwitchCommand(
  argv: string[],
  stdout: (text: string) => void,
  stderr: (text: string) => void,
  cwd: string,
): number {
  let target: string | undefined;
  let outDir: string | undefined;
  let overwrite = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-h" || arg === "--help") {
      stdout(
        "Usage: tragc switch <file-or-dir> [--out <dir>] [--overwrite]\n" +
          "  Converts TypeScript/JavaScript, Python, Ruby, and Lua files to .trag\n",
      );
      return 0;
    }
    if (arg === "--overwrite" || arg === "-f") {
      overwrite = true;
      continue;
    }
    if (arg === "--out" || arg === "-o") {
      const next = argv[++i];
      if (!next) {
        stderr(`tragc switch: option '${arg}' requires a directory\n`);
        return 1;
      }
      outDir = next;
      continue;
    }
    if (arg.startsWith("--out=")) {
      outDir = arg.slice("--out=".length);
      continue;
    }
    if (arg.startsWith("-")) {
      stderr(`tragc switch: unknown option '${arg}'\n`);
      return 1;
    }
    if (target !== undefined) {
      stderr("tragc switch: multiple input paths are not supported\n");
      return 1;
    }
    target = arg;
  }

  if (!target) {
    stderr("tragc switch: missing file or directory\n");
    return 1;
  }

  const result = switchPath(target, { cwd, outDir, overwrite });
  const relativeToCwd = (path: string): string => {
    const rel = relative(cwd, path) || path;
    return rel.split(sep).join("/");
  };

  let convertedCount = 0;
  for (const item of result.results) {
    if (item.status === "converted") {
      convertedCount += 1;
      stdout(
        `converted ${relativeToCwd(item.input)} -> ${relativeToCwd(item.output ?? "")} (${item.language ?? "unknown"})\n`,
      );
    } else if (item.status === "skipped") {
      stderr(`tragc switch: skipped ${relativeToCwd(item.input)}: ${item.error ?? "skipped"}\n`);
    } else {
      stderr(`tragc switch: failed ${relativeToCwd(item.input)}: ${item.error ?? "error"}\n`);
    }
  }

  for (const note of result.notes.filter((n) => n.includes("does not exist") || n.startsWith("No convertible"))) {
    stderr(`tragc switch: ${note}\n`);
  }

  if (result.exitCode !== 0 && result.results.length === 0) {
    // Already reported above.
  }

  stdout(
    `tragc switch summary: ${convertedCount} file(s) converted` +
      (result.results.filter((r) => r.status === "skipped").length > 0
        ? `, ${result.results.filter((r) => r.status === "skipped").length} skipped`
        : "") +
      (result.results.filter((r) => r.status === "error").length > 0
        ? `, ${result.results.filter((r) => r.status === "error").length} failed`
        : "") +
      "\n",
  );
  if (result.notes.length > 0) {
    stdout("Manual review notes:\n");
    for (const note of result.notes) {
      stdout(`  - ${note.split(cwd + sep).join("").replace(/^\//, "")}\n`);
    }
  }
  return result.exitCode;
}
