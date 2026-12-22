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
  | "as"
  | "lua"
  | "python"
  | "ruby"
  | "dart"
  | "swift"
  | "kotlin"
  | "csharp";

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

function applyOutsideQuotes(line: string, fn: (segment: string) => string): string {
  let out = "";
  let buf = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      out += fn(buf);
      buf = "";
      const quote = ch;
      const start = i;
      // Triple-quoted strings are normally normalized before this pass, but
      // keep them intact if one survives.
      if (line.startsWith(quote.repeat(3), i)) {
        const close = line.indexOf(quote.repeat(3), i + 3);
        if (close !== -1) {
          i = close + 3;
          out += line.slice(start, i);
          continue;
        }
      }
      i++;
      while (i < line.length) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      out += line.slice(start, i);
      continue;
    }
    buf += ch;
    i++;
  }
  out += fn(buf);
  return out;
}

function stripLineComment(line: string, marker: string): string {
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < line.length) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (line.startsWith(marker, i)) {
      return line.slice(0, i).replace(/\s+$/, "");
    }
    i++;
  }
  return line.replace(/\s+$/, "");
}

function normalizeTripleQuotedStrings(source: string): string {
  const pattern = new RegExp(`("""([\\s\\S]*?)"""|'''([\\s\\S]*?)''')`, "g");
  return source.replace(
    pattern,
    (_match, _all: string, doubleBody: string | undefined, singleBody: string | undefined) => {
      const body = doubleBody !== undefined ? doubleBody : (singleBody ?? "");
      return JSON.stringify(body);
    },
  );
}

function endsWithBlockOpener(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.endsWith("{") || trimmed.endsWith(":") || trimmed.endsWith(",");
}

function ensureSemicolon(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return line;
  if (
    trimmed.endsWith(";") ||
    trimmed.endsWith("{") ||
    trimmed.endsWith("}") ||
    trimmed.endsWith(",") ||
    trimmed.endsWith("(") ||
    trimmed.startsWith("//")
  ) {
    return line;
  }
  return `${line.replace(/\s+$/, "")};`;
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  let quote: string | undefined;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      current += ch;
      if (ch === "\\") {
        current += text[++i] ?? "";
      } else if (ch === quote) {
        quote = undefined;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}

function parseParamNames(params: string): string[] {
  return splitTopLevelCommas(params)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      let p = part.replace(/^\.\.\./, "").replace(/^\*+/, "").trim();
      if (p.startsWith("...")) p = p.slice(3).trim();
      const eq = p.indexOf("=");
      if (eq !== -1) p = p.slice(0, eq).trim();
      const colon = p.indexOf(":");
      if (colon !== -1) p = p.slice(0, colon).trim();
      // Swift external/internal labels: `_ name` or `label name`.
      const words = p.split(/\s+/).filter(Boolean);
      if (words.length > 1) p = words[words.length - 1]!;
      return p.replace(/[?!]+$/, "");
    })
    .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
}

function stripTypedParams(params: string): string {
  return splitTopLevelCommas(params)
    .map((part) => {
      let p = part.trim();
      if (!p) return p;
      if (p.startsWith("...")) return `...${stripTypedParams(p.slice(3))}`;
      if (p.startsWith("*")) p = p.slice(1).trim();
      const eq = p.indexOf("=");
      const defaultValue = eq === -1 ? "" : p.slice(eq + 1).trim();
      if (eq !== -1) p = p.slice(0, eq).trim();
      const colon = p.indexOf(":");
      if (colon !== -1) p = p.slice(0, colon).trim();
      // Remove leading Swift-style external label if two identifiers remain.
      const words = p.split(/\s+/).filter(Boolean);
      if (words.length > 1) p = words[words.length - 1]!;
      p = p.replace(/[?!]+$/, "");
      return defaultValue ? `${p} = ${defaultValue}` : p;
    })
    .join(", ");
}

const LUA_IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

function normalizeLuaLongs(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    if (source[i] === "-" && source[i + 1] === "-" && source[i + 2] === "[") {
      let j = i + 3;
      let eq = 0;
      while (source[j] === "=") {
        eq++;
        j++;
      }
      if (source[j] === "[") {
        const closeToken = `]${"=".repeat(eq)}]`;
        const end = source.indexOf(closeToken, j + 1);
        if (end !== -1) {
          out += source.slice(i, end + closeToken.length).replace(/[^\n]/g, " ");
          i = end + closeToken.length;
          continue;
        }
      }
    }
    if (source[i] === "[") {
      let j = i + 1;
      let eq = 0;
      while (source[j] === "=") {
        eq++;
        j++;
      }
      if (source[j] === "[") {
        const closeToken = `]${"=".repeat(eq)}]`;
        const end = source.indexOf(closeToken, j + 1);
        if (end !== -1) {
          out += JSON.stringify(source.slice(j + 1, end));
          i = end + closeToken.length;
          continue;
        }
      }
    }
    out += source[i];
    i++;
  }
  return out;
}

function luaTopLevelEquals(text: string): number {
  let depth = 0;
  let quote: string | undefined;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === "\\") {
        i++;
      } else if (ch === quote) {
        quote = undefined;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{" || ch === "[" || ch === "(") depth++;
    else if (ch === "}" || ch === "]" || ch === ")") depth--;
    if (depth === 0 && ch === "=" && text[i + 1] !== "=" && text[i - 1] !== "=") {
      return i;
    }
  }
  return -1;
}

function convertLuaTables(segment: string): string {
  let out = "";
  let i = 0;
  while (i < segment.length) {
    const ch = segment[i]!;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      while (i < segment.length) {
        if (segment[i] === "\\") {
          i += 2;
          continue;
        }
        if (segment[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      out += segment.slice(start, i);
      continue;
    }
    if (ch === "{") {
      let depth = 1;
      let j = i + 1;
      let quote: string | undefined;
      while (j < segment.length && depth > 0) {
        const c = segment[j]!;
        if (quote) {
          if (c === "\\") j++;
          else if (c === quote) quote = undefined;
          j++;
          continue;
        }
        if (c === '"' || c === "'") {
          quote = c;
          j++;
          continue;
        }
        if (c === "{") depth++;
        else if (c === "}") depth--;
        j++;
      }
      if (depth === 0) {
        const inner = convertLuaTables(segment.slice(i + 1, j - 1));
        const trimmed = inner.trim();
        if (!trimmed) {
          out += "{}";
        } else {
          const parts = splitTopLevelCommas(trimmed);
          const isTableMap = parts.every((part) =>
            /^(?:\[[^\]]+\]|[A-Za-z_$][\w$]*)\s*=(?!=)/.test(part),
          );
          if (isTableMap) {
            const props = parts.map((part) => {
              const eq = luaTopLevelEquals(part);
              let key = part.slice(0, eq).trim();
              const val = part.slice(eq + 1).trim();
              if (key.startsWith("[") && key.endsWith("]")) {
                key = key.slice(1, -1).trim();
              }
              const keyText = LUA_IDENTIFIER.test(key) ? key : `[${key}]`;
              return `${keyText}: ${val}`;
            });
            out += `{ ${props.join(", ")} }`;
          } else {
            out += `[${parts.join(", ")}]`;
          }
        }
        i = j;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function transformLua(source: string): string {
  const normalized = normalizeLuaLongs(source.replace(/\r\n?/g, "\n"));
  const lines = normalized.split("\n");
  const out: string[] = [];
  const declared = new Set<string>();

  for (const rawLine of lines) {
    const line = stripLineComment(rawLine, "--");
    let text = line.trim();
    if (!text) {
      out.push("");
      continue;
    }
    const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
    text = convertLuaTables(text);
    text = applyOutsideQuotes(text, (segment) =>
      segment
        .replace(/\bprint\s*\(/g, "console.log(")
        .replace(/\bnil\b/g, "null")
        .replace(/\band\b/g, "&&")
        .replace(/\bor\b/g, "||")
        .replace(/\bnot\b/g, "!")
        .replace(/~=/g, "!=")
        .replace(/\.\.(?!\.)/g, " + ")
        .replace(/#([A-Za-z_$][\w$]*)/g, "$1.length"),
    );

    let formatted = text;
    if (/^end\b/.test(text)) {
      formatted = "}";
    } else if (/^elseif\b/.test(text)) {
      const cond = text.replace(/^elseif\s+/, "").replace(/\s+then\s*$/, "");
      formatted = `} else if (${cond}) {`;
    } else if (/^else\b/.test(text)) {
      formatted = "} else {";
    } else if (/^if\b/.test(text)) {
      const cond = text.replace(/^if\s+/, "").replace(/\s+then\s*$/, "");
      formatted = `if (${cond}) {`;
    } else if (/^while\b/.test(text)) {
      const cond = text.replace(/^while\s+/, "").replace(/\s+do\s*$/, "");
      formatted = `while (${cond}) {`;
    } else if (/^repeat\b/.test(text)) {
      formatted = "do {";
    } else if (/^until\b/.test(text)) {
      const cond = text.replace(/^until\s+/, "");
      formatted = `} while (!(${cond}));`;
    } else if (/^do\b/.test(text)) {
      formatted = "{";
    } else if (/^for\b/.test(text)) {
      const numeric = /^for\s+([A-Za-z_$][\w$]*)\s*=\s*(.+?)\s*,\s*(.+?)(?:\s*,\s*(.+?))?\s+do$/.exec(
        text,
      );
      if (numeric) {
        const [, name, start, stop, rawStep] = numeric;
        const step = rawStep?.trim() ?? "1";
        const decreasing = step.startsWith("-");
        const cmp = decreasing ? ">=" : "<=";
        declared.add(name!);
        formatted = `for (let ${name} = ${start}; ${name} ${cmp} ${stop}; ${name} += ${step}) {`;
      } else {
        const generic = /^for\s+(.+?)\s+in\s+(.+?)\s+do$/.exec(text);
        if (generic) {
          const vars = generic[1]!.split(",").map((v) => v.trim());
          let iterable = generic[2]!.trim();
          const ipairs = /^(?:ipairs|pairs)\s*\((.*)\)$/.exec(iterable);
          const isPairs = iterable.startsWith("pairs(");
          if (ipairs) iterable = ipairs[1]!;
          if (vars.length === 1) {
            declared.add(vars[0]!);
            formatted = `for (const ${vars[0]} of ${iterable}) {`;
          } else if (vars[0] === "_") {
            declared.add(vars[1]!);
            formatted = `for (const ${vars[1]} of ${iterable}) {`;
          } else {
            declared.add(vars[0]!);
            declared.add(vars[1]!);
            if (isPairs) {
              formatted = `for (const [${vars[0]}, ${vars[1]}] of Object.entries(${iterable})) {`;
            } else {
              formatted = `for (const [__i, ${vars[1]}] of Array.from(${iterable}).entries()) { const ${vars[0]} = __i + 1;`;
            }
          }
        } else {
          formatted = ensureSemicolon(text);
        }
      }
    } else if (
      /^(local\s+)?function\s+[A-Za-z_$][\w$]*\s*\([^)]*\)\s*(.*?)\s*end\s*$/.test(text)
    ) {
      const inlineFn = /^(local\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(.*?)\s*end\s*$/.exec(
        text,
      )!;
      const name = inlineFn[2]!;
      const params = inlineFn[3]!;
      const body = inlineFn[4]!.trim();
      for (const p of parseParamNames(params)) declared.add(p);
      formatted = `function ${name}(${params}) {${body ? ` ${ensureSemicolon(body)}` : ""} }`;
    } else if (
      /^(local\s+)?([A-Za-z_$][\w$]*)\s*=\s*function\s*\(([^)]*)\)\s*(.*?)\s*end\s*$/.test(
        text,
      )
    ) {
      const inlineFn = /^(local\s+)?([A-Za-z_$][\w$]*)\s*=\s*function\s*\(([^)]*)\)\s*(.*?)\s*end\s*$/.exec(
        text,
      )!;
      const name = inlineFn[2]!;
      const params = inlineFn[3]!;
      const body = inlineFn[4]!.trim();
      const prefix = inlineFn[1] || !declared.has(name) ? "let " : "";
      declared.add(name);
      for (const p of parseParamNames(params)) declared.add(p);
      formatted = `${prefix}${name} = function(${params}) {${body ? ` ${ensureSemicolon(body)}` : ""} };`;
    } else if (
      /^(local\s+)?([A-Za-z_$][\w$]*)\s*=\s*function\s*\(([^)]*)\)\s*$/.test(text)
    ) {
      const fnOpen = /^(local\s+)?([A-Za-z_$][\w$]*)\s*=\s*function\s*\(([^)]*)\)\s*$/.exec(
        text,
      )!;
      const name = fnOpen[2]!;
      const params = fnOpen[3]!;
      const prefix = fnOpen[1] || !declared.has(name) ? "let " : "";
      declared.add(name);
      for (const p of parseParamNames(params)) declared.add(p);
      formatted = `${prefix}${name} = function(${params}) {`;
    } else if (/^local\s+function\b/.test(text)) {
      formatted = text.replace(/^local\s+function\s+/, "function ");
      if (!formatted.endsWith("{")) formatted += " {";
      const paramMatch = /^function\s+[A-Za-z_$][\w$]*\s*\(([^)]*)\)/.exec(formatted);
      if (paramMatch) for (const name of parseParamNames(paramMatch[1]!)) declared.add(name);
    } else if (/^function\b/.test(text)) {
      formatted = text;
      if (!formatted.endsWith("{")) formatted += " {";
      const paramMatch = /^function\s+[A-Za-z_$][\w$]*\s*\(([^)]*)\)/.exec(formatted);
      if (paramMatch) for (const name of parseParamNames(paramMatch[1]!)) declared.add(name);
    } else if (/^local\s+/.test(text)) {
      formatted = ensureSemicolon(text.replace(/^local\s+/, "let "));
      const nameMatch = /^let\s+([A-Za-z_$][\w$]*)/.exec(formatted);
      if (nameMatch) declared.add(nameMatch[1]!);
    } else if (/^(?:break|continue)$/.test(text)) {
      formatted = `${text};`;
    } else if (/^return\b/.test(text)) {
      formatted = ensureSemicolon(text);
    } else {
      const assign = /^([A-Za-z_$][\w$]*)\s*=(?!=)\s*(.+)$/.exec(text);
      if (assign && LUA_IDENTIFIER.test(assign[1]!) && !declared.has(assign[1]!)) {
        declared.add(assign[1]!);
        formatted = `let ${text}`;
      } else {
        formatted = text;
      }
      formatted = ensureSemicolon(formatted);
    }
    out.push(`${indent}${formatted}`);
  }
  return out.join("\n");
}

function rewritePythonRange(segment: string): string {
  return segment.replace(/\brange\s*\(([^()]*)\)/g, (_match, rawArgs: string) => {
    const args = splitTopLevelCommas(rawArgs).map((a) => rewritPythonExpr(a));
    if (args.length === 0) return "[]";
    if (args.length === 1) {
      return `Array.from({ length: ${args[0]} }, (_, __i) => __i)`;
    }
    if (args.length === 2) {
      return `Array.from({ length: (${args[1]}) - (${args[0]}) }, (_, __i) => __i + (${args[0]}))`;
    }
    const [start, stop, step] = args;
    return `Array.from({ length: Math.max(0, Math.ceil(((${stop}) - (${start})) / (${step}))) }, (_, __i) => (${start}) + __i * (${step}))`;
  });
}

function rewritPythonExpr(segment: string): string {
  let result = segment;
  result = result.replace(/\bprint\s*\(/g, "console.log(");
  result = result.replace(/\bTrue\b/g, "true");
  result = result.replace(/\bFalse\b/g, "false");
  result = result.replace(/\bNone\b/g, "null");
  result = result.replace(/\bis\s+not\b/g, "!==");
  result = result.replace(/\bis\b/g, "===");
  result = result.replace(/\bnot\b/g, "!");
  result = result.replace(/\bself\b/g, "this");
  result = result.replace(/\band\b/g, "&&");
  result = result.replace(/\bor\b/g, "||");
  result = result.replace(/\blen\s*\(/g, "((__x) => __x.length)(");
  result = result.replace(/\bint\s*\(/g, "Number(");
  result = result.replace(/\bfloat\s*\(/g, "parseFloat(");
  result = result.replace(/\bstr\s*\(/g, "String(");
  result = result.replace(/\babs\s*\(/g, "Math.abs(");
  result = result.replace(/\bmax\s*\(/g, "Math.max(");
  result = result.replace(/\bmin\s*\(/g, "Math.min(");
  result = result.replace(/\.append\s*\(/g, ".push(");
  result = result.replace(/\.contains\s*\(/g, ".includes(");
  result = result.replace(/\.lower\s*\(\s*\)/g, ".toLowerCase()");
  result = result.replace(/\.upper\s*\(\s*\)/g, ".toUpperCase()");
  result = result.replace(/\.strip\s*\(\s*\)/g, ".trim()");
  result = result.replace(/\b(\w+)\s*\/\/\s*(\w+)\b/g, "Math.floor($1 / $2)");
  result = rewritePythonRange(result);
  return result;
}

function rewritePythonFStrings(line: string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if ((ch === "f" || ch === "F") && (line[i + 1] === '"' || line[i + 1] === "'")) {
      const quote = line[i + 1]!;
      let j = i + 2;
      let body = "";
      while (j < line.length) {
        if (line[j] === "\\") {
          body += line[j]! + (line[j + 1] ?? "");
          j += 2;
          continue;
        }
        if (line[j] === quote) break;
        body += line[j]!;
        j++;
      }
      let converted = body.replace(/\{\{/g, "\u0000").replace(/\}\}/g, "\u0001");
      converted = converted.replace(/\{([^{}]+)\}/g, (_m, expr: string) => `\${${rewritPythonExpr(expr)}}`);
      converted = converted.replace(/\u0000/g, "{").replace(/\u0001/g, "}");
      converted = converted.replace(/`/g, "\\`");
      out += `\`${converted}\``;
      i = j + 1;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function stripPythonParamAnnotations(params: string): string {
  return splitTopLevelCommas(params)
    .map((part) => {
      let p = part.trim();
      if (!p) return p;
      if (p.startsWith("*")) {
        const prefix = p.startsWith("**") ? "..." : "";
        p = p.replace(/^\*+/, "").trim();
        const colon = p.indexOf(":");
        if (colon !== -1) p = p.slice(0, colon).trim();
        return `${prefix}${p}`;
      }
      const eq = p.indexOf("=");
      const defaultValue = eq === -1 ? "" : p.slice(eq + 1).trim();
      if (eq !== -1) p = p.slice(0, eq).trim();
      const colon = p.indexOf(":");
      if (colon !== -1) p = p.slice(0, colon).trim();
      return defaultValue ? `${p} = ${defaultValue}` : p;
    })
    .join(", ");
}

function transformPython(source: string): string {
  const normalized = normalizeTripleQuotedStrings(source.replace(/\r\n?/g, "\n"));
  const rawLines = normalized.split("\n");
  const out: string[] = [];
  const stack: Array<{ indent: number; kind: string }> = [];
  const declared = new Set<string>();
  const classNames: string[] = [];
  const prefixNewForClasses = (line: string): string => {
    let result = line;
    for (const name of classNames) {
      result = result.replace(
        new RegExp(`\\b${name}\\s*\\(`, "g"),
        (match, offset: number, whole: string) => {
          const before = whole.slice(0, offset);
          if (/(?:\bnew|\bclass|\bdef|\bfunction)\s*$/.test(before)) return match;
          return `new ${name}(`;
        },
      );
    }
    return result;
  };

  const indentOf = (line: string): number => {
    const prefix = /^[ \t]*/.exec(line)?.[0] ?? "";
    let count = 0;
    for (const ch of prefix) count += ch === "\t" ? 4 : 1;
    return count;
  };
  const emit = (line: string): void => {
    out.push(line);
  };
  const closeTo = (indent: number, regular = true): void => {
    while (stack.length > 0) {
      const topIndent = stack[stack.length - 1]!.indent;
      if (regular ? indent <= topIndent : indent < topIndent) {
        stack.pop();
        emit("}");
      } else {
        break;
      }
    }
  };
  const closeBranch = (indent: number, continuation: string): boolean => {
    if (stack.length > 0 && stack[stack.length - 1]!.indent === indent) {
      stack.pop();
      emit(`} ${continuation} {`);
      stack.push({ indent, kind: "branch" });
      return true;
    }
    return false;
  };

  for (const rawLine of rawLines) {
    const withoutComment = stripLineComment(rawLine, "#");
    if (!withoutComment.trim()) {
      emit("");
      continue;
    }
    const indent = indentOf(withoutComment);
    const indentText = " ".repeat(indent);
    let text = withoutComment.trim();
    const isBranch = /^(?:elif\b|else\s*:|except\b|finally\s*:)/.test(text);
    if (text.startsWith("@")) continue;
    closeTo(indent, !isBranch);

    if (/^(?:elif)\b/.test(text)) {
      const cond = rewritPythonExpr(text.replace(/^elif\s+/, "").replace(/:\s*$/, ""));
      if (!closeBranch(indent, `else if (${cond})`)) emit(`${indentText}else if (${cond}) {`);
      continue;
    }
    if (/^else\s*:/.test(text)) {
      if (!closeBranch(indent, "else")) emit(`${indentText}else {`);
      continue;
    }
    if (/^except\b/.test(text)) {
      const spec = text.replace(/^except\b\s*/, "").replace(/:\s*$/, "");
      let name = "__err";
      const asMatch = /\bas\s+([A-Za-z_$][\w$]*)$/.exec(spec);
      if (asMatch) name = asMatch[1]!;
      if (!closeBranch(indent, `catch (${name})`)) emit(`${indentText}catch (${name}) {`);
      continue;
    }
    if (/^finally\s*:/.test(text)) {
      if (!closeBranch(indent, "finally")) emit(`${indentText}finally {`);
      continue;
    }

    const defMatch = /^(async\s+)?def\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:->\s*[^:]+)?\s*:(.*)$/.exec(text);
    if (defMatch) {
      const asyncPrefix = defMatch[1] ? "async " : "";
      const name = defMatch[2]!;
      const enclosingClass =
        stack.length > 0 && stack[stack.length - 1]!.kind === "class";
      let rawParts = splitTopLevelCommas(stripPythonParamAnnotations(defMatch[3]!));
      if (enclosingClass && rawParts.length > 0 && /^self\b/.test(rawParts[0]!.trim())) {
        rawParts = rawParts.slice(1);
      }
      const params = rawParts.join(", ");
      for (const p of parseParamNames(params)) declared.add(p);
      if (enclosingClass) {
        const methodName = name === "__init__" ? "constructor" : name;
        emit(`${indentText}${asyncPrefix}${methodName}(${params}) {`);
        stack.push({ indent, kind: "method" });
      } else {
        emit(`${indentText}${asyncPrefix}function ${name}(${params}) {`);
        stack.push({ indent, kind: "def" });
      }
      const inline = defMatch[4]!.trim();
      if (inline) emit(`${indentText}  ${rewritPythonExpr(inline)};`);
      continue;
    }
    const classMatch = /^class\s+([A-Za-z_$][\w$]*)(?:\s*\(([^)]*)\))?\s*:/.exec(text);
    if (classMatch) {
      const base = classMatch[2]?.trim();
      classNames.push(classMatch[1]!);
      emit(`${indentText}class ${classMatch[1]}${base ? ` extends ${base}` : ""} {`);
      stack.push({ indent, kind: "class" });
      continue;
    }
    const ifMatch = /^if\s+(.+?)\s*:(.*)$/.exec(text);
    if (ifMatch) {
      const cond = rewritPythonExpr(ifMatch[1]!);
      emit(`${indentText}if (${cond}) {`);
      stack.push({ indent, kind: "if" });
      const inline = ifMatch[2]!.trim();
      if (inline) emit(`${indentText}  ${rewritPythonExpr(inline)};`);
      continue;
    }
    const whileMatch = /^while\s+(.+?)\s*:(.*)$/.exec(text);
    if (whileMatch) {
      const cond = rewritPythonExpr(whileMatch[1]!);
      emit(`${indentText}while (${cond}) {`);
      stack.push({ indent, kind: "while" });
      continue;
    }
    const forMatch = /^for\s+(.+?)\s+in\s+(.+?)\s*:(.*)$/.exec(text);
    if (forMatch) {
      const vars = forMatch[1]!.split(",").map((v) => v.trim());
      const iterable = rewritPythonExpr(forMatch[2]!);
      if (vars.length === 1) {
        declared.add(vars[0]!);
        emit(`${indentText}for (let ${vars[0]} of ${iterable}) {`);
      } else {
        for (const v of vars) declared.add(v);
        emit(`${indentText}for (let [${vars.join(", ")}] of ${iterable}) {`);
      }
      stack.push({ indent, kind: "for" });
      continue;
    }
    if (/^try\s*:/.test(text)) {
      emit(`${indentText}try {`);
      stack.push({ indent, kind: "try" });
      continue;
    }

    // Plain statement.
    let line = rewritePythonFStrings(text);
    line = applyOutsideQuotes(line, rewritPythonExpr);
    if (/^pass\b/.test(line)) {
      emit(`${indentText};`);
      continue;
    }
    if (/^break\b/.test(line)) {
      emit(`${indentText}break;`);
      continue;
    }
    if (/^continue\b/.test(line)) {
      emit(`${indentText}continue;`);
      continue;
    }
    if (/^raise\b/.test(line)) {
      emit(`${indentText}${ensureSemicolon(line.replace(/^raise\b/, "throw"))}`);
      continue;
    }
    if (/^assert\b/.test(line)) {
      const cond = line.replace(/^assert\s+/, "");
      emit(`${indentText}if (!(${cond})) throw new Error("Assertion failed");`);
      continue;
    }
    if (/^return\b/.test(line)) {
      emit(`${indentText}${ensureSemicolon(line)}`);
      continue;
    }
    const annotatedAssign = /^([A-Za-z_$][\w$]*)\s*:\s*[^=]+=\s*(.+)$/.exec(line);
    if (annotatedAssign) {
      line = `${annotatedAssign[1]} = ${annotatedAssign[2]}`;
    }
    const assign = /^([A-Za-z_$][\w$]*)\s*=(?!=)\s*(.*)$/.exec(line);
    if (assign) {
      const name = assign[1]!;
      if (!declared.has(name)) {
        declared.add(name);
        line = `let ${line}`;
      }
    }
    emit(`${indentText}${ensureSemicolon(prefixNewForClasses(line))}`);
  }

  while (stack.length > 0) {
    stack.pop();
    out.push("}");
  }
  return out.join("\n");
}

function rewriteRubyStrings(line: string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let body = "";
      while (j < line.length) {
        if (line[j] === "\\") {
          body += line[j]! + (line[j + 1] ?? "");
          j += 2;
          continue;
        }
        if (line[j] === quote) break;
        body += line[j]!;
        j++;
      }
      if (quote === '"' && body.includes("#{")) {
        out += `\`${body.replace(/`/g, "\\`").replace(/#\{([^{}]+)\}/g, (_m, expr: string) => `\${${rewritRubyExpr(expr)}}`)}\``;
      } else {
        out += quote + body + quote;
      }
      i = j + 1;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function rewritRubyExpr(segment: string): string {
  return segment
    .replace(/@([A-Za-z_$][\w$]*)/g, "this.$1")
    .replace(/\bnil\b/g, "null")
    .replace(/\bTrue\b/g, "true")
    .replace(/\bFalse\b/g, "false")
    .replace(/\band\b/g, "&&")
    .replace(/\bor\b/g, "||")
    .replace(/\bnot\b/g, "!")
    .replace(/\bputs\b/g, "console.log")
    .replace(/\bprint\b/g, "console.log")
    .replace(/\braise\b/g, "throw")
    .replace(/\b([A-Z][\w$]*)\.new\s*\(/g, "new $1(");
}

function transformRuby(source: string): string {
  const normalized = normalizeTripleQuotedStrings(source.replace(/\r\n?/g, "\n"));
  const lines = normalized.split("\n");
  const out: string[] = [];
  const declared = new Set<string>();
  const blocks: Array<"block" | "def" | "map" | "filter" | "reject" | "class"> = [];
  const methodNames = new Set<string>();
  for (const l of lines) {
    const m = /^\s*def\s+([A-Za-z_$][\w$]*[!?=]?)/.exec(l);
    if (m) methodNames.add(m[1]!.replace(/[!?=]$/, ""));
  }
  const addKnownMethodParens = (line: string): string => {
    if (methodNames.size === 0) return line;
    return applyOutsideQuotes(line, (segment) => {
      let result = segment;
      for (const name of methodNames) {
        result = result.replace(
          new RegExp(`\\.${name}\\b(?!\\s*\\()`, "g"),
          `.${name}()`,
        );
      }
      return result;
    });
  };
  const nextSignificant = (index: number): string | undefined => {
    for (let i = index + 1; i < lines.length; i++) {
      const raw = lines[i]!;
      if (/^=begin\b/.test(raw.trim()) || /^=end\b/.test(raw.trim())) continue;
      const stripped = stripLineComment(raw, "#").trim();
      if (stripped) return stripped;
    }
    return undefined;
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const rawLine = lines[lineIndex]!;
    if (/^=begin\b/.test(rawLine.trim())) continue;
    if (/^=end\b/.test(rawLine.trim())) continue;
    const line = stripLineComment(rawLine, "#");
    let text = line.trim();
    if (!text) {
      out.push("");
      continue;
    }
    const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
    text = rewriteRubyStrings(text);
    text = applyOutsideQuotes(text, rewritRubyExpr);
    text = addKnownMethodParens(text);

    const activeMap = [...blocks]
      .reverse()
      .find((b) => b === "map" || b === "filter" || b === "reject");
    const inDef = blocks.includes("def");
    const nextLine = nextSignificant(lineIndex);
    let formatted = text;

    if (/^end\b/.test(text)) {
      const top = blocks.pop();
      if (top === "map" || top === "filter" || top === "reject") {
        formatted = "} return __out; })();";
      } else {
        formatted = "}";
      }
    } else if (/^elsif\b/.test(text)) {
      const cond = text.replace(/^elsif\s+/, "").replace(/\s+then\b\s*$/, "");
      formatted = `} else if (${cond}) {`;
    } else if (/^else\b/.test(text)) {
      formatted = "} else {";
    } else if (/^unless\b/.test(text)) {
      const cond = text.replace(/^unless\s+/, "").replace(/\s+then\b\s*$/, "");
      formatted = `if (!(${cond})) {`;
      blocks.push("block");
    } else if (/^if\b/.test(text)) {
      const cond = text.replace(/^if\s+/, "").replace(/\s+then\b\s*$/, "");
      formatted = `if (${cond}) {`;
      blocks.push("block");
    } else if (/^until\b/.test(text)) {
      const cond = text.replace(/^until\s+/, "").replace(/\s+do\b\s*$/, "");
      formatted = `while (!(${cond})) {`;
      blocks.push("block");
    } else if (/^while\b/.test(text)) {
      const cond = text.replace(/^while\s+/, "").replace(/\s+do\b\s*$/, "");
      formatted = `while (${cond}) {`;
      blocks.push("block");
    } else if (/^for\s+(.+?)\s+in\s+(.+)$/.test(text)) {
      const m = /^for\s+(.+?)\s+in\s+(.+)$/.exec(text)!;
      const variable = m[1]!.trim();
      const iterable = m[2]!.replace(/\s+do\b\s*$/, "").trim();
      declared.add(variable);
      formatted = `for (let ${variable} of ${iterable}) {`;
      blocks.push("block");
    } else if (/^def\b/.test(text)) {
      const defMatch = /^def\s+([A-Za-z_$][\w$]*[!?=]?)(?:\s*\((.*)\)|\s+(.*))?$/.exec(text);
      const inClass = blocks.includes("class");
      if (defMatch) {
        let rawName = defMatch[1]!.replace(/[!?=]$/, "");
        if (inClass && rawName === "initialize") rawName = "constructor";
        let params = (defMatch[2] ?? defMatch[3] ?? "").trim();
        if (inClass && /^self\b/.test(params)) params = "";
        for (const p of parseParamNames(params)) declared.add(p);
        formatted = inClass
          ? `${rawName}(${params}) {`
          : `function ${rawName}(${params}) {`;
      } else {
        formatted = `${text} {`;
      }
      blocks.push("def");
    } else if (/^class\b/.test(text)) {
      const m = /^class\s+([A-Za-z_$][\w$]*)(?:\s*<\s*([A-Za-z_$][\w$.]*))?/.exec(text);
      formatted = m
        ? `class ${m[1]}${m[2] ? ` extends ${m[2]}` : ""} {`
        : `${text} {`;
      blocks.push("class");
    } else if (/^module\b/.test(text)) {
      const m = /^module\s+([A-Za-z_$][\w$]*)/.exec(text);
      formatted = m ? `const ${m[1]} = {` : "const __module = {";
      blocks.push("block");
    } else if (/^begin\b/.test(text)) {
      formatted = "try {";
      blocks.push("block");
    } else if (/^rescue\b/.test(text)) {
      const m = /^rescue\s*.?([A-Za-z_$][\w$]*)?/.exec(text);
      const name = m?.[1] && m[1] !== "e" ? "e" : (m?.[1] ?? "e");
      formatted = `} catch (${name || "e"}) {`;
    } else if (/^ensure\b/.test(text)) {
      formatted = "} finally {";
    } else if (/\.times\s+do(?:\s*\|([^|]+)\|)?$/.test(text)) {
      const m = /^(.*)\.times\s+do(?:\s*\|([^|]+)\|)?$/.exec(text)!;
      const receiver = m[1]!.trim();
      const name = (m[2] ?? "__i").trim().split(",")[0]!.trim();
      declared.add(name);
      formatted = `for (let ${name} = 0; ${name} < (${receiver}); ${name}++) {`;
      blocks.push("block");
    } else if (/\.each_with_index\s+do\s*\|([^|]+)\|$/.test(text)) {
      const m = /^(.*)\.each_with_index\s+do\s*\|([^|]+)\|$/.exec(text)!;
      const iterable = m[1]!.trim();
      const vars = m[2]!.split(",").map((v) => v.trim());
      for (const v of vars) declared.add(v);
      const item = vars[0] ?? "__v";
      const index = vars[1] ?? "__i";
      formatted = `for (const [${index}, ${item}] of ${iterable}.entries()) {`;
      blocks.push("block");
    } else if (/\.each\s+do(?:\s*\|([^|]+)\|)?$/.test(text)) {
      const m = /^(.*)\.each\s+do(?:\s*\|([^|]+)\|)?$/.exec(text)!;
      const iterable = m[1]!.trim();
      const vars = (m[2] ?? "__v").split(",").map((v) => v.trim());
      for (const v of vars) declared.add(v);
      if (vars.length > 1) {
        formatted = `for (const [${vars.join(", ")}] of ${iterable}) {`;
      } else {
        formatted = `for (const ${vars[0]} of ${iterable}) {`;
      }
      blocks.push("block");
    } else if (
      /^(.*)\.(map|collect|select|filter|reject)\s+do(?:\s*\|([^|]+)\|)?$/.test(text)
    ) {
      const m = /^(.*)\.(map|collect|select|filter|reject)\s+do(?:\s*\|([^|]+)\|)?$/.exec(
        text,
      )!;
      const method = m[2]!;
      const vars = (m[3] ?? "__v").split(",").map((v) => v.trim());
      const variable = vars[0] ?? "__v";
      let receiver = m[1]!.trim();
      let target = "";
      let prefix = "";
      const assignMatch = /^((?:this\.[A-Za-z_$][\w$]*)|[@A-Za-z_$][\w$]*)\s*=\s*(.+)$/.exec(
        receiver,
      );
      if (assignMatch) {
        target = assignMatch[1]!;
        receiver = assignMatch[2]!.trim();
      } else if (!/^[A-Za-z_$][\w$]*$/.test(receiver)) {
        // Keep as raw receiver expression.
      } else {
        target = receiver;
        receiver = "__receiver_unused__";
      }
      declared.add(variable);
      const iteration =
        vars.length > 1
          ? `for (const [${vars.join(", ")}] of ${receiver}) {`
          : `for (const ${variable} of ${receiver}) {`;
      const accumulator = `(() => { const __out = []; ${iteration}`;
      if (target) {
        if (!target.startsWith("this.") && !target.startsWith("@")) {
          if (!declared.has(target)) {
            declared.add(target);
            prefix = "let ";
          }
        }
        formatted = `${prefix}${target} = ${accumulator}`;
      } else {
        formatted = accumulator;
      }
      blocks.push(method === "reject" ? "reject" : method === "map" || method === "collect" ? "map" : "filter");
    } else if (/^(?:puts|print|p)\s+(.+)$/.test(text)) {
      const m = /^(?:puts|print|p)\s+(.+)$/.exec(text)!;
      formatted = `console.log(${m[1]});`;
    } else if (/^console\.log\s+(.+)$/.test(text)) {
      const m = /^console\.log\s+(.+)$/.exec(text)!;
      formatted = `console.log(${m[1]!.replace(/;$/, "")});`;
    } else if (/^break\b/.test(text)) {
      formatted = "break;";
    } else if (/^next\b/.test(text)) {
      formatted = "continue;";
    } else if (/^return\b/.test(text)) {
      formatted = ensureSemicolon(text);
    } else {
      const assign = /^((?:this\.[A-Za-z_$][\w$]*)|[@A-Za-z_$][\w$]*)\s*=(?!=)\s*(.+)$/.exec(
        text,
      );
      if (assign) {
        const name = assign[1]!;
        if (!name.startsWith("this.") && !name.startsWith("@") && !declared.has(name)) {
          declared.add(name);
          formatted = `let ${text}`;
        } else {
          formatted = text;
        }
        formatted = ensureSemicolon(formatted);
      } else if (activeMap !== undefined) {
        const expr = text.replace(/;\s*$/, "");
        if (activeMap === "map") {
          formatted = `__out.push(${expr});`;
        } else if (activeMap === "filter") {
          formatted = `const __v = ${expr}; if (__v) __out.push(__v);`;
        } else {
          formatted = `const __v = ${expr}; if (!__v) __out.push(__v);`;
        }
      } else {
        const isImplicitReturn =
          inDef &&
          nextLine !== undefined &&
          /^(?:end\b|else\b|elsif\b|rescue\b|ensure\b)/.test(nextLine);
        formatted = ensureSemicolon(
          isImplicitReturn ? `return ${text.replace(/;\s*$/, "")}` : text,
        );
      }
    }
    out.push(`${indent}${formatted}`);
  }
  return out.join("\n");
}

function prefixThisForFields(
  line: string,
  fields: ReadonlySet<string>,
  locals?: ReadonlySet<string>,
): string {
  if (fields.size === 0) return line;
  const withInterpolations = line.replace(/\$\{([^{}]+)\}/g, (match, expr: string) =>
    fields.size === 0 ? match : `\${${prefixThisForFields(expr, fields, locals)}}`,
  );
  return applyOutsideQuotes(withInterpolations, (segment) => {
    let result = segment;
    for (const field of fields) {
      if (locals?.has(field)) continue;
      result = result.replace(
        new RegExp(`(?<![\\w$.'"])\\b${field}\\b(?!\\s*:)`, "g"),
        `this.${field}`,
      );
    }
    return result;
  });
}

function extractParamNames(params: string): Set<string> {
  const names = new Set<string>();
  for (const part of splitTopLevelCommas(params)) {
    const cleaned = part.replace(/^\.\.\./, "").replace(/^\*+/, "").trim();
    if (!cleaned) continue;
    const colon = cleaned.indexOf(":");
    const eq = cleaned.indexOf("=");
    let namePart = cleaned;
    if (colon !== -1) namePart = namePart.slice(0, colon);
    if (eq !== -1) namePart = namePart.slice(0, eq);
    const words = namePart.trim().split(/\s+/).filter(Boolean);
    const name = words[words.length - 1]?.replace(/[?!]+$/, "");
    if (name && LUA_IDENTIFIER.test(name)) names.add(name);
  }
  return names;
}

function rewriteDartSwiftKotlinStrings(line: string, mode: "dart" | "swift" | "kotlin" | "csharp"): string {
  if (mode === "csharp") {
    // C# interpolated strings: $"...{expr}..."
    let out = "";
    let i = 0;
    while (i < line.length) {
      if (line[i] === "$" && line[i + 1] === '"') {
        let j = i + 2;
        let body = "";
        while (j < line.length) {
          if (line[j] === "\\") {
            body += line[j]! + (line[j + 1] ?? "");
            j += 2;
            continue;
          }
          if (line[j] === '"') break;
          body += line[j]!;
          j++;
        }
        out += `\`${body.replace(/`/g, "\\`").replace(/\{([^{}]+)\}/g, (_m, expr: string) => `\${${expr}}`)}\``;
        i = j + 1;
        continue;
      }
      out += line[i]!;
      i++;
    }
    return out;
  }
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let body = "";
      while (j < line.length) {
        if (line[j] === "\\") {
          body += line[j]! + (line[j + 1] ?? "");
          j += 2;
          continue;
        }
        if (line[j] === quote) break;
        body += line[j]!;
        j++;
      }
      let converted = body;
      if (mode === "swift") {
        converted = converted.replace(/\\\(([^()]*)\)/g, (_m, expr: string) => `\${${expr}}`);
      } else {
        converted = converted
          .replace(/\$\{([^{}]+)\}/g, (_m, expr: string) => `\${${expr}}`)
          .replace(/\$([A-Za-z_$][\w$]*)/g, (_m, name: string) => `\${${name}}`);
      }
      if (converted !== body) {
        out += `\`${converted.replace(/`/g, "\\`")}\``;
      } else {
        out += quote + body + quote;
      }
      i = j + 1;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function transformDart(source: string): string {
  const normalized = normalizeTripleQuotedStrings(source.replace(/\r\n?/g, "\n"));
  const lines = normalized.split("\n");
  const out: string[] = [];
  const classNames: string[] = [];
  const classFields: Array<Set<string>> = [];
  const declaredClassNames: string[] = [];
  const scopes: Array<{ kind: "class" | "method" | "block"; locals?: Set<string> }> = [];
  const isDirectClassMember = (): boolean =>
    scopes.length > 0 && scopes[scopes.length - 1]!.kind === "class";
  const currentClass = (): string | undefined => classNames[classNames.length - 1];
  const currentFields = (): Set<string> =>
    classFields.length > 0 ? classFields[classFields.length - 1]! : new Set();
  const activeLocals = (): Set<string> => {
    const locals = new Set<string>();
    for (const scope of scopes) {
      if (scope.kind === "method" && scope.locals) {
        for (const name of scope.locals) locals.add(name);
      }
    }
    return locals;
  };
  const inMethod = (): boolean => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i]!.kind === "class") return false;
      if (scopes[i]!.kind === "method") return true;
    }
    return false;
  };
  const rewriteFields = (line: string): string =>
    inMethod() ? prefixThisForFields(line, currentFields(), activeLocals()) : line;
  const prefixNewForClasses = (line: string): string => {
    let result = line;
    for (const name of declaredClassNames) {
      result = result.replace(
        new RegExp(`\\b${name}\\s*\\(`, "g"),
        (match, offset: number, whole: string) => {
          const before = whole.slice(0, offset);
          if (/(?:\bnew|\bclass|\bfunction)\s*$/.test(before)) return match;
          return `new ${name}(`;
        },
      );
    }
    return result;
  };

  for (const rawLine of lines) {
    const withoutComment = stripLineComment(rawLine, "//");
    if (!withoutComment.trim()) {
      out.push("");
      continue;
    }
    const indent = /^[ \t]*/.exec(withoutComment)?.[0] ?? "";
    let text = withoutComment.trim();

    if (/^\}/.test(text)) {
      const count = (text.match(/^\}+/) ?? [""])[0].length;
      for (let i = 0; i < count; i++) {
        const scope = scopes.pop();
        if (scope?.kind === "class") {
          classNames.pop();
          classFields.pop();
        }
      }
    }

    const directClassMember = isDirectClassMember();
    if (!/^(?:if|for|while|switch|catch|return|throw|print)\b/.test(text)) {
      const decl = /^(?:(late)\s+)?(?:(final|const|var)\s+)?((?:[A-Za-z_$][\w$]*(?:<[^>]*>)?\s+)+)?([A-Za-z_$][\w$]*)\s*=(?!=)(.*)$/.exec(text);
      if (decl && (decl[1] || decl[2] || decl[3])) {
        const kind = decl[2] === "const" ? "const" : "let";
        text = `${kind} ${decl[4]} =${decl[5]}`;
      }
    }
    text = rewriteDartSwiftKotlinStrings(text, "dart");
    text = applyOutsideQuotes(text, (segment) => {
      let s = segment;
      s = s.replace(/\bprint\s*\(/g, "console.log(");
      s = s.replace(/\bfinal\b/g, "let");
      s = s.replace(/\bvar\b/g, "let");
      s = s.replace(/\b(?:late)\s+/g, "");
      s = s.replace(/\b(?:List|Map|Set|String|int|double|num|bool|dynamic|Object)(?:\s*<[^>]*>)?\s+(?=[A-Za-z_$][\w$]*\s*[=;,)])/g, "");
      return s;
    });

    const classMatch = /^(?:(?:abstract|final|sealed|base|interface)\s+)*class\s+([A-Za-z_$][\w$]*)[^{]*\{$/.exec(text);
    if (classMatch) {
      classNames.push(classMatch[1]!);
      classFields.push(new Set());
      if (!declaredClassNames.includes(classMatch[1]!)) {
        declaredClassNames.push(classMatch[1]!);
      }
      out.push(`${indent}class ${classMatch[1]} {`);
      scopes.push({ kind: "class" });
      continue;
    }

    if (directClassMember && currentClass()) {
      const ctorMatch = new RegExp(
        `^${currentClass()}\\s*\\(([^)]*)\\)\\s*(?:;|\\{(.*)\\})$`,
      ).exec(text);
      if (ctorMatch) {
        const rawParams = splitTopLevelCommas(ctorMatch[1]!);
        const params: string[] = [];
        const assignments: string[] = [];
        for (const part of rawParams) {
          const p = part.trim();
          if (!p) continue;
          const thisParam = /^this\.([A-Za-z_$][\w$]*)/.exec(p);
          if (thisParam) {
            params.push(thisParam[1]!);
            assignments.push(`this.${thisParam[1]} = ${thisParam[1]};`);
          } else {
            const stripped = stripTypedParams(p);
            if (stripped) params.push(stripped);
          }
        }
        const body = ctorMatch[2]
          ? ` ${ctorMatch[2]} `
          : ` ${assignments.join(" ")} `;
        text = `constructor(${params.join(", ")}) {${body}}`;
        if (text.endsWith("{")) scopes.push({ kind: "method", locals: new Set(params) });
        out.push(`${indent}${text}`);
        continue;
      }
    }

    const arrowFn = /^(?:[A-Za-z_$][\w$<>?,\s]*\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*=>\s*(.+?);?$/.exec(text);
    const singleFn = /^(?:[A-Za-z_$][\w$<>?,\s]*\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:async\s*)?\{(.*)\}$/.exec(
      text,
    );
    const fn = /^(?:[A-Za-z_$][\w$<>?,\s]*\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:async\s*)?\{$/.exec(text);
    const isControl = /^(?:if|for|while|switch|catch|else)\b/.test(text);
    let pushedMethodScope = false;
    if (arrowFn && !isControl) {
      const params = stripTypedParams(arrowFn[2]!);
      if (directClassMember) {
        text = `${arrowFn[1]}(${params}) { return ${arrowFn[3]}; }`;
      } else {
        text = `function ${arrowFn[1]}(${params}) { return ${arrowFn[3]}; }`;
      }
    } else if (singleFn && !isControl) {
      const name = singleFn[1]!;
      const params = stripTypedParams(singleFn[2]!);
      const locals = extractParamNames(params);
      if (directClassMember) {
        if (name === currentClass()) {
          text = `constructor(${params}) {${singleFn[3]}}`;
        } else {
          const body = prefixThisForFields(singleFn[3]!, currentFields(), locals);
          text = `${name}(${params}) {${body}}`;
        }
      } else {
        text = `function ${name}(${params}) {${singleFn[3]}}`;
      }
    } else if (fn && !isControl) {
      const name = fn[1]!;
      const params = stripTypedParams(fn[2]!);
      const locals = extractParamNames(params);
      if (directClassMember) {
        text =
          name === currentClass()
            ? `constructor(${params}) {`
            : `${name}(${params}) {`;
        scopes.push({ kind: "method", locals });
        pushedMethodScope = true;
      } else {
        text = `function ${name}(${params}) {`;
      }
    } else {
      text = text.replace(/\(([^()]*)\)\s*=>/g, (_m, params: string) => `(${stripTypedParams(params)}) =>`);
    }

    if (directClassMember && !/\([^)]*\)\s*\{/.test(text)) {
      const bareField = /^(?:let|const\s+)?([A-Za-z_$][\w$]*)\s*(?:=\s*.+)?;$/.exec(text.trim());
      if (bareField) currentFields().add(bareField[1]!);
    }
    if (
      directClassMember &&
      !/\([^)]*\)\s*\{/.test(text) &&
      /^(?:let|const)\s+/.test(text)
    ) {
      const fieldMatch = /^(?:let|const)\s+([A-Za-z_$][\w$]*)/.exec(text);
      if (fieldMatch) currentFields().add(fieldMatch[1]!);
      text = text.replace(/^(?:let|const)\s+/, "");
    }

    if (
      !isControl &&
      !/^function\s+/.test(text) &&
      !/^class\s+/.test(text) &&
      !/^constructor\s*\(/.test(text) &&
      !(directClassMember && /^[A-Za-z_$][\w$]*\s*\([^)]*\)\s*\{/.test(text))
    ) {
      text = prefixNewForClasses(text);
    }

    text = rewriteFields(text);
    if (/^(?:return|throw|break|continue)\b/.test(text.trim())) {
      text = ensureSemicolon(text);
    } else if (!endsWithBlockOpener(text) && !/^\}$/.test(text.trim())) {
      text = ensureSemicolon(text);
    }
    if (text.endsWith("{") && !pushedMethodScope) scopes.push({ kind: "block" });
    out.push(`${indent}${text}`);
  }
  return out.join("\n");
}

function stripSwiftCallLabels(segment: string): string {
  return segment.replace(/\b([A-Za-z_$][\w$]*)\s*\(([^()]*)\)/g, (match, name: string, rawArgs: string) => {
    if (/^(?:if|while|for|switch|func|guard|return)$/.test(name)) return match;
    const stripped = splitTopLevelCommas(rawArgs)
      .map((arg) => arg.replace(/^([A-Za-z_$][\w$]*)\s*:\s*(?!=)/, ""))
      .join(", ");
    return `${name}(${stripped})`;
  });
}

function transformSwift(source: string): string {
  const normalized = normalizeTripleQuotedStrings(source.replace(/\r\n?/g, "\n"));
  const lines = normalized.split("\n");
  const out: string[] = [];
  const declaredClasses: string[] = [];
  const classes: Array<{ name: string; fields: Set<string> }> = [];
  const scopes: Array<{ kind: "class" | "method" | "block"; locals?: Set<string> }> = [];
  const directClass = (): boolean =>
    scopes.length > 0 && scopes[scopes.length - 1]!.kind === "class";
  const currentClass = () => (classes.length > 0 ? classes[classes.length - 1] : undefined);
  const activeLocals = (): Set<string> => {
    const locals = new Set<string>();
    for (const scope of scopes) {
      if (scope.kind === "method" && scope.locals) {
        for (const name of scope.locals) locals.add(name);
      }
    }
    return locals;
  };
  const inMethod = (): boolean => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i]!.kind === "class") return false;
      if (scopes[i]!.kind === "method") return true;
    }
    return false;
  };
  const prefixNewForClasses = (line: string): string => {
    let result = line;
    for (const name of declaredClasses) {
      result = result.replace(
        new RegExp(`\\b${name}\\s*\\(`, "g"),
        (match, offset: number, whole: string) => {
          const before = whole.slice(0, offset);
          if (/(?:\bnew|\bclass|\bfunction)\s*$/.test(before)) return match;
          return `new ${name}(`;
        },
      );
    }
    return result;
  };
  const rewriteFields = (line: string): string =>
    inMethod() ? prefixThisForFields(line, currentClass()?.fields ?? new Set(), activeLocals()) : line;
  const popScopes = (count: number): void => {
    for (let i = 0; i < count; i++) {
      const popped = scopes.pop();
      if (popped?.kind === "class") classes.pop();
    }
  };

  for (const rawLine of lines) {
    const withoutComment = stripLineComment(rawLine, "//");
    if (!withoutComment.trim()) {
      out.push("");
      continue;
    }
    const indent = /^[ \t]*/.exec(withoutComment)?.[0] ?? "";
    let text = withoutComment.trim();
    if (/^\}/.test(text)) {
      popScopes((text.match(/^\}+/) ?? [""])[0].length);
    }
    text = rewriteDartSwiftKotlinStrings(text, "swift");

    const classMatch = /^(?:(?:public|private|internal|open|final|fileprivate)\s+)*class\s+([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$.]*))?\s*\{$/.exec(
      text,
    );
    if (classMatch) {
      const name = classMatch[1]!;
      if (!declaredClasses.includes(name)) declaredClasses.push(name);
      classes.push({ name, fields: new Set() });
      scopes.push({ kind: "class" });
      out.push(`${indent}class ${name}${classMatch[2] ? ` extends ${classMatch[2]}` : ""} {`);
      continue;
    }

    const initInline = /^(?:(?:public|private|internal|open|final|convenience|required)\s+)*init\s*\(([^)]*)\)\s*\{(.*)\}$/.exec(
      text,
    );
    const initOpen = /^(?:(?:public|private|internal|open|final|convenience|required)\s+)*init\s*\(([^)]*)\)\s*\{$/.exec(
      text,
    );
    if (initInline || initOpen) {
      const params = stripTypedParams((initInline ?? initOpen)![1]!);
      const locals = extractParamNames(params);
      if (initInline) {
        let body = applyOutsideQuotes(initInline[2]!, (seg) =>
          seg.replace(/\bself\b/g, "this").replace(/\bnil\b/g, "null"),
        );
        body = prefixThisForFields(body, currentClass()?.fields ?? new Set(), locals);
        out.push(`${indent}constructor(${params}) {${body}}`);
      } else {
        out.push(`${indent}constructor(${params}) {`);
        scopes.push({ kind: "method", locals });
      }
      continue;
    }

    const funcInline = /^(?:(?:public|private|internal|open|final|fileprivate|static|class|override|mutating|@discardableResult)\s+)*func\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:->\s*[^{]+)?\{(.*)\}$/.exec(
      text,
    );
    const funcOpen = /^(?:(?:public|private|internal|open|final|fileprivate|static|class|override|mutating|@discardableResult)\s+)*func\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:->\s*[^{]+)?\{$/.exec(
      text,
    );
    if (funcInline || funcOpen) {
      const match = (funcInline ?? funcOpen)!;
      const name = match[1]!;
      const params = stripTypedParams(match[2]!);
      const locals = extractParamNames(params);
      const isMethod = directClass();
      const head = isMethod ? `${name}(${params})` : `function ${name}(${params})`;
      if (funcInline) {
        let body = applyOutsideQuotes(funcInline[3]!, (seg) =>
          seg
            .replace(/\bprint\s*\(/g, "console.log(")
            .replace(/\bnil\b/g, "null")
            .replace(/\bself\b/g, "this"),
        );
        if (isMethod) {
          body = prefixThisForFields(body, currentClass()?.fields ?? new Set(), locals);
        }
        out.push(`${indent}${head} {${body}}`);
      } else {
        out.push(`${indent}${head} {`);
        scopes.push({ kind: isMethod ? "method" : "block", locals: isMethod ? locals : undefined });
      }
      continue;
    }

    if (directClass()) {
      const fieldMatch = /^(?:(?:public|private|internal|open|final|lazy|weak|unowned)\s+)*(?:var|let)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=\s*(.+)$/.exec(
        text,
      );
      if (fieldMatch) {
        const name = fieldMatch[1]!;
        currentClass()!.fields.add(name);
        const value = applyOutsideQuotes(fieldMatch[2]!.replace(/;\s*$/, ""), (segment) =>
          segment
            .replace(/\bnil\b/g, "null")
            .replace(/\bself\b/g, "this"),
        );
        out.push(`${indent}${name} = ${value};`);
        continue;
      }
    }

    text = applyOutsideQuotes(text, (segment) =>
      segment
        .replace(/\bprint\s*\(/g, "console.log(")
        .replace(/\bnil\b/g, "null")
        .replace(/\bself\b/g, "this")
        .replace(/\bvar\b/g, "let")
        .replace(/\blet\s+([A-Za-z_$][\w$]*)\s*:\s*[^=]+=/g, "let $1 =")
        .replace(/\b([A-Za-z_$][\w$]*)\s*:\s*(?:Int|Double|Float|String|Bool|Character|Void|Any)\b/g, "$1")
        .replace(/\b(?:Int|Double|Float|String|Bool|Character|Void|Any)\b/g, ""),
    );

    if (/^if\s+/.test(text)) {
      const m = /^if\s+(.+?)\s*\{$/.exec(text);
      if (m) text = `if (${m[1]}) {`;
      else text = text.replace(/^if\s+([^{]+?)\s*\{/, "if ($1) {");
    } else if (/^while\s+/.test(text)) {
      const m = /^while\s+(.+?)\s*\{$/.exec(text);
      if (m) text = `while (${m[1]}) {`;
    } else if (/^for\s+(.+?)\s+in\s+(.+?)\s*\{$/.test(text)) {
      const m = /^for\s+(.+?)\s+in\s+(.+?)\s*\{$/.exec(text)!;
      const variable = m[1]!.trim();
      const range = /^(.+?)\s*(\.\.<|\.\.\.)\s*(.+)$/.exec(m[2]!.trim());
      if (range) {
        const op = range[2] === "..<" ? "<" : "<=";
        text = `for (let ${variable} = ${range[1]}; ${variable} ${op} ${range[3]}; ${variable}++) {`;
      } else {
        text = `for (const ${variable} of ${m[2]}) {`;
      }
    } else if (/^guard\s+/.test(text)) {
      const m = /^guard\s+(.+?)\s+else\s*\{$/.exec(text);
      if (m) text = `if (!(${m[1]})) {`;
    } else {
      text = stripSwiftCallLabels(text);
      if (
        !/^function\s+/.test(text) &&
        !/^class\s+/.test(text) &&
        !/^constructor\s*\(/.test(text)
      ) {
        text = prefixNewForClasses(text);
      }
      text = rewriteFields(text);
      if (!endsWithBlockOpener(text) && !/^\}$/.test(text.trim())) {
        text = ensureSemicolon(text);
      }
    }
    if (text.endsWith("{")) scopes.push({ kind: "block" });
    out.push(`${indent}${text}`);
  }
  return out.join("\n");
}

function transformKotlin(source: string): string {
  const normalized = normalizeTripleQuotedStrings(source.replace(/\r\n?/g, "\n"));
  const lines = normalized.split("\n");
  const out: string[] = [];
  const declaredClasses: string[] = [];
  const classes: Array<{ name: string; fields: Set<string> }> = [];
  const scopes: Array<{ kind: "class" | "method" | "block"; locals?: Set<string> }> = [];
  const directClass = (): boolean =>
    scopes.length > 0 && scopes[scopes.length - 1]!.kind === "class";
  const currentClass = () => (classes.length > 0 ? classes[classes.length - 1] : undefined);
  const activeLocals = (): Set<string> => {
    const locals = new Set<string>();
    for (const scope of scopes) {
      if (scope.kind === "method" && scope.locals) {
        for (const name of scope.locals) locals.add(name);
      }
    }
    return locals;
  };
  const inMethod = (): boolean => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i]!.kind === "class") return false;
      if (scopes[i]!.kind === "method") return true;
    }
    return false;
  };
  const prefixNewForClasses = (line: string): string => {
    let result = line;
    for (const name of declaredClasses) {
      result = result.replace(
        new RegExp(`\\b${name}\\s*\\(`, "g"),
        (match, offset: number, whole: string) => {
          const before = whole.slice(0, offset);
          if (/(?:\bnew|\bclass|\bfunction)\s*$/.test(before)) return match;
          return `new ${name}(`;
        },
      );
    }
    return result;
  };
  const rewriteFields = (line: string): string =>
    inMethod() ? prefixThisForFields(line, currentClass()?.fields ?? new Set(), activeLocals()) : line;
  const popScopes = (count: number): void => {
    for (let i = 0; i < count; i++) {
      const popped = scopes.pop();
      if (popped?.kind === "class") classes.pop();
    }
  };

  for (const rawLine of lines) {
    const withoutComment = stripLineComment(rawLine, "//");
    if (!withoutComment.trim()) {
      out.push("");
      continue;
    }
    const indent = /^[ \t]*/.exec(withoutComment)?.[0] ?? "";
    let text = withoutComment.trim();
    if (/^\}/.test(text)) {
      popScopes((text.match(/^\}+/) ?? [""])[0].length);
    }
    text = rewriteDartSwiftKotlinStrings(text, "kotlin");

    const classMatch = /^(?:(?:public|private|internal|open|data|sealed|abstract|final|enum|annotation|value)\s+)*class\s+([A-Za-z_$][\w$]*)(?:\s*<[^>]*>)?\s*(?:\(([^)]*)\))?\s*(?::\s*[^{]+)?(\{)?$/.exec(
      text,
    );
    if (classMatch) {
      const name = classMatch[1]!;
      if (!declaredClasses.includes(name)) declaredClasses.push(name);
      const rawCtor = classMatch[2]?.trim() ?? "";
      const hasBody = Boolean(classMatch[3]);
      const fields = new Set<string>();
      const params: string[] = [];
      const assignments: string[] = [];
      if (rawCtor) {
        for (const part of splitTopLevelCommas(rawCtor)) {
          const p = part.trim();
          if (!p) continue;
          const prop = /^(?:(?:private|public|protected|internal)\s+)?(?:val|var)\s+([A-Za-z_$][\w$]*)/.exec(p);
          const stripped = stripTypedParams(p.replace(/^(?:(?:private|public|protected|internal)\s+)?/, ""));
          if (!stripped) continue;
          params.push(stripped);
          if (prop) {
            fields.add(prop[1]!);
            assignments.push(`this.${prop[1]} = ${prop[1]};`);
          }
        }
      }
      const ctor = params.length > 0
        ? `constructor(${params.join(", ")}) { ${assignments.join(" ")} }`
        : "";
      if (hasBody) {
        out.push(`${indent}class ${name} {`);
        if (ctor) out.push(`${indent}  ${ctor}`);
        classes.push({ name, fields });
        scopes.push({ kind: "class" });
      } else {
        out.push(`${indent}class ${name} {${ctor ? ` ${ctor} ` : ""}}`);
      }
      continue;
    }

    if (directClass()) {
      const fieldMatch = /^(?:(?:private|public|protected|internal|override|lateinit)\s+)*(val|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?(?:=\s*(.+))?$/.exec(
        text,
      );
      if (fieldMatch) {
        const name = fieldMatch[2]!;
        currentClass()!.fields.add(name);
        const value = fieldMatch[3];
        out.push(`${indent}${name}${value !== undefined ? ` = ${value.replace(/;\s*$/, "")}` : ""};`);
        continue;
      }
    }

    const funExpr = /^(?:(?:private|public|internal|protected|suspend|inline|override|open|operator|infix|tailrec)\s+)*fun\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^{=]+)?=\s*(.+)$/.exec(
      text,
    );
    const funInline = /^(?:(?:private|public|internal|protected|suspend|inline|override|open|operator|infix|tailrec)\s+)*fun\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^{=]+)?\{(.*)\}$/.exec(
      text,
    );
    const funOpen = /^(?:(?:private|public|internal|protected|suspend|inline|override|open|operator|infix|tailrec)\s+)*fun\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^{=]+)?\{$/.exec(
      text,
    );
    if (funExpr || funInline || funOpen) {
      const match = (funExpr ?? funInline ?? funOpen)!;
      const name = match[1]!;
      const params = stripTypedParams(match[2]!);
      const locals = extractParamNames(params);
      const isMethod = directClass();
      const head = isMethod ? `${name}(${params})` : `function ${name}(${params})`;
      if (funExpr) {
        let body = `return ${funExpr[3]!.replace(/;\s*$/, "")};`;
        body = applyOutsideQuotes(body, (seg) => seg.replace(/\bself\b/g, "this"));
        if (isMethod) body = prefixThisForFields(body, currentClass()?.fields ?? new Set(), locals);
        out.push(`${indent}${head} { ${body} }`);
      } else if (funInline) {
        let body = applyOutsideQuotes(funInline[3]!, (seg) =>
          seg.replace(/\bprintln\s*\(/g, "console.log(").replace(/\bprint\s*\(/g, "console.log(").replace(/\bself\b/g, "this"),
        );
        if (isMethod) body = prefixThisForFields(body, currentClass()?.fields ?? new Set(), locals);
        out.push(`${indent}${head} {${body}}`);
      } else {
        out.push(`${indent}${head} {`);
        scopes.push({ kind: isMethod ? "method" : "block", locals: isMethod ? locals : undefined });
      }
      continue;
    }

    text = applyOutsideQuotes(text, (segment) => {
      let result = segment
        .replace(/\bprintln\s*\(/g, "console.log(")
        .replace(/\bprint\s*\(/g, "console.log(")
        .replace(/\bnil\b/g, "null")
        .replace(/\bself\b/g, "this");
      const valMatch = /^(val|var)\s+([A-Za-z_$][\w$]*)(?:\s*:\s*[^=]+)?\s*=(?!=)\s*(.*)$/.exec(result);
      if (valMatch) {
        result = `${valMatch[1] === "val" ? "const" : "let"} ${valMatch[2]} = ${valMatch[3]}`;
      } else {
        const bareVal = /^(val|var)\s+([A-Za-z_$][\w$]*)(?:\s*:\s*[^=]+)?$/.exec(result);
        if (bareVal) {
          result = `${bareVal[1] === "val" ? "const" : "let"} ${bareVal[2]};`;
        }
      }
      return result;
    });

    const forUntil = /^for\s*\(\s*([A-Za-z_$][\w$]*)\s+in\s+(.+?)\s+until\s+(.+?)\s*\)\s*\{$/.exec(text);
    if (forUntil) {
      text = `for (let ${forUntil[1]} = ${forUntil[2]}; ${forUntil[1]} < ${forUntil[3]}; ${forUntil[1]}++) {`;
    } else {
      const forRange = /^for\s*\(\s*([A-Za-z_$][\w$]*)\s+in\s+(.+?)\.\.(.+?)\s*\)\s*\{$/.exec(text);
      if (forRange) {
        text = `for (let ${forRange[1]} = ${forRange[2]}; ${forRange[1]} <= ${forRange[3]}; ${forRange[1]}++) {`;
      } else {
        const forIn = /^for\s*\(\s*([A-Za-z_$][\w$]*)\s+in\s+(.+?)\s*\)\s*\{$/.exec(text);
        if (forIn) text = `for (const ${forIn[1]} of ${forIn[2]}) {`;
      }
    }
    if (/^if\s+/.test(text)) {
      const m = /^if\s+(.+?)\s*\{$/.exec(text);
      if (m) text = `if (${m[1]}) {`;
    } else if (/^while\s+/.test(text)) {
      const m = /^while\s+(.+?)\s*\{$/.exec(text);
      if (m) text = `while (${m[1]}) {`;
    }
    if (
      !/^(?:function|class|constructor)\b/.test(text) &&
      !/^(?:if|for|while|else|return|throw|break|continue)\b/.test(text)
    ) {
      text = prefixNewForClasses(text);
    }
    text = rewriteFields(text);
    if (!endsWithBlockOpener(text) && !/^\}$/.test(text.trim())) {
      text = ensureSemicolon(text);
    }
    if (text.endsWith("{")) scopes.push({ kind: "block" });
    out.push(`${indent}${text}`);
  }
  return out.join("\n");
}

function transformCSharp(source: string): string {
  const normalized = normalizeTripleQuotedStrings(source.replace(/\r\n?/g, "\n"));
  const lines = normalized.split("\n");
  const out: string[] = [];
  const classes: Array<{ name: string; fields: Set<string> }> = [];
  const scopes: Array<{ kind: "class" | "method" | "block"; locals?: Set<string> }> = [];
  const directClass = (): boolean =>
    scopes.length > 0 && scopes[scopes.length - 1]!.kind === "class";
  const currentClass = () => (classes.length > 0 ? classes[classes.length - 1] : undefined);
  const activeLocals = (): Set<string> => {
    const locals = new Set<string>();
    for (const scope of scopes) {
      if (scope.kind === "method" && scope.locals) {
        for (const name of scope.locals) locals.add(name);
      }
    }
    return locals;
  };
  const inMethod = (): boolean => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i]!.kind === "class") return false;
      if (scopes[i]!.kind === "method") return true;
    }
    return false;
  };
  const rewriteFields = (line: string): string =>
    inMethod() ? prefixThisForFields(line, currentClass()?.fields ?? new Set(), activeLocals()) : line;
  const popScopes = (count: number): void => {
    for (let i = 0; i < count; i++) {
      const popped = scopes.pop();
      if (popped?.kind === "class") classes.pop();
    }
  };
  const convertCSharpExpr = (value: string): string =>
    applyOutsideQuotes(value, (segment) =>
      segment
        .replace(/\bConsole\.WriteLine\s*\(/g, "console.log(")
        .replace(/\bConsole\.Write\s*\(/g, "console.log(")
        .replace(/\bthrow\s+new\s+Exception\s*\(/g, "throw new Error(")
        .replace(/\bnew\s+[A-Za-z_$][\w$]*(?:<[^>]*>)?\s*\[\s*\]\s*\{([^{}]*)\}/g, "[$1]")
        .replace(/\bnew\s+(?:List|HashSet)<[^>]*>\s*\{([^{}]*)\}/g, "[$1]")
        .replace(/\bnew\s+(?:List|HashSet)<[^>]*>\s*\(\)/g, "[]")
        .replace(/\bnew\s+Dictionary<[^>]*>\s*\(\)/g, "({})")
        .replace(/\b(?:List|Dictionary|HashSet|IEnumerable|IList)(?:<[^>]*>)?\s+([A-Za-z_$][\w$]*)\s*=/g, "let $1 =")
        .replace(/\b(?:string|int|long|double|float|bool|decimal|char|object|[A-Z][\w$]*(?:<[^>]*>)?)\s+([A-Za-z_$][\w$]*)\s*=(?!=)/g, "let $1 =")
        .replace(/\bvar\s+([A-Za-z_$][\w$]*)\s*=/g, "let $1 =")
        .replace(/\.Add\s*\(/g, ".push(")
        .replace(/\.Contains\s*\(/g, ".includes(")
        .replace(/\.Count\b/g, ".length")
        .replace(/\.Length\b/g, ".length")
        .replace(/\[[A-Za-z_$][\w$]*(?:\([^)]*\))?\]\s*/g, ""),
    );

  for (const rawLine of lines) {
    const withoutComment = stripLineComment(rawLine, "//");
    if (!withoutComment.trim()) {
      out.push("");
      continue;
    }
    const indent = /^[ \t]*/.exec(withoutComment)?.[0] ?? "";
    let text = withoutComment.trim();
    if (/^\}/.test(text)) {
      popScopes((text.match(/^\}+/) ?? [""])[0].length);
    }
    if (/^using\s+[^;]+;$/.test(text)) continue;
    text = rewriteDartSwiftKotlinStrings(text, "csharp");

    const namespaceMatch = /^namespace\s+[A-Za-z_$][\w$.]*\s*\{$/.exec(text);
    if (namespaceMatch) {
      out.push(`${indent}{`);
      scopes.push({ kind: "block" });
      continue;
    }

    const classMatch = /^(?:(?:public|private|internal|protected|static|abstract|sealed|partial)\s+)*class\s+([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$.]*))?\s*\{$/.exec(
      text,
    );
    if (classMatch) {
      const name = classMatch[1]!;
      classes.push({ name, fields: new Set() });
      scopes.push({ kind: "class" });
      out.push(`${indent}class ${name}${classMatch[2] ? ` extends ${classMatch[2]}` : ""} {`);
      continue;
    }

    if (directClass() && currentClass()) {
      const fieldMatch = /^(?:(?:public|private|protected|internal|static|readonly|volatile|new)\s+)*(?:const\s+)?(?:[A-Za-z_$][\w$.]*(?:\s*<[^>]*>)?(?:\s*\[\s*\])?\??)\s+([A-Za-z_$][\w$]*)\s*(?:=\s*(.+?))?\s*;$/.exec(
        text,
      );
      if (fieldMatch) {
        const name = fieldMatch[1]!;
        currentClass()!.fields.add(name);
        const value = fieldMatch[2];
        out.push(`${indent}${name}${value !== undefined ? ` = ${convertCSharpExpr(value)}` : ""};`);
        continue;
      }
    }

    const isControl = /^(?:if|for|foreach|while|switch|catch|else|try|do|lock|using|finally)\b/.test(text);
    const singleMethod = /^(?:(?:public|private|protected|internal|static|virtual|override|async|sealed|new)\s+)*(?:[A-Za-z_$][\w$<>\[\]?,]*\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{(.*)\}$/.exec(
      text,
    );
    const methodMatch = /^(?:(?:public|private|protected|internal|static|virtual|override|async|sealed|new)\s+)*(?:[A-Za-z_$][\w$<>\[\]?,]*\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{$/.exec(
      text,
    );
    const isInClass = classes.length > 0;
    if ((singleMethod || methodMatch) && !isControl) {
      const match = (singleMethod ?? methodMatch)!;
      const name = match[1]!;
      const className = currentClass()?.name;
      const isCtor = className !== undefined && name === className;
      const params = stripTypedParams(match[2]!);
      const locals = extractParamNames(params);
      const head = isInClass
        ? isCtor
          ? `constructor(${params})`
          : `${name}(${params})`
        : `function ${name}(${params})`;
      if (singleMethod) {
        let body = convertCSharpExpr(singleMethod[3]!);
        if (isInClass) body = prefixThisForFields(body, currentClass()!.fields, locals);
        out.push(`${indent}${head} {${body}}`);
      } else {
        out.push(`${indent}${head} {`);
        scopes.push({ kind: isInClass ? "method" : "block", locals: isInClass ? locals : undefined });
      }
      continue;
    }

    text = convertCSharpExpr(text);
    text = applyOutsideQuotes(text, (segment) =>
      segment
        .replace(/\bforeach\s*\(\s*(?:var|string|int|double|bool)\s+([A-Za-z_$][\w$]*)\s+in\s+(.+?)\s*\)\s*\{/g, "for (const $1 of $2) {")
        .replace(/\bfor\s*\(\s*(?:int|var)\s+([A-Za-z_$][\w$]*)\s*=/g, "for (let $1 =")
        .replace(/\b(?:string|int|long|double|float|bool|decimal|char|object|[A-Z][\w$]*(?:<[^>]*>)?)\s+([A-Za-z_$][\w$]*)\s*;/g, "let $1;"),
    );
    if (
      !isControl &&
      !/^(?:function|class|constructor)\b/.test(text)
    ) {
      text = rewriteFields(text);
    }
    if (!endsWithBlockOpener(text) && !/^\}$/.test(text.trim())) {
      text = ensureSemicolon(text);
    }
    if (text.endsWith("{")) scopes.push({ kind: "block" });
    out.push(`${indent}${text}`);
  }
  return out.join("\n");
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
    case "lua":
      return transformLua(code);
    case "python":
      return transformPython(code);
    case "ruby":
      return transformRuby(code);
    case "dart":
      return transformDart(code);
    case "swift":
      return transformSwift(code);
    case "kotlin":
      return transformKotlin(code);
    case "csharp":
      return transformCSharp(code);
    default:
      return code;
  }
}
