// Changes sounds, effects, sends, ducking, groups and shared instruments.
import type * as A from "../../../engine/compiler/ast.ts";
import { itemOf } from "./settings.ts";
import { type Change, append, indent, insert, refuse, replace, strike, textOf } from "./text.ts";
import { type Channel, type Song, channelOf, channelsOf, nameOf, sectionsOf, walk } from "./tree.ts";

type Effects = A.Effects;
type Blocks = "effects" | "sends" | "ducks" | "outputs";
export const soundOf = (c: Channel) => { const s = itemOf(c, "sound"); return s?.kind === "setting" ? s.value : undefined; };
const blocks = (c: Channel, kind: Blocks) => (c.items as { kind: string }[]).filter((i) => i.kind === kind) as (Effects | Extract<A.MixItem, { kind: "sends" | "ducks" | "outputs" }>)[];
export const effectsOf = (c: Channel) => (blocks(c, "effects") as Effects[]).flatMap((b) => b.items);
export const sendsOf = (c: Channel) => blocks(c, "sends").flatMap((b) => b.items as (A.Send | A.Bad)[]).filter((i) => i.kind === "send");
export const ducksOf = (c: Channel) => blocks(c, "ducks").flatMap((b) => b.items as (A.Duck | A.Bad)[]).filter((i) => i.kind === "duck");
export const outputsOf = (c: Channel) => blocks(c, "outputs").flatMap((b) => b.items as (A.Output | A.Bad)[]).filter((i) => i.kind === "output");
/** Name of an effect as the song writes it, without its preset. */
export const effectName = (e: Effects["items"][number]) => (e.kind === "component" ? e.path.text : e.kind === "ref" ? `$${e.name}` : e.kind === "bad" ? "" : e.text);

export function setSound(source: string, channel: Channel, text: string): Change[] {
  const s = soundOf(channel);
  if (s) return replace(s, text);
  const at = source.indexOf("{", channel.from) + 1, rest = source.slice(at, channel.to - 1).trim(), pad = `${indent(source, channel.from)}  `;
  return rest ? insert(at, `\n${pad}sound: ${text}`) : replace({ from: at, to: channel.to - 1 }, `\n${pad}sound: ${text}\n${pad.slice(2)}`);
}
/** What an edit takes out besides what it was asked for. */
export interface Mended { changes: Change[]; gone: Gone[] }
export interface Gone { kind: "automation" | "modulation" | "output"; target: string }
/** Takes out what moves the sound of a channel or leads its outputs elsewhere and has a mistake, as its new sound has no such parameter, output or range. `shared`: the channel plays the sound of another one, and no curve of its own stays. */
export function removeUnfit(source: string, file: Song, name: string, wrong: readonly A.Span[], shared = false): Mended {
  // A track that begins with this one has its sound, too.
  const names = new Set([name]), all = channelsOf(file), out: Change[] = [];
  for (let n = 0; n < names.size;) { n = names.size; for (const c of all) if (c.kind === "track" && c.base && names.has(c.base.text)) names.add(c.name.text); }
  const within = (at: A.Span) => wrong.some((w) => w.from >= at.from && w.to <= at.to), lets: A.Let[] = [];
  walk(file.items, (n) => { if (n.kind === "let") lets.push(n as unknown as A.Let); });
  // A value may stand in a variable, and then the mistake is there.
  const unfit = (at: A.Span) => { let bad = within(at); walk(at, (n) => { if (n.kind === "ref") bad ||= lets.some((l) => l.name.text === n.name && within(l)); }); return bad; };
  const gone: Gone[] = [];
  for (const c of all) if (names.has(nameOf(c))) for (const b of c.items) {
    if (b.kind === "outputs") {
      const bad = b.items.filter((i) => i.kind === "output" && within(i));
      for (const i of bad) if (i.kind === "output") gone.push({ kind: "output", target: `${nameOf(c)}.${i.output.text}` });
      out.push(...(bad.length && bad.length === b.items.length ? strike(source, b) : bad.flatMap((i) => strike(source, i))));
    }
    if (b.kind !== "modulations") continue;
    const bad = b.items.filter((i) => i.kind === "modulation" && i.target.text.startsWith("sound.") && unfit(i));
    for (const i of bad) if (i.kind === "modulation") gone.push({ kind: "modulation", target: `${nameOf(c)}.${i.target.text}` });
    out.push(...(bad.length && bad.length === b.items.length ? strike(source, b) : bad.flatMap((i) => strike(source, i))));
  }
  for (const s of sectionsOf(file)) for (const i of s.items) {
    if (i.kind !== "automation") continue;
    const [head, next] = i.target.text.split(".");
    if (names.has(head) && (shared || next === "sound") && unfit(i)) { gone.push({ kind: "automation", target: i.target.text }); out.push(...strike(source, i)); }
  }
  return { changes: out, gone };
}
/** Puts an entry like `Reverb { mix: 0.2 }`, `Room: -6db` or `Kick: -8db { … }` after the others of its kind. */
export function addEntry(source: string, channel: Channel, kind: Blocks, text: string): Change[] {
  const block = blocks(channel, kind).at(-1), last = block?.items.at(-1);
  if (last) return insert(last.to, source.slice(block!.from, last.from).includes("\n") ? `\n${indent(source, last.from)}${text}` : `  ${text}`);
  const word = { effects: "effects", sends: "send", ducks: "duck", outputs: "outputs" }[kind], whole = kind === "effects" ? `${word} {\n  ${text}\n}` : `${word} { ${text} }`;
  return block ? replace(block, whole.replaceAll("\n", `\n${indent(source, block.from)}`)) : append(source, channel, whole);
}
/** Takes an entry out, and its block with the last one. */
export function removeEntry(source: string, channel: Channel, kind: Blocks, index: number): Change[] {
  let n = index;
  for (const b of blocks(channel, kind)) { if (n < b.items.length) return b.items.length === 1 ? strike(source, b) : strike(source, b.items[n]); n -= b.items.length; }
  return refuse("gone");
}
/** Takes an effect out with the curves that move it. */
export function removeEffect(source: string, file: Song, name: string, index: number): Change[] {
  const list = effectsOf(channelOf(file, name)), word = list[index] && effectName(list[index]).split(".")[0], out = removeEntry(source, channelOf(file, name), "effects", index);
  if (list.filter((e) => effectName(e).split(".")[0] === word).length > 1) return out;
  return [...out, ...sectionsOf(file).flatMap((s) => s.items.flatMap((i) => (i.kind === "automation" && i.target.text.startsWith(`${name}.effects.${word}.`) ? strike(source, i) : [])))];
}
/** Puts an effect in another place of the row. */
export function moveEffect(source: string, channel: Channel, from: number, to: number): Change[] {
  const list = effectsOf(channel);
  if (!list[from] || !list[to]) refuse("gone");
  const text = list.map((e) => textOf(source, e)), [one] = text.splice(from, 1);
  text.splice(to, 0, one);
  // The places stay, and what stands in them changes.
  return list.flatMap((e, i) => (textOf(source, e) === text[i] ? [] : replace(e, text[i])));
}
export function setSend(source: string, channel: Channel, bus: string, amount: string | null, pre = false): Change[] {
  const all = sendsOf(channel), n = all.findIndex((s) => s.target.text === bus), s = all[n];
  if (amount === null) return s ? removeEntry(source, channel, "sends", blocks(channel, "sends").flatMap((b) => b.items as A.Span[]).indexOf(s)) : [];
  const text = `${bus}: ${amount}${pre ? " pre" : ""}`;
  return s ? replace(s, text) : addEntry(source, channel, "sends", text);
}
/** Leads an output of the instrument into a bus or a group, or back into the main one. */
export function setOutput(source: string, channel: Channel, output: string, to: string | null): Change[] {
  const o = outputsOf(channel).find((x) => x.output.text === output);
  if (to === null) return o ? removeEntry(source, channel, "outputs", blocks(channel, "outputs").flatMap((b) => b.items as A.Span[]).indexOf(o)) : [];
  return o ? replace(o.target, to) : addEntry(source, channel, "outputs", `${output}: ${to}`);
}
export function setDuck(source: string, channel: Channel, from: string, amount: string | null): Change[] {
  const d = ducksOf(channel).find((x) => x.source.text === from);
  if (amount === null) return d ? removeEntry(source, channel, "ducks", blocks(channel, "ducks").flatMap((b) => b.items as A.Span[]).indexOf(d)) : [];
  return d ? replace(d.amount, amount) : addEntry(source, channel, "ducks", `${from}: ${amount}`);
}

/** The group around a channel. */
export function groupOf(file: Song, name: string): A.Group | undefined { return channelsOf(file).filter((c): c is A.Group => c.kind === "group").find((g) => g.items.some((i) => (i.kind === "track" || i.kind === "group") && i.name.text === name)); }
/** Moves a track into a group, into a new one, or out of all of them. */
export function setGroup(source: string, file: Song, name: string, group: string | null): Change[] {
  const node = channelOf(file, name), now = groupOf(file, name), pad = indent(source, node.from);
  if (node.kind !== "track" && node.kind !== "group") return refuse("cannot");
  if ((now?.name.text ?? null) === group) return [];
  const flat = textOf(source, node).split("\n").map((l) => (l.startsWith(pad) ? l.slice(pad.length) : l)).join("\n"), inner = flat.replaceAll("\n", "\n  ");
  const there = group === null ? undefined : channelsOf(file).find((c) => nameOf(c) === group);
  if (there && there.kind !== "group") return refuse("taken", group!);
  if (there && there.from >= node.from && there.to <= node.to) return refuse("cannot");
  if (group !== null && !there && !now) return replace(node, `group ${group} {\n  ${inner}\n}`);
  // The last track takes its group with it, unless the new place is inside of it.
  const lonely = now && now.items.filter((i) => i.kind === "track" || i.kind === "group").length === 1 && !(there && there.from >= now.from && there.to <= now.to), out = strike(source, lonely ? now : node);
  if (there) return [...out, ...append(source, there, flat)];
  const top = file.items.find((i) => i.from <= node.from && i.to >= node.to)!;
  return [...(lonely && now === top ? [{ from: now.from, to: now.to, text: "" }] : out), ...insert(top.to, `${lonely && now === top ? "" : "\n\n"}${group === null ? flat : `group ${group} {\n  ${inner}\n}`}`)];
}

const OWN = new Set(["apply", "humanize", "performance"]);
const stays = (i: A.MixItem) => (i.kind === "setting" ? OWN.has(i.name.text) : i.kind === "apply" || i.kind === "humanize");
const lines = (source: string, items: readonly A.Span[], pad = "  ") => items.map((i) => `\n${pad}${textOf(source, i)}`).join("");
/** Makes an instrument of the sound of a track, so that other tracks can play it, too. */
export function shareSound(source: string, file: Song, name: string, fresh: string): Change[] {
  const node = channelOf(file, name);
  if (node.kind !== "track" || node.base) return refuse("cannot");
  const mine = node.items.filter(stays), rest = node.items.filter((i) => !stays(i)), out: Change[] = [], pad = indent(source, node.from);
  // What moves the sound goes with it. The strength of the notes and the pedals stay with the track.
  walk(file.items.filter((i) => (i as unknown) !== node), (n) => {
    const x = n as unknown as { kind?: string; target: A.Word; source: A.Word };
    if (x.kind === "automation") { const [head, next] = x.target.text.split("."); if (head === name && ["gain", "mute", "pan", "balance", "width", "send", "sound", "effects"].includes(next)) out.push({ from: x.target.from, to: x.target.from + name.length, text: fresh }); }
    if (x.kind === "duck" && x.source.text === name) out.push(...replace(x.source, fresh));
  });
  const text = `track ${name} {\n  sound: ${fresh}${lines(source, mine)}\n}`, instrument = `instrument ${fresh} {${lines(source, rest)}\n}`, top = file.items.find((i) => i.from <= node.from && i.to >= node.to)!;
  return (top as unknown) === node ? [...out, ...replace(node, `${instrument}\n\n${text}`)] : [...out, ...insert(top.from, `${instrument}\n\n`), ...replace(node, text.replaceAll("\n", `\n${pad}`))];
}
/** Lets a track play an instrument that others play, too. */
export function useShared(source: string, file: Song, name: string, instrument: string): Change[] {
  const node = channelOf(file, name), pad = indent(source, node.from);
  if (node.kind !== "track") return refuse("cannot");
  return replace(node, `track ${name} {\n  sound: ${instrument}${lines(source, node.items.filter(stays))}\n}`.replaceAll("\n", `\n${pad}`));
}
