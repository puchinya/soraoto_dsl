/** The id of this app at Google, which who publishes the page gives to the build. Without it, there is no sync. It is no secret. */
export const CLIENT = typeof document === "undefined" ? "" : document.querySelector<HTMLMetaElement>('meta[name="google-client-id"]')?.content ?? "";
/** The channel between the tabs and the window that signs in. */
export const KEYS = "soraoto-key";
