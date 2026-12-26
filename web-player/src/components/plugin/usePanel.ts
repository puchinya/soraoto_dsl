// Makes the panel of a device in the open song, and what its screen draws from.
import { type ComputedRef, type Ref, computed, onScopeDispose, provide, ref, shallowRef, watch } from "vue";
import type * as A from "../../../../engine/compiler/ast.ts";
import type { CatalogEntry, CatalogParameter } from "../../../../engine/compiler/catalog.ts";
import type { Device, Level } from "../../../../engine/compiler/song.ts";
import type { Value } from "../../../../engine/host/types.ts";
import type { Said } from "../../../../engine/ui/screen.ts";
import { writeFiles, writeState } from "../../../../engine/compiler/state.ts";
import { bodies, editorThread, moduleAt, session, studio, users } from "../../core/page.ts";
import { packageOf } from "../../core/plugin/packages.ts";
import { type Edit, type Now, Panel, type View } from "../../core/plugin/panel.ts";
import type { Operation } from "../../core/session.ts";
import { inTurn } from "../../edit/check.ts";
import { exactText, numberText, parameterOf, putParameter } from "../../edit/settings.ts";
import { putKept } from "../../edit/state.ts";
import { type Change, indent, replace, textOf } from "../../edit/text.ts";
import type { Song } from "../../edit/tree.ts";
import { textIn } from "../../edit/tree.ts";
import { useDesk } from "../../stores/desk.ts";
import { useActions } from "../actions.ts";
import { hear } from "../listen.ts";
import { paramLabel } from "../parameters.ts";
import { type Shown, SHOWN, type Written } from "./context.ts";
import { i18n } from "../../i18n/index.ts";

export type DeviceNode = A.Component | A.Atom | A.Ref;
export interface Where { channel: string; device: Device; index: number | null; entry: CatalogEntry | undefined; node: DeviceNode | undefined; find(file: Song): DeviceNode | undefined; color: string }
const EMPTY: View = { states: {}, running: null, failed: {}, choices: {}, drawings: {}, slots: {}, presets: [], broken: null, missing: [] };

export function usePanel(where: ComputedRef<Where>) {
  const desk = useDesk(), actions = useActions(), panel = shallowRef<Panel | null>(null), view = shallowRef<Readonly<View>>(EMPTY), pictures = new Map<string, string>();
  const parameter = (path: string): CatalogParameter => where.value.entry!.parameters.find((p) => p.path === path)!;
  const written = (path: string) => { const { node } = where.value; return node && node.kind !== "ref" ? parameterOf(node, path).setting : undefined; };
  const plain = (v: Level | undefined): Value | undefined => (typeof v === "object" ? (v.beats.value * 60) / Number(desk.song?.tempo[0]?.a ?? 120) : v);
  const params = computed(() => Object.fromEntries((where.value.entry?.parameters ?? []).map((p) => [p.path, plain(where.value.device.values[p.path]) ?? p.default])));
  const now = computed<Now>(() => { const { device } = where.value; return { params: params.value, preset: device.preset, state: device.state, files: device.files }; });

  const setting = (source: string, node: DeviceNode, path: string, v: string | number | null) => { const q = parameter(path), was = node.kind === "ref" ? undefined : parameterOf(node, path).setting; return putParameter(source, node, path, v === null || typeof v === "string" ? v : q.type === "int" ? String(Math.round(v)) : numberText(v, q.unit, was && textOf(source, was.value))); };
  const each = (values: Record<string, string | number | null>) => Object.entries(values).map(([path, v]) => (s: string, f: Song): readonly Change[] => setting(s, where.value.find(f)!, path, v));
  const texts = (values: Record<string, Value | null>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "boolean" ? String(v) : v]));
  const name = (preset: string | null | undefined) => `${where.value.device.name}${preset ? `.${preset}` : ""}`;
  /** Everything of a preset in place of what the song has. */
  const wholly = ({ values, preset, kept }: Edit) => (s: string, f: Song) => {
    const node = where.value.find(f)!, pad = `${indent(s, node.from)}  `, lines = Object.entries(values).map(([path, v]) => `${path}: ${exactText(v!, parameter(path).unit, parameter(path).type)}`);
    if (kept?.state) lines.push(`state ${writeState(kept.state, pad)}`);
    if (kept?.files) lines.push(`files ${writeFiles(kept.files, pad)}`);
    return replace(node, `${name(preset)}${lines.length ? ` {\n${lines.map((l) => `${pad}${l}\n`).join("")}${pad.slice(2)}}` : ""}`);
  };
  const operation = (e: Edit): Operation => (source) => inTurn(source, e.whole ? [wholly(e)] : [
    ...(e.preset === undefined ? [] : [(_: string, f: Song) => { const n = where.value.find(f)!; return replace(n.kind === "component" ? n.path : n, name(e.preset)); }]),
    ...each(texts(e.values)), ...(e.kept ? [(s: string, f: Song) => putKept(s, where.value.find(f)!, e.kept!)] : []),
  ]);
  const put = (values: Written) => void desk.edit((source) => inTurn(source, each(values))), move = (values: Written) => session.preview((source) => inTurn(source, each(values)));

  /** Without a choice nothing follows. */
  const pick = (extensions: string[], many: boolean) => new Promise<File[]>((done) => { const input = document.createElement("input"); input.type = "file"; input.multiple = many; input.accept = extensions.map((e) => `.${e}`).join(","); input.onchange = () => done([...input.files ?? []]); input.click(); });
  /** Two effects with one name have no place of their own, so nothing is kept for them. */
  const place = () => { const { channel, device, index } = where.value; if (index === null) return `${channel}.sound`; const all = desk.song?.channels.find((c) => c.name === channel)?.effects ?? []; return all.filter((e) => e.name === device.name).length === 1 ? `${channel}.effects.${device.name}` : null; };

  let turn = 0;
  const end = () => { panel.value?.close(); panel.value = null; view.value = EMPTY; pictures.forEach((u) => URL.revokeObjectURL(u)); pictures.clear(); };
  watch([() => where.value.entry, () => where.value.channel, () => where.value.index] as const, async ([entry]) => {
    const mine = ++turn;
    end();
    if (!entry) return;
    const song = studio.desk.song?.id ?? "", at = place(), plugin = where.value.device.name, made = await packageOf(entry, () => moduleAt(entry.module));
    if (mine !== turn) return;
    const next = new Panel(entry, made, now.value, {
      edit: (e) => desk.edit(operation(e)), preview: (values) => session.preview((source) => inTurn(source, each(texts(values)))), calm: () => session.calm(),
      note: (pitch) => hear.held(where.value.channel, pitch), hush: () => session.hush(),
      menu(items, chosen) { const box = document.activeElement instanceof HTMLElement ? document.activeElement : document.body; desk.openMenu(box, items.map((i) => ({ label: `${i.checked ? "✓ " : ""}${i.label}`, off: i.enabled === false, run: () => chosen(i.id) }))); },
      pick, name: async (was) => (await actions.askName(i18n.global.t("screen.savePreset"), was)) ?? null, say: (detail) => session.say("error", "status.plugin", { plugin, detail }), log: (what, values) => session.log.add(what, values),
    }, {
      bodies, module: () => moduleAt(entry.module), thread: editorThread,
      user: { read: async () => (at ? users.at(song, at, plugin) : undefined), write: async (change) => { if (at) await users.put(song, { place: at, plugin, ...change }); } },
    });
    next.listen(() => { view.value = next.view; });
    view.value = next.view;
    panel.value = next;
  }, { immediate: true });
  watch(now, (n) => panel.value?.update(n));
  onScopeDispose(() => { turn++; end(); });

  const say = (said: Said) => { if (typeof said === "string") return said; const l = i18n.global.locale.value; return said[l] ?? Object.entries(said).find(([k]) => k.split("-")[0] === l.split("-")[0])?.[1] ?? Object.values(said)[0]; };
  const picture = (path: string) => { const bytes = panel.value?.package.files.get(`ui/${path}`); if (!bytes) return undefined; let url = pictures.get(path); if (!url) pictures.set(path, (url = URL.createObjectURL(new Blob([bytes], { type: /\.webp$/i.test(path) ? "image/webp" : "image/png" })))); return url; };
  const label = (q: CatalogParameter) => paramLabel(q.path, q.name);
  const shown = {
    get panel() { return panel.value!; }, get entry() { return where.value.entry!; }, view, params, width: ref(1000), height: ref(1000), color: computed(() => where.value.color), parameter, label, say, picture, put, move, calm: () => session.calm(),
    text: (path) => textIn(desk.source, written(path)?.value),
    menu(at, path, more = []) {
      const q = path === null ? null : parameter(path);
      desk.openMenu(at, [...more, ...(q ? [...(more.length ? [null] : []),
        { label: i18n.global.t("screen.reset"), off: !written(path!), run: () => void desk.edit((s, f) => putParameter(s, where.value.find(f)!, path!, null)) },
        ...(q.type === "bool" ? [] : [{ label: i18n.global.t("screen.type"), async run() { const got = await actions.askName(label(q), shown.text(path!) || exactText(params.value[path!], q.unit, q.type)); if (got) await desk.edit((s, f) => putParameter(s, where.value.find(f)!, path!, got)); } }]),
        ...(q.automation !== "none" && q.type === "float" ? [{ label: i18n.global.t("screen.automate"), run: () => desk.show({ channel: where.value.channel, tab: "automation" }) }] : [])] : [])]);
    },
  } satisfies Shown as Shown;
  provide(SHOWN, shown);
  return { panel, view: view as Readonly<Ref<View>>, params, shown, preset: (p: string) => desk.edit(operation({ values: {}, preset: p || null })) };
}
