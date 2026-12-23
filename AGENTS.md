# TRAGScript — Agent Guide

## Repo Map (Read Only What You Need)
- `src/lexer.ts`: Tokenizer, keywords, operators (`..`, `..<`, `is`, `gains`, `loses`), string interpolation `#{}`.
- `src/ast.ts`: AST node types.
- `src/parser.ts`: Recursive-descent parser (`{}` & `do..end`, `fn`/`fun`/`def`/`procedure`, structs, classes, enums, `match`, polyglot `*code` blocks).
- `src/checker.ts`: Static type checker, built-in globals/methods, safety warnings, Levenshtein hints.
- `src/codegen.ts`: AST -> ES2022 JS emitter, tree-shaken runtime helpers, inline source maps.
- `src/compiler.ts`: Browser-safe `compile()` entrypoint (NEVER add static `node:*` imports here).
- `src/stdlib.ts`: `trag/*` module map & resolver (must stay browser-bundleable via `bun build src/compiler.ts --target=browser`).
- `src/cli.ts`: `tragc` CLI (`run`, `build`, `serve`, `fmt`, `repl`, `exe`).
- `src/pkg.ts` & `src/lavender.ts`: `lav` / `lavender` package manager & `.trag_modules/` resolver.
- `Lib/*.trag`: Built-in `trag/*` standard libraries.
- `tests/*.test.ts`: Bun test suite.
- `editors/vscode/`: VS Code syntax/extension (`package.json` version must match root `package.json`).

## Strict Rules
- **Browser Safety**: `src/compiler.ts` and `src/stdlib.ts` are bundled for browsers. Use dynamic `import("node:...")` inside runtime functions for Node/Bun-only `Lib/` modules (`trag/fs`, `trag/os`, `trag/http`, `trag/gui`).
- **Additive TIMTOWTDI**: Never break existing syntax or tests (`v1.x` backwards compatibility).
- **Token Efficiency**: Read targeted line ranges (`offset`/`limit`), batch edits cleanly, avoid re-reading unchanged files, and run verification once at the end.

## Verification (Run Once Before Finishing)
```bash
bun run typecheck && bun test && bun run build
```
