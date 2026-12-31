// What the buttons and the keys do to record.
import { useI18n } from "vue-i18n";
import { recorder, session } from "../core/page.ts";
import { clipsIn } from "../edit/audio.ts";
import { freshName, addTrack } from "../edit/structure.ts";
import { freshTake, listOf, takesIn } from "../edit/takes.ts";
import { songPart } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useRecorder } from "../stores/recorder.ts";

export const lengthOfTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function useRecording() {
  const { t } = useI18n(), desk = useDesk(), rec = useRecorder();
  async function arm(track: string, open = !desk.tight) {
    const opening = recorder.arm(track);
    desk.show({ channel: track, tab: "record" }, open);
    await opening;
    // A phone shows the reason only among the settings.
    if (rec.state.trouble) desk.show({ channel: track, tab: "record" }); else if (rec.state.armed === track) session.say("ok", "record.ready", { track });
  }
  async function toggle(track: string) {
    if (session.held()) return;
    if (rec.state.armed === track) recorder.disarm(); else await arm(track);
  }
  /** Records, or ends the recording. Without a track that is ready it gets one ready first. */
  async function press() {
    const { armed, saving, trouble } = rec.state;
    if (saving || session.state.recording) { if (session.state.recording && !session.state.recording.ended) await recorder.stop(); else session.held(); return; }
    if (armed && !trouble) { desk.show({ channel: armed, tab: "notes" }, false); await recorder.record(); return; }
    const list = [...desk.linear], track = armed ?? (list.includes(desk.channel) ? desk.channel : list.length === 1 ? list[0] : null);
    if (track) { await arm(track, true); if (rec.state.armed && !rec.state.trouble) session.say("ok", "record.again"); return; }
    if (list.length) { session.say("error", "record.which"); return; }
    const name = desk.channels.some((c) => c.name === "Vocal") ? freshName(desk.file, "Vocal", "channel") : "Vocal";
    if (!session.document || !await desk.ask({ title: t("record.none1"), text: t("record.none2", { name }), ok: t("record.make"), fields: [], page: "recording" })) return;
    void session.output().catch(() => {});
    if (await desk.edit((s, f) => addTrack(s, f, name, undefined, true), { key: "said.trackAdded", values: { name } })) await arm(name, true);
  }
  /** What the recording becomes, as far as it is known. */
  function nameNow(track: string, pass: number): string {
    const part = songPart(desk.file, track), all = takesIn(part), names = all ? listOf(all).map((x) => x.name.text) : clipsIn(part).length ? ["A"] : [];
    if (!all && !names.length && !session.state.loop) return "";
    for (let i = 1; i < pass; i++) names.push(freshTake(names));
    return t("record.take", { name: freshTake(names) });
  }
  return { arm, toggle, press, nameNow };
}
