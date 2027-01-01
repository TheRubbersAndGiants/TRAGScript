import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile } from "../src/compiler.ts";

const TEMP_DIRS: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v110-stdlib-"));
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
  const libJs = compile(libSrc, { fileName: join(dir, "lib.trag") }).code;
  writeFileSync(join(dir, "lib.js"), libJs, "utf8");
  writeFileSync(join(dir, "main.trag"), mainSource, "utf8");
  const mainJs = compile(readFileSync(join(dir, "main.trag"), "utf8"), { fileName: join(dir, "main.trag") }).code;
  writeFileSync(join(dir, "main.mjs"), mainJs, "utf8");
  return await import(join(dir, "main.mjs") + `?t=${Date.now()}-${Math.random()}`);
}

describe("v1.10.0 stdlib: trag/tilemap", () => {
  it("supports basic tile operations and collision/visibility helpers", async () => {
    const mod: any = await runLib("tilemap", `
      import { TileMap, fromCsv } from "./lib.trag"
      const map = new TileMap(4, 3, 16)
      map.setTile(1, 1, 1)
      map.setTile(3, 2, 2)
      const got = map.getTile(1, 1)
      const miss = map.getTile(9, 9)
      const solid = map.isSolid(1, 1)
      const wt = map.worldToTile(33, 17)
      const tw = map.tileToWorld(2, 1)
      const hit = map.collidesRect(16, 16, 8, 8)
      const missHit = map.collidesRect(0, 0, 8, 8)
      const visible: dynamic = []
      map.forEachVisible(16, 16, 32, 16, (x, y, id) => { visible.push({ x, y, id }) })
      const csv = fromCsv("0,1,0\\n0,0,2", 8)
      export const out = { got, miss, solid, wtX: wt.x, wtY: wt.y, twX: tw.x, twY: tw.y, hit, missHit, visibleCount: visible.length, csvW: csv.width, csvH: csv.height, csvVal: csv.getTile(2, 1) }
    `);
    expect(mod.out.got).toBe(1);
    expect(mod.out.miss).toBe(0);
    expect(mod.out.solid).toBe(true);
    expect(mod.out.wtX).toBe(2);
    expect(mod.out.wtY).toBe(1);
    expect(mod.out.twX).toBe(32);
    expect(mod.out.twY).toBe(16);
    expect(mod.out.hit).toBe(true);
    expect(mod.out.missHit).toBe(false);
    expect(mod.out.visibleCount).toBeGreaterThan(0);
    expect(mod.out.csvW).toBe(3);
    expect(mod.out.csvH).toBe(2);
    expect(mod.out.csvVal).toBe(2);
  });
});

describe("v1.10.0 stdlib: trag/ecs", () => {
  it("supports entity/component/system operations", async () => {
    const mod: any = await runLib("ecs", `
      import { World } from "./lib.trag"
      const w = new World()
      const e = w.spawn()
      w.add(e, "pos", { x: 1, y: 2 })
      w.add(e, "vel", { x: 3, y: 4 })
      const hasPos = w.has(e, "pos")
      const pos = w.get(e, "pos")
      const q = w.query(["pos", "vel"])
      var ticks = 0
      w.addSystem((world, dt) => { ticks = ticks + 1; const p = world.get(e, "pos"); p.x = p.x + dt })
      w.update(5)
      const afterUpdateX = pos.x
      w.remove(e, "vel")
      const hasVel = w.has(e, "vel")
      w.destroy(e)
      const alive = w.isAlive(e)
      export const out = { e, hasPos, px: pos.x, qLen: q.length, q0: q[0], ticks, afterUpdateX, afterX: w.get(e, "pos") ? w.get(e, "pos").x : null, hasVel, alive }
    `);
    expect(mod.out.hasPos).toBe(true);
    expect(mod.out.afterUpdateX).toBe(6);
    expect(mod.out.qLen).toBe(1);
    expect(mod.out.q0).toBe(mod.out.e);
    expect(mod.out.ticks).toBe(1);
    expect(mod.out.afterX).toBe(null); // destroyed
    expect(mod.out.hasVel).toBe(false);
    expect(mod.out.alive).toBe(false);
  });
});

describe("v1.10.0 stdlib: trag/ai", () => {
  it("supports A*, state machine, behavior tree, and steering", async () => {
    const mod: any = await runLib("ai", `
      import { astar, StateMachine, BehaviorTree, Selector, Sequence, Condition, Action, steeringSeek, steeringFlee, steeringArrive } from "./lib.trag"
      const grid = [
        [0,0,0],
        [1,1,0],
        [0,0,0]
      ]
      const path = astar(grid, {x:0,y:0}, {x:2,y:2}, false)
      const sm = new StateMachine("idle")
      sm.addState("idle", { onEnter: (p, prev, ev) => { } })
      sm.addState("run", { update: (dt) => dt * 2 })
      sm.transition("idle", "go", "run")
      sm.trigger("go")
      const smVal = sm.update(3)

      const bt = new BehaviorTree(Selector([
        Sequence([Condition((ctx) => ctx.ready == true), Action((ctx) => { ctx.done = true; return { status: "success" } })]),
        Action(() => ({ status: "failure" }))
      ]))
      const ctx = { ready: true, done: false }
      const btRes = bt.run(ctx)

      const seek = steeringSeek({x:0,y:0}, {x:10,y:0}, 5)
      const flee = steeringFlee({x:0,y:0}, {x:10,y:0}, 5)
      const arrive = steeringArrive({x:0,y:0}, {x:10,y:0}, 10, 20)

      export const out = {
        pathLen: path.length,
        pathStartX: path[0].x, pathStartY: path[0].y,
        pathEndX: path[path.length-1].x, pathEndY: path[path.length-1].y,
        smState: sm.current, smVal,
        btStatus: btRes.status, btDone: ctx.done,
        seekX: seek.x, fleeX: flee.x, arriveX: arrive.x
      }
    `);
    expect(mod.out.pathLen).toBeGreaterThan(0);
    expect(mod.out.pathStartX).toBe(0);
    expect(mod.out.pathStartY).toBe(0);
    expect(mod.out.pathEndX).toBe(2);
    expect(mod.out.pathEndY).toBe(2);
    expect(mod.out.smState).toBe("run");
    expect(mod.out.smVal).toBe(6);
    expect(mod.out.btStatus).toBe("success");
    expect(mod.out.btDone).toBe(true);
    expect(mod.out.seekX).toBe(5);
    expect(mod.out.fleeX).toBe(-5);
    expect(mod.out.arriveX).toBeGreaterThan(0);
    expect(mod.out.arriveX).toBeLessThanOrEqual(10);
  });

  it("supports fetch-based chatComplete and createChatSession with mocked OpenAI-compatible endpoint", async () => {
    const originalFetch = (globalThis as any).fetch;
    const calls: any[] = [];
    (globalThis as any).fetch = async (url: string, init: any) => {
      calls.push({ url, init: { ...init, body: JSON.parse(init.body) } });
      return {
        ok: true,
        status: 200,
        async json() {
          const body = JSON.parse(init.body);
          const last = body.messages[body.messages.length - 1].content;
          return { choices: [{ message: { role: "assistant", content: "echo:" + last } }] };
        },
      };
    };
    try {
      const mod: any = await runLib("ai", `
        import { chatComplete, createChatSession } from "./lib.trag"
        export async fun runDemo() {
          const reply = await chatComplete("hello", { baseUrl: "http://localhost:11434/v1", model: "test-model", apiKey: "k" })
          const session = createChatSession("sys", { baseUrl: "http://localhost:11434/v1", model: "test-model", apiKey: "k" })
          const a1 = await session.ask("one")
          const a2 = await session.ask("two")
          return { reply, a1, a2, historyLen: session.history.length }
        }
      `);
      const out = await mod.runDemo();
      expect(out.reply).toBe("echo:hello");
      expect(out.a1).toBe("echo:one");
      expect(out.a2).toBe("echo:two");
      expect(out.historyLen).toBe(5); // system + user + assistant + user + assistant
      expect(calls.length).toBe(3);
      expect(calls[0].url).toBe("http://localhost:11434/v1/chat/completions");
      expect(calls[0].init.body.model).toBe("test-model");
      expect(calls[0].init.headers.Authorization).toBe("Bearer k");
    } finally {
      (globalThis as any).fetch = originalFetch;
    }
  });
});
