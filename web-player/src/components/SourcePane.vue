<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { setDiagnostics } from "@codemirror/lint";
import { Compartment } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { session, studio } from "../core/page.ts";
import type { Document } from "../core/document.ts";
import { moduleOf } from "../core/song.ts";
import { inJapanese } from "../i18n/problems.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import { extensions, marksOf, phrases } from "./editor.ts";
import { pointedAt } from "./link.ts";

const { t, locale } = useI18n(), desk = useDesk(), files = useLibrary(), store = useSession(), host = ref<HTMLElement>();
const module = computed(() => (files.open.module ? studio.moduleDocument : null)), document = computed(() => (desk.front === "module" && module.value ? module.value : store.document ?? module.value)), isModule = computed(() => !!document.value && document.value === module.value);
const words = new Compartment(), name = new Compartment(), size = new Compartment();
const label = () => EditorView.contentAttributes.of({ "aria-label": t("source.title") }), font = () => EditorView.theme({ "&": { fontSize: `${files.settings.size}px` } });
let view: EditorView | undefined, shown: Document | undefined, silence = () => {}, places = new WeakMap<Document, number>();

function open(next: Document | null) {
  if (shown && view) { places.set(shown, view.scrollDOM.scrollTop); silence(); view.destroy(); shown.screen([]); view = undefined; }
  shown = next ?? undefined;
  if (!next || !host.value) return;
  next.screen([
    extensions({ play: () => void session.play(), undo: () => (next === session.document ? session.undo() : next.undo()), redo: () => (next === session.document ? session.redo() : next.redo()), plugins: () => files.plugins.filter((p) => p.origin === "user" && !p.gone && !p.off).map((p) => ({ id: p.plugin, name: p.name })) }),
    words.of(phrases(locale.value)), name.of(label()), size.of(font()),
    EditorView.domEventHandlers({ mouseup: () => { setTimeout(point); }, keyup: (e) => { if (/^(Arrow|Home|End|Page)/.test(e.key)) point(); } }),
  ]);
  view = new EditorView({ state: next.state, parent: host.value, dispatchTransactions: (trs) => { if (trs.some((tr) => tr.docChanged) && session.held()) view?.update([]); else next.apply(trs); } });
  silence = next.listen((trs) => { view?.update(trs); if (trs.some((tr) => tr.effects.length || (tr.docChanged && !tr.isUserEvent("input")))) reveal(); });
  view.scrollDOM.scrollTop = places.get(next) ?? 0;
  mark();
}
/** Shows what the cursor points at on the rest of the screen. */
function point() {
  if (!view || isModule.value || !view.state.selection.main.empty || store.state.source !== shown?.text) return;
  const found = pointedAt(store.state.file, view.state.selection.main.head);
  if (!found) return;
  const { narrow } = desk;
  desk.show(found, false);
  desk.narrow = narrow;
  pointing = true;
  shown.choose(found.span ? [found.span] : []);
  pointing = false;
}
let pointing = false;
/** Brings what was chosen on the screen into view. */
function reveal() {
  const [first] = shown?.chosen ?? [];
  if (!view || !first || pointing || !files.settings.jump || view.hasFocus) return;
  requestAnimationFrame(() => { if (view && first.from <= view.state.doc.length) view.dispatch({ effects: EditorView.scrollIntoView(first.from, { y: "nearest", yMargin: 60 }) }); });
}
const say = (message: string) => (locale.value === "ja" ? inJapanese(message) : message);
function mark() {
  if (!view || !shown) return;
  const mine = store.state.diagnostics.filter((d) => moduleOf(d.file) === (isModule.value ? files.open.module?.name : undefined));
  view.dispatch(setDiagnostics(view.state, marksOf(mine, view.state.doc.length, say)));
}
/** Puts the cursor on a mistake. */
function go(from: number, to: number) { requestAnimationFrame(() => { if (!view) return; const end = view.state.doc.length; view.dispatch({ selection: { anchor: Math.min(from, end), head: Math.min(to, end) }, effects: EditorView.scrollIntoView(Math.min(from, end), { y: "center" }) }); view.focus(); }); }
defineExpose({ go });
onMounted(() => open(document.value));
watch(document, open, { flush: "post" });
watch(() => store.state.diagnostics, mark);
watch(locale, () => { shown?.dispatch({ effects: [words.reconfigure(phrases(locale.value)), name.reconfigure(label())] }); mark(); });
watch(() => files.settings.size, () => shown?.dispatch({ effects: size.reconfigure(font()) }));
onUnmounted(() => open(null));
</script>

<template>
  <section class="source-pane" :aria-label="t('source.title')">
    <div class="head files">
      <button v-if="store.document" type="button" :aria-pressed="!isModule" :title="t('explorer.songs')" @click="desk.front = 'song'"><AppIcon name="song" /><span>{{ desk.title || t("song.untitled") }}</span></button>
      <span v-if="files.open.module" class="tab-file" :class="{ on: isModule }"><button id="moduleTab" type="button" :aria-pressed="isModule" :title="t('modules.title')" @click="desk.front = 'module'"><AppIcon name="module" /><span>{{ files.open.module.name.replace(/\.soraoto$/, "") }}</span></button><IconButton small icon="close" :label="t('menu.close')" @click="studio.closeModule(); desk.front = 'song'" /></span>
      <span v-if="isModule" class="dim hint">{{ t("modules.editing") }}</span>
    </div>
    <div id="source" ref="host" class="source-editor" />
  </section>
</template>
