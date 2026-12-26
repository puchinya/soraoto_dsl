<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import IconButton from "./IconButton.vue";

/** Takes the word of one note, right on it. `done` gets where to go next: to the note before, nowhere, or to the next one. */
const { text, x, y, first, last, done } = defineProps<{ text: string; x: number; y: number; first: boolean; last: boolean; done(text: string, go: -1 | 0 | 1): Promise<boolean> }>();
const emit = defineEmits<{ input: [text: string]; cancel: [] }>(), { t } = useI18n(), box = ref<HTMLInputElement>(), wrong = ref(false);
let busy = false, over = false;
async function send(go: -1 | 0 | 1) {
  if (busy || over) return;
  busy = true;
  const good = await done(box.value!.value, go);
  busy = false;
  wrong.value = !good;
}
function key(e: KeyboardEvent) {
  e.stopPropagation();
  // Enter and Tab belong to the input method while it converts. Safari ends the conversion before it tells the key.
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); void send(e.key === "Enter" ? 0 : e.shiftKey ? -1 : 1); } else if (e.key === "Escape") { e.preventDefault(); over = true; emit("cancel"); }
}
const fill = () => { const b = box.value; if (!b) return; b.value = text; wrong.value = false; b.focus({ preventScroll: true }); b.select(); };
/** Whoever clicks elsewhere has finished, too. */
function leave() { if (!busy && !over) void send(0).then(() => { if (wrong.value) { over = true; emit("cancel"); } }); }
onMounted(fill);
watch(() => [x, y, text], () => void nextTick(fill));
</script>

<template>
  <span class="word" :style="{ left: `${x}px`, top: `${y}px` }" @pointerdown.stop @contextmenu.stop>
    <input ref="box" :aria-label="t('singing.word')" :aria-invalid="wrong" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" @input="emit('input', ($event.target as HTMLInputElement).value)" @keydown="key" @blur="leave" />
    <IconButton small icon="previous" :label="t('singing.before')" hint="Shift+Tab" :disabled="first" @pointerdown.prevent @click="send(-1)" /><IconButton small icon="next" :label="t('singing.next')" hint="Tab" :disabled="last" @pointerdown.prevent @click="send(1)" />
  </span>
</template>
