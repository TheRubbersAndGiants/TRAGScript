import * as CoffeeScript from "coffeescript/lib/coffeescript/coffeescript.js";
import { transform } from "sucrase";

export type PolyglotLanguage =
  | "js"
  | "ecma"
  | "jscript"
  | "ts"
  | "flow"
  | "assembly"
  | "coffee"
  | "as";

function dedent(text: string): string {
  const lines = text.replace(/^\r?\n/, "").replace(/\s+$/, "").split(/\r?\n/);
  let indent = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    if (line.trim().length === 0) continue;
    const match = /^[ \t]*/.exec(line);
    indent = Math.min(indent, match ? match[0]!.length : 0);
  }
  if (!Number.isFinite(indent)) indent = 0;
  return lines.map((line) => line.slice(indent)).join("\n");
}

function transformTypeScript(code: string): string {
  return transform(code, { transforms: ["typescript"] }).code;
}

function transformFlow(code: string): string {
  return transform(code, { transforms: ["flow"] }).code;
}

function transformAssembly(code: string): string {
  // Sucrase's TypeScript parser accepts WASM/assembly type names (i32, i64,
  // f32, f64, v128, externref, funcref, ...) as ordinary type annotations.
  return transform(code, { transforms: ["typescript"] }).code;
}

function transformCoffee(code: string): string {
  return CoffeeScript.compile(dedent(code), { bare: true });
}

function defaultForActionScriptType(type: string | undefined): string {
  const normalized = (type ?? "").trim().replace(/\?$/, "");
  switch (normalized) {
    case "int":
    case "uint":
    case "Number":
    case "number":
    case "float":
    case "double":
    case "short":
    case "long":
    case "byte":
      return "0";
    case "Boolean":
    case "boolean":
    case "bool":
      return "false";
    case "String":
    case "string":
      return "null";
    default:
      return "null";
  }
}

function findMatchingBrace(source: string, openIndex: number): number {
  let depth = 0;
  let inString: string | undefined;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]!;
    const next = source[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === inString) inString = undefined;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function unwrapActionScriptPackages(source: string): string {
  let result = "";
  let cursor = 0;
  while (cursor < source.length) {
    const rest = source.slice(cursor);
    const match = /\bpackage\b(?:\s+[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)?\s*\{/.exec(rest);
    if (!match) {
      result += rest;
      break;
    }
    const start = cursor + match.index;
    const brace = start + match[0].length - 1;
    result += source.slice(cursor, start);
    const close = findMatchingBrace(source, brace);
    if (close === -1) {
      result += source.slice(start);
      break;
    }
    const inner = source.slice(brace + 1, close);
    result += unwrapActionScriptPackages(inner);
    cursor = close + 1;
  }
  return result;
}

function transformActionScriptClassBody(body: string, className: string): string {
  let out = body;
  // Remove access / annotation modifiers (static is preserved for JS classes).
  out = out.replace(/\b(?:public|private|protected|internal|override|final|native|dynamic)\s+/g, "");

  const escaped = className.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // AS3 constructor
  out = out.replace(
    new RegExp(
      `\\bfunction\\s+${escaped}\\s*\\(([^)]*)\\)\\s*(?::\\s*[^{]+)?\\{`,
      "g",
    ),
    (_match, params: string) => `constructor(${stripActionScriptParams(params)}) {`,
  );
  // getters / setters
  out = out.replace(
    /\bfunction\s+(get|set)\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^{]+)?\s*\{/g,
    (_match, kind: string, name: string, params: string) =>
      `${kind} ${name}(${stripActionScriptParams(params)}) {`,
  );
  // regular methods
  out = out.replace(
    /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^{]+)?\s*\{/g,
    (_match, name: string, params: string) =>
      `${name}(${stripActionScriptParams(params)}) {`,
  );

  // fields: convert `var x:int = 1;` to `x = 1;`, adding AS3 typed defaults.
  out = out.replace(
    /^([ \t]*)(static\s+)?(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*(?::\s*([^=;\n]+?))?\s*(?:=\s*([^;\n]+?))?\s*;?[ \t]*$/gm,
    (_match, indent: string, staticPrefix: string | undefined, name: string, type: string | undefined, init: string | undefined) => {
      const value = init !== undefined && init.trim() !== "" ? init.trim() : defaultForActionScriptType(type);
      return `${indent}${staticPrefix ?? ""}${name} = ${value};`;
    },
  );
  return out;
}

function transformActionScriptClasses(source: string): string {
  let out = "";
  let cursor = 0;
  while (cursor < source.length) {
    const rest = source.slice(cursor);
    const match = /\bclass\s+([A-Za-z_$][\w$]*)(?:\s+extends\s+([A-Za-z_$][\w$.]*))?(?:\s+implements\s+[^{]+)?\s*\{/.exec(rest);
    if (!match) {
      out += rest;
      break;
    }
    const start = cursor + match.index;
    const brace = start + match[0].length - 1;
    const close = findMatchingBrace(source, brace);
    out += source.slice(cursor, start);
    if (close === -1) {
      out += source.slice(start);
      break;
    }
    const className = match[1]!;
    const base = match[2] ? ` extends ${match[2]}` : "";
    const body = source.slice(brace + 1, close);
    out += `class ${className}${base} {${transformActionScriptClassBody(body, className)}}`;
    cursor = close + 1;
  }
  return out;
}

function stripActionScriptParams(params: string): string {
  const trimmed = params.trim();
  if (trimmed === "") return "";
  return trimmed
    .split(",")
    .map((part) => {
      let p = part.trim();
      const rest = p.startsWith("...") ? "..." : "";
      if (rest) p = p.slice(3).trim();
      const defaultIndex = p.indexOf("=");
      let defaultValue = "";
      if (defaultIndex !== -1) {
        defaultValue = p.slice(defaultIndex + 1).trim();
        p = p.slice(0, defaultIndex).trim();
      }
      const colon = p.indexOf(":");
      const name = (colon === -1 ? p : p.slice(0, colon)).trim();
      return `${rest}${name}${defaultValue ? ` = ${defaultValue}` : ""}`;
    })
    .filter((p) => p.length > 0)
    .join(", ");
}

function transformActionScriptFunctions(source: string): string {
  return source.replace(
    /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[A-Za-z_$][\w$<>,. ]*(?:\[\])?)?\s*\{/g,
    (_match, name: string, params: string) => `function ${name}(${stripActionScriptParams(params)}) {`,
  );
}

function transformActionScriptVariables(source: string): string {
  return source.replace(
    /^([ \t]*)(var|let|const)\s+([A-Za-z_$][\w$]*)\s*(?::\s*([^=;\n]+?))?\s*(?:=\s*([^;\n]+?))?\s*;?[ \t]*$/gm,
    (_match, indent: string, keyword: string, name: string, type: string | undefined, init: string | undefined) => {
      const kw = keyword === "const" ? "const" : "let";
      const value = init !== undefined && init.trim() !== "" ? init.trim() : defaultForActionScriptType(type);
      return `${indent}${kw} ${name} = ${value};`;
    },
  );
}

function transformActionScript(source: string): string {
  let out = source;
  // Strip ActionScript imports (especially flash.*).
  out = out.replace(/^[ \t]*import\s+[^;\n]+;?[ \t]*$/gm, "");
  // Strip access / annotation modifiers, including before class declarations.
  out = out.replace(/\b(?:public|private|protected|internal|override|final|native|dynamic)\s+/g, "");
  out = unwrapActionScriptPackages(out);
  out = transformActionScriptClasses(out);
  out = transformActionScriptFunctions(out);
  // Getters/setters or class methods may still have typed parameter lists.
  out = out.replace(
    /\b(get|set)\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^{]+)?\s*\{/g,
    (_match, kind: string, name: string, params: string) =>
      `${kind} ${name}(${stripActionScriptParams(params)}) {`,
  );
  out = out.replace(
    /^([ \t]*)(static\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*:\s*[A-Za-z_$][\w$<>,. ]*(?:\[\])?\s*\{/gm,
    (_match, indent: string, staticPrefix: string | undefined, name: string, params: string) =>
      `${indent}${staticPrefix ?? ""}${name}(${stripActionScriptParams(params)}) {`,
  );
  out = transformActionScriptVariables(out);
  out = out.replace(/\bvar\s+/g, "let ");
  // ActionScript `is` / `as` operators.
  out = out.replace(
    /\b([A-Za-z_$][\w$.]*(?:\([^()]*\))?)\s+is\s+([A-Za-z_$][\w$.]*)\b/g,
    (_match, value: string, type: string) => {
      switch (type) {
        case "int":
        case "uint":
        case "Number":
        case "float":
        case "double":
        case "long":
        case "short":
        case "byte":
          return `typeof ${value} === "number"`;
        case "String":
          return `typeof ${value} === "string"`;
        case "Boolean":
          return `typeof ${value} === "boolean"`;
        default:
          return `${value} instanceof ${type}`;
      }
    },
  );
  out = out.replace(
    /\b([A-Za-z_$][\w$.]*(?:\([^()]*\))?)\s+as\s+[A-Za-z_$][\w$.]*\b/g,
    "$1",
  );
  // trace() logging.
  out = out.replace(/\btrace\s*\(/g, "console.log(");
  // Remove any remaining simple return type annotations on anonymous functions.
  out = out.replace(/\)\s*:\s*(?:void|int|uint|Number|Boolean|String|Object|Array|\*)\s*\{/g, ") {");
  return out;
}

export function transformPolyglot(language: string | undefined, code: string): string {
  switch (language ?? "js") {
    case "js":
    case "ecma":
      return code;
    case "jscript":
      return code.replace(/\bWScript\.Echo\s*\(/g, "console.log(");
    case "ts":
      return transformTypeScript(code);
    case "flow":
      return transformFlow(code);
    case "assembly":
      return transformAssembly(code);
    case "coffee":
      return transformCoffee(code);
    case "as":
      return transformActionScript(code);
    default:
      return code;
  }
}
