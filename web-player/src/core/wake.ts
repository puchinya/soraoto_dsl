/** What this needs of the page. */
export interface Screen {
  /** Undefined where the browser has no Wake Lock. */
  wakeLock?: Pick<WakeLock, "request">;
  /** Calls back when the page comes into sight or goes out of it. */
  onSight(changed: () => void): void;
  visible(): boolean;
  /** The device refused, as with a low battery. The song plays anyway. */
  refused(e: unknown): void;
}

/** Keeps the screen on, so that a device does not go to sleep while a song plays. */
export class Awake {
  #screen: Screen;
  #wanted = false;
  #lock: WakeLockSentinel | undefined;
  #asking = false;
  constructor(screen: Screen) { this.#screen = screen; screen.onSight(() => void this.#ask()); }

  set(wanted: boolean) {
    if (wanted === this.#wanted) return;
    this.#wanted = wanted;
    if (wanted) { void this.#ask(); return; }
    const lock = this.#lock;
    this.#lock = undefined;
    void lock?.release().catch(() => {});
  }
  /** The browser takes the lock back when the page goes out of sight, and gives a new one only in sight. */
  async #ask() {
    const { wakeLock } = this.#screen;
    if (!wakeLock || this.#asking || !this.#wanted || !this.#screen.visible() || (this.#lock && !this.#lock.released)) return;
    this.#asking = true;
    try {
      const lock = await wakeLock.request("screen");
      if (this.#wanted) this.#lock = lock; else await lock.release();
    } catch (e) { this.#screen.refused(e); }
    finally { this.#asking = false; }
    // The page may have gone and come back meanwhile. A refusal is not asked again until then.
    if (this.#lock?.released) void this.#ask();
  }
}
