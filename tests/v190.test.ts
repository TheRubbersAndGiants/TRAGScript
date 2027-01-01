import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { dirname, join, relative } from "node:path";
import { compile } from "../src/compiler.ts";
import { formatSource } from "../src/fmt.ts";
import { makeTempFilePath, readFileWithMtime, writeFileSafe, FileWriteConflictError } from "../src/fs-safe.ts";

const TEMP_DIRS: string[] = [];

function makeTempDir(prefix = "trag-v190-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

async function runSource(source: string, filename = "main.trag"): Promise<any> {
  const res: any = compile(source, { fileName: filename, target: "es2022" });
  const dir = makeTempDir("trag-run-");
  const mods: Array<{ id: string; code: string; imports: any[] }> | undefined = res.modules;
  const entryId: string = res.entryId ?? filename;
  const all = mods ?? [{ id: entryId, code: res.code, imports: [] }];
  const idToOut = new Map<string, string>();

  for (const m of all) {
    const safe = m.id.replace(/[^A-Za-z0-9_.-]/g, "_") + ".mjs";
    idToOut.set(m.id, join(dir, safe));
  }

  for (const m of all) {
    let code = m.code;
    for (const imp of m.imports ?? []) {
      const targetId = imp.resolved ?? imp.targetId ?? imp.id ?? imp.path ?? imp.source;
      const targetOut = targetId ? idToOut.get(targetId) : undefined;
      if (targetOut) {
        let rel = relative(dirname(idToOut.get(m.id)!), targetOut).replace(/\\/g, "/");
        if (!rel.startsWith(".")) rel = "./" + rel;
        code = code.replaceAll(`"${imp.specifier}"`, `"${rel}"`);
        code = code.replaceAll(`'${imp.specifier}'`, `'${rel}'`);
      }
    }
    mkdirSync(dirname(idToOut.get(m.id)!), { recursive: true });
    writeFileSync(idToOut.get(m.id)!, code, "utf8");
  }

  const entryOut = idToOut.get(entryId)!;
  return await import(entryOut + `?t=${Date.now()}-${Math.random()}`);
}

afterAll(() => {
  for (const dir of TEMP_DIRS) {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

describe("v1.10.0 .short compiler helper", () => {
  it("formats numeric property access with __trag_short", () => {
    const src = `
      export function demo(): String {
        const a = (1500).short
        const b = (1.5e27).short
        return a + "|" + b
      }
    `;
    const res: any = compile(src, { fileName: "short.trag", target: "es2022" });
    expect(res.code).toContain("__trag_short");
    expect(res.code).not.toContain("1500.short");
  });

  it("supports .short() and .short(decimals) calls", async () => {
    const mod: any = await runSource(`
      export function vals(): dynamic {
        return {
          a: (1500).short,
          b: (1500).short(),
          c: (1500).short(2),
          d: (1234567).short(1),
          e: (0).short,
          f: (999).short,
          g: (1.5e27).short,
          h: (-4200).short
        }
      }
    `, "shorts.trag");
    const v = mod.vals();
    expect(v.a).toBe("1.5K");
    expect(v.b).toBe("1.5K");
    expect(v.c).toBe("1.5K");
    expect(v.d).toBe("1.2M");
    expect(v.e).toBe("0");
    expect(v.f).toBe("999");
    expect(v.g).toBe("1.5Oc");
    expect(v.h).toBe("-4.2K");
  });

  it("supports .short on bigint and dynamic values", async () => {
    const mod: any = await runSource(`
      export function vals(): dynamic {
        const x: dynamic = 1500000000
        const bi: dynamic = BigInt("12345678901234567890")
        return {
          dyn: x.short,
          bigi: bi.short,
          bigi2: bi.short(3)
        }
      }
    `, "short-bigint.trag");
    const v = mod.vals();
    expect(v.dyn).toBe("1.5B");
    expect(typeof v.bigi).toBe("string");
    expect(v.bigi.endsWith("Qi") || v.bigi.includes("e")).toBe(true);
    expect(v.bigi2.endsWith("Qi") || v.bigi2.includes("e")).toBe(true);
  });
});

describe("v1.10.0 trag/bignum", () => {
  it("formats with shortNumber and supports big()", async () => {
    const mod: any = await runSource(`
      import { big, shortNumber } from "trag/bignum"
      export function vals(): dynamic {
        const a = big(1500)
        const b = big("1.5e27")
        const c = big(1000000000)
        const d = big("90071992547409930000")
        return {
          a: a.short(),
          a2: a.short(2),
          b: b.short(),
          b2: b.short(2),
          c: shortNumber(c, 2),
          d: d.toString(),
          k: shortNumber(1500, 2),
          oc: shortNumber(1.5e27, 2),
          small: shortNumber(0.5, 2),
          zero: shortNumber(0, 2)
        }
      }
    `, "bignum-basic.trag");
    const v = mod.vals();
    expect(v.a).toBe("1.5K");
    expect(v.a2).toBe("1.5K");
    expect(v.b).toBe("1.5Oc");
    expect(v.b2).toBe("1.5Oc");
    expect(v.c).toBe("1B");
    expect(typeof v.d).toBe("string");
    expect(v.k).toBe("1.5K");
    expect(v.oc).toBe("1.5Oc");
    expect(v.small).toBe("0.5");
    expect(v.zero).toBe("0");
  });

  it("supports arithmetic and comparisons", async () => {
    const mod: any = await runSource(`
      import { big } from "trag/bignum"
      export function vals(): dynamic {
        const a = big(1500)
        const b = big(2)
        const c = a.mul(b)
        const d = c.add(big("1.5e27"))
        const e = big("1000").pow(3) // 1e9
        return {
          c: c.short(),
          d: d.short(),
          e: e.short(),
          cmp: a.cmp(1500),
          gt: big("2e9").gt(big("1e9")),
          eq: big("1.00e3").eq(big(1000)),
          div: big(3000).div(3).short()
        }
      }
    `, "bignum-ops.trag");
    const v = mod.vals();
    expect(v.c).toBe("3K");
    expect(v.d).toBe("1.5Oc");
    expect(v.e).toBe("1B");
    expect(v.cmp).toBe(0);
    expect(v.gt).toBe(true);
    expect(v.eq).toBe(true);
    expect(v.div).toBe("1K");
  });

  it("falls back to scientific notation past centillion", async () => {
    const mod: any = await runSource(`
      import { big, shortNumber } from "trag/bignum"
      export function vals(): dynamic {
        return {
          big: big("1.5e75").short(2),
          raw: shortNumber(1.23e308, 2)
        }
      }
    `, "bignum-sci.trag");
    const v = mod.vals();
    expect(v.big).toContain("e75");
    expect(v.big.startsWith("1.5")).toBe(true);
    expect(v.raw).toContain("e308");
  });
});

describe("v1.10.0 trag/save", () => {
  it("stores, loads, removes, clears and lists keys", async () => {
    const oldHome = process.env.HOME;
    const oldProj = process.env.TRAGSCRIPT_PROJECT;
    const home = makeTempDir("trag-save-home-");
    process.env.HOME = home;
    process.env.TRAGSCRIPT_PROJECT = "tragtest_save_basic";
    try {
      const mod: any = await runSource(`
        import { store, load, remove, clear, keys } from "trag/save"
        export function run(): dynamic {
          clear("slot1")
          store("coins", 123, "slot1")
          store("name", "Vince", "slot1")
          store("big", BigInt("9007199254740993"), "slot1")
          const a = load("coins", 0, "slot1")
          const b = load("name", "", "slot1")
          const c = load("missing", "default", "slot1")
          const bigv = load("big", BigInt("0"), "slot1")
          const k = keys("slot1")
          const removed = remove("name", "slot1")
          const k2 = keys("slot1")
          clear("slot1")
          const k3 = keys("slot1")
          return { a, b, c, bigType: typeof bigv, bigOk: bigv == BigInt("9007199254740993"), k: k, removed, k2: k2, k3 }
        }
      `, "save-basic.trag");
      const v = mod.run();
      expect(v.a).toBe(123);
      expect(v.b).toBe("Vince");
      expect(v.c).toBe("default");
      expect(v.bigType).toBe("bigint");
      expect(v.bigOk).toBe(true);
      expect([...v.k].sort()).toEqual(["big", "coins", "name"]);
      expect(v.removed).toBe(true);
      expect([...v.k2].sort()).toEqual(["big", "coins"]);
      expect(v.k3).toEqual([]);
    } finally {
      if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
      if (oldProj === undefined) delete process.env.TRAGSCRIPT_PROJECT; else process.env.TRAGSCRIPT_PROJECT = oldProj;
    }
  });

  it("persists to disk and detects external conflicts", async () => {
    const oldHome = process.env.HOME;
    const oldProj = process.env.TRAGSCRIPT_PROJECT;
    const home = makeTempDir("trag-save-home-");
    process.env.HOME = home;
    process.env.TRAGSCRIPT_PROJECT = "tragtest_save_conflict";
    try {
      const mod: any = await runSource(`
        import { store, load } from "trag/save"
        export function writeInitial(): dynamic {
          store("x", 1, "s1")
          return load("x", 0, "s1")
        }
        export function writeAgain(): dynamic {
          store("x", 2, "s1")
          return load("x", 0, "s1")
        }
      `, "save-conflict.trag");
      expect(mod.writeInitial()).toBe(1);

      const saveFile = join(home, ".tragscript", "saves", "tragtest_save_conflict", "s1.json");
      expect(statSync(saveFile).isFile()).toBe(true);
      const raw = readFileSync(saveFile, "utf8");
      expect(raw).toContain("\"x\"");

      // External modification should trigger conflict on next write.
      writeFileSync(saveFile, JSON.stringify({ x: 999, external: true }, null, 2) + "\n", "utf8");
      expect(() => mod.writeAgain()).toThrow(/conflict/i);

      // Reload by reading after conflict: a fresh module load would be needed for real recovery,
      // but the conflict error is the key safety guarantee.
    } finally {
      if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
      if (oldProj === undefined) delete process.env.TRAGSCRIPT_PROJECT; else process.env.TRAGSCRIPT_PROJECT = oldProj;
    }
  });

  it("exposes save namespace object for import { save } from 'trag/save'", async () => {
    const oldHome = process.env.HOME;
    const oldProj = process.env.TRAGSCRIPT_PROJECT;
    const home = makeTempDir("trag-save-home-");
    process.env.HOME = home;
    process.env.TRAGSCRIPT_PROJECT = "tragtest_save_ns";
    try {
      const mod: any = await runSource(`
        import { save } from "trag/save"
        export function run(): dynamic {
          save.clear("ns")
          save.store("v", 42, "ns")
          return save.load("v", 0, "ns")
        }
      `, "save-ns.trag");
      expect(mod.run()).toBe(42);
    } finally {
      if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
      if (oldProj === undefined) delete process.env.TRAGSCRIPT_PROJECT; else process.env.TRAGSCRIPT_PROJECT = oldProj;
    }
  });
});

describe("v1.10.0 safe atomic file writes", () => {
  it("writes atomically and creates parent dirs", () => {
    const dir = makeTempDir("trag-safe-");
    const file = join(dir, "nested", "out.txt");
    writeFileSafe(file, "hello\n");
    expect(readFileSync(file, "utf8")).toBe("hello\n");
    // overwrite
    writeFileSafe(file, "world\n");
    expect(readFileSync(file, "utf8")).toBe("world\n");
  });

  it("detects mtime conflicts when expectedMtimeMs is provided", async () => {
    const dir = makeTempDir("trag-safe-");
    const file = join(dir, "file.txt");
    writeFileSync(file, "old\n", "utf8");
    const { content, mtimeMs } = readFileWithMtime(file);
    expect(content).toBe("old\n");

    // external modification
    await new Promise((r) => setTimeout(r, 20));
    writeFileSync(file, "external\n", "utf8");

    expect(() => writeFileSafe(file, "mine\n", mtimeMs)).toThrow(FileWriteConflictError);
    expect(readFileSync(file, "utf8")).toBe("external\n");
  });

  it("allows write when mtime matches", async () => {
    const dir = makeTempDir("trag-safe-");
    const file = join(dir, "file.txt");
    writeFileSync(file, "old\n", "utf8");
    const { mtimeMs } = readFileWithMtime(file);
    writeFileSafe(file, "new\n", mtimeMs);
    expect(readFileSync(file, "utf8")).toBe("new\n");
  });

  it("formats with fmt then safe-writes source (integration smoke)", () => {
    const dir = makeTempDir("trag-safe-fmt-");
    const file = join(dir, "main.trag");
    writeFileSync(file, "export function main():void{const x=1\nreturn}\n", "utf8");
    const { content, mtimeMs } = readFileWithMtime(file);
    const formatted = formatSource(content);
    expect(formatted).not.toBe(content);
    writeFileSafe(file, formatted, mtimeMs);
    expect(readFileSync(file, "utf8")).toBe(formatted);
  });

  it("builds win32 temp sibling path without leaking drive or backslashes into filename", () => {
    const win = path.win32;
    const target = "C:\\Users\\vince\\project\\nested\\out.txt";
    const tmp = makeTempFilePath(target, win);

    // Must be a sibling in the same directory.
    expect(win.dirname(tmp)).toBe("C:\\Users\\vince\\project\\nested");
    expect(win.dirname(tmp)).toBe(win.dirname(target));

    // The temp filename itself must not contain drive letters or path separators.
    const base = win.basename(tmp);
    expect(base.includes(":")).toBe(false);
    expect(base.includes("\\")).toBe(false);
    expect(base.includes("/")).toBe(false);

    // Must include the original basename and look like a temp file.
    expect(base.endsWith("-out.txt")).toBe(true);
    expect(base.startsWith(".tmp-")).toBe(true);

    // Full path should be the dir joined with that safe basename.
    expect(tmp).toBe(win.join(win.dirname(target), base));
  });

  it("builds posix temp sibling path using basename only", () => {
    const posix = path.posix;
    const target = "/home/vince/project/nested/out.txt";
    const tmp = makeTempFilePath(target, posix);
    expect(posix.dirname(tmp)).toBe("/home/vince/project/nested");
    const base = posix.basename(tmp);
    expect(base.includes("/")).toBe(false);
    expect(base.endsWith("-out.txt")).toBe(true);
    expect(base.startsWith(".tmp-")).toBe(true);
  });
});
