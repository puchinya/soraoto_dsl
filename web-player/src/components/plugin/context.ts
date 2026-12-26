// What the parts of a screen share.
import type { ComputedRef, InjectionKey, Ref } from "vue";
import type { CatalogEntry, CatalogParameter } from "../../../../engine/compiler/catalog.ts";
import type { Value } from "../../../../engine/host/types.ts";
import type { Said, Settings } from "../../../../engine/ui/screen.ts";
import type { Panel, View } from "../../core/plugin/panel.ts";
import type { Entry } from "../../stores/desk.ts";

/** A number, or a text of the song such as `1/8`. */
export type Written = Record<string, string | number>;
export interface Shown {
  panel: Panel; view: Readonly<Ref<View>>; entry: CatalogEntry; color: ComputedRef<string>;
  params: ComputedRef<Record<string, Value>>;
  /** The size of the screen in points. */
  width: Ref<number>; height: Ref<number>;
  parameter(path: string): CatalogParameter;
  /** How the song writes a parameter now. */
  text(path: string): string;
  label(q: CatalogParameter): string;
  say(said: Said): string;
  picture(path: string): string | undefined;
  put(values: Written): void;
  move(values: Written): void;
  calm(): void;
  /** The usual menu of a parameter, after the entries of the screen. */
  menu(at: MouseEvent | HTMLElement, path: string | null, more?: Entry[]): void;
}
export const SHOWN: InjectionKey<Shown> = Symbol("screen of a plugin");

const THEME = ["accent", "background", "surface", "text"];
/** A color of a screen: `#rrggbb` or a name of the theme. */
export const colorOf = (v: unknown) => (typeof v !== "string" ? undefined : THEME.includes(v) ? `var(--ui-${v})` : v);
const length = (v: unknown) => (typeof v === "number" ? `${v}px` : typeof v === "string" ? v : undefined);
/** The place and the look that every part can have. */
export function styleOf(s: Settings, picture: (path: string) => string | undefined, layered = false): Record<string, string> {
  const image = typeof s.image === "string" ? picture(s.image) : undefined, all: Record<string, string | undefined> = {
    width: length(s.width), height: length(s.height), flexGrow: s.grow === undefined ? undefined : String(s.grow), gap: length(s.gap), padding: length(s.padding), alignItems: s.align === undefined ? undefined : ({ start: "flex-start", end: "flex-end" } as Record<string, string>)[s.align as string] ?? String(s.align),
    background: colorOf(s.background), "--c": colorOf(s.color), ...(image && { backgroundImage: `url("${image}")`, backgroundSize: "100% 100%" }), ...(layered && { position: "absolute", left: length(s.x) ?? "0", top: length(s.y) ?? "0" }),
  };
  return Object.fromEntries(Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined));
}
/** One of the pictures that stand under each other, for a value between 0 and 1. */
export const frameOf = (url: string, frames: number, at: number) => ({ backgroundImage: `url("${url}")`, backgroundSize: `100% ${frames * 100}%`, backgroundPosition: `0 ${frames > 1 ? (Math.round(at * (frames - 1)) / (frames - 1)) * 100 : 0}%` });
