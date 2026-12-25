// The audio thread: takes finished blocks from the engine. Runs no plugin and never waits.
class Sink extends AudioWorkletProcessor {
  constructor({ processorOptions: { module, memory, stack, engine } }) {
    super();
    this.x = new WebAssembly.Instance(module, { env: { memory } }).exports;
    this.x.__stack_pointer.value = stack;
    this.engine = engine;
    this.memory = memory;
    // The answer tells that this thread does not touch the memory again.
    this.port.onmessage = () => { this.ended = true; this.port.postMessage(null); };
  }
  process(_, [[left, right]]) {
    if (this.ended) return false;
    const p = this.x.engine_pull(this.engine) >>> 0;
    if (!p) return true;
    // The block always lies at the same address.
    this.block ??= new Float32Array(this.memory.buffer, p, 2 * left.length);
    left.set(this.block.subarray(0, left.length));
    right.set(this.block.subarray(left.length));
    return true;
  }
}
registerProcessor("soraoto-sink", Sink);
