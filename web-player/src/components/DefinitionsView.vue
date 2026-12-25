<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { STANDARD } from "../../../engine/compiler/library.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { library, session, studio } from "../core/page.ts";
import { type Definition, type Use, addDefinition, applyMacro, definitions, removeDefinition, renameDefinition } from "../edit/definitions.ts";
import { freshName, setClip } from "../edit/structure.ts";
import type * as A from "../../../engine/compiler/ast.ts";
import { textOf } from "../edit/text.ts";
import { channelOf, partIn, sectionOf } from "../edit/tree.ts";
import { type Entry, useDesk } from "../stores/desk.ts";
import { useLibrary } from "../stores/library.ts";
import FragmentEditor from "./FragmentEditor.vue";
import { said, useActions } from "./actions.ts";
import { wordFor } from "./parameters.ts";
import { MACROS } from "./sounds.ts";

/** Every variable and macro of the song, its shared modules and the language. */
const { t, te } = useI18n(), desk = useDesk(), files = useLibrary(), actions = useActions(), find = ref(""), file = computed(() => desk.file);
const STARTS: Record<string, (n: string) => string> = {
  value: (n) => `let ${n} = -3db`, notes: (n) => `let ${n} = notes { @8 c4 e g c5 }`, drums: (n) => `let ${n} = drums {\n  @16\n  Kick:  x...x...x...x... |\n  Snare: ....X.......X... |\n}`, chords: (n) => `let ${n} = chords { C | F | G | C | }`, effects: (n) => `let ${n} = effects { EQ }`, function: (n) => `let ${n}($x) = $x * 0.5`,
  macro: (n) => `macro ${n}($input: Notes) -> Notes {\n  return $input |> Transpose(12st)\n}`,
};
const found = computed(() => definitions(file.value)), known = computed(() => files.shelf.modules.filter((m) => !m.gone));
const shared = computed(() => { void known.value; const used = studio.used(); return [...used].flatMap((name) => { const text = studio.textOfModule(name) ?? "", f = parse(text).file; return definitions(f).all.filter((d) => !d.section).map((d) => ({ module: name, d, text })); }); });
interface Row { key: string; name: string; sort: string; body: string; uses: number }
const bodyOf = (d: Definition, source: string) => (d.node.kind === "macro" ? `(${d.node.parameters.map((p) => p.name.text).join(", ")})` : textOf(source, d.node.value)).replace(/\s+/g, " ");
const keyOf = (d: Definition) => `${d.section ?? ""}/${d.name}`;
const rowOf = (d: Definition): Row => ({ key: keyOf(d), name: (d.sort === "macro" ? "" : "$") + d.name, sort: t(`sorts.${d.sort}`) + (d.section ? ` · ${d.section}` : ""), body: bodyOf(d, desk.source), uses: d.uses.length });
/** How often the song uses a name of a module. */
const timesOf = (name: string, macro: boolean) => (macro ? found.value.standard.get(name)?.length ?? 0 : (desk.source.match(new RegExp(`\\$${name}(?![\\p{XID_Continue}])`, "gu")) ?? []).length);
const groups = computed(() => { const hit = (r: Row) => `${r.name} ${r.sort} ${r.body}`.toLowerCase().includes(find.value.trim().toLowerCase()), all = found.value.all; return [
  { key: "lets", rows: all.filter((d) => d.sort !== "macro").map(rowOf).filter(hit) }, { key: "macros", rows: all.filter((d) => d.sort === "macro").map(rowOf).filter(hit) },
  { key: "shared", rows: shared.value.map(({ module, d, text }): Row => ({ key: `@${module}/${d.name}`, name: (d.sort === "macro" ? "" : "$") + d.name, sort: `${t(`sorts.${d.sort}`)} · ${module.replace(/\.soraoto$/, "")}`, body: bodyOf(d, text), uses: timesOf(d.name, d.sort === "macro") })).filter(hit) },
  { key: "standard", rows: Object.entries(STANDARD).map(([name, m]): Row => ({ key: `*${name}`, name, sort: t(m.from === "chords" ? "definitions.fromChords" : "definitions.fromNotes"), body: te(`macros.${name}`) ? t(`macros.${name}`) : "", uses: found.value.standard.get(name)?.length ?? 0 })).filter(hit) },
]; });
const chosen = computed(() => { const k = desk.definition, all = found.value.all; return all.find((d) => keyOf(d) === k) ?? all.find((d) => d.name === k) ?? (k.startsWith("@") || k.startsWith("*") ? undefined : all[0]); }), outside = computed(() => (chosen.value ? undefined : shared.value.find((s) => `@${s.module}/${s.d.name}` === desk.definition))), standard = computed(() => (!chosen.value && desk.definition.startsWith("*") ? desk.definition.slice(1) : undefined));
const isOn = (r: Row) => (chosen.value ? keyOf(chosen.value) === r.key : desk.definition === r.key), uses = computed<Use[]>(() => chosen.value?.uses ?? (standard.value ? found.value.standard.get(standard.value) ?? [] : []));
function pick(r: Row) { desk.definition = r.key; const d = found.value.all.find((x) => keyOf(x) === r.key); if (d) choose(d.node); }
const choose = (s: { from: number; to: number }) => session.document?.choose([{ from: s.from, to: s.to }]);
const whereOf = (u: Use) => (u.inside ? t("definitions.inside", { name: u.inside }) : [u.section, u.track === "master" ? t("kinds.master") : u.track].filter(Boolean).join(" › ") || t("definitions.whole"));
const lineOf = (at: number) => desk.source.slice(0, at).split("\n").length;
function go(u: Use) { if (u.section && u.track) { desk.view = "sections"; desk.show({ section: u.section, channel: u.track, tab: "notes" }); } else if (u.track) desk.show({ channel: u.track, tab: "sound" }); choose(u); }
async function make(sort: string) { const base = sort === "macro" ? "MyMacro" : "v1", taken = new Set(found.value.all.map((d) => d.name)), name = await actions.askName(t("definitions.makeSort", { sort: t(`sorts.${sort}`) }), taken.has(base) ? freshName(desk.file, base, "definition") : base, actions.tried((n) => addDefinition(desk.source, desk.file, STARTS[sort](n)))); if (name && await desk.edit((s, f) => addDefinition(s, f, STARTS[sort](name)), said("defined", { name }))) desk.definition = `/${name}`; }
const makeMenu = (at: HTMLElement) => desk.openMenu(at, Object.keys(STARTS).map((sort) => ({ label: t(`sorts.${sort}`), run: () => void make(sort) })));
async function rename(d: Definition) { const next = await actions.askName(t("ask.rename", { name: d.name }), d.name, (n) => (n === d.name ? null : actions.tried((x) => renameDefinition(desk.file, d, x))(n))); if (next && next !== d.name && await desk.edit((_, f) => renameDefinition(f, definitions(f).all.find((x) => x.name === d.name && x.section === d.section)!, next), said("renamed", { name: d.name, next }))) desk.definition = `${d.section ?? ""}/${next}`; }
const drop = (d: Definition) => desk.edit((s, f) => removeDefinition(s, definitions(f).all.find((x) => x.name === d.name && x.section === d.section)!), said("removed", { name: d.name }));
/** Moves a definition into a shared module. */
const share = (d: Definition, at: HTMLElement) => desk.openMenu(at, [...known.value.map((m): Entry => ({ label: m.name, icon: "module", run: () => void studio.share(d.name, m) })), ...(known.value.length ? [null] : []), { label: t("modules.add"), icon: "add", async run() { const name = await actions.askName(t("modules.add"), "shared"); if (name) await studio.share(d.name, await library.addModule(name)); } }]);
/** Puts a macro on the chosen track, or makes a clip from the chords of the section. */
const macro = computed(() => (standard.value ? MACROS.find((m) => m.name === standard.value) : chosen.value?.node.kind === "macro" ? { name: chosen.value.name, text: `${chosen.value.name}()`, from: chosen.value.node.parameters[0]?.type?.name.text === "Chords" ? "chords" as const : "notes" as const } : undefined));
async function apply() {
  const m = macro.value!, track = desk.channel, { section } = desk;
  if (m.from === "notes") { await desk.edit((s, f) => applyMacro(s, channelOf(f, track) as A.Track, m.text), said("macroAdded", { name: m.name })); return; }
  if (partIn(sectionOf(desk.file, section), track)) { session.say("error", "definitions.taken", { section, track }); return; }
  await desk.edit((s, f) => setClip(s, f, section, track, ` = chords |> ${m.text}`), said("clipFrom", { from: m.name }));
}
async function openModule(name: string) { const row = known.value.find((m) => m.name === name); if (row) await actions.openModule(row.id); }
const example = (sort: string, name: string) => ({ value: `gain: $${name}`, notes: `{ $${name} | $${name}*2 | }`, drums: `{ $${name} | }`, chords: `chords { $${name} }`, effects: `effects { $${name} }`, function: `$${name}(0.5)`, curve: `Lead.gain { $${name} }`, macro: `|> ${name}()`, device: `sound: $${name}`, lyrics: `Lead.lyrics { $${name} }` } as Record<string, string>)[sort] ?? `$${name}`;
</script>

<template>
  <div class="defs">
    <div class="dl">
      <div class="dt"><input v-model="find" type="search" :placeholder="t('definitions.find')" :aria-label="t('definitions.find')" /><button type="button" class="go" :disabled="!files.open.song && files.open.sample === null" @click="makeMenu($event.currentTarget as HTMLElement)">＋ {{ t("definitions.make") }}</button></div>
      <template v-for="g in groups" :key="g.key"><template v-if="g.rows.length || g.key === 'lets' || g.key === 'macros'"><h3>{{ t(`definitions.${g.key}`) }}</h3>
        <button v-for="r in g.rows" :key="r.key" type="button" class="dr" :aria-pressed="isOn(r)" @click="pick(r)"><b>{{ r.name }}</b><span class="k">{{ r.sort }}</span><code>{{ r.body }}</code><span :class="r.uses ? 'n' : 'n zero'">{{ r.uses ? t("definitions.uses", { n: r.uses }) : t("definitions.unused") }}</span></button>
        <p v-if="!g.rows.length" class="dim">{{ t(find ? "explorer.nothing" : g.key === 'lets' ? 'definitions.noLets' : 'definitions.noMacros') }}</p></template></template>
    </div>
    <div class="dd">
      <template v-if="chosen"><header><h2>{{ chosen.sort === "macro" ? "" : "$" }}{{ chosen.name }}</h2><span class="k">{{ t(`sorts.${chosen.sort}`) }}</span><span class="sp" /><button type="button" @click="rename(chosen)">{{ t("menu.rename") }}</button><button v-if="!chosen.section" type="button" @click="share(chosen, $event.currentTarget as HTMLElement)">{{ t("modules.share") }}</button><button type="button" :disabled="uses.length > 0" :title="uses.length ? t('definitions.used') : ''" @click="drop(chosen)">{{ t("fragment.remove") }}</button></header>
        <FragmentEditor :key="keyOf(chosen)" :at="chosen.node" :label="t('definitions.body', { name: chosen.name })" :source="desk.source" :said="said('definitionChanged', { name: chosen.name, n: uses.length })" /><p class="dim">{{ t("definitions.example") }} <code>{{ example(chosen.sort, chosen.name) }}</code></p></template>
      <template v-else-if="outside"><header><h2>{{ outside.d.sort === "macro" ? "" : "$" }}{{ outside.d.name }}</h2><span class="k">{{ outside.module }}</span><span class="sp" /><button type="button" class="go" @click="openModule(outside.module)">{{ t("modules.openToEdit") }}</button></header><pre>{{ textOf(outside.text, outside.d.node) }}</pre></template>
      <template v-else-if="standard"><header><h2>{{ standard }}</h2><span class="k">{{ t("definitions.standard") }}</span></header><p>{{ te(`macros.${standard}`) ? t(`macros.${standard}`) : "" }}</p><ul class="plain"><li v-for="p in STANDARD[standard]?.parameters" :key="p.name"><code>{{ p.name }}</code> {{ wordFor('arguments', p.name) }} <span class="dim">{{ Array.isArray(p.type) ? p.type.join(" / ") : "" }}</span></li></ul></template>
      <p v-else class="empty">{{ t("definitions.none") }}</p>
      <div v-if="macro && desk.tracks.includes(desk.channel)" class="da"><button type="button" class="go" @click="apply">{{ t(macro.from === "notes" ? "definitions.apply" : "definitions.chordClip", { track: desk.channel, section: desk.section }) }}</button></div>
      <template v-if="uses.length"><h3>{{ t("definitions.where") }}</h3><button v-for="u in uses" :key="u.from" type="button" class="use" @click="go(u)"><span>{{ whereOf(u) }}</span><small class="dim">{{ t("problems.line", { line: lineOf(u.from) }) }}</small></button></template>
    </div>
  </div>
</template>
