//! Drum machine: the drums of General MIDI, synthesized hit by hit.
#![cfg_attr(not(test), no_std)]
mod kits;
mod resonator;
mod room;
mod sounds;
mod voice;

use room::Room;
use soraoto_dsp::{math::{db_to_gain, exp2}, rng::Noise};
use soraoto_plugin_sdk::{export_plugin, include_metadata, Audio, Buffer, Change, Config, Event, Heap, Metadata, Plugin, Values};
use sounds::{Hit, FAMILIES};
use voice::{Voice, BLOCK};

include_metadata!();
export_plugin!(DrumMachine);

const OUT: u32 = 2;
/// The outputs of the families, which a song may use beside the main one.
const SPLIT: [u32; FAMILIES] = [3, 4, 5, 6, 7, 8];
const VOICES: usize = 48;
const SEED: u32 = 0x3141_5926;
/// Where the parameters are in `Values`: the kit, then the ones of each family, then the touch of the kick and the snare.
const KIT: usize = 0;
const TONE: usize = 1;
const PUNCH: usize = 2;
const ROOM: usize = 3;
const HUMANIZE: usize = 4;
const GAIN: usize = 5;
const DRIVE: usize = 6;
const CLICK: usize = 7;
const WIRES: usize = 8;
const TUNE: usize = 9;
const DECAY: usize = 15;
const LEVEL: usize = 21;
const PARAMS: usize = LEVEL + FAMILIES;

struct DrumMachine {
    sample_rate: f32,
    values: Values<PARAMS>,
    voices: Buffer<Voice>,
    noise: Noise,
    /// Of the main output, then of each family that has its own.
    rooms: [Option<Room>; 1 + FAMILIES],
}

impl DrumMachine {
    fn note_on(&mut self, id: u64, pitch: f32, velocity: f32) {
        let p = *self.values.get();
        let key = (pitch + 0.5) as i32;
        let (stopped, seconds) = sounds::stops(key);
        self.voices.iter_mut().filter(|v| v.left > 0 && stopped.contains(&(v.key as i32))).for_each(|v| v.choke(seconds));
        // Takes the first free voice, or the oldest one.
        let oldest = (0..VOICES).fold(0, |a, b| if self.voices[b].age > self.voices[a].age { b } else { a });
        let slot = self.voices.iter().position(|v| v.left == 0).unwrap_or(oldest);
        let noise = &mut self.noise;
        let (family, human, velocity) = (sounds::family(key), p[HUMANIZE], velocity.clamp(0.0, 1.0));
        let kit = &kits::ALL[(p[KIT] as usize).min(kits::KITS - 1)];
        let hit = Hit {
            kit, tone: p[TONE], punch: p[PUNCH], click: p[CLICK], wires: p[WIRES], velocity, human,
            tune: exp2(p[TUNE + family] / 12.0) * (1.0 + 0.04 * human * noise.next()),
            decay: p[DECAY + family] * (1.0 + 0.2 * human * noise.next()),
        };
        // The voice is written where it stays, as it is too large for the stack of a small host.
        let v = &mut self.voices[slot];
        v.begin(id, key as u8, family as u8, velocity, noise.0, self.sample_rate);
        sounds::strike(v, key, &hit, noise);
        v.volume_of_kit = kit.levels[family] * sounds::level(key) * (1.0 + 0.12 * human * noise.next());
        v.lean((noise.next() * human * 0.28).clamp(-0.18, 0.18));
    }
}

impl Plugin for DrumMachine {
    const METADATA: &'static Metadata = &METADATA;

    fn heap_bytes(config: &Config) -> usize {
        Heap::bytes::<Voice>(VOICES) + (1 + SPLIT.iter().filter(|b| config.has_bus(**b)).count()) * Room::heap_bytes(config.sample_rate)
    }

    fn new(config: &Config, heap: &mut Heap) -> Self {
        let voices = heap.take(VOICES);
        let rooms = core::array::from_fn(|i| (i == 0 || config.has_bus(SPLIT[i - 1])).then(|| Room::new(config.sample_rate, heap)));
        Self { sample_rate: config.sample_rate, values: Values::default(), voices, noise: Noise(SEED), rooms }
    }

    fn set_param(&mut self, index: usize, change: Change) {
        self.values.set(index, change);
    }

    /// A drum rings until its end, so a note-off changes nothing.
    fn event(&mut self, event: Event) {
        match event {
            Event::NoteOn { id, pitch, velocity, .. } => self.note_on(id, pitch, velocity),
            Event::Expression { id, expression: 4, value } => {
                self.voices.iter_mut().filter(|v| v.left > 0 && v.id == id).for_each(|v| v.volume = (value as f32).clamp(0.0, 1.0));
            }
            _ => {}
        }
    }

    fn process(&mut self, audio: &mut Audio) {
        let frames = audio.frames();
        let [main, a, b, c, d, e, f] = audio.stereo_outputs([OUT, SPLIT[0], SPLIT[1], SPLIT[2], SPLIT[3], SPLIT[4], SPLIT[5]]);
        let mut outputs = [main, a, b, c, d, e, f];
        // A family that the song does not split is part of the main output.
        let split: [bool; FAMILIES] = core::array::from_fn(|i| self.rooms[1 + i].is_some());
        let target = |v: &Voice| if split[v.family as usize] { 1 + v.family as usize } else { 0 };
        let mut playing = [0u8; VOICES];
        let mut count = 0;
        for (i, _) in self.voices.iter().enumerate().filter(|(_, v)| v.left > 0) {
            playing[count] = i as u8;
            count += 1;
        }
        let playing = &playing[..count];
        for i in playing {
            if let Some(room) = &mut self.rooms[target(&self.voices[*i as usize])] {
                room.feed();
            }
        }
        let places: [u8; VOICES] = core::array::from_fn(|i| target(&self.voices[i]) as u8);
        let (voices, rooms) = (&mut self.voices, &mut self.rooms);
        self.values.each(frames, |range, p| {
            let loud = 0.46 + 0.34 * p[PUNCH];
            let levels: [f32; FAMILIES] = core::array::from_fn(|i| if p[LEVEL + i] <= -48.0 { 0.0 } else { db_to_gain(p[LEVEL + i]) * loud });
            // Drive raises what is soft and holds what is loud, so the beat gets denser at about the same height.
            let push = 1.0 + 7.0 * p[DRIVE] * p[DRIVE];
            let hold = 0.42 + 2.2 * (push - 1.0);
            let soft = |x: f32| x * push / (1.0 + hold * x.abs());
            for (n, (output, room)) in outputs.iter_mut().zip(rooms.iter_mut()).enumerate() {
                let (Some([left, right]), Some(room)) = (output, room) else { continue };
                let wet = !room.silent();
                let mut start = range.start;
                while start < range.end {
                    let end = (start + BLOCK).min(range.end);
                    let (l, r) = (&mut left[start..end], &mut right[start..end]);
                    (l.fill(0.0), r.fill(0.0));
                    for i in playing.iter().filter(|i| places[**i as usize] as usize == n) {
                        let v = &mut voices[*i as usize];
                        v.add([&mut *l, &mut *r], levels[v.family as usize]);
                    }
                    for (l, r) in l.iter_mut().zip(r) {
                        let [a, b] = if wet { room.next([*l, *r]) } else { [0.0; 2] };
                        *l = soft((*l + a * p[ROOM]) * p[GAIN]);
                        *r = soft((*r + b * p[ROOM]) * p[GAIN]);
                    }
                    start = end;
                }
            }
        });
        rooms.iter_mut().flatten().for_each(|r| r.rest(frames));
    }

    /// Restarts the noise as well, so that every playback from the start sounds the same.
    fn reset(&mut self) {
        self.voices.iter_mut().for_each(|v| v.left = 0);
        self.noise = Noise(SEED);
        self.rooms.iter_mut().flatten().for_each(Room::clear);
    }

    fn can_sleep(&self) -> bool {
        self.rooms.iter().flatten().all(Room::silent) && self.voices.iter().all(|v| v.left == 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soraoto_plugin_sdk::testing::{Rig, Stereo};

    const RATE: f32 = 48000.0;
    const KEYS: [f32; 9] = [36.0, 38.0, 39.0, 42.0, 46.0, 45.0, 51.0, 49.0, 37.0];

    const KEYS_OF_FAMILIES: [f32; FAMILIES] = [36.0, 38.0, 46.0, 45.0, 49.0, 63.0];

    fn hit(rig: &mut Rig<DrumMachine>, id: u64, pitch: f32) {
        rig.plugin.event(Event::NoteOn { id, pitch, velocity: 0.8, channel: 0xffff, articulation: 0, length: 0 });
    }
    fn run(rig: &mut Rig<DrumMachine>, frames: usize) -> Stereo {
        rig.run(&[(1, &[vec![0.0; frames], vec![0.0; frames]])], OUT)
    }
    fn peak(c: &[f32]) -> f32 {
        c.iter().fold(0.0, |m, x| x.abs().max(m))
    }

    #[test]
    fn every_drum_sounds_in_every_kit_and_ends() {
        for kit in 0..kits::KITS {
            for key in 35..83 {
                let mut rig = Rig::<DrumMachine>::new(RATE).with(&[(1, kit as f32)]);
                hit(&mut rig, 1, key as f32);
                rig.plugin.event(Event::NoteOff { id: 1, velocity: 0.0 });
                let [l, r] = run(&mut rig, 9600);
                assert!(peak(&l) > 0.005 && peak(&r) > 0.005 && peak(&l) < 0.5 && peak(&r) < 0.5, "kit {kit}, key {key}: {}", peak(&l));
                let ended = (0..80).any(|_| rig.plugin.can_sleep() || run(&mut rig, 9600).iter().flatten().any(|x| !x.is_finite()));
                assert!(ended && run(&mut rig, 128).iter().flatten().all(|x| *x == 0.0), "kit {kit}, key {key}");
            }
        }
    }

    /// Share of the energy above 3 kHz, by a filter of the first order.
    fn highs(c: &[f32]) -> f32 {
        let (mut low, mut all, mut high) = (0.0, 0.0, 0.0);
        for x in c {
            low += 0.325 * (x - low);
            all += x * x;
            high += (x - low) * (x - low);
        }
        high / all
    }

    #[test]
    fn strong_hits_are_brighter() {
        for key in [36.0, 38.0, 42.0, 45.0, 49.0, 51.0] {
            let of = |velocity| {
                let mut rig = Rig::<DrumMachine>::new(RATE).with(&[(5, 0.0)]);
                rig.plugin.event(Event::NoteOn { id: 1, pitch: key, velocity, channel: 0xffff, articulation: 0, length: 0 });
                highs(&run(&mut rig, 9600)[0])
            };
            assert!(of(1.0) > 1.05 * of(0.3), "key {key}: {} {}", of(1.0), of(0.3));
        }
    }

    #[test]
    fn a_closed_hat_stops_the_open_one() {
        let energy = |second: Option<f32>| {
            let mut rig = Rig::<DrumMachine>::new(RATE).with(&[(4, 0.0), (5, 0.0)]);
            hit(&mut rig, 1, 46.0);
            run(&mut rig, 4800);
            if let Some(key) = second {
                hit(&mut rig, 2, key);
            }
            run(&mut rig, 24000)[0][14400..].iter().map(|x| x * x).sum::<f32>()
        };
        assert!(energy(Some(42.0)) < 0.02 * energy(None) && energy(Some(44.0)) < 0.02 * energy(None) && energy(Some(38.0)) > 0.8 * energy(None));
    }

    #[test]
    fn each_family_has_its_own_tune_decay_and_level() {
        for (family, key) in KEYS_OF_FAMILIES.into_iter().enumerate() {
            let play = |id: u32, value: f32, key: f32| {
                let mut rig = Rig::<DrumMachine>::new(RATE).with(&[(4, 0.0), (5, 0.0), (id, value)]);
                hit(&mut rig, 1, key);
                run(&mut rig, 48000)
            };
            let other = KEYS_OF_FAMILIES[(family + 1) % FAMILIES];
            for (id, value) in [(10, 5.0), (16, 0.4), (22, -9.0)] {
                let id = id + family as u32;
                let usual = |key| play(5, 0.0, key);
                assert!(play(id, value, key) != usual(key) && play(id, value, other) == usual(other), "family {family}, parameter {id}");
            }
            let late = |decay| play(16 + family as u32, decay, key)[0][2400..].iter().map(|x| x * x).sum::<f32>();
            assert!(late(0.4) < 0.7 * late(1.0) && late(1.0) < 0.8 * late(2.5), "family {family}: {} {} {}", late(0.4), late(1.0), late(2.5));
            assert!(peak(&play(22 + family as u32, -48.0, key)[0]) == 0.0);
        }
    }

    #[test]
    fn a_family_with_its_own_output_leaves_the_main_one() {
        const ALL: [u32; 1 + FAMILIES] = [OUT, SPLIT[0], SPLIT[1], SPLIT[2], SPLIT[3], SPLIT[4], SPLIT[5]];
        // So soft that the outputs add up, as nothing holds them.
        let play = |used: &[u32]| {
            let mut rig = Rig::<DrumMachine>::with_buses(RATE, used).with(&[(4, 0.5), (6, 0.001)]);
            KEYS_OF_FAMILIES.iter().enumerate().for_each(|(i, k)| hit(&mut rig, i as u64, *k));
            rig.run_outputs(&[(1, &[vec![0.0; 24000], vec![0.0; 24000]])], ALL)
        };
        let (whole, kick, all) = (play(&[OUT]), play(&[OUT, SPLIT[0]]), play(&ALL));
        // Nothing writes to an output that the song does not use.
        assert!(whole[1..].iter().chain(&kick[2..]).flatten().flatten().all(|x| x.is_nan()));
        assert!(all[0].iter().flatten().all(|x| *x == 0.0) && all[1] == kick[1] && all[1..].iter().all(|o| peak(&o[0]) > 1e-5));
        for used in [&kick[..2], &all[..]] {
            for side in 0..2 {
                let difference = whole[0][side].iter().enumerate().fold(0f32, |m, (i, x)| m.max((x - used.iter().map(|o| o[side][i]).sum::<f32>()).abs()));
                assert!(difference < 1e-3 * peak(&whole[0][side]), "{difference} of {}", peak(&whole[0][side]));
            }
        }
    }

    #[test]
    fn plays_the_same_again_after_a_reset() {
        let mut rig = Rig::<DrumMachine>::new(RATE);
        let play = |rig: &mut Rig<DrumMachine>| {
            KEYS.iter().enumerate().for_each(|(i, k)| hit(rig, i as u64, *k));
            run(rig, 4800)
        };
        let first = play(&mut rig);
        rig.plugin.reset();
        assert!(rig.plugin.can_sleep());
        assert!(first == play(&mut rig));
    }

    #[test]
    fn the_oldest_voice_makes_room() {
        let mut rig = Rig::<DrumMachine>::new(RATE);
        for id in 0..60 {
            hit(&mut rig, id, 49.0);
            run(&mut rig, 128);
        }
        let ids: Vec<_> = rig.plugin.voices.iter().filter(|v| v.left > 0).map(|v| v.id).collect();
        assert!(ids.len() == VOICES && (12..60).all(|id| ids.contains(&id)));
    }

    #[test]
    fn volume_expression_reaches_only_its_note() {
        let mut rig = Rig::<DrumMachine>::new(RATE).with(&[(4, 0.0), (5, 0.0)]);
        hit(&mut rig, 1, 49.0);
        rig.plugin.event(Event::Expression { id: 2, expression: 4, value: 0.0 });
        assert!(peak(&run(&mut rig, 1280)[0]) > 0.01);
        rig.plugin.event(Event::Expression { id: 1, expression: 4, value: 0.0 });
        assert!(peak(&run(&mut rig, 1280)[0][128..]) < 1e-6);
    }
}
