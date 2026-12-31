<script setup lang="ts">
import { computed, h, type VNodeChild } from "vue";
import { guideOf, type Part } from "../core/plugin/guide.ts";

/** The guide that a plugin brings. It is made of nodes, never of HTML, since the plugin may come from anyone. */
const { text } = defineProps<{ text: string }>();
const parts = computed(() => guideOf(text));
function show(part: Part): VNodeChild {
  if (typeof part === "string") return part;
  const inner = part.parts.map(show);
  if (part.tag === "a") return h("a", { href: part.href, target: "_blank", rel: "noopener noreferrer" }, inner);
  if (part.tag === "table") return h("div", { class: "table", tabindex: 0 }, h("table", [h("thead", [inner[0]]), h("tbody", inner.slice(1))]));
  return h(part.tag, part.tag === "pre" ? { tabindex: 0 } : part.tag === "ol" ? { start: part.start } : part.tag === "th" ? { scope: "col" } : null, inner);
}
const Guide = () => parts.value.map(show);
</script>

<template><section class="guide"><Guide /></section></template>
