/// <reference types="vite/client" />
/** Names the contents of the engine files. */
declare const __ENGINE_ID__: string;
/** The version in package.json. */
declare const __PLAYER_VERSION__: string;
/** What changed in that version, from `changelog/`. */
declare const __LATEST__: Record<"ja" | "en", import("./components/release.ts").Release>;
/** The files that the service worker keeps, by the address from the page, and the name of their contents. */
declare const __APP_FILES__: string[];
declare const __APP_VERSION__: string;
