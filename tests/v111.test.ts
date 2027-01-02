import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { compile } from "../src/compiler.ts";

const TEMP_DIRS: string[] = [];
function makeTempDir(prefix = "trag-v111-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  TEMP_DIRS.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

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

function makeSbmV2Binary(): Uint8Array {
  // 2x2 image, 1 frame "default", 2 layers base+fx, zlib compressed
  const width = 2;
  const height = 2;
  const frames = ["default"];
  const layers = ["base", "fx"];
  // base: red, green, blue, white
  const base = Uint8Array.from([
    255, 0, 0, 255,
    0, 255, 0, 255,
    0, 0, 255, 255,
    255, 255, 255, 255,
  ]);
  // fx: transparent, transparent, semi-transparent black, transparent
  const fx = Uint8Array.from([
    0, 0, 0, 0,
    0, 0, 0, 0,
    0, 0, 0, 128,
    0, 0, 0, 0,
  ]);
  const payload = new Uint8Array(base.length + fx.length);
  payload.set(base, 0);
  payload.set(fx, base.length);
  const comp = deflateSync(Buffer.from(payload));
  const manifest = {
    width,
    height,
    fps: 12,
    compression: "zlib",
    meta: { title: "Test", author: "TRAG" },
    layers,
    frames,
    animations: { blink: { frames: ["default"], fps: 6 } },
  };
  const manBytes = Buffer.from(JSON.stringify(manifest), "utf8");
  const out = new Uint8Array(8 + manBytes.length + comp.length);
  out.set(Uint8Array.from([83, 66, 77, 2]), 0); // SBM\x02
  const view = new DataView(out.buffer);
  view.setUint32(4, manBytes.length, true);
  out.set(manBytes, 8);
  out.set(comp, 8 + manBytes.length);
  return out;
}

describe("v1.11.1 stdlib: trag/puter (typecheck + runtime smoke)", () => {
  it("typechecks a program importing trag/puter exports", () => {
    const dir = makeTempDir("trag-puter-check-");
    const src = `
      import { puterReady, puterChat, puterTxt2Img, puterKvSet, puterKvGet, puterKvDel, puterKvList, puterFsWrite, puterFsRead, puterFsMkdir, puterFsReadDir, puterSignIn, puterSignOut, puterUser, puterIsSignedIn } from "trag/puter"
      export async function main(): Promise<dynamic> {
        const ready: bool = await puterReady()
        const signed: bool = await puterIsSignedIn()
        await puterKvSet("k", "v")
        const v: any = await puterKvGet("k", "fallback")
        await puterKvDel("k")
        const keys: string[] = await puterKvList()
        await puterFsMkdir("/tmp")
        await puterFsWrite("/tmp/a.txt", "hello")
        const txt: string = await puterFsRead("/tmp/a.txt")
        const items: string[] = await puterFsReadDir("/tmp")
        const u: any = await puterUser()
        console.log(ready, signed, v, keys.length, txt, items.length, u)
        return null
      }
    `;
    const res = compile(src, { fileName: join(dir, "main.trag"), target: "es2022" });
    expect(res.code).toContain("puterReady");
    expect(res.code).toContain("puterKvGet");
  });

  it("runs in non-browser fallback mode (KV/FS/auth smoke) without crashing", async () => {
    const mod: any = await runLib("puter", `
      import { puterReady, puterKvSet, puterKvGet, puterKvDel, puterKvList, puterFsWrite, puterFsRead, puterFsMkdir, puterFsReadDir, puterSignIn, puterSignOut, puterUser, puterIsSignedIn } from "./lib.trag"
      export async function run(): Promise<dynamic> {
        const ready = await puterReady()
        await puterKvSet("name", "trag")
        const name = await puterKvGet("name", "missing")
        const missing = await puterKvGet("nope", "fallback")
        const keysBefore = await puterKvList()
        await puterKvDel("name")
        const keysAfter = await puterKvList()

        await puterFsMkdir("/docs")
        await puterFsWrite("/docs/hello.txt", "hello puter")
        const txt = await puterFsRead("/docs/hello.txt")
        const list = await puterFsReadDir("/docs")

        const signedBefore = await puterIsSignedIn()
        const signedInUser = await puterSignIn()
        const signedAfter = await puterIsSignedIn()
        const user = await puterUser()
        await puterSignOut()
        const signedOut = await puterIsSignedIn()

        return { ready, name, missing, keysBefore, keysAfter, txt, list, signedBefore, signedInUser, signedAfter, user, signedOut }
      }
    `);
    const out = await mod.run();
    expect(out.ready).toBe(false); // no browser/global puter in test env
    expect(out.name).toBe("trag");
    expect(out.missing).toBe("fallback");
    expect(out.keysBefore).toContain("name");
    expect(out.keysAfter.includes("name")).toBe(false);
    expect(out.txt).toBe("hello puter");
    expect(out.list).toContain("hello.txt");
    expect(out.signedBefore).toBe(false);
    expect(out.signedAfter).toBe(true);
    expect(out.signedOut).toBe(false);
    expect(out.user && out.user.username).toBe("local-user");
  });

  it("gives clear errors for browser-only AI calls in non-browser env", async () => {
    const mod: any = await runLib("puter", `
      import { puterChat, puterTxt2Img } from "./lib.trag"
      export async function chatErr(): Promise<String> {
        try { await puterChat("hi"); return "no-error" } catch (e: any) { return String(e?.message ?? e) }
      }
      export async function imgErr(): Promise<String> {
        try { await puterTxt2Img("cat"); return "no-error" } catch (e: any) { return String(e?.message ?? e) }
      }
    `);
    const chatErr = await mod.chatErr();
    const imgErr = await mod.imgErr();
    expect(chatErr.toLowerCase()).toContain("browser");
    expect(imgErr.toLowerCase()).toContain("browser");
  });
});

describe("v1.11.1 stdlib: trag/sbm v1 compat + v2 text/binary", () => {
  it("keeps v1 parseSbm/toSbm/sbmToSvg behavior", async () => {
    const mod: any = await runLib("sbm", `
      import { parseSbm, toSbm, sbmToSvg } from "./lib.trag"
      const src = "sbm3!r,g,l, w,l,x, #ff00ff,#00ffff80,x"
      const parsed = parseSbm(src)
      const round = toSbm(2, [
        { r: 255, g: 0, b: 0, a: 255 },
        { r: 0, g: 255, b: 0, a: 255 },
        { r: 0, g: 0, b: 0, a: 0 },
        { r: 255, g: 255, b: 255, a: 255 }
      ])
      const svg = sbmToSvg("sbm2!r,g,l,w", 10)
      export const out = { w: parsed.width, h: parsed.height, n: parsed.pixels.length, p0: parsed.pixels[0].hex, p7: parsed.pixels[7].hex, p8a: parsed.pixels[8].a, round, svgHasSvg: svg.includes("<svg"), svgHasRect: svg.includes("<rect") }
    `);
    expect(mod.out.w).toBe(3);
    expect(mod.out.h).toBe(3);
    expect(mod.out.n).toBe(9);
    expect(mod.out.p0).toBe("#ff0000");
    expect(mod.out.p7).toBe("#00ffff80");
    expect(mod.out.p8a).toBe(0);
    expect(mod.out.round).toBe("sbm2!r,g,x,w");
    expect(mod.out.svgHasSvg).toBe(true);
    expect(mod.out.svgHasRect).toBe(true);
  });

  it("parses v2 text directives, named colors, RLE, repeat, layers/frames/anim", async () => {
    const mod: any = await runLib("sbm", `
      import { parseSbm, getSbmAnimFrames } from "./lib.trag"
      const src = [
        "sbm2!",
        "@title Demo",
        "@author Vince",
        "@fps 8",
        "@tags hero,test",
        "@custom #12345678",
        "@palette skin=ffcc99 hair=553300",
        "@frame idle",
        "@layer base",
        "red, green",
        "blue, white",
        "@layer fx",
        "transparent, transparent",
        "transparent, #00000080",
        "@frame run",
        "@layer base",
        "repeat 2: skin, hair",
        "@anim walk idle,run 12"
      ].join("\\n")
      const doc = parseSbm(src)
      const frames = getSbmAnimFrames(doc, "walk")
      export const out = {
        w: doc.width,
        h: doc.height,
        fps: doc.fps,
        title: doc.meta.title,
        author: doc.meta.author,
        tags: doc.meta.tags,
        custom: doc.meta.custom,
        paletteSkin: doc.meta.palette.skin,
        layers: doc.layers,
        frames: doc.frames,
        animFrames: doc.animations.walk.frames,
        animFps: doc.animations.walk.fps,
        pixelCount: doc.pixels.length,
        p0: doc.pixels[0].hex,
        p3: doc.pixels[3].hex,
        gotFrames: frames.length,
        f1Name: frames[1] ? frames[1].name : "",
        f1p0: frames[1] && frames[1].pixels[0] ? frames[1].pixels[0].hex : ""
      }
    `);
    expect(mod.out.w).toBe(2);
    expect(mod.out.h).toBe(2);
    expect(mod.out.fps).toBe(8);
    expect(mod.out.title).toBe("Demo");
    expect(mod.out.author).toBe("Vince");
    expect(mod.out.tags).toEqual(["hero", "test"]);
    expect(mod.out.custom).toBe("12345678");
    expect(mod.out.paletteSkin).toBe("ffcc99ff");
    expect(mod.out.layers).toEqual(["base", "fx"]);
    expect(mod.out.frames).toEqual(["idle", "run"]);
    expect(mod.out.animFrames).toEqual(["idle", "run"]);
    expect(mod.out.animFps).toBe(12);
    expect(mod.out.pixelCount).toBe(4);
    expect(mod.out.p0).toBe("#ff0000");
    // base[3] is white, fx[3] is #00000080 (semi-transparent black) on top => composited dark gray.
    expect(mod.out.p3).toBe("#7f7f7f");
    expect(mod.out.p3).not.toBe("#ffffff");
    expect(mod.out.p3.startsWith("#")).toBe(true);
    expect(mod.out.gotFrames).toBe(2);
    expect(mod.out.f1Name).toBe("run");
    expect(mod.out.f1p0).toBe("#ffcc99"); // skin
  });

  it("decodes SBM v2 binary (SBM\\x02 + zlib) via decodeSbmBinary", async () => {
    const dir = makeTempDir("trag-sbm-bin-");
    const bytes = makeSbmV2Binary();
    const bytesPath = join(dir, "img.sbm");
    writeFileSync(bytesPath, bytes);

    const mod: any = await runLib("sbm", `
      import { decodeSbmBinary, getSbmAnimFrames } from "./lib.trag"
      export async function run(bytes: any): Promise<dynamic> {
        const doc = await decodeSbmBinary(bytes)
        const anim = getSbmAnimFrames(doc, "blink")
        return {
          w: doc.width,
          h: doc.height,
          fps: doc.fps,
          title: doc.meta.title,
          layers: doc.layers,
          frames: doc.frames,
          animName: anim.length > 0 ? anim[0].name : "",
          p0: doc.pixels[0].hex,
          p1: doc.pixels[1].hex,
          p2: doc.pixels[2].hex,
          p3: doc.pixels[3].hex,
          n: doc.pixels.length
        }
      }
    `);
    const out = await mod.run(bytes);
    expect(out.w).toBe(2);
    expect(out.h).toBe(2);
    expect(out.fps).toBe(12);
    expect(out.title).toBe("Test");
    expect(out.layers).toEqual(["base", "fx"]);
    expect(out.frames).toEqual(["default"]);
    expect(out.animName).toBe("default");
    expect(out.p0).toBe("#ff0000");
    expect(out.p1).toBe("#00ff00");
    // p2 was blue with semi-transparent black fx overlay => composited darker blue
    expect(out.p2.startsWith("#0000")).toBe(true);
    expect(out.p3).toBe("#ffffff");
    expect(out.n).toBe(4);
  });
});
