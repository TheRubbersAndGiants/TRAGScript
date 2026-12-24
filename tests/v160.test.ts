import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { main } from "../src/cli.ts";
import { main as lavMain } from "../src/lavender.ts";
import {
  createEmptyProject,
  packProject,
  readProjectFile,
  unpackProject,
  writeProjectFile,
  type StudioProject,
} from "../src/tgsproj.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const TEMP_DIRS: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v160-"));
  TEMP_DIRS.push(dir);
  return dir;
}

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function runCli(argv: string[], cwd = REPO_ROOT) {
  let stdout = "";
  let stderr = "";
  const exitCode = main(argv, {
    cwd,
    stdout: (text) => { stdout += text; },
    stderr: (text) => { stderr += text; },
  });
  return { exitCode, stdout, stderr };
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("v1.7.0 tragc app / exe alias", () => {
  it("shows app in help and keeps exe alias accepted", () => {
    const help = runCli(["--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("tragc app");
    expect(help.stdout).toContain("backwards-compatible alias");
    expect(help.stdout).not.toContain("studio");

    const appHelp = runCli(["app", "--help"]);
    expect(appHelp.exitCode).toBe(0);
    expect(appHelp.stdout).toContain("tragc app");

    const exeHelp = runCli(["exe", "--help"]);
    expect(exeHelp.exitCode).toBe(0);
    expect(exeHelp.stdout).toContain("tragc app");
  });

  it("builds a native executable from a .trag file via tragc app", () => {
    const dir = tempDir();
    const entry = join(dir, "hello.trag");
    const out = join(dir, "hello-app");
    writeFile(entry, 'say("hello from app")\n');

    const result = runCli(["app", entry, "-o", out], dir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Built");
    expect(existsSync(out)).toBe(true);
  });

  it("builds a native executable from a .tgsproj via the exe alias", () => {
    const dir = tempDir();
    const project = createEmptyProject("AppProj", "2d");
    project.scripts["scripts/main.trag"] = 'say("hello from tgsproj app")\n';
    const projFile = join(dir, "myapp.tgsproj");
    writeProjectFile(projFile, project);
    const out = join(dir, "myapp-out");

    const result = runCli(["exe", projFile, "-o", out], dir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("Built");
    expect(existsSync(out)).toBe(true);
  });
});

describe("v1.7.0 .tgsproj format and run", () => {
  it("packs and unpacks a .tgsproj zip project", () => {
    const project: StudioProject = {
      name: "Demo",
      mode: "2d",
      width: 960,
      height: 600,
      toolbarPosition: "top",
      version: "1.7.0",
      nodes: [
        { id: "n1", name: "Player", kind: "Box", x: 10, y: 20, z: 0, w: 100, h: 50, d: 0, rotY: 0, color: "#ff0000", text: "P", script: "scripts/player.trag", extendsScript: "scripts/base.trag" },
      ],
      scripts: {
        "scripts/main.trag": 'say("hello")\n',
        "scripts/base.trag": "fn onready() {\n}\n",
        "scripts/player.trag": "fn onupdate(dt: double) {\n  self.x = self.x + 1\n}\n",
      },
    };

    const bytes = packProject(project);
    // ZIP signature PK\x03\x04
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const round = unpackProject(bytes);
    expect(round.name).toBe("Demo");
    expect(round.mode).toBe("2d");
    expect(round.version).toBe("1.7.0");
    expect(round.nodes.length).toBe(1);
    expect(round.nodes[0]!.name).toBe("Player");
    expect(round.nodes[0]!.extendsScript).toBe("scripts/base.trag");
    expect(round.scripts["scripts/main.trag"]).toContain('say("hello")');
    expect(round.scripts["scripts/player.trag"]).toContain("onupdate");

    const dir = tempDir();
    const file = join(dir, "demo.tgsproj");
    writeProjectFile(file, project);
    const loaded = readProjectFile(file);
    expect(loaded.name).toBe("Demo");
    expect(loaded.nodes[0]!.script).toBe("scripts/player.trag");
  });

  it("runs a .tgsproj by compiling scripts/main.trag", () => {
    const dir = tempDir();
    const project = createEmptyProject("RunMe", "2d");
    project.scripts["scripts/main.trag"] = 'say("hello from tgsproj")\n';
    const file = join(dir, "runme.tgsproj");
    writeProjectFile(file, project);

    const result = runCli(["run", file], dir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("hello from tgsproj");
  });

  it("empty projects start with no nodes and a main script", () => {
    const p2 = createEmptyProject("A", "2d");
    const p3 = createEmptyProject("B", "3d");
    expect(p2.nodes).toEqual([]);
    expect(p3.nodes).toEqual([]);
    expect(p2.scripts["scripts/main.trag"]).toBeTruthy();
    expect(p3.mode).toBe("3d");
  });
});

describe("v1.7.0 .trag_modules package resolution", () => {
  it("runs a script importing a local package installed via lav add", () => {
    const dir = tempDir();
    const pkgDir = join(dir, "my-easing");
    writeFile(join(pkgDir, "index.trag"), "export fn ease(x: double): double {\n  return x * x\n}\n");
    writeFile(join(pkgDir, "trag.config.json"), JSON.stringify({ name: "my-easing", version: "0.0.1", main: "index.trag" }));

    const projectDir = join(dir, "app");
    writeFile(join(projectDir, "main.trag"), 'import { ease } from "my-easing"\nsay(String(ease(3.0)))\n');

    const lav = lavMain(["add", `file:${pkgDir}`], { cwd: projectDir, stdout: () => {}, stderr: () => {} });
    expect(lav).toBe(0);
    expect(existsSync(join(projectDir, ".trag_modules", "my-easing", "index.trag"))).toBe(true);

    const result = runCli(["run", "main.trag"], projectDir);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe("9");
  });

  it("builds a project importing a .trag_modules package with rewritten specifiers", () => {
    const dir = tempDir();
    const projectDir = join(dir, "app");
    writeFile(join(projectDir, ".trag_modules", "my-easing", "index.trag"), "export fn ease(x: double): double {\n  return x * x\n}\n");
    writeFile(join(projectDir, "main.trag"), 'import { ease } from "my-easing"\nsay(String(ease(3.0)))\n');

    const result = runCli(["build", projectDir], projectDir);
    expect(result.exitCode).toBe(0);
    const builtMain = join(projectDir, "main.js");
    expect(existsSync(builtMain)).toBe(true);
    const mainJs = readFileSync(builtMain, "utf8");
    expect(mainJs).not.toContain('from "my-easing"');
    expect(mainJs).toContain("./.trag_modules/my-easing/index.js");
    const builtDep = join(projectDir, ".trag_modules", "my-easing", "index.js");
    expect(existsSync(builtDep)).toBe(true);
  });
});
