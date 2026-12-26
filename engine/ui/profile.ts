// What a screen can use of a plugin (spec §69.9).
import type { CatalogEntry } from "../compiler/catalog.ts";
import type { CommandType, Profile } from "./screen.ts";

/** `files` are those of the archive. */
export const profileOf = (entry: CatalogEntry, files: { has(path: string): boolean }): Profile => ({
  parameter: (path) => { const p = entry.parameters.find((p) => p.path === path); return p && { path, type: p.type, unit: p.unit, ...(p.values && { values: p.values }), ...(p.readOnly && { readOnly: true }), ...(p.hidden && { hidden: true }) }; },
  queue: (name) => !!entry.queues?.includes(name),
  slot: (id) => !!entry.slots?.some((s) => s.id === id),
  command: (id) => { const c = entry.commands?.find((c) => c.id === id); return c && { parameters: c.parameters.map((p) => p.type as CommandType), result: c.result as CommandType }; },
  canvas: (id) => !!entry.canvases?.some((c) => c.id === id),
  preset: (name) => Object.hasOwn(entry.presets, name),
  picture: (path) => files.has(`ui/${path}`),
});
