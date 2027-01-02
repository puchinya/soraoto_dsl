<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { KIND_KEYS, makerOf, placesOf, setKind, setPlace } from "../edit/accompany.ts";
import { addStage } from "../edit/definitions.ts";
import { emptyClip, ownBar, setClip, writeOut } from "../edit/structure.ts";
import { append, insert, replace, textOf } from "../edit/text.ts";
import { chain, partIn, sectionOf, songPart } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import FormField from "./FormField.vue";
import FragmentEditor from "./FragmentEditor.vue";
import MacroStages from "./MacroStages.vue";
import { said, useActions } from "./actions.ts";
import { useAudio } from "./audioActions.ts";
import { useOwnMakers } from "./ownMakers.ts";
import { STRENGTHS } from "./words.ts";

/** How a clip is made: where it comes from, what it goes through, and what stands beside its bars. */
const { t } = useI18n(), desk = useDesk(), actions = useActions(), audio = useAudio(), PIECES = ["loop", "pickup", "at", "voice", "voicing", "free"];
const section = computed(() => { try { return sectionOf(desk.file, desk.section); } catch { return null; } }), part = computed(() => section.value && partIn(section.value, desk.channel)), above = computed(() => chain(desk.file, desk.section).slice(1).find((s) => partIn(s, desk.channel))?.name.text);
const others = computed(() => desk.sections.filter((s) => s !== desk.section && desk.barsOf(s) <= desk.barsOf(desk.section) && partIn(sectionOf(desk.file, s), desk.channel))), pattern = computed(() => (part.value?.value.kind === "pattern" ? part.value.value : null)), lanes = computed(() => pattern.value?.lanes || (desk.laned.get(desk.channel) ?? false));
/** The audio and the takes of a linear track, which has no parts. */
const whole = computed(() => { const v = desk.linear.has(desk.channel) ? songPart(desk.file, desk.channel)?.value : undefined; return v?.kind === "pattern" ? v.items : null; });
/** Whether the track plays audio and no notes. */
const quiet = computed(() => desk.quiet.has(desk.channel));
const isTrack = computed(() => desk.tracks.includes(desk.channel)), here = () => ({ section: desk.section, track: desk.channel });
const same = async (from: string) => { if (await desk.edit((s, f) => setClip(s, f, desk.section, desk.channel, ` = ${from}`), said("clipFrom", { from }))) desk.tab = "clip"; };
const source = computed(() => (!part.value || pattern.value ? "" : part.value.value.kind === "section_chords" ? "chords" : textOf(desk.source, part.value.value)));
const sources = computed(() => ["chords", ...others.value.map((s) => `${s}.${desk.channel}`), ...(section.value?.items.flatMap((i) => (i.kind === "part" && i !== part.value ? [i.name.text] : [])) ?? [])]);
function openSource() { const [a, b] = source.value.split("."); desk.show(b ? { section: a, channel: b, tab: "notes" } : a === "chords" ? { tab: "chords" } : { channel: a, tab: "notes" }); }
/** How the chords are played, if the clip is made from them. */
const own = useOwnMakers(), maker = computed(() => (part.value && source.value === "chords" ? makerOf(desk.source, part.value.stages, own.value.map((c) => c.kind)) : undefined)), places = computed(() => placesOf(maker.value?.kind ?? "")), none = { value: "", label: "—" };
const kinds = computed(() => [...(maker.value ? [] : [none]), ...KIND_KEYS.map((k) => ({ value: k, label: t(`played.${k}`) })), ...own.value.map((c) => ({ value: c.kind, label: t("accompany.ownNamed", { name: c.kind }) })), ...(maker.value?.kind === "other" ? [{ value: "other", label: t("played.other") }] : [])]);
const placeLabel = (p: string) => t(p === "other" ? "played.other" : maker.value?.kind === "strum" ? `shapes.${p}` : `layouts.${p}`);
/** The clip as it stands when the change is made. */
const again = (s: string, f: typeof desk.file) => { const p = partIn(sectionOf(f, desk.section), desk.channel)!; return { p, now: makerOf(s, p.stages, own.value.map((c) => c.kind)) }; };
const pickKind = (kind: string | null) => kind && kind !== "other" && desk.edit((s, f) => { const { p, now } = again(s, f); return setKind(s, p, now, kind, desk.barSize(desk.section)); }, said("kindSet", { name: kinds.value.find((k) => k.value === kind)!.label }));
const pickPlace = (place: string | null) => place && place !== "other" && desk.edit((s, f) => { const { now } = again(s, f); return now ? setPlace(s, now, place) : []; }, said("placeSet", { name: placeLabel(place) }));
const strength = computed(() => pattern.value?.items.find((i, n, all) => i.kind === "strength" && all.slice(0, n).every((x) => x.kind === "unit")));
const setStrength = (text: string | null) => desk.edit((s) => { const p = pattern.value!, now = strength.value, unit = p.items[0]?.kind === "unit" ? p.items[0] : null; return now ? (text ? replace(now, text) : [{ from: now.from, to: now.to + (s[now.to] === " " ? 1 : 0), text: "" }]) : text ? insert(unit?.to ?? p.from + 1, ` ${text}${unit ? "" : " "}`) : []; });
const pieces = computed(() => pattern.value?.items.filter((i) => PIECES.includes(i.kind)) ?? []);
const pieceLabel = (i: (typeof pieces.value)[number]) => (i.kind === "at" ? t("clip.barsOf", { from: i.first, to: i.last }) : i.kind === "voice" ? t("clip.voiceOf", { name: i.name.text }) : t(`pieces.${i.kind}`));
async function addPiece(e: Event) {
  const el = e.target as HTMLSelectElement, kind = el.value, p = pattern.value, bars = desk.barsOf(desk.section);
  el.value = "";
  if (!kind || !p) return;
  const drums = lanes.value, rest = bars > 1 ? `( _ | )*${bars}` : "_ |";
  if (kind === "at") { const used = new Set(pieces.value.flatMap((i) => (i.kind === "at" ? Array.from({ length: i.last - i.first + 1 }, (_, n) => i.first + n) : []))), bar = Array.from({ length: bars }, (_, n) => n + 1).find((n) => !used.has(n)); if (bar) await desk.edit((s, f) => ownBar(s, f, { ...here(), bars }, bar - 1), said("ownBar", { n: bar })); return; }
  if (kind === "voice") {
    const voices = pieces.value.filter((i) => i.kind === "voice").length, text = (n: number) => `voice v${n} {\n  ${drums ? `@16\n  Kick: ${rest}` : `@16 ${rest}`}\n}`;
    await desk.edit((s) => (voices ? append(s, p, text(voices + 1)) : replace(p, `{\n    voice v1 ${textOf(s, p)}\n    ${text(2).replaceAll("\n", "\n    ")}\n  }`)));
    return;
  }
  const text = { pickup: drums ? "pickup { @16  Kick: x... | }" : "pickup { @8 c4 e }", free: `free { 1.1 ${drums ? "Kick" : "c4"} 1/8 }`, voicing: "voicing: open(c4)", loop: drums ? "loop { @16  Kick: x...x...x...x... | }" : "loop { @4 c4 e g c5 | }" }[kind]!;
  await desk.edit((s) => (kind === "voicing" || kind === "pickup" ? insert(p.from + 1, `\n    ${text}`) : append(s, p, text)));
}
</script>

<template>
  <div class="panel cols">
    <p v-if="!isTrack" class="empty">{{ t("clip.noTrack") }}</p>
    <section v-else-if="whole" class="card"><h3>{{ t("linear.title") }}</h3><p class="dim">{{ t("linear.now") }}</p><FragmentEditor v-for="i in whole" :key="i.from" :at="i" :label="t(i.kind === 'audio' ? 'audio.title' : 'takes.title')" :source="desk.source" /></section>
    <section v-else-if="!part" class="card"><h3>{{ t("clip.makeFor", { section: desk.section, track: desk.channel }) }}</h3>
      <p v-if="above" class="dim">{{ t("clip.above", { section: above }) }}</p>
      <div class="da"><button v-if="!quiet" type="button" class="go" @click="actions.newClip(desk.section, desk.channel, desk.laned.get(desk.channel), $event.currentTarget as HTMLElement)">{{ t("clip.make") }}</button><button type="button" @click="audio.choose({ section: desk.section, track: desk.channel })">{{ t("audio.add") }}</button><button v-for="o in others" :key="o" type="button" @click="same(`${o}.${desk.channel}`)">{{ t("clip.like", { section: o }) }}</button>
        <button v-if="!lanes && !quiet" type="button" :disabled="!actions.canAccompany(desk.section, desk.channel)" :title="desk.harmonized.has(desk.section) ? undefined : t('clip.noChords')" @click="desk.accompany = { section: desk.section, track: desk.channel }">{{ t("clip.accompany") }}</button></div>
      <p v-if="!lanes && !quiet && !desk.harmonized.has(desk.section)" class="dim">{{ t("clip.noChordsYet") }}</p>
      <button v-if="above" type="button" @click="desk.edit((s, f) => writeOut(s, f, { ...here(), bars: desk.barsOf(desk.section) }), said('writtenOut'))">{{ t("origin.write") }}</button>
    </section>
    <template v-else>
      <section class="card"><h3>{{ t("clip.of", { section: desk.section, track: desk.channel }) }}</h3>
        <FormField v-if="pattern && !quiet" :label="t('clip.strength')" :value="textOf(desk.source, strength ?? { from: 0, to: 0 })" :options="[{ value: '', label: t('field.usual') }, ...STRENGTHS.map((s) => ({ value: s, label: t(`strength.${s.slice(1)}`) }))]" @change="setStrength" />
        <template v-if="!pattern"><FormField :label="t('clip.source')" :value="source" :options="sources" @change="$event && desk.edit(() => replace(part!.value, $event!))" /><button type="button" @click="openSource">{{ t("clip.openSource") }}</button></template>
        <template v-if="source === 'chords' && !lanes && !quiet"><FormField id="clipKind" :label="t('accompany.kind')" :value="maker?.kind ?? ''" :options="kinds" @change="pickKind" /><FormField id="clipPlace" :label="t('accompany.place')" :value="places.length ? maker?.place ?? '' : ''" :off="!places.length" :options="places.length ? [...places, ...(maker?.place === 'other' ? ['other'] : [])].map((p) => ({ value: p, label: placeLabel(p) })) : [{ value: '', label: t('accompany.noPlace') }]" @change="pickPlace" /></template>
        <div class="da"><button v-if="!lanes && !quiet" type="button" @click="desk.edit((s, f) => writeOut(s, f, { ...here(), bars: desk.barsOf(desk.section) }), said('writtenOut'))">{{ t("origin.write") }}</button><button v-if="!pattern && !quiet" type="button" @click="desk.edit((s, f) => setClip(s, f, desk.section, desk.channel, emptyClip(desk.barsOf(desk.section), lanes)))">{{ t("clip.empty") }}</button><button type="button" class="red" @click="actions.dropClips([`${desk.section}/${desk.channel}`])">{{ t("clip.remove") }}</button></div>
      </section>
      <section v-if="!quiet" class="card"><h3>{{ t("clip.macros") }}</h3><p class="dim">{{ t("clip.macrosHint") }}</p><MacroStages :calls="part.stages" :add="(text) => (_, f) => addStage(partIn(sectionOf(f, desk.section), desk.channel)!, text)" /></section>
      <section v-if="pattern && !quiet" class="card"><h3>{{ t("clip.beside") }}</h3>
        <FragmentEditor v-for="i in pieces" :key="i.from" :at="i" :label="pieceLabel(i)" :source="desk.source" drop />
        <select :aria-label="t('clip.addPiece')" @change="addPiece"><option value="">＋ {{ t("clip.addPiece") }}</option><option v-for="k in ['pickup', 'at', 'free', 'voice', 'loop', ...(lanes ? [] : ['voicing'])]" :key="k" :value="k">{{ t(`pieces.${k}`) }}</option></select>
      </section>
      <section class="card"><h3>{{ t("clip.asText") }}</h3><FragmentEditor :at="part" :label="t('clip.of', { section: desk.section, track: desk.channel })" :source="desk.source" /></section>
    </template>
  </div>
</template>
