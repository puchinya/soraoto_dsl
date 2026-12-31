// The outputs of a plugin beside the main one (spec §25.1), and the sound that a renderer makes for them (spec §31.16).
import type { AudioBus, Descriptor } from "./types.ts";

export const othersOf = (d: Pick<Descriptor, "audio_buses">): AudioBus[] => d.audio_buses.filter((b) => b.direction === "output" && b.role === "aux");

/** Sound of one of them. It has the lead of the main one. */
export interface Other { bus_id: number; audio: Float32Array<ArrayBuffer>[] }
/** Checks what a renderer gave beside the main sound. A silent output may be missing. `fits` throws when a sound is not right. */
export function checkedOthers(value: unknown, asked: readonly number[], fits: (audio: unknown) => void): Other[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new TypeError("the renderer gave outputs that are not a list");
  return value.map((o, i): Other => {
    const { bus_id, audio } = o ?? {};
    if (!asked.includes(bus_id)) throw new TypeError(`the renderer gave the output ${bus_id}, which nobody asked for`);
    if (value.findIndex((x) => x?.bus_id === bus_id) !== i) throw new TypeError(`the renderer gave the output ${bus_id} twice`);
    fits(audio);
    return { bus_id, audio };
  });
}
