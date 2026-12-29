<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { renderAgain, server } from "../core/page.ts";
import { PRESETS, nameOfPreset } from "../core/plugin/bodies.ts";
import type { Served, ServerFile } from "../core/plugin/server.ts";
import { useDesk } from "../stores/desk.ts";
import { useServer } from "../stores/server.ts";
import { useSession } from "../stores/session.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import { INSTALL } from "./about.ts";
import { useActions } from "./actions.ts";
import { usePluginActions } from "./pluginActions.ts";
import { aboutServed, fails, forget, megabytes, pastePair } from "./serverActions.ts";

/** The sound server in the list of plugins: the connection, its instruments and their files. */
const { find } = defineProps<{ find: string }>();
const { t } = useI18n(), desk = useDesk(), it = useServer(), store = useSession(), actions = useActions(), own = usePluginActions(), state = computed(() => it.state), port = ref(state.value.port);
// The number to compare must be seen, also on a small page.
const top = ref<HTMLElement>();
watch(() => state.value.mode, (m) => { if (m === "waiting") top.value?.scrollIntoView({ block: "start" }); }, { flush: "post" });
watch(() => state.value.port, (p) => { port.value = p; });
const wanted = (...words: string[]) => words.join(" ").toLowerCase().includes(find.trim().toLowerCase());
const rows = computed(() => state.value.plugins.map((p) => { const files = state.value.files.filter((f) => f.home === `server:${p.plugin}`), folders = [...new Set(files.map((f) => f.path.split("/")[0]))].sort((a, b) => Number(a === PRESETS) - Number(b === PRESETS)); return { p, folders: folders.map((name) => ({ name, list: files.filter((f) => f.path.startsWith(`${name}/`)) })), tracks: tracksOf(p), coming: Object.entries(state.value.coming).filter(([k]) => k.startsWith(`${p.plugin} `)).map(([k, share]) => ({ path: k.slice(p.plugin.length + 1), share })) }; }).filter((r) => wanted(r.p.name, ...r.folders.flatMap((f) => f.list.map((x) => x.path)))));
const tracksOf = (p: Served) => (desk.song?.channels ?? []).filter((c) => c.sound?.module === `server:${p.plugin}`).map((c) => c.name);
const headline = computed(() => (state.value.asking ? t("server.asking") : state.value.mode === "on" ? `${t("server.on")} · ${it.name ?? t("server.here")} · ${state.value.server?.server ?? ""}` : (state.value.mode === "off" || state.value.mode === "lost") && state.value.trouble ? t(`serverTrouble.${state.value.trouble}`) : t(`server.${state.value.mode}`)));
const fine = computed(() => Number.isInteger(port.value) && port.value > 0 && port.value < 65536), connect = () => { if (fine.value) void server.connect(port.value); };
const computerMenu = (c: { room: string; name: string }, at: HTMLElement) => desk.openMenu(at, [{ label: t("server.forget"), run: () => void forget(c.room, c.name) }]);
/** Its screen where the song has it. Else what can be done with it. */
function open(p: Served, at: HTMLElement) { const [channel] = tracksOf(p); if (channel) desk.show({ channel, tab: "sound" }); else menu(p, at); }
const newTrack = (p: Served) => (p.kind === "instrument" ? actions.newTrack(`+server:${p.plugin}`) : undefined);
function menu(p: Served, at: HTMLElement | MouseEvent) {
  const on = state.value.mode === "on";
  desk.openMenu(at, [{ label: t("plugins.newTrack"), off: !desk.song, run: () => void newTrack(p) }, { label: t("folder.about"), run: () => void aboutServed(p) }, null, { label: t("server.restart"), off: !on, run: () => restart(p) }]);
}
const restart = (p: Served) => void server.restart(p.plugin).then(renderAgain).catch(fails(p.name));
const making = computed(() => store.state.rendering), about = (f: ServerFile) => [megabytes(f.size), f.consent && t("server.agreed")].filter(Boolean).join(" · ");
</script>

<template>
  <details ref="top" class="folder server" data-folder="server" open>
    <summary><span class="sv"><span>{{ t("server.title") }}<small role="status" :data-server="state.mode"><i class="dot" :class="it.tone" />{{ headline }}</small></span><IconButton v-if="state.allowed || state.mode === 'on'" small icon="more" :label="t('server.settings')" @click.prevent="it.open = true" /></span></summary>
    <div v-if="state.mode === 'waiting'" class="join">
      <p>{{ t("server.compare") }}</p><output class="code">{{ state.waiting?.code }}</output>
      <div class="da"><a class="button" :href="state.waiting?.url" target="_blank" rel="noopener noreferrer">{{ t("server.openPage") }}</a><button type="button" class="link" @click="server.disconnect()">{{ t("server.stop") }}</button></div>
    </div>
    <div v-if="state.mode !== 'on' && state.mode !== 'waiting'" class="join">
      <p>{{ t(state.asking ? "server.askingHelp" : state.trouble ? `serverHelp.${state.trouble}` : "server.about") }}</p>
      <template v-if="!state.asking"><h4>{{ t("server.others") }}<span class="kind">WebRTC</span></h4>
        <div v-for="c in state.computers" :key="c.room" class="item" data-computer><button type="button" :disabled="state.mode === 'connecting' && state.via === c.room" @click="server.reach(c.room)"><AppIcon name="server" /><span><b>{{ c.name }}</b><small>{{ t(state.via === c.room && state.mode !== "off" ? `server.${state.mode}` : "server.use") }}</small></span></button><IconButton small icon="more" :label="t('menu.of', { name: c.name })" @click="computerMenu(c, $event.currentTarget as HTMLElement)" /></div>
        <p v-if="!state.computers.length" class="dim">{{ t("server.othersNote") }}</p>
        <div class="da"><button type="button" class="link" data-paste @click="pastePair">{{ t("server.paste") }}</button><button v-if="state.via && state.mode === 'lost'" type="button" class="link" @click="server.disconnect()">{{ t("server.stop") }}</button></div>
        <h4>{{ t("server.here") }}<span class="kind">WebSocket</span></h4></template>
    </div>
    <form v-if="state.mode !== 'on' && state.mode !== 'waiting'" class="join" @submit.prevent="connect">
      <p v-if="!state.asking" class="dim">{{ t("server.computerOnly") }}</p>
      <label><span>{{ t("server.port") }}</span><input v-model.number="port" type="number" min="1" max="65535" required /></label>
      <div class="da"><button v-if="state.asking" type="button" @click="server.disconnect()">{{ t("server.stop") }}</button><button v-else class="go" :disabled="!fine || (state.mode === 'connecting' && !state.via)">{{ t(state.mode === "lost" && !state.via ? "server.again" : "server.connect") }}</button><button type="button" class="link" @click="desk.showHelp(INSTALL)">{{ t("server.install") }}</button></div>
    </form>
    <template v-for="r in rows" :key="r.p.plugin">
      <div v-if="state.mode === 'on' && (r.p.state === 'stopped' || r.p.state === 'broken')" class="stopped" :data-served="r.p.plugin"><AppIcon name="plugins" /><span><b>{{ r.p.name }}</b><small :title="r.p.reason ?? ''"><AppIcon name="warning" />{{ t("server.stopped") }}</small></span><button type="button" @click="restart(r.p)">{{ t("server.restart") }}</button></div>
      <details v-else class="plug" :data-served="r.p.plugin" open>
        <summary class="item" @contextmenu.prevent="menu(r.p, $event)"><button type="button" @click.prevent="open(r.p, $event.currentTarget as HTMLElement)"><AppIcon name="singing" /><span><b :class="{ dim: state.mode !== 'on' }">{{ r.p.name }}</b><small>{{ r.tracks.length ? t("server.tracks", { n: r.tracks.length }) : t("server.unused") }}</small></span></button>
          <IconButton small icon="more" :label="t('menu.of', { name: r.p.name })" @click.prevent="menu(r.p, $event.currentTarget as HTMLElement)" /></summary>
        <div v-if="state.busy.has(r.p.plugin)" class="job"><span>{{ t("server.making") }}<template v-if="making"> · {{ t("server.phrases", { ready: making.ready, total: making.total }) }}</template></span><button type="button" class="link" @click="server.halt(r.p.plugin)">{{ t("server.stop") }}</button><progress :max="making?.total ?? 1" :value="making ? making.ready + (making.share ?? 0) : undefined" :aria-label="t('server.making')" /></div>
        <div v-for="c in r.coming" :key="c.path" class="job" :data-coming="c.path"><span>{{ c.path.split("/").at(-1) }} · {{ Math.floor(c.share * 100) }}%</span><button type="button" class="link" @click="server.cancel(r.p.plugin, c.path)">{{ t("server.stop") }}</button><progress max="1" :value="c.share" :aria-label="c.path" /></div>
        <template v-for="f in r.folders" :key="f.name"><h4>{{ f.name }}/</h4>
          <div v-for="x in f.list" :key="x.id" class="item" :data-file="x.path"><button type="button" @click="own.fileMenu(x, $event.currentTarget as HTMLElement, actions.askName, actions.saveBlob)"><span><b>{{ f.name === PRESETS ? nameOfPreset(x) : x.path.slice(f.name.length + 1) }}</b><small>{{ about(x) }}</small></span></button>
            <IconButton small icon="more" :label="t('menu.of', { name: x.path })" @click="own.fileMenu(x, $event.currentTarget as HTMLElement, actions.askName, actions.saveBlob)" /></div>
        </template>
        <button v-if="state.mode === 'on'" type="button" class="link" @click="own.addFile(`server:${r.p.plugin}`, r.p.name, $event.currentTarget as HTMLElement)">＋ {{ t("folder.addFile") }}</button>
      </details>
    </template>
    <template v-if="state.mode === 'on'"><p v-for="b in state.broken" :key="b.name" class="none" :title="b.reason">{{ t("server.unusable", { name: b.name, reason: b.reason }) }}</p><p v-if="!rows.length" class="none">{{ t(find ? "explorer.nothing" : "server.empty") }}</p></template>
  </details>
</template>
