// Memory layout, instantiation and checks shared by the Node and browser runs.
export const MB = 1 << 20;
export const CTL = 1 * MB, OOB = 2 * MB, INST = 4 * MB, PLUGIN = 5 * MB, STACKS = 6 * MB, FRAMES = 128;
const FAR_PLUGIN = 1 * MB, FAR_IN = 256 * 1024, FAR_OUT = 260 * 1024, FAR_INST = 264 * 1024, FAR_STACK = 128 * 1024;
const PAGES = { initial: 128, maximum: 1024, shared: true };
/** Exports of the gate modules. */
type Exports = Record<string, any>;

const global = (value, mutable) => new WebAssembly.Global({ value: "i32", mutable }, value);

/** Instantiates host, plugin and relays for one thread. Every import is a memory, table, global or wasm export. */
export function instantiate(modules, setup, thread) {
  const stack = STACKS + (thread + 1) * 128 * 1024;
  const host = new WebAssembly.Instance(modules.host, { env: { memory: setup.memory } }).exports as Exports;
  host.__stack_pointer.value = stack;
  const table = host.__indirect_function_table;
  const plugin = (memory, tbl, base, sp) => {
    const tableBase = tbl.grow(8);
    const e = new WebAssembly.Instance(modules.plugin, { env: { memory, __indirect_function_table: tbl, __memory_base: global(base, false), __table_base: global(tableBase, false), __stack_pointer: sp } }).exports as Exports;
    e.__wasm_apply_data_relocs?.();
    e.__wasm_call_ctors?.();
    return e;
  };
  const slots = [];
  const add = (f) => { const i = table.grow(1); table.set(i, f); return i; };
  const shared = plugin(setup.memory, table, PLUGIN, host.__stack_pointer);
  setup.nodes.forEach((node) => {
    if (node.mode === "shared") return slots.push({ process: add(shared[node.fn]), store: 0, pull: 0 });
    const own = plugin(node.memory, new WebAssembly.Table({ element: "anyfunc", initial: 1 }), FAR_PLUGIN, global(FAR_STACK + thread * 16 * 1024, true));
    const relay = new WebAssembly.Instance(modules.relay, { env: { memory: node.memory }, engine: { engine_store8: host.engine_store8 } }).exports as Exports;
    slots.push({ process: add(own[node.fn]), store: add(relay.relay_store8), pull: add(relay.relay_pull) });
  });
  return { host, slots };
}

/** modes: per node "shared" | "isolated"; bad: index of a node that writes out of range and traps. */
export function prepare(modules, { modes, bad = -1, total, lead }: { modes: string[]; bad?: number; total: number; lead: number }) {
  const memory = new WebAssembly.Memory(PAGES);
  const nodes = modes.map((mode, i) => ({ mode, fn: i === bad ? "gate_misbehave" : "gate_process", memory: mode === "isolated" ? new WebAssembly.Memory(PAGES) : null }));
  const setup = { memory, nodes };
  const main = instantiate(modules, setup, 0);
  const u = new Uint32Array(memory.buffer);
  u[(CTL >> 2) + 2] = lead;
  u[(CTL >> 2) + 3] = total;
  main.slots.forEach((s, i) => {
    const n = (CTL + main.host.node_offset(i)) >> 2, far = nodes[i].mode === "isolated";
    u.set([s.process, s.store, s.pull, far ? FAR_INST : INST + i * 256, FAR_IN, FAR_OUT], n + 2);
  });
  u.fill(0x5A5A5A5A, OOB >> 2, (OOB + MB) >> 2);
  return { setup, main, u };
}

export const guardIntact = (memory) => new Uint32Array(memory.buffer, OOB, MB / 4).every((v) => v === 0x5A5A5A5A);
export const hash = (h, floats) => { const b = new Uint32Array(floats.buffer, floats.byteOffset, floats.length); for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 16777619) >>> 0; return h; };

export function threadMain({ modules, setup, thread }) {
  const { host } = instantiate(modules, setup, thread);
  const traps = [];
  let ran = 0;
  for (;;) {
    try { ran += host.worker_run(CTL); break; }
    catch (e) {
      host.__stack_pointer.value = STACKS + (thread + 1) * 128 * 1024;
      traps.push({ node: host.recover(CTL), message: String(e.message) });
      if (traps.length > 8) break;
    }
  }
  return { ran, traps };
}

/** Renders offline: this thread drains the ring while workers fill it. Returns the PCM hash. */
export async function offline(modules, spawn, { workers, leads = [8], ...options }: { workers: number; leads?: number[]; modes: string[]; bad?: number; total: number }) {
  const { setup, main, u } = prepare(modules, { lead: leads[0], ...options });
  const running = Array.from({ length: workers }, (_, i) => spawn({ modules, setup, thread: i + 1 }));
  const pcm = new Float32Array(setup.memory.buffer);
  let h = 2166136261, energy = 0, block = 0, idle = 0;
  const started = performance.now();
  while (block < options.total) {
    const before = u[(CTL >> 2) + 1];
    const p = main.host.sink_pull(CTL) >> 2;
    if (Atomics.load(u, (CTL >> 2) + 1) === before) {
      if (performance.now() - started > 20000) throw new Error(`stalled at block ${block}`);
      await new Promise<void>((r) => (++idle % 50 ? queueMicrotask(r) : setTimeout(r)));
      continue;
    }
    const out = pcm.subarray(p, p + FRAMES);
    h = hash(h, out); for (const v of out) energy += v * v;
    block++;
    u[(CTL >> 2) + 2] = leads[Math.floor(block / 64) % leads.length];
  }
  const threads = await Promise.all(running);
  return { hash: h, energy, ms: performance.now() - started, threads, memory: setup.memory };
}

export function importReport(modules) {
  const known = new Set(["env.memory:memory", "env.__indirect_function_table:table", "env.__memory_base:global", "env.__table_base:global", "env.__stack_pointer:global", "engine.engine_store8:function"]);
  return Object.entries(modules).flatMap(([n, m]) => WebAssembly.Module.imports(m).map((i) => `${i.module}.${i.name}:${i.kind}`).filter((i) => !known.has(i)).map((i) => `${n}: ${i}`));
}

export async function runChecks(modules, spawn) {
  const results = [], check = (name, pass, detail = "") => results.push({ name, pass: !!pass, detail: String(detail) });
  const total = 3000, S = Array(6).fill("shared"), I = Array(6).fill("isolated"), M = S.map((_, i) => (i % 2 ? "isolated" : "shared"));
  check("only memory, table, global and wasm-to-wasm imports", !importReport(modules).length, importReport(modules).join(", "));
  const base = await offline(modules, spawn, { workers: 1, modes: S, total });
  check("shared, 1 worker renders signal", base.energy > 1, `hash ${base.hash.toString(16)}, ${base.ms.toFixed(0)} ms`);
  const same = async (name: string, o: { workers: number; leads?: number[]; modes?: string[] }) => { const r = await offline(modules, spawn, { total, modes: S, ...o }); check(name, r.hash === base.hash, `hash ${r.hash.toString(16)}, blocks per worker ${r.threads.map((t) => t.ran).join("/")}, ${r.ms.toFixed(0)} ms`); };
  await same("shared, 2 workers identical", { workers: 2 });
  await same("shared, 4 workers identical", { workers: 4 });
  await same("isolated, 1 worker identical", { workers: 1, modes: I });
  await same("isolated, 4 workers identical", { workers: 4, modes: I });
  await same("mixed modes, 4 workers identical", { workers: 4, modes: M });
  await same("changing look-ahead identical", { workers: 4, leads: [96, 8, 15, 2] });
  const bad = await offline(modules, spawn, { workers: 2, modes: I, bad: 5, total: 200 });
  check("isolated fault: engine memory untouched, render completes", guardIntact(bad.memory) && bad.threads.flatMap((t) => t.traps).length === 1 && bad.energy === 0, JSON.stringify(bad.threads.flatMap((t) => t.traps)));
  const harm = await offline(modules, spawn, { workers: 2, modes: S, bad: 5, total: 200 });
  check("control: shared fault does reach engine memory", !guardIntact(harm.memory));
  return { results, base };
}
