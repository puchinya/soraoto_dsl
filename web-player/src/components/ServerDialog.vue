<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { server } from "../core/page.ts";
import { QUALITIES, type Quality, type Way } from "../core/plugin/server.ts";
import { useServer } from "../stores/server.ts";
import IconButton from "./IconButton.vue";
import SettingRow from "./SettingRow.vue";
import { forget, megabytes, pastePair } from "./serverActions.ts";

/** The connection to the sound server. How the server is managed is only in its own window (spec §71.1). */
const { t, locale } = useI18n(), it = useServer(), state = computed(() => it.state), box = ref<HTMLDialogElement>();
const on = computed(() => state.value.mode === "on");
watch(() => it.open, async (open) => { if (!open) { box.value?.close(); return; } await nextTick(); if (!box.value!.open) box.value!.showModal(); }, { flush: "post" });
/** Which kind of server it speaks with, and both kinds with that one first. */
const now = computed(() => (state.value.mode === "off" ? null : state.value.via ? "far" : "here")), groups = computed(() => (state.value.via ? ["far", "here"] as const : ["here", "far"] as const));
const change = (e: Event) => { const port = Number((e.target as HTMLInputElement).value); if (Number.isInteger(port) && port > 0 && port < 65536 && port !== state.value.port) void server.connect(port); };
// The amount moves while the dialog is open.
const traffic = shallowRef(server.traffic), route = computed(() => state.value.route), WAYS: Way[] = ["lan", "internet"], qualities = computed(() => QUALITIES.map((value) => ({ value, label: t(`server.${value}`) })));
watch(() => it.open, (open, _, over) => { if (!open) return; const look = () => { traffic.value = server.traffic; }, timer = setInterval(look, 1000); look(); over(() => clearInterval(timer)); });
// Only for a computer with an access code: the broker then tells its use, and only then a relay can be there that ends.
const asks = ref(false), check = async () => { asks.value = true; await server.lookRelay(); asks.value = false; }, day = (at: number) => new Date(at).toLocaleDateString(locale.value);
const relay = computed(() => { const { usage: u, relay, relayEnds } = state.value, why = u ? u.relay : relay, time = relayEnds && new Date(relayEnds).toLocaleTimeString(locale.value, { hour: "numeric", minute: "2-digit" }); return !u?.usage && !time ? "" : [why ? t(`relayReason.${why}`) : t("server.relayOk"), time && t("server.ends", { time }), u?.usage && t("server.used", { used: megabytes(u.usage.used), cap: megabytes(u.usage.cap), date: day(u.usage.until) })].filter(Boolean).join(" · "); });
watch(() => it.open, (open) => { if (open) void server.lookRelay(); });
const APPLE = /iPhone|iPad/.test(navigator.userAgent) && !matchMedia("(display-mode: standalone)").matches;
</script>

<template>
  <!-- The browser tells late that it closed. It may be open again by then. -->
  <dialog ref="box" class="server-box" :data-server="state.mode" aria-labelledby="serverTitle" @cancel="it.open = false" @close="it.open = !!box?.open">
    <div class="head"><h2 id="serverTitle">{{ t("server.title") }}</h2><span class="sp" /><IconButton small icon="close" :label="t('menu.close')" @click="it.open = false" /></div>
    <div class="in">
      <div class="so"><span>{{ t("server.connect") }}<small><i class="dot" :class="it.tone" />{{ t((state.mode === "off" || state.mode === "lost") && state.trouble ? `serverTrouble.${state.trouble}` : `server.${state.mode}`) }}<template v-if="state.mode !== 'off' || it.name"> · {{ it.name ?? t("server.here") }}</template><template v-if="on"> · {{ t("server.version", { version: state.server!.server }) }}</template></small><small v-if="!on && state.trouble">{{ t(`serverHelp.${state.trouble}`) }}</small></span><button v-if="state.mode === 'off'" type="button" @click="server.again()">{{ t("server.connect") }}</button><button v-else type="button" @click="server.disconnect()">{{ t("server.disconnect") }}</button></div>
      <SettingRow :label="t('server.auto')" :note="t('server.autoNote')" :on="state.auto" @toggle="server.setAuto($event)" />
      <section v-for="g in groups" :key="g" class="group" :class="{ now: g === now }" :data-group="g" :aria-labelledby="`server-${g}`">
        <h3 :id="`server-${g}`">{{ t(g === "here" ? "server.here" : "server.others") }}<span class="kind">{{ g === "here" ? "WebSocket" : "WebRTC" }}</span><span v-if="g === now" class="used">{{ t("server.inUse") }}</span></h3>
        <p class="dim">{{ t(g === "here" ? "server.hereNote" : "server.farNote") }}</p>
        <template v-if="g === 'here'">
          <label class="so"><span>{{ t("server.port") }}<small>{{ t("server.portNote") }}</small></span><input type="number" min="1" max="65535" :value="state.port" @change="change" /></label>
          <div v-if="now !== 'here'" class="so"><span>{{ t("server.here") }}</span><button type="button" @click="server.connect()">{{ t("server.connect") }}</button></div>
        </template>
        <template v-else>
          <div v-for="c in state.computers" :key="c.room" class="so"><span>{{ c.name }}</span><span class="da"><button v-if="state.via !== c.room || state.mode === 'off'" type="button" @click="server.reach(c.room)">{{ t("server.use") }}</button><button type="button" @click="forget(c.room, c.name)">{{ t("server.forget") }}</button></span></div>
          <p v-if="!state.computers.length" class="dim">{{ t("server.othersNote") }}</p>
          <button type="button" class="link" @click="pastePair">{{ t("server.paste") }}</button>
          <p v-if="APPLE" class="dim">{{ t("server.homeNote") }}</p>
          <template v-if="state.computers.length"><h4>{{ t("server.sound") }}</h4>
            <p class="dim">{{ t(on && state.via && !state.server?.codecs?.includes("opus") ? "server.onlyExact" : "server.soundNote") }}</p>
            <SettingRow v-for="w in WAYS" :key="w" :data-way="w" :label="t(`server.${w}`)" :note="t(`server.${w}Note`)" :value="state.sound[w]" :options="qualities" @choose="server.setSound(w, $event as Quality)" />
          </template>
          <div v-if="on && state.via && route" id="route" class="so" :data-route="route"><span>{{ t("server.route") }}</span><span class="dim">{{ t(route === "relay" ? "server.relayed" : `server.${route}`) }}</span></div>
          <div v-if="on && state.via && relay" id="relay" class="so"><span>{{ t("server.relay") }}<small>{{ relay }}</small></span><button type="button" :disabled="asks" @click="check">{{ t("server.relayCheck") }}</button></div>
        </template>
      </section>
      <div v-if="traffic.sent" id="traffic" class="so"><span>{{ t("server.traffic") }}<small>{{ t("server.trafficNote") }}</small></span><span class="dim">{{ t("server.trafficIs", { received: megabytes(traffic.received), sent: megabytes(traffic.sent) }) }}</span></div>
    </div>
  </dialog>
</template>
