// What a place that other devices reach has to do. Google Drive is one, and tests bring their own.
export type Kind = "song" | "module" | "plugin" | "resource" | "settings" | "server";
/** Something that goes to other devices, as text. */
export interface Item { kind: Kind; id: string; /** The path of a shared module. */ name: string; text: string; made: number; changed: number; gone: boolean }
/** A file over there, without its text. */
export interface Far extends Omit<Item, "text"> {
  file: string;
  /** Changes with everything about the file, and `revision` with its contents. */
  version: string; revision: string;
  /** The name that people see there. */
  shown: string;
  created: string;
}
/** The content of a file by its SHA-256. It never changes. `plugins`: it was sent for what the user added to `Plugins`, and not for a song. */
export interface FarBody { file: string; sha256: string; size: number; created: string; plugins: boolean }
/** An audio file of a song. It lies in the folder of the song, so that people see it, and never changes. */
export interface Asset { song: string; path: string; sha256: string; size: number; sampleRate: number; channels: number; frames: number }
export interface FarAsset extends Asset { file: string; created: string; gone: boolean; /** The app removed it, and not a person over there. */ dropped: boolean }
/** Keeps how far a large content came, so that the next try goes on from there. */
export interface Sending { place: string | undefined; keep(place: string): Promise<void> }
export interface Reading { part(n: number): Promise<Blob | undefined>; keep(n: number, part: Blob): Promise<void> }
export interface Remote {
  /** Whose place it is. The address, where it is known, finds the account again at the next start. */
  account(): Promise<{ id: string; mail: string }>;
  list(kinds: ReadonlySet<Kind>): Promise<Far[]>;
  find(file: string): Promise<Far | null>;
  read(file: string, revision?: string): Promise<string>;
  create(item: Item, shown: string): Promise<Far>;
  update(far: Far, item: Item, shown: string): Promise<Far>;
  /** To the trash, where there is one. */
  remove(far: Far): Promise<void>;
  /** The contents over there, as the last `list` with songs found them. */
  readonly bodies: readonly FarBody[];
  /** The audio files over there, as the last `list` with songs found them. */
  readonly assets: readonly FarAsset[];
  /** Makes the folder of the song when there is none. `shown` is the name that the file of the song has. */
  sendAsset(asset: Asset, body: Blob, shown: string, before: Sending): Promise<FarAsset>;
  removeAsset(file: string): Promise<void>;
  /** Moves a song into its folder when it has one and still lies beside it. Null when there is nothing to do. */
  settle(song: Far): Promise<Far | null>;
  readBody(body: Pick<FarBody, "file" | "size">, before: Reading): Promise<Blob>;
  sendBody(sha256: string, body: Blob, plugins: boolean, before: Sending): Promise<void>;
  /** Bytes that the user still has there. */
  space(): Promise<number>;
  removeBody(file: string): Promise<void>;
  /** All contents that a file had, the oldest first. */
  revisions(file: string): Promise<string[]>;
}
/** `key`: sign in again. `offline`, `busy`: later. `full`: no space. `denied`: not allowed. */
export type Trouble = "key" | "offline" | "busy" | "full" | "denied" | "other";
/** Never has the key in its message. */
export class RemoteError extends Error {
  readonly trouble: Trouble;
  constructor(trouble: Trouble, message: string) { super(message); this.trouble = trouble; }
}
