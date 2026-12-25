/** What happened, for finding faults. Nothing of it leaves the page. */
export class Log {
  static readonly MOST = 1200;
  lines: string[] = [];
  last = "idle";
  /** Joins every line: the clock of the audio, and the counts of loads and plays. */
  context: () => { load: number; play: number } & Record<string, unknown> = () => ({ load: 0, play: 0 });
  #listeners = new Set<() => void>();

  add(event: string, data: Record<string, unknown> = {}) {
    const context = this.context();
    this.lines.push(JSON.stringify({ wallMs: Math.round(performance.now()), ...context, event, ...data }));
    this.lines.splice(0, this.lines.length - Log.MOST);
    this.last = `L${context.load} P${context.play} · ${event}`;
    this.#tell();
  }
  clear() { this.lines = []; this.last = "cleared"; this.#tell(); }
  listen(listener: () => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  #tell() { this.#listeners.forEach((f) => f()); }
}
