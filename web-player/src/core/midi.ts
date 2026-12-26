// A keyboard that is connected to this computer.
export interface Keyboard { id: string; name: string }
/** `strength` from 0 to 1, and 0 when the key goes up. */
export type KeyListener = (pitch: number, strength: number) => void;

export class MidiKeys {
  #access: MIDIAccess | undefined;
  #chosen = "";
  #heard: KeyListener = () => {};
  /** A keyboard came or went. */
  changed: () => void = () => {};
  static get there() { return typeof navigator !== "undefined" && "requestMIDIAccess" in navigator; }
  get list(): Keyboard[] { return [...this.#access?.inputs.values() ?? []].filter((i) => i.state !== "disconnected").map((i) => ({ id: i.id, name: i.name || i.id })); }
  listen(heard: KeyListener) { this.#heard = heard; }
  /** `all` hears every keyboard, and an empty id none. */
  choose(id: string) { this.#chosen = id; }
  /** The browser may ask the user. With `quiet` it does nothing instead. */
  async open(quiet = false): Promise<boolean> {
    if (this.#access) return true;
    if (!MidiKeys.there) return false;
    if (quiet) { const now = await navigator.permissions?.query({ name: "midi" as PermissionName }).catch(() => null); if (now?.state !== "granted") return false; }
    const access = await navigator.requestMIDIAccess();
    this.#access = access;
    const wire = () => { for (const input of access.inputs.values()) input.onmidimessage = (e) => { if (e.data && (this.#chosen === "all" || this.#chosen === input.id)) this.read(e.data); }; this.changed(); };
    access.onstatechange = wire;
    wire();
    return true;
  }
  read([status, pitch, velocity]: Uint8Array | number[]) {
    const kind = status & 0xf0;
    if (kind === 0x90 && velocity) this.#heard(pitch, velocity / 127); else if (kind === 0x80 || kind === 0x90) this.#heard(pitch, 0);
  }
}
