<script setup lang="ts">
import { setDiagnostics } from "@codemirror/lint";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import { useSession } from "../stores/session.ts";
import { extensions, marksOf, phrases } from "./editor.ts";

const { t, locale } = useI18n(), store = useSession(), host = ref<HTMLElement>();
const locked = new Compartment(), words = new Compartment(), name = new Compartment();
let view: EditorView | undefined;

const lock = () => EditorState.readOnly.of(store.busy), label = () => EditorView.contentAttributes.of({ "aria-label": t("source.title"), id: "editor" });
const fresh = (doc: string) => EditorState.create({ doc, extensions: [extensions({ run: () => { void session.playOrApply(); }, changed: (text) => session.edit(text) }), locked.of(lock()), words.of(phrases(locale.value)), name.of(label())] });
const mark = () => { if (view) view.dispatch(setDiagnostics(view.state, marksOf(store.state.diagnostics, view.state.doc.length))); };

onMounted(() => { view = new EditorView({ state: fresh(store.state.source), parent: host.value }); mark(); });
// Another song begins a new history. The user's own edits come back here unchanged.
watch(() => store.state.source, (source) => { if (view && view.state.doc.toString() !== source) view.setState(fresh(source)); }, { flush: "sync" });
watch(() => store.state.diagnostics, mark);
watch(() => store.busy, () => view?.dispatch({ effects: locked.reconfigure(lock()) }));
watch(locale, (language) => view?.dispatch({ effects: [words.reconfigure(phrases(language)), name.reconfigure(label())] }));
onUnmounted(() => view?.destroy());
</script>

<template><div ref="host" class="source-editor" /></template>
