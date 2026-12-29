import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildProject } from "../src/build.ts";
import { main } from "../src/cli.ts";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tragc-v181-"));
  tempDirs.push(dir);
  return dir;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function runCli(argv: string[], cwd?: string) {
  let stdout = "";
  let stderr = "";
  const exitCode = main(argv, {
    cwd,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { exitCode, stdout, stderr };
}

function sha256Hex(buf: Buffer | string): string {
  return createHash("sha256").update(buf).digest("hex");
}
function sha256Sri(buf: Buffer | string): string {
  return "sha256-" + createHash("sha256").update(buf).digest("base64");
}
function sha512Hex(buf: Buffer | string): string {
  return createHash("sha512").update(buf).digest("hex");
}
function sha512Sri(buf: Buffer | string): string {
  return "sha512-" + createHash("sha512").update(buf).digest("base64");
}

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("v1.8.1 build integrity manifest", () => {
  test("default tragc build does not emit trag.manifest.json", () => {
    const dir = tempDir();
    writeFile(join(dir, "trag.config.tgs"), "inputDir: src\noutputDir: dist\n");
    writeFile(join(dir, "src", "main.trag"), 'puts("hello")\n');

    const result = buildProject({ cwd: dir });
    expect(result.failed).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(existsSync(join(dir, "dist", "main.js"))).toBe(true);
    expect(existsSync(join(dir, "dist", "trag.manifest.json"))).toBe(false);
  });

  test("integrity: \"sha256\" in trag.config.tgs emits manifest with accurate hex and SRI", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "trag.config.tgs"),
      "inputDir: src\noutputDir: dist\nintegrity: \"sha256\"\n",
    );
    writeFile(join(dir, "src", "main.trag"), 'puts("hello")\n');
    writeFile(join(dir, "src", "util.trag"), "export function add(a, b) { return a + b }\n");

    const result = buildProject({ cwd: dir });
    expect(result.failed).toEqual([]);
    expect(result.diagnostics).toEqual([]);

    const manifestPath = join(dir, "dist", "trag.manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

    const mainJs = readFileSync(join(dir, "dist", "main.js"), "utf8");
    const utilJs = readFileSync(join(dir, "dist", "util.js"), "utf8");

    expect(manifest["main.js"]).toBeDefined();
    expect(manifest["main.js"].bytes).toBe(Buffer.byteLength(mainJs, "utf8"));
    expect(manifest["main.js"].hex.sha256).toBe(sha256Hex(mainJs));
    expect(manifest["main.js"].sri).toBe(sha256Sri(mainJs));

    expect(manifest["util.js"]).toBeDefined();
    expect(manifest["util.js"].bytes).toBe(Buffer.byteLength(utilJs, "utf8"));
    expect(manifest["util.js"].hex.sha256).toBe(sha256Hex(utilJs));
    expect(manifest["util.js"].sri).toBe(sha256Sri(utilJs));
  });

  test("integrity: \"sha512\" in trag.config.tgs emits valid sha512 SRI", () => {
    const dir = tempDir();
    writeFile(
      join(dir, "trag.config.tgs"),
      "inputDir: src\noutputDir: dist\nintegrity: \"sha512\"\n",
    );
    writeFile(join(dir, "src", "main.trag"), 'puts("sha512")\n');

    const result = buildProject({ cwd: dir });
    expect(result.failed).toEqual([]);

    const manifest = JSON.parse(readFileSync(join(dir, "dist", "trag.manifest.json"), "utf8"));
    const mainJs = readFileSync(join(dir, "dist", "main.js"), "utf8");
    expect(manifest["main.js"].hex.sha512).toBe(sha512Hex(mainJs));
    expect(manifest["main.js"].sri).toBe(sha512Sri(mainJs));
    expect(manifest["main.js"].hex.sha256).toBeUndefined();
  });

  test('integrity: ["sha256", "sha512"] emits combined SRI string', () => {
    const dir = tempDir();
    writeFile(
      join(dir, "trag.config.tgs"),
      'inputDir: src\noutputDir: dist\nintegrity: ["sha256", "sha512"]\n',
    );
    writeFile(join(dir, "src", "main.trag"), 'puts("multi")\n');

    const result = buildProject({ cwd: dir });
    expect(result.failed).toEqual([]);

    const manifest = JSON.parse(readFileSync(join(dir, "dist", "trag.manifest.json"), "utf8"));
    const mainJs = readFileSync(join(dir, "dist", "main.js"), "utf8");
    expect(manifest["main.js"].hex.sha256).toBe(sha256Hex(mainJs));
    expect(manifest["main.js"].hex.sha512).toBe(sha512Hex(mainJs));
    expect(manifest["main.js"].sri).toBe(`${sha256Sri(mainJs)} ${sha512Sri(mainJs)}`);
  });

  test("CLI --integrity sha256 emits trag.manifest.json", () => {
    const dir = tempDir();
    writeFile(join(dir, "trag.config.tgs"), "inputDir: src\noutputDir: dist\n");
    writeFile(join(dir, "src", "main.trag"), 'puts("cli")\n');

    const res = runCli(["build", "--integrity", "sha256"], dir);
    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe("");

    const manifestPath = join(dir, "dist", "trag.manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const mainJs = readFileSync(join(dir, "dist", "main.js"), "utf8");
    expect(manifest["main.js"].hex.sha256).toBe(sha256Hex(mainJs));
    expect(manifest["main.js"].sri).toBe(sha256Sri(mainJs));
  });

  test("CLI --integrity sha256,sha512 emits combined manifest", () => {
    const dir = tempDir();
    writeFile(join(dir, "trag.config.tgs"), "inputDir: src\noutputDir: dist\n");
    writeFile(join(dir, "src", "main.trag"), 'puts("cli-multi")\n');

    const res = runCli(["build", "--integrity", "sha256,sha512"], dir);
    expect(res.exitCode).toBe(0);
    const manifest = JSON.parse(readFileSync(join(dir, "dist", "trag.manifest.json"), "utf8"));
    const mainJs = readFileSync(join(dir, "dist", "main.js"), "utf8");
    expect(manifest["main.js"].sri).toBe(`${sha256Sri(mainJs)} ${sha512Sri(mainJs)}`);
  });

  test("manifest includes css outputs too", () => {
    const dir = tempDir();
    writeFile(join(dir, "trag.config.tgs"), "inputDir: src\noutputDir: dist\nintegrity: \"sha256\"\n");
    writeFile(join(dir, "src", "style.scss"), "$c: red;\nbody { color: $c; }\n");
    writeFile(join(dir, "src", "main.trag"), 'puts("x")\n');

    const result = buildProject({ cwd: dir });
    expect(result.failed).toEqual([]);
    const manifest = JSON.parse(readFileSync(join(dir, "dist", "trag.manifest.json"), "utf8"));
    expect(manifest["style.css"]).toBeDefined();
    const css = readFileSync(join(dir, "dist", "style.css"), "utf8");
    expect(manifest["style.css"].sri).toBe(sha256Sri(css));
    expect(manifest["style.css"].bytes).toBe(Buffer.byteLength(css, "utf8"));
  });
});

describe("v1.8.1 sourceMap config/flag", () => {
  test("sourceMap: false in trag.config.tgs omits sourceMappingURL comment in build output", () => {
    const dir = tempDir();
    writeFile(join(dir, "trag.config.tgs"), "inputDir: src\noutputDir: dist\nsourceMap: false\n");
    writeFile(join(dir, "src", "main.trag"), 'puts("no map")\n');

    const result = buildProject({ cwd: dir });
    expect(result.failed).toEqual([]);
    const js = readFileSync(join(dir, "dist", "main.js"), "utf8");
    expect(js).not.toContain("sourceMappingURL");
    expect(existsSync(join(dir, "dist", "main.js.map"))).toBe(false);
  });

  test("--no-sourcemap on tragc build omits sourceMappingURL comment", () => {
    const dir = tempDir();
    writeFile(join(dir, "trag.config.tgs"), "inputDir: src\noutputDir: dist\n");
    writeFile(join(dir, "src", "main.trag"), 'puts("no map cli")\n');

    const res = runCli(["build", "--no-sourcemap"], dir);
    expect(res.exitCode).toBe(0);
    const js = readFileSync(join(dir, "dist", "main.js"), "utf8");
    expect(js).not.toContain("sourceMappingURL");
    expect(existsSync(join(dir, "dist", "main.js.map"))).toBe(false);
  });

  test("--no-sourcemap on tragc <file> omits inline sourceMappingURL comment", () => {
    const dir = tempDir();
    const input = join(dir, "hello.trag");
    writeFile(input, 'puts("hi")\n');

    const res = runCli(["--no-sourcemap", input], dir);
    expect(res.exitCode).toBe(0);
    const out = join(dir, "hello.js");
    expect(existsSync(out)).toBe(true);
    const js = readFileSync(out, "utf8");
    expect(js).not.toContain("sourceMappingURL");
    expect(existsSync(out + ".map")).toBe(false);
  });

  test("sourceMap: false in trag.config.tgs omits sourceMappingURL for single-file compile", () => {
    const dir = tempDir();
    writeFile(join(dir, "trag.config.tgs"), "sourceMap: false\n");
    const input = join(dir, "hello.trag");
    writeFile(input, 'puts("hi")\n');

    const res = runCli([input], dir);
    expect(res.exitCode).toBe(0);
    const js = readFileSync(join(dir, "hello.js"), "utf8");
    expect(js).not.toContain("sourceMappingURL");
    expect(existsSync(join(dir, "hello.js.map"))).toBe(false);
  });

  test("sourceMap defaults to true for build (emits .map and sourceMappingURL)", () => {
    const dir = tempDir();
    writeFile(join(dir, "trag.config.tgs"), "inputDir: src\noutputDir: dist\n");
    writeFile(join(dir, "src", "main.trag"), 'puts("mapped")\n');

    const result = buildProject({ cwd: dir });
    expect(result.failed).toEqual([]);
    const js = readFileSync(join(dir, "dist", "main.js"), "utf8");
    expect(js).toContain("//# sourceMappingURL=main.js.map");
    expect(existsSync(join(dir, "dist", "main.js.map"))).toBe(true);
    const map = JSON.parse(readFileSync(join(dir, "dist", "main.js.map"), "utf8"));
    expect(map.version).toBe(3);
  });
});
