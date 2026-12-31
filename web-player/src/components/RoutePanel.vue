<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { Operation } from "../core/session.ts";
import { session } from "../core/page.ts";
import { ducksOf, sendsOf, setDuck, setSend } from "../edit/mix.ts";
import { numberText, putIn } from "../edit/settings.ts";
import { insert, replace, textOf } from "../edit/text.ts";
import { channelOf } from "../edit/tree.ts";
import { useDesk } from "../stores/desk.ts";
import IconButton from "./IconButton.vue";
import KnobControl from "./KnobControl.vue";
import { said, useActions } from "./actions.ts";
import { paramLabel } from "./parameters.ts";

const { t } = useI18n(), desk = useDesk(), actions = useActions(), channels = computed(() => desk.song?.channels ?? []), mixed = computed(() => channels.value.find((c) => c.name === desk.channel)), buses = computed(() => channels.value.filter((c) => c.kind === "bus"));
const node = computed(() => { try { return channelOf(desk.file, desk.channel); } catch { return null; } }), sends = computed(() => (node.value ? sendsOf(node.value) : [])), ducks = computed(() => (node.value ? ducksOf(node.value) : []));
const steps = computed(() => {
  const c = mixed.value, out: { text: string; kind: string; run?(): void }[] = [];
  if (!c) return out;
  const open = (i: number | null) => () => { desk.tab = "sound"; desk.effect = i; };
  if (c.sound) out.push({ text: c.sound.name, kind: "", run: open(null) }); else out.push({ text: channels.value.filter((x) => x.to === c.name || x.sends.some((s) => s.to === c.name)).map((x) => x.name).concat(channels.value.flatMap((x) => x.outputs.filter((o) => o.to === c.name).map((o) => `${x.name} › ${o.output}`))).join(", ") || t("route.nothing"), kind: "in" });
  c.effects.forEach((e, i) => out.push({ text: e.name, kind: "", run: open(i) }));
  if (c.sends.some((s) => s.pre)) out.push({ text: t("route.before"), kind: "tap" });
  out.push({ text: t("sound.levels"), kind: "", run: open(null) });
  if (c.sends.some((s) => !s.pre)) out.push({ text: t("route.after"), kind: "tap" });
  const { to } = c;
  out.push(to ? { text: to === "master" ? t("kinds.master") : to, kind: "out", run: () => { desk.channel = to; } } : { text: t("route.speakers"), kind: "out" });
  return out;
});
const amount = (bus: string, pre: boolean) => (v: number): Operation => (s, f) => { const c = channelOf(f, desk.channel), at = sendsOf(c).find((x) => x.target.text === bus); return at ? replace(at.amount, numberText(v, "db", textOf(s, at.amount))) : setSend(s, c, bus, numberText(v, "db"), pre); };
const connect = async (from: string, to: string) => { if (await desk.edit((s, f) => setSend(s, channelOf(f, from), to, "-15db"), said("connected", { from, to }))) desk.channel = from; };
const drop = (bus: string) => desk.edit((s, f) => setSend(s, channelOf(f, desk.channel), bus, null), said("disconnected", { to: bus }));
const swap = (bus: string, pre: boolean) => desk.edit((s, f) => { const c = channelOf(f, desk.channel), at = sendsOf(c).find((x) => x.target.text === bus)!; return setSend(s, c, bus, textOf(s, at.amount), pre); });
function newBus(at: HTMLElement) { const from = desk.channel; actions.busMenu(at, async (name) => { await connect(from, name); desk.show({ channel: from, tab: "route" }); }); }
const depth = (from: string) => (v: number): Operation => (s, f) => { const d = ducksOf(channelOf(f, desk.channel)).find((x) => x.source.text === from)!; return replace(d.amount, numberText(v, "db", textOf(s, d.amount))); };
const timing = (from: string, key: string) => (v: number): Operation => (s, f) => { const d = ducksOf(channelOf(f, desk.channel)).find((x) => x.source.text === from)!, text = numberText(v, "seconds"); return d.settings ? putIn(s, d.settings, key, text) : insert(d.to, ` { ${key}: ${text} }`); };
/** What it does now, from the compiled song. */
const values = (i: number) => (mixed.value?.ducks[i]?.device.values ?? {}) as Record<string, number>;
const sources = computed(() => (desk.song?.tracks ?? []).filter((x) => x.name !== desk.channel).flatMap((x) => [{ value: x.name, label: x.name }, ...[...new Set(x.events.map((e) => e.drum).filter((d) => d && d !== x.name))].map((d) => ({ value: `${x.name}.${d}`, label: t("route.only", { track: x.name, lane: d! }) }))]));
async function duck(e: Event) { const s = e.target as HTMLSelectElement, from = s.value; s.value = ""; if (from) await desk.edit((a, f) => setDuck(a, channelOf(f, desk.channel), from, "-6db"), said("ducked", { from, to: desk.channel })); }
</script>

<template>
  <div class="panel two">
    <div class="col">
      <section class="dev"><header><h3>{{ t("route.flow", { name: desk.channel === "master" ? t("kinds.master") : desk.channel }) }}</h3></header><div class="flow"><template v-for="(s, i) in steps" :key="i"><i v-if="i" aria-hidden="true">→</i><button v-if="s.run" type="button" class="st" :class="s.kind" @click="s.run()">{{ s.text }}</button><span v-else class="st" :class="s.kind">{{ s.text }}</span></template></div></section>
      <section v-if="mixed && mixed.kind !== 'master'" class="dev"><header><h3>{{ t("route.sends") }}</h3></header>
        <div class="ks"><div v-for="s in mixed.sends" :key="s.to" class="snd">
          <KnobControl :label="s.to" :value="s.gain" :min="-60" :max="6" unit="db" :color="desk.color(desk.channel)" @move="session.preview(amount(s.to, s.pre)($event))" @change="desk.edit(amount(s.to, s.pre)($event))" @calm="session.calm()" />
          <button type="button" :title="t('route.preHint')" @click="swap(s.to, !s.pre)">{{ t(s.pre ? "route.pre" : "route.post") }}</button><IconButton small icon="close" :label="t('route.stop', { name: s.to })" @click="drop(s.to)" />
        </div></div>
        <div class="add"><template v-for="b in buses" :key="b.name"><button v-if="b.name !== desk.channel && !sends.some((s) => s.target.text === b.name)" type="button" @click="connect(desk.channel, b.name)">＋ {{ t("route.to", { name: b.name }) }}</button></template><button type="button" @click="newBus($event.currentTarget as HTMLElement)">＋ {{ t("route.addBus") }}</button></div>
      </section>
      <section v-if="mixed" class="dev"><header><h3>{{ t("route.duck") }}</h3></header>
        <div class="ks"><div v-for="(d, i) in ducks" :key="d.from" class="snd"><b>{{ d.source.text }}</b>
          <KnobControl :label="t('route.depth')" :value="values(i).amount ?? -6" :min="-36" :max="0" unit="db" @move="session.preview(depth(d.source.text)($event))" @change="desk.edit(depth(d.source.text)($event))" @calm="session.calm()" />
          <KnobControl v-for="k in ['attack', 'release']" :key="k" :label="paramLabel(k)" :value="values(i)[k] ?? 0.1" :min="k === 'attack' ? 0.0001 : 0.005" :max="k === 'attack' ? 0.5 : 2" unit="seconds" @move="session.preview(timing(d.source.text, k)($event))" @change="desk.edit(timing(d.source.text, k)($event))" @calm="session.calm()" />
          <IconButton small icon="close" :label="t('route.stop', { name: d.source.text })" @click="desk.edit((s, f) => setDuck(s, channelOf(f, desk.channel), d.source.text, null))" />
        </div></div>
        <div class="add"><select :aria-label="t('route.duckWith')" @change="duck"><option value="">＋ {{ t("route.duckWith") }}</option><option v-for="s in sources" :key="s.value" :value="s.value">{{ s.label }}</option></select></div>
      </section>
    </div>
    <section class="dev matrix"><header><h3>{{ t("route.all") }}</h3></header>
      <div class="scroll"><table><thead><tr><th /><th v-for="b in buses" :key="b.name" scope="col">{{ b.name }}</th><th scope="col">{{ t("route.out") }}</th></tr></thead><tbody>
        <tr v-for="c in channels.filter((x) => x.kind !== 'master')" :key="c.name" :class="{ on: c.name === desk.channel }"><th scope="row"><button type="button" @click="desk.channel = c.name">{{ c.name }}</button></th>
          <td v-for="b in buses" :key="b.name"><button v-if="c.sends.some((s) => s.to === b.name)" type="button" class="yes" :aria-label="t('route.sendOf', { from: c.name, to: b.name })" @click="desk.channel = c.name">{{ c.sends.find((s) => s.to === b.name)!.gain.toFixed(0) }}</button><button v-else type="button" class="no" :disabled="b.name === c.name" :aria-label="t('route.connect', { from: c.name, to: b.name })" @click="connect(c.name, b.name)">＋</button></td>
          <td class="dim">{{ c.to === "master" ? t("kinds.master") : c.to }}</td></tr>
      </tbody></table></div><small class="dim">{{ t("route.hint") }}</small>
    </section>
  </div>
</template>
