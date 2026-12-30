// Makes the panel of a device in the open song, and what its screen draws from.
import { type ComputedRef, type Ref, computed, onScopeDispose, provide, ref, shallowRef, watch } from "vue";
import type { CatalogEntry, CatalogParameter } from "../../../../engine/compiler/catalog.ts";
import type { Device } from "../../../../engine/compiler/song.ts";
import type { Value } from "../../../../engine/host/types.ts";
import type { Said } from "../../../../engine/ui/screen.ts";
import { editorThread, openPlugin, server, session, shelfOf, studio, users } from "../../core/page.ts";
import { packageOf } from "../../core/plugin/packages.ts";
import { homeOf } from "../../core/plugin/plugins.ts";
import { servedId } from "../../core/plugin/server.ts";
import { type Edit, type Now, Panel, type View } from "../../core/plugin/panel.ts";
import type { Operation } from "../../core/session.ts";
import { inTurn } from "../../edit/check.ts";
import { type DeviceNode, editDevice, putValues, texts, valuesOf } from "../../edit/device.ts";
import { exactText, parameterOf, putParameter } from "../../edit/settings.ts";
import { type Song, textIn } from "../../edit/tree.ts";
import { useDesk } from "../../stores/desk.ts";
import { useActions } from "../actions.ts";
import { hear } from "../listen.ts";
import { paramLabel } from "../parameters.ts";
import { type Shown, SHOWN, type Written } from "./context.ts";
import { i18n } from "../../i18n/index.ts";

export interface Where { channel: string; device: Device; index: number | null; entry: CatalogEntry | undefined; node: DeviceNode | undefined; find(file: Song): DeviceNode | undefined; color: string }
const EMPTY: View = { states: {}, running: null, failed: {}, choices: {}, drawings: {}, slots: {}, uploading: {}, presets: [], broken: null, missing: [] };

export function usePanel(where: ComputedRef<Where>) {
  const desk = useDesk(), actions = useActions(), panel = shallowRef<Panel | null>(null), view = shallowRef<Readonly<View>>(EMPTY), pictures = new Map<string, string>();
  const parameter = (path: string): CatalogParameter => where.value.entry!.parameters.find((p) => p.path === path)!;
  const written = (path: string) => { const { node } = where.value; return node && node.kind !== "ref" ? parameterOf(node, path).setting : undefined; };
  const params = computed(() => (where.value.entry ? valuesOf(where.value.entry, where.value.device, Number(desk.song?.tempo[0]?.a ?? 120)) : {}));
  const now = computed<Now>(() => { const { device } = where.value; return { params: params.value, preset: device.preset, state: device.state, files: device.files, slots: device.slots }; });

  const at = () => ({ name: where.value.device.name, entry: where.value.entry!, find: where.value.find });
  const operation = (e: Edit): Operation => (source) => editDevice(source, at(), e);
  const put = (values: Written) => void desk.edit((source) => inTurn(source, putValues(at(), values))), move = (values: Written) => session.preview((source) => inTurn(source, putValues(at(), values)));

  /** Without a choice nothing follows. */
  const pick = (extensions: string[], many: boolean) => new Promise<File[]>((done) => { const input = document.createElement("input"); input.type = "file"; input.multiple = many; input.accept = extensions.map((e) => `.${e}`).join(","); input.onchange = () => done([...input.files ?? []]); input.click(); });
  /** Two effects with one name have no place of their own, so nothing is kept for them. */
  const place = () => { const { channel, device, index } = where.value; if (index === null) return `${channel}.sound`; const all = desk.song?.channels.find((c) => c.name === channel)?.effects ?? []; return all.filter((e) => e.name === device.name).length === 1 ? `${channel}.effects.${device.name}` : null; };

  let turn = 0, up = () => {};
  const end = () => { panel.value?.close(); panel.value = null; view.value = EMPTY; pictures.forEach((u) => URL.revokeObjectURL(u)); pictures.clear(); };
  watch([() => where.value.entry, () => where.value.channel, () => where.value.index] as const, async ([entry]) => {
    const mine = ++turn;
    end();
    if (!entry) return;
    const song = studio.desk.song?.id ?? "", kept = place(), plugin = where.value.device.name, made = await packageOf(entry, () => openPlugin(entry.module));
    if (mine !== turn) return;
    const next = new Panel(entry, made, now.value, {
      edit: (e) => desk.edit(operation(e)), preview: (values) => session.preview((source) => inTurn(source, putValues(at(), texts(values)))), calm: () => session.calm(), copy: (text) => navigator.clipboard.writeText(text),
      note: (pitch, _, holds) => { up(); up = hear.held(where.value.channel, pitch, holds); }, hush: () => { up(); session.hush(); },
      attend: () => { if (where.value.index === null && !server.state.via) hear.attend(where.value.channel); }, heard: (sound) => { if (where.value.index === null) hear.window(where.value.channel, sound); },
      menu(items, chosen, canvas) { const box = document.querySelector<HTMLElement>(`[data-canvas="${CSS.escape(canvas ?? "")}"]`) ?? (document.activeElement instanceof HTMLElement ? document.activeElement : document.body); desk.openMenu(box, items.map((i) => ({ label: `${i.checked ? "✓ " : ""}${i.label}`, off: i.enabled === false, run: () => chosen(i.id) }))); },
      pick, name: async (was) => (await actions.askName(i18n.global.t("screen.savePreset"), was)) ?? null, say: (detail) => session.say("error", "status.plugin", { plugin, detail }), log: (what, values) => session.log.add(what, values),
    }, {
      bodies: shelfOf(homeOf(entry)), module: async () => (await openPlugin(entry.module)).module, thread: () => editorThread(entry.module),
      user: { read: async () => (kept ? users.at(song, kept, plugin) : undefined), write: async (change) => { if (kept) await users.put(song, { place: kept, plugin, ...change }); } },
    });
    next.listen(() => { view.value = next.view; });
    view.value = next.view;
    panel.value = next;
  }, { immediate: true });
  watch(now, (n) => panel.value?.update(n));
  // A screen goes on by itself when its server is there again.
  let mode = server.state.mode;
  const unlisten = server.listen((s) => { const back = s.mode === "on" && mode !== "on"; mode = s.mode; if (back && panel.value?.view.broken && servedId(where.value.entry?.module ?? "") !== undefined) panel.value.retry(); });
  onScopeDispose(() => { turn++; end(); unlisten(); });

  const say = (said: Said) => { if (typeof said === "string") return said; const l = i18n.global.locale.value; return said[l] ?? Object.entries(said).find(([k]) => k.split("-")[0] === l.split("-")[0])?.[1] ?? Object.values(said)[0]; };
  const picture = (path: string) => { const bytes = panel.value?.package.files.get(`ui/${path}`); if (!bytes) return undefined; let url = pictures.get(path); if (!url) pictures.set(path, (url = URL.createObjectURL(new Blob([bytes], { type: /\.webp$/i.test(path) ? "image/webp" : "image/png" })))); return url; };
  const label = (q: CatalogParameter) => paramLabel(q.path, q.name);
  const shown = {
    get panel() { return panel.value!; }, get entry() { return where.value.entry!; }, view, params, width: ref(1000), height: ref(1000), color: computed(() => where.value.color), channel: computed(() => where.value.channel), parameter, label, say, picture, put, move, chosen: computed(() => now.value.preset ?? ""), preset: (name) => void desk.edit(operation({ values: {}, preset: name || null })), calm: () => session.calm(),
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
  return { panel, view: view as Readonly<Ref<View>>, params, shown };
}
