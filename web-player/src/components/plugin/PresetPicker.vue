<script setup lang="ts">
import { computed, inject } from "vue";
import { useI18n } from "vue-i18n";
import type { Resource } from "../../core/plugin/bodies.ts";
import { useDesk } from "../../stores/desk.ts";
import IconButton from "../IconButton.vue";
import { useActions } from "../actions.ts";
import { SHOWN } from "./context.ts";

/** The presets of the plugin and those of the user. */
const { save = true } = defineProps<{ save?: boolean }>();
const { t } = useI18n(), desk = useDesk(), actions = useActions(), { panel, view, entry } = inject(SHOWN)!, own = computed(() => Object.keys(entry.presets).sort()), nameOf = (r: Resource) => r.path.slice(8).replace(/\.soraotopreset$/, "");
function choose(e: Event) {
  const el = e.target as HTMLSelectElement, value = el.value, row = value.startsWith("/") ? view.value.presets.find((r) => `/${r.id}` === value) : undefined;
  // The song does not name a preset of the user, so the list goes back to what the song says.
  el.value = panel.now.preset ?? "";
  if (row) void panel.usePreset(row); else choosen(value);
}
const emit = defineEmits<{ preset: [name: string] }>(), choosen = (name: string) => emit("preset", name);
async function exported(r: Resource) { const body = await panel.presetFile(r); if (body) actions.saveBlob(`${nameOf(r)}.soraotopreset`, body); }
const manage = (at: HTMLElement) => desk.openMenu(at, [
  ...(save ? [{ label: t("screen.savePreset"), run: () => void panel.savePreset() }] : []), { label: t("screen.importPreset"), run: () => void panel.importPresets() },
  ...view.value.presets.flatMap((r) => [null,
    { label: t("menu.of", { name: nameOf(r) }), off: true, run() {} },
    { label: t("menu.rename"), async run() { const name = await actions.askName(t("ask.rename", { name: nameOf(r) }), nameOf(r)); if (name && name !== nameOf(r)) await panel.renamePreset(r, name); } },
    { label: t("menu.saveFile"), run: () => void exported(r) },
    { label: t("menu.remove", { name: nameOf(r) }), red: true, async run() { if (await desk.ask({ title: t("ask.erase", { name: nameOf(r) }), ok: t("ask.eraseOk"), red: true, fields: [] })) await panel.drop(r); } }]),
]);
</script>

<template>
  <span class="ui-presets">
    <select v-if="own.length || view.presets.length" :aria-label="t('sound.preset', { name: entry.about?.name ?? entry.id })" :value="panel.now.preset ?? ''" @change="choose"><option value="">{{ t("sound.plain") }}</option><optgroup v-if="view.presets.length" :label="t('screen.mine')"><option v-for="r in view.presets" :key="r.id" :value="`/${r.id}`">{{ nameOf(r) }}</option></optgroup><optgroup v-if="own.length" :label="t('screen.factory')"><option v-for="p in own" :key="p" :value="p">{{ p.replaceAll("_", " ") }}</option></optgroup></select>
    <IconButton small icon="more" :label="t('screen.presets')" @click="manage($event.currentTarget as HTMLElement)" />
  </span>
</template>
