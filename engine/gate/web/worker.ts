import { threadMain } from "./gate-core.ts";
onmessage = (e) => postMessage(threadMain(e.data));
