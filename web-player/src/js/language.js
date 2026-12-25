// Gives app.js the compiler and the MIDI conversion of the engine.
import { catalogEntry } from "../engine/compiler/catalog.js";
import { compile } from "../engine/compiler/index.js";
import { buildMidi, midiFilename } from "../engine/compiler/midi.js";
import { buildPlan } from "../engine/compiler/plan.js";
import { descriptorOf } from "../engine/host/engine.js";
import { fetchModule, urlOf } from "./modules.mjs";
import { errorsOf, placeOf, songCompiler, viewOf } from "./song.mjs";

let compiler;
function prepare() {
  compiler ??= fetch(urlOf("wasm/catalog.json")).then(async (response) => {
    if (!response.ok) throw new Error(`catalog.json: HTTP ${response.status}`);
    return songCompiler({ compile, buildPlan, catalogEntry, catalog: await response.json(), describe: async (uri) => descriptorOf(await fetchModule(uri)) });
  });
  // A failed download may succeed the next time.
  compiler.catch(() => { compiler = undefined; });
  return compiler;
}

window.SoraotoCompiler = { compile: async (source) => (await prepare())(source), errorsOf, placeOf, viewOf };
/** `build` throws an error that has the places in the song in `at`. */
window.SoraotoMidi = { build: buildMidi, filename: midiFilename };
