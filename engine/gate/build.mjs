// Builds the gate modules into build/engine-gate/. The three settings run in parallel.
import { cargo, flags } from "../build-lib.mjs";

const build = (name, flags, crate = `soraoto-gate-${name}`) => cargo({ name, out: "engine-gate", flags, crates: [crate] });
const results = await Promise.allSettled([build("host", flags.host(1 << 30)), build("relay", flags.host(2 ** 32), "soraoto-relay"), build("plugin", flags.plugin)]);
for (const r of results) if (r.status === "rejected") { console.error(r.reason.message); process.exitCode = 1; }
