// Built-in TRAGScript source formatter.
export interface FormatOptions {
  /** Semicolon policy. Defaults to preserving the author's semicolons. */
  semicolons?: "preserve" | "always" | "never";
  /** Indentation width. Defaults to 2 spaces. */
  indent?: number;
}

interface ProtectedLine {
  text: string;
  placeholders: string[];
}

const PLACEHOLDER_PREFIX = "__TRAG_FMT_PH_";
const PLACEHOLDER_SUFFIX = "__";

function placeholderAt(index: number): string {
  return `${PLACEHOLDER_PREFIX}${index}${PLACEHOLDER_SUFFIX}`;
}

/** Replaces string literals, comments, and simple generic type arguments with placeholders. */
function protectLine(line: string): ProtectedLine {
  const placeholders: string[] = [];
  let out = "";
  let i = 0;
  const stash = (raw: string): string => {
    const token = placeholderAt(placeholders.length);
    placeholders.push(raw);
    return token;
  };

  while (i < line.length) {
    const ch = line[i]!;
    const next = line[i + 1];

    if (ch === "/" && next === "/") {
      out += stash(line.slice(i));
      i = line.length;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = line.indexOf("*/", i + 2);
      const stop = end === -1 ? line.length : end + 2;
      out += stash(line.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < line.length) {
        const c = line[j]!;
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === ch) {
          j += 1;
          break;
        }
        j += 1;
      }
      out += stash(line.slice(i, Math.min(j, line.length)));
      i = Math.min(j, line.length);
      continue;
    }
    out += ch;
    i += 1;
  }

  // Protect generic type arguments so `<` / `>` spacing does not split them.
  out = out.replace(
    /\b(?:Array|List|Map|Set|Option|Result|Promise|Record|(?:function|fn|class|interface|struct)\s+[A-Za-z_$][\w$]*)\s*<[^<>\n]+>/g,
    (match) => stash(match),
  );

  return { text: out, placeholders };
}

function restoreLine(line: string, placeholders: string[]): string {
  let out = line;
  for (let i = 0; i < placeholders.length; i++) {
    out = out.split(placeholderAt(i)).join(placeholders[i]!);
  }
  return out;
}

function formatSpacing(protectedText: string): string {
  let s = protectedText.trim();
  if (s.length === 0) return "";

  // Normalize spacing around multi-character operators first.
  s = s.replace(
    /\s*(\?\?=|\|\|=|&&=|\+=|-=|\*=|\/=|%=|<<=|>>=|===|!==|==|!=|<=|>=|&&|\|\||\?\?|=>|<<|>>)\s*/g,
    (_m, op: string) => ` ${op} `,
  );
  // Single '=' (excluding comparisons and arrows).
  s = s.replace(
    /(?<![=!<>+\-*/%&|^?])\s*=\s*(?![=>])/g,
    " = ",
  );
  // Binary arithmetic operators.
  s = s.replace(
    /(?<=[A-Za-z0-9_\)\]\}])\s*([+\-*\/%])\s*(?=[A-Za-z0-9_\(\[\{])/g,
    " $1 ",
  );
  // Comparison operators (generics and ranges were protected / excluded).
  s = s.replace(
    /(?<=[A-Za-z0-9_\)\]\}])\s*([<>])\s*(?=[A-Za-z0-9_\(\[\{])/g,
    " $1 ",
  );
  // Word binary operators.
  s = s.replace(/(?<![.\w])\b(isnt|is)\b(?![.\w])/g, " $1 ");
  // Commas.
  s = s.replace(/\s*,\s*/g, ", ");
  // Collapse redundant spaces introduced above.
  s = s.replace(/[ \t]{2,}/g, " ").trim();
  return s;
}

interface LineAnalysis {
  opens: number;
  closes: number;
  leadingClosers: number;
  isClause: boolean;
}

function analyzeProtectedLine(text: string): LineAnalysis {
  const trimmed = text.trim();
  let leadingClosers = 0;
  let rest = trimmed;
  while (rest.startsWith("}")) {
    leadingClosers += 1;
    rest = rest.slice(1).trimStart();
  }
  const startsWithEnd = /^end\b/.test(rest);
  if (startsWithEnd) {
    leadingClosers += 1;
  }

  const isClause =
    /^(?:elsif|else|catch|finally)\b/.test(rest) ||
    (leadingClosers > 0 && /^(?:elsif|else|catch|finally)\b/.test(rest));

  let opens = 0;
  let closes = 0;
  for (const ch of text) {
    if (ch === "{") opens += 1;
    else if (ch === "}") closes += 1;
  }
  // Count `do` openers, ignoring property access and `do { ... } while`.
  const doMatches = text.match(/(?<![.\w])do\b(?!\s*\{)/g);
  opens += doMatches ? doMatches.length : 0;
  const endMatches = text.match(/(?<![.\w])end\b/g);
  closes += endMatches ? endMatches.length : 0;

  return { opens, closes, leadingClosers, isClause };
}

function applySemicolonPolicy(line: string, policy: "preserve" | "always" | "never"): string {
  if (policy === "preserve") return line;
  const trimmed = line.trim();
  if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return line;
  if (policy === "never") {
    return line.replace(/;([ \t]*)$/g, "$1");
  }
  if (
    trimmed.length > 0 &&
    !trimmed.endsWith(";") &&
    !trimmed.endsWith("{") &&
    !trimmed.endsWith("}") &&
    !trimmed.endsWith(",") &&
    !trimmed.endsWith(":") &&
    !trimmed.endsWith("do")
  ) {
    if (
      /^(?:const|let|var|return|throw|break|continue|import|export|trace|puts|print|say|sleep|wait|pp|dbg|await)\b/.test(
        trimmed,
      ) ||
      /=/.test(trimmed)
    ) {
      return `${line};`;
    }
  }
  return line;
}

/** Formats TRAGScript source and returns a normalized string. */
export function formatSource(source: string, options: FormatOptions = {}): string {
  const indentWidth = options.indent ?? 2;
  const semiPolicy = options.semicolons ?? "preserve";
  const rawLines = source.replace(/\r\n?/g, "\n").split("\n");
  // Drop a trailing empty element produced by a final newline.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const out: string[] = [];
  let depth = 0;

  for (const rawLine of rawLines) {
    if (rawLine.trim().length === 0) {
      out.push("");
      continue;
    }
    const protectedLine = protectLine(rawLine);
    const formattedProtected = formatSpacing(protectedLine.text);
    const analysis = analyzeProtectedLine(formattedProtected);

    let lineDepth: number;
    if (analysis.isClause) {
      lineDepth = Math.max(0, depth - Math.max(1, analysis.leadingClosers));
      depth = lineDepth + 1;
    } else {
      lineDepth = Math.max(0, depth - analysis.leadingClosers);
      depth = Math.max(0, depth + analysis.opens - analysis.closes);
    }

    let restored = restoreLine(formattedProtected, protectedLine.placeholders);
    restored = applySemicolonPolicy(restored, semiPolicy);
    restored = restored.replace(/[ \t]+$/g, "");
    out.push(`${" ".repeat(lineDepth * indentWidth)}${restored}`);
  }

  // Remove trailing blank lines.
  while (out.length > 0 && out[out.length - 1]!.trim().length === 0) {
    out.pop();
  }
  if (out.length === 0) return "";
  return `${out.join("\n")}\n`;
}

export default formatSource;
