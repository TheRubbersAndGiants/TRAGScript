# TRAGScript

TRAGScript is a web scripting language from *The Rubbers and Giants*. This repository contains `tragc`, a TypeScript transpiler that compiles `.trag` source files to clean ES2022 JavaScript.

> **Note:** Yes, this compiler was vibe-coded with AI! I designed the syntax rules, chose the features, and tested everything to build a fun, modern ActionScript-inspired language anyone can use.

## Install

```bash
npm install -D tragscript
# or globally
npm install -g tragscript
```

## Usage

```bash
tragc <file.trag>
tragc <file.trag> -o <out.js>
tragc <file.trag> --stdout
tragc <file.trag> --check
```

### Building a web project

```bash
tragc build
tragc build <dir>
tragc build <dir> --watch
```

`build` recursively compiles `.trag` files to `.js` alongside the source, or into `outputDir` while preserving the relative directory structure. An optional `trag.config.json` in the current directory configures `inputDir`, `outputDir`, and `exclude` glob patterns. When `inputDir` is omitted, `./assets/trag` is used if it exists, otherwise the current directory. Compilation failures report diagnostics using `file:line:column: error: message` and exit with status `1` while still emitting valid files.

## Language features

- **Types:** `bool`, `byte`, `int`, `uint`, `long`, `ulong`, `float`, `double`, `String`, dynamic `*` (`dynamic`), and `void` (return position only). Browser types (`HTMLElement`, `Event`, `KeyboardEvent`, `MouseEvent`), arrays (`T[]`, `Array<T>`, `Array.<T>`, `[]T`), function types, and structural object types are built in and erased in emitted JavaScript.
- **Declarations:** `const`, `let` (immutable alias), and `var` (mutable), plus `declare var`, `declare let`, and `declare const` for typed ambient bindings that emit no JavaScript.
- **Browser globals:** `document`, `window`, `localStorage`, `sessionStorage`, `navigator`, `location`, and core DOM event/element types are pre-registered ambient symbols.
- **Functions:** Named functions, first-class arrow functions, and anonymous function expressions with default parameter values and return type inference.
- **Classes:** Typed fields, methods, constructors (`constructor` or AS4-style `function ClassName`), single inheritance (`extends`, `super`), `this`, DRY constructor parameter properties, `new` or bare class instantiation, and `?`-suffixed member names.
- **Objects and arrays:** Array and object literals, indexing, member access/mutation, read-only `.length`, structural width subtyping, and collection helpers (`.each`, `.map`, `.select`).
- **Ruby ergonomics:** String helpers (`.downcase`, `.upcase`, `.include?`, `.empty?`), array helpers (`.include?`, `.empty?`, `.join`), `#{}` string interpolation, and word aliases (`and`, `or`, `not`).
- **Control flow:** `if`/`else`, `else if`, `unless`, postfix `if`/`unless`, `while`, `for..in`, `break`, and `continue`, with optional semicolons.
- **Built-ins:** `trace`, `puts`, and `print` compile to `console.log`.

Not yet implemented: interfaces, access modifiers, getters/setters, static members, generics beyond arrays, exceptions, modules, `defer`, and fixed-width integer runtime semantics.

## Architecture

```
Lexer -> Parser (AST) -> Type Checker -> ES2022 Generator
```

- `src/lexer.ts` — tokenizer with source locations, comments, escapes, and string interpolation.
- `src/parser.ts` — recursive-descent parser with optional-semicolon handling.
- `src/checker.ts` / `src/types.ts` — static type checking, ambient/browser declarations, immutability rules, return inference, and conversion rules.
- `src/codegen.ts` — ES2022 code generation and Ruby helper lowering.
- `src/compiler.ts` — `compile` and `transpile` API.
- `src/build.ts` — recursive project builds, config loading, and exclusions.
- `src/cli.ts` — `tragc` command-line interface.

## Development

```bash
bun test
bun run typecheck
bun run build
```