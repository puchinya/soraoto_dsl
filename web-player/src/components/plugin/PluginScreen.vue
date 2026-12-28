<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import PluginPart from "./PluginPart.vue";
import { SHOWN, colorOf, paletteOf } from "./context.ts";

/** The screen that a plugin brings along. */
const { t } = useI18n(), s = inject(SHOWN)!, { panel, view } = s, screen = panel.package.screen!, box = ref<HTMLElement>(), size = screen.size as Record<string, number>, theme = screen.theme as Record<string, string | number>;
const px = (v: number | undefined) => (v === undefined ? undefined : `${v}px`);
const style = computed(() => ({ ...paletteOf(theme), maxWidth: px(size.max_width ?? (size.width === undefined ? undefined : Math.max(size.width, 900))), minWidth: px(size.min_width), minHeight: px(size.min_height), maxHeight: px(size.max_height), fontSize: px(theme.font_size as number | undefined), background: colorOf(theme.background), ...(theme.text && { color: colorOf(theme.text) }), ...(theme.accent && { "--ui-accent": theme.accent, "--ui-solid": theme.accent }), ...(theme.surface && { "--ui-surface": theme.surface }) }));
// The parts follow the size, and can change the height of the box again. That waits for the next frame: a change while the browser measures is a warning.
let waiting = 0;
const watching = new ResizeObserver(([e]) => { cancelAnimationFrame(waiting); waiting = requestAnimationFrame(() => { s.width.value = e.contentRect.width; s.height.value = e.contentRect.height; }); });
onMounted(() => watching.observe(box.value!));
onBeforeUnmount(() => { cancelAnimationFrame(waiting); watching.disconnect(); });
/** The bar at the end is for commands that the screen itself does not follow. */
const follows = JSON.stringify(screen.parts).includes('"name":"progress"');
</script>

<template>
  <div class="ui-scroll">
    <p v-if="view.missing.length" class="ui-note warning" role="alert">{{ t("screen.missing", { names: view.missing.map((m) => (m.slot ? `${m.slot}/${m.name}` : m.name)).join(", ") }) }}<template v-if="view.missing.some((m) => m.other)"> {{ t("screen.other") }}</template></p>
    <div ref="box" class="ui-screen ui-column" :class="{ own: theme.background }" :style="style as Record<string, string>"><PluginPart v-for="(p, i) in screen.parts" :key="i" :part="p" /></div>
    <div v-if="view.running && !follows" class="ui-progress late"><progress :value="view.running.share ?? undefined" max="1" :aria-label="view.running.title || view.running.id" /><button type="button" @click="panel.cancel()">{{ t("screen.cancel") }}</button></div>
  </div>
</template>
