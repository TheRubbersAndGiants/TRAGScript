# TRAGScript Agent Notes

## Key modules
- `src/compiler.ts` — compile/transpile entrypoint (browser-safe build target).
- `src/cli.ts` — `tragc` CLI (`build`, `serve`, `run`, `app`/`exe`, `repl`, `fmt`, `switch`, `test`, `lsp`).
- `src/build.ts` — project build pipeline.
- `src/switch.ts` — source-to-TRAGScript conversion (`tragc switch`).
- `src/fmt.ts` — formatter (`tragc fmt`).
- `src/lsp.ts` — stdio JSON-RPC language server (`tragc lsp`).
- `src/tgsproj.ts` — pure-TypeScript `.tgsproj` ZIP (store + CRC32) reader/writer.
- `src/stdlib.ts` — embedded `trag/*` stdlib sources (keep in sync with `Lib/*.trag`).

## v1.9.0 notes
- `trag/save` (`Lib/save.trag`, embedded in `src/stdlib.ts`): cross-platform key-value persistence. Browser uses `localStorage` (namespaced `tragscript:save:<slot>`); Node/Bun/native fallback stores JSON under `~/.tragscript/saves/<project-or-default>/<slot>.json` with atomic temp+rename writes and conflict detection (mtime/hash guard) to avoid clobbering external writes. Exports `store`/`load`/`remove`/`clear`/`keys` and a `save` namespace object.
- `trag/bignum` (`Lib/bignum.trag`, embedded): `BigNum` (normalized mantissa/exponent), `big(...)`, `shortNumber(val, decimals=2)` with suffixes `"" K M B T Qa Qi Sx Sp Oc No Dc Ud Dd Td Qad Qid Sxd Spd Ocd Nod Vg Ct` and scientific fallback past centillion.
- Compiler `.short` helper: `.short` property/call on numeric/bigint/dynamic (and method-named-short instances) lowers to tree-shaken `__trag_short(val, decimals=2)`.
- Safe file writes: `src/fs-safe.ts` `writeFileSafe()` (atomic temp+rename, optional mtime conflict check) used by `tragc fmt`, `tragc switch --overwrite`, `tragc build`, and lav config/lockfile/scaffold writes.
- Version bump: `1.8.9` -> `1.9.0`.

## v1.8.9 notes
- Ambient typed-array/buffer globals: `ArrayBuffer`, `DataView`, `Uint8Array`, `Int8Array`, `Uint16Array`, `Int16Array`, `Uint32Array`, `Int32Array`, `Float32Array`, `Float64Array` pre-registered in checker as ambient types/globals (type annotations resolve; `new ...(...)` works; numeric indexing/member access works as dynamic).
- Polyglot lexer: `#` is treated as a line comment only for Python/Ruby/Coffee polyglot blocks; for JS/TS/AS/C#/Swift/Kotlin/Dart blocks it is not a comment (strings are scanned before `#`), preventing brace-matching breakage.
- `trag/synth` (`Lib/synth.trag`, embedded via `src/stdlib.ts`): `renderKeygenWav(bpm=150.0, sampleRate=44100): Uint8Array` rewritten in pure TRAGScript (no `jscode`) generating a stereo 16-bit PCM WAV (4-channel ProTracker-style chiptune). `parseScore` supports fraction durations (`C5/16` = 0.25, `E5/8` = 0.5, `G5/4` = 1.0 beats) in addition to `:beats`.
- Version bump: `1.8.5` -> `1.8.9`.

## v1.8.5 notes
- `lav init [dir] [--web] [--json] [--force]` defaults to `.tgs`: scaffolds `trag.config.tgs` + `src/main.tgs` (or `index.html` + `assets/trag/app.tgs` with `--web`). `--json` scaffolds legacy `trag.config.json` + `src/main.trag` (or `assets/trag/app.trag`).
- `trag/synth` (`Lib/synth.trag`, embedded in `src/stdlib.ts`): browser-safe, zero-dependency chiptune/Web Audio synth. Exports `noteToFreq`, `parseScore`, `renderWav` (16-bit mono PCM WAV `Uint8Array`), `playChiptune` (AudioContext/`webkitAudioContext`, graceful headless fallback), `DEMO_ARPEGGIO`.
- Type-checker emits non-fatal warning `BITWISE_XOR_HINT` when `^` / `^=` is used on integer/dynamic-integral expressions: `"Note: '^' is bitwise XOR in TRAGScript (and JavaScript); use '**' or '**=' for exponentiation."`
- Version bump: `1.8.4` -> `1.8.5`.

## v1.8.4 notes
- `**` exponentiation and `**=` compound assignment: right-associative, higher precedence than unary `-` / `*` / `/` / `%` (JS-like `a ** b ** c` -> `a ** (b ** c)`).
- Type-check: numeric types (`int`, `uint`, `long`, `ulong`, `float`, `double`, `byte`, `dynamic`) -> `double` (or `int` when both operands are `int`).
- Codegen: emits `**` / `**=` for JS/TS targets; emits `Math.pow(a, b)` / `x = Math.pow(x, b)` for `as2`/`as3` targets.
- Version bump: `1.8.3` -> `1.8.4`.

## v1.8.3 notes
- Built-in DOM selector shorthands: `$("#id")` / `$(".btn")` lowers to `document.querySelector(...)` (typed `HTMLElement?`), `$$(".item")` lowers to `Array.from(document.querySelectorAll(...))` (typed `HTMLElement[]`).
- Selector string prefix: `$"#id"`, `$".btn"`, `$'...'` (including `#{...}` interpolation in `$"..."`) lower to `document.querySelector(...)`.
- `$` remains a normal identifier prefix when followed by identifier chars (e.g. `$count`).
- `trag/sbm` (`Lib/sbm.trag`) provides Sunlit Bitmap helpers: `parseSbm`, `toSbm`, `sbmToSvg` (https://github.com).
- `trag/vector` (`Lib/vector.trag`) provides TRAG-Vector helpers: `isInFrustum`, `parseTvecManifest`, `createTvecPlayer`, `compileFla` (Node/Bun shell-out to `trag-vector` CLI, browser-safe) (https://github.com/TheRubbersAndGiants/TRAG-Vector).

## v1.8.1 notes
- `tragc app <entry.trag|project.tgsproj> [-o <outfile>]` is the primary native build command; `tragc exe` is a silent backwards-compatible alias.
- `tragc run` and `tragc app` accept `.tgsproj` projects by unpacking to a temp dir and using `scripts/main.trag`.
- `.tgsproj` is a real ZIP archive (store + CRC32, no dependencies) containing `project.json`, `world.json` (`nodes: []` by default), and `scripts/main.trag` plus any `scripts/*.trag`.
- Project builds support optional `sourceMap?: boolean` (default `true`) in `trag.config.tgs`/`.trag`/`.json`/`package.json` and `--no-sourcemap` on `tragc <file>` / `tragc build`.
- Project builds support optional `integrity` (`"sha256"`, `"sha384"`, `"sha512"`, or an array) in config and `--integrity <algo>` on `tragc build`; when enabled, `trag.manifest.json` is emitted in `outputDir` with `bytes`, `hex`, and W3C SRI strings for each emitted `.js`/`.ts`/`.as`/`.css` file.

## Constraints
- Keep `bun build src/compiler.ts --target=browser` browser-safe.
- Keep existing tests passing.
