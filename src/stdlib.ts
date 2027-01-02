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
import fsSource from "../Lib/fs.trag" with { type: "text" };
import osSource from "../Lib/os.trag" with { type: "text" };
import pathSource from "../Lib/path.trag" with { type: "text" };
import httpSource from "../Lib/http.trag" with { type: "text" };
import tuiSource from "../Lib/tui.trag" with { type: "text" };
import jsonSource from "../Lib/json.trag" with { type: "text" };
import timeSource from "../Lib/time.trag" with { type: "text" };
import randomSource from "../Lib/random.trag" with { type: "text" };
import regexSource from "../Lib/regex.trag" with { type: "text" };
import csvSource from "../Lib/csv.trag" with { type: "text" };
import colorSource from "../Lib/color.trag" with { type: "text" };
import collectionsSource from "../Lib/collections.trag" with { type: "text" };
import guiSource from "../Lib/gui.trag" with { type: "text" };
import testSource from "../Lib/test.trag" with { type: "text" };
import dbSource from "../Lib/db.trag" with { type: "text" };
import channelSource from "../Lib/channel.trag" with { type: "text" };
import envSource from "../Lib/env.trag" with { type: "text" };
import rSource from "../Lib/r.trag" with { type: "text" };
import qSource from "../Lib/q.trag" with { type: "text" };
import quantumSource from "../Lib/quantum.trag" with { type: "text" };
import redSource from "../Lib/red.trag" with { type: "text" };
import cobolSource from "../Lib/cobol.trag" with { type: "text" };
import speedcodeSource from "../Lib/speedcode.trag" with { type: "text" };
import contractSource from "../Lib/contract.trag" with { type: "text" };
import sbmSource from "../Lib/sbm.trag" with { type: "text" };
import vectorSource from "../Lib/vector.trag" with { type: "text" };
import synthSource from "../Lib/synth.trag" with { type: "text" };
import saveSource from "../Lib/save.trag" with { type: "text" };
import bignumSource from "../Lib/bignum.trag" with { type: "text" };
import tilemapSource from "../Lib/tilemap.trag" with { type: "text" };
import ecsSource from "../Lib/ecs.trag" with { type: "text" };
import aiSource from "../Lib/ai.trag" with { type: "text" };
import puterSource from "../Lib/puter.trag" with { type: "text" };
import aitl64Source from "../Lib/aitl64.trag" with { type: "text" };

/** Keys are `Lib`-relative module paths without `.trag`/`.tragscript`. */
export const EMBEDDED_LIBRARY_SOURCES: ReadonlyMap<string, string> = new Map([
  ["math", mathSource],
  ["python", pythonSource],
  ["ruby", rubySource],
  ["lua", luaSource],
  ["fs", fsSource],
  ["os", osSource],
  ["path", pathSource],
  ["http", httpSource],
  ["tui", tuiSource],
  ["json", jsonSource],
  ["time", timeSource],
  ["random", randomSource],
  ["regex", regexSource],
  ["csv", csvSource],
  ["color", colorSource],
  ["collections", collectionsSource],
  ["gui", guiSource],
  ["test", testSource],
  ["db", dbSource],
  ["channel", channelSource],
  ["env", envSource],
  ["r", rSource],
  ["q", qSource],
  ["quantum", quantumSource],
  ["red", redSource],
  ["cobol", cobolSource],
  ["speedcode", speedcodeSource],
  ["contract", contractSource],
  ["sbm", sbmSource],
  ["vector", vectorSource],
  ["synth", synthSource],
  ["save", saveSource],
  ["bignum", bignumSource],
  ["tilemap", tilemapSource],
  ["ecs", ecsSource],
  ["ai", aiSource],
  ["puter", puterSource],
  ["aitl64", aitl64Source],
]);

export const EMBEDDED_LIBRARY_NAMES: readonly string[] = [...EMBEDDED_LIBRARY_SOURCES.keys()];
