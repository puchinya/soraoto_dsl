import type { LicenseShown } from "../components/licenses.ts";
import { defineStore } from "pinia";
import { computed, ref, shallowRef, watch } from "vue";
import type { EditOptions, Operation } from "../core/session.ts";
import type { Message } from "../core/session.ts";
import { library, session } from "../core/page.ts";
import { titleOf } from "../core/library.ts";
import { spanOf } from "../core/timing.ts";
import { onlyAudio } from "../edit/audio.ts";
import { isDrums } from "../edit/bars.ts";
import { barLength, chain, channelsOf, isAudioTrack, nameOf, partIn, sectionsOf, writtenPart } from "../edit/tree.ts";
import type { Icon } from "../components/icons.ts";
import { useLibrary } from "./library.ts";
import { useSession } from "./session.ts";

export const TABS = ["notes", "clip", "sound", "route", "automation", "track", "section", "chords"] as const;
export type Tab = (typeof TABS)[number];
export const VIEWS = ["sections", "mixer", "definitions", "song"] as const;
export type View = (typeof VIEWS)[number];
export interface Entry { label: string; keys?: string; icon?: Icon; off?: boolean; /** Something that is on or off. */ on?: boolean; red?: boolean; run(): void }
export interface Menu { x: number; y: number; items: (Entry | null)[] }
export interface Field { name: string; label: string; value: string; kind?: "text" | "number" | "lines"; min?: number; max?: number; options?: { value: string; label: string }[]; groups?: { label: string; options: { value: string; label: string }[] }[] }
/** A question with a few answers. `check` gives the reason why they are not good.
 *  With `tells` there is nothing to choose, and it only has the button that closes it. */
export interface Ask { title: string; text?: string; fields: Field[]; ok: string; red?: boolean; tells?: boolean; /** Of a plugin. None: it is a part of this app. */ licenses?: LicenseShown[]; /** The page of the manual about it. */ page?: string; /** What the user agrees to, or did. */ terms?: LicenseShown[]; check?(values: Record<string, string>): string | null | Promise<string | null>; done(values: Record<string, string> | null): void }

/** A screen of a phone. The editors cover the table there. */
const phone = matchMedia("(max-width:640px),(max-height:500px)"), slim = matchMedia("(max-width:480px),(max-width:640px) and (min-height:501px)");
const HUES = ["#ff8a6b", "#f2b84b", "#7cc6ff", "#8bd17c", "#e58ad0", "#b9a2ff", "#5fd0c0", "#f0776f", "#c9c26a", "#9ab4d8"], PLAIN = "#d8d8d2";

/** What the screen shows of the open song, and what is chosen on it. */
export const useDesk = defineStore("desk", () => {
  const files = useLibrary(), store = useSession();
  const section = ref(""), step = ref<number | null>(null), channel = ref(""), tab = ref<Tab>("notes"), /** The bar that is open among the chords. */ bar = ref<number | null>(null), view = ref<View>("sections"), front = ref<"song" | "module">("song"), narrow = ref<"work" | "source" | "plugins">("work");
  /** Opens the manual at `page` or `page#heading`. */
  function showHelp(place: string) { const [page, at] = place.split("#"); help.value = page; helpAt.value = at; }
  /** Whether an AI agent asks something, and whether the question is folded away. */
  const agentAsks = ref(false), agentFolded = ref(false);
  const plugins = ref(false), offered = ref<{ kind: "" | "instrument" | "effect" }>({ kind: "" }), welcome = ref(false), settings = ref<string | null>(null), /** The page of the manual that is open, "" for its first page. */ help = ref<string | null>(null), /** The heading that the help opens at. */ helpAt = ref<string>(), history = ref(false), /** What the dialog of the audio exports is open for. */ exporting = ref<"song" | "stems" | null>(null), problems = ref(false), effect = ref<number | null>(null), definition = ref(""), clips = shallowRef<ReadonlySet<string>>(new Set()), /** The parameter below the piano roll, by track. None: the velocity. */ lanes = shallowRef<Record<string, string>>({}), menu = shallowRef<Menu | null>(null), question = shallowRef<Ask | null>(null);
  const tight = ref(phone.matches), over = ref(false), /** A phone held upright, with two rows above and the screens below. */ upright = ref(slim.matches);
  slim.addEventListener("change", () => { upright.value = slim.matches; });
  phone.addEventListener("change", () => { if (phone.matches) over.value = files.device.dock; tight.value = phone.matches; });
  /** Whether the editors are open. A phone starts with the table, any other screen as it was left. They stay when the window gets small. */
  const dock = computed({ get: () => (tight.value ? over.value : files.device.dock), set(on) { if (tight.value) over.value = on; else if (on !== files.device.dock) void device({ dock: on }); } });
  // Another view would be under the editors.
  watch(view, () => { over.value = false; }, { flush: "sync" });
  const file = computed(() => store.state.file), source = computed(() => store.state.source), song = computed(() => store.song);
  const sections = computed(() => sectionsOf(file.value).map((s) => s.name.text)), tracks = computed(() => song.value?.tracks.map((t) => t.name) ?? []), channels = computed(() => channelsOf(file.value).map((c) => ({ name: nameOf(c), kind: c.kind })));
  const hues = computed(() => new Map(tracks.value.map((t, i) => [t, HUES[i % HUES.length]]))), color = (name: string) => hues.value.get(name) ?? "#b9bdc4";
  const plays = computed(() => { const out = new Map<string, number[]>(); song.value?.sections.forEach((s, i) => out.set(s.name, [...(out.get(s.name) ?? []), i])); return out; });
  /** The time that a section plays which is open: the chosen one of the arrangement, or the first. */
  const played = (name = section.value) => { const all = plays.value.get(name) ?? [], i = step.value !== null && all.includes(step.value) ? step.value : all[0]; return i === undefined ? null : { index: i, ...song.value!.sections[i], ...spanOf(song.value!, song.value!.sections[i]) }; };
  const barsOf = (name: string): number => { const i = plays.value.get(name)?.[0]; return i !== undefined ? song.value!.sections[i].bars : chain(file.value, name).find((s) => s.bars)?.bars ?? 4; };
  const kind = computed(() => channels.value.find((c) => c.name === channel.value)?.kind);
  /** Quarter notes of a bar, or 4 when the meter changes inside the section. */
  const barSize = (name = section.value) => { try { return barLength(file.value, name).value; } catch { return 4; } };
  /** Whether clips of a track have lanes. A track without a clip does not say. */
  const laned = computed(() => { const out = new Map<string, boolean>(); for (const t of tracks.value) for (const s of sectionsOf(file.value)) { const v = partIn(s, t)?.value; if (v?.kind === "pattern" && !onlyAudio(v)) { out.set(t, isDrums(file.value, [s], v)); break; } } return out; });
  /** The tracks that play audio and no notes. */
  const quiet = computed(() => new Set(tracks.value.filter((name) => isAudioTrack(file.value, name))));
  const title = computed(() => files.open.song ? titleOf({ ...files.open.song, text: source.value || files.open.song.text }) : "");

  // What is gone cannot stay chosen.
  watch([sections, channels], () => {
    if (!sections.value.includes(section.value)) section.value = song.value?.sections[0]?.name ?? sections.value[0] ?? "";
    if (!channels.value.some((c) => c.name === channel.value)) channel.value = tracks.value[0] ?? channels.value[0]?.name ?? "";
    if (step.value !== null && song.value?.sections[step.value]?.name !== section.value) step.value = null;
  }, { immediate: true, flush: "sync" });
  watch(() => store.document, () => { section.value = song.value?.sections[0]?.name ?? sections.value[0] ?? ""; channel.value = tracks.value.find((t) => section.value && writtenPart(file.value, section.value, t)) ?? tracks.value[0] ?? ""; tab.value = "notes"; step.value = null; lanes.value = {}; clips.value = new Set(); front.value = "song"; over.value = false; });

  /** Changes the song. Resolves to true when it did. */
  const edit = async (operation: Operation, said?: EditOptions["said"], choose?: EditOptions["choose"], more: Pick<EditOptions, "mend" | "agree"> = {}) => await session.edit(operation, { said, ...(choose && { choose }), ...more }) === null;
  const ask = (what: Omit<Ask, "done">) => new Promise<Record<string, string> | null>((resolve) => { question.value = { ...what, done(values) { question.value = null; resolve(values); } }; });
  const openMenu = (at: MouseEvent | HTMLElement, items: (Entry | null)[]) => { const box = at instanceof HTMLElement ? at.getBoundingClientRect() : null; menu.value = { x: box ? box.left : (at as MouseEvent).clientX, y: box ? box.bottom + 4 : (at as MouseEvent).clientY, items }; };
  /** Chooses, and opens the editor of `tab`. */
  function show(what: { section?: string; channel?: string; tab?: Tab }, open = true) {
    if (what.section !== undefined && what.section !== section.value) { section.value = what.section; step.value = null; }
    if (what.channel !== undefined) channel.value = what.channel;
    if (what.tab) { tab.value = what.tab; if (open) dock.value = true; }
    narrow.value = "work";
  }
  /** Opens the list of plugins with one kind, or all. */
  function browse(kind: "" | "instrument" | "effect") { offered.value = { kind }; plugins.value = true; }
  const setting = (change: Parameters<typeof library.set>[0]) => library.set(change).catch((e) => session.say("error", "status.notKept", { message: String(e) }));
  const device = (change: Parameters<typeof library.setDevice>[0]) => library.setDevice(change).catch(() => {});
  return { agentAsks, agentFolded, section, step, channel, tab, tight, upright, dock, bar, view, front, narrow, plugins, offered, browse, welcome, settings, help, helpAt, showHelp, history, exporting, problems, effect, definition, clips, lanes, menu, question, file, source, song, sections, tracks, channels, plays, played, barsOf, barSize, kind, laned, quiet, title, color: (name: string) => color(name), PLAIN, edit, ask, openMenu, show, setting, device };
});
