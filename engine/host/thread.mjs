// What every thread does: instantiate the engine and the plugins on the shared memories.
// All threads must add the same functions to the engine's table in the same order.
const global = (value, mutable = false) => new WebAssembly.Global({ value: "i32", mutable }, value);

/** Size of the static data, its alignment and the table entries of a position-independent module. */
export function dylink(module) {
  const [section] = WebAssembly.Module.customSections(module, "dylink.0");
  if (!section) throw new TypeError("not a plugin module: no dylink.0 section");
  const b = new Uint8Array(section);
  let at = 0;
  const leb = () => { let v = 0, shift = 0, x; do { x = b[at++]; v += (x & 127) * 2 ** shift; shift += 7; } while (x & 128); return v; };
  while (at < b.length) {
    const type = b[at++], size = leb(), end = at + size;
    if (type === 1) return { size: leb(), align: 2 ** leb(), table: leb() };
    at = end;
  }
  return { size: 0, align: 1, table: 0 };
}

/**
 * setup: { modules, memory, stack, plugins: [{ module, memory: Memory | null, base, stack } | null] }
 * null stands for an effect that is linked into the engine.
 * `stack` is the address of the first stack; each thread has its own `stackSize` bytes.
 */
export function instantiate(setup, thread) {
  const top = (first) => first + (thread + 1) * setup.stackSize;
  const engine = new WebAssembly.Instance(setup.modules.engine, { env: { memory: setup.memory } }).exports;
  engine.__stack_pointer.value = top(setup.stack);
  const table = engine.__indirect_function_table;
  const add = (f) => { const i = table.grow(1); table.set(i, f); return i; };
  const loaded = new Map();
  const plugins = setup.plugins.map((p) => {
    if (!p) return null;
    const own = p.memory !== null;
    let instance = own ? undefined : loaded.get(p.module);
    if (!instance) {
      const functions = own ? new WebAssembly.Table({ element: "anyfunc", initial: 1 }) : table;
      const { table: entries } = dylink(p.module);
      const sp = own ? global(top(p.stack), true) : engine.__stack_pointer;
      const env = { memory: own ? p.memory : setup.memory, __indirect_function_table: functions, __memory_base: global(p.base), __table_base: global(functions.grow(entries)), __stack_pointer: sp };
      const exports = new WebAssembly.Instance(p.module, { env }).exports;
      exports.__wasm_apply_data_relocs?.();
      exports.__wasm_call_ctors?.();
      const relay = own && new WebAssembly.Instance(setup.modules.relay, { env: { memory: p.memory }, engine: { engine_store8: engine.engine_store8 } }).exports;
      const f = (name) => add(exports[`soraoto_plugin_${name}`]);
      instance = {
        exports, sp,
        functions: [f("process"), f("stop_processing"), f("reset"), f("start_processing"), own ? add(relay.relay_store8) : 0, own ? add(relay.relay_pull) : 0],
      };
      if (!own) loaded.set(p.module, instance);
    }
    return instance;
  });
  const reset = () => {
    engine.__stack_pointer.value = top(setup.stack);
    setup.plugins.forEach((p, i) => { if (p?.memory) plugins[i].sp.value = top(p.stack); });
  };
  return { engine, plugins, reset };
}

/** Body of a worker thread. Returns when the engine stops. JavaScript runs again only after a trap. */
export function work({ setup, engine: pointer, worker }, started) {
  const { engine, reset } = instantiate(setup, worker);
  started();
  const traps = [];
  for (;;) {
    try { engine.engine_work(pointer, worker); return traps; }
    catch (e) {
      traps.push(String(e?.message ?? e));
      reset();
      if (!engine.engine_recover(pointer, worker)) return traps;
    }
  }
}
