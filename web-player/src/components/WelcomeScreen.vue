<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { connect, studio } from "../core/page.ts";
import { titleOf } from "../core/library.ts";
import { CLIENT } from "../core/sync/client.ts";
import { useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import AppIcon from "./AppIcon.vue";
import IconButton from "./IconButton.vue";
import LegalLinks from "./LegalLinks.vue";
import ShapePicture from "./ShapePicture.vue";
import { useActions } from "./actions.ts";
import { isSafari } from "./browser.ts";
import { introductionUrl, legalUrl } from "./legal.ts";
import { ago } from "./words.ts";

const { t, locale } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), all = ref(false), category = ref(""), first = ref<HTMLButtonElement>();
const songs = computed(() => files.shelf.songs.filter((s) => !s.gone).sort((a, b) => b.changed - a.changed)), samples = computed(() => files.open.samples ?? []), categories = computed(() => [...new Set(samples.value.map((s) => s.category))]);
onMounted(() => first.value?.focus({ preventScroll: true }));
const signedOut = computed(() => files.sync.mode === "off" || files.sync.mode === "again");
const safari = isSafari(navigator.userAgent, (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches);
/** What changed in this version. The earlier ones are only on the server. */
const latest = computed(() => __LATEST__[locale.value === "ja" ? "ja" : "en"]), day = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: "long", timeZone: "UTC" }).format(new Date(latest.value.date)));
onUnmounted(() => { desk.updated = false; });
async function fresh() { await actions.newSong(); desk.welcome = false; }
</script>

<template>
  <div class="welcome" role="dialog" :aria-modal="desk.help === null" :aria-label="t('welcome.title')" @keydown.esc="files.open.song && (desk.welcome = false)">
    <IconButton v-if="files.open.song" small icon="close" class="corner" :label="t('menu.close')" hint="Esc" @click="desk.welcome = false" />
    <div class="inner">
      <h1><img src="/icons/icon.svg" alt="" width="44" height="44" />Soraoto<small id="welcomeVersion">{{ latest.version }}</small></h1><p class="dim">{{ t("welcome.tagline") }}<br />{{ t("welcome.developing") }} <a id="introduction" class="introduction" :href="introductionUrl(locale)" target="_blank" rel="noopener">{{ t("welcome.introduction") }}<AppIcon name="outside" /></a></p>
      <p v-if="!files.shelf.safe" class="note" role="alert">{{ t("explorer.unsafe") }}</p>
      <p v-else-if="files.shelf.emptied && !files.shelf.songs.length" class="note" role="alert">{{ t("explorer.emptied") }}</p>
      <p v-if="desk.updated" id="updated" class="note" role="status">{{ t("welcome.updated", { version: latest.version }) }}<template v-if="files.settings.start === 'last'">{{ t("welcome.updatedWhy") }}</template></p>
      <div class="starts">
        <button id="newSong" ref="first" type="button" class="go" @click="fresh"><AppIcon name="add" /><span><b>{{ t("song.new") }}</b><small>{{ t("welcome.newText") }}</small></span></button>
        <button type="button" @click="actions.pickFile()"><AppIcon name="import" /><span><b>{{ t("welcome.file") }}</b><small>{{ t("welcome.fileText") }}</small></span></button>
        <button id="welcomeHelp" type="button" @click="desk.help = 'quick-start'"><AppIcon name="help" /><span><b>{{ t("help.begin") }}</b><small>{{ t("help.beginText") }}</small></span></button>
        <button v-if="CLIENT" id="welcomeSync" type="button" :data-sync="files.sync.mode" @click="signedOut ? connect(true) : (desk.settings = 'sync')"><AppIcon name="cloud" /><span aria-live="polite"><b>{{ files.sync.mode === "off" ? t("sync.connect") : `${t("sync.drive")}: ${t(`syncMode.${files.sync.mode}`)}` }}</b><small>{{ t("welcome.syncText") }}</small></span></button>
        <p v-if="CLIENT && files.sync.mode === 'off'" id="advice" class="advice"><AppIcon name="cloud" /><span><b>{{ t("welcome.advice") }}</b><template v-if="safari">{{ t("welcome.safari") }}</template>{{ t("welcome.lost") }}</span></p>
      </div>
      <div class="latest-head"><h2 id="latestTitle">{{ t("welcome.latest") }}</h2><a :href="legalUrl('changelog', locale)" target="_blank" rel="noopener">{{ t("welcome.past") }}<AppIcon name="outside" /></a></div>
      <section id="latest" class="latest" aria-labelledby="latestTitle">
        <p><b>{{ latest.version }}</b><time :datetime="latest.date">{{ day }}</time></p>
        <ul><li v-for="(c, i) in latest.changes" :key="i"><span>{{ c.kind }}</span>{{ c.text }}</li></ul>
      </section>
      <template v-if="songs.length">
        <h2>{{ t("welcome.recent") }}</h2>
        <div class="cards">
          <button v-for="s in all ? songs : songs.slice(0, 6)" :key="s.id" type="button" class="card" @click="actions.openSong(s.id)"><ShapePicture :text="() => s.text" /><b>{{ titleOf(s) || t("song.untitled") }}</b><small>{{ ago(s.changed) }}</small></button>
        </div>
        <button v-if="!all && songs.length > 6" type="button" @click="all = true">{{ t("welcome.all", { n: songs.length }) }}</button>
      </template>
      <h2>{{ t("welcome.samples", { n: samples.length }) }}</h2>
      <div class="kinds" role="group" :aria-label="t('welcome.kinds')"><button v-for="c in ['', ...categories]" :key="c" type="button" :aria-pressed="category === c" @click="category = c">{{ c || t("plugins.all") }}</button></div>
      <div id="samples" class="cards">
        <button v-for="s in samples.filter((x) => !category || x.category === category)" :key="s.id" type="button" class="card" :data-sample="s.id" @click="actions.openSample(s.id)"><ShapePicture :text="() => studio.sampleText(s.id)" /><b>{{ s.title }}</b><small>{{ [s.category, s.style, s.tempo && `${s.tempo} BPM`].filter(Boolean).join(" · ") }}</small></button>
      </div>
      <label class="next"><input type="checkbox" :checked="files.settings.start === 'last'" @change="desk.setting({ start: ($event.target as HTMLInputElement).checked ? 'last' : 'welcome' })" />{{ t("welcome.skip") }}</label>
      <LegalLinks />
    </div>
  </div>
</template>
