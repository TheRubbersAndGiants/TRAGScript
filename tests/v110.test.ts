import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile, transpile } from "../src/compiler.ts";

const TEMP_DIRS: string[] = [];
const REPO_ROOT = resolve(import.meta.dir, "..");
const CLI_PATH = resolve(import.meta.dir, "../src/cli.ts");

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "trag-v110-"));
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

function runWithConsole(
  source: string,
  extraGlobals: Record<string, unknown> = {},
): { logs: unknown[][]; result: { exports: Record<string, unknown> } } {
  const js = transpile(source, { fileName: "test.trag" });
  const exportsBlock = js.match(/export\s+(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g) ?? [];
  const exportNames = exportsBlock
    .map((line) => line.replace(/^export\s+(?:const|let|var|function|class)\s+/, ""))
    .filter((name, index, all) => all.indexOf(name) === index);
  const body = `${js.replace(/export\s+/g, "")}\nreturn { ${exportNames
    .map((name) => `${name}: typeof ${name} !== "undefined" ? ${name} : undefined`)
    .join(", ")} };`;
  const logs: unknown[][] = [];
  const globalNames = Object.keys(extraGlobals);
  const globalValues = Object.values(extraGlobals);
  const exports = new Function(
    "console",
    ...globalNames,
    body,
  )({ log: (...args: unknown[]) => logs.push(args) }, ...globalValues);
  return { logs, result: { exports } };
}

function warningsOf(source: string) {
  return compile(source, { fileName: "test.trag" }).warnings;
}

afterAll(() => {
  for (const dir of TEMP_DIRS) rmSync(dir, { recursive: true, force: true });
});

describe("v1.1.0 keyword and type aliases", () => {
  it("supports self, None, True, False, pass, elseif, local, val, fun, raise, and except", async () => {
    const mod: any = await run(`
      class Box {
        var value: int = 1
        function bump(): int {
          self.value = self.value + 1
          return self.value
        }
      }
      val none = None
      val t = True
      val f = False
      local localValue = 5
      fun add(a: Int, b: Int): Int { return a + b }
      fun classify(x: int): str {
        if x == 1 { return "one" }
        elseif x == 2 { return "two" }
        else { return "other" }
      }
      var caught = 0
      try { raise "oops" } except e { caught = 1 }
      fun withPass(flag: bool): int {
        if flag { pass }
        return 7
      }
      export const out = [
        new Box().bump(),
        none === null,
        t,
        f,
        localValue,
        add(2, 3),
        classify(1),
        classify(2),
        classify(3),
        caught,
        withPass(true),
      ]
    `);
    expect(mod.out).toEqual([2, true, true, false, 5, 5, "one", "two", "other", 1, 7]);
  });

  it("supports when and switch as match expressions", async () => {
    const mod: any = await run(`
      fn label(x: int): str {
        return when x {
          case 1 => "one"
          case _ => "other"
        }
      }
      const y = switch 2 {
        2 => "two"
        else => "none"
      }
      export const out = [label(1), label(9), y]
    `);
    expect(mod.out).toEqual(["one", "other", "two"]);
  });

  it("supports all type aliases", async () => {
    const mod: any = await run(`
      fun accept(
        s: str,
        i: Int,
        u: UInt,
        f: Float,
        d: Double,
        b: Boolean,
        a32: i32,
        a64: i64,
        u32v: u32,
        u64v: u64,
        f32v: f32,
        f64v: f64,
        n: number
      ): String {
        return s
      }
      fn noop(): Unit { pass }
      noop()
      export const out = [
        accept("ok", 1, 2, 3, 4, true, 5, 6, 7, 8, 9, 10, 11),
        "unit-ok",
      ]
    `);
    expect(mod.out).toEqual(["ok", "unit-ok"]);
  });

  it("keeps aliases usable as property names after . and ?.", async () => {
    const mod: any = await run(`
      const obj: any = {
        self: 1,
        None: 2,
        True: 3,
        False: 4,
        pass: 5,
        elseif: 6,
        local: 7,
        val: 8,
        fun: 9,
        when: 10,
        switch: 11,
        raise: 12,
        except: 13,
        do: 14,
        end: 15,
      }
      export const out = [
        obj.self,
        obj.None,
        obj.True,
        obj.False,
        obj.pass,
        obj.elseif,
        obj.local,
        obj.val,
        obj.fun,
        obj.when,
        obj.switch,
        obj.raise,
        obj.except,
        obj.do,
        obj.end,
        obj?.do,
        obj?.end,
      ]
    `);
    expect(mod.out).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 14, 15]);
  });
});

describe("v1.1.0 do/end blocks and trailing call blocks", () => {
  it("supports do/end on functions, classes, structs, impls, interfaces, enums, and control flow", async () => {
    const mod: any = await run(`
      struct Point do
        x: int
        y: int
      end
      impl Point do
        fn sum(): int do
          return self.x + self.y
        end
      end
      interface Greeter do
        fn greet(): String
      end
      class Person implements Greeter do
        fn greet(): String do
          return "hi"
        end
      end
      enum Color do
        Red
        Green
      end
      fn choose(x: int): int do
        if x == 1 do
          return 10
        elsif x == 2 do
          return 20
        else do
          return 30
        end
      end
      var i = 0
      var whileSum = 0
      while i < 4 do
        whileSum = whileSum + i
        i = i + 1
      end
      var u = 0
      until u == 3 do
        u = u + 1
      end
      var loops = 0
      loop do
        loops = loops + 1
        if loops == 5 do break end
      end
      var forSum = 0
      for x of [1, 2, 3] do
        forSum = forSum + x
      end
      var tryValue = 0
      try do
        raise "boom"
      except e do
        tryValue = 1
      finally do
        tryValue = tryValue + 1
      end
      const person = new Person()
      const point = new Point(1, 2)
      export const out = [
        point.sum(),
        person.greet(),
        Color.Red.tag,
        choose(1),
        choose(2),
        choose(3),
        whileSum,
        u,
        loops,
        forSum,
        tryValue,
      ]
    `);
    expect(mod.out).toEqual([3, "hi", "Red", 10, 20, 30, 6, 3, 5, 6, 2]);
  });

  it("supports trailing Ruby blocks, do/end property and method names, and do-while", async () => {
    const mod: any = await run(`
      class Props do
        var do: int = 3
        fn end2(): int do return self.do end
      end
      class Methods do
        fn do(): int do return 4 end
        fn end(): int do return 5 end
      end
      const count = 4
      var timesTotal = 0
      count.times do |i|
        timesTotal = timesTotal + i
      end
      var eachOut: int[] = []
      [1, 2, 3].each do |x|
        eachOut.push(x * 2)
      end
      const mapped: int[] = [1, 2, 3].map do (x)
        x + 1
      end
      var n = 0
      do { n = n + 1 } while (n < 3)
      const props = new Props()
      const methods = new Methods()
      export const out = [
        props.do,
        props.end2(),
        methods.do(),
        methods.end(),
        timesTotal,
        eachOut,
        mapped,
        n,
      ]
    `);
    expect(mod.out).toEqual([3, 3, 4, 5, 6, [2, 4, 6], [2, 3, 4], 3]);
  });
});

describe("v1.1.0 built-ins, helpers, operators, and tap", () => {
  it("lowers println, echo, and say to console.log", () => {
    const { logs } = runWithConsole(`
      println("a", 1)
      echo("b")
      say("c")
    `);
    expect(logs).toEqual([["a", 1], ["b"], ["c"]]);
  });

  it("supports append, contains, strip, lower, upper, and len across arrays, strings, and dynamic values", async () => {
    const mod: any = await run(`
      val greeting = "  Hello World  "
      var list: int[] = [1, 2]
      list.append(3)
      const dyn: any = [1, 2, 3, 4]
      export const out = [
        greeting.strip(),
        "ABC".lower(),
        "abc".upper(),
        [1, 2, 3].contains(2),
        "hello".contains("ell"),
        [1, 2, 3].len,
        "abcd".len,
        list.contains(3),
        list.len,
        dyn.len,
        dyn.contains(3),
      ]
    `);
    expect(mod.out).toEqual([
      "Hello World",
      "abc",
      "ABC",
      true,
      true,
      3,
      4,
      true,
      3,
      4,
      true,
    ]);
  });

  it("supports tap on any value and returns the receiver", async () => {
    const mod: any = await run(`
      var seen = 0
      const arr = [1, 2].tap((x) => { x.append(3) })
      const obj = { a: 1 }.tap((x) => { x.a = 5 })
      const five = 5
      const returned = five.tap((x) => { seen = x })
      export const out = [arr, obj.a, seen, returned]
    `);
    expect(mod.out).toEqual([[1, 2, 3], 5, 5, 5]);
  });

  it("supports compound assignments, hex/underscored/binary/octal literals, and times with aliases", async () => {
    const mod: any = await run(`
      var nullable: any = null
      nullable ??= { a: 1 }
      const obj: any = { b: 0 }
      obj.b ||= 5
      const obj2: any = { c: 1 }
      obj2.c &&= 7
      var zero = 0
      zero ||= 9
      var keep = 5
      keep &&= 6
      export const out = {
        compound: [nullable.a, obj.b, obj2.c, zero, keep],
        nums: [0xff, 1_000, 0b1010, 0o17],
      }
    `);
    expect(mod.out).toEqual({
      compound: [1, 5, 7, 9, 6],
      nums: [255, 1000, 10, 15],
    });
  });
});

describe("v1.1.0 Two.js ambient global", () => {
  it("supports new Two(), makeCircle(), and update() with an ambient Two", () => {
    class FakeTwo {
      calls: string[] = [];
      constructor(public options: unknown) {}
      makeCircle(x: number, y: number, r: number) {
        this.calls.push(`circle:${x}:${y}:${r}`);
        return { radius: r, made: true };
      }
      update() {
        this.calls.push("update");
      }
    }
    const { result } = runWithConsole(
      `
        const two = new Two({ width: 100, height: 100 })
        const circle = two.makeCircle(2, 3, 4)
        two.update()
        export const out = [circle.radius, circle.made, two.calls]
      `,
      { Two: FakeTwo },
    );
    expect(result.exports.out).toEqual([4, true, ["circle:2:3:4", "update"]]);
  });

  it("supports default import of Two from two.js", () => {
    const result = compile(
      `
        import Two from "two.js"
        const two = new Two({ width: 100, height: 100 })
        const circle = two.makeCircle(2, 3, 4)
        two.update()
        export const radius = circle.radius
      `,
      { fileName: "test.trag" },
    );
    expect(result.code).toContain('import Two from "two.js"');
    expect(result.code).toContain("new Two(");
    expect(result.code).toContain("two.makeCircle(2, 3, 4)");
  });
});

describe("v1.1.0 infinite-loop warning hardening", () => {
  const INFINITE_MESSAGE =
    "Potential infinite loop detected (no break, return, or sleep/wait)";

  it("warns for non-throttling sleep/wait literals <= 0", () => {
    for (const source of [
      "loop { sleep(0) }",
      "loop { wait(0) }",
      "loop { sleep(-1) }",
      "loop { wait(-0.5) }",
      'while true { sleep(0) }',
    ]) {
      const warnings = warningsOf(source);
      expect(warnings).toContainEqual({
        line: 1,
        column: source.startsWith("while") ? 1 : 1,
        message: INFINITE_MESSAGE,
        code: "INFINITE_LOOP",
      });
    }
  });

  it("warns when guarded break/return is statically unreachable", () => {
    for (const source of [
      "loop { break if false }",
      "loop { break unless true }",
      "loop { if false { break } }",
      "loop { if 0 is 1 { break } }",
      "fn f() { loop { if 5 == 1 { return } } }",
    ]) {
      const warnings = warningsOf(source);
      expect(warnings.map((warning) => warning.code)).toContain("INFINITE_LOOP");
      expect(warnings.find((warning) => warning.code === "INFINITE_LOOP")?.message).toBe(
        INFINITE_MESSAGE,
      );
    }
  });

  it("does not warn when sleep/wait throttles or reachable break/return exists", () => {
    for (const source of [
      "loop { sleep(0.01) }",
      "loop { wait(1) }",
      "loop { break }",
      "loop { if false { puts(1) } else { break } }",
      "fn f() { loop { if 5 == 5 { return } } }",
    ]) {
      expect(
        warningsOf(source).filter((warning) => warning.code === "INFINITE_LOOP"),
      ).toEqual([]);
    }
  });
});

describe("v1.1.0 polyglot blocks", () => {
  function logsOf(source: string): unknown[][] {
    return runWithConsole(source).logs;
  }

  it("runs Lua raw blocks", () => {
    expect(
      logsOf(`
        luacode {
          local t = {1, 2, 3}
          local sum = 0
          for i, v in ipairs(t) do
            sum = sum + i + v
          end
          print(sum)
        }
      `),
    ).toEqual([[12]]);
    expect(
      logsOf(`
        luacode {
          local person = { name = "trag", age = 2 }
          print(person.name, person.age)
        }
      `),
    ).toEqual([["trag", 2]]);
  });

  it("runs Python and pycode raw blocks", () => {
    expect(
      logsOf(`
        pythoncode {
          def add(a: int, b: int) -> int:
            return a + b
          print(add(2, 3))
        }
      `),
    ).toEqual([[5]]);
    expect(
      logsOf(`
        pycode {
          nums = [1, 2, 3]
          nums.append(4)
          print(len(nums), nums.contains(4))
        }
      `),
    ).toEqual([[4, true]]);
  });

  it("runs Ruby and rbcode raw blocks", () => {
    expect(
      logsOf(`
        rubycode {
          class Greeter
            def initialize(name)
              @name = name
            end
            def greet
              "hi #{@name}"
            end
          end
          g = Greeter.new("trag")
          puts g.greet
        }
      `),
    ).toEqual([["hi trag"]]);
    expect(
      logsOf(`
        rbcode {
          nums = [1, 2, 3]
          doubled = nums.map do |n|
            n * 2
          end
          puts doubled.length
          puts doubled[2]
        }
      `),
    ).toEqual([[3], [6]]);
  });

  it("runs Dart raw blocks", () => {
    expect(
      logsOf(`
        dartcode {
          int add(int a, int b) { return a + b; }
          print(add(2, 3));
        }
      `),
    ).toEqual([[5]]);
    expect(
      logsOf(`
        dartcode {
          class Point {
            int x;
            int y;
            Point(this.x, this.y);
            int sum() { return x + y; }
          }
          var p = Point(1, 2);
          print(p.sum());
        }
      `),
    ).toEqual([[3]]);
  });

  it("runs Swift raw blocks", () => {
    expect(
      logsOf(`
        swiftcode {
          func add(a: Int, b: Int) -> Int { return a + b }
          print(add(a: 2, b: 3))
        }
      `),
    ).toEqual([[5]]);
    expect(
      logsOf(`
        swiftcode {
          class Counter {
            var count: Int = 0
            func inc() {
              count += 1
            }
          }
          let c = Counter()
          c.inc()
          print(c.count)
        }
      `),
    ).toEqual([[1]]);
  });

  it("runs Kotlin raw blocks", () => {
    expect(
      logsOf(`
        kotlincode {
          fun add(a: Int, b: Int): Int { return a + b }
          println(add(2, 3))
        }
      `),
    ).toEqual([[5]]);
    expect(
      logsOf(`
        kotlincode {
          class Greeter(val name: String) {
            fun greet(): String {
              return "hi $name"
            }
          }
          val g = Greeter("trag")
          println(g.greet())
        }
      `),
    ).toEqual([["hi trag"]]);
  });

  it("runs C# and cscode raw blocks", () => {
    expect(
      logsOf(`
        csharpcode {
          var x = 2 + 2;
          Console.WriteLine(x);
        }
      `),
    ).toEqual([[4]]);
    expect(
      logsOf(`
        cscode {
          int x = 3;
          Console.WriteLine(x * 2);
        }
      `),
    ).toEqual([[6]]);
    expect(
      logsOf(`
        csharpcode {
          class Point {
            public int X;
            public Point(int x) { X = x; }
            public int Get() { return X; }
          }
          var p = new Point(4);
          Console.WriteLine(p.Get());
        }
      `),
    ).toEqual([[4]]);
  });

  it("scans new polyglot blocks with braces in strings and comments", () => {
    expect(
      logsOf(`
        pythoncode {
          text = """} not the end"""
          print(text)
        }
      `),
    ).toEqual([["} not the end"]]);
  });

  it("warns on malicious calls in new polyglot blocks and stays quiet on safe code", () => {
    const malicious = [
      'luacode {\n  os.execute("rm -rf /")\n}',
      'luacode {\n  io.popen("ls")\n}',
      'pythoncode {\n  import subprocess\n  subprocess.run(["ls"])\n}',
      'csharpcode {\n  Process.Start("cmd");\n}',
      'cscode {\n  Process.Start("cmd");\n}',
    ];
    for (const source of malicious) {
      const warnings = warningsOf(source).filter(
        (warning) => warning.code === "POTENTIALLY_MALICIOUS",
      );
      expect(warnings.length).toBeGreaterThan(0);
      expect(warnings[0]!.message).toContain("Warning: This code may be malicious");
    }
    expect(
      warningsOf('pythoncode {\n  print("safe")\n}').filter(
        (warning) => warning.code === "POTENTIALLY_MALICIOUS",
      ),
    ).toEqual([]);
  });
});

describe("v1.1.0 metadata and syntax grammar", () => {
  it("bumps package and CLI version to 1.10.0", async () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
      version: string;
    };
    expect(pkg.version).toBe("1.10.0");
    const { main } = await import(CLI_PATH);
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = main(["--version"], {
      cwd: "/tmp",
      stdout: (value: string) => stdout.push(value),
      stderr: (value: string) => stderr.push(value),
    } as any);
    expect(code).toBe(0);
    expect(stderr.join("")).toBe("");
    expect(stdout.join("")).toBe("tragc 1.10.0\n");
  });

  it("highlights the new keywords, types, globals, and polyglot blocks in both grammars", () => {
    const shared = readFileSync(
      join(REPO_ROOT, "syntaxes", "tragscript.tmLanguage.json"),
      "utf8",
    );
    const vscode = readFileSync(
      join(REPO_ROOT, "editors", "vscode", "syntaxes", "tragscript.tmLanguage.json"),
      "utf8",
    );
    expect(vscode).toBe(shared);
    const tokens = [
      "self", "None", "True", "False", "pass", "elseif", "local", "val", "fun",
      "when", "switch", "raise", "except", "do", "end",
      "str", "Int", "UInt", "Float", "Double", "Boolean", "i32", "i64", "u32",
      "u64", "f32", "f64", "Unit", "number",
      "Two", "println", "echo", "say",
      "luacode", "pythoncode", "pycode", "rubycode", "rbcode", "dartcode",
      "swiftcode", "kotlincode", "csharpcode", "cscode",
    ];
    for (const token of tokens) {
      expect(shared).toContain(token);
    }
  });
});
