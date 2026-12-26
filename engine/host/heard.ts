// A stand-in for the audio thread of a browser, which plays songs in real time. Plays nothing. For the tests.
// A computer of a CI service may be too slow for real time, so underruns are neither checked nor kept there.
export const CI = !!process.env.CI;

/** How often a block was missing, as the thread itself knows it. What one thread computed comes as messages, and then the song hears of it later. */
export const missed = (sink: any, song: any): number => sink.misses ?? song?.status().underruns ?? 0;

const registered: Record<string, any> = {};
/** The parts of a browser that the output needs. */
const browser = globalThis as any;
browser.AudioWorkletProcessor = class { port = { postMessage() {} }; };
browser.registerProcessor = (name: string, c: any) => { registered[name] = c; };
browser.currentFrame = 0;
browser.sampleRate = 48000;
await import("./sink.ts" as string);
browser.AudioWorkletNode = class {
  port: any; song: any;
  heard: number[] = [];
  constructor(context: any, name: string, { processorOptions }: any) {
    const sink = new registered[name]({ processorOptions }), start = performance.now();
    this.port = { postMessage: (m: any) => sink.port.onmessage({ data: m }) };
    context.currentTime = 0;
    sink.port.postMessage = (m: any) => this.port.onmessage?.({ data: m });
    let pulled = 0;
    const timer = setInterval(() => {
      for (const due = (performance.now() - start) * 0.375; pulled < due; pulled++) {
        if (context.state !== "running") continue;
        const out = [new Float32Array(128), new Float32Array(128)];
        browser.currentFrame = pulled * 128;
        context.currentTime = (pulled + 1) * 128 / 48000;
        const before = missed(sink, this.song);
        if (!sink.process([], [out], {})) { clearInterval(timer); return; }
        if (!CI || missed(sink, this.song) <= before) this.heard.push(...out[0]);
      }
    }, 3);
  }
  disconnect() {}
};
/** The tests also run with one thread that computes everything, as on a page that cannot share memory. */
export const ALONE = process.argv.includes("--alone");
/** What `Song.connect` needs. */
export const output = () => ({ sampleRate: 48000, state: "running", audioWorklet: { addModule: async () => {} }, addEventListener() {}, removeEventListener() {} }) as any;
