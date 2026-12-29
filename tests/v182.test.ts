import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compile } from "../src/compiler.ts";
import { buildProject } from "../src/build.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v182-"));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function compileSource(source: string, fileName = "main.trag") {
  return compile(source, { fileName, target: "es2022" });
}

function buildAndRun(files: Record<string, string>, entry = "main.trag") {
  const dir = makeTempDir();
  const src = join(dir, "src");
  mkdirSync(src, { recursive: true });
  const all: Record<string, string> = { ...files };
  // provide libs locally for runtime execution
  const needsSbm = Object.values(all).some((v) => v.includes('./sbm.trag'));
  const needsVector = Object.values(all).some((v) => v.includes('./vector.trag'));
  if (needsSbm) all["sbm.trag"] = SBM_LIB;
  if (needsVector) all["vector.trag"] = VECTOR_LIB;
  for (const [name, content] of Object.entries(all)) {
    writeFileSync(join(src, name), content, "utf8");
  }
  writeFileSync(
    join(dir, "trag.config.tgs"),
    'inputDir: "src"\noutputDir: "dist"\ntarget: "es2022"\n',
    "utf8",
  );
  const result = buildProject({ cwd: dir });
  expect(result.failed).toEqual([]);
  const out = join(dir, "dist", entry.replace(/\.trag$|\.tgs$/, ".js"));
  const run = spawnSync("bun", [out], { encoding: "utf8" });
  return { result, run, out, dir, js: readFileSync(out, "utf8") };
}

const SBM_LIB = readFileSync(join(import.meta.dir, "../Lib/sbm.trag"), "utf8");
const VECTOR_LIB = readFileSync(join(import.meta.dir, "../Lib/vector.trag"), "utf8");

describe("v1.8.2 DOM selector shorthands", () => {
  test('$("#app") lowers to document.querySelector and type-checks as nullable element use', () => {
    const src = `
      function main() {
        const el = $("#app")
        el?.addEventListener("click", () => { puts("ok") })
      }
    `;
    const out = compileSource(src);
    expect(out.code).toContain('document.querySelector("#app")');
    expect(out.code).toContain('?.addEventListener');
  });

  test('$"#app" lowers to document.querySelector', () => {
    const out = compileSource(`const el = $"#app"\n`);
    expect(out.code).toContain('document.querySelector("#app")');
  });

  test("$'.btn' lowers to document.querySelector", () => {
    const out = compileSource(`const el = $'.btn'\n`);
    expect(out.code).toContain('document.querySelector(".btn")');
  });

  test('$"#item-#{id}" supports interpolation', () => {
    const out = compileSource(`const id = 7\nconst el = $"#item-#{id}"\n`);
    expect(out.code).toContain("document.querySelector(");
    expect(out.code).toContain("item-");
    expect(out.code).toMatch(/`#item-\$\{/);
  });

  test('$$(".card") lowers to Array.from(document.querySelectorAll(...))', () => {
    const out = compileSource(`const cards = $$(".card")\n`);
    expect(out.code).toContain('Array.from(document.querySelectorAll(".card"))');
  });

  test("$count identifier is preserved (not treated as selector)", () => {
    const out = compileSource(`const $count = 1\nputs($count)\n`);
    expect(out.code).toContain("$count");
    expect(out.code).not.toContain("document.querySelector");
  });
});

describe("v1.8.2 trag/sbm", () => {
  test("parseSbm handles sbm1!r+g22 -> #ff1600 and sbm2!r,g,r,g", () => {
    const { run } = buildAndRun({
      "main.trag": `
import { parseSbm } from "./sbm.trag"
const one = parseSbm("sbm1!r+g22")
puts(one.width)
puts(one.height)
puts(one.pixels[0].hex)
const grid = parseSbm("sbm2!r,g,r,g")
puts(grid.width)
puts(grid.height)
puts(grid.pixels.length)
puts(grid.pixels[0].hex)
puts(grid.pixels[1].hex)
puts(grid.pixels[2].hex)
puts(grid.pixels[3].hex)
`,
    });
    expect(run.status).toBe(0);
    const lines = run.stdout.trim().split(/\r?\n/);
    expect(lines).toEqual(["1", "1", "#ff1600", "2", "2", "4", "#ff0000", "#00ff00", "#ff0000", "#00ff00"]);
  });

  test("parseSbm supports 's' custom hex preset", () => {
    const { run } = buildAndRun({
      "main.trag": `
import { parseSbm } from "./sbm.trag"
const img = parseSbm("sbm2!s,x,s,x", "#123456")
puts(img.pixels[0].hex)
puts(img.pixels[1].rgba)
puts(img.pixels[2].hex)
`,
    });
    expect(run.status).toBe(0);
    const lines = run.stdout.trim().split(/\r?\n/);
    expect(lines[0]).toBe("#123456");
    expect(lines[1]).toContain("0,0,0,0");
    expect(lines[2]).toBe("#123456");
  });

  test("toSbm and sbmToSvg work", () => {
    const { run } = buildAndRun({
      "main.trag": `
import { toSbm, sbmToSvg } from "./sbm.trag"
const out = toSbm(2, [
  { r: 255, g: 0, b: 0, a: 255 },
  { r: 0, g: 255, b: 0, a: 255 },
  { r: 255, g: 0, b: 0, a: 255 },
  { r: 0, g: 255, b: 0, a: 255 },
])
puts(out)
const svg = sbmToSvg(out, 8)
puts(svg.includes("<svg"))
puts(svg.includes("width=\\"16\\""))
puts(svg.includes("height=\\"16\\""))
puts(svg.includes("#ff0000"))
puts(svg.includes("#00ff00"))
`,
    });
    expect(run.status).toBe(0);
    const lines = run.stdout.trim().split(/\r?\n/);
    expect(lines[0]).toBe("sbm2!r,g,r,g");
    expect(lines.slice(1)).toEqual(["true", "true", "true", "true", "true"]);
  });
});


describe("v1.8.2 stdlib module resolution", () => {
  test("trag/sbm and trag/vector resolve as embedded modules", () => {
    const sbm = compile('import { parseSbm, toSbm, sbmToSvg } from "trag/sbm"\nconst p = parseSbm("sbm1!r")\nputs(p.width)\n', { fileName: "main.trag" });
    expect(sbm.code).toContain("parseSbm");
    const vec = compile('import { isInFrustum, parseTvecManifest, createTvecPlayer, compileFla } from "trag/vector"\nputs(isInFrustum({x:0,y:0,width:1,height:1},{x:0,y:0,width:1,height:1}))\n', { fileName: "main.trag" });
    expect(vec.code).toContain("isInFrustum");
  });
});
describe("v1.8.2 trag/vector", () => {
  test("isInFrustum detects AABB intersection", () => {
    const { run } = buildAndRun({
      "main.trag": `
import { isInFrustum } from "./vector.trag"
puts(isInFrustum({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }))
puts(isInFrustum({ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 20, width: 5, height: 5 }))
puts(isInFrustum({ x: 10, y: 0, width: 5, height: 5 }, { x: 0, y: 0, width: 10, height: 5 }))
`,
    });
    expect(run.status).toBe(0);
    expect(run.stdout.trim().split(/\r?\n/)).toEqual(["true", "false", "false"]);
  });

  test("parseTvecManifest normalizes metadata", () => {
    const { run } = buildAndRun({
      "main.trag": `
import { parseTvecManifest } from "./vector.trag"
const m = parseTvecManifest({
  width: 320,
  height: 180,
  fps: 12,
  frameCount: 24,
  layers: [{ name: "bg", bounds: { x: 0, y: 0, width: 320, height: 180 } }]
})
puts(m.width)
puts(m.height)
puts(m.fps)
puts(m.frameCount)
puts(m.layers.length)
puts(m.layers[0].name)
puts(m.bounds.width)
`,
    });
    expect(run.status).toBe(0);
    expect(run.stdout.trim().split(/\r?\n/)).toEqual(["320", "180", "12", "24", "1", "bg", "320"]);
  });

  test("createTvecPlayer steps and reports visible layers", () => {
    const { run } = buildAndRun({
      "main.trag": `
import { createTvecPlayer } from "./vector.trag"
const player = createTvecPlayer({
  manifest: {
    width: 100,
    height: 100,
    fps: 10,
    frameCount: 3,
    layers: [
      { name: "a", bounds: { x: 0, y: 0, width: 10, height: 10 } },
      { name: "b", bounds: { x: 200, y: 200, width: 10, height: 10 } },
    ]
  }
})
puts(player.frame())
player.play()
player.step(100)
puts(player.frame())
player.step(100)
puts(player.frame())
player.step(100)
puts(player.frame())
player.seek(1)
puts(player.frame())
player.pause()
const names = player.visibleLayers({ x: 0, y: 0, width: 50, height: 50 }).map((l) => l.name)
puts(names.join(","))
`,
    });
    expect(run.status).toBe(0);
    expect(run.stdout.trim().split(/\r?\n/)).toEqual(["0", "1", "2", "0", "1", "a"]);
  });
});
