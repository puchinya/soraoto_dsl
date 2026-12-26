// The voice of Example Singer: one sine per note, brighter with more tension, and a hiss before each "s".
// Some readings let the tests of a Host see what a faulty renderer does.
const wait = (ms, signal) => new Promise((resolve, reject) => { const timer = setTimeout(resolve, ms); signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }); });

export default async function create(host) {
  const { release, hiss } = JSON.parse(new TextDecoder().decode(await host.read("renderer/voice.json")));
  return {
    async render({ sample_rate, length, notes, parameters, state }, { signal, progress }) {
      const said = (text) => notes.some((n) => n.lyric?.reading === text);
      if (said("fail")) throw new Error("this word cannot be sung");
      if (said("crash")) { setTimeout(() => { throw new Error("crashed"); }); await new Promise(() => {}); }
      if (said("hang")) await new Promise(() => {});
      if (said("spin")) for (;;);
      if (said("noise")) return { audio: [new Float32Array(length).fill(NaN)], lead: 0 };
      if (said("slow")) for (let i = 0; i < 10; i++) { progress(i / 10); await wait(60, signal); }
      let cents = 0;
      if (state?.voice) cents = new Uint8Array(await (await host.file("voices", state.voice)).slice(0, 1).arrayBuffer())[0] ?? 0;
      const lead = notes[0]?.lyric?.reading.startsWith("s") ? Math.round(hiss * sample_rate) : 0, tail = Math.round(release * sample_rate), out = new Float32Array(lead + length + tail);
      // A simple generator, so that the same request always gives the same sound.
      let seed = 1;
      for (let i = 0; i < lead; i++) { seed = Math.imul(seed, 48271) & 0x7fffffff; out[i] = 0.05 * (seed / 0x40000000 - 1); }
      const tension = parameters.find((p) => p.id === 2);
      for (const { start, end, pitch, velocity, curves } of notes) {
        const bends = curves.find((c) => c.expression === 1)?.points ?? [];
        let phase = 0, bend = 0, next = 0;
        for (let i = start; i < end + tail; i++) {
          while (next < bends.length && bends[next][0] <= i) bend = bends[next++][1];
          phase += 440 * 2 ** ((pitch + bend + cents / 100 - 69) / 12) / sample_rate;
          const bright = tension.values[Math.min(tension.values.length - 1, Math.floor((i / sample_rate) * tension.control_hz))], u = Math.min(1, (i - start) / tail, (end + tail - i) / tail), a = 2 * Math.PI * (phase % 1);
          out[lead + i] += 0.2 * velocity * u * (Math.sin(a) + 0.5 * bright * Math.sin(2 * a));
        }
      }
      progress(1);
      return { audio: [out], lead };
    },
  };
}
