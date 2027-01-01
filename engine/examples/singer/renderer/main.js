// The voice of Example Singer: one sine per note, brighter with more tension, and a hiss for each "s", which sounds before its note.
// Each letter before the vowels of a reading is a phoneme, and so are the vowels with all that follows.
// Some readings let the tests of a Host see what a faulty renderer does.
const wait = (ms, signal) => new Promise((resolve, reject) => { const timer = setTimeout(resolve, ms); signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }); });

/** Words that this voice has no sound for. */
const unread = (lyric) => /\p{sc=Han}/u.test(lyric?.reading ?? "");

/** Where each phoneme sounds. A consonant takes its time from what is before its note. */
function placed(notes, long) {
  const all = notes.flatMap(({ start, end, lyric, phonemes }, note) => {
    // The note of words that cannot be read is silent, and so are those that hold it.
    if (unread(lyric)) return lyric.index ? [] : [{ note, index: 0, phoneme: lyric.reading, unread: true, base_start: start, base_end: end, by: 0, after: 0 }];
    // A long word goes on without a consonant.
    const [, first, rest] = lyric?.index ? [, "", "-"] : /^([b-df-hj-np-tv-z]*)(.*)$/i.exec(lyric?.reading ?? ""), names = [...first, rest || "a"], by = (i) => phonemes.find((p) => p.index === i)?.offset ?? 0;
    return names.map((phoneme, index) => ({ note, index, phoneme, base_start: start - (names.length - 1 - index) * long, base_end: end, by: by(index), after: by(names.length) }));
  });
  // Notes that begin together do not follow each other.
  const next = all.map((p, i) => { const q = all[i + 1]; return q && (q.note === p.note || notes[q.note].start > notes[p.note].start) ? q : null; }), joined = [];
  all.forEach((p, i) => { const q = next[i]; if (!q) return; q.base_start = Math.max(q.base_start, p.base_start + 1); joined[i] = q.note === p.note || q.base_start <= p.base_end; if (joined[i]) p.base_end = q.base_start; });
  all.forEach((p, i) => { p.start = Math.max(p.base_start + p.by, i && next[i - 1] ? all[i - 1].start + 1 : -9 * 20 * long); });
  all.forEach((p, i) => { p.end = joined[i] ? next[i].start : Math.max(p.start + 1, Math.min(p.base_end + p.after, next[i]?.start ?? Infinity)); });
  return all.map(({ note, index, phoneme, start, end, base_start, base_end, unread }) => ({ note, index, phoneme, start, end, base_start, base_end, ...(unread && { unread }) }));
}

export default async function create(host) {
  const { release, hiss } = JSON.parse(new TextDecoder().decode(await host.read("renderer/voice.json")));
  return {
    async render({ sample_rate, length, notes, parameters, state, outputs }, { signal, progress }) {
      const said = (text) => notes.some((n) => n.lyric?.reading === text);
      if (said("fail")) throw new Error("this word cannot be sung");
      if (said("crash")) { setTimeout(() => { throw new Error("crashed"); }); await new Promise(() => {}); }
      if (said("hang")) await new Promise(() => {});
      if (said("spin")) for (;;);
      if (said("noise")) return { audio: [new Float32Array(length).fill(NaN)], lead: 0 };
      if (said("slow")) for (let i = 0; i < 10; i++) { progress(i / 10); await wait(60, signal); }
      let cents = 0;
      if (state?.voice) cents = new Uint8Array(await (await host.file("voices", state.voice)).slice(0, 1).arrayBuffer())[0] ?? 0;
      const tail = Math.round(release * sample_rate), long = Math.round(hiss * sample_rate), sung = placed(notes, long), lead = Math.max(0, ...sung.map((p) => -p.start)), out = new Float32Array(lead + Math.max(length, ...sung.map((p) => p.end)) + tail);
      if (said("misplaced")) sung[0].end = sung[0].start - 1;
      // A simple generator, so that the same request always gives the same sound.
      let seed = 1;
      // The hiss goes to its own output when the song has one for it.
      const apart = outputs.includes(4), hissing = apart ? new Float32Array(out.length) : out;
      for (const p of sung) if (p.phoneme === "s") for (let i = p.start; i < p.end; i++) { seed = Math.imul(seed, 48271) & 0x7fffffff; hissing[lead + i] += 0.05 * (seed / 0x40000000 - 1); }
      const tension = parameters.find((p) => p.id === 2);
      for (const [n, { pitch, velocity, curves, lyric }] of notes.entries()) {
        if (unread(lyric)) continue;
        // The last phoneme of a note is the one with a pitch.
        const { start, end } = sung.findLast((p) => p.note === n);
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
      return { audio: [out], lead, ...(apart && { outputs: said("elsewhere") ? [{ bus_id: 9, audio: [hissing] }] : [{ bus_id: 4, audio: [hissing] }] }), ...(!said("unplaced") && { phonemes: sung }) };
    },
  };
}
