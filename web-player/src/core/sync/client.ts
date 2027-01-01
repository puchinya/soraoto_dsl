/** The id of this app at Google, which who publishes the page gives to the build. Without it, there is no sync. It is no secret. */
export const CLIENT = typeof document === "undefined" ? "" : document.querySelector<HTMLMetaElement>('meta[name="google-client-id"]')?.content ?? "";
/** The key of this site for the page of Google that shows the files of the user, which who publishes the page gives to the build. Without it, files come from the device only. */
export const PICKER = typeof document === "undefined" ? "" : document.querySelector<HTMLMetaElement>('meta[name="google-api-key"]')?.content ?? "";
/** The number of the project at Google, which the ID begins with. A file that the user chooses becomes readable to this project. */
export const PROJECT = /^\d+(?=-)/.exec(CLIENT)?.[0] ?? "";
/** The name of the folder that this app makes in My Drive, which who publishes the page may give to the build. */
export const DRIVE_FOLDER = (typeof document === "undefined" ? "" : document.querySelector<HTMLMetaElement>('meta[name="google-drive-folder"]')?.content) || "Soraoto";
/** The channel between the tabs and the window that signs in. */
export const KEYS = "soraoto-key";
/** The channel between a tab and the window that shows the files of Google Drive. */
export const PICKS = "soraoto-pick";
