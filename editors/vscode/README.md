# TRAGScript for VS Code

Syntax highlighting and editor support for [TRAGScript](https://github.com/TheRubbersAndGiants/TRAGScript), a web scripting language from *The Rubbers and Giants* that compiles to ES2022 JavaScript.

## Features

This extension activates automatically for `.trag` and `.tragscript` files.

- Syntax highlighting for keywords, static and dynamic types, browser globals (`document`, `window`, `Math`, `JSON`), Ruby-style `?` methods, and `#{...}` string interpolation
- Comment toggling (`//` and `/* ... */`) and auto-closing brackets and quotes

## Example

```trag
import { greet, User } from "./greeting.tragscript"

const user = new User("trag")
puts(greet(user.label()))

if user.active? and not user.banned? {
  puts("Welcome back, #{user.name}")
}
```

## Compiler Setup

This extension handles editor highlighting only. To compile `.trag` and `.tragscript` files to JavaScript, install the `tragc` compiler via npm:

```bash
npm install -D tragscript
# or globally
npm install -g tragscript
```

Full language documentation and compiler options are available in the [TRAGScript GitHub repository](https://github.com/TheRubbersAndGiants/TRAGScript).