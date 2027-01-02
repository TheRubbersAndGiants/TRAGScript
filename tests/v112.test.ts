import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/compiler.ts";
import { rewriteGraphImports } from "../src/modules.ts";

const TEMP_DIRS: string[] = [];
function makeTempDir(prefix = "trag-v112-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

async function runSource(mainSource: string, fileName = "main.trag"): Promise<any> {
  const dir = makeTempDir();
  writeFileSync(join(dir, "main.trag"), mainSource, "utf8");
  const mainJs = compile(mainSource, { fileName: join(dir, fileName), target: "es2022" }).code;
  writeFileSync(join(dir, "main.mjs"), mainJs, "utf8");
  return await import(join(dir, "main.mjs") + `?t=${Date.now()}-${Math.random()}`);
}

async function runLib(libName: string, mainSource: string): Promise<any> {
  const dir = makeTempDir();
  const libSrc = readFileSync(join(process.cwd(), "Lib", `${libName}.trag`), "utf8");
  writeFileSync(join(dir, "lib.trag"), libSrc, "utf8");
  const libJs = compile(libSrc, { fileName: join(dir, "lib.trag"), target: "es2022" }).code;
  writeFileSync(join(dir, "lib.js"), libJs, "utf8");
  writeFileSync(join(dir, "main.trag"), mainSource, "utf8");
  const mainJs = compile(mainSource, { fileName: join(dir, "main.trag"), target: "es2022" }).code;
  writeFileSync(join(dir, "main.mjs"), mainJs, "utf8");
  return await import(join(dir, "main.mjs") + `?t=${Date.now()}-${Math.random()}`);
}

describe("v1.12.0 Windows path normalization", () => {
  it("normalizes mixed-case Windows drive-letter specifiers (no ./C:\\ doubling)", () => {
    const code = 'import { foo } from "trag/aitl64";\nconsole.log(foo);\n';
    const out = rewriteGraphImports(
      code,
      [{ specifier: "trag/aitl64", targetId: "c:/Users/vince/AppData/Local/Temp/tragc-run-abc/modules/m0.mjs" }],
      "C:/Users/vince/AppData/Local/Temp/tragc-run-abc/script.mjs",
      (id) => id,
      { rewriteLibraryImports: true },
    );
    expect(out).toContain('from "./modules/m0.mjs"');
    expect(out).not.toContain("./C:");
    expect(out).not.toContain("./c:");
    expect(out).not.toContain("C:\\");
  });

  it("emits clean relative specifiers for Windows run/app module layout", () => {
    const code = 'import { x } from "trag/math";\nexport { x };\n';
    const out = rewriteGraphImports(
      code,
      [{ specifier: "trag/math", targetId: "C:\\temp\\tragc-app-1\\modules\\m0.js" }],
      "C:\\temp\\tragc-app-1\\entry.mjs",
      (id) => id,
      { rewriteLibraryImports: true },
    );
    expect(out).toContain('from "./modules/m0.js"');
    expect(out).not.toMatch(/\.\/[A-Za-z]:\\/);
  });

  it("uses file:// URL when modules are on different Windows drives", () => {
    const code = 'import { x } from "trag/math";\n';
    const out = rewriteGraphImports(
      code,
      [{ specifier: "trag/math", targetId: "D:/libs/m0.mjs" }],
      "C:/temp/run/script.mjs",
      (id) => id,
      { rewriteLibraryImports: true },
    );
    expect(out.toLowerCase()).toContain('from "file:///d:/libs/m0.mjs"');
    expect(out).not.toContain("./D:");
  });
});

describe("v1.12.0 match syntax", () => {
  it("supports default => wildcard alias", async () => {
    const mod: any = await runSource(`
export fn classify(x: int): String {
  return match x {
    1 => "one"
    2 => "two"
    default => "other"
  }
}
`);
    expect(mod.classify(1)).toBe("one");
    expect(mod.classify(2)).toBe("two");
    expect(mod.classify(9)).toBe("other");
  });

  it("supports return inside match arms (single-expression arm)", async () => {
    const mod: any = await runSource(`
export fn pick(x: int): int {
  match x {
    1 => return 10
    2 => return 20
    default => return 99
  }
  return 0
}
`);
    expect(mod.pick(1)).toBe(10);
    expect(mod.pick(2)).toBe(20);
    expect(mod.pick(5)).toBe(99);
  });

  it("supports bare return and return in block match arms", async () => {
    const mod: any = await runSource(`
var out: int = -1
export fn maybe(x: int): void {
  match x {
    0 => return
    1 => {
      out = x + 41
      return
    }
    default => {
      out = 99
      return
    }
  }
}
export fn getOut(): int { return out }
`);
    mod.maybe(0);
    expect(mod.getOut()).toBe(-1);
    mod.maybe(1);
    expect(mod.getOut()).toBe(42);
    mod.maybe(2);
    expect(mod.getOut()).toBe(99);
  });
});

describe("v1.12.0 trag/aitl64 codec", () => {
  it("packs/unpacks 64-bit registers with bit-exactness", async () => {
    const mod: any = await runLib("aitl64", `
import { packThought, unpackThought, thoughtToHex, thoughtDomain, thoughtConcept, thoughtNuance, thoughtFlags, thoughtCausalPrev, thoughtCausalNext, hasFlag, setFlag, clearFlag, AITL_FLAG_VALID, AITL_FLAG_URGENT } from "./lib.trag"

export fn run() {
  const word = packThought(0xAB, 0xCDEF, 0x12, 0x34, 0x0AAA, 0x0BBB)
  const u = unpackThought(word)
  const flagged = setFlag(packThought(1,2,3,0,0,0), AITL_FLAG_VALID | AITL_FLAG_URGENT)
  const cleared = clearFlag(flagged, AITL_FLAG_URGENT)
  return {
    hex: thoughtToHex(word),
    domain: u.domainID,
    concept: u.conceptID,
    nuance: u.nuanceID,
    flags: u.flags,
    prev: u.causalPrev,
    next: u.causalNext,
    d2: thoughtDomain(word),
    c2: thoughtConcept(word),
    n2: thoughtNuance(word),
    f2: thoughtFlags(word),
    p2: thoughtCausalPrev(word),
    x2: thoughtCausalNext(word),
    hasValid: hasFlag(flagged, AITL_FLAG_VALID),
    hasUrgent: hasFlag(flagged, AITL_FLAG_URGENT),
    clearedHasUrgent: hasFlag(cleared, AITL_FLAG_URGENT),
    clearedHasValid: hasFlag(cleared, AITL_FLAG_VALID),
  }
}
`);
    const r = mod.run();
    expect(r.hex).toBe("0xabcdef1234aaabbb");
    expect(r.domain).toBe(0xAB);
    expect(r.concept).toBe(0xCDEF);
    expect(r.nuance).toBe(0x12);
    expect(r.flags).toBe(0x34);
    expect(r.prev).toBe(0x0AAA);
    expect(r.next).toBe(0x0BBB);
    expect(r.d2).toBe(0xAB);
    expect(r.c2).toBe(0xCDEF);
    expect(r.n2).toBe(0x12);
    expect(r.f2).toBe(0x34);
    expect(r.p2).toBe(0x0AAA);
    expect(r.x2).toBe(0x0BBB);
    expect(r.hasValid).toBe(true);
    expect(r.hasUrgent).toBe(true);
    expect(r.clearedHasUrgent).toBe(false);
    expect(r.clearedHasValid).toBe(true);
  });
});

describe("v1.12.0 TRAGThoughtBus", () => {
  it("publishes, polls, and readLatest round-trips (in-memory fallback)", async () => {
    const mod: any = await runLib("aitl64", `
import { createThoughtBus, packThought, unpackThought, thoughtToHex } from "./lib.trag"

export fn run() {
  const bus = createThoughtBus(16)
  const a = packThought(1, 100, 1, 0, 0, 1)
  const b = packThought(2, 200, 2, 0, 1, 2)
  const c = packThought(3, 300, 3, 0, 2, 3)
  bus.publish(a)
  const burst = bus.publishBurst([b, c])
  const latest = bus.readLatest()
  const p1 = bus.poll()
  const p2 = bus.poll()
  const p3 = bus.poll()
  const p4 = bus.poll()
  const stats = bus.stats()
  const st = bus.stats()
  bus.close()
  return {
    burstLen: burst.length,
    latestHex: thoughtToHex(latest),
    p1: unpackThought(p1).domainID,
    p2: unpackThought(p2).domainID,
    p3: unpackThought(p3).domainID,
    p4: p4 == null,
    closed: bus.isClosed(),
    statsCount: js("st.readCursor"),
  }
}
`);
    const r = mod.run();
    expect(r.burstLen).toBe(2);
    expect(r.latestHex).toBe("0x03012c0300002003");
    expect(r.p1).toBe(1);
    expect(r.p2).toBe(2);
    expect(r.p3).toBe(3);
    expect(r.p4).toBe(true);
    expect(r.closed).toBe(true);
    expect(r.statsCount).toBe(3);
  });
});

describe("v1.12.0 examples", () => {
  it("compiles examples/aitl64_demo.trag", () => {
    const src = readFileSync(join(process.cwd(), "examples", "aitl64_demo.trag"), "utf8");
    const dir = makeTempDir();
    const libSrc = readFileSync(join(process.cwd(), "Lib", "aitl64.trag"), "utf8");
    writeFileSync(join(dir, "lib.trag"), libSrc, "utf8");
    const libJs = compile(libSrc, { fileName: join(dir, "lib.trag"), target: "es2022" }).code;
    writeFileSync(join(dir, "lib.js"), libJs, "utf8");
    const patched = src.replace('from "trag/aitl64"', 'from "./lib.trag"');
    const res = compile(patched, { fileName: join(dir, "aitl64_demo.trag"), target: "es2022" });
    expect(res.code).toContain("packThought");
    expect(res.code).toContain("createThoughtBus");
  });
});
