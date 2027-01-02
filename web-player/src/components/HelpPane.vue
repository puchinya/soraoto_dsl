<script setup lang="ts">
import "../../manual/content.css";
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { type Manual, besides, search } from "../core/manual.ts";
import type { Language } from "../i18n/index.ts";
import { useDesk } from "../stores/desk.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import { manualIn, openExample, withKeys } from "./help.ts";

const { t, locale } = useI18n(), desk = useDesk(), manual = shallowRef<Manual>(), failed = ref(false), query = ref(""), box = ref<HTMLElement>(), field = ref<HTMLInputElement>();
const page = computed(() => (desk.help ? manual.value?.pages[desk.help] : undefined)), part = computed(() => manual.value?.parts.find((p) => page.value && p.pages.includes(page.value.id))), html = computed(() => (page.value ? withKeys(page.value.html) : "")), next = computed(() => (manual.value && page.value ? besides(manual.value, page.value.id) : { before: undefined, after: undefined }));
const found = computed(() => (manual.value && query.value.trim() ? search(manual.value, query.value) : null));
/** The pages that were open before this one, and how far they were scrolled. */
const past = ref<{ page: string; top: number }[]>([]);
const before = document.activeElement;

watch(locale, async (language) => { failed.value = false; try { const got = await manualIn(language as Language); if (language === locale.value) manual.value = got; } catch { failed.value = true; } }, { immediate: true });
// The page may also change from outside, such as by the button of the welcome screen.
let own = false;
/** Goes to the heading that the page was opened for. */
watch(() => [desk.helpAt, page.value] as const, async ([at, shown]) => { if (!at || !shown) return; await nextTick(); await nextTick(); desk.helpAt = undefined; box.value?.querySelector(`#${CSS.escape(at)}`)?.scrollIntoView(); }, { immediate: true, flush: "post" });
watch(() => desk.help, (now, was) => { if (!own && was !== null && now !== null) past.value.push({ page: was, top: 0 }); own = false; query.value = ""; void nextTick(() => { if (box.value) box.value.scrollTop = 0; }); });

async function go(to: string, section?: string) {
  const here = { page: desk.help ?? "", top: box.value?.scrollTop ?? 0 };
  query.value = "";
  if (to !== desk.help) { past.value.push(here); own = true; desk.help = to; }
  await nextTick(); await nextTick();
  if (section) box.value?.querySelector(`#${CSS.escape(section)}`)?.scrollIntoView(); else if (box.value) box.value.scrollTop = 0;
  box.value?.focus({ preventScroll: true });
}
async function back() {
  if (query.value) { query.value = ""; return; }
  const last = past.value.pop();
  if (!last) return;
  if (last.page !== desk.help) { own = true; desk.help = last.page; }
  await nextTick(); await nextTick();
  if (box.value) box.value.scrollTop = last.top;
}
/** The texts have plain links, which also work on the public pages. */
function follow(e: MouseEvent) {
  const link = (e.target as Element).closest("a");
  if (!link || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const { page: to, section, example } = link.dataset;
  if (example) { e.preventDefault(); void openExample(example, () => { desk.welcome = false; }); }
  else if (to) { e.preventDefault(); void go(to, section); }
}
/** A picture that needs a network leaves its text. */
function withoutPicture(e: Event) { const img = e.target; if (!(img instanceof HTMLImageElement)) return; const p = document.createElement("p"); p.className = "gone"; p.textContent = t("help.noFigure", { about: img.alt }); img.closest("figure")?.replaceChildren(p); }
const close = () => { desk.help = null; };
function keys(e: KeyboardEvent) {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); if (query.value) query.value = ""; else close(); }
  // Safari would undo the words that were looked for, and go back to their field.
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && e.target !== field.value) e.preventDefault();
  // The keys of the song are not for this area. Those of the whole app are.
  if (!((e.metaKey || e.ctrlKey) && ["s", "b", ","].includes(e.key.toLowerCase()))) e.stopPropagation();
}
onMounted(() => field.value?.focus({ preventScroll: true }));
onUnmounted(() => { // Safari gives a clicked button no focus.
  const to = before instanceof HTMLElement && before !== document.body && before.isConnected ? before : document.querySelector<HTMLElement>("#helpBtn,#moreBtn"); to?.focus({ preventScroll: true }); });
</script>

<template>
  <aside id="help" class="help" :aria-label="t('help.title')" @keydown="keys">
    <header>
      <IconButton v-if="past.length" small icon="back" :label="t('help.back')" @click="back" /><b>{{ t("help.title") }}</b>
      <IconButton small icon="contents" :label="t('help.contents')" :pressed="desk.help === ''" @click="go('')" />
      <a class="sm" :href="`/manual/${locale}/${page ? `${page.id}/` : ''}`" target="_blank" rel="noopener" :aria-label="t('help.outside')" :title="t('help.outside')"><AppIcon name="outside" /></a>
      <IconButton small icon="close" :label="t('help.close')" hint="Esc" @click="close" />
    </header>
    <div class="find" role="search"><input ref="field" v-model="query" type="search" :aria-label="t('help.find')" :placeholder="t('help.find')" autocomplete="off" spellcheck="false" /></div>
    <div ref="box" class="page" tabindex="-1">
      <p v-if="failed" role="alert">{{ t("help.failed") }}</p>
      <p v-else-if="!manual" class="dim">{{ t("help.loading") }}</p>
      <template v-else-if="found">
        <p class="dim" role="status">{{ found.length ? t("help.found", { n: found.length }) : t("help.none") }}</p>
        <button v-for="f in found" :key="f.page" type="button" class="to" :data-found="f.page" @click="go(f.page, f.section)"><b>{{ f.heading ? `${f.title} › ${f.heading}` : f.title }}</b><small><component :is="p.hit ? 'mark' : 'span'" v-for="(p, i) in f.text" :key="i">{{ p.text }}</component></small></button>
      </template>
      <template v-else-if="page">
        <p class="place"><button type="button" @click="go('')">{{ t("help.contents") }}</button> › {{ part?.title }}</p>
        <!-- The build makes this from the texts of `manual/`, with every sign of them escaped. -->
        <article class="manual" @click="follow" @error.capture="withoutPicture"><h1>{{ page.title }}</h1><div v-html="html" /></article>
        <nav class="beside"><button v-if="next.before" type="button" class="before" @click="go(next.before)"><small>{{ t("help.before") }}</small>{{ manual.pages[next.before].title }}</button><button v-if="next.after" type="button" class="after" @click="go(next.after)"><small>{{ t("help.after") }}</small>{{ manual.pages[next.after].title }}</button></nav>
      </template>
      <template v-else>
        <template v-for="p in manual.parts" :key="p.id"><h2 class="part">{{ p.title }}</h2><template v-for="id in p.pages" :key="id"><h3 v-if="p.chapters[id]" class="chapter">{{ p.chapters[id] }}</h3><button type="button" class="to" :data-help="id" @click="go(id)">{{ manual.pages[id].title }}</button></template></template>
      </template>
    </div>
  </aside>
</template>
