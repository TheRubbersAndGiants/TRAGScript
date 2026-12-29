import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..");
const GRAMMAR_PATH = join(REPO_ROOT, "syntaxes", "tragscript.tmLanguage.json");
const VSCODE_DIR = join(REPO_ROOT, "editors", "vscode");

interface GrammarPattern {
  include?: string;
  name?: string;
  match?: string;
  begin?: string;
  end?: string;
  patterns?: GrammarPattern[];
  repository?: Record<string, GrammarPattern>;
}

function collectGrammarPatterns(value: unknown, output: GrammarPattern[] = []): GrammarPattern[] {
  if (value === null || typeof value !== "object") return output;
  if (Array.isArray(value)) {
    for (const item of value) collectGrammarPatterns(item, output);
    return output;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.match === "string" ||
    typeof record.begin === "string" ||
    typeof record.end === "string"
  ) {
    output.push(record as GrammarPattern);
  }
  for (const child of Object.values(record)) {
    collectGrammarPatterns(child, output);
  }
  return output;
}

function patternSource(grammar: GrammarPattern, key: string): string {
  const patterns = grammar.repository?.[key]?.patterns ?? [];
  return patterns
    .map((pattern) => [pattern.match, pattern.begin, pattern.end].filter(Boolean).join("\n"))
    .join("\n");
}

describe("TextMate syntax grammar", () => {
  test("is valid JSON with the expected metadata", () => {
    const grammar = JSON.parse(readFileSync(GRAMMAR_PATH, "utf8")) as GrammarPattern & {
      scopeName?: string;
      fileTypes?: string[];
      patterns?: GrammarPattern[];
    };
    expect(grammar.scopeName).toBe("source.tragscript");
    expect(grammar.fileTypes).toEqual(["tgs", "trag", "tragscript"]);
    expect(Array.isArray(grammar.patterns)).toBe(true);
    expect(grammar.repository).toBeDefined();
  });

  test("contains only regular expressions accepted by JavaScript", () => {
    const grammar = JSON.parse(readFileSync(GRAMMAR_PATH, "utf8")) as GrammarPattern;
    const patterns = collectGrammarPatterns(grammar);
    expect(patterns.length).toBeGreaterThan(10);
    for (const pattern of patterns) {
      for (const key of ["match", "begin", "end", "while"] as const) {
        const source = (pattern as unknown as Record<string, unknown>)[key];
        if (typeof source !== "string") continue;
        expect(() => new RegExp(source)).not.toThrow();
      }
    }
  });

  test("covers keywords, types, globals, Ruby methods, strings, comments, numbers, and operators", () => {
    const grammar = JSON.parse(readFileSync(GRAMMAR_PATH, "utf8")) as GrammarPattern;
    const keywords = [
      "var", "const", "let", "declare", "function", "class", "extends", "super",
      "constructor", "new", "if", "else", "unless", "while", "for", "in", "return",
      "break", "continue", "import", "export", "from", "as", "and", "or", "not",
    ];
    const keywordSource = patternSource(grammar, "keywords");
    for (const keyword of keywords) {
      expect(keywordSource).toContain(keyword);
    }

    const types = [
      "bool", "byte", "int", "uint", "long", "ulong", "float", "double", "String",
      "void", "dynamic", "Array", "HTMLElement", "Event", "KeyboardEvent", "MouseEvent",
    ];
    const typeSource = patternSource(grammar, "types");
    for (const type of types) {
      expect(typeSource).toContain(type);
    }

    const globals = [
      "document", "window", "localStorage", "sessionStorage", "navigator", "location",
      "Math", "JSON", "trace", "puts", "print",
    ];
    const globalSource = patternSource(grammar, "globals");
    for (const global of globals) {
      expect(globalSource).toContain(global);
    }

    const rubySource = patternSource(grammar, "ruby-methods");
    expect(rubySource).toContain("\\?");
    expect(grammar.repository?.["string-double"]?.begin).toBe('"');
    expect(grammar.repository?.["string-single"]?.begin).toBe("'");
    expect(grammar.repository?.interpolation?.begin).toBe("#\\{");
    expect(grammar.repository?.interpolation?.end).toBe("\\}");
    expect(patternSource(grammar, "comments")).toContain("//");
    expect(patternSource(grammar, "comments")).toContain("\\*");
    expect(patternSource(grammar, "numbers")).toContain("0[xX]");
    expect(patternSource(grammar, "operators")).toContain("===");
  });

  test("ships a VS Code wrapper pointing at the shared grammar", () => {
    const manifest = JSON.parse(
      readFileSync(join(VSCODE_DIR, "package.json"), "utf8"),
    ) as {
      contributes?: {
        languages?: Array<{ id?: string; extensions?: string[]; configuration?: string }>;
        grammars?: Array<{ language?: string; scopeName?: string; path?: string }>;
      };
      engines?: { vscode?: string };
    };
    const language = manifest.contributes?.languages?.[0];
    expect(language?.id).toBe("tragscript");
    expect(language?.extensions).toEqual([".tgs", ".trag", ".tragscript"]);
    expect(existsSync(join(VSCODE_DIR, language?.configuration ?? ""))).toBe(true);

    const grammarEntry = manifest.contributes?.grammars?.[0];
    expect(grammarEntry?.language).toBe("tragscript");
    expect(grammarEntry?.scopeName).toBe("source.tragscript");
    expect(grammarEntry?.path).toBe("../../syntaxes/tragscript.tmLanguage.json");
    expect(existsSync(normalize(join(VSCODE_DIR, grammarEntry?.path ?? "")))).toBe(true);
    expect(manifest.engines?.vscode).toBeDefined();

    const configuration = JSON.parse(
      readFileSync(join(VSCODE_DIR, "language-configuration.json"), "utf8"),
    ) as { comments?: { lineComment?: string; blockComment?: string[] } };
    expect(configuration.comments?.lineComment).toBe("//");
    expect(configuration.comments?.blockComment).toEqual(["/*", "*/"]);
  });

  test("publishes the syntax and editor files with the package", () => {
    const pkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "package.json"), "utf8"),
    ) as { files?: string[] };
    expect(pkg.files).toContain("syntaxes");
    expect(pkg.files).toContain("editors");
  });
});
