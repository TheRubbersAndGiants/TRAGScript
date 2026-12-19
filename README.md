# TRAGScript

TRAGScript is a web scripting language from *The Rubbers and Giants*. This repository contains `tragc`, a TypeScript transpiler that compiles `.trag` and `.tragscript` source files to clean ES2022 JavaScript.

> **Note:** Yes, this compiler was vibe-coded with AI! I designed the syntax rules, chose the features, and tested everything to build a fun, modern ActionScript-inspired language anyone can use.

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
```

### Building a web project

```bash
tragc build
tragc build <dir>
tragc build <dir> --watch
```

`build` recursively compiles every `.trag` and `.tragscript` file to `.js` alongside the source, or into `outputDir` while preserving the relative directory structure. An optional `trag.config.json` in the current directory configures `inputDir`, `outputDir`, and `exclude` glob patterns. When `inputDir` is omitted, `./assets/trag` is used if it exists, otherwise the current directory. Compilation failures report diagnostics using `file:line:column: error: message` and exit with status `1` while still emitting valid files.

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

- `export` is supported on top-level `function`, `class`, `const`, `let`, and `var` declarations.
- Imports support named bindings (`import { A, b } from "./path.trag"`), optional named aliases (`A as Alias`), and namespaces (`import * as Ns from "./path.tragscript"`).
- Module paths must be relative and end in `.trag` or `.tragscript`. The compiler reads the imported files, checks exported functions/classes/values across modules, and rejects circular imports with the cycle path.
- Emitted imports rewrite `.trag` and `.tragscript` specifiers to `.js`. `tragc build` emits all modules with matching relative paths, so the generated output runs directly in browsers (`<script type="module">`), Bun, and Node (use `"type": "module"` or `.mjs` hosting for Node).

## Language features

- **Types:** `bool`, `byte`, `int`, `uint`, `long`, `ulong`, `float`, `double`, `String`, dynamic `*` (`dynamic`), and `void` (return position only). Browser types (`HTMLElement`, `Event`, `KeyboardEvent`, `MouseEvent`), arrays (`T[]`, `Array<T>`, `Array.<T>`, `[]T`), function types, and structural object types are built in and erased in emitted JavaScript.
- **Declarations:** `const`, `let` (immutable alias), and `var` (mutable), plus `declare var`, `declare let`, and `declare const` for typed ambient bindings that emit no JavaScript. Top-level declarations can be exported.
- **Modules:** Relative `.trag` / `.tragscript` imports and exports, cross-file type checking, namespace imports, and standard ES module output.
- **Browser and standard globals:** `document`, `window`, `localStorage`, `sessionStorage`, `navigator`, `location`, `Math`, `JSON`, `Array`, `RegExp`, `fetch`, `URL`, `URLSearchParams`, `Date`, `Promise`, `console`, and timer functions are pre-registered ambient globals, so `Math.floor(Math.random() * n)` and `JSON.stringify(value)` work without `declare`. `Event`, `KeyboardEvent`, and `MouseEvent` include `target`, `currentTarget`, modifier keys (`ctrlKey`, `metaKey`, `shiftKey`, `altKey`), `clientX`, `clientY` (`double`), `button`, and `which`.
- **Functions:** Named functions, first-class arrow functions, and anonymous function expressions with default parameter values and return type inference.
- **Classes:** Typed fields, methods, constructors (`constructor` or AS4-style `function ClassName`), single inheritance (`extends`, `super`), `this`, DRY constructor parameter properties, `new` or bare class instantiation, and `?`-suffixed member names.
- **Objects and arrays:** Array and object literals, indexing, member access/mutation, read-only `.length`, structural width subtyping, and collection helpers (`.each`, `.map`, `.select`).
- **TIMTOWTDI ergonomics:** `function`, `fn`, and `def` are interchangeable; `elsif` works alongside `else if`; postfix `if`/`unless` works on assignments and expression statements; `and`/`or`/`not` are word aliases. Zero-arg helpers (`.downcase`, `.upcase`, `.trim`, `.reverse`, `.shuffle`, `.first`, `.last`, `.uniq`, `.compact`, `.empty?`, and all 11 sort helpers) work as either a property or a method call.
- **DRY features:** Array/object destructuring (`const [a, b] = expr`, `const { x, y: z = d } = expr`), ranges (`1..5` inclusive, `1...5` exclusive) for `for..in`/`for..of` and array range expressions (`[1..5]`), string repetition (`"ha" * 3`), and array helpers `.first`, `.last`, `.uniq`, and `.compact`. Range bounds must be integer-typed (`byte`/`int`/`uint`/`long`/`ulong`/`dynamic`).
- **Ruby + JS collection/string helpers:** `.select`/`.filter`, `.each`/`.forEach`, `.map`/`.collect`, `.include?`/`.includes`, `.empty?`/`.isEmpty`, and `.length`/`.size`/`.count`, plus typed string/array methods like `.push`, `.pop`, `.shift`, `.unshift`, `.slice`, `.concat`, `.replace`, `.replaceAll`, `.split`, `.startsWith`, `.endsWith`, `.substring`, `.toLowerCase`, and `.toUpperCase`. String/array helpers also lower on `dynamic` receivers where safe.
- **Modern JS interop:** Optional chaining (`obj?.prop`, `arr?.[i]`, `fn?.()`), nullish coalescing (`??`), `static` class fields/methods, `jscode { ... }` for raw-JavaScript statements, and `js("...")` for raw-JavaScript expressions.
- **Sorting & shuffle:** `.shuffle` (Fisher-Yates) and 11 non-mutating sort helpers: `.alphabeticalsort`, `.numericalsort`, `.quicksort`, `.mergesort`, `.heapsort`, `.bubblesort`, `.insertionsort`, `.selectionsort`, `.shellsort`, `.radixsort`, and `.countsort`. Generated `__trag_*` helpers are emitted only when used.
- **Exceptions & runtime operators:** `try`/`catch`/`finally`/`throw`, `instanceof`, and `typeof` (JS semantics; `catch` binding is typed as `dynamic`).
- **Three.js / Node / standard globals:** `THREE`, `performance`, `globalThis`, `crypto`, `Map`, `Set`, `Error`, `TypeError`, `RangeError`, `Number`, `String`, `Boolean`, `Object`, plus Node/runtime globals (`process`, `Buffer`, `__dirname`, `__filename`, `require`, `module`, `exports`, `Bun`, `Deno`) are pre-registered as ambient globals.
- **External package imports:** non-relative import specifiers like `import * as THREE from "three"` or `import { readFileSync } from "node:fs"` are emitted unchanged and imported bindings are treated as `dynamic` (relative `.trag`/`.tragscript` imports remain fully type-checked).
- **Built-ins:** `trace`, `puts`, and `print` compile to `console.log`. Browser/standard globals like `Array`, `RegExp`, `fetch`, `URL`, `URLSearchParams`, `Date`, `Promise`, `console`, and timer functions are pre-registered.
- **Diagnostics:** Errors report `file:line:column: error: message` with the offending source line and a `^` caret, plus actionable "did you mean ...?" suggestions and tailored hints for common mistakes. Ambient `declare` is idempotent for already-registered globals.

Not yet implemented: interfaces, getters/setters, generics beyond arrays, `defer`, and fixed-width integer runtime semantics.

## Syntax highlighting

A TextMate grammar is included at [`syntaxes/tragscript.tmLanguage.json`](syntaxes/tragscript.tmLanguage.json) with scope `source.tragscript` and support for both `.trag` and `.tragscript` files. It covers keywords, built-in types and globals, Ruby-style `?` methods, `#{...}` interpolation in single- and double-quoted strings, numbers, comments, and operators.

- **VS Code:** A lightweight extension wrapper lives in [`editors/vscode/`](editors/vscode/). Launch it for local extension development with `code --extensionDevelopmentPath=editors/vscode .`; its manifest contributes the language and references `../../syntaxes/tragscript.tmLanguage.json`.
- **Other TextMate-compatible editors** (Sublime Text, TextMate, Bat, and others): point the editor at the grammar file directly as a `.tragscript`/`.trag` language definition, or package `syntaxes/tragscript.tmLanguage.json` with your editor configuration.

## Architecture

```
Lexer -> Parser (AST) -> Module Graph -> Type Checker -> ES2022 Generator
```

- `src/lexer.ts` — tokenizer with source locations, comments, escapes, and string interpolation.
- `src/parser.ts` — recursive-descent parser with optional-semicolon handling and module declarations.
- `src/checker.ts` / `src/types.ts` — static type checking, ambient/browser declarations, immutability rules, return inference, conversion rules, and cross-file exports.
- `src/modules.ts` — relative module resolution, cycle detection, `.trag`/`.tragscript` support, and module graph checking.
- `src/codegen.ts` — ES2022 code generation, module output, and Ruby helper lowering.
- `src/compiler.ts` — `compile` and `transpile` API.
- `src/build.ts` — recursive project builds, config loading, and exclusions.
- `src/cli.ts` — `tragc` command-line interface.
- `syntaxes/` and `editors/vscode/` — TextMate grammar and VS Code language wrapper.

## Development

```bash
bun test
bun run typecheck
bun run build
```
