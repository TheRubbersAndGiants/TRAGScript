// Browser-safe embedded copies of the bundled Lib/*.trag modules. Bun's text
// loader inlines these sources so the compiler can resolve `trag/<name>` imports
// even when no filesystem is available (for example in browser playgrounds).
//
// Keep this list in sync with Lib/*.trag. Contributors adding a filesystem-only
// module should still add its text import here and an entry in the map below.
import mathSource from "../Lib/math.trag" with { type: "text" };
import pythonSource from "../Lib/python.trag" with { type: "text" };
import rubySource from "../Lib/ruby.trag" with { type: "text" };
import luaSource from "../Lib/lua.trag" with { type: "text" };

/** Keys are `Lib`-relative module paths without `.trag`/`.tragscript`. */
export const EMBEDDED_LIBRARY_SOURCES: ReadonlyMap<string, string> = new Map([
  ["math", mathSource],
  ["python", pythonSource],
  ["ruby", rubySource],
  ["lua", luaSource],
]);

export const EMBEDDED_LIBRARY_NAMES: readonly string[] = [...EMBEDDED_LIBRARY_SOURCES.keys()];
