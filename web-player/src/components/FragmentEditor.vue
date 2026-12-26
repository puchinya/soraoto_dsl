<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { Span } from "../../../engine/compiler/ast.ts";
import type { Message } from "../core/session.ts";
import { session } from "../core/page.ts";
import { replace, strike, textOf } from "../edit/text.ts";
import { keysText } from "./actions.ts";
import { sayMessage } from "./words.ts";

/** A piece of the source to change as text. */
const { at, label, source, drop, said } = defineProps<{ at: Span; label: string; source: string; drop?: boolean; said?: Message }>();
const { t } = useI18n(), was = computed(() => textOf(source, at)), now = ref(was.value), wrong = ref("");
watch(was, (v, old) => { if (now.value === old) now.value = v; });
async function apply() { if (now.value === was.value) return; const reason = await session.edit(() => replace(at, now.value.trim()), { said }); wrong.value = reason ? sayMessage(reason) : ""; }
</script>

<template>
  <div class="fragment">
    <div class="da"><b>{{ label }}</b><span class="sp" /><button v-if="drop" type="button" :aria-label="t('fragment.drop', { name: label })" @click="session.edit((s) => strike(s, at))">{{ t("fragment.remove") }}</button></div>
    <textarea v-model="now" spellcheck="false" autocapitalize="off" :rows="Math.min(12, now.split('\n').length + 1)" :aria-label="label" @keydown.meta.enter.prevent.stop="apply" @keydown.ctrl.enter.prevent.stop="apply" />
    <div v-if="now !== was || wrong" class="da"><button type="button" class="go" @click="apply">{{ t("fragment.apply") }}</button><button type="button" @click="now = was; wrong = ''">{{ t("ask.cancel") }}</button><span :class="wrong ? 'bad' : 'dim'" role="status">{{ wrong || t("fragment.hint", { keys: keysText("Mod+Enter") }) }}</span></div>
  </div>
</template>
