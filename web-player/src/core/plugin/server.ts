// The sound server of this computer, or of another one of the user (spec §71): the connection, its instruments, and their files, which stay there.
// What it had the last time is kept, so that a song opens and can be edited without it.
import { Encoded, Float, decode, encode } from "../../../../engine/host/cbor.ts";
import { type FileOf, parameterValues, withPaths } from "../../../../engine/host/editor.ts";
import { type Consent, DO, Line, PORT, Remote, RemoteError, type RemoteFile, type RemotePlugin, STATUS, type Said, type Server, measure, moduleFor, serveRenderer } from "../../../../engine/host/remote.ts";
import { descriptorOf } from "../../../../engine/host/descriptor.ts";
import type { Descriptor } from "../../../../engine/host/types.ts";
import { LinkError, type RelayStatus, type Route, type Why, dial, keepRelay } from "../../../../engine/host/link.ts";
import { LiveNotes, type Packets, type Voicing } from "../../../../engine/host/live.ts";
import type { Unpack } from "../../../../engine/host/sound.ts";
import type { Database, Row } from "../database.ts";
import { type Bodies, type Missing, PRESETS, type Resource, type Shelf, type Told } from "./bodies.ts";
import { Computers } from "./computers.ts";
import type { Thread } from "./editor.ts";
import type { Ask, Begin } from "./editor.worker.ts";
import { type Opened, checkedServed } from "./plugins.ts";

/** An instrument of the server, as a list of plugins shows it. */
export interface Served { plugin: string; origin: "server"; form: "server"; name: string; vendor: string; version: string; kind: "instrument" | "effect"; state: RemotePlugin["state"]; reason: string | null; sha256: string }
/** How the sound of another computer comes, the best first. */
export const QUALITIES = ["exact", "opus128", "opus96"] as const;
export type Quality = (typeof QUALITIES)[number];
/** Bits per second. */
export const BITRATES: Record<Quality, number | undefined> = { exact: undefined, opus128: 128_000, opus96: 96_000 };
/** What the user chooses for each way to another computer. */
export type Way = "lan" | "internet";
export interface ServerFile extends Resource { consent: Consent | null }
/** `lost`: it is not there now, and the page tries again by itself. */
export type Mode = "off" | "connecting" | "waiting" | "on" | "lost";
/** Why there is no connection. `blocked`: this browser lets no page speak with this computer. */
export type Trouble = "absent" | "blocked" | "permission" | "refused" | "busy" | "version" | Exclude<Why, "cancelled" | "busy" | "version"> | /** The QR code has ended. */ "code" | /** Another tab uses the computer. */ "tab";
export interface ServerState {
  mode: Mode; trouble: Trouble | null; /** The number to compare, and the page of the server with the same one. */ waiting: { code: string; url: string } | null; /** The browser probably asks the user whether the page may speak with this computer. */ asking: boolean;
  port: number; auto: boolean; /** The user has allowed this page there once. */ allowed: boolean;
  server: Server | null; plugins: readonly Served[]; /** Programs that the server cannot use. */ broken: readonly { name: string; reason: string }[]; files: readonly ServerFile[]; free: number | null;
  /** Computers that this browser can reach from elsewhere. `known`: it was there once. */ computers: readonly { room: string; name: string; known: boolean }[];
  /** The computer that it uses. Null: this one. */ via: string | null; /** How sound comes from another computer. */ sound: Readonly<Record<Way, Quality>>; /** How it comes now, or came last. */ quality: Quality; /** The way to another computer. */ route: Route | null;
  /** Why the relay cannot be used, and when a connection over it ends. */ relay: string | null; relayEnds: number | null; usage: RelayStatus | null;
  /** Instruments that make sound now. */
  busy: ReadonlySet<string>; /** Files on their way to the server, by the plugin and the path. */ coming: Readonly<Record<string, number>>;
}
interface Settings extends Row { port: number; auto: boolean; keys: Record<string, string>; via: string | null; sound: Record<Way, Quality> }
interface Seen extends Row { plugins: { id: string; name: string; descriptor: Uint8Array; archive: Uint8Array; archive_sha256: string }[]; files: ServerFile[] }
/** Who may use the server. `name` is the site, and `own` is this browser. */
export interface Grant { id: string; kind: "site" | "device"; name: string; added: number; used: number; own: boolean }
interface Outside { remote(): Promise<Uint8Array>; /** A song can use other instruments than before. */ changed(): void; /** What waited for the server can go on. */ back(): void; log(what: string, values?: Record<string, unknown>): void; /** A reason that the browser gives. */ why?(): Promise<Trouble>;
  /** Reads a sound that is not exact. */ unpack?: Unpack; packets?(channels: number): Promise<Packets>;
  /** The address of the broker, and how this device is called. */ broker?: string; device?: string;
  /** Only one tab has a line to another computer. Null when another one has it. `lost`: it was taken away. */ alone?(name: string, take: boolean, lost: () => void): Promise<(() => void) | null> }

const SERVER = /^server:([A-Za-z0-9][\w.-]{0,149})$/, PART = 1 << 20, STEPS = [1, 2, 4, 8, 15, 30, 60];
/** These may go away by themselves. */
const PASSES = new Set<Trouble>(["absent", "away", "many", "broker", "broken"]);
/** The instrument of the server that a song imports. */
export const servedId = (module: string) => SERVER.exec(module)?.[1];
const SOUND: Record<Way, Quality> = { lan: "exact", internet: "opus96" };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** A file that the server has. Nobody can read it here. */
const stub = (size: number) => ({ size, type: "" }) as Blob;

export class SoundServer {
  #db: Database; #local: Bodies; #out: Outside; #line: Line | null = null; #settings: Settings = { id: "server", port: PORT, auto: true, keys: {}, via: null, sound: SOUND }; #seen: Seen = { id: "served", plugins: [], files: [] };
  #state: ServerState = { mode: "off", trouble: null, waiting: null, asking: false, port: PORT, auto: true, allowed: false, server: null, plugins: [], broken: [], files: [], free: null, computers: [], via: null, sound: SOUND, quality: "exact", route: null, relay: null, relayEnds: null, usage: null, busy: new Set(), coming: {} };
  #listeners = new Set<(s: ServerState) => void>(); #told = new Set<(what: Told) => void>(); #opened = new Map<string, Promise<{ d: Descriptor; name: string; module: WebAssembly.Module }>>();
  #timer?: ReturnType<typeof setTimeout>; #tries = 0; #stop: AbortController | null = null; #loads = 0;
  /** The user ended the work of these. It goes on when the user says so. */
  #ended = new Set<string>(); #work = new Map<string, Set<() => void>>(); #coming = new Map<string, AbortController>();
  /** What belongs to the line to another computer. */
  #far: { pc: RTCPeerConnection; room: string; stop(): void } | null = null;
  readonly shelf: Shelf;
  readonly computers: Computers;
  /** Resolves when what was kept is known. */
  readonly ready: Promise<void>;

  constructor(db: Database, local: Bodies, out: Outside) {
    [this.#db, this.#local, this.#out] = [db, local, out];
    this.shelf = this.#shelf();
    this.computers = new Computers(db);
    this.computers.listen(() => void this.#look().catch(() => {}));
    this.ready = this.#load().catch(() => {});
  }
  get state() { return this.#state; }
  listen(f: (s: ServerState) => void) { this.#listeners.add(f); return () => { this.#listeners.delete(f); }; }
  #set(change: Partial<ServerState>) { this.#state = { ...this.#state, ...change }; this.#listeners.forEach((f) => f(this.#state)); }

  async #load() {
    const [settings, seen] = await Promise.all([this.#db.get<Settings>("settings", "server"), this.#db.get<Seen>("settings", "served")]);
    if (settings) this.#settings = { ...this.#settings, ...settings };
    if (seen && !this.#line) { this.#seen = seen; this.#set({ files: seen.files, plugins: seen.plugins.flatMap((p) => this.#row(p, "ready", null) ?? []) }); }
    await this.#look();
  }
  async #look() { this.#set({ computers: (await this.computers.all()).map(({ room, name, grant }) => ({ room, name, known: !!grant })) }); this.#show(); }
  #show() { const { port, auto, keys, via, sound } = this.#settings; this.#set({ port, auto, via, sound, allowed: via ? this.#state.computers.some((c) => c.room === via && c.known) : !!keys[port] }); }
  async #keep(change: Partial<Settings>) { this.#settings = { ...this.#settings, ...change }; this.#show(); await this.#db.put("settings", this.#settings).catch((e) => this.#out.log("server.settings", { reason: message(e) })); }
  #row(p: Pick<RemotePlugin, "name" | "descriptor" | "archive_sha256">, state: Served["state"], reason: string | null): Served | undefined {
    try { const d = checkedServed(decode(p.descriptor)) as Descriptor & { vendor: string; version: string; kinds: Served["kind"][] }; return { plugin: d.id, origin: "server", form: "server", name: d.name, vendor: d.vendor, version: d.version, kind: d.kinds[0], state, reason, sha256: p.archive_sha256 }; }
    catch (e) { this.#out.log("server.plugin", { plugin: p.name, reason: message(e) }); }
  }

  // The connection

  /** When the page opens: only a server that the user has allowed. */
  async start() { await this.ready; if (this.#settings.auto && this.#state.allowed) void this.#open(false); }
  /** By a click. Only this may ask the server for a permission. */
  async connect(port = this.#settings.port) {
    await this.ready;
    if (port !== this.#settings.port || this.#settings.via) await this.#keep({ port, via: null });
    this.#tries = 0;
    await this.#open(true);
  }
  /** The one that was used the last time. */
  async again() { const { via } = this.#settings; await (via ? this.reach(via) : this.connect()); }
  /** Another computer. With the secret of a QR code, this browser is a new device there. */
  async reach(room: string, secret?: Uint8Array) {
    await this.ready;
    this.#tries = 0;
    await this.#open(true, { room, secret });
  }
  /** Only here. The computer still knows this browser until somebody revokes it there. */
  async forget(room: string) { if (this.#settings.via === room) { await this.disconnect(); await this.#keep({ via: null }); } await this.computers.forget(room); }
  /** Counts for the sound that is asked for from now on. */
  async setSound(way: Way, quality: Quality) { await this.#keep({ sound: { ...this.#settings.sound, [way]: quality } }); this.#tune(); }
  /** Asks the server which way the line takes, as only it knows both ends (spec §71.9). */
  async #way(line = this.#line) {
    if (!line || !this.#far) return;
    const answer = await line.ask(DO.ROUTE).catch(() => null) as { route: Route | null } | null;
    if (this.#line !== line) return;
    this.#set({ route: answer?.route ?? null });
    this.#tune();
  }
  /** Finds how sound comes now. Songs ask for the rest of their sound that way. */
  #tune() {
    if (!this.#line) return;
    const quality = this.#far && this.#line.small && this.#out.unpack ? this.#state.sound[this.#state.route === "lan" ? "lan" : "internet"] : "exact";
    if (quality === this.#state.quality) return;
    this.#set({ quality });
    this.#out.changed();
  }
  /** How much of the relay the server has used. It asks the broker, so nobody does this without a reason. */
  async lookRelay() { const line = this.#now(), usage = await line.ask(DO.RELAY_STATUS) as RelayStatus; if (this.#line === line) this.#set({ usage }); }
  async disconnect() { this.#halt(); this.#set({ mode: "off", trouble: null, waiting: null, asking: false, server: null }); }
  /** Tries at once, when it may have come back. */
  look() {
    if (this.#state.mode === "lost" && !this.#state.asking) void this.#open(false);
    // A phone that slept, or that is in another network now, does not hear that its line is gone.
    else if (this.#far && this.#state.mode === "on") { if (this.#far.pc.connectionState === "connected") { this.#line?.look(); void this.#way(); } else this.#line?.end("the network has changed"); }
  }
  async setAuto(auto: boolean) { await this.#keep({ auto }); }
  #halt() {
    clearTimeout(this.#timer);
    this.#stop?.abort();
    this.#stop = null;
    const line = this.#line;
    this.#line = null;
    if (line) { this.#count(line); line.end(); }
    this.#leave();
  }
  #leave() { this.#far?.stop(); this.#far = null; this.#set({ route: null, relay: null, relayEnds: null, usage: null }); }
  async #open(asked: boolean, to?: { room: string; secret?: Uint8Array }) {
    this.#halt();
    const stop = this.#stop = new AbortController(), { signal } = stop;
    if (asked) this.#set({ mode: "connecting", trouble: null, waiting: null, asking: false });
    // Another tab may have got the key.
    const kept = await this.#db.get<Settings>("settings", "server").catch(() => undefined);
    if (signal.aborted) return;
    if (kept) this.#settings = { ...this.#settings, ...kept, port: this.#settings.port, via: this.#settings.via };
    if (to) this.#settings = { ...this.#settings, via: to.room };
    this.#show();
    const { port, keys, via } = this.#settings, key = keys[port], said = { files: (p: string) => void this.#files(p).catch(() => {}), plugins: () => void this.#list().catch(() => {}), ended: (reason: string) => this.#lost(reason), alive: () => void this.#way() };
    if (via) { await this.#reach(via, to?.secret, asked, signal, said); return; }
    try {
      const line = await Line.open(`ws://127.0.0.1:${port}/v1`, { ...(key && { key }), ...((asked || this.#asked) && { waiting: (code, url) => this.#set({ mode: "waiting", waiting: { code, url: ours(url, port) } }) }), asks: () => this.#set({ asking: true }), signal, said });
      if (signal.aborted) { line.end(); return; }
      this.#set({ asking: false });
      this.#line = line;
      this.#tries = 0;
      this.#asked = false;
      await this.#keep({ keys: { ...this.#settings.keys, [port]: line.server.key ?? key! } });
      await this.#ready(line);
    } catch (e) {
      if (signal.aborted) return;
      this.#set({ asking: false });
      const { status } = e as RemoteError;
      if (this.#line) { this.#lost(message(e)); return; }
      const trouble: Trouble = status === STATUS.cancelled ? "refused" : status === STATUS.badState ? "busy" : status === STATUS.unsupported ? "version" : await this.#out.why?.().catch(() => undefined) ?? "absent";
      if (signal.aborted) return;
      if (trouble === "absent") { this.#asked ||= asked; this.#set({ mode: "lost", trouble, waiting: null }); this.#again(); return; }
      // It no longer knows this page. Only the user can ask again.
      if (trouble === "refused" && key) { const { [port]: _, ...rest } = this.#settings.keys; await this.#keep({ keys: rest }); }
      this.#set({ mode: "off", trouble, waiting: null });
    }
  }
  async #ready(line: Line) {
    this.#set({ waiting: null, trouble: null, server: line.server });
    await this.#way(line);
    this.#tune();
    await this.#list();
    if (this.#line !== line) return;
    this.#set({ mode: "on" });
    this.#out.back();
  }
  async #reach(room: string, secret: Uint8Array | undefined, asked: boolean, signal: AbortSignal, said: Said) {
    let free: (() => void) | null = null, line: Line | undefined;
    const name = this.#out.device ?? "Web Player";
    try {
      const was = await this.computers.get(room), failed = (why: Trouble) => { this.#set({ mode: "off", trouble: why, waiting: null }); };
      if (!was && !secret) { failed("unknown"); return; }
      free = await this.#out.alone?.(room, asked, () => { if (this.#far?.room === room) { this.#halt(); this.#set({ mode: "off", trouble: "tab", server: null }); } }) ?? null;
      if (signal.aborted) { free?.(); return; }
      if (!free && this.#out.alone) { failed("tab"); return; }
      // Whoever was revoked comes in again only when the user wants it, with what another device got since.
      const ways = secret ? [{ kind: "pair" as const, key: secret }] : [...(was!.grant ? [{ kind: "device" as const, ...was!.grant }] : []), ...(asked || !was!.grant ? [{ kind: "registration" as const, key: was!.key }] : [])];
      let made;
      for (const way of ways) try { made = await dial({ broker: this.#out.broker, room, name, signal, ...way }); break; } catch (e) { if ((e as LinkError).why !== "unknown" || way === ways.at(-1)) throw e; }
      const { pc, channel, relay } = made!;
      line = await Line.open(channel, { signal, said, over: () => { pc.close(); free?.(); } });
      if (signal.aborted) { line.end(); return; }
      this.#line = line;
      this.#far = { pc, room, stop: keepRelay(line, made!, (reason, ends) => { this.#set({ relay: reason, relayEnds: ends }); void this.#way(); }) };
      // Not every browser tells it.
      pc.sctp?.transport?.iceTransport?.addEventListener?.("selectedcandidatepairchange", () => void this.#way());
      pc.onconnectionstatechange = () => { if (pc.connectionState === "disconnected") line!.look(); else if (pc.connectionState === "failed") line!.end("the way is gone"); };
      this.#tries = 0;
      const { grant, registration } = line.server;
      if (registration) await this.computers.heard(registration, grant);
      // Only now the server lets this browser in, as it has kept its key.
      if (grant) try { await line.call(0, DO.CONFIRM); } catch (e) { if (!(e as RemoteError).lost || (e as RemoteError).status) await this.computers.back(room, was); throw e; }
      await this.#keep({ via: room });
      this.#set({ relay: relay.reason });
      await this.#ready(line);
      void this.lookRelay().catch(() => {});
    } catch (e) {
      if (!line) free?.();
      if (signal.aborted) return;
      if (this.#line) { const own = this.#line; this.#lost(message(e)); own.end(); return; }
      if (!(e instanceof LinkError)) { this.#set({ mode: "lost", trouble: "away" }); this.#again(); return; }
      const trouble = (e.why === "unknown" && secret ? "code" : e.why) as Trouble;
      this.#out.log("server.link", { reason: e.why, relay: e.relay });
      // A computer that did not let this browser in is not one of its own.
      if (!await this.computers.get(room)) { this.#settings = { ...this.#settings, via: null }; this.#show(); }
      this.#set({ relay: e.relay });
      // The secret of a QR code is not kept, so the user has to do that again.
      if (!secret && (PASSES.has(trouble) || trouble === "busy" || (trouble === "noWay" && !asked))) { this.#set({ mode: "lost", trouble, waiting: null }); this.#again(); }
      else this.#set({ mode: "off", trouble, waiting: null });
    }
  }
  /** The user has asked for a connection, and it did not come yet. */
  #asked = false;
  #again() { clearTimeout(this.#timer); this.#timer = setTimeout(() => void this.#open(false), STEPS[Math.min(this.#tries++, STEPS.length - 1)] * 1000); }
  #lost(reason: string) {
    if (!this.#line) return;
    this.#count(this.#line);
    const far = !!this.#far;
    this.#line = null;
    this.#leave();
    this.#out.log("server.lost", { reason });
    this.#set({ mode: "lost", trouble: far ? "away" : "absent", server: null, busy: new Set(), coming: {} });
    this.#again();
  }
  /** Bytes of the lines that ended. */
  #before = { sent: 0, received: 0 };
  #count(line: Line) { this.#before = { sent: this.#before.sent + line.sent, received: this.#before.received + line.received }; }
  /** Bytes that went to the server and came from it since the page was opened. */
  get traffic() { const { sent, received } = this.#before; return { sent: sent + (this.#line?.sent ?? 0), received: received + (this.#line?.received ?? 0) }; }
  /** Measures the line. Only the user begins this, as it costs up to `MOST_MEASURED` bytes. */
  measure(asked: Parameters<typeof measure>[1]) { return measure(this.#now(), asked); }
  #now(): Line { if (!this.#line) throw new RemoteError("the sound server is not connected", 0, true); return this.#line; }

  // What it has

  async #list() {
    const turn = ++this.#loads, line = this.#now(), { plugins } = await line.ask(DO.LIST_PLUGINS) as { plugins: RemotePlugin[] }, rows: Served[] = [], kept: Seen["plugins"] = [], files: ServerFile[] = [];
    let free: number | null = null, changed = false;
    for (const p of plugins) {
      const row = p.descriptor && this.#row(p, p.state, p.reason);
      if (!row) continue;
      const was = this.#seen.plugins.find((x) => x.id === p.id), same = was?.archive_sha256 === p.archive_sha256 && alike(was.descriptor, p.descriptor);
      changed ||= !same;
      kept.push(same ? was : { id: p.id, name: p.name, descriptor: p.descriptor, archive: await line.call(0, DO.GET_ARCHIVE, encode({ plugin: p.id })), archive_sha256: p.archive_sha256 });
      const have = await line.ask(DO.LIST_FILES, { plugin: p.id }) as { files: RemoteFile[]; free: number };
      files.push(...have.files.map((f) => resource(p.id, f)));
      free = have.free;
      rows.push(row);
    }
    if (turn !== this.#loads || this.#line !== line) return;
    changed ||= kept.length !== this.#seen.plugins.length;
    const more = JSON.stringify(files) !== JSON.stringify(this.#seen.files);
    this.#seen = { ...this.#seen, plugins: kept, files };
    this.#set({ plugins: rows, files, free, broken: plugins.filter((p) => !rows.some((r) => r.plugin === p.id)).map((p) => ({ name: p.name, reason: p.reason ?? "" })) });
    if (changed || more) await this.#db.put("settings", this.#seen).catch((e) => this.#out.log("server.settings", { reason: message(e) }));
    if (more) this.#tell();
    if (changed) { this.#opened.clear(); this.#out.changed(); }
  }
  async #files(plugin: string) {
    const have = await this.#now().ask(DO.LIST_FILES, { plugin }) as { files: RemoteFile[]; free: number }, before = this.#state.files, files = [...before.filter((f) => f.home !== `server:${plugin}`), ...have.files.map((f) => resource(plugin, f))];
    this.#seen = { ...this.#seen, files };
    this.#set({ files, free: have.free });
    await this.#db.put("settings", this.#seen).catch(() => {});
    this.#tell();
    // A song that waited for one of them sounds as it says.
    if (files.some((f) => !before.some((b) => b.sha256 === f.sha256))) this.#out.changed();
  }
  #tell() { this.#told.forEach((f) => f("resources")); this.#told.forEach((f) => f("bodies")); }
  async restart(plugin: string) { await this.#now().ask(DO.RESTART, { plugin }); await this.#list(); this.#out.back(); }
  async rescan() { await this.#now().ask(DO.RESCAN); await this.#list(); }
  async grants(): Promise<Grant[]> { return (await this.#now().ask(DO.LIST_GRANTS)).grants; }
  async revoke(id: string) { await this.#now().ask(DO.REVOKE_GRANT, { id }); }

  // Instruments

  /** An instrument for a song. It also opens from what is kept. `exact`: its sound comes as it was made, whatever the user chose. */
  async open(id: string, exact = false): Promise<Opened> {
    const { d, name, module } = await this.#made(id), quality = exact ? "exact" : this.#state.quality, named = (q: Quality) => (q === "exact" ? name : `${name} ${q}`);
    return { module, resources: new Map(), shared: true, ...(d.renderer && { renderer: { id: named(quality), also: QUALITIES.slice(0, QUALITIES.indexOf(quality)).map(named), port: async () => this.#renderer(id, d, quality) } }) };
  }
  /** What an instrument says about itself, without its program. */
  descriptor(id: string): Descriptor {
    const p = this.#seen.plugins.find((x) => x.id === id);
    if (!p) throw new Error(`The sound server has no plugin ${id}`);
    return decode(p.descriptor) as Descriptor;
  }
  async #made(id: string) {
    await this.ready;
    const p = this.#seen.plugins.find((x) => x.id === id);
    if (!p) throw new Error(this.#line ? `The sound server has no plugin ${id}` : `The plugin ${id} is in the sound server, which is not connected`);
    let made = this.#opened.get(id);
    if (!made) {
      made = (async () => {
        const d = decode(p.descriptor) as Descriptor & { version: string };
        return { d, name: `server:${id} ${d.version} ${p.archive_sha256}`, module: await WebAssembly.compile(moduleFor(await this.#out.remote(), p.descriptor, p.archive)) };
      })();
      this.#opened.set(id, made);
      made.catch(() => this.#opened.delete(id));
    }
    return made;
  }
  #renderer(id: string, d: Descriptor, quality: Quality): MessagePort {
    this.#now();
    const { port1, port2 } = new MessageChannel(), all = this.#work.get(id) ?? new Set(), bitrate = BITRATES[quality], { unpack } = this.#out;
    this.#work.set(id, all);
    let running = 0;
    const show = (by: number) => { running += by; if (running) all.add(stop); else all.delete(stop); const busy = new Set(this.#state.busy); if (all.size) busy.add(id); else busy.delete(id); if (busy.size !== this.#state.busy.size) this.#set({ busy }); };
    const { stop } = serveRenderer(port1, id, d, () => this.#now(), { began: () => show(1), ended: () => show(-1), stopped: () => (this.#ended.has(id) ? "it was stopped" : null), ...(bitrate && unpack && { small: { bitrate, unpack } }) });
    return port2;
  }
  /** An instrument that somebody plays (spec §71.7), or null for one that only makes whole phrases. */
  async live(id: string, voicing: Voicing, sampleRate: number, ears: { failed(reason: string): void; idle(): void }): Promise<LiveNotes | null> {
    const { d } = await this.#made(id);
    if (!d.renderer || !d.process_modes.includes("realtime")) return null;
    const { packets } = this.#out, small = () => { const bitrate = BITRATES[this.#state.quality]; return bitrate && packets && this.#line?.small ? { bitrate, packets } : undefined; };
    return new LiveNotes({ line: () => this.#now(), plugin: id, descriptor: d, voicing, sampleRate, small, ...ears });
  }
  /** Ends what an instrument makes now, until `resume`. */
  halt(id: string) { this.#ended.add(id); for (const stop of [...this.#work.get(id) ?? []]) stop(); }
  resume() { this.#ended.clear(); }
  /** An instance behind a screen, which looks like a thread. */
  thread(id: string): Thread { return new RemoteThread(id, () => this.#now()); }

  // Files

  /** Gets a file from where it is published. The user has agreed to its terms. */
  async download(plugin: string, slot: string, name: string) { await this.#moves(plugin, `${slot}/${name}`, (signal, progress) => this.#now().ask(DO.DOWNLOAD, { plugin, slot, name, agreed: true }, { signal, progress })); }
  cancel(plugin: string, path: string) { this.#coming.get(`${plugin} ${path}`)?.abort(); }
  async #moves(plugin: string, path: string, work: (signal: AbortSignal, progress: (share: number) => void) => Promise<unknown>) {
    const key = `${plugin} ${path}`, stop = new AbortController(), show = (share: number | null) => { const { [key]: _, ...rest } = this.#state.coming; this.#set({ coming: share === null ? rest : { ...rest, [key]: share } }); };
    if (this.#coming.has(key)) return;
    this.#coming.set(key, stop);
    show(0);
    try { await work(stop.signal, show); await this.#files(plugin); }
    catch (e) { if ((e as RemoteError).status !== STATUS.cancelled) throw e; }
    finally { this.#coming.delete(key); show(null); }
  }
  /** The files of the server with the interface of those that the browser keeps. */
  #shelf(): Shelf {
    const local = this.#local, all = async () => { await this.ready; return [...this.#state.files]; }, split = (id: string) => { const [, plugin, path] = /^server:([^/]+)\/(.*)$/.exec(id)!; return { plugin, path }; };
    const resources = async (home: string, folder: string) => (await all()).filter((r) => r.home === home && r.path.startsWith(`${folder}/`));
    const get = async (sha256: string) => {
      const f = (await all()).find((r) => r.sha256 === sha256);
      if (!f) return local.get(sha256);
      if (!f.path.startsWith(`${PRESETS}/`)) return stub(f.size);
      const body = await this.#now().call(0, DO.READ_FILE, encode(split(f.id)));
      return new Blob([body as Uint8Array<ArrayBuffer>]);
    };
    return {
      all, resources, get, need: get, put: (file) => local.put(file), fits: async () => {},
      bytes: async (sha256) => { const body = await get(sha256); if (!body?.arrayBuffer) throw new Error("the file is missing"); return new Uint8Array(await body.arrayBuffer()); },
      keep: async (home, path, file, onProgress) => {
        const plugin = home.slice(7), line = this.#now(), { size } = file;
        if (this.#state.free !== null && size > this.#state.free) throw new Error(`the server has no space for ${(size / 1e6).toFixed(0)} MB`);
        onProgress?.(0);
        await this.#moves(plugin, path, async (signal, progress) => {
          for (let offset = 0; offset < size || !offset; offset += PART) {
            await line.ask(DO.WRITE_FILE, { plugin, path, offset, size, data: new Uint8Array(await file.slice(offset, offset + PART).arrayBuffer()) }, { signal });
            const share = Math.min(1, (offset + PART) / Math.max(1, size));
            progress(share);
            onProgress?.(share);
          }
        });
        const row = this.#state.files.find((f) => f.home === home && f.path === path);
        if (!row) throw new Error(`${path} did not arrive`);
        return row;
      },
      rename: async (row, to) => { const { plugin, path } = split(row.id); await this.#now().ask(DO.RENAME_FILE, { plugin, path, to }); await this.#files(plugin); return this.#state.files.find((f) => f.home === row.home && f.path === to)!; },
      drop: async (row) => { const { plugin, path } = split(row.id); await this.#now().ask(DO.REMOVE_FILE, { plugin, path }); await this.#files(plugin); },
      missing: async (home, files = {}, slots = {}) => {
        const own = (await all()).filter((r) => r.home === home), out: Missing[] = await local.missing(home, files);
        for (const [slot, list] of Object.entries(slots)) for (const [name, sha256] of Object.entries(list)) if (!own.some((r) => r.sha256 === sha256 && r.path.startsWith(`${slot}/`))) out.push({ slot, name, sha256, ...(own.some((r) => r.path === `${slot}/${name}`) && { other: true }) });
        return out;
      },
      listen: (f) => { this.#told.add(f); return () => { this.#told.delete(f); }; },
    };
  }
}
/** The page that the user opens is always one of this computer. */
const ours = (url: string, port: number) => (/^http:\/\/127\.0\.0\.1:\d+\/allow$/.test(url) ? url : `http://127.0.0.1:${port}/allow`);
const alike = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
const resource = (plugin: string, { path, size, sha256, consent }: RemoteFile): ServerFile => ({ id: `server:${plugin}/${path}`, home: `server:${plugin}`, path, size: Number(size), sha256, changed: consent?.at ?? 0, consent });

const fileIn = ({ slot, name, size, uri }: FileOf) => ({ name, size, uri, ...(slot && { slot }) });

const OP = { SET_PARAMETER_VALUES: 9, GET_STATE: 36, SET_STATE: 37, CHECK_STATE: 38, LIST_FILES: 39, GET_FILE: 40, SET_FILE: 41, RUN_COMMAND: 42, UI_EVENTS: 43, GET_UI_OUTPUT: 44 };
/** Speaks as `editor.worker.ts` does, with an instance in the program of the instrument (spec §71.8). Bodies stay where they are. */
class RemoteThread implements Thread {
  onmessage: ((e: MessageEvent) => void) | null = null; onerror: ((e: ErrorEvent) => void) | null = null;
  #plugin: string; #line: () => Line; #made: Remote | null = null; #d!: Descriptor; #over = false; #stop: AbortController | null = null;
  constructor(plugin: string, line: () => Line) { this.#plugin = plugin; this.#line = line; }
  postMessage(m: Ask & { begin?: Begin }) { void this.#do(m).then((value) => this.#say({ id: m.id, value }), (e) => this.#say({ id: m.id, error: message(e), status: (e as RemoteError).status, broken: !!(e as RemoteError).lost })); }
  terminate() { this.#over = true; this.#stop?.abort(); this.#made?.end(); }
  cancel() { this.#stop?.abort(); }
  #say(data: object) { if (!this.#over) this.onmessage?.({ data } as MessageEvent); }

  async #do({ begin, do: what, args = [] }: Ask & { begin?: Begin }): Promise<unknown> {
    if (begin) return this.#begin(begin);
    const made = this.#made!, d = this.#d, ask = async (op: number, request: unknown) => decode(await made.control(op, request)), [a, b] = args as any[];
    switch (what) {
      case "parameters": { const values = parameterValues(d, a); if (values.length) await made.control(OP.SET_PARAMETER_VALUES, { values }); return; }
      case "file": await made.control(OP.SET_FILE, fileIn(a)); return;
      case "setState": await made.control(OP.SET_STATE, { target: a, state: new Encoded(b) }); return;
      case "state": return (await made.control(OP.GET_STATE, { target: a })).slice(7);
      case "check": return (await ask(OP.CHECK_STATE, { target: a, state: new Encoded(b) })).problems;
      case "files": return d.state_schema?.song.some((f) => f.type === "file") ? (await ask(OP.LIST_FILES, null)).files : [];
      case "body": { const parts: Uint8Array<ArrayBuffer>[] = []; for (let offset = 0; offset < a.size;) { const { data } = await ask(OP.GET_FILE, { name: a.name, offset, length: PART, ...(a.slot && { slot: a.slot }) }); if (!data.length || offset + data.length > a.size) throw new Error(`the plugin gave ${offset + data.length} of ${a.size} bytes of ${a.name}`); parts.push(data); offset += data.length; } return new Blob(parts); }
      case "shelf": return this.#events([{ canvas: null, kind: "files", time_ms: new Float(0), files: a.map(fileIn) }]);
      case "placed": return;
      case "events": await made.control(OP.UI_EVENTS, { events: new Encoded(a) }); return this.#output();
      case "run": {
        const stop = this.#stop = new AbortController();
        try { await made.control(OP.RUN_COMMAND, { id: a, arguments: new Encoded(b) }, { signal: stop.signal, progress: (share, title) => this.#say({ share, title }) }); } finally { if (this.#stop === stop) this.#stop = null; }
        return this.#output();
      }
    }
    throw new Error(`there is no ${what}`);
  }
  async #events(events: object[]) { await this.#made!.control(OP.UI_EVENTS, { events }); return this.#output(); }
  async #output() { return withPaths(this.#d, decode(await this.#made!.control(OP.GET_UI_OUTPUT, null))); }
  async #begin({ given: { sampleRate, params, state, files }, module }: Begin) {
    this.#d = descriptorOf(module);
    const made = this.#made = await Remote.make(this.#line(), this.#plugin, this.#d, files.map((f) => ({ slot: f.slot!, name: f.name, size: f.size, sha256: f.uri.slice(8) })), { sampleRate, role: "editor" });
    if (this.#over) { made.end(); return; }
    made.line.window(made.id, (sound) => this.#say({ sound }));
    for (const target of ["song", "user"] as const) if (state[target]) await made.control(OP.SET_STATE, { target, state: new Encoded(state[target]) });
    const values = parameterValues(this.#d, params);
    if (values.length) await made.control(OP.SET_PARAMETER_VALUES, { values });
  }
}
