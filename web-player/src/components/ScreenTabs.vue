<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { VIEWS, type View, useDesk } from "../stores/desk.ts";
import AppIcon from "./AppIcon.vue";
import type { Icon } from "./icons.ts";

/** The screens of a phone held upright, where the thumb reaches them. Only one shows at a time. */
type Screen = View | "edit" | "source";
const { t } = useI18n(), desk = useDesk(), ICONS: Record<Screen, Icon> = { sections: "sections", mixer: "mixer", edit: "notes", source: "source", definitions: "definitions", song: "song" }, ORDER = Object.keys(ICONS) as Screen[];
const now = computed<Screen | null>(() => (desk.narrow === "source" ? "source" : desk.narrow === "plugins" ? null : desk.dock ? "edit" : desk.lyrics ? null : desk.view));
const isView = (s: Screen): s is View => (VIEWS as readonly string[]).includes(s);
function go(to: Screen) {
  if (to === "source") { desk.narrow = to; return; }
  desk.narrow = "work";
  if (isView(to)) desk.view = to;
  desk.dock = to === "edit";
}
</script>

<template>
  <nav class="screens" :aria-label="t('screens.label')">
    <button v-for="s in ORDER" :id="s === 'source' ? 'sourceBtn' : undefined" :key="s" type="button" :data-screen="s" :aria-pressed="now === s" @click="go(s)"><AppIcon :name="ICONS[s]" /><span>{{ t(`screens.${s}`) }}</span></button>
  </nav>
</template>
