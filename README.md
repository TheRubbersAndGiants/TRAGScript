<div align="center">
  <img src="./icon.svg" width="112" alt="TRAGScript Logo" />
  <h1>TRAGScript</h1>
  <p><strong>A multi-syntax, ActionScript-inspired web scripting language from <em>The Rubbers and Giants</em>.</strong><br/>Compile <code>.tgs</code>, <code>.trag</code>, and <code>.tragscript</code> to clean ES2022&ndash;ES2026 JavaScript, TypeScript, or ActionScript.</p>

  <p>
    <a href="https://github.com/TheRubbersAndGiants/TRAGScript"><img src="https://img.shields.io/badge/version-v1.12.0-e11d48?style=flat-square&labelColor=232020" alt="Version v1.12.0" /></a>
    <a href="https://npm.io/package/tragscript"><img src="https://img.shields.io/npm/v/tragscript?style=flat-square&label=npm&labelColor=232020&color=BFAFAF" alt="npm" /></a>
    <a href="https://marketplace.visualstudio.com/items?itemName=SunlitGold.tragscript-language"><img src="https://img.shields.io/badge/VS%20Code-Extension-5c4949?style=flat-square&labelColor=232020" alt="VS Code Extension" /></a>
    <a href="#standard-library"><img src="https://img.shields.io/badge/stdlib-37%20modules-BFAFAF?style=flat-square&labelColor=232020" alt="37 Stdlib Modules" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-5c4949?style=flat-square&labelColor=232020" alt="License MIT" /></a>
  </p>

  <p>
    <a href="https://tragscript.ontrag.fyi">Website</a> &nbsp;&bull;&nbsp;
    <a href="https://tragscript.ontrag.fyi/docs/">Docs</a> &nbsp;&bull;&nbsp;
    <a href="https://tragscript.ontrag.fyi/stdlib/">Stdlib</a> &nbsp;&bull;&nbsp;
    <a href="https://tragscript.ontrag.fyi/cli/">CLI</a> &nbsp;&bull;&nbsp;
    <a href="https://tragscript.ontrag.fyi/llms.txt">llms.txt</a>
  </p>
</div>

---

TRAGScript is a web scripting language from *The Rubbers and Giants*. This repository contains `tragc`, a TypeScript transpiler that compiles `.tgs`, `.trag`, and `.tragscript` source files to clean ES2022 JavaScript (and more).

> **Note:** Yes, this compiler was vibe-coded with AI! I designed the syntax rules, chose the features, and tested everything to build a fun, modern ActionScript-inspired language anyone can use.

## v1.11.0

- **`trag/puter` (37th stdlib module):** Zero-config browser + CLI-safe wrapper for [Puter.js](https://puter.com). In browser it auto-injects `https://puter.com` and awaits readiness; in Node/Bun it uses in-memory KV/FS fallbacks and clear errors for browser-only AI/auth calls (so `tragc check/run` and tests never crash).
- **Puter API surface:** `puterReady()`, `puterChat(prompt, opts?)`, `puterTxt2Img(prompt)`, `puterKvSet/Get/Del/List()`, `puterFsWrite/Read/Mkdir/ReadDir()`, `puterSignIn/SignOut/User/IsSignedIn()`.
- **`trag/sbm` upgraded to Sunlit Bitmap 2.0 (backwards-compatible):** keeps v1 `parseSbm`/`toSbm`/`sbmToSvg` behavior, and adds v2 text parsing (`@title/@author/@fps/@pivot/@hitbox/@tags/@custom/@palette/@layer/@frame/@anim`, named colors, RLE `color*N`/`N*color`/`Ncolor`, `repeat N:`, alpha-composited layers/frames) plus `decodeSbmBinary(bytes)` for `SBM\x02` zlib binaries and `getSbmAnimFrames(parsed, animName)`.

## v1.10.0

- **Interfaces & structural typing:** `interface` declarations (`interface Drawable { function draw(): void; x: double }`) with structural conformance checked on `implements` and interface-typed vars/params/returns; interfaces are erased in JS/TS output.
- **Class accessors:** `get` / `set` accessors (`get area(): double { ... }`, `set width(v: double) { ... }`) type-checked and emitted as native ES2022 accessors.
- **`defer`:** `defer` statements (`defer cleanup()` / `defer { ... }`) run at block/function scope exit in LIFO order (lowered via `try/finally`), including on `return`/`throw`.
- **Fixed-width integer runtime semantics:** explicit `byte`/`int`/`uint`/`long`/`ulong` targets apply wrapping on initialization, assignment, compound assignment, and explicit casts (`byte` mask, `int` 32-bit signed, `uint` 32-bit unsigned, `long`/`ulong` 64-bit wrapping).
- **LSP navigation:** `tragc lsp` supports `textDocument/definition`, `textDocument/references`, `textDocument/rename`, and `textDocument/prepareRename` across current/open/imported `.tgs`/`.trag`/`.tragscript` files.
- **New stdlibs:** `trag/tilemap` (`TileMap`, collision/visibility helpers, CSV loading), `trag/ecs` (`World` entity/component/system), `trag/ai` (A* pathfinding, `StateMachine`, behavior trees, 2D steering, and OpenAI-compatible `chatComplete`/`createChatSession` via `fetch`).
- **Tooling:** `make tree` generates `TREE.md` (project file tree + line counts for AI/code navigation).

## v1.8.7

- **Ambient typed arrays & `DataView`:** `ArrayBuffer`, `DataView`, `Uint8Array`, `Int8Array`, `Uint16Array`, `Int16Array`, `Uint32Array`, `Int32Array`, `Float32Array`, and `Float64Array` are pre-registered as ambient globals/types in the checker. Supports `new Uint8Array(len)`, `new Int16Array(len)`, `new Float32Array(len)`, `new DataView(buf.buffer)`, numeric indexing `arr[i]` (read & write), `.length`, `.buffer`, `.set(...)`, `.subarray(...)`, `.slice(...)`, and `DataView` methods (`setUint32`, `setInt16`, `setUint16`, `getUint32`, `getInt16`, `getUint16`).
- **Polyglot `#` string/comment safety:** `#` inside string literals (e.g. `"G#5"`, `'#ff0000'`) inside `jscode` / `tscode` / `ascode` / `csharpcode` / `swiftcode` / `kotlincode` / `dartcode` blocks is preserved and never treated as a line comment. (`#` line-comment skipping remains for Python/Ruby/Coffee polyglot blocks, where it is valid.)
- **Pure-TRAGScript `renderKeygenWav`:** `trag/synth`'s `renderKeygenWav(bpm: double = 150.0, sampleRate: int = 44100): Uint8Array` is rewritten in 100% pure TRAGScript (no `jscode`), implementing the 4-channel ProTracker `.MOD`-style stereo chiptune generator (12.5% pulse lead pluck, 3-note chord arp, octave triangle bass, and 8-bit noise percussion) with a valid stereo 16-bit PCM WAV (`RIFF`/`WAVE`).
- **`parseScore` fraction durations:** `trag/synth` `parseScore` supports musical fraction durations alongside `:beats` (e.g. `"C5/16"` = 0.25 beats, `"E5/8"` = 0.5 beats, `"G5/4"` = 1.0 beat).

## v1.8.5

- **`lav init` defaults to `.tgs`:** `lav init [dir] [--web] [--force]` now scaffolds `trag.config.tgs` and `src/main.tgs` by default (with `--web`: `index.html` + `assets/trag/app.tgs` referencing `<script type="module" src="./assets/trag/app.js"></script>`). Use `--json` for legacy `trag.config.json` + `src/main.trag` (or `assets/trag/app.trag` with `--web`).
- **`trag/synth` (chiptune & Web Audio, browser-safe):** `Lib/synth.trag` + embedded stdlib module for zero-dependency chiptune synthesis. Exports `noteToFreq(note)`, `parseScore(score, defaultOctave=4)`, `renderWav(score, options={})` (16-bit mono PCM WAV bytes as `Uint8Array`; `square`/`triangle`/`sawtooth`/`sine`/`noise`, configurable `bpm`/`sampleRate`/`volume`/decay envelope), `playChiptune(score, options={})` (browser `AudioContext` / `webkitAudioContext`, graceful fallback in headless environments), and `DEMO_ARPEGGIO` (original royalty-free fast square-wave keygen-style arpeggio).
- **Helpful exponentiation hint:** using `^` / `^=` on integer expressions emits a non-fatal `BITWISE_XOR_HINT` warning: `'^'` is bitwise XOR in TRAGScript (and JavaScript); use `**` / `**=` for exponentiation.

## v1.8.4

- **Exponentiation operators:** `**` (right-associative, higher precedence than unary `-` / `*` / `/` / `%`, matching JavaScript `a ** b ** c` -> `a ** (b ** c)`) and compound assignment `**=`. Type-checks on numeric types (`int`, `uint`, `long`, `ulong`, `float`, `double`, `byte`, `dynamic`) returning `double` (or `int` when both operands are `int`). Emits `**`/`**=` for JS/TS targets and `Math.pow(...)` / `x = Math.pow(x, b)` for ActionScript (`as2`/`as3`) targets.

## v1.8.3

- **DOM selector shorthands:** `$("#id")` / `$(".btn")` lower to `document.querySelector(...)` (typed as `HTMLElement?` / `HTMLElement | null`) and work with optional chaining like `$("#btn")?.addEventListener("click", handler)`. `$$(".item")` lowers to `Array.from(document.querySelectorAll(...))` (typed as `HTMLElement[]`).
- **Selector string prefix:** `$"#id"`, `$".btn"`, `$'anima-player'`, and `$'...'`/`$"..."` (including `#{...}` interpolation inside `$"..."`) lower directly to `document.querySelector(...)`. `$` remains a normal identifier prefix when followed by identifier characters (e.g. `$count`).
- **`trag/sbm` (Sunlit Bitmap, https://github.com/TheRubbersAndGiants/sbm):** `Lib/sbm.trag` + embedded stdlib module for the Sunlit Bitmap (`sbm<width>!<pixels>`) format. Supports all 13 presets (`r`,`o`,`y`,`g`,`t`,`u`,`i`,`v`,`p`,`h`,`l`,`w`,`x`), channel modifiers (`r+g22` -> `#ff1600`, `w-r50`, clamped 0..255), raw `#rrggbb`/`#rrggbbaa` colors, and `'s'` custom preset via `customHex`. Exports `parseSbm(source, customHex="")`, `toSbm(width, pixels, customHex="")`, and `sbmToSvg(source, pixelSize=16, customHex="")`.
- **`trag/vector` (TRAG-Vector `.tvec` / `.fla`, https://github.com/TheRubbersAndGiants/TRAG-Vector):** `Lib/vector.trag` + embedded stdlib module (100% browser-safe). Exports `isInFrustum(bounds, viewport)`, `parseTvecManifest(jsonOrObj)`, `createTvecPlayer(options)` (`play`/`pause`/`seek`/`step`/`visibleLayers`), and `compileFla(flaPath, outTvecPath)` which shells out to the `trag-vector` CLI in Node/Bun with a clear install hint when unavailable.

## v1.8.1

- **Build integrity manifest (SRI):** set `integrity` in `trag.config.tgs` / `trag.config.trag` / `trag.config.json` / `package.json` (`"trag"` / `"tragscript"`) to `"sha256"`, `"sha384"`, `"sha512"`, or an array (e.g. `["sha256", "sha512"]`), or pass `--integrity <algo>` to `tragc build` (comma-separated supported, e.g. `--integrity sha256,sha512`). When enabled, `tragc build` computes digests for every emitted `.js`/`.ts`/`.as`/`.css` file and writes `trag.manifest.json` in `outputDir` with `bytes`, `hex` (`sha256`/`sha384`/`sha512`), and a W3C Subresource Integrity `sri` string (e.g. `"sha256-<base64>"`) ready for `<script type="module" src="..." integrity="...">`.
- **Source maps:** `sourceMap?: boolean` (default `true`) in project configs controls source map emission. Use `--no-sourcemap` on `tragc <file>` or `tragc build` to disable `//# sourceMappingURL=...` output.

## v1.8.0 (Part 2)

- **Primary formats:** `.tgs` (recommended) and `trag.config.tgs` (clean JSON-inspired config). `.trag`/`.tragscript` and `trag.config.json`/`package.json` remain supported.
- **Targets:** `es2022` (default), `es2023`, `es2024`, `es2025`, `es2026`, `ts`, `ts7.1.2`, `as`/`as3`, `as2`.
- **Styles:** `expanded` (default), `compressed`, `baremin`.
- **Primary idiomatic style:** `var x = 0` + `loop { x += 1; puts(x); break if x == 5 }` (other forms remain supported).
- **7-Pillar Creed:** TIMTOWTDI, DRY, ELIW, KISS, POLA, DWIM, WIBNI.
- **Standards compliance:** ECMA-262 (ES2022 default target), ISO 8601 (date/time), ISO/IEC 21778 (JSON).
- **New stdlib modules:** `trag/r`, `trag/q`, `trag/quantum`, `trag/red`, `trag/cobol`, `trag/speedcode`, `trag/contract` (plus ISO 8601 `parseIso`/`toIsoDate` in `trag/time`).
- **ELIW ergonomics (additive):** natural-English clauses (`equals`/`gains`/`loses`/`in a loop ... end of loop`), Go/Swift `defer`, Gleam/Elixir `|>`, Python/Jython comprehensions + `in`/`not in` + `from ... import ...` + `System.out.println`, S/R `<-` + `seq`/`.mean`/`.median`/`.sd`, COBOL `DISPLAY`/`MOVE`/`ADD TO`/`SUBTRACT FROM`, Speedcode `PRINT`/`STOP`/`SQRT`/`SIN`/`COS`/`EXP`/`LOG`/`ABS`, Red `probe`/`rejoin`/`either`, V `mut`/`assert`/`dump`/`or { ... }` fallback, Z++ `schema`/`require`/`ensure`, Q `til`/`avg`/`med`/`dev`/`prd`/`distinct`/`show`, Q# `operation`/`Message`/`Fact`/`measure`.
- **ES2023–ES2026 built-in type support:** Array (`toSorted`/`toReversed`/`toSpliced`/`with`/`findLast`/`findLastIndex`), `Object.groupBy`/`Map.groupBy`, `Promise.withResolvers`/`Promise.try`, `RegExp.escape`, Set methods (`union`/`intersection`/`difference`/`symmetricDifference`/`isSubsetOf`/`isSupersetOf`/`isDisjointFrom`).

## Learn TRAGScript in 5 Minutes (Beginner's Guide)

### 1. Hello, world

```trag
puts("Hello, TRAGScript!")
```

`puts`, `print`, and `trace` all print to the console. Save the file as `hello.trag` and run it with `tragc run hello.trag`.

### 2. Variables and types

```trag
const name: String = "Trag"
var score: int = 10
score += 5
puts("#{name} has #{score} points")
```

Use `const` (or `let`) for values that never change and `var` for mutable values. Common types include `int`, `double`, `float`, `bool`, `String`, arrays like `int[]`, and `dynamic` (written `*` or `dynamic`) when a value can be anything.

### 3. Functions and control flow

```trag
function greet(who: String = "world"): String {
  return "Hello, #{who}!"
}

if (score > 20) {
  puts("Nice score!")
} else {
  puts("Keep going!")
}

for (const i of 0..<5 step 1) {
  puts(i)
}
```

Functions can infer return types, take default values, and use rest parameters. `if`, `else`, `while`, `for`, `match`, and postfix `if` are available. Ranges work with both inclusive `0..5` and exclusive `0..<5`, plus an optional `step` (including negative steps).

### 4. Collections and loops

```trag
const numbers = [1, 2, 3, 4]
const doubled = numbers.map((n: int) => n * 2)
const [first, ...rest] = doubled
const { x, y = 0 } = { x: 10 }

puts(first, rest, x, y)
```

Arrays and objects support literals, indexing, and destructuring with array/object patterns, default values, and rest elements. Array helpers include `.push`, `.pop`, `.slice`, `.map`, `.filter`, `.join`, and sorting helpers.

### 5. Objects, classes, and modules

```trag
// point.trag
export class Point {
  constructor(public x: double, public y: double) {}

  function length(): double {
    return Math.sqrt(this.x * this.x + this.y * this.y)
  }
}
```

```trag
// main.trag
import { Point } from "./point.trag"

const p = new Point(3, 4)
puts(p.length())
```

Classes support fields, methods, constructors (including parameter properties), inheritance with `extends`/`super`, and `new`. Import local `.trag`/`.tragscript` files, package modules in `.trag_modules`, or built-ins such as `import { readText } from "trag/fs"`.

### 6. Errors and async

```trag
async function load(url: String): dynamic {
  const response = await fetch(url)
  return await response.text()
}

try {
  const text = await load("https://example.com")
  puts(text.length)
} catch (error) {
  puts("Request failed: #{error}")
}
```

Use `try`/`catch`/`finally` and `throw` for errors. Functions become asynchronous when they contain `await` or `sleep`/`wait`; callers automatically await async calls. Runtime errors from `tragc run` are mapped back to the original `.trag` line with a source snippet.

### 7. Run, build, and ship

```bash
tragc run hello.trag          # compile and execute with source-mapped errors
tragc hello.trag -o hello.js  # emit ES2022 JavaScript
tragc build                   # compile a web project
tragc app hello.trag -o hello # bundle a standalone executable (requires Bun)
```

`tragc run` executes a script immediately. `tragc build` compiles a folder for the web, and `tragc app` bundles the entry script and its imports into a standalone native executable (`tragc exe` is a backwards-compatible alias). The compiler output is plain ES2022 JavaScript, so it also runs in browsers and Node/Bun after emitting files.

![TRAGScript Compiler Pipeline](./assets/readme-pipeline.svg)

## Install

```bash
npm install -D tragscript
# or globally
npm install -g tragscript
```
[TRAGScript extension on the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=SunlitGold.tragscript-language) (`ext install SunlitGold.tragscript-language`), or launch the local wrapper in [`editors/vscode/`](editors/vscode/) with `code --extensionDevelopmentPath=editors/vscode .`.

## Usage

```bash
tragc <file.trag|file.tragscript>
tragc <file.trag|file.tragscript> -o <out.js>
tragc <file.trag|file.tragscript> --stdout
tragc <file.trag|file.tragscript> --check
tragc -e <code>
tragc eval <code>
tragc repl
tragc run <file.trag|file.tragscript> [--watch]
tragc app <file.trag|file.tragscript> [-o <outfile>] [--embed <file>...]
tragc exe <file.trag|file.tragscript> [-o <outfile>] [--embed <file>...]  # alias for app
tragc fmt <file|dir> [--check]
tragc switch <file|dir> [--out <dir>] [--overwrite]
tragc test [path] [--watch]
tragc lsp
```

`tragc run` compiles the script and its module graph to temporary `.mjs` modules and executes the entry. Pass `--watch` (`-w`) to re-run when `.trag` files change. Compilation emits an inline V3 source map by default, and runtime stack frames are mapped back to the original `.trag`/`.tragscript` file, line, column, and source snippet. If the compiler emits a `POTENTIALLY_MALICIOUS` or `INFINITE_LOOP` warning while running interactively, it asks `Are you sure you want to run this script? [y/N] ` before executing.

`tragc app` bundles the entry script plus relative, `.trag_modules`, and `trag/*` library imports into a standalone native executable using `bun build --compile` (Bun must be installed and on `PATH`). Pass `--embed <file>` (repeatable) to bundle asset files into the executable. `tragc exe` is a backwards-compatible alias for `tragc app`.

`tragc eval` (`tragc -e <code>`) compiles and runs a TRAGScript snippet inline. `tragc repl` starts an interactive session with persistent state, expression printing, `.clear`, and `.exit`.

`tragc test` discovers and runs `*.test.trag` / `*_test.trag` files (or a specific file). Pass `--watch` (`-w`) to rerun on changes.

### Building a web project

```bash
tragc build
tragc build <dir>
tragc serve
tragc serve <dir> --port 8080
```

`build` recursively compiles every `.trag` and `.tragscript` file to `.js` alongside the source, or into `outputDir` while preserving the relative directory structure. `.scss` and `.sass` files are compiled to `.css` with Dart Sass. A leading Jekyll front-matter block (`--- ... ---`) is stripped from source files before compilation.

Project configuration is read from a `"trag"` (or `"tragscript"`) field in `package.json`, falling back to `trag.config.json`. Supported fields are `inputDir`, `outputDir`, and `exclude` glob patterns. When `inputDir` is omitted, `./assets/trag` is used if it exists, otherwise the current directory. Compilation failures report diagnostics using `file:line:column: error: message` and exit with status `1` while still emitting valid files.

`serve` compiles the project, watches for changes, and serves the source directory over HTTP (port `3000` by default). It compiles `.trag`/`.tragscript` files to `.js` and `.scss`/`.sass` files to `.css` on every change, strips front matter from served HTML pages, and injects a Server-Sent Events live-reload client before `</body>`.

## Modules

TRAGScript compiles multi-file libraries to native ES modules:

```trag
// greeting.tragscript
export const greeting = "Hello"

export function greet(name: String): String {
  return "#{greeting}, #{name}!"
}

export class User {
  constructor(var name: String) {}
  function label(): String { return this.name.upcase }
}
```

```trag
// main.trag
import { greet, User } from "./greeting.tragscript"
import * as Greeting from "./greeting.tragscript"

const user = new User("trag")
puts(greet(user.label()))
puts(Greeting.greet("namespace"))
```

- `export` is supported on top-level `function`, `class`, `const`, `let`, and `var` declarations, including `export async function`.
- Imports support named bindings (`import { A, b } from "./path.trag"`), optional named aliases (`A as Alias`), and namespaces (`import * as Ns from "./path.tragscript"`).
- Module paths must be relative and end in `.trag` or `.tragscript`, or use the built-in library prefix `trag/<name>` (for example `import { lerp, Vec2 } from "trag/math"` or `import * as Py from "trag/python"`). The compiler reads the imported files, checks exported functions/classes/values across modules, and rejects circular imports with the cycle path.
- Built-in libraries live in [`Lib/`](Lib/) and are resolved to `Lib/<name>.trag` or `Lib/<name>.tragscript`; see [`Lib/README.md`](Lib/README.md) for the included modules and how to add one.
- Emitted imports rewrite relative `.trag` and `.tragscript` specifiers to `.js`. `tragc build` emits all modules with matching relative paths, so the generated output runs directly in browsers (`<script type="module">`), Bun, and Node (use `"type": "module"` or `.mjs` hosting for Node).
- Warnings detected in a dependency are propagated to the entry module's `compile()` result.

![TRAGScript v1.12.0 Ecosystem](./assets/readme-ecosystem.svg)

## Standard Library

TRAGScript ships with **38 built-in stdlib modules** under [`Lib/`](Lib/) (also embedded in the compiler via `src/stdlib.ts` for browser-safe, offline resolution). Import them with the `trag/<name>` prefix:

```trag
import { lerp, Vec2 } from "trag/math"
import { aStar, StateMachine } from "trag/ai"
import { TileMap } from "trag/tilemap"
import { World } from "trag/ecs"
import { puterChat, puterKvGet } from "trag/puter"
import { packThought, unpackThought, createThoughtBus } from "trag/aitl64"
```

| Area | Modules |
| --- | --- |
| **Core utilities** | `trag/math`, `trag/random`, `trag/regex`, `trag/json`, `trag/csv`, `trag/time`, `trag/color`, `trag/collections`, `trag/test` |
| **System & I/O** | `trag/fs`, `trag/os`, `trag/path`, `trag/env`, `trag/http`, `trag/db`, `trag/channel` |
| **Game & graphics** | `trag/tilemap` (tile grids, collision/visibility, CSV), `trag/ecs` (lightweight World/entity/component/system), `trag/ai` (A*, state machine, behavior trees, steering, OpenAI-compatible chat), `trag/synth` (chiptune/Web Audio WAV), `trag/sbm` (Sunlit Bitmap v1+v2: text/`.sbm` decode, layers/frames/anims), `trag/vector` (TRAG-Vector `.tvec`/`.fla`), `trag/gui` |
| **Data & numerics** | `trag/bignum`, `trag/save`, `trag/contract` |
| **Cloud & web** | `trag/puter` (Puter.js wrapper: AI chat/txt2img, KV, FS, auth; browser auto-inject + CLI-safe fallbacks) |
| **Interop / runtime** | `trag/aitl64` (64-bit AI Thought Lane register codec + dual-backend `TRAGThoughtBus`: bun:ffi native when available, in-memory seqlock/ring-buffer fallback for Node/browser/CI) |
| **Polyglot / domain** | `trag/python`, `trag/ruby`, `trag/lua`, `trag/r`, `trag/q`, `trag/quantum`, `trag/red`, `trag/cobol`, `trag/speedcode` |
| **UI** | `trag/tui` |

- **v1.12.0 additions:** `trag/aitl64` (64-bit thought register codec + `TRAGThoughtBus`), `match` `default =>` alias and `return` inside match arms, and Windows drive-letter path-doubling fixes for `tragc run`/`tragc app`.
- **v1.11.0 additions:** `trag/puter` (Puter.js cloud wrapper) and upgraded `trag/sbm` (Sunlit Bitmap 2.0 text/binary parsing, animations, composited layers).
- **v1.10.0 additions:** `trag/tilemap`, `trag/ecs`, and `trag/ai` (A* pathfinding, `StateMachine`, behavior trees, 2D steering, and OpenAI-compatible `chatComplete`/`createChatSession` via `fetch`).
- Built-in libraries are resolved to `Lib/<name>.trag`; see [`Lib/README.md`](Lib/README.md) for module details and contribution guidance.

## Switching to TRAGScript (for TypeScript/JS, Python & Ruby Developers)

TRAGScript keeps familiar braces, `const`/`var`, and Ruby-style `do ... end` blocks, so you can bring existing code across in one command:

```bash
tragc switch ./src                      # converts .ts/.tsx/.js/.jsx/.mjs/.py/.rb/.lua to .trag
tragc switch ./app.py --out ./trag      # writes converted files into ./trag
tragc switch ./lib --overwrite          # replaces existing .trag outputs
```

`switch` auto-detects the language from the file extension, recursively walks directories (skipping `node_modules`, `.git`, `dist`, and `.trag_modules`), writes `.trag` files, prints a converted-file summary, and lists manual-review notes for language-specific constructs.

### TypeScript / JavaScript

| TypeScript / JavaScript | TRAGScript |
| --- | --- |
| `const n: number = 1` | `const n: double = 1` |
| `name: string` | `name: String` |
| `active: boolean` | `active: bool` |
| `value: any` | `value: *` |
| `a === b` / `a !== b` | `a is b` / `a isnt b` |
| `console.log(value)` | `say(value)` |
| `type User = { ... }` | stripped (types are structural) |
| `interface User { ... }` | `declare class User { ... }` |
| `import { x } from "./mod.ts"` | `import { x } from "./mod.trag"` |

### Python

| Python | TRAGScript |
| --- | --- |
| indentation blocks | `{ ... }` blocks |
| `def greet(name):` | `fn greet(name) {` |
| `elif condition:` | `elsif (condition) {` |
| `None` / `True` / `False` | `null` / `true` / `false` |
| `print(value)` | `say(value)` |
| `for i in range(a, b):` | `for (i in a..<b) {` |
| `for item in items:` | `for (item of items) {` |
| `f"hi {name}"` | `"hi #{name}"` |
| `# comment` | `// comment` |

### Ruby

| Ruby | TRAGScript |
| --- | --- |
| `def foo(a, b)` | `fn foo(a, b) do` |
| `puts "hi"` | `say("hi")` |
| `nil` | `null` |
| `unless cond` | `if not (cond)` |
| `@field` | `this.field` |
| `elsif` | `elsif` |
| `# comment` | `// comment` |

### Lua

`tragc switch` also converts Lua files: `local x = 1` becomes `var x = 1`, `function foo(a, b)` becomes `fn foo(a, b) do`, `elseif` becomes `elsif`, `then` becomes `do`, `~=` becomes `isnt`, `..` string concatenation becomes `+`, `print(...)` becomes `say(...)`, and `--` comments become `//`.

### Formatting: `tragc fmt`

```bash
tragc fmt src/                  # format every .trag/.tragscript file under src/
tragc fmt src/main.trag         # format one file
tragc fmt src/ --check          # CI check: exits 1 if any file would change
```

`fmt` applies 2-space indentation across `{ ... }` and `do ... end` blocks, trims trailing whitespace, normalizes binary operator spacing, and guarantees a single trailing newline. `--semicolons` adds statement semicolons; `--no-semicolons` removes trailing ones.

### Testing: `tragc test` and `trag/test`

```bash
tragc test                      # discovers *.test.trag and *_test.trag recursively
tragc test src/math.test.trag   # run a specific file
tragc test tests/               # run every test file in a directory
```

The built-in `trag/test` module exports `test`, `describe`, `assert`, `assertEqual`, `assertNotEqual`, `assertThrows`, and `runTests`:

```trag
import { test, describe, assertEqual, assertThrows } from "trag/test"

describe("math", () => {
  test("adds", () => {
    assertEqual(1 + 1, 2)
  })
  test("throws on bad input", () => {
    assertThrows(() => { throw new Error("boom") })
  })
})
```

Each file runs in its own process with `trag/test` automatically executing registered tests. Results print `✓` / `✗` checkmarks with timings, runtime failure stacks are mapped back to the original `.trag` source, and `tragc test` exits with status `1` when any test fails.

### Editor support: `tragc lsp`

`tragc lsp` starts a JSON-RPC language server over stdio using `Content-Length` framing. It supports:

- `initialize`
- `textDocument/didOpen`, `didChange`, and `didSave`, with live `textDocument/publishDiagnostics` for errors and warnings using exact line/column ranges
- `textDocument/hover` for inferred and declared signatures of variables, functions, classes, and `trag/*` imports
- `textDocument/completion` for keywords, in-scope declarations, built-in array/string methods, and `trag/*` standard library modules

The VS Code extension in [`editors/vscode/`](editors/vscode/) launches `tragc lsp` automatically for `.trag` and `.tragscript` files with zero external npm dependencies.


## v1.7.0

- **Compile-time safety:** Nullable types (`T?` / `T | null`) with null-access checks and `!= null` narrowing, exhaustive `switch` checks on `enum` values, and unreachable-code diagnostics after `return`/`throw`/`break`/`continue`.
- **Interactive REPL & inline eval:** `tragc repl` (persistent session state, expression printing, `.clear`, `.exit`) and `tragc -e <code>` / `tragc eval <code>`.
- **Watch mode & embedded assets:** `--watch` (`-w`) on `tragc run` and `tragc test`, plus repeatable `--embed <file>` on `tragc app`.
- **New stdlib modules & helpers:** `trag/db` (`openDb`, `Database` SQLite wrapper), `trag/channel` (`createChannel`, `Channel`, `parallel`, `race`), `trag/env` (`loadEnv`), `trag/http` (`sendJson`, `sendHtml`, `sendText`, `readBody`), and `trag/os` (`openUrl`).
- **Smarter compiler diagnostics:** Actionable hints for backticks (`` ` `` -> `"""..."""`), `init` vs `constructor` on classes, `for x in array` index vs `for x of array` element mismatches, and reserved-keyword identifiers.

## v1.6.0

- **Native app bundling:** `tragc app <file.trag|file.tragscript> [-o <outfile>]` bundles an entry script and its imports into a standalone native executable via `bun build --compile` (`tragc exe` remains as a backwards-compatible alias).

## v1.5.0

v1.5.0 makes TRAGScript easier to adopt, test, format, and edit:

- **`tragc switch`:** converts TypeScript/JavaScript, Python, Ruby, and Lua files and directories to `.trag`, with summary output and manual-review notes.
- **`tragc test` + `trag/test`:** built-in test runner and assertion library (`test`, `describe`, `assert`, `assertEqual`, `assertNotEqual`, `assertThrows`, `runTests`) with source-mapped failure stacks and per-test timings.
- **`tragc fmt`:** built-in formatter with 2-space block indentation, operator spacing normalization, trailing-whitespace cleanup, single trailing newline, and `--check` for CI.
- **`tragc lsp`:** JSON-RPC language server with live diagnostics, hover signatures, and completions for keywords, declarations, built-in methods, and `trag/*` modules.
- **VS Code LSP client:** `editors/vscode/extension.js` auto-launches `tragc lsp` for `.trag`/`.tragscript` files using only Node built-ins.
- **Migration guide:** comparison tables and walkthroughs for TypeScript/JS, Python, Ruby, and Lua developers (see [Switching to TRAGScript](#switching-to-tragscript-for-typescriptjs-python--ruby-developers)).

## v1.4.0

v1.4.0 focuses on standalone desktop/CLI workflows, better diagnostics, and a larger built-in library set:

- **Exclusive ranges and steps:** `0..<10` is exclusive, matching existing `0...10`, and range expressions accept an optional `step` (`0..10 step 2`, `0..<10 step 2`, `10..0 step -2`). Steps must be integer-typed and non-zero.
- **Destructuring upgrades:** Array/object destructuring supports defaults, nested patterns, `const`/`let`/`var`, and rest elements (`const [first, ...rest] = items`, `const { x, ...others } = obj`).
- **Complete JS/browser globals:** Added ambient support for `parseInt`, `parseFloat`, `isNaN`, `isFinite`, `Number`, `String`, `Boolean`, `Symbol`, `BigInt`, `RegExp`, `Error`, `TypeError`, `RangeError`, `PointerEvent`, `TouchEvent`, `WheelEvent`, `FocusEvent`, `InputEvent`, `CustomEvent`, `ResizeObserver`, `IntersectionObserver`, `MutationObserver`, `AbortController`, `URL`, `URLSearchParams`, `Blob`, `File`, `FileReader`, `FormData`, `Headers`, `Request`, `Response`, `crypto`, `structuredClone`, `queueMicrotask`, `atob`, and `btoa`.
- **Smarter recovery hints:** Unknown variables, functions, types, properties, and methods suggest the closest known candidate whenever the Levenshtein distance is at most 3, formatted as `(Did you mean '<closest>'?)`.
- **Multi-line method chaining:** A member access or call may start on a new line with `.` or `?.`, allowing chains such as `text.trim()\n  .toUpperCase()`.
- **Source-mapped runtime errors:** `compile()` and `tragc run` enable inline V3 source maps by default. `compile()` returns `{ code, sourceMap, modules, ... }`; `tragc run` remaps generated JS stack frames to the original `.trag`/`.tragscript` location and prints a clean source line with a caret. Pass `{ sourceMap: false }` to disable maps.
- **Standalone executables:** `tragc exe <entry.trag> [-o <outfile>]` compiles the module graph and runs `bun build --compile`. If Bun is unavailable it exits with a clear message.
- **New built-in `trag/*` libraries:**
  - `trag/fs` — `readText`, `writeText`, `appendText`, `exists`, `removeFile`, `mkdirp`, `listDir`, `readJson`, `writeJson`.
  - `trag/os` — `platform`, `arch`, `cwd`, `env`, `setEnv`, `args`, `exec`, `exit`.
  - `trag/path` — `join`, `dirname`, `basename`, `extname`, `resolve`, `normalize`.
  - `trag/http` — `getText`, `getJson`, `postJson`, `serve`.
  - `trag/tui` — ANSI `red`, `green`, `blue`, `cyan`, `yellow`, `magenta`, `bold`, `dim`, plus `box(title, text)`, `progressBar(current, total, width)`, and `hr()`.
  - `trag/json` — `parseJson`, `toJson`, `prettyJson`, `isValidJson`.
  - `trag/time` — `nowMs`, `nowSec`, `isoNow`, `formatDuration(ms)`, `elapsedSince(startMs)`.
  - `trag/random` — `randInt`, `randFloat`, `choice`, `sample`, `uuid`, `coinFlip`.
  - `trag/regex` — `matches`, `findAll`, `replaceRegex`, `splitRegex`.
  - `trag/csv` — `parseCsv`, `toCsv`.
  - `trag/color` — `rgbToHex`, `hexToRgb`, `blendHex`.
  - `trag/collections` — `Stack`, `Queue`, `Counter`, `chunk`, `zip`, `rangeList`.
  - `trag/gui` — Tcl/Tk `wish`-backed `Window(title, width, height)` with `.label`, `.button`, `.input`, `.checkbox`, `.canvas(width, height)` (`.rect`, `.oval`, `.line`, `.text`, `.clear`), `.alert`, `.setTitle`, `.close`, and `.run`. Install Tk (`brew install tcl-tk` on macOS or `apt install tk` on Debian/Ubuntu); a missing `wish` produces a clear install hint.
  - `trag/synth` — browser-safe zero-dependency chiptune/Web Audio synth: `noteToFreq`, `parseScore`, `renderWav` (16-bit mono PCM WAV), `playChiptune` (AudioContext with graceful headless fallback), and `DEMO_ARPEGGIO`.
  - `trag/tilemap` — browser-safe `TileMap` for tile grids: `setTile/getTile/isSolid/worldToTile/tileToWorld/collidesRect/fromCsv/forEachVisible`.
  - `trag/ecs` — lightweight browser-safe ECS `World`: `spawn/destroy/add/get/has/remove/query/addSystem/update`.
  - `trag/ai` — browser-safe game AI (`astar`, `StateMachine`, `BehaviorTree`/`Selector`/`Sequence`/`Condition`/`Action`, `steeringSeek/Flee/Arrive`) and LLM helpers (`chatComplete`, `createChatSession`) using OpenAI-compatible `/v1/chat/completions` endpoints via `fetch` (custom `baseUrl`, `model`, `apiKey` / `OPENAI_API_KEY`).
- **Browser safety retained:** Runtime-only Node modules use dynamic built-in lookups, so `src/compiler.ts` still bundles for browsers without static Node imports, and all library sources are embedded for offline/browser resolution.

## v1.3.0

v1.3.0 adds the **Lavender** package manager / project scaffolder (`lav`, alias `lavender`) and ambient `.d.trag` declaration files:

- **`lav init [dir] [--web] [--json] [--force]`:** scaffolds `trag.config.tgs` and a starter `src/main.tgs` by default. With `--web`, it creates `index.html` and `assets/trag/app.tgs` instead. Pass `--json` for legacy `trag.config.json` + `src/main.trag` (or `assets/trag/app.trag` with `--web`). Existing files are preserved unless `--force` is passed.
- **`lav add <spec>`:** adds a dependency. Supports GitHub shorthands (`owner/repo`, `owner/repo#ref`, `https://github.com/TheRubbersAndGiants/sbm/...`) and local path packages (`file:../my-lib`) by vendoring into `.trag_modules/<name>/`, recording the dependency in `trag.config.tgs`/`.json`, and writing `lav.lock.json`. Supports npm packages with `--npm` (or npm fallback) via `bun add` / `npm install`.
- **`lav install` / `lav i`:** installs all dependencies listed in `trag.config.tgs`/`.json` into `.trag_modules/`.
- **`lav remove <name>` / `lav rm <name>`:** removes `.trag_modules/<name>` and updates `trag.config.tgs`/`.json` and `lav.lock.json`.
- **`.trag_modules` resolution:** non-relative imports like `import { x } from "pkg-name"` resolve to `.trag_modules/<pkg-name>/index.trag` (or `src/index.trag`, or `trag.config.*` `"main"`) and are type-checked as first-class TRAGScript modules.
- **`.d.trag` ambient declarations:** `declare function ...`, `declare class ...`, `declare const/let/var ...`, and `declare interface ...` can live in `.d.trag` files. TRAGScript automatically loads `types/*.d.trag` and `.trag_modules/<pkg>/*.d.trag` before checking user code, giving external JS/npm packages static types without emitting extra JavaScript.

```bash
lav init
lav init my-app --web
lav init --json
lav add owner/repo#v1.0.0
lav add file:../my-lib
lav add lodash --npm
lav install
lav remove my-lib
```

## v1.2.0

v1.2.0 adds a bundled standard/community library under [`Lib/`](Lib/):

- **Built-in `trag/<name>` imports:** `import { ... } from "trag/math"` and namespace imports such as `import * as Py from "trag/python"` resolve to `Lib/math.trag`, `Lib/python.trag`, and any other `.trag`/`.tragscript` module in `Lib/` (including nested subdirectories).
- **Bundled libraries:** `Lib/math.trag` exports `lerp`, `clamp`, `deg2rad`, `rad2deg`, `distance2D`, and the `Vec2` struct with `length`, `add`, `scale`, and `distanceTo`; `Lib/python.trag` exports `range`, `enumerate`, `len`, `sorted`, `reversed`, and `sum`; `Lib/ruby.trag` exports `rand`, `clamp`, and `repeatStr`; `Lib/lua.trag` exports `tableInsert`, `tableRemove`, and `tableConcat`.
- **Browser-safe resolution:** Library sources are also embedded via `src/stdlib.ts` with Bun's text loader, so `trag/<name>` imports resolve in browser builds without filesystem access. Contributor instructions live in [`Lib/README.md`](Lib/README.md).

## v1.1.0

v1.1.0 is a strictly additive, backwards-compatible TIMTOWTDI expansion:

- **Polyglot blocks:** Added `luacode`, `pythoncode` / `pycode`, `rubycode` / `rbcode`, `dartcode`, `swiftcode`, `kotlincode`, `csharpcode`, and `cscode` raw blocks with browser-safe lowerings to JavaScript. Malicious-code scanning now also covers `os.execute`, `io.popen`, `subprocess`, and `Process.Start`.
- **Two.js:** Added the ambient `Two` global alongside `THREE` and browser globals, plus default imports via `import Two from "two.js"`.
- **Infinite-loop warnings:** `sleep(0)` / `wait(0)` (and other numeric literal arguments `<= 0`) no longer count as throttling, and statically falsy guarded `break` / `return` statements (e.g. `break if false`, `if 0 is 1 { break }`, `if 5 == 1 { return }`) are treated as unreachable when deciding whether an infinite loop exits.
- **Ruby/Lua `do ... end` blocks:** Functions/methods, classes/structs/impls/interfaces, `if`/`elsif`/`else`, `while`/`until`/`loop`, `for ... do ... end`, and `try`/`catch`/`finally` accept `do ... end` bodies. Trailing Ruby call blocks work with `items.each do |x| ... end`, `items.map do (x) ... end`, and `5.times do ... end`. `do` / `end` remain valid property names after `.` and `?.`, and `do { ... } while (cond)` is preserved.
- **Keyword/literal aliases:** `self` → `this`, `None` → `null`, `True` → `true`, `False` → `false`, `pass` as a no-op, `elseif` → `elsif`, `local` → `let`, `val` → `const`, `fun` → `function`, `when` / `switch` → match, `raise` → `throw`, and `except` → `catch`. All aliases remain valid as property names after `.` / `?.`.
- **Type aliases:** `str` → `String`, `Int` → `int`, `UInt` → `uint`, `Float` → `float`, `Double` → `double`, `Boolean` → `bool`, `i32` / `i64` → `int` / `long`, `u32` / `u64` → `uint` / `ulong`, `f32` / `f64` → `float` / `double`, `Unit` → `void`, and `number` → `double`.
- **Built-ins and helpers:** `println`, `echo`, and `say` compile to `console.log`; `.append` → `.push`, `.contains` → `.includes`, `.strip` → `.trim()`, `.lower` / `.upper` → `.toLowerCase()` / `.toUpperCase()`, and `.len` → `.length` for arrays, strings, and dynamic values. `.tap(callback)` works on any value: it calls the callback with the receiver and returns the receiver.
- **Operators and literals:** Confirmed runtime/type support for `??=`, `||=`, `&&=`, hex/binary/octal numeric literals with underscores (`0xff`, `0b1010`, `0o17`, `1_000`), and `n.times` with the new aliases.
- **Editor syntax:** Both TextMate grammars (and the VS Code wrapper) now highlight the new keywords, type aliases, globals, and `*code` block keywords.

## v1.0.0

v1.0.0 completes the TIMTOWTDI keyword/type/literal alias pass (additive, 1-to-1 mappings):

- **Declarations:** `variable` → `var`, `constant` → `const`
- **Functions/methods:** `procedure` / `sub` / `func` → `function`; `method` → `function` (class/struct/impl/interface bodies)
- **Control flow:** `repeat` → `loop`, `whenever` → `while`, `until` → negated `while (!(...))`, `otherwise` → `else`, `elif` → `elsif`, `yields` → `return`
- **Types:** `integer` → `int`, `boolean` → `bool`, `string` → `String`, `any` → `dynamic` (`*`)
- **Literals:** `nil` / `nothing` → `null`, `yes` → `true`, `no` → `false`
- **Match polish:** `match` supports `case _ => ...`, `else => ...`, and `default => ...` wildcard catch-all arms (without treating `_` as an undefined variable lookup), and `return` is allowed inside match arms (e.g. `x => return value` or block arms) to return from the enclosing function.
- **Interop polish:** `.constructor` is not accidentally rewritten for property access (fixes `Object.getPrototypeOf(...).constructor` and other inherited-property-name cases).
- All aliases remain valid as property names after `.` / `?.` (e.g. `obj.variable`, `obj.yes`).

## Language features

- **Types:** `bool`, `byte`, `int`, `uint`, `long`, `ulong`, `float`, `double`, `String`, dynamic `*` (`dynamic`), and `void` (return position only). Browser types (`HTMLElement`, `Event`, `KeyboardEvent`, `MouseEvent`), arrays (`T[]`, `Array<T>`, `Array.<T>`, `[]T`), function types, and structural object types are built in and erased in emitted JavaScript.
- **Declarations:** `const`, `let` (immutable alias), and `var` (mutable), plus `declare var`, `declare let`, and `declare const` for typed ambient bindings that emit no JavaScript. Top-level declarations can be exported.
- **Loops and warnings:** `loop { ... }` repeats until `break` or `return`, supports `continue`, and lowers to `while (true)`. `compile()` returns a `warnings` array of `{ line, column, message, code }`. An infinite loop with no `break`, `return`, or `sleep`/`wait` reports `INFINITE_LOOP` with the message `Potential infinite loop detected (no break, return, or sleep/wait)`. Destructive filesystem or shell calls report `POTENTIALLY_MALICIOUS` with the message `Warning: This code may be malicious (detected destructive filesystem or shell call)`; detection covers `os.remove`, `os.unlink`, `os.rmdir`, `os.system`, `rmSync`, `unlinkSync`, `rmdirSync`, `fs.rm`, `fs.unlink`, `child_process`, `execSync`, `spawnSync`, `Bun.spawn`, `Deno.remove`, and raw polyglot blocks.
- **Async timers and explicit async:** Ambient `sleep(seconds)` and `wait(seconds)` are built-ins that lower to an awaited timer helper (`__trag_sleep`), which is tree-shaken when unused. Functions, methods, and arrows containing `sleep`/`wait` (or `await`) become `async`, and callers automatically propagate `async` and emit `await` at call sites, including across modules. Explicit `async`/`await` syntax is supported on functions, methods, expressions, and arrows.
- **Functions:** Named functions, first-class arrow functions, and anonymous function expressions with default parameter values, rest parameters (`...args` as the final parameter), and return type inference.
- **Classes:** Typed fields, methods, constructors (`constructor` or AS4-style `function ClassName`), single inheritance (`extends`, `super`), `this`, DRY constructor parameter properties, `new` or bare class instantiation, and `?`-suffixed member names.
- **Regex literals:** JavaScript regex literals such as `/ab+c/gi` and `/[a/b]+/` are supported, with lexer context distinguishing them from division (`a / b`, `/=`, `24 / 4 / 2`).
- **Objects and arrays:** Array and object literals, indexing, member access/mutation, read-only `.length`, structural width subtyping, and collection helpers (`.each`, `.map`, `.select`).
- **TIMTOWTDI ergonomics:** `function`, `fn`, and `def` are interchangeable; `elsif` works alongside `else if`; postfix `if`/`unless` works on assignments and expression statements; `and`/`or`/`not` are word aliases. Zero-arg helpers (`.downcase`, `.upcase`, `.trim`, `.reverse`, `.shuffle`, `.first`, `.last`, `.uniq`, `.compact`, `.empty?`, and all 11 sort helpers) work as either a property or a method call.
- **DRY features:** Array/object destructuring (`const [a, b] = expr`, `const { x, y: z = d } = expr`, `const { x, ...rest } = obj`), ranges (`1..5` inclusive, `1..<5` and `1...5` exclusive) with optional `step` (`0..10 step 2`) for `for..in`/`for..of` and array range expressions (`[1..5]`), string repetition (`"ha" * 3`), and array helpers `.first`, `.last`, `.uniq`, and `.compact`. Range bounds and steps must be integer-typed (`byte`/`int`/`uint`/`long`/`ulong`/`dynamic`); steps must be non-zero.
- **Ruby + JS collection/string helpers:** `.select`/`.filter`, `.each`/`.forEach`, `.map`/`.collect`, `.include?`/`.includes`, `.empty?`/`.isEmpty`, and `.length`/`.size`/`.count`, plus typed string/array methods like `.push`, `.pop`, `.shift`, `.unshift`, `.slice`, `.concat`, `.replace`, `.replaceAll`, `.split`, `.startsWith`, `.endsWith`, `.substring`, `.toLowerCase`, and `.toUpperCase`. String/array helpers also lower on `dynamic` receivers where safe.
- **Modern JS interop:** Optional chaining (`obj?.prop`, `arr?.[i]`, `fn?.()`), nullish coalescing (`??`), `static` class fields/methods, `jscode { ... }` for raw-JavaScript statements, and `js("...")` for raw-JavaScript expressions.
- **Polyglot blocks:** Raw code blocks are transformed to JavaScript at compile time: `jscode`/`ecmacode` (raw JS), `jscriptcode` (`WScript.Echo` → `console.log`), `tscode` (TypeScript via Sucrase), `flowcode` (Flow via Sucrase), `assemblycode` (typed functions via Sucrase), `coffeecode` (CoffeeScript), and `ascode` (ActionScript packages/classes/types/`trace` lowering). Polyglot brace scanning ignores braces inside strings, templates, regexes, comments, CoffeeScript `#` comments, and `###` block comments.
- **Sorting & shuffle:** `.shuffle` (Fisher-Yates) and 11 non-mutating sort helpers: `.alphabeticalsort`, `.numericalsort`, `.quicksort`, `.mergesort`, `.heapsort`, `.bubblesort`, `.insertionsort`, `.selectionsort`, `.shellsort`, `.radixsort`, and `.countsort`. Generated `__trag_*` helpers are emitted only when used.
- **Exceptions & runtime operators:** `try`/`catch`/`finally`/`throw`, `instanceof`, and `typeof` (JS semantics; `catch` binding is typed as `dynamic`).
- **Three.js / Node / standard globals:** `THREE`, `performance`, `globalThis`, `crypto`, `Map`, `Set`, `Error`, `TypeError`, `RangeError`, `Number`, `String`, `Boolean`, `Object`, plus Node/runtime globals (`process`, `Buffer`, `__dirname`, `__filename`, `require`, `module`, `exports`, `Bun`, `Deno`) are pre-registered as ambient globals.
- **Browser QoL globals and DOM members:** `Function`, `btoa`, `atob`, `encodeURIComponent`, `decodeURIComponent`, `encodeURI`, `decodeURI`, `history`, `requestAnimationFrame`, and `cancelAnimationFrame` are pre-registered alongside `document`, `window`, `localStorage`, `sessionStorage`, `navigator`, `location`, `Math`, `JSON`, `Array`, `RegExp`, `fetch`, `URL`, `URLSearchParams`, `Date`, `Promise`, `console`, and timer functions. `HTMLElement` includes `value`, `checked`, `disabled`, `selectionStart`, `selectionEnd`, `scrollTop`, `scrollHeight`, `querySelector`, `querySelectorAll`, `prepend`, `remove`, `setAttribute`, `getAttribute`, `closest`, `parentElement`, `style`, and `classList`.
- **External package imports:** non-relative import specifiers like `import * as THREE from "three"` or `import { readFileSync } from "node:fs"` are emitted unchanged and imported bindings are treated as `dynamic` (relative `.trag`/`.tragscript` imports remain fully type-checked).
- **Built-ins:** `trace`, `puts`, and `print` compile to `console.log`. The compiler itself bundles for browsers without Node built-ins, so the browser playground can run without a server.
- **Diagnostics:** Errors report `file:line:column: error: message` with the offending source line and a `^` caret, plus actionable Levenshtein suggestions (`(Did you mean '<closest>'?)` within distance 3) and tailored hints for common mistakes. Compilation emits inline source maps by default, and `tragc run` prints source-mapped runtime frames with the original `.trag` snippet. Ambient `declare` is idempotent for already-registered globals.

See also `TREE.md` for a generated file/line-count map of the codebase.

## Syntax highlighting

A TextMate grammar is included at [`syntaxes/tragscript.tmLanguage.json`](syntaxes/tragscript.tmLanguage.json) with scope `source.tragscript` and support for both `.trag` and `.tragscript` files. It covers keywords (including `loop`, `async`, `await`, polyglot block keywords, and `declare`), built-in types and globals, Ruby-style `?` methods, `#{...}` interpolation in single- and double-quoted strings, regex literals, polyglot blocks, numbers, comments, and operators.

- **VS Code:** A lightweight extension wrapper lives in [`editors/vscode/`](editors/vscode/). Launch it for local extension development with `code --extensionDevelopmentPath=editors/vscode .`; its manifest contributes the language and references `../../syntaxes/tragscript.tmLanguage.json`.
- **Other TextMate-compatible editors** (Sublime Text, TextMate, Bat, and others): point the editor at the grammar file directly as a `.tragscript`/`.trag` language definition, or package `syntaxes/tragscript.tmLanguage.json` with your editor configuration.

## Architecture

```
Lexer -> Parser (AST) -> Module Graph -> Type Checker -> ES2022 Generator
```

- `src/lexer.ts` — tokenizer with source locations, comments, escapes, string interpolation, regex literals, and polyglot block scanning.
- `src/parser.ts` — recursive-descent parser with optional-semicolon handling, `loop`, `async`/`await`, rest parameters, regex literals, and module declarations.
- `src/checker.ts` / `src/types.ts` — static type checking, ambient/browser declarations, immutability rules, return inference, conversion rules, warning collection, async propagation, and cross-file exports.
- `src/modules.ts` — browser-safe relative module resolution, cycle detection, `.trag`/`.tragscript` support, warning propagation, and module graph checking.
- `src/polyglot.ts` — polyglot block lowering using Sucrase (`tscode`, `flowcode`, `assemblycode`), CoffeeScript, and ActionScript/JScript transformations.
- `src/codegen.ts` — ES2022 code generation, module output, auto-async/await emission, tree-shaken `__trag_sleep`, and Ruby helper lowering.
- `src/compiler.ts` — `compile` and `transpile` API returning code, AST, semantic info, and warnings.
- `src/build.ts` — recursive project builds, package/config loading, exclusions, Jekyll front-matter stripping, and Sass compilation.
- `src/cli.ts` — `tragc` command-line interface including `build`, `serve`, `run`, `app`/`exe`, `eval`/`-e`, `repl`, `fmt`, `switch`, `test`, `lsp`, plus `--watch` and `--embed`.
- `src/switch.ts` — converts TypeScript/JavaScript, Python, Ruby, and Lua sources to `.trag`.
- `src/fmt.ts` — TRAGScript source formatter (2-space indentation, operator spacing, trailing newline).
- `src/lsp.ts` — JSON-RPC language server with diagnostics, hover, and completions.
- `Lib/` — built-in `trag/*` libraries (including `math`, `fs`, `http`, `path`, `json`, `time`, `os`, `test`, `Lib/db.trag`, `Lib/channel.trag`, and `Lib/env.trag`).
- `syntaxes/` and `editors/vscode/` — TextMate grammar and VS Code language + LSP client.

## Development

```bash
bun test
bun run typecheck
bun run build
```

## Official `lav` Packages

Install community and official packages directly from GitHub with `lav add`:

| Package | Install | Description |
| :--- | :--- | :--- |
| **`trag-easing`** | `lav add TheRubbersAndGiants/trag-easing` | Smooth animation & game easing curves (`easeOutBounce`, `easeInOutQuad`, `smoothstep`, `pingPong`) |
| **`trag-2d`** | `lav add TheRubbersAndGiants/trag-2d` | 2D vectors (`Vec2`), distance, `moveToward`, and box/circle collision helpers |
| **`trag-tui`** | `lav add TheRubbersAndGiants/trag-tui` | ANSI terminal colors, Unicode boxes, and progress bars for CLI tools |
| **`trag-3d`** | `lav add TheRubbersAndGiants/trag-3d` | 3D vectors (`Vec3`), `lerp3D`, `distance3D`, and box/sphere collision helpers |
| **`trag-schema`** | `lav add TheRubbersAndGiants/trag-schema` | Lightweight runtime object & config schema validator (`validateObject`, `inRange`) |
| **`trag-router`** | `lav add TheRubbersAndGiants/trag-router` | Clean URL path and `:param` router (`Router`, `findRoute`) for `trag/http` |
| **`trag-json`** | `lav add TheRubbersAndGiants/trag-json` | Safe JSON parsing (`parseOr`), nested dot-path lookup (`getPath`), `pretty`, and `mergeObjects` |
| **`trag-crypto`** | `lav add TheRubbersAndGiants/trag-crypto` | Fast FNV-1a hashing, Hex encoding/decoding, UUID v4, and random token generation |
