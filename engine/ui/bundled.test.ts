// The screen of every bundled plugin fits it, and no word is missing. What the screen of a released plugin shows is tested where it is made.
import { makeCatalog } from "../build-catalog.ts";
import { profileOf } from "./profile.ts";
import { type Part, type Step, readScreen } from "./screen.ts";

let failed = 0;
for (const [name, entry] of Object.entries(makeCatalog())) {
  const text = entry.texts?.["ui/main.soraotoui"], { screen, diagnostics } = text ? readScreen(text, profileOf(entry, new Set(entry.pictures))) : { screen: undefined, diagnostics: [{ line: 0, message: "no screen" }] };
  const ok = !!screen && !diagnostics.length;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} screen of ${name}${ok ? "" : `: ${diagnostics.map((d) => `${d.line}: ${d.message}`).join("; ")}`}`);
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
