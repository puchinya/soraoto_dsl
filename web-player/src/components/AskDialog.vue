<script setup lang="ts">
import { nextTick, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { type Field, useDesk } from "../stores/desk.ts";
import PluginFacts from "./PluginFacts.vue";

const { t } = useI18n(), desk = useDesk(), box = ref<HTMLDialogElement>(), wrong = ref(""), values = reactive<Record<string, string>>({});
watch(() => desk.question, async (question) => {
  if (!question) { box.value?.close(); return; }
  for (const k in values) delete values[k];
  for (const f of question.fields) values[f.name] = f.value;
  wrong.value = "";
  await nextTick();
  box.value!.showModal();
  // The keys of a phone would cover the buttons.
  if (question.steps) box.value!.focus(); else box.value!.querySelector<HTMLInputElement>("input,textarea")?.select();
}, { flush: "post" });
async function send() {
  const question = desk.question!, got = { ...values }, reason = await question.check?.(got);
  if (reason) { wrong.value = reason; return; }
  question.done(got);
}
/** Leaves the question for the manual. */
function read(page: string) { desk.question!.done(null); desk.showHelp(page); }
const text = (value: string | number) => String(value);
const step = (f: Field, by: 1 | -1) => { const now = Number(values[f.name]) || 0; values[f.name] = String(Math.max(f.min ?? -Infinity, Math.min(f.max ?? Infinity, +(now + by).toFixed(2)))); };
</script>

<template>
  <dialog ref="box" class="ask" :class="{ broad: desk.question?.plugin, steps: desk.question?.steps }" tabindex="-1" aria-labelledby="askTitle" @cancel.prevent="desk.question?.done(null)">
    <form v-if="desk.question" @submit.prevent="send">
      <h2 id="askTitle">{{ desk.question.title }}</h2>
      <p v-if="desk.question.text">{{ desk.question.text }}</p>
      <section v-if="desk.question.terms" class="licenses terms"><h3>{{ t("server.terms") }}</h3>
        <details v-for="(l, i) in desk.question.terms" :key="i" open><summary>{{ l.title }}</summary><p v-if="l.url"><a :href="l.url" target="_blank" rel="noopener noreferrer">{{ l.url }}</a></p><pre tabindex="0" :aria-label="l.title">{{ l.text }}</pre></details>
      </section>
      <PluginFacts v-if="desk.question.plugin" :it="desk.question.plugin" />
      <div class="fields">
        <template v-for="f in desk.question.fields" :key="f.name">
          <label v-if="!f.groups" :class="{ wide: f.wide || f.kind === 'lines' }"><span>{{ f.label }}<small v-if="f.hint"> {{ f.hint }}</small></span>
            <select v-if="f.options" v-model="values[f.name]" :disabled="f.off"><option v-for="o in f.options" :key="o.value" :value="o.value">{{ o.label }}</option></select>
            <textarea v-else-if="f.kind === 'lines'" v-model="values[f.name]" rows="4" spellcheck="false" />
            <span v-else-if="f.kind === 'step'" class="stepper"><button type="button" :disabled="f.off" :aria-label="t('ask.less', { name: f.label })" @click.prevent="step(f, -1)">−</button><input v-model="values[f.name]" type="text" inputmode="decimal" :disabled="f.off" :aria-label="f.label" autocomplete="off" /><button type="button" :disabled="f.off" :aria-label="t('ask.more', { name: f.label })" @click.prevent="step(f, 1)">＋</button></span>
            <input v-else :value="values[f.name]" :type="f.kind === 'number' ? 'number' : 'text'" :min="f.min" :max="f.max" autocomplete="off" spellcheck="false" @input="values[f.name] = text(($event.target as HTMLInputElement).value)" />
          </label>
          <div v-else class="groups" role="radiogroup" :aria-label="f.label">
            <div v-for="g in f.groups" :key="g.label"><span>{{ g.label }}</span><div><button v-for="o in g.options" :key="o.value" type="button" role="radio" :aria-checked="values[f.name] === o.value" :class="{ on: values[f.name] === o.value }" @click="values[f.name] = o.value">{{ o.label }}</button></div></div>
          </div>
        </template>
      </div>
      <div class="end"><span role="alert">{{ wrong }}</span><button v-if="desk.question.page" type="button" class="read" @click="read(desk.question.page)">{{ t("help.read") }}</button><button v-if="!desk.question.tells" type="button" @click="desk.question.done(null)">{{ t("ask.cancel") }}</button><button class="go" :class="{ red: desk.question.red }">{{ desk.question.ok }}</button></div>
    </form>
  </dialog>
</template>
