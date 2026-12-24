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

## v1.7.0 notes
- `tragc app <entry.trag|project.tgsproj> [-o <outfile>]` is the primary native build command; `tragc exe` is a silent backwards-compatible alias.
- `tragc run` and `tragc app` accept `.tgsproj` projects by unpacking to a temp dir and using `scripts/main.trag`.
- `.tgsproj` is a real ZIP archive (store + CRC32, no dependencies) containing `project.json`, `world.json` (`nodes: []` by default), and `scripts/main.trag` plus any `scripts/*.trag`.

## Constraints
- Keep `bun build src/compiler.ts --target=browser` browser-safe.
- Keep existing tests passing.
