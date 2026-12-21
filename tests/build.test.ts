import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildProject,
  BuildError,
  compileStylesheet,
  isExcluded,
  loadBuildConfig,
  resolveBuildSettings,
  stripFrontMatter,
} from "../src/build.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tragc-build-test-"));
  tempDirs.push(dir);
  return dir;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("tragc build project API", () => {
  test("defaults to ./assets/trag when present", () => {
    const dir = tempDir();
    const assets = join(dir, "assets", "trag");
    writeFile(join(assets, "app.trag"), 'puts("app")\n');
    writeFile(join(assets, "nested", "widget.trag"), 'puts("widget")\n');
    writeFile(join(dir, "root.trag"), 'puts("root")\n');

    const result = buildProject({ cwd: dir });
    expect(result.settings.inputDir).toBe(assets);
    expect(result.diagnostics).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(result.compiled).toEqual([
      join(assets, "app.js"),
      join(assets, "nested", "widget.js"),
    ]);
    expect(readFileSync(join(assets, "app.js"), "utf8")).toBe('console.log("app");\n');
    expect(readFileSync(join(assets, "nested", "widget.js"), "utf8")).toBe(
      'console.log("widget");\n',
    );
    expect(existsSync(join(dir, "root.js"))).toBe(false);
  });

  test("defaults to the cwd when ./assets/trag is absent", () => {
    const dir = tempDir();
    writeFile(join(dir, "main.trag"), "const answer = 42\n");

    const result = buildProject({ cwd: dir });
    expect(result.settings.inputDir).toBe(dir);
    expect(result.compiled).toEqual([join(dir, "main.js")]);
    expect(readFileSync(join(dir, "main.js"), "utf8")).toBe("const answer = 42;\n");
  });

  test("uses trag.config.json inputDir, outputDir, and exclude", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "trag.config.json"),
      JSON.stringify({
        inputDir: "src",
        outputDir: "dist/trag",
        exclude: ["vendor/**", "*.test.trag", "drafts"],
      }),
    );
    const src = join(dir, "src");
    writeFile(join(src, "index.trag"), 'puts("index")\n');
    writeFile(join(src, "nested", "helper.trag"), 'puts("helper")\n');
    writeFile(join(src, "index.test.trag"), 'puts("test")\n');
    writeFile(join(src, "vendor", "drop.trag"), 'puts("drop")\n');
    writeFile(join(src, "drafts", "draft.trag"), 'puts("draft")\n');

    const result = buildProject({ cwd: dir });
    expect(result.settings.inputDir).toBe(src);
    expect(result.settings.outputDir).toBe(join(dir, "dist", "trag"));
    expect(result.settings.exclude).toEqual(["vendor/**", "*.test.trag", "drafts"]);
    expect(result.diagnostics).toEqual([]);
    expect(result.compiled).toEqual([
      join(dir, "dist", "trag", "index.js"),
      join(dir, "dist", "trag", "nested", "helper.js"),
    ]);
    expect(readFileSync(join(dir, "dist", "trag", "index.js"), "utf8")).toBe(
      'console.log("index");\n',
    );
    expect(readFileSync(join(dir, "dist", "trag", "nested", "helper.js"), "utf8")).toBe(
      'console.log("helper");\n',
    );
    expect(existsSync(join(src, "index.js"))).toBe(false);
    expect(existsSync(join(dir, "dist", "trag", "index.test.js"))).toBe(false);
    expect(existsSync(join(dir, "dist", "trag", "vendor", "drop.js"))).toBe(false);
    expect(existsSync(join(dir, "dist", "trag", "drafts", "draft.js"))).toBe(false);
  });

  test("lets an explicit input directory override config inputDir", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "trag.config.json"),
      JSON.stringify({ inputDir: "configured", outputDir: "out" }),
    );
    writeFile(join(dir, "configured", "ignored.trag"), 'puts("ignored")\n');
    writeFile(join(dir, "explicit", "chosen.trag"), 'puts("chosen")\n');

    const result = buildProject({ cwd: dir, inputArg: "explicit" });
    expect(result.settings.inputDir).toBe(join(dir, "explicit"));
    expect(result.compiled).toEqual([join(dir, "out", "chosen.js")]);
    expect(existsSync(join(dir, "out", "ignored.js"))).toBe(false);
  });

  test("does not recompile files inside outputDir nested under inputDir", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "trag.config.json"),
      JSON.stringify({ inputDir: "src", outputDir: "src/generated" }),
    );
    const src = join(dir, "src");
    writeFile(join(src, "app.trag"), 'puts("app")\n');
    writeFile(join(src, "generated", "old.trag"), 'puts("old")\n');

    const result = buildProject({ cwd: dir });
    expect(result.compiled).toEqual([join(src, "generated", "app.js")]);
    expect(existsSync(join(src, "generated", "old.js"))).toBe(false);
  });

  test("reports compile failures but still compiles good files", () => {
    const dir = tempDir();
    const src = join(dir, "src");
    writeFile(join(src, "bad.trag"), 'const x: int = "nope"\n');
    writeFile(join(src, "good.trag"), 'puts("ok")\n');

    const result = buildProject({ cwd: dir, inputArg: src });
    expect(result.compiled).toEqual([join(src, "good.js")]);
    expect(result.failed).toEqual([join(src, "bad.trag")]);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toContain(
      `${join(src, "bad.trag")}:1:16: error: Cannot assign value of type 'String'`,
    );
    expect(existsSync(join(src, "bad.js"))).toBe(false);
    expect(readFileSync(join(src, "good.js"), "utf8")).toBe('console.log("ok");\n');
  });

  test("validates config files and input directories", () => {
    const malformed = tempDir();
    writeFile(join(malformed, "trag.config.json"), "{ not json");
    expect(() => loadBuildConfig(malformed)).toThrow(BuildError);
    expect(() => loadBuildConfig(malformed)).toThrow("cannot parse");

    const arrayConfig = tempDir();
    writeFile(join(arrayConfig, "trag.config.json"), "[]");
    expect(() => loadBuildConfig(arrayConfig)).toThrow("expected a JSON object");

    const cases: Array<[string, string]> = [
      ['{"inputDir": 1}', "'inputDir' must be a non-empty string"],
      ['{"outputDir": ""}', "'outputDir' must be a non-empty string"],
      ['{"exclude": "vendor"}', "'exclude' must be an array of strings"],
      ['{"exclude": ["ok", 2]}', "'exclude' must be an array of strings"],
    ];
    for (const [content, message] of cases) {
      const dir = tempDir();
      writeFile(join(dir, "trag.config.json"), content);
      expect(() => loadBuildConfig(dir)).toThrow(message);
    }

    const missing = join(tempDir(), "missing");
    expect(() => buildProject({ cwd: missing })).toThrow(BuildError);
    expect(() => buildProject({ cwd: missing })).toThrow("cannot read directory");

    const fileDir = tempDir();
    const file = join(fileDir, "not-a-dir.trag");
    writeFile(file, "const x = 1\n");
    expect(() => buildProject({ cwd: fileDir, inputArg: file })).toThrow("not a directory");
  });

  test("reads package.json trag/tragscript config before trag.config.json", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "package.json"),
      JSON.stringify({
        name: "demo",
        trag: { inputDir: "app", outputDir: "public", exclude: ["drafts"] },
      }),
    );
    writeFile(
      join(dir, "trag.config.json"),
      JSON.stringify({ inputDir: "ignored" }),
    );
    writeFile(join(dir, "app", "main.trag"), 'puts("from pkg")\n');
    writeFile(join(dir, "app", "drafts", "skip.trag"), 'puts("skip")\n');

    expect(loadBuildConfig(dir)).toEqual({
      inputDir: "app",
      outputDir: "public",
      exclude: ["drafts"],
    });
    const result = buildProject({ cwd: dir });
    expect(result.settings.inputDir).toBe(join(dir, "app"));
    expect(result.compiled).toEqual([join(dir, "public", "main.js")]);
    expect(readFileSync(join(dir, "public", "main.js"), "utf8")).toBe(
      'console.log("from pkg");\n',
    );
    expect(existsSync(join(dir, "public", "drafts", "skip.js"))).toBe(false);

    const aliasDir = tempDir();
    writeFile(
      join(aliasDir, "package.json"),
      JSON.stringify({ tragscript: { inputDir: "src" } }),
    );
    writeFile(join(aliasDir, "src", "alias.trag"), 'puts("alias")\n');
    expect(loadBuildConfig(aliasDir)).toEqual({ inputDir: "src" });
    expect(buildProject({ cwd: aliasDir }).compiled).toEqual([
      join(aliasDir, "src", "alias.js"),
    ]);

    const fallbackDir = tempDir();
    writeFile(
      join(fallbackDir, "package.json"),
      JSON.stringify({ name: "no-trag-config" }),
    );
    writeFile(
      join(fallbackDir, "trag.config.json"),
      JSON.stringify({ inputDir: "fallback" }),
    );
    expect(loadBuildConfig(fallbackDir)).toEqual({ inputDir: "fallback" });

    const invalidPkg = tempDir();
    writeFile(
      join(invalidPkg, "package.json"),
      JSON.stringify({ trag: { inputDir: 42 } }),
    );
    expect(() => loadBuildConfig(invalidPkg)).toThrow("field 'trag'");
    expect(() => loadBuildConfig(invalidPkg)).toThrow("'inputDir' must be a non-empty string");
  });

  test("compiles SCSS/Sass stylesheets, strips front matter, and keeps .js valid", () => {
    const dir = tempDir();
    const src = join(dir, "src");
    const styles = "$brand: #c00;\n.card { color: $brand; .title { font-weight: bold; } }\n";
    writeFile(join(src, "theme.scss"), styles);
    writeFile(join(src, "legacy.sass"), "$c: blue\n.box\n  color: $c\n");
    writeFile(
      join(src, "page.trag"),
      "---\ntitle: Front matter\nlayout: default\n---\nputs(\"body\")\n",
    );

    const result = buildProject({ cwd: dir, inputArg: "src" });
    expect(result.diagnostics).toEqual([]);
    expect(result.compiled).toEqual([
      join(src, "legacy.css"),
      join(src, "page.js"),
      join(src, "theme.css"),
    ]);
    expect(readFileSync(join(src, "page.js"), "utf8")).toBe('console.log("body");\n');
    expect(readFileSync(join(src, "theme.css"), "utf8")).toContain("color: #c00;");
    expect(readFileSync(join(src, "theme.css"), "utf8")).toContain("font-weight: bold;");
    expect(readFileSync(join(src, "legacy.css"), "utf8")).toContain("color: blue;");

    expect(stripFrontMatter("---\ntitle: Hi\n---\n<html></html>")).toBe(
      "<html></html>",
    );
    expect(stripFrontMatter("---\n---\nbody")).toBe("body");
    expect(stripFrontMatter("<html></html>")).toBe("<html></html>");
    expect(stripFrontMatter("--- not front matter\n")).toBe("--- not front matter\n");
    expect(compileStylesheet("$x: 2px; .a { margin: $x; }", join(src, "inline.scss"))).toContain(
      "margin: 2px;",
    );
  });

  test("resolves default build settings and excludes paths/globs", () => {
    const withAssets = tempDir();
    mkdirSync(join(withAssets, "assets", "trag"), { recursive: true });
    expect(resolveBuildSettings(withAssets).inputDir).toBe(
      join(withAssets, "assets", "trag"),
    );

    const noAssets = tempDir();
    expect(resolveBuildSettings(noAssets).inputDir).toBe(noAssets);

    expect(isExcluded("vendor", ["vendor"])).toBe(true);
    expect(isExcluded("src/vendor/file.trag", ["vendor"])).toBe(true);
    expect(isExcluded("vendor2/file.trag", ["vendor"])).toBe(false);
    expect(isExcluded("vendor/file.trag", ["vendor/**"])).toBe(true);
    expect(isExcluded("vendor/", ["vendor/**"])).toBe(true);
    expect(isExcluded("a.test.trag", ["*.test.trag"])).toBe(true);
    expect(isExcluded("nested/a.test.trag", ["*.test.trag"])).toBe(false);
    expect(isExcluded("nested/a.test.trag", ["**/*.test.trag"])).toBe(true);
    expect(isExcluded("a.test.trag", ["**/*.test.trag"])).toBe(true);
    expect(isExcluded("drafts/", ["./drafts/"])).toBe(true);
  });
});
