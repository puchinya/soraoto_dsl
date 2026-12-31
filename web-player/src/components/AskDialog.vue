<script setup lang="ts">
import { nextTick, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useDesk } from "../stores/desk.ts";
import GuideText from "./GuideText.vue";

const { t } = useI18n(), desk = useDesk(), box = ref<HTMLDialogElement>(), wrong = ref(""), values = reactive<Record<string, string>>({});
watch(() => desk.question, async (question) => {
  if (!question) { box.value?.close(); return; }
  for (const k in values) delete values[k];
  for (const f of question.fields) values[f.name] = f.value;
  wrong.value = "";
  await nextTick();
  box.value!.showModal();
  box.value!.querySelector<HTMLInputElement>("input,textarea")?.select();
}, { flush: "post" });
async function send() {
  const question = desk.question!, got = { ...values }, reason = await question.check?.(got);
  if (reason) { wrong.value = reason; return; }
  question.done(got);
}
/** Leaves the question for the manual. */
function read(page: string) { desk.question!.done(null); desk.showHelp(page); }
const text = (value: string | number) => String(value);
</script>

<template>
  <dialog ref="box" class="ask" aria-labelledby="askTitle" @cancel.prevent="desk.question?.done(null)">
    <form v-if="desk.question" @submit.prevent="send">
      <h2 id="askTitle">{{ desk.question.title }}</h2>
      <p v-if="desk.question.text">{{ desk.question.text }}</p>
      <GuideText v-if="desk.question.guide" :text="desk.question.guide" />
      <section v-if="desk.question.terms" class="licenses terms"><h3>{{ t("server.terms") }}</h3>
        <details v-for="(l, i) in desk.question.terms" :key="i" open><summary>{{ l.title }}</summary><p v-if="l.url"><a :href="l.url" target="_blank" rel="noopener noreferrer">{{ l.url }}</a></p><pre tabindex="0" :aria-label="l.title">{{ l.text }}</pre></details>
      </section>
      <section v-if="desk.question.licenses" class="licenses"><h3>{{ t("licenses.title") }}</h3>
        <p v-if="!desk.question.licenses.length">{{ t("licenses.app") }}</p>
        <details v-for="(l, i) in desk.question.licenses" :key="i"><summary>{{ l.title }}</summary>
          <p v-for="line in l.lines" :key="line">{{ line }}</p><p v-if="l.url"><a :href="l.url" target="_blank" rel="noopener noreferrer">{{ l.url }}</a></p>
          <pre tabindex="0" :aria-label="l.title">{{ l.text }}</pre>
        </details>
      </section>
      <div class="fields">
        <template v-for="f in desk.question.fields" :key="f.name">
          <label v-if="!f.groups" :class="{ wide: f.kind === 'lines' }"><span>{{ f.label }}</span>
            <select v-if="f.options" v-model="values[f.name]"><option v-for="o in f.options" :key="o.value" :value="o.value">{{ o.label }}</option></select>
            <textarea v-else-if="f.kind === 'lines'" v-model="values[f.name]" rows="4" spellcheck="false" />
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
