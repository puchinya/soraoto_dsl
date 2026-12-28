<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { server } from "../core/page.ts";
import type { Grant } from "../core/plugin/server.ts";
import { useServer } from "../stores/server.ts";
import IconButton from "./IconButton.vue";
import SettingRow from "./SettingRow.vue";
import { fails, megabytes } from "./serverActions.ts";

/** The connection to the sound server, who may use it, and where it keeps everything. */
const { t, locale } = useI18n(), it = useServer(), state = computed(() => it.state), box = ref<HTMLDialogElement>(), sites = shallowRef<Grant[]>([]), copied = ref("");
const on = computed(() => state.value.mode === "on"), look = async () => { sites.value = on.value ? await server.grants().catch(() => []) : []; };
watch(() => it.open, async (open) => { if (!open) { box.value?.close(); return; } copied.value = ""; await nextTick(); if (!box.value!.open) box.value!.showModal(); void look(); }, { flush: "post" });
watch(on, () => { if (it.open) void look(); });
const revoke = (s: Grant) => void server.revoke(s.id).then(look).catch(fails(t("server.title")));
const change = (e: Event) => { const port = Number((e.target as HTMLInputElement).value); if (Number.isInteger(port) && port > 0 && port < 65536 && port !== state.value.port) void server.connect(port); };
// The amount moves while the dialog is open.
const traffic = shallowRef(server.traffic);
watch(() => it.open, (open, _, over) => { if (!open) return; const look = () => { traffic.value = server.traffic; }, timer = setInterval(look, 1000); look(); over(() => clearInterval(timer)); });
const day = (at: number) => new Date(at).toLocaleDateString(locale.value);
const places = computed(() => (state.value.server ? [{ name: t("server.config"), path: state.value.server.settings, note: "" }, { name: t("server.data"), path: state.value.server.resources, note: t("server.dataNote", { size: megabytes(state.value.files.reduce((n, f) => n + f.size, 0)) }) }] : []));
const copy = async (path: string) => { await navigator.clipboard.writeText(path).then(() => { copied.value = path; }, () => {}); };
</script>

<template>
  <dialog ref="box" class="server-box" aria-labelledby="serverTitle" @cancel="it.open = false" @close="it.open = false">
    <div class="head"><h2 id="serverTitle">{{ t("server.title") }}</h2><span class="sp" /><IconButton small icon="close" :label="t('menu.close')" @click="it.open = false" /></div>
    <div class="in">
      <div class="so"><span>{{ t("server.connect") }}<small><i class="dot" :class="it.tone" />{{ t(`server.${state.mode}`) }}<template v-if="on"> · {{ t("server.version", { version: state.server!.server }) }}</template></small></span><button v-if="state.mode === 'off'" type="button" @click="server.connect()">{{ t("server.connect") }}</button><button v-else type="button" @click="server.disconnect()">{{ t("server.disconnect") }}</button></div>
      <label class="so"><span>{{ t("server.port") }}<small>{{ t("server.portNote") }}</small></span><input type="number" min="1" max="65535" :value="state.port" @change="change" /></label>
      <SettingRow :label="t('server.auto')" :note="t('server.autoNote')" :on="state.auto" @toggle="server.setAuto($event)" />
      <div v-if="traffic.sent" id="traffic" class="so"><span>{{ t("server.traffic") }}<small>{{ t("server.trafficNote") }}</small></span><span class="dim">{{ t("server.trafficIs", { received: megabytes(traffic.received), sent: megabytes(traffic.sent) }) }}</span></div>
      <template v-if="on"><h3>{{ t("server.sites") }}</h3>
        <div v-for="s in sites" :key="s.id" class="so"><span>{{ s.name.replace(/^https?:\/\//, "") }}<small>{{ [s.own && t("server.thisSite"), t("server.allowedAt", { date: day(s.added) }), t("server.usedAt", { date: day(s.used) })].filter(Boolean).join(" · ") }}</small></span><button type="button" @click="revoke(s)">{{ t("server.revoke") }}</button></div>
        <h3>{{ t("server.places") }}</h3>
        <div v-for="p in places" :key="p.path" class="so"><span>{{ p.name }}<small>{{ p.path }}</small><small v-if="p.note">{{ p.note }}</small></span><button type="button" @click="copy(p.path)">{{ t(copied === p.path ? "server.copied" : "server.copy") }}</button></div>
      </template>
    </div>
  </dialog>
</template>
