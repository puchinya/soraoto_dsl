// Takes the files that the user chose in Google Drive. They are copied, and nothing there changes.
import type { Chosen, Drive } from "./drive.ts";

export interface Taking {
  /** What a file may end with, like `.wav`. */
  endings: readonly string[];
  /** True when the file is here already and needs no copy. */
  known?(own: NonNullable<Chosen["own"]>, name: string): Promise<boolean>;
  signal: AbortSignal;
  progress(name: string, share: number): void;
  /** A file of another kind. */
  wrong(name: string): void;
  /** A file that cannot be read. The others go on. */
  failed(name: string, error: unknown): void;
}
/** Google's own documents have no content of their own, whatever they are called. */
const fits = ({ name, type }: Chosen, endings: readonly string[]) => !type.startsWith("application/vnd.google-apps.") && endings.some((e) => name.toLowerCase().endsWith(e));

export async function takeChosen(drive: Pick<Drive, "chosen" | "readBody">, ids: readonly string[], { endings, known, signal, progress, wrong, failed }: Taking): Promise<File[]> {
  const out: File[] = [];
  for (const id of ids) {
    let name = "";
    try {
      const f = await drive.chosen(id, signal);
      ({ name } = f);
      if (!fits(f, endings)) { wrong(name); continue; }
      if (f.own && await known?.(f.own, name)) continue;
      progress(name, 0);
      let there = 0;
      const body = await drive.readBody(f, { part: async () => undefined, keep: async (_, part) => { there += part.size; progress(name, there / f.size); } }, signal);
      out.push(new File([body], name, { type: body.type }));
    } catch (e) {
      signal.throwIfAborted();
      failed(name, e);
    }
  }
  return out;
}
