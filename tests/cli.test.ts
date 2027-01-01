import { afterAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.ts";

const REPO_ROOT = join(import.meta.dir, "..");
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "tragc-test-"));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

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

function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (predicate()) {
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        reject(new Error("Timed out waiting for condition"));
      } else {
        setTimeout(check, 25);
      }
    };
    check();
  });
}

describe("tragc CLI", () => {
  test("compiles to a default .js file next to the input", () => {
    const dir = tempDir();
    const input = join(dir, "hello.trag");
    writeFileSync(input, 'puts("hi")\n');

    const result = runCli([input]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");

    const output = join(dir, "hello.js");
    expect(existsSync(output)).toBe(true);
    expect(readFileSync(output, "utf8")).toBe('console.log("hi");\n');
  });

  test("supports -o/--output and creates parent directories", () => {
    const dir = tempDir();
    const input = join(dir, "hello.trag");
    writeFileSync(input, "const x = 1\nputs(x)\n");

    const shortOut = join(dir, "nested", "out.js");
    const shortResult = runCli([input, "-o", shortOut]);
    expect(shortResult.exitCode).toBe(0);
    expect(readFileSync(shortOut, "utf8")).toBe("const x = 1;\nconsole.log(x);\n");

    const longOut = join(dir, "other", "deep", "out.js");
    const longResult = runCli([input, "--output", longOut]);
    expect(longResult.exitCode).toBe(0);
    expect(readFileSync(longOut, "utf8")).toBe("const x = 1;\nconsole.log(x);\n");
  });

  test("--stdout prints generated JavaScript and writes no file", () => {
    const dir = tempDir();
    const input = join(dir, "hello.trag");
    writeFileSync(input, 'trace("hi")\n');

    const result = runCli([input, "--stdout"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('console.log("hi");\n');
    expect(result.stderr).toBe("");
    expect(existsSync(join(dir, "hello.js"))).toBe(false);
  });

  test("--check type-checks without emitting output", () => {
    const dir = tempDir();
    const input = join(dir, "ok.trag");
    writeFileSync(input, "const x: int = 1\n");

    const ok = runCli([input, "--check"]);
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout).toBe("");
    expect(ok.stderr).toBe("");
    expect(existsSync(join(dir, "ok.js"))).toBe(false);

    const badInput = join(dir, "bad.trag");
    writeFileSync(badInput, 'const x: int = "nope"\n');
    const bad = runCli([badInput, "--check"]);
    expect(bad.exitCode).toBe(1);
    expect(bad.stdout).toBe("");
    expect(bad.stderr).toContain(
      `${badInput}:1:16: error: Cannot assign value of type 'String' to 'x' of type 'int'`,
    );
    expect(existsSync(join(dir, "bad.js"))).toBe(false);
  });

  test("reports type diagnostics with file, line, column and exits 1", () => {
    const dir = tempDir();
    const input = join(dir, "errors.trag");
    writeFileSync(input, 'const a: int = "x"\nconst b: bool = 1\n');

    const result = runCli([input]);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    const lines = result.stderr.trim().split("\n");
    // Each diagnostic keeps its `file:line:column: error:` header first,
    // followed by the offending source line and a caret pointer.
    expect(lines).toHaveLength(6);
    expect(lines[0]).toBe(
      `${input}:1:16: error: Cannot assign value of type 'String' to 'a' of type 'int'`,
    );
    expect(lines[1]).toBe('const a: int = "x"');
    expect(lines[2]).toBe("               ^");
    expect(lines[3]).toBe(
      `${input}:2:17: error: Cannot assign value of type 'int' to 'b' of type 'bool'`,
    );
    expect(lines[4]).toBe('const b: bool = 1');
    expect(lines[5]).toBe("                ^");
    expect(existsSync(join(dir, "errors.js"))).toBe(false);
  });

  test("reports parse and lex errors with locations", () => {
    const dir = tempDir();
    const parseInput = join(dir, "parse.trag");
    writeFileSync(parseInput, "var a = 1 var b = 2\n");
    const parseResult = runCli([parseInput]);
    expect(parseResult.exitCode).toBe(1);
    expect(parseResult.stderr).toContain(
      `${parseInput}:1:11: error: Expected ';' or a line break after statement, but found 'var'`,
    );

    const lexInput = join(dir, "lex.trag");
    writeFileSync(lexInput, 'const s = "unterminated\n');
    const lexResult = runCli([lexInput]);
    expect(lexResult.exitCode).toBe(1);
    expect(lexResult.stderr).toMatch(
      new RegExp(`${lexInput.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}:1:11: error: Unterminated string literal`),
    );
  });

  test("reports CLI usage errors", () => {
    expect(runCli([]).exitCode).toBe(1);
    expect(runCli([]).stderr).toContain("missing input file");

    expect(runCli(["--bogus"]).exitCode).toBe(1);
    expect(runCli(["--bogus"]).stderr).toContain("unknown option '--bogus'");

    expect(runCli(["a.trag", "-o"]).exitCode).toBe(1);
    expect(runCli(["a.trag", "-o"]).stderr).toContain("requires a file path");

    expect(runCli(["a.trag", "b.trag"]).exitCode).toBe(1);
    expect(runCli(["a.trag", "b.trag"]).stderr).toContain("multiple input files");

    expect(runCli(["a.trag", "--stdout", "-o", "out.js"]).exitCode).toBe(1);
    expect(runCli(["a.trag", "--stdout", "-o", "out.js"]).stderr).toContain(
      "'--stdout' cannot be combined with '-o/--output'",
    );

    expect(runCli(["a.trag", "--check", "--stdout"]).exitCode).toBe(1);
    expect(runCli(["a.trag", "--check", "--stdout"]).stderr).toContain(
      "'--check' cannot be combined",
    );

    expect(runCli(["a.trag", "--check", "-o", "out.js"]).exitCode).toBe(1);
    expect(runCli(["a.trag", "--check", "-o", "out.js"]).stderr).toContain(
      "'--check' cannot be combined",
    );
  });

  test("reports unreadable input files", () => {
    const dir = tempDir();
    const missing = join(dir, "missing.trag");
    const result = runCli([missing]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(`tragc: cannot read '${missing}'`);
  });

  test("handles --help and --version", () => {
    const help = runCli(["--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("Usage: tragc <input.tgs|input.trag|input.tragscript> [options]");
    expect(runCli(["-h"]).exitCode).toBe(0);

    const version = runCli(["--version"]);
    expect(version.exitCode).toBe(0);
    expect(version.stdout).toMatch(/^tragc \d+\.\d+\.\d+\n$/);
    expect(runCli(["-V"]).stdout).toBe(version.stdout);
  });

  test("end-to-end: compiles and runs examples/hello.trag", () => {
    const dir = tempDir();
    const input = join(REPO_ROOT, "examples", "hello.trag");
    const output = join(dir, "hello.js");

    const compileResult = spawnSync(
      "bun",
      ["run", join(REPO_ROOT, "src", "cli.ts"), input, "-o", output],
      { encoding: "utf8" },
    );
    expect(compileResult.status).toBe(0);
    expect(compileResult.stderr).toBe("");

    const generated = readFileSync(output, "utf8");
    expect(generated).toContain("class BaseItem {");
    expect(generated).toContain("class SpecialItem extends BaseItem {");
    expect(generated).toContain('const items = [new BaseItem("Foo"), new SpecialItem("Bar", 3)];');
    expect(generated).toContain("const doubled = numbers.map(n => n * 2);");
    expect(generated).toContain("const filtered = doubled.filter(n => n >= 10);");
    expect(generated).toContain("console.log(item.describe());");
    expect(generated).toContain("user.score += 2;");
    expect(generated).toContain('console.log(`Filtered total: ${total}`);');

    const runResult = spawnSync("bun", [output], { encoding: "utf8" });
    expect(runResult.status).toBe(0);
    expect(runResult.stdout).toBe(
      [
        "Foo has value 10",
        "Special Bar adds 3 and Bar has value 12",
        "value 6",
        "value 16",
        "value 24",
        "value 10",
        "Alice (Editor): 2",
        "Done!",
        "Filtered total: 53",
        "",
      ].join("\n"),
    );
    expect(runResult.stderr).toBe("");
  });

  test("end-to-end: --stdout works from the command line", () => {
    const dir = tempDir();
    const input = join(dir, "cli.trag");
    writeFileSync(input, 'const n = 2\nputs("n = #{n}")\n');

    const result = spawnSync(
      "bun",
      ["run", join(REPO_ROOT, "src", "cli.ts"), input, "--stdout"],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('const n = 2;\nconsole.log(`n = ${n}`);\n');
    expect(result.stderr).toBe("");
  });

  test("build command compiles default assets/trag, config projects, and explicit dirs", () => {
    const defaultProject = tempDir();
    const assets = join(defaultProject, "assets", "trag");
    mkdirSync(join(assets, "nested"), { recursive: true });
    writeFileSync(join(assets, "app.trag"), 'puts("app")\n');
    writeFileSync(join(assets, "nested", "part.trag"), 'puts("part")\n');

    const defaultResult = runCli(["build"], defaultProject);
    expect(defaultResult).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    expect(readFileSync(join(assets, "app.js"), "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n")).toBe('console.log("app");\n');
    expect(readFileSync(join(assets, "nested", "part.js"), "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n")).toBe(
      'console.log("part");\n',
    );

    const configured = tempDir();
    mkdirSync(join(configured, "src", "vendor"), { recursive: true });
    writeFileSync(
      join(configured, "trag.config.json"),
      JSON.stringify({
        inputDir: "src",
        outputDir: "public/trag",
        exclude: ["vendor"],
      }),
    );
    writeFileSync(join(configured, "src", "index.trag"), 'puts("index")\n');
    writeFileSync(join(configured, "src", "vendor", "skip.trag"), 'puts("skip")\n');

    const configuredResult = runCli(["build"], configured);
    expect(configuredResult).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    expect(readFileSync(join(configured, "public", "trag", "index.js"), "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n")).toBe(
      'console.log("index");\n',
    );
    expect(existsSync(join(configured, "public", "trag", "vendor", "skip.js"))).toBe(false);

    const explicit = tempDir();
    mkdirSync(join(explicit, "scripts"), { recursive: true });
    writeFileSync(join(explicit, "scripts", "run.trag"), 'puts("run")\n');
    const explicitResult = runCli(["build", "scripts"], explicit);
    expect(explicitResult).toEqual({ exitCode: 0, stdout: "", stderr: "" });
    expect(readFileSync(join(explicit, "scripts", "run.js"), "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n")).toBe(
      'console.log("run");\n',
    );
  });

  test("build command reports diagnostics, config errors, and usage errors", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "good.trag"), 'puts("good")\n');
    writeFileSync(join(dir, "src", "bad.trag"), 'const x: int = "nope"\n');

    const diagnostics = runCli(["build", "src"], dir);
    expect(diagnostics.exitCode).toBe(1);
    expect(diagnostics.stdout).toBe("");
    expect(diagnostics.stderr).toContain(
      `${join(dir, "src", "bad.trag")}:1:16: error: Cannot assign value of type 'String'`,
    );
    expect(readFileSync(join(dir, "src", "good.js"), "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n")).toBe('console.log("good");\n');
    expect(existsSync(join(dir, "src", "bad.js"))).toBe(false);

    const missing = runCli(["build", "missing"], dir);
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("tragc: cannot read directory");
    expect(missing.stderr).toContain("missing");

    const badConfig = tempDir();
    writeFileSync(join(badConfig, "trag.config.json"), "{ invalid");
    const configResult = runCli(["build"], badConfig);
    expect(configResult.exitCode).toBe(1);
    expect(configResult.stderr).toContain("tragc: cannot parse");

    const unknown = runCli(["build", "--bogus"], dir);
    expect(unknown.exitCode).toBe(1);
    expect(unknown.stderr).toContain("unknown option '--bogus'");

    const help = runCli(["build", "--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("tragc build [dir]");
    expect(help.stdout).toContain("tragc serve [dir] [--port <number>]");
    expect(help.stdout).toContain("tragc run <file.trag|file.tragscript|project.tgsproj>");
  });

  test(
    "serve compiles sources, serves static files, strips front matter, and rebuilds",
    async () => {
      const dir = tempDir();
      const src = join(dir, "src");
      mkdirSync(src, { recursive: true });
      const source = join(src, "app.trag");
      const output = join(src, "app.js");
      writeFileSync(source, 'puts("first")\n');
      writeFileSync(join(src, "style.scss"), "$c: crimson;\nbody { color: $c; }\n");
      writeFileSync(
        join(src, "index.html"),
        "---\ntitle: Demo\n---\n<!doctype html><html><body><h1>Hi</h1><script type=\"module\" src=\"/app.js\"></script></body></html>\n",
      );

      const child = spawn(
        "bun",
        ["run", join(REPO_ROOT, "src", "cli.ts"), "serve", "src", "--port", "0"],
        { cwd: dir, stdio: ["ignore", "pipe", "pipe"] },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });

      try {
        await waitFor(() => stdout.includes("tragc: serving"));
        const portMatch = /http:\/\/localhost:(\d+)/.exec(stdout);
        expect(portMatch).not.toBeNull();
        const port = Number(portMatch![1]);
        await waitFor(() => existsSync(output));
        expect(readFileSync(output, "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n")).toBe('console.log("first");\n');
        expect(readFileSync(join(src, "style.css"), "utf8")).toContain(
          "color: crimson;",
        );

        const page = await fetch(`http://localhost:${port}/`);
        const html = await page.text();
        expect(page.status).toBe(200);
        expect(html.startsWith("---")).toBe(false);
        expect(html).not.toContain("title: Demo");
        expect(html).toContain("<!doctype html>");
        expect(html).toContain("/__tragc/reload");
        expect(html).toContain("EventSource");

        const appResponse = await fetch(`http://localhost:${port}/app.js`);
        expect((await appResponse.text()).replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n")).toBe('console.log("first");\n');

        const missing = await fetch(`http://localhost:${port}/nope.txt`);
        expect(missing.status).toBe(404);

        await new Promise((resolve) => setTimeout(resolve, 100));
        writeFileSync(source, 'puts("second")\n');
        await waitFor(
          () =>
            existsSync(output) &&
            readFileSync(output, "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n") === 'console.log("second");\n',
        );
        await waitFor(() => stdout.includes("tragc: rebuilt 2 file(s)"));
        expect(stderr).toBe("");
      } finally {
        child.kill("SIGTERM");
        await new Promise<void>((resolve) => {
          if (child.exitCode !== null) {
            resolve();
            return;
          }
          child.once("exit", () => resolve());
        });
      }
    },
    15000,
  );

  test("end-to-end: compiles examples/website.trag with DOM and Ruby helpers", () => {
    const dir = tempDir();
    const input = join(REPO_ROOT, "examples", "website.trag");
    const output = join(dir, "website.js");
    const result = spawnSync(
      "bun",
      ["run", join(REPO_ROOT, "src", "cli.ts"), input, "-o", output],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");

    const generated = readFileSync(output, "utf8");
    expect(generated).toContain('document.getElementById("app")');
    expect(generated).toContain("event.preventDefault();");
    expect(generated).toContain("pressed = event.key.toLowerCase();");
    expect(generated).toContain("labels.join(");
    expect(generated).toContain("shortcut.key.toUpperCase()");
    expect(generated).toContain(".includes(");
  });

  test("package metadata exposes the built tragc CLI under Bun and Node.js", () => {
    const pkg = JSON.parse(
      readFileSync(join(REPO_ROOT, "package.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(pkg.name).toBe("tragscript");
    expect(pkg.version).toBe("1.10.0");
    expect(pkg.bin).toEqual({
      tragc: "./dist/cli.js",
      lav: "./dist/lavender.js",
      lavender: "./dist/lavender.js",
    });
    expect(pkg.files).toEqual(["dist", "Lib", "syntaxes", "editors", "README.md", "LICENSE"]);
    expect((pkg.scripts as Record<string, string>).build).toBe(
      "bun build src/cli.ts src/lavender.ts --outdir dist --target node",
    );
    expect((pkg.scripts as Record<string, string>).prepublishOnly).toBe(
      "bun test && bun run build",
    );
    expect(existsSync(join(REPO_ROOT, "LICENSE"))).toBe(true);

    const build = spawnSync("bun", ["run", "build"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(build.status).toBe(0);

    const cli = join(REPO_ROOT, "dist", "cli.js");
    expect(readFileSync(cli, "utf8").startsWith("#!/usr/bin/env node\n")).toBe(true);

    const viaBun = spawnSync("bun", [cli, "--version"], { encoding: "utf8" });
    expect(viaBun.status).toBe(0);
    expect(viaBun.stdout).toBe("tragc 1.10.0\n");

    const nodeAvailable =
      spawnSync("node", ["--version"], { encoding: "utf8" }).status === 0;
    if (nodeAvailable) {
      const viaNode = spawnSync("node", [cli, "--version"], { encoding: "utf8" });
      expect(viaNode.status).toBe(0);
      expect(viaNode.stdout).toBe("tragc 1.10.0\n");

      const dir = tempDir();
      writeFileSync(join(dir, "app.trag"), 'puts("bundled")\n');
      const built = spawnSync("node", [cli, "build", dir], { encoding: "utf8" });
      expect(built.status).toBe(0);
      expect(readFileSync(join(dir, "app.js"), "utf8").replace(/\n\/\/# sourceMappingURL=.*\n?$/, "\n")).toBe(
        'console.log("bundled");\n',
      );
    }
  });
});
