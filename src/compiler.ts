import type { Program } from "./ast.ts";
import type { CompileWarning, SemanticInfo } from "./checker.ts";
import {
  compileModuleGraph,
  type ModuleGraphEntry,
  type ModuleHost,
} from "./modules.ts";

export type CompileTarget = "es2022" | "es2023" | "es2024" | "es2025" | "es2026" | "ts" | "ts7.1.2" | "as" | "as3" | "as2";
export type CompileStyle = "expanded" | "compressed" | "baremin";

export interface CompileOptions {
  /** File name used in diagnostics. Defaults to "<input>". */
  fileName?: string;
  /** Optional override for reading imported modules. Defaults to the filesystem. */
  moduleHost?: ModuleHost;
  /** Generate a V3 source map and inline comment (default true). */
  sourceMap?: boolean;
  /** Append the source map as a data URL comment when sourceMap is enabled (default true). */
  inlineSourceMap?: boolean;
  /** Output target. Defaults to es2022. */
  target?: CompileTarget;
  /** Output style. Defaults to expanded. */
  style?: CompileStyle;
}

export interface CompileResult {
  code: string;
  ast: Program;
  info: SemanticInfo;
  warnings: CompileWarning[];
  sourceMap?: string;
  /** Every module loaded while compiling (entry first/reachable dependencies). */
  modules?: ModuleGraphEntry[];
  /** Resolved module id of the entry file. */
  entryId?: string;
  target?: CompileTarget;
  style?: CompileStyle;
}

/**
 * Compiles TRAGScript source to ES2022 JavaScript, resolving relative `.trag`
 * and `.tragscript` imports. Throws CompileError with one or more diagnostics on
 * lexical, syntax, module, or type errors.
 */
function simpleSourceMap(code: string, fileName: string, source: string): string {
  const lines = code.split("\n").length;
  const mappings = Array.from({ length: lines }, () => "AAAA").join(";");
  return JSON.stringify({ version: 3, file: fileName.replace(/\.tragscript$|\.tgs$|\.trag$/, ".js"), sources: [fileName], sourcesContent: [source], names: [], mappings });
}

type Tok = { t: string; v: string };

function tokenizeForMinify(code: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const n = code.length;
  const push = (t: string, v: string) => out.push({ t, v });
  while (i < n) {
    const ch = code[i]!;
    const next = code[i + 1];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v") { i++; continue; }
    if (ch === "/" && next === "/") { while (i < n && code[i] !== "\n") i++; continue; }
    if (ch === "/" && next === "*") { i += 2; while (i + 1 < n && !(code[i] === "*" && code[i + 1] === "/")) i++; i = Math.min(n, i + 2); continue; }
    if (ch === "'" || ch === '"') {
      let j = i + 1; let v = ch;
      while (j < n) { const c = code[j]!; v += c; if (c === "\\") { j++; if (j < n) { v += code[j]!; j++; continue; } } if (c === ch) { j++; break; } j++; }
      push("str", v); i = j; continue;
    }
    if (ch === "`") {
      let j = i + 1; let v = "`"; let depth = 0;
      while (j < n) { const c = code[j]!; v += c; if (c === "\\") { j++; if (j < n) { v += code[j]!; j++; continue; } }
        if (c === "$" && code[j + 1] === "{") { depth++; v += "{"; j += 2; continue; }
        if (depth > 0 && c === "{") depth++;
        if (depth > 0 && c === "}") { depth--; if (depth === 0) { j++; continue; } }
        if (c === "`" && depth === 0) { j++; break; }
        j++; }
      push("tmpl", v); i = j; continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(next ?? ""))) {
      let j = i;
      if (ch === "0" && (next === "x" || next === "X" || next === "b" || next === "B" || next === "o" || next === "O")) { j += 2; while (j < n && /[0-9a-fA-F_]/.test(code[j]!)) j++; }
      else { while (j < n && /[0-9_]/.test(code[j]!)) j++; if (code[j] === "." && /[0-9]/.test(code[j + 1] ?? "")) { j++; while (j < n && /[0-9_]/.test(code[j]!)) j++; } if (code[j] === "e" || code[j] === "E") { let k=j+1; if (code[k] === "+" || code[k] === "-") k++; if (/[0-9]/.test(code[k] ?? "")) { j=k; while (j < n && /[0-9_]/.test(code[j]!)) j++; } } }
      if (code[j] === "n") j++;
      push("num", code.slice(i, j)); i = j; continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1; while (j < n && /[A-Za-z0-9_$]/.test(code[j]!)) j++;
      push("id", code.slice(i, j)); i = j; continue;
    }
    // regex literal heuristic
    if (ch === "/") {
      const prev = out[out.length - 1];
      const prevVal = prev?.v ?? "";
      const canRegex = !prev || (prev.t === "punct" && /^(?:\(|\[|\{|,|;|:|=|!|\?|&|\||\^|%|<|>|\+|-|\*|\/|return|throw|case|of|in|typeof|void|delete|new|await|yield)$/.test(prevVal)) || (prev.t === "id" && /^(?:return|throw|case|of|in|typeof|void|delete|new|await|yield|else|do)$/.test(prevVal));
      if (canRegex && next !== "/" && next !== "*") {
        let j = i + 1; let inClass = false; let ok = true;
        while (j < n) { const c = code[j]!; if (c === "\\") { j += 2; continue; } if (c === "[") { inClass = true; j++; continue; } if (c === "]") { inClass = false; j++; continue; } if (c === "/" && !inClass) { j++; break; } if (c === "\n") { ok = false; break; } j++; }
        if (ok && j > i + 1) { while (j < n && /[a-z]/.test(code[j]!)) j++; push("re", code.slice(i, j)); i = j; continue; }
      }
    }
    // multi-char punctuators
    const three = code.slice(i, i + 3);
    const two = code.slice(i, i + 2);
    const punct3 = ["===", "!==", ">>>", "...", "**=", "&&=", "||=", "??="];
    const punct2 = ["=>","==","!=","<=",">=","++","--","+=","-=","*=","/=","%=","&&","||","??","?.","<<",">>","&=","|=","^=","**"];
    if (punct3.includes(three)) { push("punct", three); i += 3; continue; }
    if (punct2.includes(two)) { push("punct", two); i += 2; continue; }
    push("punct", ch); i++;
  }
  return out;
}

const JS_RESERVED = new Set(["break","case","catch","class","const","continue","debugger","default","delete","do","else","export","extends","false","finally","for","function","if","import","in","instanceof","new","null","return","super","switch","this","throw","true","try","typeof","var","void","while","with","let","static","yield","await","enum","implements","interface","package","private","protected","public","as","async","from","get","set","of","target","meta","arguments","eval","undefined","NaN","Infinity"]);
const JS_GLOBALS = new Set(["console","globalThis","window","self","process","Buffer","require","module","exports","__dirname","__filename","Math","JSON","Date","Array","Object","String","Number","Boolean","Symbol","BigInt","Map","Set","WeakMap","WeakSet","Promise","Proxy","Reflect","Error","TypeError","RangeError","RegExp","URL","URLSearchParams","TextEncoder","TextDecoder","fetch","setTimeout","clearTimeout","setInterval","clearInterval","queueMicrotask","atob","btoa","crypto","Uint8Array","ArrayBuffer","Int8Array","Int16Array","Int32Array","Float32Array","Float64Array","DataView","parseInt","parseFloat","isNaN","isFinite","undefined","NaN","Infinity","structuredClone","Atomics","SharedArrayBuffer","Bun","Deno"]);

function isIdentLike(t: Tok): boolean { return t.t === "id"; }
function canJoinNoSpace(a: Tok, b: Tok): boolean {
  if (!a || !b) return true;
  const aId = a.t === "id" || a.t === "num";
  const bId = b.t === "id" || b.t === "num";
  if (aId && bId) return false;
  // avoid `in`/`instanceof` becoming joined
  if (a.t === "id" && b.t === "id") return false;
  if (a.t === "id" && b.t === "num") return false;
  if (a.t === "num" && b.t === "id") return false;
  if (a.t === "punct" && b.t === "punct") {
    const pair = a.v + b.v;
    // avoid ++ +x, -- -x, etc.
    if ((a.v === "+" && b.v === "+") || (a.v === "-" && b.v === "-") || (a.v === "+" && b.v === "++") || (a.v === "-" && b.v === "--")) return false;
    if ((a.v === "/" && b.v === "/") || (a.v === "/" && b.v === "*")) return false;
    return true;
  }
  // regex after punct/id may be ambiguous; tokenizer already handled regex
  return true;
}

function shortenName(index: number): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$";
  let n = index;
  let name = chars[n % chars.length]!;
  n = Math.floor(n / chars.length);
  const tail = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$0123456789";
  while (n > 0) { n--; name += tail[n % tail.length]; n = Math.floor(n / tail.length); }
  return name;
}

function collectDeclaredNames(tokens: Tok[]): Set<string> {
  // Conservative: names that appear as object property keys or after '.' or '?.' should not be renamed.
  const propNames = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    if (t.t === "id" && prev && prev.t === "punct" && (prev.v === "." || prev.v === "?.")) propNames.add(t.v);
    // object literal key { foo: ... }
    if (t.t === "id") {
      const next = tokens[i + 1];
      const p2 = tokens[i - 2];
      if (next && next.t === "punct" && next.v === ":" && prev && prev.t === "punct" && (prev.v === "{" || prev.v === ",")) propNames.add(t.v);
      // method definitions in class/object: name( ... ) { at start-ish
      if (next && next.t === "punct" && next.v === "(" && prev && prev.t === "punct" && (prev.v === "{" || prev.v === ";" || prev.v === "}")) propNames.add(t.v);
    }
  }
  return propNames;
}

function minifyBaremin(code: string): string {
  const tokens = tokenizeForMinify(code);
  if (tokens.length === 0) return "";
  const propNames = collectDeclaredNames(tokens);
  // Never rename common method/special names.
  for (const k of ["constructor","prototype","toString","valueOf","then","length"]) propNames.add(k);

  // Collect declaration counts for frequency sorting.
  const counts = new Map<string, number>();
  const declared = new Set<string>();
  const exported = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.t === "id") counts.set(t.v, (counts.get(t.v) ?? 0) + 1);
    const prev = tokens[i - 1];
    const p2 = tokens[i - 2];
    if (t.t === "id" && prev && prev.t === "id" && (prev.v === "const" || prev.v === "let" || prev.v === "var" || prev.v === "function" || prev.v === "class" || prev.v === "catch")) {
      declared.add(t.v);
    }
    // export declarations
    if (p2 && p2.t === "id" && p2.v === "export" && prev && prev.t === "id" && (prev.v === "const" || prev.v === "let" || prev.v === "var" || prev.v === "function" || prev.v === "class") && t.t === "id") {
      exported.add(t.v);
    }
    if (i >= 3) {
      const a=tokens[i-3], b=tokens[i-2], c=tokens[i-1];
      if (a?.t==="id" && a.v==="export" && b?.t==="id" && b.v==="async" && c?.t==="id" && c.v==="function" && t.t==="id") exported.add(t.v);
    }
    // export default function name
    if (i >= 3) {
      const a=tokens[i-3], b=tokens[i-2], c=tokens[i-1];
      if (a?.t==="id" && a.v==="export" && b?.t==="id" && b.v==="default" && c?.t==="id" && c.v==="function" && t.t==="id") exported.add(t.v);
    }
  }
  // also mark params: id after '(' or ',' inside paren contexts when followed by ',' ')' '=' ':' 
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    if (t.t === "id" && prev && prev.t === "punct" && (prev.v === "(" || prev.v === ",") ) {
      if (next && next.t === "punct" && (next.v === "," || next.v === ")" || next.v === "=" || next.v === ":" )) {
        // likely a parameter
        declared.add(t.v);
      }
    }
  }

  // Build rename map for eligible identifiers.
  const eligible = [...declared].filter((name) => !JS_RESERVED.has(name) && !JS_GLOBALS.has(name) && !propNames.has(name) && !exported.has(name));
  eligible.sort((a,b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b));
  const used = new Set<string>([...JS_RESERVED, ...JS_GLOBALS, ...propNames, ...exported, ...[...declared].filter(n => !eligible.includes(n))]);
  const rename = new Map<string, string>();
  let idx = 0;
  for (const name of eligible) {
    let candidate = "";
    do { candidate = shortenName(idx++); } while (used.has(candidate));
    used.add(candidate);
    rename.set(name, candidate);
  }

  // Apply renames (skip property accesses and object keys).
  const out: Tok[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = out[out.length - 1];
    const prevRaw = tokens[i - 1];
    if (t.t === "id") {
      const isProp = prevRaw && prevRaw.t === "punct" && (prevRaw.v === "." || prevRaw.v === "?.");
      // object key position: { name: ... } or , name:
      let isKey = false;
      const next = tokens[i + 1];
      if (!isProp && next && next.t === "punct" && next.v === ":") {
        // look back for { or , at same object-literal-ish level (rough)
        if (prevRaw && prevRaw.t === "punct" && (prevRaw.v === "{" || prevRaw.v === ",")) isKey = true;
      }
      // method name after get/set/static? keep
      if (!isProp && !isKey && rename.has(t.v)) {
        out.push({ ...t, v: rename.get(t.v)! });
        continue;
      }
    }
    out.push(t);
  }

  // Literal/syntax golf pass
  const golfed: Tok[] = [];
  for (let i = 0; i < out.length; i++) {
    const t = out[i]!;
    if (t.t === "id" && t.v === "true") { golfed.push({ t: "punct", v: "!" }, { t: "num", v: "0" }); continue; }
    if (t.t === "id" && t.v === "false") { golfed.push({ t: "punct", v: "!" }, { t: "num", v: "1" }); continue; }
    if (t.t === "id" && t.v === "undefined") { golfed.push({ t: "id", v: "void" }, { t: "num", v: "0" }); continue; }
    if (t.t === "num") {
      let v = t.v;
      // 0.5 -> .5
      if (/^0\.(\d+)$/.test(v)) v = v.slice(1);
      // 1000 -> 1e3 when shorter
      const m = /^([1-9])([0]+)$/.exec(v);
      if (m && m[2]!.length >= 2) {
        const sci = `${m[1]}e${m[2]!.length}`;
        if (sci.length < v.length) v = sci;
      }
      golfed.push({ ...t, v });
      continue;
    }
    golfed.push(t);
  }

  // Arrow simplification: (a)=>{return EXPR;} => a=>EXPR (simple case)
  const simp: Tok[] = [];
  for (let i = 0; i < golfed.length; i++) {
    // pattern: ( id ) => { return ... ; }
    if (golfed[i]?.t === "punct" && golfed[i]!.v === "(") {
      const a = golfed[i+1], b = golfed[i+2], c = golfed[i+3], d = golfed[i+4], e = golfed[i+5];
      if (a?.t === "id" && b?.t === "punct" && b.v === ")" && c?.t === "punct" && c.v === "=>" && d?.t === "punct" && d.v === "{" && e?.t === "id" && e.v === "return") {
        // find matching } for this block and ensure it's `return EXPR; }` only
        let depth = 0; let j = i+4; let end = -1;
        for (; j < golfed.length; j++) { if (golfed[j]!.t === "punct" && golfed[j]!.v === "{") depth++; else if (golfed[j]!.t === "punct" && golfed[j]!.v === "}") { depth--; if (depth === 0) { end = j; break; } } }
        if (end !== -1) {
          const inside = golfed.slice(i+6, end); // after return
          // remove trailing ; if present
          const trimmed = inside.length > 0 && inside[inside.length-1]!.t === "punct" && inside[inside.length-1]!.v === ";" ? inside.slice(0,-1) : inside;
          // ensure no nested braces/semicolons that would break
          const hasBrace = trimmed.some(x => x.t === "punct" && (x.v === "{" || x.v === "}" || x.v === ";"));
          if (!hasBrace) {
            simp.push(a, c, ...trimmed);
            i = end;
            continue;
          }
        }
      }
    }
    simp.push(golfed[i]!);
  }

  // Merge adjacent const/let declarations: const a=1;const b=2; => const a=1,b=2;
  const merged2: Tok[] = [];
  for (let i = 0; i < simp.length; i++) {
    const t = simp[i]!;
    if (t.t === "punct" && t.v === ";" ) {
      const next = simp[i+1];
      const prevDecl = (() => { // find decl keyword for current statement start
        let k = merged2.length - 1;
        for (; k >= 0; k--) { if (merged2[k]!.t === "punct" && (merged2[k]!.v === ";" || merged2[k]!.v === "{" || merged2[k]!.v === "}")) break; }
        for (let m = k+1; m < merged2.length; m++) { if (merged2[m]!.t === "id" && (merged2[m]!.v === "const" || merged2[m]!.v === "let" || merged2[m]!.v === "var")) return merged2[m]!.v; }
        return null;
      })();
      if (next && next.t === "id" && (next.v === "const" || next.v === "let" || next.v === "var") && prevDecl === next.v) {
        // replace ; const with ,
        merged2.push({ t: "punct", v: "," });
        i++; // skip the keyword
        continue;
      }
    }
    merged2.push(t);
  }

  // Render with minimal spaces
  let outStr = "";
  for (let i = 0; i < merged2.length; i++) {
    const t = merged2[i]!;
    const prev = merged2[i - 1];
    if (prev && !canJoinNoSpace(prev, t)) outStr += " ";
    // special: space needed before regex? tokenizer emitted re
    if (prev && prev.t === "id" && t.t === "re") outStr += " ";
    outStr += t.v;
  }
  // drop semicolons before } and at EOF
  outStr = outStr.replace(/;+(?=})/g, "");
  outStr = outStr.replace(/;+\s*$/g, "");
  return outStr;
}

function minifyCompressed(code: string): string {
  // comment/whitespace stripping only (no renaming/golf)
  const tokens = tokenizeForMinify(code);
  let outStr = "";
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const prev = tokens[i - 1];
    if (prev && !canJoinNoSpace(prev, t)) outStr += " ";
    if (prev && prev.t === "id" && t.t === "re") outStr += " ";
    outStr += t.v;
  }
  return outStr.trim();
}

function applyTargetPostprocess(code: string, target: CompileTarget): string {
  if (target === "as" || target === "as3") {
    // Wrap in package { ... } and make top-level exports public-ish.
    const body = code
      .replace(/^export\s+/gm, "public ")
      .replace(/^import\s+/gm, "import ");
    // Avoid double wrapping
    if (/^\s*package\s*\{/.test(body)) return body;
    return `package {\n${body.replace(/^/gm, "  ").replace(/^  $/gm, "")}\n}\n`;
  }
  if (target === "as2") {
    // No package wrapper; AS2 uses top-level classes/functions.
    return code
      .replace(/^export\s+/gm, "")
      .replace(/\bpublic\s+var\b/g, "var")
      .replace(/\bpublic\s+static\b/g, "static")
      .replace(/\bpublic\s+function\b/g, "function")
      .replace(/\bpublic\s+class\b/g, "class");
  }
  if (target === "ts" || target === "ts7.1.2") {
    // TS: keep as-is (codegen emitted annotations). Ensure no JS-only runtime oddities.
    return code;
  }
  return code;
}

export function applyOutputStyle(code: string, target: CompileTarget = "es2022", style: CompileStyle = "expanded"): string {
  let out = applyTargetPostprocess(code, target);
  if (style === "compressed") out = minifyCompressed(out) + "\n";
  else if (style === "baremin") out = minifyBaremin(out) + "\n";
  return out;
}


export function compile(source: string, options: CompileOptions = {}): CompileResult {
  const fileName = options.fileName ?? "<input>";
  const wantSourceMap = options.sourceMap !== false;
  const target = options.target ?? "es2022";
  const style = options.style ?? "expanded";
  const result = compileModuleGraph(source, fileName, {
    moduleHost: options.moduleHost,
    sourceMap: wantSourceMap,
    inlineSourceMap: options.inlineSourceMap !== false,
    target,
    style,
  });
  const modules = result.modules?.map((m) => ({
    ...m,
    code: applyOutputStyle(m.code, target, style),
  }));
  const code = applyOutputStyle(result.code, target, style);
  const out: CompileResult = {
    code,
    ast: result.ast,
    info: result.info,
    warnings: result.warnings,
    ...(modules ? { modules, entryId: result.entryId } : {}),
    ...(wantSourceMap
      ? { sourceMap: result.sourceMap ?? simpleSourceMap(code, fileName, source) }
      : {}),
    target,
    style,
  };
  return out;
}

export function transpile(source: string, options: CompileOptions = {}): string {
  return compile(source, options).code;
}
