import { afterAll, describe, expect, it, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { compile } from "../src/compiler.ts";
import { main as lavMain } from "../src/lavender.ts";

const TEMP_DIRS: string[] = [];

function makeTempDir(prefix = "trag-v185-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}

function runLav(argv: string[], cwd: string) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = lavMain(argv, {
    cwd,
    stdout: (t: string) => stdout.push(t),
    stderr: (t: string) => stderr.push(t),
  });
  return { code, stdout: stdout.join(""), stderr: stderr.join("") };
}

async function runTragSource(source: string): Promise<{ result: any; logs: string[] }> {
  const dir = makeTempDir("trag-run-");
  const entry = join(dir, "main.trag");
  writeFileSync(entry, source, "utf8");
  const compiled = compile(source, { fileName: entry, target: "es2022" });
  const modules = compiled.modules ?? [];
  const entryId = compiled.entryId ?? entry;

  // write all modules as .mjs with rewritten imports
  const idToOut = new Map<string, string>();
  for (const m of modules) {
    const out = join(dir, "mods", (m.id.replace(/[^A-Za-z0-9_.-]/g, "_")) + ".mjs");
    idToOut.set(m.id, out);
  }
  // entry
  const entryOut = join(dir, "main.mjs");
  idToOut.set(entryId, entryOut);

  for (const m of modules) {
    const out = idToOut.get(m.id)!;
    mkdirSync(dirname(out), { recursive: true });
    let code = m.code;
    // rewrite relative imports? embedded/builtin modules come as ids like "trag/synth" (no file path) maybe
    // For embedded stdlib, the module id may be the resolved lib path; imports in code remain as "trag/synth".
    // We need to map import specifiers to the output files.
    // Simple approach: replace import from "trag/synth" etc by path to the module file.
    for (const imp of m.imports as any[]) {
      const targetId = (imp as any).resolved ?? (imp as any).targetId;
      const targetOut = idToOut.get(targetId);
      if (targetOut) {
        const { relative } = await import("node:path");
        let rp = relative(dirname(out), targetOut).replace(/\\/g, "/");
        if (!rp.startsWith(".")) rp = "./" + rp;
        code = code.replaceAll(`"${imp.specifier}"`, `"${rp}"`);
        code = code.replaceAll(`'${imp.specifier}'`, `"${rp}"`);
      }
    }
    writeFileSync(out, code, "utf8");
  }

  // also ensure entry was written (if not in modules list)
  if (!modules.find(m => m.id === entryId)) {
    mkdirSync(dirname(entryOut), { recursive: true });
    let code = compiled.code;
    writeFileSync(entryOut, code, "utf8");
  } else {
    // entry module already written above
  }

  const logs: string[] = [];
  const origLog = console.log;
  console.log = (...args: any[]) => logs.push(args.map(String).join(" "));
  try {
    (globalThis as any).__result = undefined;
    await import(entryOut + "?t=" + Date.now() + Math.random());
    return { result: (globalThis as any).__result, logs };
  } finally {
    console.log = origLog;
  }
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("v1.8.5 lav init", () => {
  it("scaffolds .tgs by default", () => {
    const dir = makeTempDir();
    const r = runLav(["init"], dir);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "trag.config.tgs"))).toBe(true);
    expect(existsSync(join(dir, "src", "main.tgs"))).toBe(true);
    expect(existsSync(join(dir, "trag.config.json"))).toBe(false);
    expect(existsSync(join(dir, "src", "main.trag"))).toBe(false);
    const cfg = readFileSync(join(dir, "trag.config.tgs"), "utf8");
    expect(cfg).toContain('inputDir: "src"');
  });

  it("scaffolds legacy json + .trag with --json", () => {
    const dir = makeTempDir();
    const r = runLav(["init", "--json"], dir);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "trag.config.json"))).toBe(true);
    expect(existsSync(join(dir, "src", "main.trag"))).toBe(true);
    expect(existsSync(join(dir, "trag.config.tgs"))).toBe(false);
    const config = JSON.parse(readFileSync(join(dir, "trag.config.json"), "utf8"));
    expect(config.inputDir).toBe("src");
    expect(config.outputDir).toBe("dist");
  });

  it("scaffolds web defaults and --json web", () => {
    const dir = makeTempDir();
    const r = runLav(["init", "--web"], dir);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, "index.html"))).toBe(true);
    expect(existsSync(join(dir, "assets", "trag", "app.tgs"))).toBe(true);
    const html = readFileSync(join(dir, "index.html"), "utf8");
    expect(html).toContain('src="./assets/trag/app.js"');

    const dir2 = makeTempDir();
    const r2 = runLav(["init", "--web", "--json"], dir2);
    expect(r2.code).toBe(0);
    expect(existsSync(join(dir2, "assets", "trag", "app.trag"))).toBe(true);
    expect(existsSync(join(dir2, "trag.config.json"))).toBe(true);
  });
});

describe("v1.8.5 trag/synth", () => {
  test("noteToFreq and parseScore", async () => {
    const { result } = await runTragSource(`
      import { noteToFreq, parseScore, DEMO_ARPEGGIO } from "trag/synth"
      export function run(): dynamic {
        const a4 = noteToFreq("A4")
        const csharp5 = noteToFreq("C#5")
        const bb3 = noteToFreq("Bb3")
        const rest = noteToFreq("R")
        const dash = noteToFreq("-")
        const notes = parseScore("A4 C5:2 R:1 E5", 4)
        return {
          a4: a4,
          csharp5: csharp5,
          bb3: bb3,
          rest: rest,
          dash: dash,
          count: notes.length,
          n0: notes[0].note,
          f0: notes[0].freq,
          b0: notes[0].beats,
          n1: notes[1].note,
          b1: notes[1].beats,
          n2: notes[2].note,
          b2: notes[2].beats,
          n3: notes[3].note,
          demoLen: DEMO_ARPEGGIO.length
        }
      }
      var g: dynamic = globalThis
      g.__result = run()
    `);

    expect(Math.abs(result.a4 - 440)).toBeLessThan(0.001);
    expect(Math.abs(result.csharp5 - 554.365)).toBeLessThan(0.1);
    expect(Math.abs(result.bb3 - 233.082)).toBeLessThan(0.1);
    expect(result.rest).toBe(0);
    expect(result.dash).toBe(0);
    expect(result.count).toBe(4);
    expect(result.n0).toBe("A4");
    expect(Math.abs(result.f0 - 440)).toBeLessThan(0.001);
    expect(result.b0).toBe(1);
    expect(result.n1).toBe("C5");
    expect(result.b1).toBe(2);
    expect(result.n2).toBe("R");
    expect(result.b2).toBe(1);
    expect(result.n3).toBe("E5");
    expect(result.demoLen > 10).toBe(true);
  });

  test("renderWav produces valid RIFF/WAVE PCM bytes and DEMO_ARPEGGIO works", async () => {
    const { result } = await runTragSource(`
      import { renderWav, DEMO_ARPEGGIO } from "trag/synth"
      export function run(): dynamic {
        const wav = renderWav("C4:1 R:1 D4:1", { bpm: 120, sampleRate: 8000, waveform: "square", volume: 0.5 })
        const demo = renderWav(DEMO_ARPEGGIO, { bpm: 160, sampleRate: 8000, waveform: "square", volume: 0.4 })
        return { wav: wav, demo: demo }
      }
      var g: dynamic = globalThis
      g.__result = run()
    `);

    const wav: Uint8Array = result.wav;
    const demo: Uint8Array = result.demo;

    expect(wav).toBeInstanceOf(Uint8Array);
    expect(wav.length).toBeGreaterThan(44);
    // RIFF header
    expect(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)).toBe("RIFF");
    expect(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)).toBe("WAVE");
    expect(String.fromCharCode(wav[12]!, wav[13]!, wav[14]!, wav[15]!)).toBe("fmt ");
    expect(String.fromCharCode(wav[36]!, wav[37]!, wav[38]!, wav[39]!)).toBe("data");

    // 16-bit mono PCM
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(view.getUint16(20, true)).toBe(1); // PCM format
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(8000); // sample rate
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    const dataSize = view.getUint32(40, true);
    expect(dataSize).toBe(wav.length - 44);

    // has non-zero samples (not silence)
    let nonZero = 0;
    for (let i = 44; i < wav.length; i += 2) {
      const s = view.getInt16(i, true);
      if (s !== 0) nonZero++;
    }
    expect(nonZero).toBeGreaterThan(10);

    // demo also valid
    expect(demo).toBeInstanceOf(Uint8Array);
    expect(String.fromCharCode(demo[0]!, demo[1]!, demo[2]!, demo[3]!)).toBe("RIFF");
    expect(String.fromCharCode(demo[8]!, demo[9]!, demo[10]!, demo[11]!)).toBe("WAVE");
    expect(demo.length).toBeGreaterThan(44);
  });

  test("playChiptune returns graceful fallback without AudioContext", async () => {
    const { result } = await runTragSource(`
      import { playChiptune } from "trag/synth"
      export function run(): dynamic {
        const r = playChiptune("C4 E4 G4", { bpm: 120 })
        // stop CLI playback handle immediately if returned (avoid lingering audio in tests)
        if (r != null && typeof r.stop === "function") {
          try { r.stop() } catch (e) { /* ignore */ }
        }
        return r
      }
      var g: dynamic = globalThis
      g.__result = run()
    `);

    // In Bun test env there is usually no AudioContext.
    // Browser path fallback: { ok: false, reason: ... }
    // CLI fallback: handle { ok: true, playing: ..., stop() } or null when no audio player binary is installed.
    if (result === null) {
      expect(result).toBeNull();
    } else {
      expect(typeof result).toBe("object");
      expect(typeof result.ok).toBe("boolean");
      if (!result.ok) {
        expect(String(result.reason).length).toBeGreaterThan(0);
      }
    }
  });
});

describe("v1.8.5 BITWISE_XOR_HINT", () => {
  test("warns on integer ^ and ^=", () => {
    const res = compile(`
      function main(): void {
        var a = 3 ^ 6
        var x = 3
        x ^= 6
        puts(a)
        puts(x)
      }
      main()
    `, { fileName: "main.trag", target: "es2022" });

    const codes = (res.warnings as any[]).map((w) => w.code);
    const messages = (res.warnings as any[]).map((w) => w.message);
    expect(codes.filter((c) => c === "BITWISE_XOR_HINT").length).toBeGreaterThanOrEqual(2);
    expect(messages.some((m) => m.includes("bitwise XOR") && m.includes("**"))).toBe(true);

    // still compiles and runs as XOR
    const logs: string[] = [];
    const orig = console.log;
    console.log = (...args: any[]) => logs.push(args.map(String).join(" "));
    try {
      new Function(res.code)();
    } finally {
      console.log = orig;
    }
    expect(logs).toEqual(["5", "5"]);
  });
});
