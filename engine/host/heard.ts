// A stand-in for the audio thread of a browser, which plays songs in real time. Plays nothing. For the tests.
// A computer of a CI service may be too slow for real time, so underruns are neither checked nor kept there.
export const CI = !!process.env.CI;

let registered: any;
/** The parts of a browser that the output needs. */
const browser = globalThis as any;
browser.AudioWorkletProcessor = class { port = { postMessage() {} }; };
browser.registerProcessor = (_: string, c: any) => { registered = c; };
browser.currentFrame = 0;
await import("./sink.ts" as string);
browser.AudioWorkletNode = class {
  port: any; song: any;
  heard: number[] = [];
  constructor(context: any, _: string, { processorOptions }: any) {
    const sink = new registered({ processorOptions }), start = performance.now();
    this.port = { postMessage: (m: any) => sink.port.onmessage({ data: m }) };
    sink.port.postMessage = (m: any) => this.port.onmessage?.({ data: m });
    let pulled = 0;
    const timer = setInterval(() => {
      for (const due = (performance.now() - start) * 0.375; pulled < due; pulled++) {
        if (context.state !== "running") continue;
        const out = [new Float32Array(128), new Float32Array(128)];
        const before = CI && this.song?.status().underruns;
        if (!sink.process([], [out], {})) { clearInterval(timer); return; }
        if (!CI || this.song?.status().underruns === before) this.heard.push(...out[0]);
      }
    }, 3);
  }
  disconnect() {}
};
/** What `Song.connect` needs. */
export const output = () => ({ sampleRate: 48000, state: "running", audioWorklet: { addModule: async () => {} }, addEventListener() {}, removeEventListener() {} }) as any;
