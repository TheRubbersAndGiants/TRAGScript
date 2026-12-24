# TRAGScript standard libraries

This directory contains the built-in libraries bundled with `tragscript`.
Any module inside `Lib/` can be imported with the `trag/` prefix:

```trag
import { lerp, Vec2 } from "trag/math"
import * as Py from "trag/python"
import { readText, writeText } from "trag/fs"
import { Window } from "trag/gui"
```

`trag/<subpath>` resolves to `Lib/<subpath>.trag` (or `.tragscript`), so
`trag/math` loads `Lib/math.trag`. Subdirectories work too:
`trag/geometry/vector` resolves to `Lib/geometry/vector.trag`.

All bundled sources are also embedded in `src/stdlib.ts`, so they resolve in
browser builds even when no filesystem is available. Node/Bun-only helpers are
looked up dynamically at call time and do not add static `node:*` imports to the
compiler bundle.

## Included libraries

- `math.trag` — `lerp`, `clamp`, `deg2rad`, `rad2deg`, `distance2D`, and the
  `Vec2` struct with `length`, `add`, `scale`, and `distanceTo` methods.
- `python.trag` — `range`, `enumerate`, `len`, `sorted`, `reversed`, `sum`.
- `ruby.trag` — `rand`, `clamp`, `repeatStr`.
- `lua.trag` — `tableInsert`, `tableRemove`, `tableConcat`.
- `fs.trag` — filesystem helpers: `readText`, `writeText`, `appendText`,
  `exists`, `removeFile`, `mkdirp`, `listDir`, `readJson`, `writeJson`.
- `os.trag` — `platform`, `arch`, `cwd`, `env`, `setEnv`, `args`, `exec`, `exit`, `openUrl`.
- `path.trag` — `join`, `dirname`, `basename`, `extname`, `resolve`, `normalize`.
- `http.trag` — async `getText`, `getJson`, `postJson`, `serve(port, handler)`, response helpers `sendText`, `sendJson`, `sendHtml`, and async `readBody(req)`.
- `tui.trag` — ANSI `red`, `green`, `blue`, `cyan`, `yellow`, `magenta`, `bold`,
  `dim`, plus `box(title, text)`, `progressBar(current, total, width)`, and `hr()`.
- `json.trag` — `parseJson`, `toJson`, `prettyJson`, `isValidJson`.
- `time.trag` — `nowMs`, `nowSec`, `isoNow`, `formatDuration(ms)`,
  `elapsedSince(startMs)`.
- `random.trag` — `randInt`, `randFloat`, `choice`, `sample`, `uuid`, `coinFlip`.
- `regex.trag` — `matches`, `findAll`, `replaceRegex`, `splitRegex`.
- `csv.trag` — `parseCsv`, `toCsv`.
- `color.trag` — `rgbToHex`, `hexToRgb`, `blendHex`.
- `collections.trag` — `Stack`, `Queue`, `Counter`, `chunk`, `zip`, `rangeList`.
- `test.trag` — built-in test framework: `test`, `describe`, `assert`,
  `assertEqual`, `assertNotEqual`, `assertThrows`, and `runTests`. Used by
  `tragc test` and importable as `trag/test`.
- `gui.trag` — Tcl/Tk (`wish`) GUI helpers. `Window(title, width, height)`
  provides `.label`, `.button`, `.input`, `.checkbox`, `.canvas(width, height)`
  (with `.rect`, `.oval`, `.line`, `.text`, `.clear`), `.alert`, `.setTitle`,
  `.close`, and `.run`. Requires Tcl/Tk (`brew install tcl-tk` on macOS or
  `apt install tk` on Debian/Ubuntu); a clear error explains how to install it.

```trag
import { Window } from "trag/gui"

const win = new Window("Demo", 360, 240)
win.label("Hello from TRAGScript")
win.button("Say hi", () => { win.label("Clicked!") })
win.run()
```

## Adding a library

1. Create `Lib/<name>.trag` (or `Lib/<name>.tragscript`) and export its public
   declarations with `export`.
2. Import it from another module using `trag/<name>`.
3. Add a text import and a map entry for the new file in `src/stdlib.ts` so the
   module also resolves in browser builds where no filesystem is available.
4. Add coverage to `tests/lib.test.ts` or `tests/v140.test.ts` that imports the
   library and verifies the exported behavior.

Libraries may import other built-in libraries with `trag/...` imports.
