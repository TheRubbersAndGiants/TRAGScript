import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile, transpile } from "../src/compiler.ts";
import { main } from "../src/cli.ts";

const CLI_PATH = resolve(import.meta.dir, "../src/cli.ts");
const TEMP_DIRS: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v060-"));
  TEMP_DIRS.push(dir);
  return dir;
}

async function run(source: string): Promise<any> {
  const js = transpile(source, { fileName: "test.trag" });
  const dir = makeTempDir();
  const file = join(dir, "mod.mjs");
  writeFileSync(file, js, "utf8");
  return await import(file + `?t=${Date.now()}-${Math.random()}`);
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("v0.6.0 natural operators and syntax", () => {
  it("supports is / is not / isnt / gains / loses", () => {
    const js = transpile(`
      var hp: int = 10
      var score: int = 0
      if (hp is 10) { score gains 5 }
      if (hp is not 0) { score gains 1 }
      if (hp isnt 0) { score gains 1 }
      hp loses 3
      trace(score)
      trace(hp)
    `, { fileName: "ops.trag" });
    expect(js).toContain("===");
    expect(js).toContain("!==");
    expect(js).toContain("score = (((score + 5)) | 0);");
    expect(js).toContain("hp = (((hp - 3)) | 0);");
  });

  it("keeps is/gains/loses usable as property names", () => {
    const js = transpile(`
      const obj = { is: 1, gains: 2, loses: 3 }
      trace(obj.is)
      trace(obj.gains)
      trace(obj.loses)
    `, { fileName: "props.trag" });
    expect(js).toContain("obj.is");
    expect(js).toContain("obj.gains");
  });

  it("supports logic gates and bitwise word operators", () => {
    const js = transpile(`
      const a: bool = true
      const b: bool = false
      trace(a xor b)
      trace(a nand b)
      trace(a nor b)
      trace(a xnor b)
      var x: int = 0xFF
      var y: int = 0b1010_0001
      var z: int = 0o755
      trace(x bitand y)
      trace(x bitor y)
      trace(x bitxor y)
      trace(bitnot y)
      trace(y shl 1)
      trace(y shr 1)
      trace(y ushr 1)
    `, { fileName: "gates.trag" });
    expect(js).toContain("Boolean");
    expect(js).toContain("!==");
    expect(js).toContain("&");
    expect(js).toContain("|");
    expect(js).toContain("^");
    expect(js).toContain("~");
    expect(js).toContain("<<");
    expect(js).toContain(">>>");
  });

  it("supports parenthesis-free for, unless, guard, and compound conditions", () => {
    const js = transpile(`
      var total: int = 0
      for i in 0..3 {
        total gains i
      }
      unless false {
        total gains 1
      }
      fn check(x: int): int {
        guard x > 0 else {
          return 0
        }
        return x
      }
      if (true) and (true) {
        total gains 1
      }
      while (false) or (false) {
        total gains 100
      }
      trace(total)
      trace(check(5))
    `, { fileName: "flow.trag" });
    expect(js).toContain("for");
    expect(js).toContain("if (!(");
    expect(js).toContain("return 0");
  });

  it("supports truthy or/and, array +, ??= and ||=", () => {
    const js = transpile(`
      const a = null or "fallback"
      const b = "left" and "right"
      const xs = [1, 2] + [3]
      var c = null
      c ??= "ok"
      var d = ""
      d ||= "yes"
      trace(a)
      trace(b)
      trace(xs.length)
      trace(c)
      trace(d)
    `, { fileName: "truthy.trag" });
    expect(js).toContain("||");
    expect(js).toContain("&&");
    expect(js).toContain("??=");
    expect(js).toContain("||=");
  });

  it("supports ? function names and List/type aliases", () => {
    const js = transpile(`
      type Score = int
      fn blocked?(x: int): bool {
        return x is 0
      }
      const nums: List<int> = [1, 2, 3]
      trace(blocked?(0))
      trace(nums.length)
    `, { fileName: "alias.trag" });
    expect(js).toContain("function blocked_q");
    expect(js).toContain("nums.length");
  });

  it("supports new member-chain callee", () => {
    const js = transpile(`
      jscode {
        globalThis.THREE = { Scene: class Scene { constructor() { this.ok = true; } } };
      }
      const scene = new THREE.Scene()
      trace(scene.ok)
    `, { fileName: "new.trag" });
    expect(js).toContain("new THREE.Scene()");
  });
});

describe("v0.6.0 builtins and QoL", () => {
  it("supports base encoding helpers and toBase/fromBase", async () => {
    const mod: any = await run(`
      export const h = hex("hi")
      export const b64 = base64("hi")
      export const b64u = base64url("hi")
      export const b32 = base32("hi")
      export const b58 = base58("hi")
      export const n = (255).toBase(16)
      export const back = ("ff").fromBase(16)
    `);
    expect(mod.h).toBe("6869");
    expect(mod.b64).toBe("aGk=");
    expect(mod.b64u).toBe("aGk");
    expect(typeof mod.b32).toBe("string");
    expect(typeof mod.b58).toBe("string");
    expect(mod.n).toBe("ff");
    expect(mod.back).toBe(255);
  });

  it("supports sha256/sha512 and emits sha1 warning", async () => {
    const result = compile(`const a = sha1("abc")\nconst b = sha256("abc")\ntrace(a)\ntrace(b)`, { fileName: "hash.trag" });
    expect(result.warnings.some((w: any) => w.code === "INSECURE_CRYPTO")).toBe(true);
    expect(result.code).toContain("await");
    const mod: any = await import(`data:text/javascript,${encodeURIComponent(result.code)}`);
    expect(typeof mod).toBe("object");
  });

  it("supports aesEncrypt/aesDecrypt round trip", async () => {
    const mod: any = await run(`
      export async fn roundTrip(): String {
        const cipher = aesEncrypt("secret", "pass")
        const plain = aesDecrypt(cipher, "pass")
        return plain
      }
      export const value = await roundTrip()
    `);
    expect(mod.value).toBe("secret");
  });

  it("supports multiline strings, duration literals, spread, pipe, dbg/pp, and helpers", async () => {
    const mod: any = await run(`
      export const msg = """ 
        hello
          world
      """
      export const ms = 500ms
      export const s = 2s
      fn add1(x: int): int { return x + 1 }
      export const piped = 5 |> add1
      export const arr = [1, 2, 3]
      export const last = arr[-1]
      export const more = [...arr, 4]
      export const obj = { x: 1, y: 2 }
      export const obj2 = { ...obj, y: 3 }
      export const sum = [1,2,3].sum
      export const words = "a b  c".words.length
      export const lines = "a\\nb".lines.length
    `);
    expect(mod.msg.includes("hello")).toBe(true);
    expect(mod.ms).toBe(0.5);
    expect(mod.s).toBe(2);
    expect(mod.piped).toBe(6);
    expect(mod.last).toBe(3);
    expect(mod.more.length).toBe(4);
    expect(mod.obj2.y).toBe(3);
  });
});

describe("v0.6.0 Rust/OOP features", () => {
  it("supports enum, match, struct, impl, Option/Result basics", async () => {
    const mod: any = await run(`
      enum State { Idle, Moving(x: int, y: int) }
      struct Point { x: int, y: int }
      impl Point { fn sum(): int { return this.x + this.y } }

      export fn describe(s): String {
        if (s.tag is "Idle") { return "idle" }
        return "moving"
      }

      export const p = new Point(2, 3)
      export const pSum = p.sum()
      export const s1 = describe(State.Idle)
      export const s2 = describe(State.Moving(1, 2))
      export const maybe = Some(5)
      export const ok = Ok(7)
    `);
    expect(mod.pSum).toBe(5);
    expect(mod.s1).toBe("idle");
    expect(mod.s2).toBe("moving");
    expect(mod.maybe.__tag).toBe("Some");
    expect(mod.ok.__tag).toBe("Ok");
  });

  it("supports interface/implements/get/set/defer/times/generics-ish parsing", async () => {
    const js = transpile(`
      interface Named { fn name(): String }
      class Person implements Named {
        private var _name: String = "x"
        get name(): String { return this._name }
        set name(v: String) { this._name = v }
        fn name(): String { return this._name }
      }
      fn id<T>(x: T): T { return x }
      var n: int = 0
      defer { trace("done") }
      3.times { n gains 1 }
      trace(n)
    `, { fileName: "oop.trag" });
    expect(js).toContain("class Person");
    expect(js).toContain("get name()");
    expect(js).toContain("set name(");
    expect(js).toContain("try");
    expect(js).toContain("finally");
  });
});

describe("v0.6.0 CLI and sourcemap", () => {
  it("reports version 1.11.1 and emits sourcemap", () => {
    const dir = makeTempDir();
    const input = join(dir, "hello.trag");
    const out = join(dir, "hello.js");
    writeFileSync(input, "trace(\"hi\")\n", "utf8");
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = main(["--version"], { stdout: (t) => stdout.push(t), stderr: (t) => stderr.push(t), cwd: dir });
    expect(code).toBe(0);
    expect(stdout.join("")).toContain("1.11.1");

    const code2 = main([input, "-o", out, "--sourcemap"], { stdout: (t) => stdout.push(t), stderr: (t) => stderr.push(t), cwd: dir });
    expect(code2).toBe(0);
    expect(readFileSync(out, "utf8")).toContain("sourceMappingURL=");
    expect(readFileSync(out + ".map", "utf8")).toContain("\"version\":3");
  });
});
