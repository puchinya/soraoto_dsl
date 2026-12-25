// Builds the example plugins as Plugin ABI 1.0 modules into build/engine/.
import { cargo, flags } from "./build-lib.mjs";
await cargo({ name: "plugins", out: "engine", flags: flags.plugin, crates: ["soraoto-example-tone", "soraoto-example-echo", "soraoto-example-faults"] });
