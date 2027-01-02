<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { type Voice, chordsTrial } from "../core/audition.ts";
import { session } from "../core/page.ts";
import { errorsOf } from "../core/song.ts";
import { eventsIn } from "../core/timing.ts";
import { CARDS, type Card, makerOf, placesOf, textFor } from "../edit/accompany.ts";
import { inTurn } from "../edit/check.ts";
import { addTrack, checkName, freshName, setClip } from "../edit/structure.ts";
import { chain, partIn } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import { said } from "./actions.ts";
import { hear } from "./listen.ts";
import { useOwnMakers } from "./ownMakers.ts";
import { soundLabel } from "./sounds.ts";

/** Makes a clip that plays the chords of a section: how, and on which track. */
const { t } = useI18n(), desk = useDesk(), files = useLibrary(), box = ref<HTMLDialogElement>(), NEW = "", /** The bars that a card shows and plays. */ SHOWN = 4;
const own = useOwnMakers(), all = computed(() => [...CARDS, ...own.value]), card = shallowRef<Card>(CARDS[0]), place = ref(""), places = computed(() => placesOf(card.value.kind)), to = ref(NEW), /** The user chose the track. */ chosen = ref(false), sounds = ref<string | null>(null), pictures = shallowRef<Record<string, { box: string; d: string } | null>>({});
const section = computed(() => desk.accompany?.section ?? ""), size = computed(() => ({ bars: desk.barsOf(section.value), size: desk.barSize(section.value) })), first = computed(() => Math.min(SHOWN, size.value.bars));
/** The chords as a card plays them, on a track of the song or with the sound of a new one. */
const textOfCard = (c: Card) => textFor(c.kind, c === card.value ? place.value : c.place, size.value.size);
const how = (c: Card) => ({ ...size.value, last: first.value, macro: textOfCard(c) });
const nameOfCard = (c: Card) => (c.own ? c.kind : t(`cards.${c.key}`)), aboutCard = (c: Card) => (!c.own ? t(`cards.${c.key}About`) : c.module ? t("accompany.ofModule", { module: c.module }) : t("accompany.ofSong"));
const partOf = (track: string) => chain(desk.file, section.value).map((s) => partIn(s, track)).find(Boolean);
/** Whether something would be lost. A clip of silence has nothing. */
const filled = (track: string) => { const i = desk.plays.get(section.value)?.[0]; return !!partOf(track) && !(desk.song && i !== undefined && !eventsIn(desk.song, track, i).length); };
/** What the sound of a track is good for, as the author of the preset says. */
function rolesOf(track: string): readonly string[] { const name = desk.song?.tracks.find((x) => x.name === track)?.channel, s = desk.song?.channels.find((c) => c.name === name)?.sound; return (s?.preset && files.catalog[s.name]?.presets_traits?.[s.preset]?.roles) || []; }
const suits = (track: string, c: Card) => rolesOf(track).includes(c.role);
const fresh = computed(() => { const name = card.value.track; try { checkName(desk.file, name, "channel"); return name; } catch { return freshName(desk.file, name, "channel"); } });
const name = computed(() => (to.value === NEW ? fresh.value : to.value)), voice = (c: Card): Voice => (to.value === NEW ? { sound: c.sound } : { track: to.value });
const label = (track: string) => { const s = desk.song?.channels.find((c) => c.name === desk.song?.tracks.find((x) => x.name === track)?.channel)?.sound; return t("accompany.track", { track, sound: s ? soundLabel(s.preset ?? s.name) : "" }); };
function aim(c: Card) { if (card.value.key !== c.key) void draw([card.value]); card.value = c; place.value = c.place ?? placesOf(c.kind)[0] ?? ""; if (!chosen.value) to.value = desk.noted.find((x) => suits(x, c) && !filled(x)) ?? NEW; }

/** Drawings that are asked for. A later one for the same card takes the place of an earlier one. */
const turns = new Map<string, number>();
let turn = 0;
/** Draws what the cards would play. */
async function draw(cards: readonly Card[]) {
  const mine = ++turn, width = first.value * size.value.size;
  for (const c of cards) turns.set(c.key, mine);
  for (const c of cards) {
    const trial = chordsTrial(desk.source, desk.file, section.value, { sound: c.sound }, how(c)), made = trial && await session.trial(trial.source).catch(() => null);
    if (turns.get(c.key) !== mine) continue;
    const notes = made && !errorsOf(made).length ? made.song.tracks[0].events.filter((e) => e.pitch !== undefined && e.start.value < width) : [], all = notes.map((e) => e.pitch!), low = Math.min(...all), high = Math.max(...all);
    const d = notes.map((e) => `M${e.start.value.toFixed(2)} ${(high === low ? 50 : 86 - ((e.pitch! - low) / (high - low)) * 72).toFixed(1)}h${(Math.min(width - e.start.value, e.duration.value) * 0.94).toFixed(2)}`).join("");
    pictures.value = { ...pictures.value, [c.key]: d ? { box: `0 0 ${width} 100`, d } : null };
  }
}
watch(() => desk.accompany, async (now) => {
  if (!now) { turns.clear(); if (sounds.value) hear.stop(); return; }
  // The first card whose part the section does not have yet.
  const names = own.value.map((c) => c.kind), there = new Set(desk.tracks.flatMap((x) => { const kind = makerOf(desk.source, partOf(x)?.stages ?? [], names)?.kind; return all.value.find((c) => c.kind === kind)?.part ?? []; })), left = CARDS.filter((c) => !there.has(c.part));
  pictures.value = {};
  chosen.value = now.track !== undefined;
  if (now.track !== undefined) to.value = now.track;
  aim((now.track !== undefined ? [...left, ...CARDS].find((c) => suits(now.track!, c)) : undefined) ?? left[0] ?? CARDS[0]);
  await nextTick();
  box.value?.showModal();
  box.value?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  void draw(all.value);
}, { flush: "post" });
function choose(c: Card) {
  const again = sounds.value === c.key;
  aim(c);
  if (again) { hear.stop(); return; }
  play(c);
}
function play(c: Card) { hear.chords(section.value, voice(c), how(c), (beat) => { sounds.value = beat === null ? null : c.key; }); }
/** Another place shows at once, and sounds if the card does. */
function lay() { void draw([card.value]); if (sounds.value === card.value.key) play(card.value); }
/** The arrow keys go from card to card. Only a press makes a sound. */
function keys(e: KeyboardEvent) {
  const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
  if (!by) return;
  e.preventDefault();
  const i = (all.value.findIndex((c) => c.key === card.value.key) + by + all.value.length) % all.value.length;
  aim(all.value[i]);
  (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[role=radio]")[i].focus();
}
/** The dialog gives the focus back before it goes. */
function close() { box.value?.close(); desk.accompany = null; }
async function make() {
  const c = card.value, track = name.value, at = desk.accompany!, s = section.value, clip = ` = chords |> ${textOfCard(c)}`, isNew = to.value === NEW;
  hear.stop();
  const done = await desk.edit((source, file) => (isNew ? inTurn(source, [(x, f) => addTrack(x, f, track, c.sound), (x, f) => setClip(x, f, s, track, clip)]) : setClip(source, file, s, track, clip)), said("accompanied", { track, name: nameOfCard(c) }));
  if (!done) return;
  close();
  // Who came from the chords goes on with them.
  if (at.track !== undefined) desk.show({ section: s, channel: track, tab: "notes" });
}
</script>

<template>
  <dialog v-if="desk.accompany" ref="box" class="ask accompany" aria-labelledby="accompanyTitle" @cancel.prevent="close">
    <form @submit.prevent="make">
      <h2 id="accompanyTitle">{{ t("accompany.title", { section }) }}</h2>
      <div class="picks" role="radiogroup" :aria-label="t('accompany.kind')" @keydown="keys">
        <button v-for="c in all" :key="c.key" type="button" role="radio" :aria-checked="card.key === c.key" :tabindex="card.key === c.key ? 0 : -1" :class="{ sounds: sounds === c.key }" :data-card="c.key" @click="choose(c)">
          <span class="picture"><svg v-if="pictures[c.key]" :viewBox="pictures[c.key]!.box" preserveAspectRatio="none" aria-hidden="true"><path :d="pictures[c.key]!.d" vector-effect="non-scaling-stroke" /></svg></span>
          <b><span>{{ nameOfCard(c) }}<em v-if="c.own">{{ t("accompany.own") }}</em></span><AppIcon :name="sounds === c.key ? 'stop' : 'listen'" /></b><small>{{ pictures[c.key] === null ? t("accompany.cannot") : aboutCard(c) }}</small><code>{{ textOfCard(c).replace(/\([^)]*\)/g, "").replace("|>", "›") }}</code>
        </button>
      </div>
      <div class="fields"><label><span>{{ t("accompany.place") }}</span><select id="placing" v-model="place" :disabled="!places.length" @change="lay"><option v-if="!places.length" value="">{{ t("accompany.noPlace") }}</option><option v-for="p in places" :key="p" :value="p">{{ t(card.kind === "strum" ? `shapes.${p}` : `layouts.${p}`) }}</option></select></label><label><span>{{ t("accompany.to") }}</span><select id="intoTrack" v-model="to" @change="chosen = true"><option :value="NEW">{{ t("accompany.fresh", { track: fresh, sound: soundLabel(card.sound) }) }}</option><option v-for="x in desk.noted" :key="x" :value="x">{{ filled(x) ? t("accompany.replaces", { track: label(x) }) : label(x) }}</option></select></label></div>
      <code class="written">{{ name }} = chords |&gt; {{ textOfCard(card) }}</code>
      <div class="end"><span /><button type="button" @click="close">{{ t("ask.cancel") }}</button><button class="go">{{ t("accompany.make") }}</button></div>
    </form>
  </dialog>
</template>
