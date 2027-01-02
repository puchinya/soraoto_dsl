<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { type Entry, useDesk } from "../stores/desk.ts";
import AppIcon from "./AppIcon.vue";
import { keysText } from "./actions.ts";

const { t } = useI18n(), desk = useDesk(), box = ref<HTMLElement>(), place = ref({ left: "0px", top: "0px" });
let before: HTMLElement | null = null;
watch(() => desk.menu, async (menu) => {
  if (!menu) return;
  before = document.activeElement as HTMLElement | null;
  place.value = { left: `${menu.x}px`, top: `${menu.y}px` };
  await nextTick();
  if (!box.value) return;
  const { width, height } = box.value.getBoundingClientRect();
  place.value = { left: `${Math.max(6, Math.min(menu.x, innerWidth - width - 6))}px`, top: `${Math.max(6, Math.min(menu.y, innerHeight - height - 6))}px` };
  buttons()[0]?.focus({ preventScroll: true });
});
const buttons = () => [...box.value?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? []];
function close(back = true) { if (!desk.menu) return; desk.menu = null; if (back) before?.focus?.({ preventScroll: true }); }
function run(entry: Entry) { close(); entry.run(); }
function key(e: KeyboardEvent) {
  const by = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = buttons();
  e.stopPropagation();
  if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); close(); }
  if (by) { e.preventDefault(); all.at((all.indexOf(document.activeElement as HTMLElement) + by) % all.length)?.focus(); }
}
const outside = (e: Event) => { if (desk.menu && !box.value?.contains(e.target as Node)) close(false); };
onMounted(() => { addEventListener("pointerdown", outside, true); addEventListener("blur", outside); });
onUnmounted(() => { removeEventListener("pointerdown", outside, true); removeEventListener("blur", outside); });
</script>

<template>
  <div v-if="desk.menu" ref="box" class="menu" role="menu" :style="place" @keydown="key" @contextmenu.prevent>
    <template v-for="(entry, i) in desk.menu.items" :key="i">
      <hr v-if="!entry" />
      <button v-else type="button" :role="entry.on === undefined ? 'menuitem' : 'menuitemcheckbox'" :aria-checked="entry.on" :class="{ red: entry.red }" :disabled="entry.off" @click="run(entry)"><AppIcon v-if="entry.icon" :name="entry.icon" /><span>{{ entry.label }}</span><small v-if="entry.on !== undefined" aria-hidden="true">{{ t(entry.on ? "menu.on" : "menu.off") }}</small><small v-if="entry.note">{{ entry.note }}</small><kbd v-if="entry.keys">{{ keysText(entry.keys) }}</kbd></button>
    </template>
  </div>
</template>
