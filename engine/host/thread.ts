// What every thread does: instantiate the engine and the plugins on the shared memories.
// All threads must add the same functions to the engine's table in the same order.
import { type Asset, type Services, assetOf, bytesAsset, hostFunctions } from "./services.ts";
import type { Begin, Calls, Change, EngineExports, Setup, Unit } from "./types.ts";

export interface Loaded { exports: Record<string, any>; at: number; stack: { sp: WebAssembly.Global; top: number } | null; functions: number[] }

const global = (value: number, mutable = false) => new WebAssembly.Global({ value: "i32", mutable }, value);

/** Size of the static data, its alignment and the table entries of a position-independent module. */
export function dylink(module: WebAssembly.Module) {
  const [section] = WebAssembly.Module.customSections(module, "dylink.0");
  if (!section) throw new TypeError("not a plugin module: no dylink.0 section");
  const b = new Uint8Array(section);
  let at = 0;
  const leb = () => { let v = 0, shift = 0, x: number; do { x = b[at++]; v += (x & 127) * 2 ** shift; shift += 7; } while (x & 128); return v; };
  while (at < b.length) {
    const type = b[at++], size = leb(), end = at + size;
    if (type === 1) return { size: leb(), align: 2 ** leb(), table: leb() };
    at = end;
  }
  return { size: 0, align: 1, table: 0 };
}

/**
 * setup: { modules, memory, stack, stackSize, units }
 * A unit is a plugin module on the memory of the engine, or one isolated plugin with its own memory:
 * { key, module, memory: Memory | null, base, stack, at }. `at` is its first entry in the engine's table.
 * `stack` is the address of the first stack; each thread has its own `stackSize` bytes.
 * `services` are for the thread that creates the plugins.
 */
export function instantiate(setup: Setup, thread: number, services?: Services) {
  const top = (first: number) => first + (thread + 1) * setup.stackSize;
  const engine = new WebAssembly.Instance(setup.modules.engine, { env: { memory: setup.memory } }).exports as unknown as EngineExports;
  engine.__stack_pointer.value = top(setup.stack);
  const table = engine.__indirect_function_table, units = new Map<number, Loaded>();
  const set = (i: number, f: unknown) => { if (i >= table.length) table.grow(i + 1 - table.length); table.set(i, f); };
  const add = ({ key, module, memory, base, stack, at }: Unit) => {
    const own = memory !== null, { table: entries } = dylink(module);
    const functions = own ? new WebAssembly.Table({ element: "anyfunc", initial: 1 + entries }) : table, first = own ? at : at + entries;
    if (first + FUNCTIONS > table.length) table.grow(first + FUNCTIONS - table.length);
    const sp = own ? global(top(stack), true) : engine.__stack_pointer;
    const env = { memory: memory ?? setup.memory, __indirect_function_table: functions, __memory_base: global(base), __table_base: global(own ? 1 : at), __stack_pointer: sp };
    const exports = new WebAssembly.Instance(module, { env, soraoto_host_v1: hostFunctions(env.memory, services) }).exports as Record<string, any>;
    exports.__wasm_apply_data_relocs?.();
    exports.__wasm_call_ctors?.();
    ["process", "stop_processing", "reset", "start_processing"].forEach((name, i) => set(first + i, exports[`soraoto_plugin_${name}`]));
    if (own) {
      const relay = new WebAssembly.Instance(setup.modules.relay, { env: { memory }, engine: { engine_store8: engine.engine_store8 } }).exports;
      set(first + 4, relay.relay_store8);
      set(first + 5, relay.relay_pull);
    }
    units.set(key, { exports, at: first, stack: own ? { sp, top: top(stack) } : null, functions: [0, 1, 2, 3, 4, 5].map((i) => (i < 4 || own ? first + i : 0)) });
  };
  /** Lets go of an isolated plugin and its memory. */
  const remove = (key: number) => {
    for (let i = 0; i < FUNCTIONS; i++) table.set(units.get(key)!.at + i, null);
    units.delete(key);
  };
  const reset = () => {
    engine.__stack_pointer.value = top(setup.stack);
    for (const { stack } of units.values()) if (stack) stack.sp.value = stack.top;
  };
  setup.units.forEach(add);
  return { engine, units, add, remove, reset };
}
/** Entries of a unit in the engine's table, besides those of a shared module itself. */
export const FUNCTIONS = 6;

/** Calls functions of one plugin one after the other, and gives the status of the last one, which is negative after a mistake. */
export async function callAll({ setup, thread, key, calls, assets: given }: Calls): Promise<[name: string, status: number]> {
  const assets = new Map<string, Asset>();
  // Node has no way to wait for a part of a Blob.
  for (const [uri, body] of given) assets.set(uri, body instanceof Blob && !("FileReaderSync" in globalThis) ? bytesAsset(new Uint8Array(await body.arrayBuffer())) : assetOf(body));
  const { exports } = instantiate(setup, thread, { asset: (uri) => assets.get(uri) }).units.get(key)!;
  let last: [string, number] = ["", 0];
  for (const [name, ...args] of calls) if ((last = [name, exports[`soraoto_plugin_${name}`](...args)])[1] < 0) break;
  return last;
}

/** Body of a worker thread. Each message `{ add, remove }` changes the plugins and lets it work again. */
export function enter({ setup, engine: pointer, worker }: Begin) {
  const thread = instantiate(setup, worker), { engine } = thread;
  return {
    change({ add, remove }: Change) { remove.forEach(thread.remove); add.forEach(thread.add); },
    /** Returns when the engine stops. JavaScript runs again only after a trap. */
    work() {
      const traps: string[] = [];
      for (;;) {
        try { engine.engine_work(pointer, worker); return traps; }
        catch (e) {
          traps.push(String((e as Error)?.message ?? e));
          thread.reset();
          if (!engine.engine_recover(pointer, worker)) return traps;
        }
      }
    },
  };
}
