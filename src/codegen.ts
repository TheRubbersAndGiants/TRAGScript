import type {
  AssignmentStatement,
  BindingPattern,
  BinaryOperator,
  BlockStatement,
  CallExpression,
  ClassDeclaration,
  ClassMember,
  ConstructorDeclaration,
  Expression,
  FieldDeclaration,
  ForInStatement,
  ForOfStatement,
  FunctionDeclaration,
  FunctionExpression,
  IfStatement,
  ImportDeclaration,
  MethodDeclaration,
  Parameter,
  Program,
  ReturnStatement,
  Statement,
  TryStatement,
  ThrowStatement,
  VarBinding,
  VarDeclStatement,
  WhileStatement,
} from "./ast.ts";
import type { SemanticInfo } from "./checker.ts";
import { CompileError } from "./diagnostics.ts";
import { transformPolyglot } from "./polyglot.ts";
import { DYNAMIC, type Type } from "./types.ts";

const PRECEDENCE = {
  ARROW: 0,
  CONDITIONAL: 1,
  NULLISH: 2,
  LOGICAL_OR: 3,
  LOGICAL_AND: 4,
  BITWISE_OR: 5,
  BITWISE_XOR: 6,
  BITWISE_AND: 7,
  EQUALITY: 8,
  RELATIONAL: 9,
  SHIFT: 10,
  ADDITIVE: 11,
  MULTIPLICATIVE: 12,
  UNARY: 13,
  POSTFIX: 14,
  PRIMARY: 15,
} as const;

const BINARY_PRECEDENCE: Readonly<Record<BinaryOperator, number>> = {
  "??": PRECEDENCE.NULLISH,
  "||": PRECEDENCE.LOGICAL_OR,
  "&&": PRECEDENCE.LOGICAL_AND,
  "|": PRECEDENCE.BITWISE_OR,
  "^": PRECEDENCE.BITWISE_XOR,
  "&": PRECEDENCE.BITWISE_AND,
  "==": PRECEDENCE.EQUALITY,
  "!=": PRECEDENCE.EQUALITY,
  "===": PRECEDENCE.EQUALITY,
  "!==": PRECEDENCE.EQUALITY,
  "<": PRECEDENCE.RELATIONAL,
  "<=": PRECEDENCE.RELATIONAL,
  ">": PRECEDENCE.RELATIONAL,
  ">=": PRECEDENCE.RELATIONAL,
  "<<": PRECEDENCE.SHIFT,
  ">>": PRECEDENCE.SHIFT,
  ">>>": PRECEDENCE.SHIFT,
  "+": PRECEDENCE.ADDITIVE,
  "-": PRECEDENCE.ADDITIVE,
  "**": PRECEDENCE.UNARY,
  "*": PRECEDENCE.MULTIPLICATIVE,
  "/": PRECEDENCE.MULTIPLICATIVE,
  "%": PRECEDENCE.MULTIPLICATIVE,
  "xor": PRECEDENCE.LOGICAL_OR,
  "nand": PRECEDENCE.LOGICAL_AND,
  "nor": PRECEDENCE.LOGICAL_OR,
  "xnor": PRECEDENCE.LOGICAL_OR,
};

const IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function safeName(name: string): string {
  if (!name.includes("?")) return name;
  const replaced = name.replace(/\?/g, "_q").replace(/[^A-Za-z0-9_$]/g, "_");
  if (/^[A-Za-z_$]/.test(replaced)) return replaced;
  return "_" + replaced;
}

function propertyKey(name: string): string {
  // Keep `?` names as quoted property keys (e.g. "empty?"()), don't mangle.
  return IDENTIFIER_PATTERN.test(name) ? name : JSON.stringify(name);
}

function isExternalModuleSpecifier(specifier: string): boolean {
  return !specifier.startsWith(".") && !specifier.startsWith("/");
}

function propertyAccess(object: string, property: string): string {
  return IDENTIFIER_PATTERN.test(property)
    ? `${object}.${property}`
    : `${object}[${JSON.stringify(property)}]`;
}

function optionalPropertyAccess(object: string, property: string): string {
  return IDENTIFIER_PATTERN.test(property)
    ? `${object}?.${property}`
    : `${object}?.[${JSON.stringify(property)}]`;
}

/** Rewrites TRAGScript module extensions to emitted JavaScript extensions. */
export type CodeTarget = "es2022" | "es2023" | "es2024" | "es2025" | "es2026" | "ts" | "ts7.1.2" | "as" | "as3" | "as2";
export type CodeStyle = "expanded" | "compressed" | "baremin";

export function outputExtensionForTarget(target: CodeTarget | string | undefined): string {
  if (target === "ts" || target === "ts7.1.2") return ".ts";
  if (target === "as" || target === "as3" || target === "as2") return ".as";
  return ".js";
}

export function rewriteModuleSpecifier(specifier: string, target?: CodeTarget | string): string {
  const ext = outputExtensionForTarget(target);
  if (specifier.endsWith(".tragscript")) {
    return `${specifier.slice(0, -".tragscript".length)}${ext}`;
  }
  if (specifier.endsWith(".tgs")) {
    return `${specifier.slice(0, -".tgs".length)}${ext}`;
  }
  if (specifier.endsWith(".trag")) {
    return `${specifier.slice(0, -".trag".length)}${ext}`;
  }
  return specifier;
}

export type TragHelperName =
  | "sleep"
  | "range"
  | "shuffle"
  | "quicksort"
  | "mergesort"
  | "heapsort"
  | "bubblesort"
  | "insertionsort"
  | "selectionsort"
  | "shellsort"
  | "radixsort"
  | "countsort"
  | "hexEncode"
  | "hexDecode"
  | "base32Encode"
  | "base32Decode"
  | "base58Encode"
  | "base58Decode"
  | "base64Encode"
  | "base64Decode"
  | "base64UrlEncode"
  | "base64UrlDecode"
  | "shaHex"
  | "aesEncrypt"
  | "aesDecrypt"
  | "short";

const HELPER_ORDER: readonly TragHelperName[] = [
  "sleep",
  "range",
  "shuffle",
  "quicksort",
  "mergesort",
  "heapsort",
  "bubblesort",
  "insertionsort",
  "selectionsort",
  "shellsort",
  "radixsort",
  "countsort",
  "hexEncode",
  "hexDecode",
  "base32Encode",
  "base32Decode",
  "base58Encode",
  "base58Decode",
  "base64Encode",
  "base64Decode",
  "base64UrlEncode",
  "base64UrlDecode",
  "shaHex",
  "aesEncrypt",
  "aesDecrypt",
  "short",
];

const SORT_HELPER_KEYS: Readonly<Record<string, TragHelperName>> = {
  alphabeticalsort: "quicksort",
  numericalsort: "quicksort",
  quicksort: "quicksort",
  mergesort: "mergesort",
  heapsort: "heapsort",
  bubblesort: "bubblesort",
  insertionsort: "insertionsort",
  selectionsort: "selectionsort",
  shellsort: "shellsort",
  radixsort: "radixsort",
  countsort: "countsort",
};

const STRING_CALL_ZERO = new Set<string>([
  "downcase",
  "upcase",
  "trim",
  "strip",
  "lower",
  "upper",
  "trimStart",
  "trimEnd",
  "toLowerCase",
  "toUpperCase",
  "empty?",
  "isEmpty",
  "reverse",
  "first",
  "last",
  "size",
  "count",
  "len",
  "length",
]);

const ARRAY_CALL_ZERO = new Set<string>([
  "empty?",
  "isEmpty",
  "first",
  "last",
  "uniq",
  "compact",
  "reverse",
  "shuffle",
  "sample",
  "tally",
  "sum",
  "min",
  "max",
  "average",
  "flatten",
  "size",
  "count",
  "len",
  "length",
  ...Object.keys(SORT_HELPER_KEYS),
]);

function helperText(key: TragHelperName, name: string): string {
  const lines: Record<TragHelperName, string[]> = {
    short: [
      `function ${name}(val, decimals = 2) {`,
      "  const d = Math.max(0, Math.min(12, Number(decimals) | 0));",
      "  const suffixes = [\"\", \"K\", \"M\", \"B\", \"T\", \"Qa\", \"Qi\", \"Sx\", \"Sp\", \"Oc\", \"No\", \"Dc\", \"Ud\", \"Dd\", \"Td\", \"Qad\", \"Qid\", \"Sxd\", \"Spd\", \"Ocd\", \"Nod\", \"Vg\", \"Ct\"];",
      "  const trim = (s) => { let out = String(s); while (out.includes('.') && (out.endsWith('0') || out.endsWith('.'))) { if (out.endsWith('.')) { out = out.slice(0, -1); break; } out = out.slice(0, -1); } return out; };",
      "  const fromAny = (v) => {",
      "    if (v && typeof v === 'object' && typeof v.mantissa === 'number' && typeof v.exponent === 'number') { return { m: Number(v.mantissa), e: Number(v.exponent) | 0 }; }",
      "    if (typeof v === 'bigint') { v = v.toString(); }",
      "    if (typeof v === 'string') {",
      "      const s = v.trim(); if (!s) return { m: 0, e: 0 };",
      "      const m = s.match(/^([+\\-])?(?:([0-9]+(?:\\.[0-9]+)?|\\.[0-9]+))(?:e([+\\-]?[0-9]+))?$/i);",
      "      if (m) {",
      "        const sign = m[1] === '-' ? -1 : 1;",
      "        const body = m[2]; const ee = m[3] ? parseInt(m[3], 10) : 0;",
      "        const parts = body.split('.'); const intPart = (parts[0] || '0').replace(/^0+(?=\\d)/, ''); const frac = parts[1] || '';",
      "        const digits = (intPart === '' ? '0' : intPart) + frac; const sig = digits.replace(/^0+/, '');",
      "        if (!sig) return { m: 0, e: 0 };",
      "        let exp = intPart.length > 0 ? intPart.length - 1 : -( (frac.match(/^0*/) || [''])[0].length + 1 );",
      "        const man = parseFloat(sig[0] + (sig.length > 1 ? '.' + sig.slice(1, 18) : ''));",
      "        return norm(sign * man, exp + (Number.isFinite(ee) ? ee : 0));",
      "      }",
      "      const n = Number(s); if (Number.isFinite(n)) return fromNum(n); return { m: 0, e: 0 };",
      "    }",
      "    return fromNum(Number(v));",
      "  };",
      "  const norm = (mantissa, exponent) => { let m = Number(mantissa); let e = Number(exponent) | 0; if (!Number.isFinite(m) || m === 0) return { m: (!Number.isFinite(m) ? 0 : 0), e: 0 }; let sign = m < 0 ? -1 : 1; m = Math.abs(m); while (m >= 10) { m /= 10; e += 1; } while (m > 0 && m < 1) { m *= 10; e -= 1; } m = Math.round(m * 1e12) / 1e12; if (m >= 10) { m /= 10; e += 1; } return { m: sign * m, e }; };",
      "  const fromNum = (n) => { n = Number(n); if (!Number.isFinite(n) || n === 0) return { m: 0, e: 0 }; const sign = n < 0 ? -1 : 1; const abs = Math.abs(n); const e = Math.floor(Math.log10(abs)); return norm(sign * (abs / Math.pow(10, e)), e); };",
      "  const b = fromAny(val); const m = Number(b.m); const e = Number(b.e) | 0;",
      "  if (m === 0) return '0';",
      "  const sign = m < 0 ? '-' : ''; const absM = Math.abs(m);",
      "  if (e < 3) { const n = m * Math.pow(10, e); return trim(n.toFixed(d)); }",
      "  const idx = Math.floor(e / 3);",
      "  if (idx >= suffixes.length) { return sign + trim(absM.toFixed(d)) + 'e' + String(e); }",
      "  const scaled = absM * Math.pow(10, e - idx * 3);",
      "  return sign + trim(scaled.toFixed(d)) + suffixes[idx];",
      "}",
    ],
    sleep: [
      `function ${name}(seconds) {`,
      "  return new Promise((resolve) => setTimeout(resolve, Math.max(0, seconds) * 1000));",
      "}",
    ],
    range: [
      `function ${name}(start, end, inclusive, step) {`,
      "  const result = [];",
      "  const explicit = step === undefined || step === null ? null : Number(step);",
      "  if (explicit === 0) return result;",
      "  const stride = explicit === null ? (start <= end ? 1 : -1) : explicit;",
      "  if (stride > 0) {",
      "    for (let i = start; inclusive ? i <= end : i < end; i += stride) {",
      "      result.push(i);",
      "    }",
      "  } else if (stride < 0) {",
      "    for (let i = start; inclusive ? i >= end : i > end; i += stride) {",
      "      result.push(i);",
      "    }",
      "  }",
      "  return result;",
      "}",
    ],
    shuffle: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let i = arr.length - 1; i > 0; i--) {",
      "    const j = Math.floor(Math.random() * (i + 1));",
      "    const tmp = arr[i];",
      "    arr[i] = arr[j];",
      "    arr[j] = tmp;",
      "  }",
      "  return arr;",
      "}",
    ],
    quicksort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  if (arr.length < 2) return arr;",
      "  const pivot = arr[Math.floor(arr.length / 2)];",
      "  const left = [];",
      "  const middle = [];",
      "  const right = [];",
      "  for (const value of arr) {",
      "    if (value < pivot) left.push(value);",
      "    else if (value > pivot) right.push(value);",
      "    else middle.push(value);",
      "  }",
      `  return [...${name}(left), ...middle, ...${name}(right)];`,
      "}",
    ],
    mergesort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  if (arr.length < 2) return arr;",
      "  const mid = Math.floor(arr.length / 2);",
      `  const left = ${name}(arr.slice(0, mid));`,
      `  const right = ${name}(arr.slice(mid));`,
      "  const result = [];",
      "  let i = 0;",
      "  let j = 0;",
      "  while (i < left.length && j < right.length) {",
      "    if (left[i] <= right[j]) result.push(left[i++]);",
      "    else result.push(right[j++]);",
      "  }",
      "  return [...result, ...left.slice(i), ...right.slice(j)];",
      "}",
    ],
    heapsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  const n = arr.length;",
      "  const siftDown = (start, end) => {",
      "    let root = start;",
      "    while (true) {",
      "      let child = root * 2 + 1;",
      "      if (child >= end) break;",
      "      if (child + 1 < end && arr[child] < arr[child + 1]) child++;",
      "      if (arr[root] < arr[child]) {",
      "        const tmp = arr[root];",
      "        arr[root] = arr[child];",
      "        arr[child] = tmp;",
      "        root = child;",
      "      } else break;",
      "    }",
      "  };",
      "  for (let i = Math.floor(n / 2) - 1; i >= 0; i--) siftDown(i, n);",
      "  for (let i = n - 1; i > 0; i--) {",
      "    const tmp = arr[0];",
      "    arr[0] = arr[i];",
      "    arr[i] = tmp;",
      "    siftDown(0, i);",
      "  }",
      "  return arr;",
      "}",
    ],
    bubblesort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let i = 0; i < arr.length; i++) {",
      "    let swapped = false;",
      "    for (let j = 0; j + 1 < arr.length - i; j++) {",
      "      if (arr[j] > arr[j + 1]) {",
      "        const tmp = arr[j];",
      "        arr[j] = arr[j + 1];",
      "        arr[j + 1] = tmp;",
      "        swapped = true;",
      "      }",
      "    }",
      "    if (!swapped) break;",
      "  }",
      "  return arr;",
      "}",
    ],
    insertionsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let i = 1; i < arr.length; i++) {",
      "    const value = arr[i];",
      "    let j = i - 1;",
      "    while (j >= 0 && arr[j] > value) {",
      "      arr[j + 1] = arr[j];",
      "      j--;",
      "    }",
      "    arr[j + 1] = value;",
      "  }",
      "  return arr;",
      "}",
    ],
    selectionsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let i = 0; i < arr.length; i++) {",
      "    let min = i;",
      "    for (let j = i + 1; j < arr.length; j++) {",
      "      if (arr[j] < arr[min]) min = j;",
      "    }",
      "    if (min !== i) {",
      "      const tmp = arr[i];",
      "      arr[i] = arr[min];",
      "      arr[min] = tmp;",
      "    }",
      "  }",
      "  return arr;",
      "}",
    ],
    shellsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (let gap = Math.floor(arr.length / 2); gap > 0; gap = Math.floor(gap / 2)) {",
      "    for (let i = gap; i < arr.length; i++) {",
      "      const value = arr[i];",
      "      let j = i;",
      "      while (j >= gap && arr[j - gap] > value) {",
      "        arr[j] = arr[j - gap];",
      "        j -= gap;",
      "      }",
      "      arr[j] = value;",
      "    }",
      "  }",
      "  return arr;",
      "}",
    ],
    radixsort: [
      `function ${name}(input) {`,
      "  let arr = input.slice();",
      "  for (const value of arr) {",
      "    if (!Number.isInteger(value) || value < 0) {",
      '      throw new RangeError("__trag_radixsort requires non-negative integers");',
      "    }",
      "  }",
      "  let max = 0;",
      "  for (const value of arr) max = Math.max(max, value);",
      "  for (let exp = 1; Math.floor(max / exp) > 0; exp *= 10) {",
      "    const buckets = Array.from({ length: 10 }, () => []);",
      "    for (const value of arr) buckets[Math.floor(value / exp) % 10].push(value);",
      "    arr = buckets.flat();",
      "  }",
      "  return arr;",
      "}",
    ],
    countsort: [
      `function ${name}(input) {`,
      "  const arr = input.slice();",
      "  for (const value of arr) {",
      "    if (!Number.isInteger(value) || value < 0) {",
      '      throw new RangeError("__trag_countsort requires non-negative integers");',
      "    }",
      "  }",
      "  if (arr.length === 0) return arr;",
      "  let max = 0;",
      "  for (const value of arr) max = Math.max(max, value);",
      "  const counts = new Array(max + 1).fill(0);",
      "  for (const value of arr) counts[value]++;",
      "  const result = [];",
      "  for (let value = 0; value <= max; value++) {",
      "    for (let i = 0; i < counts[value]; i++) result.push(value);",
      "  }",
      "  return result;",
      "}",
    ],
    hexEncode: [
      `function ${name}(str) {`,
      "  const bytes = new TextEncoder().encode(String(str));",
      "  let out = '';",
      "  for (const b of bytes) out += b.toString(16).padStart(2, '0');",
      "  return out;",
      "}",
    ],
    hexDecode: [
      `function ${name}(str) {`,
      "  const s = String(str).replace(/\\s+/g, '');",
      "  const bytes = new Uint8Array(s.length / 2);",
      "  for (let i = 0; i < s.length; i += 2) bytes[i / 2] = parseInt(s.slice(i, i + 2), 16);",
      "  return new TextDecoder().decode(bytes);",
      "}",
    ],
    base32Encode: [
      `function ${name}(str) {`,
      "  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';",
      "  const bytes = new TextEncoder().encode(String(str));",
      "  let bits = 0, value = 0, out = '';",
      "  for (const b of bytes) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; } }",
      "  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];",
      "  while (out.length % 8 !== 0) out += '=';",
      "  return out;",
      "}",
    ],
    base32Decode: [
      `function ${name}(str) {`,
      "  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';",
      "  const s = String(str).toUpperCase().replace(/=+$/,'').replace(/\\s+/g,'');",
      "  let bits = 0, value = 0; const out = [];",
      "  for (const ch of s) { const idx = alphabet.indexOf(ch); if (idx < 0) continue; value = (value << 5) | idx; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }",
      "  return new TextDecoder().decode(new Uint8Array(out));",
      "}",
    ],
    base58Encode: [
      `function ${name}(str) {`,
      "  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';",
      "  const bytes = [...new TextEncoder().encode(String(str))];",
      "  if (bytes.length === 0) return '';",
      "  let zeros = 0; while (zeros < bytes.length && bytes[zeros] === 0) zeros++;",
      "  let digits = [0];",
      "  for (let i = zeros; i < bytes.length; i++) { let carry = bytes[i]; for (let j = 0; j < digits.length; j++) { carry += digits[j] << 8; digits[j] = carry % 58; carry = (carry / 58) | 0; } while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; } }",
      "  let out = '1'.repeat(zeros); for (let i = digits.length - 1; i >= 0; i--) out += alphabet[digits[i]]; return out;",
      "}",
    ],
    base58Decode: [
      `function ${name}(str) {`,
      "  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';",
      "  const s = String(str); if (s.length === 0) return '';",
      "  let zeros = 0; while (zeros < s.length && s[zeros] === '1') zeros++;",
      "  let bytes = [0];",
      "  for (let i = zeros; i < s.length; i++) { const val = alphabet.indexOf(s[i]); if (val < 0) throw new Error('Invalid base58 character'); let carry = val; for (let j = 0; j < bytes.length; j++) { carry += bytes[j] * 58; bytes[j] = carry & 255; carry >>= 8; } while (carry) { bytes.push(carry & 255); carry >>= 8; } }",
      "  for (let i = 0; i < zeros; i++) bytes.push(0); bytes.reverse(); return new TextDecoder().decode(new Uint8Array(bytes));",
      "}",
    ],
    base64Encode: [
      `function ${name}(str) {`,
      "  const bytes = new TextEncoder().encode(String(str));",
      "  let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);",
      "  return btoa(bin);",
      "}",
    ],
    base64Decode: [
      `function ${name}(str) {`,
      "  const bin = atob(String(str)); const bytes = new Uint8Array(bin.length);",
      "  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);",
      "  return new TextDecoder().decode(bytes);",
      "}",
    ],
    base64UrlEncode: [
      `function ${name}(str) {`,
      "  const bytes = new TextEncoder().encode(String(str));",
      "  let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);",
      "  return btoa(bin).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');",
      "}",
    ],
    base64UrlDecode: [
      `function ${name}(str) {`,
      "  let s = String(str).replace(/-/g,'+').replace(/_/g,'/'); while (s.length % 4) s += '=';",
      "  const bin = atob(s); const bytes = new Uint8Array(bin.length);",
      "  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);",
      "  return new TextDecoder().decode(bytes);",
      "}",
    ],
    shaHex: [
      `async function ${name}(str, algo) {`,
      "  const bytes = new TextEncoder().encode(String(str));",
      "  const digest = await globalThis.crypto.subtle.digest(algo, bytes);",
      "  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');",
      "}",
    ],
    aesEncrypt: [
      `async function ${name}(plaintext, password, mode = 'GCM') {`,
      "  const enc = new TextEncoder();",
      "  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));",
      "  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));",
      "  const keyMaterial = await globalThis.crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveKey']);",
      "  const key = await globalThis.crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);",
      "  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(String(plaintext))));",
      "  const packed = new Uint8Array(salt.length + iv.length + ct.length); packed.set(salt, 0); packed.set(iv, salt.length); packed.set(ct, salt.length + iv.length);",
      "  let bin = ''; for (const b of packed) bin += String.fromCharCode(b); return btoa(bin);",
      "}",
    ],
    aesDecrypt: [
      `async function ${name}(ciphertext, password, mode = 'GCM') {`,
      "  const enc = new TextEncoder(); const dec = new TextDecoder();",
      "  const bin = atob(String(ciphertext)); const packed = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) packed[i] = bin.charCodeAt(i);",
      "  const salt = packed.slice(0, 16); const iv = packed.slice(16, 28); const ct = packed.slice(28);",
      "  const keyMaterial = await globalThis.crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveKey']);",
      "  const key = await globalThis.crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);",
      "  const pt = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);",
      "  return dec.decode(pt);",
      "}",
    ],
  };
  return lines[key].join("\n");
}

export interface CodeGeneratorOptions {
  indent?: string;
  fileName?: string;
  /** When true, build a V3 source map and append it as an inline data URL. */
  sourceMap?: boolean;
  /** Suppress the inline comment while still returning the sourceMap object. */
  inlineSourceMap?: boolean;
  /** Original TRAGScript source used for sourcesContent. */
  sourceContent?: string;
  /** Output target. Defaults to es2022. */
  target?: CodeTarget;
  /** Output style. Defaults to expanded. */
  style?: CodeStyle;
}

function escapeTemplateText(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    switch (ch) {
      case "\\":
        out += "\\\\";
        break;
      case "`":
        out += "\\`";
        break;
      case "$":
        if (text[i + 1] === "{") {
          out += "\\$";
        } else {
          out += "$";
        }
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      case "\b":
        out += "\\b";
        break;
      case "\f":
        out += "\\f";
        break;
      case "\v":
        out += "\\v";
        break;
      case "\0":
        out += "\\x00";
        break;
      case "\u2028":
        out += "\\u2028";
        break;
      case "\u2029":
        out += "\\u2029";
        break;
      default: {
        const code = ch.charCodeAt(0);
        if (code < 0x20) {
          out += `\\x${code.toString(16).padStart(2, "0")}`;
        } else {
          out += ch;
        }
      }
    }
  }
  return out;
}

export interface GeneratedOutput {
  code: string;
  sourceMap?: string;
}

const SOURCE_MAP_MARKER_RE = /\u0001M(\d+):(\d+)\u0001/g;
const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeVlq(value: number): string {
  let vlq = value < 0 ? ((-value) << 1) | 1 : value << 1;
  let encoded = "";
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    encoded += BASE64_CHARS[digit]!;
  } while (vlq > 0);
  return encoded;
}

function utf8Bytes(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

function base64Utf8(text: string): string {
  const bytes = utf8Bytes(text);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const triple = (a << 16) | (b << 8) | c;
    out += BASE64_CHARS[(triple >> 18) & 63];
    out += BASE64_CHARS[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? BASE64_CHARS[(triple >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? BASE64_CHARS[triple & 63] : "=";
  }
  return out;
}

interface MarkerSegment {
  generatedColumn: number;
  sourceLine: number;
  sourceColumn: number;
}

export class CodeGenerator {
  private readonly info: SemanticInfo;
  private readonly indentUnit: string;
  private readonly fileName: string;
  private readonly usedNames = new Set<string>();
  private loopTempCounter = 0;
  private deferCounter = 0;
  private readonly helperNames = new Map<TragHelperName, string>();
  private readonly usedHelpers = new Set<TragHelperName>();
  private readonly options: CodeGeneratorOptions;
  private readonly target: CodeTarget;
  private readonly style: CodeStyle;

  constructor(info: SemanticInfo, options: CodeGeneratorOptions = {}) {
    this.info = info;
    this.indentUnit = options.indent ?? "  ";
    this.fileName = options.fileName ?? "<input>";
    this.options = options;
    this.target = options.target ?? "es2022";
    this.style = options.style ?? "expanded";
  }

  private isTs(): boolean { return this.target === "ts" || this.target === "ts7.1.2"; }
  private isTs712(): boolean { return this.target === "ts7.1.2"; }
  private isAs(): boolean { return this.target === "as" || this.target === "as3" || this.target === "as2"; }
  private isAs2(): boolean { return this.target === "as2"; }
  private isAs3(): boolean { return this.target === "as" || this.target === "as3"; }
  private typeMode(): "ts" | "as" | "none" { if (this.isTs()) return "ts"; if (this.isAs()) return "as"; return "none"; }

  private mapTypeName(name: string): string {
    const mode = this.typeMode();
    if (mode === "ts") {
      if (name === "int" || name === "double" || name === "float" || name === "number") return "number";
      if (name === "String" || name === "string") return "string";
      if (name === "bool" || name === "boolean") return "boolean";
      if (name === "*" || name === "dynamic" || name === "any") return "any";
      if (name === "void" || name === "Void") return "void";
      return name;
    }
    if (mode === "as") {
      if (name === "int") return this.isAs2() ? "Number" : "int";
      if (name === "double" || name === "float" || name === "number") return "Number";
      if (name === "String" || name === "string") return "String";
      if (name === "bool" || name === "boolean") return "Boolean";
      if (name === "*" || name === "dynamic" || name === "any") return "*";
      if (name === "void" || name === "Void") return this.isAs2() ? "Void" : "void";
      return name;
    }
    return name;
  }

  private emitTypeAnnotation(node: any): string {
    if (!node) return "";
    const mode = this.typeMode();
    if (mode === "none") return "";
    const t = (n: any): string => {
      if (!n) return mode === "ts" ? "any" : "*";
      if (n.kind === "NamedType") {
        const mapped = this.mapTypeName(String(n.name));
        if (n.typeArguments && n.typeArguments.length > 0) {
          if (mode === "as") return mapped; // AS3 generics limited
          return `${mapped}<${n.typeArguments.map(t).join(", ")}>`;
        }
        return mapped;
      }
      if (n.kind === "StarType") return mode === "ts" ? "any" : "*";
      if (n.kind === "ArrayType") {
        const el = t(n.elementType);
        return mode === "ts" ? `${el}[]` : "Array";
      }
      if (n.kind === "NullableType") {
        const inner = t(n.inner ?? n.type ?? n.elementType);
        return mode === "ts" ? `${inner} | null` : inner;
      }
      if (n.kind === "FunctionType") {
        const params = (n.params ?? []).map((p: any, i: number) => `arg${i}: ${t(p)}`).join(", ");
        const ret = t(n.returnType);
        return mode === "ts" ? `(${params}) => ${ret}` : "Function";
      }
      if (n.kind === "ObjectType") return mode === "ts" ? "Record<string, any>" : "Object";
      if (n.kind === "UnionType") {
        if (mode === "as") return "*";
        return (n.types ?? []).map(t).join(" | ");
      }
      return mode === "ts" ? "any" : "*";
    };
    // Handle nullable represented as `?` in name
    if (node.kind === "NamedType" && typeof node.name === "string" && node.name.endsWith("?")) {
      const inner = this.mapTypeName(node.name.slice(0, -1));
      return mode === "ts" ? `${inner} | null` : inner;
    }
    return t(node);
  }

  private typeAnn(node: any, fallback?: string): string {
    const mode = this.typeMode();
    if (mode === "none") return "";
    if (node) return `: ${this.emitTypeAnnotation(node)}`;
    if (fallback) return `: ${fallback}`;
    if (this.isTs712()) return ": any";
    if (mode === "as") return ": *";
    return "";
  }

  private lastGenerated: GeneratedOutput = { code: "" };

  generate(program: Program): string {
    return this.generateWithMap(program).code;
  }

  generateWithMap(program: Program): GeneratedOutput {
    this.collectUsedNames(program);
    const lines = this.emitStatementLines(program.body, 0);
    const helpers = HELPER_ORDER.filter((key) => this.usedHelpers.has(key)).map(
      (key) => helperText(key, this.helperNames.get(key)!),
    );
    const all = [...helpers, ...lines];
    const raw = all.length > 0 ? `${all.join("\n")}\n` : "";
    const rawLines = raw.split("\n");
    const cleanedLines: string[] = [];
    const lineSegments: MarkerSegment[][] = [];
    for (const rawLine of rawLines) {
      let output = "";
      let lastIndex = 0;
      const segments: MarkerSegment[] = [];
      SOURCE_MAP_MARKER_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = SOURCE_MAP_MARKER_RE.exec(rawLine)) !== null) {
        output += rawLine.slice(lastIndex, match.index);
        const sourceLine = Math.max(0, Number(match[1]) - 1);
        const sourceColumn = Math.max(0, Number(match[2]) - 1);
        const generatedColumn = output.length;
        const previous = segments[segments.length - 1];
        if (
          !previous ||
          previous.generatedColumn !== generatedColumn ||
          previous.sourceLine !== sourceLine ||
          previous.sourceColumn !== sourceColumn
        ) {
          segments.push({ generatedColumn, sourceLine, sourceColumn });
        }
        lastIndex = match.index + match[0].length;
      }
      output += rawLine.slice(lastIndex);
      segments.sort((a, b) => a.generatedColumn - b.generatedColumn);
      cleanedLines.push(output);
      lineSegments.push(segments);
    }
    let code = cleanedLines.join("\n");
    if (code.length > 0 && !code.endsWith("\n")) code += "\n";
    if (!this.options.sourceMap) {
      this.lastGenerated = { code };
      return this.lastGenerated;
    }
    const mappingLines: string[] = [];
    let previousSource = 0;
    let previousOriginalLine = 0;
    let previousOriginalColumn = 0;
    for (const segments of lineSegments) {
      let previousGeneratedColumn = 0;
      const encodedSegments: string[] = [];
      for (const segment of segments) {
        encodedSegments.push(
          encodeVlq(segment.generatedColumn - previousGeneratedColumn) +
            encodeVlq(-previousSource) +
            encodeVlq(segment.sourceLine - previousOriginalLine) +
            encodeVlq(segment.sourceColumn - previousOriginalColumn),
        );
        previousGeneratedColumn = segment.generatedColumn;
        previousSource = 0;
        previousOriginalLine = segment.sourceLine;
        previousOriginalColumn = segment.sourceColumn;
      }
      mappingLines.push(encodedSegments.join(","));
    }
    const mapObject: Record<string, unknown> = {
      version: 3,
      file: this.fileName.replace(/\.tragscript$|\.trag$/, ".js"),
      sources: [this.fileName],
      names: [],
      mappings: mappingLines.join(";"),
    };
    if (this.options.sourceContent !== undefined) {
      mapObject.sourcesContent = [this.options.sourceContent];
    }
    const sourceMap = JSON.stringify(mapObject);
    const inline = this.options.inlineSourceMap !== false;
    if (inline && code.length > 0) {
      code += `//# sourceMappingURL=data:application/json;base64,${base64Utf8(sourceMap)}\n`;
    }
    this.lastGenerated = { code, sourceMap };
    return this.lastGenerated;
  }

  /** Registers a `__trag_*` helper for emission at the top of the file. */
  private ensureHelper(key: TragHelperName): string {
    const existing = this.helperNames.get(key);
    if (existing !== undefined) return existing;
    const base = `__trag_${key}`;
    let candidate = base;
    let suffix = 2;
    while (this.usedNames.has(candidate)) {
      candidate = `${base}${suffix}`;
      suffix++;
    }
    this.helperNames.set(key, candidate);
    this.usedNames.add(candidate);
    this.usedHelpers.add(key);
    return candidate;
  }

  private emitZeroArg(
    object: string,
    name: string,
    receiver: "string" | "array",
  ): { code: string; precedence: number } {
    if (receiver === "string") {
      switch (name) {
        case "downcase":
        case "toLowerCase":
          return { code: `${object}.toLowerCase()`, precedence: PRECEDENCE.POSTFIX };
        case "upcase":
        case "toUpperCase":
          return { code: `${object}.toUpperCase()`, precedence: PRECEDENCE.POSTFIX };
        case "trim":
        case "strip":
          return { code: `${object}.trim()`, precedence: PRECEDENCE.POSTFIX };
        case "lower":
          return { code: `${object}.toLowerCase()`, precedence: PRECEDENCE.POSTFIX };
        case "upper":
          return { code: `${object}.toUpperCase()`, precedence: PRECEDENCE.POSTFIX };
        case "trimStart":
          return { code: `${object}.trimStart()`, precedence: PRECEDENCE.POSTFIX };
        case "trimEnd":
          return { code: `${object}.trimEnd()`, precedence: PRECEDENCE.POSTFIX };
        case "empty?":
        case "isEmpty":
          return { code: `(${object}.length === 0)`, precedence: PRECEDENCE.PRIMARY };
        case "reverse":
          return {
            code: `[...${object}].reverse().join("")`,
            precedence: PRECEDENCE.POSTFIX,
          };
        case "first":
          return { code: `${object}[0]`, precedence: PRECEDENCE.POSTFIX };
        case "last":
          return {
            code: `${object}[${object}.length - 1]`,
            precedence: PRECEDENCE.POSTFIX,
          };
        case "size":
        case "count":
        case "len":
        case "length":
          return { code: `${object}.length`, precedence: PRECEDENCE.POSTFIX };
      }
    }
    // Array zero-argument helpers (also used for dynamic receivers).
    switch (name) {
      case "empty?":
      case "isEmpty":
        return { code: `(${object}.length === 0)`, precedence: PRECEDENCE.PRIMARY };
      case "join":
        return { code: `${object}.join(",")`, precedence: PRECEDENCE.POSTFIX };
      case "first":
        return { code: `${object}[0]`, precedence: PRECEDENCE.POSTFIX };
      case "last":
        return {
          code: `${object}[${object}.length - 1]`,
          precedence: PRECEDENCE.POSTFIX,
        };
      case "uniq":
        return { code: `[...new Set(${object})]`, precedence: PRECEDENCE.PRIMARY };
      case "compact":
        return {
          code: `${object}.filter((x) => x != null)`,
          precedence: PRECEDENCE.POSTFIX,
        };
      case "reverse":
        return { code: `${object}.slice().reverse()`, precedence: PRECEDENCE.POSTFIX };
      case "shuffle":
        return { code: `${this.ensureHelper("shuffle")}(${object})`, precedence: PRECEDENCE.POSTFIX };
      case "sample":
        return { code: `${object}[Math.floor(Math.random() * ${object}.length)]`, precedence: PRECEDENCE.POSTFIX };
      case "tally":
        return { code: `${object}.reduce((m, v) => { m[v] = (m[v] ?? 0) + 1; return m; }, Object.create(null))`, precedence: PRECEDENCE.POSTFIX };
      case "sum":
        return { code: `${object}.reduce((a, b) => a + b, 0)`, precedence: PRECEDENCE.POSTFIX };
      case "min":
        return { code: `Math.min(...${object})`, precedence: PRECEDENCE.POSTFIX };
      case "max":
        return { code: `Math.max(...${object})`, precedence: PRECEDENCE.POSTFIX };
      case "average":
        return { code: `(${object}.reduce((a, b) => a + b, 0) / ${object}.length)`, precedence: PRECEDENCE.POSTFIX };
      case "flatten":
        return { code: `${object}.flat(Infinity)`, precedence: PRECEDENCE.POSTFIX };
      case "size":
      case "count":
      case "len":
      case "length":
        return { code: `${object}.length`, precedence: PRECEDENCE.POSTFIX };
      case "alphabeticalsort":
        return {
          code: `${object}.slice().sort((a, b) => a.localeCompare(b))`,
          precedence: PRECEDENCE.POSTFIX,
        };
      default: {
        const helperKey = SORT_HELPER_KEYS[name];
        if (helperKey !== undefined) {
          return {
            code: `${this.ensureHelper(helperKey)}(${object})`,
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        return { code: `${object}.${name}()`, precedence: PRECEDENCE.POSTFIX };
      }
    }
  }

  private emitStatementLines(statements: Statement[], level: number): string[] {
    const hasDefer = statements.some((s) => s.kind === "Defer");
    if (!hasDefer) {
      const lines: string[] = [];
      for (const statement of statements) {
        const code = this.emitStatement(statement, level);
        if (code !== "") lines.push(code);
      }
      return lines;
    }
    const stackName = `__trag_defers_${level}_${this.deferCounter++}`;
    const lines: string[] = [];
    lines.push(`${this.indent(level)}const ${stackName} = [];`);
    lines.push(`${this.indent(level)}try {`);
    for (const statement of statements) {
      if ((statement as any).kind === "Defer") {
        const d: any = statement;
        // Emit a registration that pushes a thunk. The thunk executes the defer body.
        const bodyLines = this.emitStatementLines(d.body.statements, level + 3);
        lines.push(`${this.indent(level + 1)}${stackName}.push(() => {`);
        lines.push(...bodyLines);
        lines.push(`${this.indent(level + 1)}});`);
      } else {
        const code = this.emitStatement(statement, level + 1);
        if (code !== "") lines.push(code);
      }
    }
    lines.push(`${this.indent(level)}} finally {`);
    lines.push(`${this.indent(level + 1)}for (let __i = ${stackName}.length - 1; __i >= 0; __i--) ${stackName}[__i]();`);
    lines.push(`${this.indent(level)}}`);
    return lines;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private indent(level: number): string {
    return this.indentUnit.repeat(level);
  }

  private collectUsedNames(node: unknown): void {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) this.collectUsedNames(item);
      return;
    }
    const record = node as Record<string, unknown>;
    for (const key of ["name", "variable", "property", "superClass", "key", "local", "imported"]) {
      const value = record[key];
      if (typeof value === "string") this.usedNames.add(value);
    }
    for (const value of Object.values(record)) {
      if (value !== null && typeof value === "object") {
        this.collectUsedNames(value);
      }
    }
  }

  private emitForOfStatement(statement: ForOfStatement, level: number): string {
    const iterable = this.emitExpression(statement.iterable, 0, level);
    const kw = statement.declarationKind === "var" ? "let" : "const";
    const header = `${this.indent(level)}for (${kw} ${statement.variable} of ${iterable})`;
    return `${header}${this.emitBodyAfterHeader(statement.body, level)}`;
  }

  private emitTryStatement(statement: TryStatement, level: number): string {
    let out = `${this.indent(level)}try${this.emitBodyAfterHeader(statement.block, level)}`;
    if (statement.catchClause) {
      const name = statement.catchClause.name ?? "__trag_err";
      out += ` catch (${name})${this.emitBodyAfterHeader(statement.catchClause.body, level)}`;
    }
    if (statement.finallyBlock) {
      out += ` finally${this.emitBodyAfterHeader(statement.finallyBlock, level)}`;
    }
    return out;
  }

  private emitThrowStatement(statement: ThrowStatement, level: number): string {
    const value = this.emitExpression(statement.value, 0, level);
    return `${this.indent(level)}throw ${value};`;
  }

  private freshForInTemps(): { arr: string; len: string; i: string } {
    while (true) {
      this.loopTempCounter++;
      const suffix = String(this.loopTempCounter);
      const arr = `__trag_arr${suffix}`;
      const len = `__trag_len${suffix}`;
      const i = `__trag_i${suffix}`;
      if (
        !this.usedNames.has(arr) &&
        !this.usedNames.has(len) &&
        !this.usedNames.has(i)
      ) {
        this.usedNames.add(arr);
        this.usedNames.add(len);
        this.usedNames.add(i);
        return { arr, len, i };
      }
    }
  }

  private defaultForType(type: Type | undefined): string {
    if (type?.kind === "primitive") {
      return type.name === "bool" ? "false" : "0";
    }
    return "null";
  }

  private defaultInitializer(binding: VarBinding): string {
    return this.defaultForType(this.info.bindingTypes.get(binding) ?? DYNAMIC);
  }

  private defaultFieldInitializer(field: FieldDeclaration): string {
    return this.defaultForType(this.info.fieldTypes.get(field) ?? DYNAMIC);
  }

  // -------------------------------------------------------------------------
  // Statements
  // -------------------------------------------------------------------------

  private markSpan(node: { span?: { start?: { line?: number; column?: number } } }, code: string): string {
    if (!code || !node.span?.start) return code;
    const line = node.span.start.line ?? 1;
    const column = node.span.start.column ?? 1;
    return `\u0001M${line}:${column}\u0001${code}`;
  }

  private emitStatement(statement: Statement, level: number): string {
    return this.markSpan(statement, this.emitStatementUnmarked(statement, level));
  }

  private emitStatementUnmarked(statement: Statement, level: number): string {
    switch (statement.kind) {
      case "VarDecl":
        return this.emitVarDecl(statement, level);
      case "JsCode": {
        let code: string;
        try {
          code = transformPolyglot(statement.language, statement.code);
        } catch (error) {
          throw new CompileError({
            file: this.fileName,
            line: statement.span.start.line,
            column: statement.span.start.column,
            message: `Polyglot block compilation failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
            phase: "codegen",
          });
        }
        const trimmed = code.replace(/^\s+|\s+$/g, "");
        if (trimmed === "") return "";
        return trimmed
          .split(/\r?\n/)
          .map((line) => `${this.indent(level)}${line}`)
          .join("\n");
      }
      case "AmbientDeclaration":
      case "AmbientFunctionDeclaration":
      case "AmbientClassDeclaration":
        return "";
      case "ImportDeclaration":
        return this.emitImportDeclaration(statement, level);
      case "FunctionDeclaration":
        return this.emitFunctionDeclaration(statement, level);
      case "ClassDeclaration":
        return this.emitClassDeclaration(statement, level);
      case "Block":
        return this.emitBlock(statement, level);
      case "If":
        return this.emitIfStatement(statement, level);
      case "While":
        return this.emitWhileStatement(statement, level);
      case "DoWhile":
        return this.emitDoWhileStatement(statement as any, level);
      case "ForIn":
        return this.emitForInStatement(statement, level);
      case "ForOf":
        return this.emitForOfStatement(statement, level);
      case "Break":
        return `${this.indent(level)}break;`;
      case "Continue":
        return `${this.indent(level)}continue;`;
      case "Return":
        return this.emitReturn(statement, level);
      case "Try":
        return this.emitTryStatement(statement as any, level);
      case "Throw":
        return this.emitThrowStatement(statement as any, level);
      case "Assignment":
        return this.emitAssignment(statement, level);
      case "ExpressionStatement": {
        if (statement.expression?.kind === "MatchExpression" && this.matchHasReturnArms(statement.expression)) {
          return this.emitMatchStatement(statement.expression, level);
        }
        const expression = this.emitExpression(statement.expression, 0, level);
        return `${this.indent(level)}${expression};`;
      }
      case "Guard": {
        const test = this.emitExpression((statement as any).test, 0, level);
        const body = this.emitBlock((statement as any).elseBlock, level);
        return `${this.indent(level)}if (!(${test})) ${body}`;
      }
      case "Defer": {
        // handled by emitStatementLinesWithDefers; fallback emit
        const body = this.emitBlock((statement as any).body, level);
        return `${this.indent(level)}try {} finally ${body}`;
      }
      case "InterfaceDeclaration":
      case "TypeAliasDeclaration":
        return "";
      case "EnumDeclaration":
        return this.emitEnumDeclaration(statement as any, level);
      case "StructDeclaration":
        return this.emitStructDeclaration(statement as any, level);
      case "ImplDeclaration":
        return this.emitImplDeclaration(statement as any, level);
    }
  }

  private emitImportDeclaration(statement: ImportDeclaration, level: number): string {
    const defaultBinding = statement.bindings.find((binding) => binding.kind === "default");
    const namespace = statement.bindings.find((binding) => binding.kind === "namespace");
    const named = statement.bindings.filter((binding) => binding.kind === "named");
    const clauses: string[] = [];
    if (defaultBinding) clauses.push(defaultBinding.local);
    if (namespace) {
      clauses.push(`* as ${namespace.local}`);
    } else if (named.length > 0) {
      const names = named.map((binding) => {
        if (binding.kind !== "named") return "";
        return binding.imported === binding.local
          ? binding.imported
          : `${binding.imported} as ${binding.local}`;
      });
      clauses.push(`{ ${names.join(", ")} }`);
    }
    const clause = clauses.join(", ");
    const spec = isExternalModuleSpecifier(statement.specifier)
      ? statement.specifier
      : rewriteModuleSpecifier(statement.specifier, this.target);
    return `${this.indent(level)}import ${clause} from ${JSON.stringify(spec)};`;
  }

  private fixedWidthKind(typeNode?: any): "byte"|"int"|"uint"|"long"|"ulong"|undefined {
    if (!typeNode) return undefined;
    if ((typeNode as any).kind === "NamedType") {
      const n = (typeNode as any).name;
      if (n === "byte" || n === "Byte") return "byte";
      if (n === "int" || n === "Int" || n === "i32") return "int";
      if (n === "uint" || n === "UInt" || n === "u32") return "uint";
      if (n === "long" || n === "i64" || n === "Long") return "long";
      if (n === "ulong" || n === "u64" || n === "ULong") return "ulong";
    }
    return undefined;
  }

  private wrapFixedWidth(code: string, kind: "byte"|"int"|"uint"|"long"|"ulong"): string {
    switch (kind) {
      case "byte": return `((${code}) & 0xFF)`;
      case "int": return `((${code}) | 0)`;
      case "uint": return `((${code}) >>> 0)`;
      case "long": return `((__v)=>{const __n=Number(__v); return Number.isFinite(__n)?Number(BigInt.asIntN(64,BigInt(Math.trunc(__n)))):0;})(${code})`;
      case "ulong": return `((__v)=>{const __n=Number(__v); return Number.isFinite(__n)?Number(BigInt.asUintN(64,BigInt(Math.trunc(__n)))):0;})(${code})`;
    }
  }

  private emitVarDecl(statement: VarDeclStatement, level: number): string {
    const isTs = this.isTs();
    const isAs = this.isAs();
    let keyword = statement.declarationKind === "var" ? "let" : "const";
    if (isAs) keyword = statement.declarationKind === "var" ? "var" : "const";
    const prefix = statement.exported ? "export " : "";
    const parts = statement.bindings.map((binding) => {
      if (binding.pattern) {
        const initializer = binding.initializer
          ? this.emitExpression(binding.initializer, 0, level)
          : binding.pattern.kind === "ObjectPattern"
            ? "{}"
            : "[]";
        return `${this.emitBindingPattern(binding.pattern, level)} = ${initializer}`;
      }
      let initializer = binding.initializer
        ? this.emitExpression(binding.initializer, 0, level)
        : this.defaultInitializer(binding);
      const fw = this.fixedWidthKind((binding as any).typeAnnotation);
      if (fw && binding.initializer) initializer = this.wrapFixedWidth(initializer, fw);
      let ann = "";
      if (isTs || isAs) {
        const t = (binding as any).typeAnnotation;
        if (t) ann = this.typeAnn(t);
        else if (this.isTs712()) ann = ": any";
        else if (isAs) ann = ": *";
      }
      // readonly for ts7.1.2 consts? only meaningful on class fields; keep simple
      return `${binding.name}${ann} = ${initializer}`;
    });
    // in baremin/style contexts we keep semantics; semicolon handled later
    return `${this.indent(level)}${prefix}${keyword} ${parts.join(", ")};`;
  }

  private emitBindingPattern(pattern: BindingPattern, level: number): string {
    const withDefault = (body: string, node: BindingPattern): string =>
      "defaultValue" in node && node.defaultValue
        ? `${body} = ${this.emitExpression(node.defaultValue, 0, level)}`
        : body;
    switch (pattern.kind) {
      case "NamePattern":
        return withDefault(pattern.name, pattern);
      case "RestPattern":
        return `...${this.emitBindingPattern(pattern.target, level)}`;
      case "ArrayPattern": {
        const elements = pattern.elements
          .map((element) => (element ? this.emitBindingPattern(element, level) : ""))
          .join(", ");
        return withDefault(`[${elements}]`, pattern);
      }
      case "ObjectPattern": {
        const properties = pattern.properties
          .map((property) => {
            const target = property.target;
            if (property.key === "...") {
              return `...${this.emitBindingPattern(target.kind === "RestPattern" ? target.target : target, level)}`;
            }
            if (
              target.kind === "NamePattern" &&
              !target.defaultValue &&
              target.name === property.key &&
              IDENTIFIER_PATTERN.test(property.key)
            ) {
              return property.key;
            }
            return `${propertyKey(property.key)}: ${this.emitBindingPattern(target, level)}`;
          })
          .join(", ");
        return withDefault(`{ ${properties} }`, pattern);
      }
    }
  }

  private emitParameterList(params: Parameter[], level: number): string {
    const typed = this.isTs() || this.isAs();
    return params
      .map((param) => {
        const base = param.rest ? `...${safeName(param.name)}` : safeName(param.name);
        let ann = "";
        if (typed) {
          const t = (param as any).typeAnnotation;
          if (param.rest) {
            if (this.isTs()) ann = t ? `: ${this.emitTypeAnnotation(t)}[]` : (this.isTs712() ? ": any[]" : "");
            else ann = t ? `: ${this.emitTypeAnnotation(t)}` : ": Array";
          } else {
            if (t) ann = this.typeAnn(t);
            else if (this.isTs712()) ann = ": any";
            else if (this.isAs()) ann = ": *";
          }
        }
        if (!param.defaultValue) return `${base}${ann}`;
        const value = this.emitExpression(param.defaultValue, 0, level);
        return `${base}${ann} = ${value}`;
      })
      .join(", ");
  }

  private emitEnumDeclaration(statement: any, level: number): string {
    const name = statement.name as string;
    const props: string[] = [];
    for (const v of (statement.variants ?? [])) {
      const vname = v.name as string;
      const fields = (v.fields ?? []) as any[];
      if (fields.length === 0) {
        props.push(`${this.indent(level + 1)}${propertyKey(vname)}: { tag: ${JSON.stringify(vname)} }`);
      } else {
        const params = fields.map((f: any) => f.name).join(", ");
        const obj = ["tag: " + JSON.stringify(vname), ...fields.map((f: any) => `${propertyKey(f.name)}: ${f.name}`)].join(", ");
        props.push(`${this.indent(level + 1)}${propertyKey(vname)}(${params}) { return { ${obj} }; }`);
      }
    }
    const prefix = statement.exported ? "export " : "";
    return `${this.indent(level)}${prefix}const ${name} = {\n${props.join(",\n")}\n${this.indent(level)}};`;
  }

  private emitStructDeclaration(statement: any, level: number): string {
    const name = statement.name as string;
    const fields = (statement.fields ?? []) as any[];
    const params = fields.map((f: any) => `${f.name} = undefined`).join(", ");
    const assigns = fields.map((f: any) => `${this.indent(level + 2)}this.${f.name} = ${f.name};`).join("\n");
    const prefix = statement.exported ? "export " : "";
    return `${this.indent(level)}${prefix}class ${name} {\n${this.indent(level + 1)}constructor(${params}) {\n${assigns}${assigns ? "\n" : ""}${this.indent(level + 1)}}\n${this.indent(level)}}`;
  }

  private emitImplDeclaration(statement: any, level: number): string {
    const name = statement.name as string;
    const methods = (statement.methods ?? []) as any[];
    const lines: string[] = [];
    for (const m of methods) {
      const params = this.emitParameterList(m.params ?? [], level);
      const body = this.emitBodyAfterHeader(m.body, level);
      const asyncPrefix = m.async ? "async " : "";
      lines.push(`${this.indent(level)}${name}.prototype.${propertyKey(m.name)} = ${asyncPrefix}function(${params})${body};`);
    }
    return lines.join("\n");
  }

  private stmtContainsReturn(stmt: any): boolean {
    if (!stmt) return false;
    if (stmt.kind === "Return") return true;
    if (stmt.kind === "Block") return (stmt.statements ?? []).some((s: any) => this.stmtContainsReturn(s));
    if (stmt.kind === "If") {
      return this.stmtContainsReturn(stmt.consequent) || (stmt.alternate ? this.stmtContainsReturn(stmt.alternate) : false);
    }
    return false;
  }

  private matchHasReturnArms(expr: any): boolean {
    return (expr.cases ?? []).some((c: any) => {
      if (!c?.body) return false;
      if (c.body.kind === "Return") return true;
      if (c.body.kind === "Block") return this.stmtContainsReturn(c.body);
      return false;
    });
  }

  private emitMatchStatement(expr: any, level: number): string {
    const value = this.emitExpression(expr.value, 0, level);
    const lines: string[] = [];
    lines.push(`${this.indent(level)}{`);
    lines.push(`${this.indent(level + 1)}const __m = ${value};`);
    const cases = expr.cases ?? [];
    cases.forEach((c: any, idx: number) => {
      const cond = this.emitMatchCondition("__m", c.pattern, level + 1);
      const head = `${this.indent(level + 1)}${idx === 0 ? "if" : "else if"} (${cond}) {`;
      lines.push(head);
      const indent = level + 2 + (c.guard ? 1 : 0);
      if (c.guard) {
        lines.push(`${this.indent(level + 2)}if (!(${this.emitExpression(c.guard, 0, level + 2)})) { /* no match */ } else {`);
      }
      if (c.pattern?.kind === "CallExpression" && c.pattern.callee?.kind === "Identifier") {
        const args = c.pattern.args ?? [];
        args.forEach((a: any, i: number) => {
          if (a.kind === "Identifier") {
            lines.push(`${this.indent(indent)}const ${a.name} = __m.${a.name} ?? __m[${JSON.stringify(a.name)}] ?? Object.values(__m).slice(1)[${i}];`);
          }
        });
      }
      if (c.body?.kind === "Block") {
        const stmts = c.body.statements ?? [];
        for (const s of stmts) lines.push(this.emitStatement(s, indent));
      } else if (c.body?.kind === "Return") {
        lines.push(this.emitStatement(c.body, indent));
      } else {
        lines.push(`${this.indent(indent)}${this.emitExpression(c.body, 0, indent)};`);
      }
      if (c.guard) lines.push(`${this.indent(level + 2)}}`);
      lines.push(`${this.indent(level + 1)}}`);
    });
    lines.push(`${this.indent(level)}}`);
    return lines.join("\n");
  }

  private emitMatchCondition(valueName: string, pattern: any, level: number): string {
    if (!pattern) return "true";
    if (pattern.kind === "Identifier") {
      if (pattern.name === "_" || pattern.name === "else") return "true";
      // enum variant unit like Idle (if referenced as identifier) or binding
      return `(${valueName}?.tag === ${JSON.stringify(pattern.name)} || ${valueName} === ${pattern.name})`;
    }
    if (pattern.kind === "NumberLiteral" || pattern.kind === "StringLiteral" || pattern.kind === "BooleanLiteral" || pattern.kind === "NullLiteral") {
      return `(${valueName} === ${this.emitExpression(pattern, 0, level)})`;
    }
    if (pattern.kind === "CallExpression" && pattern.callee?.kind === "Identifier") {
      // Variant destructure: Moving(x, y)
      const tag = pattern.callee.name;
      const checks = [`${valueName}?.tag === ${JSON.stringify(tag)}`];
      // bind args by assigning to temp vars in a hacky way is hard; instead use inline assignments via comma? not ideal.
      // We'll bind by generating destructure assignments in the case body prelude by storing on pattern.__bindings
      pattern.__tagName = tag;
      return `(${checks.join(" && ")})`;
    }
    if (pattern.kind === "MemberExpression") {
      // State.Moving or State.Idle
      const prop = pattern.property;
      return `(${valueName}?.tag === ${JSON.stringify(prop)} || ${valueName} === ${this.emitExpression(pattern, 0, level)})`;
    }
    return "true";
  }

  private emitBodyAfterHeader(block: BlockStatement, level: number): string {
    const lines = this.emitStatementLines(block.statements, level + 1);
    if (lines.length === 0) return " {}";
    return ` {\n${lines.join("\n")}\n${this.indent(level)}}`;
  }

  private emitFunctionDeclaration(declaration: FunctionDeclaration, level: number): string {
    const params = this.emitParameterList(declaration.params, level);
    const isAs = this.isAs();
    const isAs2 = this.isAs2();
    let prefix = declaration.exported ? "export " : "";
    if (isAs && declaration.exported) prefix = "public ";
    const asyncPrefix =
      this.info.asyncFunctions.has(declaration) || declaration.async ? "async " : "";
    let ret = "";
    if (this.isTs() || isAs) {
      const rt = (declaration as any).returnType;
      if (rt) ret = `: ${this.emitTypeAnnotation(rt)}`;
      else if (this.isTs712()) ret = ": any";
      else if (isAs) ret = isAs2 ? ": Void" : ": void";
    }
    const header = `${this.indent(level)}${prefix}${asyncPrefix}function ${safeName(declaration.name)}(${params})${ret}`;
    return `${header}${this.emitBodyAfterHeader(declaration.body, level)}`;
  }

  private emitClassDeclaration(declaration: ClassDeclaration, level: number): string {
    const heritage = declaration.superClass ? ` extends ${declaration.superClass}` : "";
    const prefix = declaration.exported ? "export " : "";
    const header = `${this.indent(level)}${prefix}class ${declaration.name}${heritage}`;
    if (declaration.members.length === 0) return `${header} {}`;
    const lines = declaration.members.map((member) =>
      this.markSpan(member, this.emitClassMember(member, declaration, level + 1)),
    );
    return `${header} {\n${lines.join("\n")}\n${this.indent(level)}}`;
  }

  private emitClassMember(
    member: ClassMember,
    declaration: ClassDeclaration,
    level: number,
  ): string {
    switch ((member as any).kind) {
      case "FieldDeclaration":
        return this.emitFieldDeclaration(member as any, level);
      case "MethodDeclaration":
        return this.emitMethodDeclaration(member as any, level);
      case "ConstructorDeclaration":
        return this.emitConstructorDeclaration(member as any, declaration, level);
      case "AccessorDeclaration": {
        const m: any = member;
        const params = this.emitParameterList(m.params ?? [], level);
        const prefix = m.static ? "static " : "";
        const header = `${this.indent(level)}${prefix}${m.accessor} ${propertyKey(m.name)}(${params})`;
        return `${header}${this.emitBodyAfterHeader(m.body, level)}`;
      }
      default:
        return "";
    }
  }

  private emitFieldDeclaration(field: FieldDeclaration, level: number): string {
    const initializer = field.initializer
      ? this.emitExpression(field.initializer, 0, level)
      : this.defaultFieldInitializer(field);
    const staticPrefix = field.static ? "static " : "";
    const isTs = this.isTs();
    const isAs = this.isAs();
    if (isTs || isAs) {
      const ro = this.isTs712() && (field as any).readonly ? "readonly " : "";
      const t = (field as any).typeAnnotation;
      let ann = "";
      if (t) ann = this.typeAnn(t);
      else if (this.isTs712()) ann = ": any";
      else if (isAs) ann = ": *";
      const kw = isAs ? "var " : "";
      const pub = isAs ? "public " : "";
      return `${this.indent(level)}${pub}${staticPrefix}${ro}${kw}${propertyKey(field.name)}${ann} = ${initializer};`;
    }
    return `${this.indent(level)}${staticPrefix}${propertyKey(field.name)} = ${initializer};`;
  }

  private emitMethodDeclaration(method: MethodDeclaration, level: number): string {
    const params = this.emitParameterList(method.params, level);
    const staticPrefix = method.static ? "static " : "";
    const asyncPrefix =
      this.info.asyncFunctions.has(method) || method.async ? "async " : "";
    const isAs = this.isAs();
    const pub = isAs ? "public " : "";
    let ret = "";
    if (this.isTs() || isAs) {
      const rt = (method as any).returnType;
      if (rt) ret = `: ${this.emitTypeAnnotation(rt)}`;
      else if (this.isTs712()) ret = ": any";
      else if (isAs) ret = this.isAs2() ? ": Void" : ": void";
    }
    const header = `${this.indent(level)}${pub}${staticPrefix}${asyncPrefix}${propertyKey(method.name)}(${params})${ret}`;
    return `${header}${this.emitBodyAfterHeader(method.body, level)}`;
  }

  private emitConstructorDeclaration(
    constructor: ConstructorDeclaration,
    declaration: ClassDeclaration,
    level: number,
  ): string {
    const params = this.emitParameterList(constructor.params, level);
    const ctorPrefix = this.isAs() ? "public " : "";
    const bodyLevel = level + 1;
    const lines: string[] = [];
    let remaining = constructor.body.statements;

    if (declaration.superClass) {
      const first = remaining[0];
      const callsSuper =
        first?.kind === "ExpressionStatement" &&
        first.expression.kind === "CallExpression" &&
        first.expression.callee.kind === "SuperExpression";
      if (callsSuper && first) {
        lines.push(this.emitStatement(first, bodyLevel));
        remaining = remaining.slice(1);
      } else {
        lines.push(`${this.indent(bodyLevel)}super();`);
      }
    }

    for (const param of constructor.params) {
      if (param.propertyKind) {
        lines.push(`${this.indent(bodyLevel)}this.${param.name} = ${param.name};`);
      }
    }

    for (const statement of remaining) {
      const code = this.emitStatement(statement, bodyLevel);
      if (code !== "") lines.push(code);
    }

    const header = `${this.indent(level)}${ctorPrefix}constructor(${params})`;
    if (lines.length === 0) return `${header} {}`;
    return `${header} {\n${lines.join("\n")}\n${this.indent(level)}}`;
  }

  private emitBlock(block: BlockStatement, level: number): string {
    const lines = this.emitStatementLines(block.statements, level + 1);
    if (lines.length === 0) {
      return `${this.indent(level)}{}`;
    }
    return `${this.indent(level)}{\n${lines.join("\n")}\n${this.indent(level)}}`;
  }

  private emitIfStatement(statement: IfStatement, level: number): string {
    const test = this.emitExpression(statement.test, 0, level);
    let code = `${this.indent(level)}if (${test})${this.emitBodyAfterHeader(
      statement.consequent,
      level,
    )}`;

    if (statement.alternate) {
      const alternate = statement.alternate;
      const single =
        alternate.statements.length === 1 ? alternate.statements[0] : undefined;
      if (single?.kind === "If") {
        const nested = this.emitIfStatement(single, level);
        const prefix = this.indent(level);
        const trimmed = nested.startsWith(prefix) ? nested.slice(prefix.length) : nested;
        code += ` else ${trimmed}`;
      } else {
        code += ` else${this.emitBodyAfterHeader(alternate, level)}`;
      }
    }

    return code;
  }

  private emitWhileStatement(statement: WhileStatement, level: number): string {
    const test = this.emitExpression(statement.test, 0, level);
    return `${this.indent(level)}while (${test})${this.emitBodyAfterHeader(
      statement.body,
      level,
    )}`;
  }

  private emitDoWhileStatement(statement: any, level: number): string {
    const test = this.emitExpression(statement.test, 0, level);
    return `${this.indent(level)}do${this.emitBodyAfterHeader(
      statement.body,
      level,
    )} while (${test});`;
  }

  private emitForInStatement(statement: ForInStatement, level: number): string {
    const temps = this.freshForInTemps();
    const iterable = this.emitExpression(statement.iterable, 0, level + 1);
    const loopLevel = level + 1;
    const innerLevel = level + 2;
    const lines: string[] = [];
    lines.push(`${this.indent(level)}{`);
    lines.push(`${this.indent(loopLevel)}const ${temps.arr} = ${iterable};`);
    lines.push(`${this.indent(loopLevel)}const ${temps.len} = ${temps.arr}.length;`);
    lines.push(
      `${this.indent(loopLevel)}for (let ${temps.i} = 0; ${temps.i} < ${temps.len}; ${temps.i}++) {`,
    );
    // Ranges iterate by value (`for (i in 1..5)` yields 1, 2, 3, 4, 5);
    // other iterables iterate by index, matching existing for..in semantics.
    const variableValue =
      statement.iterable.kind === "RangeExpression"
        ? `${temps.arr}[${temps.i}]`
        : temps.i;
    lines.push(`${this.indent(innerLevel)}const ${statement.variable} = ${variableValue};`);
    for (const child of statement.body.statements) {
      lines.push(this.emitStatement(child, innerLevel));
    }
    lines.push(`${this.indent(loopLevel)}}`);
    lines.push(`${this.indent(level)}}`);
    return lines.join("\n");
  }

  private emitReturn(statement: ReturnStatement, level: number): string {
    if (!statement.value) {
      return `${this.indent(level)}return;`;
    }
    const value = this.emitExpression(statement.value, 0, level);
    return `${this.indent(level)}return ${value};`;
  }

  private isExplicitFixedWidthTarget(expr: Expression): boolean {
    if (expr.kind !== "Identifier") return true;
    const name = (expr as any).name;
    const info: any = this.info as any;
    for (const [binding] of info.bindingTypes?.entries?.() ?? []) {
      if ((binding as any).name === name && info.explicitFixedWidth?.has(binding)) return true;
    }
    for (const [p] of info.parameterTypes?.entries?.() ?? []) {
      if ((p as any).name === name && info.explicitFixedWidth?.has(p)) return true;
    }
    for (const [f] of info.fieldTypes?.entries?.() ?? []) {
      if ((f as any).name === name && info.explicitFixedWidth?.has(f)) return true;
    }
    return false;
  }

  private fixedWidthFromExpr(expr: Expression): "byte"|"int"|"uint"|"long"|"ulong"|undefined {
    const t: any = (this.info as any).expressionTypes?.get(expr);
    if (t && t.kind === "primitive") {
      const n = t.name;
      if (n === "byte" || n === "int" || n === "uint" || n === "long" || n === "ulong") return n;
    }
    return undefined;
  }

  private emitAssignment(statement: AssignmentStatement, level: number): string {
    const target = this.emitExpression(statement.target, 0, level);
    const value = this.emitExpression(statement.value, 0, level);
    const fw0 = this.fixedWidthFromExpr(statement.target);
    const fw = fw0 && this.isExplicitFixedWidthTarget(statement.target) ? fw0 : undefined;
    if (
      statement.operator === "*=" &&
      this.info.expressionTypes.get(statement.target)?.kind === "string"
    ) {
      return `${this.indent(level)}${target} = ${target}.repeat(${value});`;
    }
    if (statement.operator === "**=" && this.isAs()) {
      const rhs = `Math.pow(${target}, ${value})`;
      return `${this.indent(level)}${target} = ${fw ? this.wrapFixedWidth(rhs, fw) : rhs};`;
    }
    if (fw) {
      if (statement.operator === "=") {
        return `${this.indent(level)}${target} = ${this.wrapFixedWidth(value, fw)};`;
      }
      // compound assignment: compute then wrap
      const binOp = statement.operator.slice(0, -1); // += -> +, **= -> **, >>= -> >> etc.
      if (statement.target.kind === "Identifier") {
        return `${this.indent(level)}${target} = ${this.wrapFixedWidth(`(${target} ${binOp} ${value})`, fw)};`;
      }
      // Non-identifier compound assignment: avoid double-evaluation; skip wrap.
      return `${this.indent(level)}${target} ${statement.operator} ${value};`;
    }
    return `${this.indent(level)}${target} ${statement.operator} ${value};`;
  }

  // -------------------------------------------------------------------------
  // Expressions
  // -------------------------------------------------------------------------

  private emitExpression(expr: Expression, minPrecedence: number, level = 0): string {
    const { code, precedence } = this.emitExpressionRaw(expr, level);
    return precedence < minPrecedence ? `(${code})` : code;
  }

  private emitExpressionRaw(
    expr: Expression,
    level: number,
  ): { code: string; precedence: number } {
    switch (expr.kind) {
      case "NumberLiteral":
        return { code: expr.raw, precedence: PRECEDENCE.PRIMARY };

      case "StringLiteral":
        return { code: JSON.stringify(expr.value), precedence: PRECEDENCE.PRIMARY };

      case "InterpolatedString": {
        let code = "`";
        for (const part of expr.parts) {
          if (part.kind === "text") {
            code += escapeTemplateText(part.value);
          } else {
            code += `\${${this.emitExpression(part.expression, 0, level)}}`;
          }
        }
        code += "`";
        return { code, precedence: PRECEDENCE.PRIMARY };
      }

      case "BooleanLiteral":
        return { code: expr.value ? "true" : "false", precedence: PRECEDENCE.PRIMARY };

      case "NullLiteral":
        return { code: "null", precedence: PRECEDENCE.PRIMARY };

      case "RegexLiteral":
        return { code: expr.raw, precedence: PRECEDENCE.PRIMARY };

      case "AwaitExpression": {
        let argument: string;
        if (
          expr.argument.kind === "CallExpression" &&
          this.info.asyncCalls.has(expr.argument)
        ) {
          const call = this.emitCallExpression(expr.argument, level);
          argument =
            call.precedence < PRECEDENCE.UNARY ? `(${call.code})` : call.code;
        } else {
          argument = this.emitExpression(expr.argument, PRECEDENCE.UNARY, level);
        }
        return { code: `await ${argument}`, precedence: PRECEDENCE.UNARY };
      }

      case "Identifier":
        if (expr.name === "None") return { code: `({ __tag: "None" })`, precedence: PRECEDENCE.PRIMARY };
        {
          const m: Record<string, string> = { SQRT: "Math.sqrt", SIN: "Math.sin", COS: "Math.cos", EXP: "Math.exp", LOG: "Math.log", ABS: "Math.abs" };
          const mapped = m[expr.name];
          if (mapped) return { code: mapped, precedence: PRECEDENCE.POSTFIX };
        }
        return { code: safeName(expr.name), precedence: PRECEDENCE.PRIMARY };

      case "ThisExpression":
        return { code: "this", precedence: PRECEDENCE.PRIMARY };

      case "SuperExpression":
        return { code: "super", precedence: PRECEDENCE.PRIMARY };

      case "MemberExpression": {
        const memberTarget = this.info.memberTargets.get(expr);
        if (memberTarget?.kind === "staticThis") {
          return {
            code: propertyAccess(memberTarget.className, memberTarget.name),
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        if (memberTarget?.kind === "namespaceMember") {
          const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
          return {
            code: expr.optional
              ? optionalPropertyAccess(object, memberTarget.name)
              : propertyAccess(object, memberTarget.name),
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        if (memberTarget) {
          const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
          if (memberTarget.kind === "numericShort") {
            return {
              code: `${this.ensureHelper("short")}(${object})`,
              precedence: PRECEDENCE.POSTFIX,
            };
          }
          return this.emitZeroArg(
            object,
            memberTarget.name,
            memberTarget.kind === "stringAlias" ? "string" : "array",
          );
        }
        if (expr.object.kind === "SuperExpression") {
          return {
            code: propertyAccess("super", expr.property),
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        const prop = expr.property;
        const zeroArgBuiltins: Record<string, string> = { hex: "hexEncode", unhex: "hexDecode", base32: "base32Encode", unbase32: "base32Decode", base58: "base58Encode", unbase58: "base58Decode", base64: "base64Encode", unbase64: "base64Decode", base64url: "base64UrlEncode", unbase64url: "base64UrlDecode" };
        const objType = this.info.expressionTypes.get(expr.object);
        const isStringLike = !!objType && (objType as any).kind === "String";
        if (isStringLike && Object.hasOwn(zeroArgBuiltins, prop)) return { code: `${this.ensureHelper((zeroArgBuiltins as any)[prop])}(${object})`, precedence: PRECEDENCE.POSTFIX };
        if (prop === "sha1") return { code: `await ${this.ensureHelper("shaHex")}(${object}, "SHA-1")`, precedence: PRECEDENCE.UNARY };
        if (prop === "sha256") return { code: `await ${this.ensureHelper("shaHex")}(${object}, "SHA-256")`, precedence: PRECEDENCE.UNARY };
        if (prop === "sha512") return { code: `await ${this.ensureHelper("shaHex")}(${object}, "SHA-512")`, precedence: PRECEDENCE.UNARY };
        if (prop === "lines") return { code: `${object}.split(/\\r?\\n/)`, precedence: PRECEDENCE.POSTFIX };
        if (prop === "words") return { code: `${object}.trim().split(/\\s+/)`, precedence: PRECEDENCE.POSTFIX };
        if (prop === "chars") return { code: `[...${object}]`, precedence: PRECEDENCE.PRIMARY };
        if (prop === "len") {
          return {
            code: expr.optional
              ? optionalPropertyAccess(object, "length")
              : propertyAccess(object, "length"),
            precedence: PRECEDENCE.POSTFIX,
          };
        }
        return {
          code: expr.optional
            ? optionalPropertyAccess(object, expr.property)
            : propertyAccess(object, expr.property),
          precedence: PRECEDENCE.POSTFIX,
        };
      }

      case "IndexExpression": {
        const object = this.emitExpression(expr.object, PRECEDENCE.POSTFIX, level);
        const idx = expr.index as any;
        const isNegLiteral = (idx.kind === "UnaryExpression" && idx.operator === "-" && idx.operand?.kind === "NumberLiteral") ||
          (idx.kind === "NumberLiteral" && idx.value < 0);
        if (isNegLiteral) {
          const index = this.emitExpression(expr.index, 0, level);
          return { code: `${object}.at(${index})`, precedence: PRECEDENCE.POSTFIX };
        }
        const index = this.emitExpression(expr.index, 0, level);
        return {
          code: expr.optional ? `${object}?.[${index}]` : `${object}[${index}]`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }

      case "RangeExpression": {
        const start = this.emitExpression(expr.start, 0, level);
        const end = this.emitExpression(expr.end, 0, level);
        const step = expr.step ? `, ${this.emitExpression(expr.step, 0, level)}` : "";
        return {
          code: `${this.ensureHelper("range")}(${start}, ${end}, ${expr.inclusive ? "true" : "false"}${step})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }

      case "ArrayLiteral": {
        const elements = expr.elements
          .map((element: any) => {
            if (element.kind === "SpreadExpression") {
              return `...${this.emitExpression(element.argument, 0, level)}`;
            }
            const code = this.emitExpression(element, 0, level);
            return element.kind === "RangeExpression" ? `...${code}` : code;
          })
          .join(", ");
        return { code: `[${elements}]`, precedence: PRECEDENCE.PRIMARY };
      }

      case "ObjectLiteral": {
        if ((expr.properties as any[]).length === 0) {
          return { code: "{}", precedence: PRECEDENCE.PRIMARY };
        }
        const properties = (expr.properties as any[])
          .map((property: any) => {
            if (property.kind === "spread") {
              return `...${this.emitExpression(property.argument, 0, level)}`;
            }
            const key = IDENTIFIER_PATTERN.test(property.key)
              ? property.key
              : JSON.stringify(property.key);
            if (property.shorthand && IDENTIFIER_PATTERN.test(property.key)) return key;
            return `${key}: ${this.emitExpression(property.value, 0, level)}`;
          })
          .join(", ");
        return { code: `{ ${properties} }`, precedence: PRECEDENCE.PRIMARY };
      }

      case "FunctionExpression":
        return this.emitFunctionExpression(expr, level);

      case "UnaryExpression": {
        let operand: string;
        // JS forbids unary -/+ before ** without parens (e.g. -2**2). When our parser
        // wraps an exponentiation in a unary, emit the exponentiation in parens.
        if (
          (expr.operator === "-" || expr.operator === "+" || expr.operator === "~") &&
          expr.operand.kind === "BinaryExpression" &&
          (expr.operand as any).operator === "**"
        ) {
          const inner = this.emitExpression(expr.operand, 0, level);
          if (this.isAs()) {
            return { code: `${expr.operator}${inner}`, precedence: PRECEDENCE.UNARY };
          }
          return { code: `${expr.operator}(${inner})`, precedence: PRECEDENCE.UNARY };
        } else {
          operand = this.emitExpression(expr.operand, PRECEDENCE.UNARY, level);
        }
        if (
          (expr.operator === "-" && operand.startsWith("-")) ||
          (expr.operator === "+" && operand.startsWith("+"))
        ) {
          operand = `(${operand})`;
        }
        return {
          code: `${expr.operator}${operand}`,
          precedence: PRECEDENCE.UNARY,
        };
      }

      case "TypeofExpression": {
        const argument = this.emitExpression(expr.argument, PRECEDENCE.UNARY, level);
        return { code: `typeof ${argument}`, precedence: PRECEDENCE.UNARY };
      }

      case "InstanceofExpression": {
        const left = this.emitExpression(expr.left, PRECEDENCE.RELATIONAL, level);
        return {
          code: `${left} instanceof ${expr.right}`,
          precedence: PRECEDENCE.RELATIONAL,
        };
      }

      case "TryExpression": {
        const arg = this.emitExpression((expr as any).argument, 0, level);
        const code = `(() => { const __v = ${arg}; if (__v && __v.__tag === "Err") return __v; if (__v && __v.__tag === "None") return __v; return (__v && (__v.__tag === "Ok" || __v.__tag === "Some")) ? __v.value : __v; })()`;
        return { code, precedence: PRECEDENCE.PRIMARY };
      }
      case "SpreadExpression": {
        const arg = this.emitExpression((expr as any).argument, 0, level);
        return { code: `...${arg}`, precedence: PRECEDENCE.PRIMARY };
      }
      case "IfExpression": {
        const test = this.emitExpression((expr as any).test, 0, level);
        const emitBranch = (b: any): string => {
          if (!b) return "undefined";
          if (b.kind === "Block") {
            // use IIFE for block branch
            const lines = this.emitStatementLines(b.statements, level + 2);
            return `(() => {\n${lines.join("\n")}\n${this.indent(level + 1)}})()`;
          }
          return this.emitExpression(b, 0, level);
        };
        const cons = emitBranch((expr as any).consequent);
        const alt = emitBranch((expr as any).alternate);
        return { code: `(${test} ? ${cons} : ${alt})`, precedence: PRECEDENCE.CONDITIONAL };
      }
      case "MatchExpression": {
        const value = this.emitExpression((expr as any).value, 0, level);
        const lines: string[] = [];
        lines.push(`(() => {`);
        lines.push(`${this.indent(level + 2)}const __m = ${value};`);
        const cases = (expr as any).cases ?? [];
        cases.forEach((c: any, idx: number) => {
          const cond = this.emitMatchCondition("__m", c.pattern, level + 2);
          const head = `${this.indent(level + 2)}${idx === 0 ? "if" : "else if"} (${cond}) {`;
          lines.push(head);
          const indent = level + 3 + (c.guard ? 1 : 0);
          if (c.guard) {
            lines.push(`${this.indent(level + 3)}if (!(${this.emitExpression(c.guard, 0, level + 3)})) { /* no match */ } else {`);
          }
          // bindings for variant destructure
          if (c.pattern?.kind === "CallExpression" && c.pattern.callee?.kind === "Identifier") {
            const args = c.pattern.args ?? [];
            args.forEach((a: any, i: number) => {
              if (a.kind === "Identifier") {
                // bind by field position? we don't know names; bind by arg name as property name
                lines.push(`${this.indent(indent)}const ${a.name} = __m.${a.name} ?? __m[${JSON.stringify(a.name)}] ?? Object.values(__m).slice(1)[${i}];`);
              }
            });
          }
          if (c.body?.kind === "Block") {
            const stmts = c.body.statements ?? [];
            const last = stmts[stmts.length - 1];
            if (last && last.kind === "ExpressionStatement") {
              for (let i = 0; i < stmts.length - 1; i++) lines.push(this.emitStatement(stmts[i], indent));
              lines.push(`${this.indent(indent)}return ${this.emitExpression(last.expression, 0, indent)};`);
            } else if (last && last.kind === "Return") {
              for (const s of stmts) lines.push(this.emitStatement(s, indent));
            } else {
              lines.push(...this.emitStatementLines(stmts, indent));
              lines.push(`${this.indent(indent)}return undefined;`);
            }
          } else if (c.body?.kind === "Return") {
            lines.push(this.emitStatement(c.body, indent));
          } else {
            lines.push(`${this.indent(indent)}return ${this.emitExpression(c.body, 0, indent)};`);
          }
          if (c.guard) lines.push(`${this.indent(level + 3)}}`);
          lines.push(`${this.indent(level + 2)}}`);
        });
        lines.push(`${this.indent(level + 2)}return undefined;`);
        lines.push(`${this.indent(level + 1)}})()`);
        return { code: lines.join("\n"), precedence: PRECEDENCE.PRIMARY };
      }
      case "BinaryExpression": {
        if (expr.operator === "**") {
          const precedence = BINARY_PRECEDENCE[expr.operator] ?? PRECEDENCE.UNARY;
          const left = this.emitExpression(expr.left, precedence + 1, level);
          let right = this.emitExpression(expr.right, precedence, level);
          if (this.isAs()) {
            return { code: `Math.pow(${left}, ${right})`, precedence: PRECEDENCE.POSTFIX };
          }
          // JS disallows unary on the right side of ** without parens (e.g. 2**-1).
          if (
            expr.right.kind === "UnaryExpression" &&
            ((expr.right as any).operator === "-" || (expr.right as any).operator === "+" || (expr.right as any).operator === "~")
          ) {
            if (!right.startsWith("(")) right = `(${right})`;
          }
          return { code: `${left} ** ${right}`, precedence };
        }
        if (
          expr.operator === "*" &&
          (this.info.expressionTypes.get(expr.left)?.kind === "string" ||
            expr.left.kind === "StringLiteral" ||
            expr.left.kind === "InterpolatedString")
        ) {
          const left = this.emitExpression(expr.left, PRECEDENCE.POSTFIX, level);
          const right = this.emitExpression(
            expr.right,
            PRECEDENCE.MULTIPLICATIVE + 1,
            level,
          );
          return { code: `${left}.repeat(${right})`, precedence: PRECEDENCE.POSTFIX };
        }
        if (expr.operator === "xor") {
          const left = this.emitExpression(expr.left, PRECEDENCE.LOGICAL_OR, level);
          const right = this.emitExpression(expr.right, PRECEDENCE.LOGICAL_OR + 1, level);
          return { code: `(Boolean(${left}) !== Boolean(${right}))`, precedence: PRECEDENCE.RELATIONAL };
        }
        if (expr.operator === "xnor") {
          const left = this.emitExpression(expr.left, PRECEDENCE.LOGICAL_OR, level);
          const right = this.emitExpression(expr.right, PRECEDENCE.LOGICAL_OR + 1, level);
          return { code: `(Boolean(${left}) === Boolean(${right}))`, precedence: PRECEDENCE.RELATIONAL };
        }
        if (expr.operator === "nand") {
          const left = this.emitExpression(expr.left, PRECEDENCE.LOGICAL_AND, level);
          const right = this.emitExpression(expr.right, PRECEDENCE.LOGICAL_AND + 1, level);
          return { code: `(!(${left} && ${right}))`, precedence: PRECEDENCE.UNARY };
        }
        if (expr.operator === "nor") {
          const left = this.emitExpression(expr.left, PRECEDENCE.LOGICAL_OR, level);
          const right = this.emitExpression(expr.right, PRECEDENCE.LOGICAL_OR + 1, level);
          return { code: `(!(${left} || ${right}))`, precedence: PRECEDENCE.UNARY };
        }
        const precedence = BINARY_PRECEDENCE[expr.operator] ?? PRECEDENCE.ADDITIVE;
        const left = this.emitExpression(expr.left, precedence, level);
        const right = this.emitExpression(expr.right, precedence + 1, level);
        return {
          code: `${left} ${expr.operator} ${right}`,
          precedence,
        };
      }

      case "ConditionalExpression": {
        const test = this.emitExpression(expr.test, PRECEDENCE.LOGICAL_OR, level);
        const consequent = this.emitExpression(expr.consequent, PRECEDENCE.NULLISH, level);
        const alternate = this.emitExpression(expr.alternate, PRECEDENCE.CONDITIONAL, level);
        return {
          code: `${test} ? ${consequent} : ${alternate}`,
          precedence: PRECEDENCE.CONDITIONAL,
        };
      }

      case "CallExpression": {
        const result = this.emitCallExpression(expr, level);
        if (this.info.asyncCalls.has(expr)) {
          return {
            code: `await ${result.code}`,
            precedence: PRECEDENCE.UNARY,
          };
        }
        return result;
      }

      case "NewExpression": {
        const args = expr.args
          .map((arg) => this.emitExpression(arg, 0, level))
          .join(", ");
        const callee = (expr.callee as any).kind === "Identifier"
          ? (expr.callee as any).name
          : this.emitExpression(expr.callee as any, PRECEDENCE.POSTFIX, level);
        return {
          code: `new ${callee}(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
    }
  }

  private emitFunctionExpression(
    expr: FunctionExpression,
    level: number,
  ): { code: string; precedence: number } {
    const singleBare =
      expr.params.length === 1 &&
      !expr.params[0]!.defaultValue &&
      !expr.params[0]!.rest;
    const params = singleBare
      ? expr.params[0]!.name
      : `(${this.emitParameterList(expr.params, level)})`;
    const asyncPrefix =
      this.info.asyncFunctions.has(expr) || expr.async ? "async " : "";

    if (expr.expressionBody) {
      let body = this.emitExpression(expr.expressionBody, 0, level);
      if (expr.expressionBody.kind === "ObjectLiteral") {
        body = `(${body})`;
      }
      return {
        code: `${asyncPrefix}${params} => ${body}`,
        precedence: PRECEDENCE.ARROW,
      };
    }

    const lines = this.emitStatementLines(expr.body.statements, level + 1);
    if (lines.length === 0) {
      return {
        code: `${asyncPrefix}${params} => {}`,
        precedence: PRECEDENCE.ARROW,
      };
    }

    return {
      code: `${asyncPrefix}${params} => {\n${lines.join("\n")}\n${this.indent(level)}}`,
      precedence: PRECEDENCE.ARROW,
    };
  }

  private emitCallExpression(
    expr: CallExpression,
    level: number,
  ): { code: string; precedence: number } {
    const target = this.info.callTargets.get(expr);
    const argsArr = expr.args.map((arg) => this.emitExpression(arg, 0, level));
    const args = argsArr.join(", ");
    const calleeName = expr.callee.kind === "Identifier" ? expr.callee.name : undefined;

    // Fixed-width explicit casts: byte(x), int(x), uint(x), long(x), ulong(x)
    if (calleeName && expr.args.length === 1 && (!target || (target as any).kind === "builtinCast")) {
      const fw = ((): any => {
        if (calleeName === "byte" || calleeName === "Byte") return "byte";
        if (calleeName === "int" || calleeName === "Int" || calleeName === "i32") return "int";
        if (calleeName === "uint" || calleeName === "UInt" || calleeName === "u32") return "uint";
        if (calleeName === "long" || calleeName === "i64" || calleeName === "Long") return "long";
        if (calleeName === "ulong" || calleeName === "u64" || calleeName === "ULong") return "ulong";
        return undefined;
      })();
      if (fw) {
        // only treat as cast when not resolved to a user function/class
        const isUser = target && ((target as any).kind === "function" || (target as any).kind === "classConstructor");
        if (!isUser) {
          return { code: this.wrapFixedWidth(argsArr[0] ?? "0", fw), precedence: PRECEDENCE.PRIMARY };
        }
      }
    }

    // Built-in constructors / helpers
    if (calleeName === "Some") return { code: `({ __tag: "Some", value: ${argsArr[0] ?? "undefined"} })`, precedence: PRECEDENCE.PRIMARY };
    if (calleeName === "None") return { code: `({ __tag: "None" })`, precedence: PRECEDENCE.PRIMARY };
    if (calleeName === "Ok") return { code: `({ __tag: "Ok", value: ${argsArr[0] ?? "undefined"} })`, precedence: PRECEDENCE.PRIMARY };
    if (calleeName === "Err") return { code: `({ __tag: "Err", error: ${argsArr[0] ?? "undefined"} })`, precedence: PRECEDENCE.PRIMARY };
    if (calleeName === "__in") { const l=argsArr[0] ?? "undefined", r=argsArr[1] ?? "undefined"; return { code: `((__l,__r)=>Array.isArray(__r)||typeof __r==="string"?__r.includes(__l):(__r&&typeof __r==="object"?__l in __r:false))(${l}, ${r})`, precedence: PRECEDENCE.PRIMARY }; }
    if (calleeName === "__not_in") { const l=argsArr[0] ?? "undefined", r=argsArr[1] ?? "undefined"; return { code: `!((__l,__r)=>Array.isArray(__r)||typeof __r==="string"?__r.includes(__l):(__r&&typeof __r==="object"?__l in __r:false))(${l}, ${r})`, precedence: PRECEDENCE.UNARY }; }
    if (calleeName === "pp") { const logFn = this.isAs() ? "trace" : "console.log"; return { code: `${logFn}((() => { const __v = ${argsArr[0] ?? "undefined"}; try { return JSON.stringify(__v, null, 2); } catch { return __v; } })())`, precedence: PRECEDENCE.POSTFIX }; }
    if (calleeName === "dbg") {
      const raw = argsArr[0] ?? "undefined";
      const src = JSON.stringify((expr.args[0] as any)?.name ?? (expr.args[0] as any)?.raw ?? "expr");
      const logFn = this.isAs() ? "trace" : "console.log";
      return { code: `(() => { const __v = ${raw}; ${logFn}(${JSON.stringify(`[${this.fileName}:${expr.span.start.line}] `)} + ${src} + " = ", __v); return __v; })()`, precedence: PRECEDENCE.PRIMARY };
    }
    if (calleeName === "hex") return { code: this.ensureHelper("hexEncode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "unhex") return { code: this.ensureHelper("hexDecode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "base32") return { code: this.ensureHelper("base32Encode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "unbase32") return { code: this.ensureHelper("base32Decode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "base58") return { code: this.ensureHelper("base58Encode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "unbase58") return { code: this.ensureHelper("base58Decode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "base64") return { code: this.ensureHelper("base64Encode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "unbase64" || calleeName === "base64Decode") return { code: this.ensureHelper("base64Decode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "base64url") return { code: this.ensureHelper("base64UrlEncode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "unbase64url") return { code: this.ensureHelper("base64UrlDecode") + `(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
    if (calleeName === "sha1") return { code: `await ${this.ensureHelper("shaHex")}(${argsArr[0] ?? "\"\""}, "SHA-1")`, precedence: PRECEDENCE.UNARY };
    if (calleeName === "sha256") return { code: `await ${this.ensureHelper("shaHex")}(${argsArr[0] ?? "\"\""}, "SHA-256")`, precedence: PRECEDENCE.UNARY };
    if (calleeName === "sha512") return { code: `await ${this.ensureHelper("shaHex")}(${argsArr[0] ?? "\"\""}, "SHA-512")`, precedence: PRECEDENCE.UNARY };
    if (calleeName === "aesEncrypt") return { code: `await ${this.ensureHelper("aesEncrypt")}(${argsArr[0] ?? "\"\""}, ${argsArr[1] ?? "\"\""}, ${argsArr[2] ?? "\"GCM\""})`, precedence: PRECEDENCE.UNARY };
    if (calleeName === "aesDecrypt") return { code: `await ${this.ensureHelper("aesDecrypt")}(${argsArr[0] ?? "\"\""}, ${argsArr[1] ?? "\"\""}, ${argsArr[2] ?? "\"GCM\""})`, precedence: PRECEDENCE.UNARY };

    if (target?.kind === "jsIntrinsic") {
      const arg = expr.args[0];
      const raw = arg && arg.kind === "StringLiteral" ? arg.value : "";
      return { code: `(${raw})`, precedence: PRECEDENCE.PRIMARY };
    }

    if (target?.kind === "numericShort" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(expr.callee.object, PRECEDENCE.POSTFIX, level);
      const dec = argsArr[0];
      return {
        code: dec !== undefined ? `${this.ensureHelper("short")}(${object}, ${dec})` : `${this.ensureHelper("short")}(${object})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (target?.kind === "builtin") {
      if (target.name === "$") {
        return { code: `document.querySelector(${argsArr[0] ?? "\"\""})`, precedence: PRECEDENCE.POSTFIX };
      }
      if (target.name === "$$") {
        return { code: `Array.from(document.querySelectorAll(${argsArr[0] ?? "\"\""}))`, precedence: PRECEDENCE.POSTFIX };
      }
      if (target.name === "sleep" || target.name === "wait") {
        return {
          code: `${this.ensureHelper("sleep")}(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      const logFn = this.isAs() ? "trace" : "console.log";
      if (target.name === "puts" || target.name === "print" || target.name === "trace" || target.name === "echo" || target.name === "say" || target.name === "Message") {
        return { code: `${logFn}(${args})`, precedence: PRECEDENCE.POSTFIX };
      }
      if (target.name === "show" || target.name === "probe" || target.name === "dump") {
        const a = argsArr[0] ?? "undefined";
        return { code: `(() => { const __v = ${a}; ${logFn}(__v); return __v; })()`, precedence: PRECEDENCE.PRIMARY };
      }
      if (target.name === "rejoin") return { code: `(${argsArr[0] ?? "[]"}).map((v) => String(v)).join("")`, precedence: PRECEDENCE.POSTFIX };
      if (target.name === "either") return { code: `((${argsArr[0] ?? "false"}) ? (${argsArr[1] ?? "undefined"}) : (${argsArr[2] ?? "undefined"}))`, precedence: PRECEDENCE.PRIMARY };
      if (target.name === "require" || target.name === "ensure" || target.name === "invariant" || target.name === "Fact") {
        const cond = argsArr[0] ?? "false";
        const msg = argsArr[1] ?? JSON.stringify(target.name === "Fact" ? "Quantum fact failed" : (target.name === "ensure" ? "Postcondition failed" : target.name === "invariant" ? "Invariant failed" : "Precondition failed"));
        return { code: `(() => { if (!(${cond})) throw new Error(${msg}); })()`, precedence: PRECEDENCE.PRIMARY };
      }
      if (target.name === "measure") return { code: `(Math.random() < (${argsArr[0] ?? "0.5"}) ? 1 : 0)`, precedence: PRECEDENCE.PRIMARY };
      if (target.name === "seq") return { code: `(() => { const __from=${argsArr[0] ?? "0"}, __to=${argsArr[1] ?? "0"}, __by=${argsArr[2] ?? "1"}; const __out=[]; if (__by===0) return __out; if (__by>0){ for(let __i=__from; __i<=__to; __i+=__by) __out.push(__i);} else { for(let __i=__from; __i>=__to; __i+=__by) __out.push(__i);} return __out; })()`, precedence: PRECEDENCE.PRIMARY };
      if (target.name === "til") return { code: `Array.from({length: Math.max(0, ${argsArr[0] ?? "0"})}, (_, __i) => __i)`, precedence: PRECEDENCE.PRIMARY };
      if (target.name === "avg") return { code: `(() => { const __a=${argsArr[0] ?? "[]"}; return __a.length ? __a.reduce((__s,__v)=>__s+__v,0)/__a.length : 0; })()`, precedence: PRECEDENCE.PRIMARY };
      if (target.name === "med") return { code: `(() => { const __a=[...(${argsArr[0] ?? "[]"})].sort((a,b)=>a-b); if(!__a.length) return 0; const __m=Math.floor(__a.length/2); return __a.length%2?__a[__m]: (__a[__m-1]+__a[__m])/2; })()`, precedence: PRECEDENCE.PRIMARY };
      if (target.name === "dev") return { code: `(() => { const __a=${argsArr[0] ?? "[]"}; if(!__a.length) return 0; const __m=__a.reduce((s,v)=>s+v,0)/__a.length; return Math.sqrt(__a.reduce((s,v)=>{const d=v-__m; return s+d*d;},0)/__a.length); })()`, precedence: PRECEDENCE.PRIMARY };
      if (target.name === "prd") return { code: `(${argsArr[0] ?? "[]"}).reduce((__s,__v)=>__s*__v,1)`, precedence: PRECEDENCE.POSTFIX };
      if (target.name === "distinct") return { code: `[...new Set(${argsArr[0] ?? "[]"})]`, precedence: PRECEDENCE.PRIMARY };
      return {
        code: `${logFn}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (target?.kind === "classConstructor") {
      return {
        code: `new ${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (expr.callee.kind === "SuperExpression") {
      return {
        code: `super(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (target?.kind === "arrayHelper" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(
        expr.callee.object,
        PRECEDENCE.POSTFIX,
        level,
      );
      const method =
        target.name === "each" || target.name === "forEach"
          ? "forEach"
          : target.name === "map" || target.name === "collect"
            ? "map"
            : "filter";
      return {
        code: `${object}.${method}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (expr.callee.kind === "MemberExpression") {
      const prop = expr.callee.property;
      const objCode = this.emitExpression(expr.callee.object, PRECEDENCE.POSTFIX, level);
      if (prop === "tap") {
        const cb = argsArr[0] ?? "(() => {})";
        return {
          code: `(() => { const __trag_tap = ${objCode}; (${cb})(__trag_tap); return __trag_tap; })()`,
          precedence: PRECEDENCE.PRIMARY,
        };
      }
      const zeroArgBuiltins: Record<string, string> = {
        hex: "hexEncode", unhex: "hexDecode",
        base32: "base32Encode", unbase32: "base32Decode",
        base58: "base58Encode", unbase58: "base58Decode",
        base64: "base64Encode", unbase64: "base64Decode", base64Decode: "base64Decode",
        base64url: "base64UrlEncode", unbase64url: "base64UrlDecode",
      };
      if (Object.hasOwn(zeroArgBuiltins, prop)) {
        return { code: `${this.ensureHelper((zeroArgBuiltins as any)[prop])}(${objCode})`, precedence: PRECEDENCE.POSTFIX };
      }
      if (prop === "sha1") return { code: `await ${this.ensureHelper("shaHex")}(${objCode}, "SHA-1")`, precedence: PRECEDENCE.UNARY };
      if (prop === "sha256") return { code: `await ${this.ensureHelper("shaHex")}(${objCode}, "SHA-256")`, precedence: PRECEDENCE.UNARY };
      if (prop === "sha512") return { code: `await ${this.ensureHelper("shaHex")}(${objCode}, "SHA-512")`, precedence: PRECEDENCE.UNARY };
      if (prop === "toBase") return { code: `(${objCode}).toString(${argsArr[0] ?? "10"})`, precedence: PRECEDENCE.POSTFIX };
      if (prop === "fromBase") return { code: `parseInt(${objCode}, ${argsArr[0] ?? "10"})`, precedence: PRECEDENCE.POSTFIX };
      if (prop === "toInt") return { code: `parseInt(${objCode}, 10)`, precedence: PRECEDENCE.POSTFIX };
      if (prop === "toFloat") return { code: `parseFloat(${objCode})`, precedence: PRECEDENCE.POSTFIX };
      if (prop === "lines") return { code: `${objCode}.split(/\\r?\\n/)`, precedence: PRECEDENCE.POSTFIX };
      if (prop === "words") return { code: `${objCode}.trim().split(/\\s+/)`, precedence: PRECEDENCE.POSTFIX };
      if (prop === "chars") return { code: `[...${objCode}]`, precedence: PRECEDENCE.PRIMARY };
      if (prop === "at") return { code: `${objCode}.at(${args})`, precedence: PRECEDENCE.POSTFIX };
      if (prop === "times") {
        const cb = argsArr[0] ?? "(() => {})";
        return { code: `(() => { for (let __i = 0; __i < (${objCode}); __i++) { (${cb})(__i); } })()`, precedence: PRECEDENCE.PRIMARY };
      }
      if (prop === "upto") {
        const end = argsArr[0] ?? "0";
        const cb = argsArr[1] ?? "(() => {})";
        return { code: `(() => { for (let __i = (${objCode}); __i <= (${end}); __i++) { (${cb})(__i); } })()`, precedence: PRECEDENCE.PRIMARY };
      }
      if (prop === "downto") {
        const end = argsArr[0] ?? "0";
        const cb = argsArr[1] ?? "(() => {})";
        return { code: `(() => { for (let __i = (${objCode}); __i >= (${end}); __i--) { (${cb})(__i); } })()`, precedence: PRECEDENCE.PRIMARY };
      }
      if (objCode !== "Math") {
        const mt = this.info.memberTargets.get(expr.callee as any);
        const isArrayAlias = mt?.kind === "arrayAlias";
        if (isArrayAlias) {
          if (prop === "sum") return { code: `${objCode}.reduce((a,b)=>a+b,0)`, precedence: PRECEDENCE.POSTFIX };
          if (prop === "min") return { code: `Math.min(...${objCode})`, precedence: PRECEDENCE.POSTFIX };
          if (prop === "max") return { code: `Math.max(...${objCode})`, precedence: PRECEDENCE.POSTFIX };
          if (prop === "average") return { code: `(${objCode}.reduce((a,b)=>a+b,0)/${objCode}.length)`, precedence: PRECEDENCE.POSTFIX };
          if (prop === "flatten") return { code: `${objCode}.flat(Infinity)`, precedence: PRECEDENCE.POSTFIX };
          if (prop === "sample") return { code: `${objCode}[Math.floor(Math.random()*${objCode}.length)]`, precedence: PRECEDENCE.POSTFIX };
          if (prop === "tally") return { code: `${objCode}.reduce((m,v)=>{m[v]=(m[v]??0)+1; return m;}, Object.create(null))`, precedence: PRECEDENCE.POSTFIX };
        }
      }
    }
    if (target?.kind === "stringAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(
        expr.callee.object,
        PRECEDENCE.POSTFIX,
        level,
      );
      if (target.name === "include?" || target.name === "includes" || target.name === "contains") {
        return {
          code: `${object}.includes(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      if (STRING_CALL_ZERO.has(target.name)) {
        return this.emitZeroArg(object, target.name, "string");
      }
      // Native string methods pass through: replace, replaceAll, split,
      // startsWith, endsWith, substring.
      return {
        code: `${object}.${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    if (target?.kind === "arrayAlias" && expr.callee.kind === "MemberExpression") {
      const object = this.emitExpression(
        expr.callee.object,
        PRECEDENCE.POSTFIX,
        level,
      );
      if (target.name === "include?" || target.name === "includes" || target.name === "contains") {
        return {
          code: `${object}.includes(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      if (target.name === "append") {
        return {
          code: `${object}.push(${args})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      if (target.name === "join") {
        const separator = expr.args.length === 0 ? '","' : args;
        return {
          code: `${object}.join(${separator})`,
          precedence: PRECEDENCE.POSTFIX,
        };
      }
      if (ARRAY_CALL_ZERO.has(target.name)) {
        return this.emitZeroArg(object, target.name, "array");
      }
      // Native array methods pass through: push, pop, shift, unshift, slice, concat.
      return {
        code: `${object}.${target.name}(${args})`,
        precedence: PRECEDENCE.POSTFIX,
      };
    }

    const callee = this.emitExpression(expr.callee, PRECEDENCE.POSTFIX, level);
    return {
      code: expr.optional ? `${callee}?.(${args})` : `${callee}(${args})`,
      precedence: PRECEDENCE.POSTFIX,
    };
  }
}

export function generate(
  program: Program,
  info: SemanticInfo,
  options: CodeGeneratorOptions = {},
): string {
  return new CodeGenerator(info, options).generate(program);
}

export function generateWithSourceMap(
  program: Program,
  info: SemanticInfo,
  options: CodeGeneratorOptions = {},
): GeneratedOutput {
  return new CodeGenerator(info, options).generateWithMap(program);
}
