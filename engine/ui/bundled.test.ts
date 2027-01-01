// The screen of every bundled plugin fits it, and no word is missing. What the screen of a released plugin shows is tested where it is made.
import { makeCatalog } from "../build-catalog.ts";
import { profileOf } from "./profile.ts";
import { readScreen } from "./screen.ts";

let failed = 0;
for (const [name, entry] of Object.entries(makeCatalog())) {
  const text = entry.texts?.["ui/main.soraotoui"], { screen, diagnostics } = text ? readScreen(text, profileOf(entry, new Set(entry.pictures))) : { screen: undefined, diagnostics: [{ line: 0, message: "no screen" }] };
  const ok = !!screen && !diagnostics.length;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} screen of ${name}${ok ? "" : `: ${diagnostics.map((d) => `${d.line}: ${d.message}`).join("; ")}`}`);
}
process.exitCode = failed ? 1 : 0;
