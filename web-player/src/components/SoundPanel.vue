<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useDesk } from "../stores/desk.ts";
import AnalyzerCard from "./AnalyzerCard.vue";
import ChannelLevels from "./ChannelLevels.vue";
import DeviceCard from "./DeviceCard.vue";
import { useActions } from "./actions.ts";

const { t } = useI18n(), desk = useDesk(), actions = useActions(), box = ref<HTMLElement>(), mixed = computed(() => desk.song?.channels.find((c) => c.name === desk.channel)), shared = computed(() => { const tr = desk.song?.tracks.find((x) => x.name === desk.channel); return tr?.shared ? tr.channel : undefined; });
watch(() => [desk.effect, desk.channel], async () => { if (desk.effect === null) return; await nextTick(); box.value?.querySelector(`[data-effect="${desk.effect}"]`)?.scrollIntoView({ block: "nearest" }); setTimeout(() => { desk.effect = null; }, 1200); }, { immediate: true });
</script>

<template>
  <div ref="box" class="panel">
    <div v-if="shared" class="empty"><p>{{ t("sound.shared", { track: desk.channel, name: shared }) }}</p><button type="button" class="go" @click="desk.channel = shared">{{ t("sound.openShared", { name: shared }) }}</button></div>
    <div v-else-if="!mixed && desk.channel === 'master'" class="empty"><button type="button" class="go" @click="actions.addMasterStrip()">{{ t("sound.addMaster") }}</button></div>
    <template v-else-if="mixed">
      <DeviceCard v-if="mixed.sound" :channel="desk.channel" :device="mixed.sound" />
      <div v-else-if="mixed.kind === 'track' || mixed.kind === 'instrument'" class="empty"><p>{{ t("sound.none") }}</p><button type="button" class="go" @click="desk.browse('instrument')">{{ t("sound.choose") }}</button></div>
      <DeviceCard v-for="(e, i) in mixed.effects" :key="`${i}/${e.name}`" :channel="desk.channel" :device="e" :index="i" :count="mixed.effects.length" />
      <button type="button" class="big" @click="desk.browse('effect')">＋ {{ t("sound.addEffect") }}</button>
      <ChannelLevels :channel="desk.channel" />
    </template>
    <AnalyzerCard v-if="!shared && (mixed || desk.channel === 'master')" :channel="desk.channel" />
  </div>
</template>
