import type { LicenseShown } from "../components/licenses.ts";
import type { PluginShown } from "../components/pluginInfo.ts";
import { defineStore } from "pinia";
import { computed, ref, shallowRef, watch } from "vue";
import type { EditOptions, Operation } from "../core/session.ts";
import type { Message } from "../core/session.ts";
import { library, session } from "../core/page.ts";
import { titleOf } from "../core/library.ts";
import { singersOf } from "../core/lyrics.ts";
import { beatsOf, spanOf } from "../core/timing.ts";
import { type Where, clipsIn, onlyAudio } from "../edit/audio.ts";
import { Chords } from "../edit/chords.ts";
import type { Voice } from "../core/audition.ts";
import { isDrums } from "../edit/bars.ts";
import { type Origins, type Version, carried } from "../edit/linear.ts";
import { type Ground, sectionGround, songGround } from "../edit/ground.ts";
import { clipsOfTake, listOf, takesIn } from "../edit/takes.ts";
import { barLength, beatLength, chain, channelsOf, harmonyIn, isAudioTrack, nameOf, partIn, sectionsOf, songPart, writtenPart } from "../edit/tree.ts";
import { ratio } from "../../../engine/compiler/ratio.ts";
import type { Icon } from "../components/icons.ts";
import { useLibrary } from "./library.ts";
import { useSession } from "./session.ts";

export const TABS = ["notes", "clip", "sound", "route", "automation", "track", "section", "chords", "record"] as const;
export type Tab = (typeof TABS)[number];
export const VIEWS = ["sections", "mixer", "definitions", "song"] as const;
export type View = (typeof VIEWS)[number];
export interface Entry { label: string; keys?: string; icon?: Icon; off?: boolean; /** Something that is on or off. */ on?: boolean; red?: boolean; /** Why it cannot be chosen. */ note?: string; run(): void }
export interface Menu { x: number; y: number; items: (Entry | null)[] }
export interface Field { name: string; label: string; value: string; kind?: "text" | "number" | "lines" | /** A number with a button on each side. */ "step"; min?: number; max?: number; /** More about the label. */ hint?: string; /** It cannot be changed here. */ off?: boolean; wide?: boolean; options?: { value: string; label: string }[]; groups?: { label: string; options: { value: string; label: string }[] }[] }
/** A question with a few answers. `check` gives the reason why they are not good.
 *  With `tells` there is nothing to choose, and it only has the button that closes it. */
export interface Ask { title: string; text?: string; /** Everything about a plugin. */ plugin?: PluginShown; fields: Field[]; ok: string; red?: boolean; /** Large fields for a finger. */ steps?: boolean; tells?: boolean; /** The page of the manual about it. */ page?: string; /** What the user agrees to, or did. */ terms?: LicenseShown[]; check?(values: Record<string, string>): string | null | Promise<string | null>; done(values: Record<string, string> | null): void }

/** A screen of a phone. The editors cover the table there. */
/** One area at a time. A phone on its side is as wide as some windows, but never as high. */
export const narrowScreen = matchMedia("(max-width:900px),(max-height:500px)");
const low = matchMedia("(max-height:500px)"), phone = matchMedia("(max-width:640px),(max-height:500px)"), slim = matchMedia("(max-width:480px),(max-width:640px) and (min-height:501px)"), coarse = matchMedia("(pointer:coarse)");
const HUES = ["#ff8a6b", "#f2b84b", "#7cc6ff", "#8bd17c", "#e58ad0", "#b9a2ff", "#5fd0c0", "#f0776f", "#c9c26a", "#9ab4d8"], PLAIN = "#d8d8d2";

/** What the screen shows of the open song, and what is chosen on it. */
export const useDesk = defineStore("desk", () => {
  const files = useLibrary(), store = useSession();
  const section = ref(""), step = ref<number | null>(null), channel = ref(""), tab = ref<Tab>("notes"), /** The bar that is open among the chords. */ bar = ref<number | null>(null), kept = ref<View>("sections"), /** The screen in the middle. Choosing one closes the words. */ view = computed({ get: () => kept.value, set(to: View) { kept.value = to; lyrics.value = false; } }), /** The words have the middle for themselves, or the whole screen. */ lyrics = ref(false), only = ref(false), /** Who sings in the words, or null for all. */ singer = ref<string | null>(null), front = ref<"song" | "module">("song"), narrow = ref<"work" | "source" | "plugins">("work");
  /** Opens the manual at `page` or `page#heading`. */
  function showHelp(place: string) { const [page, at] = place.split("#"); help.value = page; helpAt.value = at; }
  /** Whether an AI agent asks something, and whether the question is folded away. */
  const agentAsks = ref(false), agentFolded = ref(false);
  const plugins = ref(false), offered = ref<{ kind: "" | "instrument" | "effect" }>({ kind: "" }), welcome = ref(false), /** The app is newer than at the last visit, and the welcome screen says so. */ updated = ref(false), settings = ref<string | null>(null), /** The page of the manual that is open, "" for its first page. */ help = ref<string | null>(null), /** The heading that the help opens at. */ helpAt = ref<string>(), history = ref(false), /** What the dialog of the audio exports is open for. */ exporting = ref<"song" | "stems" | null>(null), problems = ref(false), effect = ref<number | null>(null), definition = ref(""), clips = shallowRef<ReadonlySet<string>>(new Set()), /** The parameter below the piano roll, by track. None: the velocity. */ lanes = shallowRef<Record<string, string>>({}), menu = shallowRef<Menu | null>(null), question = shallowRef<Ask | null>(null);
  /** Whether a finger points, and no mouse. */
  const finger = ref(coarse.matches); coarse.addEventListener("change", () => { finger.value = coarse.matches; });
  const tight = ref(phone.matches), over = ref(false), /** A phone held upright, with two rows above and the screens below. */ upright = ref(slim.matches), /** A phone on its side. */ flat = ref(low.matches && !slim.matches), raised = ref(false);
  const turned = () => { upright.value = slim.matches; flat.value = low.matches && !slim.matches; if (!flat.value) raised.value = false; };
  slim.addEventListener("change", turned); low.addEventListener("change", turned);
  /** The editors take the room below the table, so its rows are low and the volumes closed. */
  const brief = computed(() => !tight.value && files.device.dock), /** The volumes are open all the same, until the editors close. */ lifted = ref(false);
  watch(brief, () => { lifted.value = false; }, { flush: "sync" });
  /** Whether the volumes below the table are open. On a phone on its side they start closed, any other screen has them as they were left. */
  const volumes = computed({ get: () => (flat.value ? raised.value : brief.value ? lifted.value : files.device.volumes), set(on) { if (flat.value) raised.value = on; else if (brief.value) lifted.value = on; else if (on !== files.device.volumes) void device({ volumes: on }); } });
  phone.addEventListener("change", () => { if (phone.matches) over.value = files.device.dock; tight.value = phone.matches; });
  /** Whether the editors are open. A phone starts with the table, any other screen as it was left. They stay when the window gets small. */
  const dock = computed({ get: () => (tight.value ? over.value : files.device.dock), set(on) { if (tight.value) over.value = on; else if (on !== files.device.dock) void device({ dock: on }); } });
  /** Whether the list on the left is open. On a narrow screen it lies over the rest, so it starts closed there. A wide one has it as it was left. */
  const narrowed = ref(narrowScreen.matches), drawn = ref(false), list = computed({ get: () => (narrowed.value ? drawn.value : files.device.explorer), set(on) { if (narrowed.value) drawn.value = on; else if (on !== files.device.explorer) void device({ explorer: on }); } });
  narrowScreen.addEventListener("change", () => { narrowed.value = narrowScreen.matches; drawn.value = false; });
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
  /** The tracks that play notes and have a sound. */
  const noted = computed(() => tracks.value.filter((name) => !laned.value.get(name) && !quiet.value.has(name) && !linear.value.has(name) && song.value?.tracks.find((x) => x.name === name)?.channel));
  /** The track that this song has for hearing its chords, when it is still there. */
  const chordTrack = computed(() => { const name = files.device.chordTracks[files.open.song?.id ?? ""]; return name !== undefined && noted.value.includes(name) ? name : null; });
  const chordVoice = computed((): Voice => (chordTrack.value === null ? { sound: files.device.chordSound } : { track: chordTrack.value }));
  /** Keeps the track for this song, or with null none. */
  function hearChordsWith(name: string | null) { const id = files.open.song?.id, { [id ?? ""]: _, ...others } = files.device.chordTracks; if (id) void device({ chordTracks: name === null ? others : { ...others, [id]: name } }); }
  /** The sections that have chords, of their own or from the section that they are based on. */
  const harmonized = computed(() => new Set(sections.value.filter((s) => { if (!chain(file.value, s).some(harmonyIn)) return false; try { return new Chords(source.value, file.value, s, barsOf(s)).bars.some((b) => b?.items.some((c) => c !== "N.C." && c !== "~")); } catch { return true; } })));
  /** The dialog that makes a clip from the chords of a section, and the track that it was opened at. */
  const accompany = ref<{ section: string; track?: string } | null>(null);
  /** The audio tracks that have their clips at places of the song, and no part in a section (spec §41.1). */
  const linear = computed(() => new Set(tracks.value.filter((name) => songPart(file.value, name))));
  /** Where the editors of audio write. */
  const where = (): Where => ({ section: linear.value.has(channel.value) ? null : section.value, track: channel.value });
  /** The chosen clips of the audio editor, by the place that they are at. The timeline shows and changes them, too. */
  const picks = shallowRef<{ section: string | null; track: string; list: readonly number[] }>({ section: null, track: "", list: [] });
  /** The take of the chosen part of a comp. */
  const taken = ref<string | null>(null);
  const songBars = computed(() => (song.value ? songGround(song.value) : null));
  /** How far the audio of a linear track goes, also after the end of the song, in beats from the first sound. */
  function lastOf(name: string): number {
    const whole = songBars.value, part = songPart(file.value, name), all = song.value;
    if (!whole || !part || !all) return 0;
    // Nobody knows how long a clip after the end is. It gets a bar.
    const takes = takesIn(part), t = all.tracks.find((x) => x.name === name), size = whole.bars.at(-1)?.size.value ?? 4, written = [...clipsIn(part), ...(takes ? listOf(takes).flatMap(clipsOfTake) : [])].map((c) => whole.place(c.at.text)?.value ?? 0).filter((x) => x >= whole.end.value).map((x) => x + size);
    return Math.max(0, ...written, ...[...t?.clips ?? [], ...t?.comps.flatMap((c) => c.takes.flatMap((x) => x.clips)) ?? []].map((c) => c.start.minus(all.start).value + beatsOf(all, c)));
  }
  /** The bars that the editors of audio show. */
  const ground = computed((): Ground => {
    const name = section.value, whole = songBars.value, part = linear.value.has(channel.value) ? songPart(file.value, channel.value) : undefined;
    if (part && whole && song.value) { const reach = lastOf(channel.value); return reach > whole.end.value ? songGround(song.value, reach) : whole; }
    const p = played(name);
    try { return sectionGround(barsOf(name), barLength(file.value, name), beatLength(file.value, name), p); } catch { return sectionGround(barsOf(name), ratio(4), ratio(1), p); }
  });
  const singers = computed(() => (song.value ? singersOf(song.value) : []));
  watch(singers, (all) => { if (singer.value !== null && !all.includes(singer.value)) singer.value = null; });
  watch(lyrics, (on) => { if (!on) only.value = false; }, { flush: "sync" });
  /** Shows the words in the middle, also where the editors or another area were. */
  function openLyrics() { lyrics.value = true; over.value = false; narrow.value = "work"; }
  const title = computed(() => files.open.song ? titleOf({ ...files.open.song, text: source.value || files.open.song.text }) : "");

  // Only a track with its own audio is recorded.
  watch(() => tab.value === "record" && !linear.value.has(channel.value), (on) => { if (on) tab.value = "notes"; }, { flush: "sync" });
  // What is gone cannot stay chosen.
  watch([sections, channels], () => {
    if (!sections.value.includes(section.value)) section.value = song.value?.sections[0]?.name ?? sections.value[0] ?? "";
    if (!channels.value.some((c) => c.name === channel.value)) channel.value = tracks.value[0] ?? channels.value[0]?.name ?? "";
    if (step.value !== null && song.value?.sections[step.value]?.name !== section.value) step.value = null;
  }, { immediate: true, flush: "sync" });
  watch(() => store.document, () => { section.value = song.value?.sections[0]?.name ?? sections.value[0] ?? ""; channel.value = tracks.value.find((t) => section.value && writtenPart(file.value, section.value, t)) ?? tracks.value[0] ?? ""; tab.value = "notes"; step.value = null; lanes.value = {}; clips.value = new Set(); front.value = "song"; over.value = false; });

  /** Changes the song. Resolves to true when it did. */
  async function edit(operation: Operation, said?: EditOptions["said"], choose?: EditOptions["choose"], { origins, ...more }: Pick<EditOptions, "mend" | "agree" | "check" | "mixing"> & { /** Where the sections that play now come from, after an edit of their order. */ origins?(): Origins | undefined } = {}) {
    let got: { was: Version; now: Version; moved: number; gone: number } | null = null;
    // Everything that changes the order or the length of the sections comes through here, and the audio of the song goes along.
    const done = await session.edit(operation, { said, ...(choose && { choose }), ...more, ...(linear.value.size && { follow(was: Version, now: Version) { const { changes, moved, gone } = carried(was, now, origins?.()); got = moved || gone ? { was, now, moved, gone } : null; return changes; } }) }) === null, news = got as { was: Version; now: Version; moved: number; gone: number } | null;
    if (done && news) { const { was, now, moved, gone } = news, after = session.document?.text; took.value = after === undefined || after === was.source ? null : { was, now, moved, gone, after }; }
    return done;
  }
  /** What the last step did to the audio of the song. It counts while that is the last step. */
  const took = shallowRef<{ was: Version; now: Version; moved: number; gone: number; after: string } | null>(null), carriedNow = computed(() => (took.value && source.value === took.value.after ? took.value : null));
  /** Only the order or the length changes, and the audio stays where it was. That is one step with the change itself. */
  async function leave() {
    const now = carriedNow.value;
    if (!now) return;
    took.value = null;
    const changes = [{ from: 0, to: now.was.source.length, text: now.now.source }], made = await session.trial(now.was.source);
    await session.edit(() => changes, { instead: { source: now.was.source, made }, follow: (was, next) => carried(was, next, undefined, true).changes, said: { key: "said.audioLeft" } });
  }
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
  return { lyrics, only, singer, singers, openLyrics, agentAsks, agentFolded, section, step, channel, tab, tight, brief, noted, chordTrack, chordVoice, hearChordsWith, harmonized, accompany, finger, upright, flat, volumes, dock, list, bar, view, front, narrow, plugins, offered, browse, welcome, updated, settings, help, helpAt, showHelp, history, exporting, problems, effect, definition, clips, lanes, menu, question, file, source, song, sections, tracks, channels, plays, played, barsOf, barSize, kind, laned, quiet, linear, where, ground, songBars, lastOf, picks, taken, title, color: (name: string) => color(name), PLAIN, edit, carriedNow, leave, dropNews: () => { took.value = null; }, ask, openMenu, show, setting, device };
});
