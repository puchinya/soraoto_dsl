// The screen of every bundled plugin fits it, and no word is missing.
import { makeCatalog } from "../build-catalog.ts";
import { profileOf } from "./profile.ts";
import { type Condition, type Part, type Screen, type Step, readScreen } from "./screen.ts";

let failed = 0;
for (const [name, entry] of Object.entries(makeCatalog())) {
  const text = entry.texts?.["ui/main.soraotoui"], { screen, diagnostics } = text ? readScreen(text, profileOf(entry, new Set(entry.pictures))) : { screen: undefined, diagnostics: [{ line: 0, message: "no screen" }] };
  const ok = !!screen && !diagnostics.length;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} screen of ${name}${ok ? "" : `: ${diagnostics.map((d) => `${d.line}: ${d.message}`).join("; ")}`}`);
}

/** What a screen shows on all of its pages while a choice has a value. */
function shownWith(screen: Screen, path: string, value: string): Set<string> {
  const out = new Set<string>(), holds = (c: Condition): boolean => { if (c.kind !== "parameter" || c.name !== path || c.compare !== "==") throw new Error("the screen asks for something else"); return c.value === value; };
  const visit = (p: Part): void => {
    if (p.kind === "when") (holds(p.test) ? p.then : p.else).forEach(visit);
    else if (p.kind === "tabs") p.pages.forEach((page) => page.children.forEach(visit));
    else { p.targets.forEach((t) => out.add(t)); if (p.name === "envelope") for (const k of ["attack", "decay", "sustain", "release"]) out.add(String(p.settings[k])); p.children.forEach(visit); }
  };
  screen.parts.forEach(visit);
  return out;
}
{ // The synthesizer shows what the chosen type listens to: its own settings, and nothing that is only for another one.
  const entry = makeCatalog().SuperSynth, { screen } = readScreen(entry.texts!["ui/main.soraotoui"], profileOf(entry, new Set(entry.pictures))), all = entry.parameters.filter((p) => !p.hidden && !p.readOnly).map((p) => p.path);
  const WAVES = /^(?:osc_|sub_|noise_|unison_|fm_|ring_|pulse_|hard_|sync_|phase_|stereo_spread|timbre_to_position|lfo2_position|voice_timbre_spread)/;
  const PLAYERS = "unison_voices|unison_detune|stereo_spread";
  const own: Record<string, RegExp> = { wavetable: WAVES, pluck: /^pluck_/, tine: /^tine_/, bowed: new RegExp(`^(?:bow_|${PLAYERS})`), flute: new RegExp(`^(?:flute_|${PLAYERS})`), reed: new RegExp(`^(?:reed_|${PLAYERS})`), brass: new RegExp(`^(?:brass_|${PLAYERS})`), vocal: new RegExp(`^(?:vocal_|${PLAYERS})`), concert_grand: /^(?:piano_|(?:sustain|sostenuto)_pedal)/, acoustic_guitar: /^guitar_/ };
  const always = ["engine_model", "master_gain", "chorus_mix", "chorus_rate", "chorus_depth", "chorus_feedback", "saturation", "output_width"], whole = ["concert_grand", "acoustic_guitar"];
  for (const model of entry.parameters.find((p) => p.path === "engine_model")!.values!) {
    const shown = shownWith(screen!, "engine_model", model), wanted = all.filter((p) => always.includes(p) || own[model].test(p) || (!whole.includes(model) && !Object.entries(own).some(([m, r]) => m !== model && r.test(p) && !(m === "concert_grand" && /_pedal$/.test(p)))));
    const wrong = [...wanted.filter((p) => !shown.has(p)).map((p) => `no ${p}`), ...[...shown].filter((p) => !wanted.includes(p)).map((p) => `${p} is not for it`)];
    if (wrong.length) failed++;
    console.log(`${wrong.length ? "FAIL" : "PASS"} screen of ${model}: ${shown.size} settings${wrong.length ? `; ${wrong.join(", ")}` : ""}`);
  }
}
{ // The drums can all be set, and every button that plays has a drum of its own.
  const entry = makeCatalog().DrumMachine, { screen } = readScreen(entry.texts!["ui/main.soraotoui"], profileOf(entry, new Set(entry.pictures))), targets = new Set<string>(), keys = new Map<string, number>(), wrong: string[] = [];
  const visit = (p: Part): void => {
    if (p.kind === "when") [...p.then, ...p.else].forEach(visit);
    else if (p.kind === "part") {
      p.targets.forEach((t) => targets.add(t)); p.children.forEach(visit);
      const run = p.settings.run as Step[] | undefined, item = run?.find((s) => s.kind === "show" && s.state === "item"), play = run?.find((s) => s.kind === "play");
      if (item?.kind === "show" && play?.kind === "play") { if (play.pitch < 35 || play.pitch > 82 || (keys.get(item.value) ?? play.pitch) !== play.pitch) wrong.push(`${item.value} plays ${play.pitch}`); keys.set(item.value, play.pitch); }
    }
  };
  screen!.parts.forEach(visit);
  for (const p of entry.parameters) if (!p.hidden && !p.readOnly && !targets.has(p.path)) wrong.push(`no ${p.path}`);
  for (const i of screen!.states.item) if (!keys.has(i)) wrong.push(`${i} is silent`);
  if (new Set(keys.values()).size !== keys.size) wrong.push("two instruments share a key");
  if (wrong.length) failed++;
  console.log(`${wrong.length ? "FAIL" : "PASS"} drums of the screen: ${keys.size}${wrong.length ? `; ${wrong.join(", ")}` : ""}`);
}
process.exitCode = failed ? 1 : 0;
