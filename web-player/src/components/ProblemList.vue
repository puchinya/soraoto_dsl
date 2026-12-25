<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { useSession } from "../stores/session.ts";

const { t } = useI18n(), store = useSession();
const lines = computed(() => {
  const { cannotPlay, failure, diagnostics } = store.state;
  return [
    ...(cannotPlay === null ? [] : [t("problems.cannotPlay", { reason: cannotPlay })]),
    ...(failure === null ? [] : [`${t("problems.error")}: ${failure}`]),
    ...diagnostics.map((d) => `${t(`problems.${d.severity}`)} ${d.line}:${d.column} ${d.message}`),
  ];
});
</script>

<template><div id="errors" :data-count="lines.length"><template v-if="lines.length">{{ lines.join("\n") }}</template><span v-else class="none">{{ t("problems.none") }}</span></div></template>
