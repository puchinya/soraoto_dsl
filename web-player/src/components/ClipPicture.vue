<script setup lang="ts">
import { computed } from "vue";
import { eventsIn } from "../core/timing.ts";
import { useDesk } from "../stores/desk.ts";

/** The notes of a clip as one line. */
const { section, track } = defineProps<{ section: string; track: string }>(), desk = useDesk();
const range = computed(() => { const t = desk.song?.tracks.find((x) => x.name === track); if (!t) return null; let lo = 127, hi = 0; const lanes = new Set<string>(); for (const e of t.events) if (e.drum) lanes.add(e.drum); else if (e.pitch !== undefined) { lo = Math.min(lo, e.pitch); hi = Math.max(hi, e.pitch); } return { lo: lo - 2, hi: hi + 2, lanes: [...lanes] }; });
const picture = computed(() => {
  const i = desk.plays.get(section)?.[0], { song } = desk, r = range.value;
  if (i === undefined || !song || !r) return null;
  const from = song.sections[i].start.value, size = song.sections[i].end.value - from;
  let d = "";
  for (const e of eventsIn(song, track, i)) { const y = e.drum ? 88 - (r.lanes.indexOf(e.drum) * 78) / Math.max(1, r.lanes.length) : 94 - ((e.pitch! - r.lo) / (r.hi - r.lo)) * 86; d += `M${(e.start.value - from).toFixed(2)} ${y.toFixed(1)}h${e.drum ? 0.18 : e.duration.value.toFixed(2)}`; }
  return { box: `0 0 ${size} 100`, d };
});
</script>

<template><svg v-if="picture" :viewBox="picture.box" preserveAspectRatio="none" aria-hidden="true"><path :d="picture.d" vector-effect="non-scaling-stroke" /></svg></template>
