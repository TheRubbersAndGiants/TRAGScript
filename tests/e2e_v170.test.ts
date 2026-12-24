import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createEmptyProject, writeProjectFile } from "../src/tgsproj.ts";

function sh(cmd: string, cwd = process.cwd()) {
  const r = Bun.spawnSync({ cmd: ["bash", "-lc", cmd], cwd, stdout: "pipe", stderr: "pipe", env: process.env });
  return {
    code: r.exitCode,
    stdout: new TextDecoder().decode(r.stdout),
    stderr: new TextDecoder().decode(r.stderr),
  };
}

describe("v1.7.0 e2e", () => {
  it("runs mini app with env, db, http helpers, destructuring, rest params, enum match", () => {
    const dir = mkdtempSync(join(tmpdir(), "trag-e2e170-app-"));
    try {
      writeFileSync(join(dir, ".env"), "APP_NAME=trag170\n# comment\nPORT=3999\n");
      writeFileSync(join(dir, "app.trag"), `
import { loadEnv } from "trag/env"
import { openDb } from "trag/db"
import { serve, sendJson, readBody } from "trag/http"

enum Mode { Read, Write }

function sum(...nums: int[]): int {
  var total: int = 0
  for (n of nums) { total = total + n }
  return total
}

async function main() {
  const loaded = loadEnv(".env")
  const db = openDb(":memory:")
  db.exec("create table items(id integer primary key, name text)")
  db.run("insert into items(name) values(?)", ["hello"])
  const row = db.get("select name from items where id = ?", [1])
  const { name } = row
  const mode = Mode.Read
  const label = match mode {
    case Read => "read"
    case Write => "write"
  }

  const server = serve(0, async fn(req: dynamic, res: dynamic) {
    const body = await readBody(req)
    sendJson(res, { ok: true, name: name, body: body, label: label, total: sum(1, 2, 3), loaded: loaded })
  })

  await js("new Promise((resolve) => server.listening ? resolve(0) : server.once('listening', () => resolve(0)))")
  const port = js("server.address().port")
  const resp = await fetch("http://127.0.0.1:" + String(port) + "/", { method: "POST", body: "ping" })
  const text = await resp.text()
  js("console.log(text)")
  server.close()
  db.close()
}

main()
`);
      const r = sh(`bun run ${JSON.stringify(resolve(process.cwd(), "src/cli.ts"))} run ${JSON.stringify(join(dir, "app.trag"))}`, dir);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain('"ok":true');
      expect(r.stdout).toContain('"name":"hello"');
      expect(r.stdout).toContain('"body":"ping"');
      expect(r.stdout).toContain('"label":"read"');
      expect(r.stdout).toContain('"total":6');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs concurrent channels, parallel/race, nullable narrowing, classes and errors", () => {
    const dir = mkdtempSync(join(tmpdir(), "trag-e2e170-chan-"));
    try {
      writeFileSync(join(dir, "chan.trag"), `
import { createChannel, parallel, race } from "trag/channel"

class Box {
  var value: int = 0
  constructor(v: int) { this.value = v }
  fn get(): int { return this.value }
}

function maybe(flag: bool): Box? {
  if (flag) { return new Box(7) }
  return null
}

async function main() {
  const ch = createChannel(1)
  const producer = async fn() {
    await ch.send(42)
    ch.close()
    return "sent"
  }
  const consumer = async fn() {
    const msg = await ch.receive()
    return msg
  }
  const results = await parallel([producer(), consumer()])
  js("console.log(JSON.stringify(results))")

  const fast = await race([
    (async fn() { return "fast" })(),
    (async fn() { return "slow" })()
  ])
  js("console.log(fast)")

  const b = maybe(true)
  if (b != null) {
    js("console.log(b.get())")
  }

  try {
    throw "boom"
  } catch (e) {
    js("console.log('caught:' + String(e))")
  }
}

main()
`);
      const r = sh(`bun run ${JSON.stringify(resolve(process.cwd(), "src/cli.ts"))} run ${JSON.stringify(join(dir, "chan.trag"))}`, dir);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain('"sent"');
      expect(r.stdout).toContain('"ok":true');
      expect(r.stdout).toContain("fast");
      expect(r.stdout).toContain("7");
      expect(r.stdout).toContain("caught:boom");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports -e, piped repl persistent state, .tgsproj run, and app --embed from another cwd", () => {
    const dir = mkdtempSync(join(tmpdir(), "trag-e2e170-cli-"));
    try {
      // -e
      const evalRes = sh(`bun run ${JSON.stringify(resolve(process.cwd(), "src/cli.ts"))} -e 'puts(6 * 7)'`, process.cwd());
      expect(evalRes.code).toBe(0);
      expect(evalRes.stdout.trim()).toBe("42");

      // piped repl persistent state
      const replScript = join(dir, "input.txt");
      writeFileSync(replScript, "var x = 10\nx + 5\n.exit\n");
      const repl = sh(`cat ${JSON.stringify(replScript)} | bun run ${JSON.stringify(resolve(process.cwd(), "src/cli.ts"))} repl`, process.cwd());
      expect(repl.code).toBe(0);
      expect(repl.stdout).toContain("15");

      // .tgsproj run (default main prints Hello, TRAGScript!)
      const projPath = join(dir, "demo.tgsproj");
      const project = createEmptyProject("demo", "2d");
      project.scripts["scripts/main.trag"] = 'puts("Hello, TRAGScript!")\n';
      writeProjectFile(projPath, project);
      const projRun = sh(`bun run ${JSON.stringify(resolve(process.cwd(), "src/cli.ts"))} run ${JSON.stringify(projPath)}`, dir);
      expect(projRun.code).toBe(0);
      expect(projRun.stdout).toContain("Hello, TRAGScript!");

      // tragc app --embed from another cwd
      const appDir = join(dir, "app");
      mkdirSync(appDir, { recursive: true });
      writeFileSync(join(appDir, "config.txt"), "embedded-secret");
      writeFileSync(join(appDir, "main.trag"), [
        "async fn main() {",
        "  const files = js(\"((typeof Bun !== 'undefined' && Bun.embeddedFiles) ? Array.from(Bun.embeddedFiles) : [])\")",
        "  const f = js(\"files.find((x) => String(x.name || '').includes('config.txt'))\")",
        "  if (f) {",
        "    const txt = await js(\"f.text()\")",
        "    js(\"console.log(String(txt))\")",
        "  } else {",
        "    js(\"console.log('NO_EMBED')\")",
        "  }",
        "}",
        "await main()",
        ""
      ].join("\n"));
      const otherCwd = mkdtempSync(join(tmpdir(), "trag-e2e170-other-"));
      try {
        const outBin = join(appDir, "demo-app");
        const build = sh(`bun run ${JSON.stringify(resolve(process.cwd(), "src/cli.ts"))} app ${JSON.stringify(join(appDir, "main.trag"))} -o ${JSON.stringify(outBin)} --embed ${JSON.stringify(join(appDir, "config.txt"))}`, otherCwd);
        expect(build.code).toBe(0);
        expect(existsSync(outBin)).toBe(true);
        const run = sh(JSON.stringify(outBin), otherCwd);
        expect(run.code).toBe(0);
        expect(run.stdout).toContain("embedded-secret");
      } finally {
        rmSync(otherCwd, { recursive: true, force: true });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
