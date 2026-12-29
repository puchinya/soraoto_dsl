<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { asks, session } from "../core/page.ts";
import { COMMENT, type Label, type Question } from "../core/evaluate/ask.ts";
import { RATE } from "../core/evaluate/meter.ts";
import { Pair } from "../core/evaluate/pair.ts";
import { useDesk } from "../stores/desk.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";

/** A question of an AI agent, over a corner of the song that goes on being there. Nothing sounds before the user wants it. */
const { t } = useI18n(), desk = useDesk(), question = shallowRef<Question | null>(null);
const heard = ref(0), playing = ref(false), place = ref(0), length = ref(0), chose = ref(""), comment = ref(""), listened = new Set<Label>();
let pair: Pair | null = null, output: { end(): void } | null = null, picture = 0;

function silence() { pair?.stop(); if (pair) place.value = pair.place; playing.value = false; cancelAnimationFrame(picture); }
function rest() { silence(); output?.end(); output = null; }
function show(next: Question | null) {
  rest();
  if (next && next !== question.value) { heard.value = 0; place.value = 0; chose.value = comment.value = ""; listened.clear(); desk.agentFolded = false; }
  pair = next?.sides.length ? new Pair(next.sides.map((s) => { const { sound } = s; s.sound = null; return sound!; }), RATE) : null;
  length.value = pair?.length ?? 0;
  question.value = next;
  desk.agentAsks = !!next;
}
onUnmounted(asks.listen(show));
onUnmounted(rest);

const tick = () => { if (!playing.value || !pair) return; place.value = pair.place; picture = requestAnimationFrame(tick); };
async function play() {
  if (!pair || playing.value) return;
  const mine = pair, got = await session.beside(() => { output = null; silence(); });
  if (!got) return;
  if (pair !== mine || playing.value) { got.end(); return; }
  output = got;
  mine.play(got.context, got.out);
  playing.value = true;
  listened.add(question.value!.sides[heard.value].label);
  tick();
}
const toggle = () => (playing.value ? rest() : play());
function hear(i: number) { heard.value = i; pair?.choose(i); if (playing.value) listened.add(question.value!.sides[i].label); else void play(); }
function seek(e: Event) { const to = Number((e.target as HTMLInputElement).value); pair?.seek(to); place.value = to; }
/** The keys of the song play it, but here Space is for these sounds. */
function keys(e: KeyboardEvent) { if (e.key !== " " || !pair || (e.target as HTMLElement).matches("button:focus-visible,textarea,input[type=radio]")) return; e.preventDefault(); void toggle(); }

const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** What the user can choose, with its name on the screen. */
const answers = computed(() => { const q = question.value; return !q ? [] : q.sides.length > 1 ? [...q.sides.map((s) => ({ value: s.label as string, label: s.label as string })), { value: "same", label: t("agentAsk.same") }] : q.choices.map((c) => ({ value: c, label: c })); });
const of = computed(() => { const { bars, sections, channel } = question.value?.of ?? {}; return [sections, bars && t("agentAsk.bars", { bars: bars.replace("-", t("agentAsk.to")) }), channel === "master" ? "Master" : channel].filter(Boolean).join(" · "); });
const ready = computed(() => !!chose.value || !!comment.value.trim());
function send() {
  if (!ready.value) return;
  const waits = asks.answer({ ...(chose.value && { chose: chose.value }), comment: comment.value, listened: [...listened].sort() });
  session.say("ok", waits ? "said.agentTold" : "said.agentKept");
}
function dismiss() { asks.withdraw("The user closed the question without an answer."); }
watch(() => desk.agentFolded, (folded) => { if (folded) rest(); });
</script>

<template>
  <div class="agent-ask">
    <p class="sr" aria-live="polite">{{ question ? `${t("agentAsk.title")}: ${question.text}` : "" }}</p>
    <section v-if="question" v-show="!desk.agentFolded" id="agentAsk" aria-labelledby="agentAskTitle" @keydown="keys">
      <header><AppIcon name="help" /><h2 id="agentAskTitle">{{ t("agentAsk.title") }}</h2><IconButton id="agentAskFold" small icon="less" :label="t('agentAsk.fold')" @click="desk.agentFolded = true" /><IconButton id="agentAskClose" small icon="close" :label="t('agentAsk.dismiss')" @click="dismiss" /></header>
      <form @submit.prevent="send">
        <p class="says">{{ question.text }}</p>
        <p v-if="of" class="dim">{{ of }}</p>
        <template v-if="question.sides.length">
          <div class="place">
            <IconButton id="agentAskPlay" :icon="playing ? 'stop' : 'play'" :label="t(playing ? 'agentAsk.stop' : 'agentAsk.play')" @click="toggle" />
            <input id="agentAskPlace" type="range" min="0" :max="length" step="0.1" :value="place" :aria-label="t('agentAsk.place')" :aria-valuetext="`${time(place)} / ${time(length)}`" @input="seek" /><span class="num">{{ time(place) }} / {{ time(length) }}</span>
          </div>
          <div v-if="question.sides.length > 1" class="sides" role="group" :aria-label="t('agentAsk.hear')"><button v-for="(s, i) in question.sides" :key="s.label" type="button" :data-side="s.label" :aria-pressed="heard === i" @click="hear(i)">{{ s.label }}</button></div>
          <p v-if="question.matched" class="dim">{{ t("agentAsk.matched") }}</p>
        </template>
        <fieldset v-if="answers.length"><legend>{{ t(question.sides.length > 1 ? "agentAsk.which" : "agentAsk.choose") }}</legend><label v-for="a in answers" :key="a.value"><input v-model="chose" type="radio" name="agentAnswer" :value="a.value" />{{ a.label }}</label></fieldset>
        <textarea id="agentAskComment" v-model="comment" rows="2" :maxlength="COMMENT" :aria-label="t('agentAsk.comment')" :placeholder="t(answers.length ? 'agentAsk.commentMay' : 'agentAsk.comment')" />
        <div class="does"><button id="agentAskNo" type="button" @click="dismiss">{{ t("agentAsk.dismiss") }}</button><button id="agentAskSend" class="go" :disabled="!ready">{{ t("agentAsk.send") }}</button></div>
      </form>
    </section>
  </div>
</template>
