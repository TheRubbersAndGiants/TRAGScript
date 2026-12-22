# TRAGScript standard libraries

This directory contains the built-in libraries bundled with `tragscript`.
Any module inside `Lib/` can be imported with the `trag/` prefix:

```trag
import { lerp, Vec2 } from "trag/math"
import * as Py from "trag/python"
import { rand, repeatStr } from "trag/ruby"
import { tableInsert } from "trag/lua"
```

`trag/<subpath>` resolves to `Lib/<subpath>.trag` (or `.tragscript`), so
`trag/math` loads `Lib/math.trag`. Subdirectories work too:
`trag/geometry/vector` resolves to `Lib/geometry/vector.trag`.

## Included libraries

- `math.trag` — `lerp`, `clamp`, `deg2rad`, `rad2deg`, `distance2D`, and the
  `Vec2` struct with `length`, `add`, `scale`, and `distanceTo` methods.
- `python.trag` — `range`, `enumerate`, `len`, `sorted`, `reversed`, `sum`.
- `ruby.trag` — `rand`, `clamp`, `repeatStr`.
- `lua.trag` — `tableInsert`, `tableRemove`, `tableConcat`.

## Adding a library

1. Create `Lib/<name>.trag` (or `Lib/<name>.tragscript`) and export its public
   declarations with `export`.
2. Import it from another module using `trag/<name>`.
3. Add a text import and a map entry for the new file in `src/stdlib.ts` so the
   module also resolves in browser builds where no filesystem is available.
4. Add coverage to `tests/lib.test.ts` that imports the library and verifies the
   exported behavior.

Libraries may import other built-in libraries with `trag/...` imports.
