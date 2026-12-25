<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";
import type { MessageKey } from "../i18n/ja.ts";
import { useSession } from "../stores/session.ts";
import MeterBar from "./MeterBar.vue";

const { t } = useI18n(), store = useSession(), view = computed(() => store.state.view);
type View = NonNullable<typeof view.value>;
const detailOf = (track: View["tracks"][number]) => [track.sound ?? t("mixer.noSound"), track.shared && `↳ ${track.shared}`, t("mixer.events", { count: track.events.length }), track.effects && t("mixer.effects", { count: track.effects })].filter(Boolean).join(" · ");
const kindOf = (kind: string) => t(`mixer.${kind}` as MessageKey);
const chainOf = (channel: View["channels"][number]) => [kindOf(channel.kind), channel.effects.join(" → ") || t("mixer.noEffects"), channel.kind === "master" && view.value!.ducks && t("mixer.ducks", { count: view.value!.ducks })].filter(Boolean).join(" · ");
</script>

<template>
  <div class="section">
    <div v-if="view" id="tracks">
      <div v-for="(s, i) in view.sections" :key="`section ${i}`" class="track">
        <div><strong>§ {{ s.name }}</strong><br><small>{{ t("mixer.section", { bars: s.bars }) }}</small></div>
        <span class="chip">{{ s.start.toFixed(1) }}–{{ s.end.toFixed(1) }}</span>
      </div>
      <div v-for="track in view.tracks" :key="`track ${track.name}`" class="track" :data-track="track.name">
        <div><strong>{{ track.name }}</strong><br><small>{{ detailOf(track) }}</small></div>
        <span class="chip">{{ t("mixer.track") }}</span>
        <MeterBar :channel="track.name" />
        <button class="toggle" :class="{ active: store.state.muted.has(track.name) }" :aria-pressed="store.state.muted.has(track.name)" :aria-label="t('mixer.mute', { track: track.name })" :disabled="store.busy" @click="session.toggleMute(track.name)">M</button>
        <button class="toggle" :class="{ active: store.state.solo.has(track.name) }" :aria-pressed="store.state.solo.has(track.name)" :aria-label="t('mixer.solo', { track: track.name })" :disabled="store.busy" @click="session.toggleSolo(track.name)">S</button>
      </div>
      <div v-for="channel in view.channels" :key="`channel ${channel.name}`" class="track">
        <div><strong>{{ channel.kind === "master" ? "MASTER" : `↯ ${channel.name}` }}</strong><br><small>{{ chainOf(channel) }}</small></div>
        <span class="chip">{{ channel.kind === "master" ? t("mixer.out") : kindOf(channel.kind) }}</span>
        <MeterBar :channel="channel.name" />
      </div>
    </div>
  </div>
</template>
