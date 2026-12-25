import { threadMain } from "./gate-core.mjs";
onmessage = (e) => postMessage(threadMain(e.data));
