<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { session } from "../core/page.ts";

const { t } = useI18n(), box = ref<HTMLElement>(), of = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "–");
let silence = () => {};
onMounted(() => { silence = session.listenLevels((l) => { const [a, b, c] = box.value!.querySelectorAll("output"); a.textContent = of(l.short); b.textContent = of(l.whole); c.textContent = of(l.peak); c.classList.toggle("hot", l.peak > -0.1); }); });
onUnmounted(() => silence());
</script>

<template><span ref="box" class="loud" :title="t('loudness.hint')"><small>{{ t("loudness.now") }}</small><output class="num">–</output><small>{{ t("loudness.whole") }}</small><output class="num">–</output><small>LUFS</small><small>{{ t("loudness.peak") }}</small><output class="num">–</output><small>dB</small></span></template>
