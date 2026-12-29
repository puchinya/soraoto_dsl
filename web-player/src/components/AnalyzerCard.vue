<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { placeOf } from "../core/spectrum.ts";
import { useDesk } from "../stores/desk.ts";
import SpectrumCurve from "./SpectrumCurve.vue";

const { channel } = defineProps<{ channel: string }>(), { t } = useI18n(), desk = useDesk(), HZ = [50, 100, 200, 500, 1000, 2000, 5000, 10000], DB = [-24, -48, -72];
</script>

<template>
  <section class="dev" :style="{ '--ui-solid': desk.color(channel) }" :aria-label="t('sound.analyzer')"><header><h3>{{ t("sound.analyzer") }}</h3></header>
    <div class="an" role="img" :aria-label="t('sound.analyzerHint')" :title="t('sound.analyzerHint')">
      <svg viewBox="0 0 1000 96" preserveAspectRatio="none" aria-hidden="true"><path v-for="f in HZ" :key="f" :d="`M${placeOf(f) * 1000} 0V96`" class="ln" /><path v-for="d in DB" :key="d" :d="`M0 ${-d}H1000`" class="ln" /><SpectrumCurve :channel="channel" :height="96" /></svg>
      <small v-for="f in HZ" :key="f" class="hz" :style="{ left: `${placeOf(f) * 100}%` }">{{ f >= 1000 ? `${f / 1000}k` : f }}</small><small v-for="d in DB" :key="d" :style="{ top: `${-d / 0.96}%` }">{{ d }} dB</small>
    </div>
  </section>
</template>
