<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { prepare, studio } from "../core/page.ts";
import { inOrder, shapeOf } from "../core/shape.ts";

/** `text` is called when the picture comes into view. */
const { text } = defineProps<{ text(): string | Promise<string> }>();
const HUES = ["#ff8a6b", "#f2b84b", "#7cc6ff", "#8bd17c", "#e58ad0", "#b9a2ff", "#5fd0c0", "#f0776f", "#c9c26a", "#9ab4d8"];
const box = ref<HTMLElement>(), rows = ref<string[]>([]);
let seen: IntersectionObserver | undefined, gone = false;
onMounted(() => {
  seen = new IntersectionObserver((list) => {
    if (!list.some((e) => e.isIntersecting)) return;
    seen!.disconnect();
    // Without the picture the card still says what it is.
    inOrder(async () => { if (gone) return; const source = await text(); rows.value = shapeOf((await (await prepare())(source, (name) => studio.textOfModule(name))).song); }).catch(() => {});
  });
  seen.observe(box.value!);
});
onUnmounted(() => { gone = true; seen?.disconnect(); });
</script>

<template>
  <div ref="box" class="shape"><svg v-if="rows.length" :viewBox="`0 0 48 ${Math.max(4, rows.length)}`" preserveAspectRatio="none" aria-hidden="true"><path v-for="(d, i) in rows" :key="i" :d="d" :transform="`translate(0 ${i + 0.5})`" :stroke="HUES[i % HUES.length]" stroke-width=".72" /></svg></div>
</template>
