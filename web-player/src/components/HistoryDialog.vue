<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { library, studio } from "../core/page.ts";
import type { VersionRow } from "../core/library.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import IconButton from "./IconButton.vue";
import ShapePicture from "./ShapePicture.vue";
import { useActions } from "./actions.ts";
import { session } from "../core/page.ts";
import { moment } from "./words.ts";

const { t } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), box = ref<HTMLDialogElement>(), list = ref<VersionRow[]>([]), chosen = ref<string>();
const load = async () => { list.value = files.open.song ? await library.versions(files.open.song.id) : []; if (!list.value.some((v) => v.id === chosen.value)) chosen.value = list.value[0]?.id; };
watch(() => desk.history, async (open) => { if (!open) { box.value?.close(); return; } await studio.flush(); await load(); await nextTick(); box.value?.showModal(); }, { flush: "post" });
const one = computed(() => list.value.find((v) => v.id === chosen.value));
/** Lines that only one of the two texts has. */
const lines = computed(() => {
  const a = (one.value?.text ?? "").split("\n"), b = desk.source.split("\n");
  let from = 0, end = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  while (end < a.length - from && end < b.length - from && a.at(-1 - end) === b.at(-1 - end)) end++;
  const x = a.slice(from, a.length - end), y = b.slice(from, b.length - end);
  if (x.length * y.length > 4e6) return [...x.map((text) => ({ sign: "-", text })), ...y.map((text) => ({ sign: "+", text }))];
  // The longest common lines
  const w = y.length + 1, table = new Uint32Array((x.length + 1) * w), out: { sign: string; text: string }[] = [];
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) table[i * w + j] = x[i] === y[j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
  for (let i = 0, j = 0; i < x.length || j < y.length;) if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++; } else if (j >= y.length || (i < x.length && table[(i + 1) * w + j] >= table[i * w + j + 1])) out.push({ sign: "-", text: x[i++] }); else out.push({ sign: "+", text: y[j++] });
  return out;
});
async function back() { await studio.goBack(one.value!.text); desk.history = false; session.say("ok", "said.wentBack"); }
const copy = () => studio.addSong(one.value!.text, t("history.copyOf", { title: desk.title, time: moment(one.value!.at) })).then(() => { desk.history = false; });
async function name() { await actions.nameVersion(); await load(); }
async function drop(v: VersionRow) { await library.dropVersion(v.id); await load(); }
</script>

<template>
  <dialog ref="box" class="history" aria-labelledby="historyTitle" @cancel="desk.history = false" @close="desk.history = false">
    <div class="head"><h2 id="historyTitle">{{ t("history.title", { title: desk.title }) }}</h2><span class="sp" /><button type="button" @click="name">{{ t("menu.nameVersion") }}</button><IconButton small icon="close" :label="t('menu.close')" @click="desk.history = false" /></div>
    <p v-if="!list.length" class="empty">{{ t("history.none") }}</p>
    <div v-else class="two"><div class="list"><div v-for="v in list" :key="v.id" class="item" :class="{ on: v.id === chosen }"><button type="button" :aria-current="v.id === chosen" @click="chosen = v.id"><span><b>{{ v.name || moment(v.at) }}</b><small>{{ v.name ? moment(v.at) : t("history.auto") }}</small></span></button><IconButton small icon="trash" :label="t('menu.remove', { name: v.name || moment(v.at) })" @click="drop(v)" /></div></div>
      <div v-if="one" class="compare"><ShapePicture :key="one.id" :text="() => one!.text" /><div class="da"><button type="button" class="go" @click="back">{{ t("history.back") }}</button><button type="button" @click="copy">{{ t("history.copy") }}</button><span class="dim">{{ t("history.differs", { gone: lines.filter((l) => l.sign === '-').length, fresh: lines.filter((l) => l.sign === '+').length }) }}</span></div><pre><span v-for="(l, i) in lines.slice(0, 2000)" :key="i" :class="l.sign === '+' ? 'plus' : 'minus'">{{ l.sign }} {{ l.text }}{{ "\n" }}</span></pre></div></div>
  </dialog>
</template>
