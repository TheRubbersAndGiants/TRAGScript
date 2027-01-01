import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { compile } from "../src/compiler.ts";

const TEMP_DIRS: string[] = [];

function makeTempDir(prefix = "trag-v186-"): string {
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
    writeFileSync(idToOut.get(m.id)!, code, "utf8");
  }

  const entryOut = idToOut.get(entryId) ?? idToOut.get(all[all.length - 1]!.id)!;
  return await import(entryOut + "?t=" + Date.now() + "_" + Math.random());
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("v1.10.0 typed arrays / DataView", () => {
  it("compiles and runs pure TRAGScript typed arrays + DataView without jscode", async () => {
    const mod: any = await runSource(`
      export function run(): dynamic {
        const buf: Uint8Array = new Uint8Array(8)
        buf[0] = 82
        buf[1] = 73
        buf[2] = 70
        buf[3] = 70
        const view: DataView = new DataView(buf.buffer)
        view.setUint32(4, 0x12345678, true)
        const got = view.getUint32(4, true)

        const i16: Int16Array = new Int16Array(3)
        i16[0] = -1234
        i16[1] = 32767
        i16[2] = -32768

        const f32: Float32Array = new Float32Array(2)
        f32[0] = 1.5
        f32[1] = -2.25

        // numeric indexing read/write + length + buffer + set/subarray/slice
        const src: Uint8Array = new Uint8Array(4)
        src[0] = 10
        src[1] = 20
        src[2] = 30
        src[3] = 40
        const dst: Uint8Array = new Uint8Array(4)
        dst.set(src)
        const subArr: Uint8Array = dst.subarray(1, 3)
        const sl: Uint8Array = dst.slice(2, 4)

        return {
          riff: String.fromCharCode(buf[0], buf[1], buf[2], buf[3]),
          got: got,
          bufLen: buf.length,
          i16_0: i16[0],
          i16_1: i16[1],
          i16_2: i16[2],
          i16Len: i16.length,
          f32_0: f32[0],
          f32_1: f32[1],
          f32Len: f32.length,
          hasBuffer: buf.buffer != null,
          dst2: dst[2],
          subLen: subArr.length,
          sub0: subArr[0],
          sub1: subArr[1],
          slLen: sl.length,
          sl0: sl[0],
          sl1: sl[1],
        }
      }
    `);

    expect(typeof mod.run).toBe("function");
    const r = mod.run();
    expect(r.riff).toBe("RIFF");
    expect(r.got).toBe(0x12345678);
    expect(r.bufLen).toBe(8);
    expect(r.i16_0).toBe(-1234);
    expect(r.i16_1).toBe(32767);
    expect(r.i16_2).toBe(-32768);
    expect(r.i16Len).toBe(3);
    expect(r.f32_0).toBeCloseTo(1.5);
    expect(r.f32_1).toBeCloseTo(-2.25);
    expect(r.f32Len).toBe(2);
    expect(r.hasBuffer).toBe(true);
    expect(r.dst2).toBe(30);
    expect(r.subLen).toBe(2);
    expect(r.sub0).toBe(20);
    expect(r.sub1).toBe(30);
    expect(r.slLen).toBe(2);
    expect(r.sl0).toBe(30);
    expect(r.sl1).toBe(40);
  });
});

describe("v1.10.0 polyglot # safety", () => {
  it('preserves "G#5" inside a jscode block (not truncated as # comment)', () => {
    const res: any = compile(`
      function note(): string {
        jscode {
          const n = "G#5";
          return n;
        }
        return "";
      }
      export function run(): string { return note() }
    `, { fileName: "t.trag", target: "es2022" });

    expect(res.code).toContain('G#5');
    expect(res.code).not.toContain('G"'); // would indicate truncation
    // and it should run
  });

  it('preserves "G#5" inside jscode at runtime', async () => {
    const mod: any = await runSource(`
      function note(): string {
        jscode {
          const n = "G#5";
          return n;
        }
        return "";
      }
      export function run(): string { return note() }
    `);
    expect(mod.run()).toBe("G#5");
  });
});

describe("v1.10.0 trag/synth renderKeygenWav + parseScore fractions", () => {
  it('parseScore("C5/16 E5/8") parses fraction durations accurately', async () => {
    const mod: any = await runSource(`
      import { parseScore } from "trag/synth"
      export function run(): dynamic {
        const notes = parseScore("C5/16 E5/8 G5/4 R/8")
        return notes.map((n) => ({ note: n.note, beats: n.beats, freq: n.freq }))
      }
    `);
    const notes = mod.run();
    expect(notes.length).toBe(4);
    expect(notes[0].note).toBe("C5");
    expect(notes[0].beats).toBeCloseTo(0.25, 8);
    expect(notes[1].note).toBe("E5");
    expect(notes[1].beats).toBeCloseTo(0.5, 8);
    expect(notes[2].note).toBe("G5");
    expect(notes[2].beats).toBeCloseTo(1.0, 8);
    expect(notes[3].note).toBe("R");
    expect(notes[3].beats).toBeCloseTo(0.5, 8);
    // frequencies should be positive for notes
    expect(notes[0].freq).toBeGreaterThan(0);
    expect(notes[1].freq).toBeGreaterThan(notes[0].freq);
  });

  it("renderKeygenWav() produces a valid stereo 16-bit PCM WAV with non-silent samples", async () => {
    const mod: any = await runSource(`
      import { renderKeygenWav } from "trag/synth"
      export function run(): dynamic {
        const wav = renderKeygenWav(150.0, 22050)
        // basic header checks
        const riff = String.fromCharCode(wav[0], wav[1], wav[2], wav[3])
        const wave = String.fromCharCode(wav[8], wav[9], wav[10], wav[11])
        const fmt  = String.fromCharCode(wav[12], wav[13], wav[14], wav[15])
        const data = String.fromCharCode(wav[36], wav[37], wav[38], wav[39])
        const view = new DataView(wav.buffer)
        const channels = view.getUint16(22, true)
        const sampleRate = view.getUint32(24, true)
        const bits = view.getUint16(34, true)
        const dataSize = view.getUint32(40, true)

        // scan for non-silent samples
        var nonSilent = 0
        var i = 44
        while (i + 1 < wav.length) {
          const lo = wav[i]
          const hi = wav[i + 1]
          var s = (hi << 8) | lo
          if (s >= 32768) s = s - 65536
          if (s != 0) nonSilent += 1
          i += 2
        }
        return { riff, wave, fmt, data, channels, sampleRate, bits, dataSize, len: wav.length, nonSilent }
      }
    `);

    const r = mod.run();
    expect(r.riff).toBe("RIFF");
    expect(r.wave).toBe("WAVE");
    expect(r.fmt).toBe("fmt ");
    expect(r.data).toBe("data");
    expect(r.channels).toBe(2);
    expect(r.sampleRate).toBe(22050);
    expect(r.bits).toBe(16);
    expect(r.dataSize).toBeGreaterThan(44);
    expect(r.len).toBe(44 + r.dataSize);
    expect(r.nonSilent).toBeGreaterThan(1000);
  });
});
