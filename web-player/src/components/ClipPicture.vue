<script setup lang="ts">
import { computed } from "vue";
import { beatsOf, eventsIn, heardOf } from "../core/timing.ts";
import { useDesk } from "../stores/desk.ts";

/** The notes of a clip as one line, and its audio files as blocks. */
const { section, track, time } = defineProps<{ section: string; track: string; /** Which one of the played sections, when it is not the first one with this name. */ time?: number }>(), desk = useDesk();
const range = computed(() => { const t = desk.song?.tracks.find((x) => x.name === track); if (!t) return null; let lo = 127, hi = 0; const lanes = new Set<string>(); for (const e of t.events) if (e.drum) lanes.add(e.drum); else if (e.pitch !== undefined) { lo = Math.min(lo, e.pitch); hi = Math.max(hi, e.pitch); } return { lo: lo - 2, hi: hi + 2, lanes: [...lanes] }; });
const picture = computed(() => {
  const i = time ?? desk.plays.get(section)?.[0], { song } = desk, r = range.value;
  if (i === undefined || !song || !r) return null;
  const from = song.sections[i].start.value, size = song.sections[i].end.value - from;
  let d = "";
  for (const e of eventsIn(song, track, i)) { const y = e.drum ? 88 - (r.lanes.indexOf(e.drum) * 78) / Math.max(1, r.lanes.length) : 94 - ((e.pitch! - r.lo) / (r.hi - r.lo)) * 86; d += `M${(e.start.value - from).toFixed(2)} ${y.toFixed(1)}h${e.drum ? 0.18 : e.duration.value.toFixed(2)}`; }
  const sounds = (song.tracks.find((x) => x.name === track)?.clips ?? []).filter((c) => c.start.value >= from - 1e-6 && c.start.value < from + size - 1e-6).map((c) => { const x = c.start.value - from, w = Math.min(size - x, beatsOf(song, c)); return `M${x.toFixed(2)} 18h${w.toFixed(2)}v64h${(-w).toFixed(2)}z`; }).join("");
  const comps = (song.tracks.find((x) => x.name === track)?.comps ?? []).flatMap((c) => heardOf(song, c)).map((h) => ({ x: h.from + song.start.value - from, w: h.to - h.from })).filter(({ x }) => x >= -1e-6 && x < size - 1e-6).map(({ x, w }) => `M${x.toFixed(2)} 18h${Math.min(size - x, w).toFixed(2)}v64h${(-Math.min(size - x, w)).toFixed(2)}z`).join("");
  return { box: `0 0 ${size} 100`, d, sounds: sounds + comps };
});
</script>

<template><svg v-if="picture" :viewBox="picture.box" preserveAspectRatio="none" aria-hidden="true"><path v-if="picture.sounds" class="sounds" :d="picture.sounds" vector-effect="non-scaling-stroke" /><path :d="picture.d" vector-effect="non-scaling-stroke" /></svg></template>
