// What the compiler knows about instruments and effects. `engine/build-catalog.ts` makes the file of the built-in ones.

export interface CatalogParameter {
  path: string;
  type: "float" | "int" | "bool" | "enum";
  min: number;
  max: number;
  unit: string;
  /** Names of an enum, in the order of their numbers. */
  values?: string[];
  default: number | string | boolean;
  automation: "none" | "block" | "sample_accurate";
}

export interface CatalogEntry {
  id: string;
  /** `builtin:…` for an effect inside the engine, else the name of a module. */
  module: string;
  kind: "instrument" | "effect";
  parameters: CatalogParameter[];
  /** Values by path. A value that is not here is the default of the parameter. */
  presets: Record<string, Record<string, number | string | boolean>>;
  /** ID of the audio bus that listens to another channel. */
  sidechain?: number;
}

/** By the name that a song uses. */
export type Catalog = Record<string, CatalogEntry>;

/** What a descriptor says about an instrument or effect. `module` is what `buildPlan` names. */
export function catalogEntry(d: any, module: string, presets: CatalogEntry["presets"] = {}): CatalogEntry {
  const parameters = d.parameters.map((p: any): CatalogParameter => ({
    path: p.path, type: p.type, min: p.min ?? 0, max: p.max ?? (p.enum_values?.length ?? 2) - 1, unit: p.unit, ...(p.enum_values && { values: p.enum_values }),
    default: p.type === "enum" ? p.enum_values[p.default] ?? p.default : p.type === "bool" ? !!p.default : p.default, automation: p.automation,
  }));
  const key = d.audio_buses.find((b: any) => b.direction === "input" && b.role === "sidechain");
  return { id: d.id, module, kind: d.kinds[0], parameters, presets, ...(key && { sidechain: key.id }) };
}
