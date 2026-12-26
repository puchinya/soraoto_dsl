// The key to Google Drive. It lives in the memory of the open tabs only: it is never kept, and no log has it.
import type { Channel } from "../library.ts";

export interface Held { token: string; until: number }
export class Key {
  #held: Held | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #channel: Channel;
  /** Told when a key comes or ends. `left` means that the user disconnected in another tab. */
  changed: (what: "came" | "ended" | "left") => void = () => {};
  constructor(channel: Channel) {
    this.#channel = channel;
    channel.onmessage = ({ data }) => {
      if (data?.ask) { if (this.token) channel.postMessage({ key: this.#held }); }
      else if (data?.left) { this.#drop(); this.changed("left"); }
      else if (typeof data?.key?.token === "string" && data.key.until > (this.#held?.until ?? 0)) this.#take(data.key);
    };
  }
  get token() { return this.#held && this.#held.until > Date.now() ? this.#held.token : null; }
  #take(held: Held) {
    this.#held = held;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.end(), Math.max(0, held.until - Date.now()));
    (this.#timer as { unref?(): void }).unref?.();
    this.changed("came");
  }
  #drop() { this.#held = null; clearTimeout(this.#timer); }
  /** A key that this page got itself, also for the other tabs. */
  give(held: Held) { this.#channel.postMessage({ key: held }); this.#take(held); }
  /** Another tab may have one. */
  ask() { this.#channel.postMessage({ ask: true }); }
  /** Google takes it no longer. */
  end() { this.#drop(); this.changed("ended"); }
  leave() { this.#drop(); this.#channel.postMessage({ left: true }); }
}
