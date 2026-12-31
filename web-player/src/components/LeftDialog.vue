<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { recorder } from "../core/page.ts";
import { useDesk } from "../stores/desk.ts";
import { useRecorder } from "../stores/recorder.ts";
import { lengthOfTime } from "./recording.ts";

/** Recordings that a closed tab left. They are shown until the user has said what becomes of them. */
const { t, locale } = useI18n(), desk = useDesk(), rec = useRecorder(), box = ref<HTMLDialogElement>(), later = ref<ReadonlySet<string>>(new Set()), sure = ref(false), busy = ref(false), first = computed(() => rec.state.left.find((l) => !later.value.has(l.id)));
watch([first, () => rec.state.now, () => desk.question], async ([left, now, question]) => { sure.value = false; await nextTick(); if (left && !now && !question) { if (!box.value!.open) box.value!.showModal(); } else box.value?.close(); }, { flush: "post", immediate: true });
const wait = () => { if (first.value) later.value = new Set([...later.value, first.value.id]); };
async function run(f: () => Promise<unknown>) { busy.value = true; try { await f(); } finally { busy.value = false; } }
</script>

<template>
  <dialog v-if="first" ref="box" class="ask" aria-labelledby="leftTitle" @cancel.prevent="wait">
    <form @submit.prevent>
      <h2 id="leftTitle">{{ t(sure ? "left.dropAsk" : "left.title") }}</h2>
      <p>{{ sure ? t("left.dropText") : t("left.text", { title: first.title, track: first.track, time: lengthOfTime(first.seconds), when: new Date(first.made).toLocaleString(locale) }) }}</p>
      <p v-if="!sure && !first.fits" class="dim">{{ t("left.gone") }}</p>
      <div v-if="sure" class="end left-end"><span /><button type="button" @click="sure = false">{{ t("ask.cancel") }}</button><button type="button" class="go red" :disabled="busy" @click="run(() => recorder.discard(first!))">{{ t("left.drop") }}</button></div>
      <div v-else class="end left-end"><button type="button" :disabled="busy" @click="wait">{{ t("left.later") }}</button><button type="button" :disabled="busy" @click="sure = true">{{ t("left.drop") }}</button><button type="button" :class="{ go: !first.fits }" :disabled="busy" @click="run(() => recorder.file(first!))">{{ t("left.file") }}</button><button v-if="first.fits" type="button" class="go" :disabled="busy" @click="run(() => recorder.bring(first!))">{{ t("left.add") }}</button></div>
    </form>
  </dialog>
</template>
