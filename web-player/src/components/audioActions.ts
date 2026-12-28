// What the menus and buttons do with the audio files of the open song.
import { Another, AUDIO } from "../core/material/materials.ts";
import { Refusal } from "../core/material/coder.ts";
import { materials, session, studio } from "../core/page.ts";
import type { AssetRow } from "../core/library.ts";
import { addAudio, addNotes, onlyAudio, usesOf } from "../edit/audio.ts";
import { inTurn } from "../edit/check.ts";
import { addTrack, emptyClip, freshName } from "../edit/structure.ts";
import type { Song } from "../edit/tree.ts";
import { writtenPart } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { said, t } from "./actions.ts";

const megabytes = (n: number) => `${(n / 1e6).toFixed(1)} MB`, ACCEPT = ".wav,.wave,.flac,.wv,audio/wav,audio/flac";
export const isAudio = (f: File) => AUDIO.test(f.name);
/** The name without its folder. */
export const nameOfAsset = (row: Pick<AssetRow, "path">) => row.path.slice(row.path.indexOf("/") + 1);
/** A track for what is placed without one. */
const NEW = "";

export function useAudio() {
  const desk = useDesk();
  const reason = (e: unknown) => (e instanceof Refusal ? t(`audioFault.${e.fault}`, { ...e.values, ...(e.fault === "size" && { size: megabytes(e.values.size), most: megabytes(e.values.most) }) }) : e instanceof Another ? t("audioFault.other") : e instanceof Error ? e.message : String(e));
  const fail = (name: string, e: unknown) => session.say("error", "status.audioRefused", { name, detail: reason(e) });
  const pick = (many: boolean, then: (files: File[]) => void) => { const input = document.createElement("input"); input.type = "file"; input.multiple = many; input.accept = ACCEPT; input.onchange = () => then([...input.files ?? []]); input.click(); };

  /** Takes files into the folder of the open song. One file for a clip of the table is placed there, too. */
  async function take(list: readonly File[], place?: { section: string; track: string }) {
    if (!list.length) return;
    const song = await studio.own(), rows: AssetRow[] = [];
    if (!song) { session.say("error", "status.audioNoSong"); return; }
    let known = 0, failed = false;
    for (const f of list) {
      session.say("", "status.audioTaking", { name: f.name });
      try { const { row, added } = await materials.add(song.id, f, f.name); rows.push(row); if (!added) known++; } catch (e) { failed = true; fail(f.name, e); }
    }
    if (rows.length === 1 && place && studio.desk.song?.id === song.id) { await put(rows[0], place.section, place.track, "1.1"); return; }
    if (!failed && rows.length) session.say("ok", known === rows.length ? "said.audioSame" : "said.audioTaken", { n: rows.length - known, name: nameOfAsset(rows[0]) });
  }
  const choose = (place?: { section: string; track: string }) => pick(true, (files) => void take(files, place));

  async function put(row: AssetRow, section: string, track: string, at: string, fresh = false) {
    const where = { section, track, bars: desk.barsOf(section) }, place = (s: string, f: Song) => addAudio(s, f, where, at, row.path);
    if (await desk.edit((s, f) => (fresh ? inTurn(s, [(a, b) => addTrack(a, b, track), place]) : place(s, f)), said("audioPlaced", { name: nameOfAsset(row), section, track }))) desk.show({ section, channel: track, tab: "clip" });
  }
  /** Asks where a file goes. */
  async function place(row: AssetRow) {
    const silent = desk.song?.tracks.filter((tr) => !tr.channel).map((tr) => tr.name) ?? [], first = silent.includes(desk.channel) ? desk.channel : silent[0] ?? NEW;
    const got = await desk.ask({ title: t("audio.placeOf", { name: nameOfAsset(row) }), ok: t("audio.placeDo"), fields: [
      { name: "section", label: t("audio.section"), value: desk.section, options: desk.sections.map((s) => ({ value: s, label: s })) },
      { name: "track", label: t("audio.onTrack"), value: first, options: [{ value: NEW, label: t("audio.newTrack") }, ...desk.tracks.map((x) => ({ value: x, label: x }))] },
      { name: "at", label: t("audio.at"), value: "1.1" }],
      check: ({ at }) => (/^[1-9]\d*\.[1-9]\d*(?:[+-]\d+\/\d+[dt]?)?$/.test(at.trim()) ? null : t("audio.atWrong")) });
    if (!got) return;
    const fresh = got.track === NEW, track = fresh ? (desk.channels.some((c) => c.name === "Audio") ? freshName(desk.file, "Audio", "channel") : "Audio") : got.track;
    await put(row, got.section, track, got.at.trim(), fresh);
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

  /** Whether a cell of the table has audio and nothing else. */
  const alone = (section: string, track: string) => { try { const w = writtenPart(desk.file, section, track); return !!w && !w.over.length && onlyAudio(w.pattern); } catch { return false; } };
  /** Bars for notes beside the audio of a clip. */
  const withNotes = (section: string, track: string, lanes: boolean) => desk.edit((s, f) => addNotes(s, f, section, track, emptyClip(desk.barsOf(section), lanes)));
  return { take, choose, place, menu, mend, alone, withNotes };
}
