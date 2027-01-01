// What the menus and buttons do with the audio files of the open song.
import { Another, AUDIO } from "../core/material/materials.ts";
import { Refusal } from "../core/material/coder.ts";
import { drive, library, materials, session, studio } from "../core/page.ts";
import type { AssetRow } from "../core/library.ts";
import { addAudio, usesOf } from "../edit/audio.ts";
import { snapped } from "../edit/ground.ts";
import { inTurn } from "../edit/check.ts";
import { partIn, sectionsOf } from "../edit/tree.ts";
import { addTrack, freshName } from "../edit/structure.ts";
import type { Change } from "../edit/text.ts";
import { useDesk } from "../stores/desk.ts";
import { said, t } from "./actions.ts";
import { chooseFiles } from "./choose.ts";

const megabytes = (n: number) => `${(n / 1e6).toFixed(1)} MB`, ENDINGS = [".wav", ".wave", ".flac", ".wv"];
export const isAudio = (f: File) => AUDIO.test(f.name);
/** The name without its folder. */
export const nameOfAsset = (row: Pick<AssetRow, "path">) => row.path.slice(row.path.indexOf("/") + 1);
/** Where a file goes. Without a section it goes to a place of the song. `at` is `1.1` when it is left out, or in a song where that is now. */
interface Target { section: string | null; track: string; at?: string; /** Called when the clip is there. */ placed?(): void; /** Puts it somewhere else than into a new clip. `line` is what a clip says. */ edit?(source: string, line: string): Change[]; words?: ReturnType<typeof said> }
/** A track for what is placed without one. */
const NEW = "", /** The whole song instead of a section. No section has this name. */ SONG = "*";

export function useAudio() {
  const desk = useDesk();
  const reason = (e: unknown) => (e instanceof Refusal ? t(`audioFault.${e.fault}`, { ...e.values, ...(e.fault === "size" && { size: megabytes(e.values.size), most: megabytes(e.values.most) }) }) : e instanceof Another ? t("audioFault.other") : e instanceof Error ? e.message : String(e));
  const fail = (name: string, e: unknown) => session.say("error", "status.audioRefused", { name, detail: reason(e) });
  /** In Google Drive it begins in the folder of the open song, where a person may have put files. */
  const pick = (many: boolean, then: (files: File[]) => void) => void chooseFiles({ endings: ENDINGS, types: "audio/wav,audio/flac", many, folder: () => { const { song, sample } = studio.desk; return song && sample === null ? drive.audioOf(song.id) : null; } }).then(then);

  /** Takes files into the folder of the open song. One file for a clip of the table is placed there, too. */
  async function take(list: readonly File[], place?: Target) {
    if (!list.length) return;
    const song = await studio.own(), rows: AssetRow[] = [];
    if (!song) { session.say("error", "status.audioNoSong"); return; }
    let known = 0, failed = false;
    for (const f of list) {
      session.say("", "status.audioTaking", { name: f.name });
      try { const { row, added } = await materials.add(song.id, f, f.name); rows.push(row); if (!added) known++; } catch (e) { failed = true; fail(f.name, e); }
    }
    if (place?.edit && studio.desk.song?.id === song.id) { for (const row of rows) await putBy(row, place); return; }
    if (rows.length === 1 && place && studio.desk.song?.id === song.id) { if (await put(rows[0], place.section, place.track, place.at)) place.placed?.(); return; }
    if (!failed && rows.length) session.say("ok", known === rows.length ? "said.audioSame" : "said.audioTaken", { n: rows.length - known, name: nameOfAsset(rows[0]) });
  }
  const choose = (place?: Target) => pick(true, (files) => void take(files, place));

  const putBy = (row: AssetRow, { edit, words, at }: Target) => desk.edit((s) => edit!(s, `${at ?? "1.1"} ${JSON.stringify(row.path)}`), words);
  /** A track with a sound plays no audio. The file then gets a track of its own. */
  async function put(row: AssetRow, from: string | null, wanted: string, given?: string) {
    const bars = desk.songBars, section = desk.linear.has(wanted) ? null : from, at = given ?? (section === null && bars ? bars.text(snapped(bars, Math.min(session.place, bars.end.value - 0.01), "beat", "before")) : "1.1");
    const fresh = !desk.quiet.has(wanted), track = !fresh ? wanted : desk.channels.some((c) => c.name === "Audio") ? freshName(desk.file, "Audio", "channel") : "Audio", place = (s: string) => addAudio(s, { section, track }, at, row.path);
    if (await desk.edit((s, f) => (fresh ? inTurn(s, [(a, b) => addTrack(a, b, track, undefined, section === null), place]) : place(s)), section === null ? said("audioInSong", { name: nameOfAsset(row), track, at }) : said("audioPlaced", { name: nameOfAsset(row), section, track }))) { desk.show({ ...(section !== null && { section }), channel: track, tab: "notes" }); return true; }
    return false;
  }
  /** Asks which file of the song goes there, or another one. */
  function offer(at: MouseEvent | HTMLElement, place: Target & { at: string }) {
    const song = studio.desk.song?.id, rows = library.shelf.assets.filter((a) => a.song === song && !materials.away.has(a.sha256));
    if (!rows.length) { choose(place); return; }
    desk.openMenu(at, [...rows.map((row) => ({ label: nameOfAsset(row), run: () => void (place.edit ? putBy(row, place) : put(row, place.section, place.track, place.at)).then((done) => { if (done) place.placed?.(); }) })), null, { label: t("audio.other"), icon: "add" as const, run: () => choose(place) }]);
  }
  /** Asks where a file goes. */
  async function place(row: AssetRow) {
    const silent = [...desk.quiet], first = silent.includes(desk.channel) ? desk.channel : silent[0] ?? NEW, parts = (track: string) => sectionsOf(desk.file).some((s) => partIn(s, track));
    const got = await desk.ask({ title: t("audio.placeOf", { name: nameOfAsset(row) }), ok: t("audio.placeDo"), fields: [
      { name: "section", label: t("audio.section"), value: desk.linear.has(first) ? SONG : desk.section, options: [{ value: SONG, label: t("linear.song") }, ...desk.sections.map((s) => ({ value: s, label: s }))] },
      { name: "track", label: t("audio.onTrack"), value: first, options: [{ value: NEW, label: t("audio.newTrack") }, ...silent.map((x) => ({ value: x, label: x }))] },
      { name: "at", label: t("audio.at"), value: "1.1" }],
      check: ({ at, section, track }) => (desk.linear.has(track) && section !== SONG ? t("linear.onlySong", { track }) : section === SONG && track !== NEW && !desk.linear.has(track) && parts(track) ? t("linear.hasParts", { track }) : /^[1-9]\d*\.[1-9]\d*(?:[+-]\d+\/\d+[dt]?)?$/.test(at.trim()) ? null : t("audio.atWrong")) });
    if (!got) return;
    await put(row, got.section === SONG ? null : got.section, got.track, got.at.trim());
  }
  async function remove(row: AssetRow) {
    const name = nameOfAsset(row), n = usesOf(desk.file, row.path).length;
    if (await desk.ask({ title: t("audio.eraseTitle", { name }), text: t(n ? "audio.eraseUsed" : "audio.eraseText", { n }), ok: t("audio.erase"), red: true, fields: [] })) await materials.drop(row);
  }
  /** Chooses the same file again when its content is not here. */
  const mend = (row: AssetRow) => pick(false, ([f]) => { if (f) void materials.mend(row, f).then(() => session.say("ok", "said.audioBack", { name: nameOfAsset(row) }), (e) => fail(f.name, e)); });
  function menu(row: AssetRow, at: MouseEvent | HTMLElement, save: (name: string, body: Blob) => void) {
    const away = materials.away.has(row.sha256);
    desk.openMenu(at, [
      { label: t("audio.place"), icon: "add", off: away, run: () => void place(row) }, ...(away ? [{ label: t("audio.mend"), run: () => mend(row) }] : []), null,
      { label: t("menu.saveFile"), off: away, run: () => void materials.body(row).then((b) => { if (b) save(nameOfAsset(row), b); }) }, null,
      { label: t("audio.erase"), red: true, run: () => void remove(row) },
    ]);
  }

  return { take, choose, offer, place, menu, mend };
}
