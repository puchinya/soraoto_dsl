//! Turns the notes of every track that plays one instrument into its event stream (spec §29.7, §42.14).
use crate::{
    curve::Curve,
    plan::{Lyric, Plan, Track},
    time::TimeMap,
};
use alloc::{string::String, vec::Vec};
use soraoto_plugin_abi::abi::{event_kind, SoraotoRealtimeEventV1 as Event};

const PITCH: u32 = 1;

#[derive(PartialEq)]
struct Note {
    at: i64,
    end: i64,
    pitch: f64,
    velocity: f32,
    channel: u16,
    /// Position in `Score::tracks`.
    track: u16,
    articulation: u32,
    /// Range in `Score::expressions`.
    expressions: (u32, u32),
    /// Position in `Score::lyrics`.
    lyric: Option<u32>,
}

#[derive(Copy, Clone)]
struct Expression {
    at: i64,
    id: u32,
    value: f64,
}

/// Everything an instrument plays, in project samples. Tracks are in byte order of their IDs.
pub struct Score {
    notes: Vec<Note>,
    expressions: Vec<Expression>,
    lyrics: Vec<Lyric>,
    /// Index in the plan and pitch bend of each track.
    tracks: Vec<(usize, Curve)>,
    ids: Vec<String>,
    merge: bool,
    bus: u32,
    /// Most notes that overlap.
    polyphony: usize,
    /// Most events that can fall on one sample.
    burst: usize,
    /// Most bytes of words that can fall on one sample.
    words: usize,
}

/// Note that is sounding, or due to be struck when `struck` is false.
#[derive(Copy, Clone)]
struct Active {
    note: u32,
    id: u64,
    start: i64,
    end: i64,
    velocity: f32,
    struck: bool,
    next_expression: u32,
    /// Authored pitch offset, and the sum with the track's bend that was sent last.
    offset: f64,
    sent: f64,
    next_bend: i64,
}

/// Position of one instrument in its score.
pub struct Player {
    next: usize,
    active: Vec<Active>,
    /// Counts loops, so that a note gets a new ID each time.
    pass: u32,
}

fn bytes(l: &Lyric) -> usize {
    l.texts.iter().map(|t| t.len()).sum()
}

impl Score {
    pub fn new(plan: &Plan, plugin: usize, time: &TimeMap) -> Self {
        let mut order: Vec<(usize, &Track)> = plan.tracks.iter().enumerate().filter(|(_, t)| t.instrument == plugin).collect();
        order.sort_by(|a, b| a.1.id.as_bytes().cmp(b.1.id.as_bytes()));
        let (mut notes, mut expressions, mut lyrics) = (Vec::new(), Vec::new(), Vec::new());
        let vocal = plan.plugins[plugin].vocal;
        for (i, (_, track)) in order.iter().enumerate() {
            for n in &track.notes {
                let from = expressions.len() as u32;
                expressions.extend(n.expressions.iter().map(|e| Expression { at: time.sample(n.beat + e.offset.max(0.0)), id: e.id, value: e.value }));
                let at = time.sample(n.beat);
                let lyric = n.lyric.as_ref().filter(|_| vocal).map(|l| {
                    lyrics.push(l.clone());
                    lyrics.len() as u32 - 1
                });
                notes.push(Note {
                    at,
                    end: time.sample(n.beat + n.length).max(at + 1),
                    pitch: n.pitch,
                    velocity: n.velocity,
                    channel: n.channel,
                    track: i as u16,
                    articulation: n.articulation,
                    expressions: (from, expressions.len() as u32),
                    lyric,
                });
            }
        }
        // Stable: notes of one track that start together keep their written order.
        notes.sort_by_key(|n| (n.at, n.track));

        let mut ends: Vec<i64> = notes.iter().map(|n| n.end).collect();
        ends.sort_unstable();
        let mut over = 0;
        let polyphony = notes.iter().enumerate().map(|(i, n)| {
            while ends[over] <= n.at {
                over += 1;
            }
            i + 1 - over
        });
        let polyphony = polyphony.max().unwrap_or(0);
        let mut ids: Vec<u32> = expressions.iter().map(|e| e.id).collect();
        ids.sort_unstable();
        ids.dedup();
        let mut times: Vec<i64> = expressions.iter().map(|e| e.at).collect();
        times.sort_unstable();
        let chords = notes.chunk_by(|a, b| a.at == b.at).map(|c| c.len()).max().unwrap_or(0);
        let together = times.chunk_by(|a, b| a == b).map(|c| c.len()).max().unwrap_or(0);
        let sung = !lyrics.is_empty() as usize;
        // Per sounding note: off, on, words, bend, and one chased value per expression.
        let burst = polyphony * (3 + sung + ids.len()) + chords * (3 + sung) + together;
        let words = (polyphony + chords) * lyrics.iter().map(bytes).max().unwrap_or(0);
        let tracks = order.iter().map(|(i, t)| (*i, Curve::new(&t.bend, time))).collect();
        let p = &plan.plugins[plugin];
        let ids = order.iter().map(|(_, t)| t.id.clone()).collect();
        Self { notes, expressions, lyrics, tracks, ids, merge: p.merge, bus: p.event_bus, polyphony, burst, words }
    }

    pub fn is_empty(&self) -> bool {
        self.notes.is_empty()
    }

    /// Size of the event buffer. `Player::events` never drops an event with this capacity.
    /// An instrument gets room for edits that add notes.
    pub fn capacity(&self) -> usize {
        if self.tracks.is_empty() {
            0
        } else {
            (self.burst + 256).max(1024)
        }
    }

    /// Size of the buffer for words, with room for edits of a voice.
    pub fn text_capacity(&self) -> usize {
        if self.words == 0 {
            0
        } else {
            (self.words + 1024).max(4096)
        }
    }

    /// Whether a buffer of this size also holds the ends of all notes of the `old` score.
    pub fn fits(&self, old: &Self, capacity: usize, text: usize) -> bool {
        (self.is_empty() && old.is_empty()) || self.burst + old.polyphony <= capacity && self.words <= text
    }

    fn event(&self, kind: u16, a: &Active, offset: u32) -> Event {
        Event { kind, flags: 0, size: 64, bus_id: self.bus, sample_offset: offset, event_id: a.id, payload: [0; 40] }
    }

    fn note_event(&self, on: bool, a: &Active, offset: u32) -> Event {
        let n = &self.notes[a.note as usize];
        let mut e = self.event(if on { event_kind::NOTE_ON } else { event_kind::NOTE_OFF }, a, offset);
        e.payload[0..8].copy_from_slice(&n.pitch.to_le_bytes());
        e.payload[8..12].copy_from_slice(&(if on { a.velocity } else { 0.0 }).to_le_bytes());
        e.payload[16..18].copy_from_slice(&n.channel.to_le_bytes());
        e.payload[20..24].copy_from_slice(&n.articulation.to_le_bytes());
        if on {
            let length = (a.end - a.start).min(u32::MAX as i64) as u32;
            e.payload[24..28].copy_from_slice(&length.to_le_bytes());
        }
        e
    }

    /// The words of a note. Their letters go into `text`.
    fn lyric_event(&self, l: &Lyric, a: &Active, offset: u32, text: &mut Vec<u8>) -> Event {
        let mut e = self.event(event_kind::VOCAL_LYRIC, a, offset);
        e.payload[0..8].copy_from_slice(&(l.group as u64).to_le_bytes());
        for (to, s) in e.payload[8..32].chunks_exact_mut(8).zip(&l.texts) {
            debug_assert!(text.len() + s.len() <= text.capacity());
            to[..4].copy_from_slice(&(if s.is_empty() { 0 } else { text.len() as u32 }).to_le_bytes());
            to[4..].copy_from_slice(&(s.len() as u32).to_le_bytes());
            text.extend_from_slice(s.as_bytes());
        }
        e.payload[32..34].copy_from_slice(&l.index.to_le_bytes());
        e.payload[34..36].copy_from_slice(&l.count.to_le_bytes());
        e.payload[36..40].copy_from_slice(&l.flags.to_le_bytes());
        e
    }

    fn expression_event(&self, a: &Active, id: u32, value: f64, offset: u32) -> Event {
        let mut e = self.event(event_kind::NOTE_EXPRESSION, a, offset);
        e.payload[0..4].copy_from_slice(&id.to_le_bytes());
        e.payload[8..16].copy_from_slice(&value.to_le_bytes());
        e
    }
}

impl Player {
    pub fn new(score: &Score) -> Self {
        Self { next: 0, active: Vec::with_capacity(2 * score.polyphony), pass: 0 }
    }

    fn insert(&mut self, score: &Score, a: Active) {
        debug_assert!(self.active.len() < self.active.capacity());
        let key = |a: &Active| (score.notes[a.note as usize].track, a.id);
        let at = self.active.partition_point(|b| key(b) < key(&a));
        self.active.insert(at, a);
    }

    fn make(&self, score: &Score, index: usize, at: i64) -> Active {
        let n = &score.notes[index];
        Active {
            note: index as u32,
            id: (self.pass as u64) << 32 | (index as u64 + 1),
            start: at,
            end: n.end,
            velocity: n.velocity,
            struck: false,
            next_expression: n.expressions.0,
            offset: 0.0,
            sent: 0.0,
            next_bend: at,
        }
    }

    /// Starts at `from` on a plugin that was just reset. Notes that should already sound are struck again.
    pub fn start(&mut self, score: &Score, from: i64, muted: &impl Fn(usize) -> bool) {
        self.active.clear();
        self.pass = 0;
        self.next = score.notes.partition_point(|n| n.at < from);
        for i in 0..self.next {
            let n = &score.notes[i];
            if n.end <= from || muted(score.tracks[n.track as usize].0) {
                continue;
            }
            let mut a = self.make(score, i, from);
            if let Some(at) = self.active.iter().position(|b| score.merge && score.notes[b.note as usize].pitch == n.pitch) {
                a.end = a.end.max(self.active.remove(at).end);
            }
            self.insert(score, a);
        }
    }

    /// Continues at `from` after a jump back. Sounding notes end; notes that began earlier stay silent.
    pub fn wrap(&mut self, score: &Score, from: i64) {
        self.active.retain(|a| a.struck);
        self.active.iter_mut().for_each(|a| a.end = i64::MIN);
        self.pass += 1;
        self.next = score.notes.partition_point(|n| n.at < from);
    }

    /// Begins at `from` in the middle of a song, on a new instance. What sounds already belongs to the instance before.
    pub fn enter(&mut self, score: &Score, from: i64) {
        self.next = score.notes.partition_point(|n| n.at < from);
    }

    /// Plays nothing new. What sounds goes on to its end. `track` gives the place of a track in the edited plan.
    pub fn leave(&mut self, score: &mut Score, track: impl Fn(&str) -> Option<usize>) {
        self.active.retain(|a| a.struck);
        self.next = score.notes.len();
        for (t, id) in score.tracks.iter_mut().zip(&score.ids) {
            t.0 = track(id).unwrap_or(usize::MAX);
        }
    }
    pub fn is_idle(&self) -> bool {
        self.active.is_empty()
    }

    /// Continues `old`, which stands at sample `before` of the score `from`, at sample `now` of the edited `score`.
    /// Notes that are still written sound on, the others end. Added notes that would have begun earlier stay silent.
    pub fn take(&mut self, score: &mut Score, old: &Self, from: &Score, before: i64, now: i64) {
        self.active = Vec::with_capacity(2 * score.polyphony + old.active.len());
        // New IDs for other notes.
        self.pass = old.pass + (score.notes != from.notes) as u32;
        self.next = score.notes.partition_point(|n| n.at < now);
        let mut taken: Vec<usize> = Vec::new();
        for a in old.active.iter().filter(|a| a.struck) {
            let was = &from.notes[a.note as usize];
            let id = from.ids.get(was.track as usize);
            let same = |n: &Note| n.end > now && n.pitch == was.pitch && n.channel == was.channel && (score.merge || score.ids.get(n.track as usize) == id);
            let held = score.notes[..self.next].iter().enumerate().filter(|(i, n)| a.end > before && same(n) && !taken.contains(i));
            let nearest = held.clone().min_by_key(|(_, n)| ((n.at - now) - (was.at - before)).abs()).map(|(i, _)| i);
            let end = if score.merge { held.map(|(_, n)| n.end).max() } else { nearest.map(|i| score.notes[i].end) };
            let note = nearest.unwrap_or_else(|| {
                // Lies behind all notes and is never struck. Its end needs the pitch.
                if score.tracks.is_empty() {
                    score.tracks.push((usize::MAX, Curve::zero()));
                }
                score.notes.push(Note { at: i64::MAX, end: i64::MIN, track: 0, expressions: (0, 0), lyric: None, ..*was });
                score.burst += 1;
                score.notes.len() - 1
            });
            taken.push(note);
            let n = &score.notes[note];
            let kept = Active { note: note as u32, start: a.start.saturating_add(now - before), end: end.unwrap_or(i64::MIN), next_expression: n.expressions.0, offset: 0.0, next_bend: now, ..*a };
            self.insert(score, kept);
        }
    }

    /// Appends the events of `from..to` with offsets relative to `from`, and their words to `text`. Returns where it
    /// stopped, which is before `to` when a buffer might not hold the events of the next sample.
    pub fn events(&mut self, score: &Score, from: i64, to: i64, muted: &impl Fn(usize) -> bool, out: &mut Vec<Event>, text: &mut Vec<u8>) -> i64 {
        for a in &mut self.active {
            if muted(score.tracks[score.notes[a.note as usize].track as usize].0) {
                a.end = i64::MIN;
            }
        }
        // `start` may have found notes that a mute has silenced since.
        self.active.retain(|a| a.struck || a.end != i64::MIN);
        let mut t = from;
        loop {
            let mut due = score.notes.get(self.next).map_or(i64::MAX, |n| n.at);
            for a in &self.active {
                let n = &score.notes[a.note as usize];
                due = due.min(a.end).min(a.next_bend);
                if a.next_expression < n.expressions.1 {
                    due = due.min(score.expressions[a.next_expression as usize].at);
                }
            }
            t = t.max(due);
            if t >= to {
                return to;
            }
            if out.len() + score.burst > out.capacity() || text.len() + score.words > text.capacity() {
                return t;
            }
            self.sample(score, t, (t - from) as u32, muted, out, text);
        }
    }

    fn sample(&mut self, score: &Score, t: i64, offset: u32, muted: &impl Fn(usize) -> bool, out: &mut Vec<Event>, text: &mut Vec<u8>) {
        // Note ends, including keys that are about to be struck again.
        let first = self.next;
        while score.notes.get(self.next).is_some_and(|n| n.at <= t) {
            self.next += 1;
        }
        let silent = |n: &Note| muted(score.tracks[n.track as usize].0);
        let pitch = |a: &Active| score.notes[a.note as usize].pitch;
        let struck = &score.notes[first..self.next];
        for a in self.active.iter_mut().filter(|a| a.struck) {
            if a.end <= t || (score.merge && struck.iter().any(|n| n.pitch == score.notes[a.note as usize].pitch && !silent(n))) {
                out.push(score.note_event(false, a, offset));
                // Kept until its key is struck below, which needs `end`.
                a.struck = false;
                a.start = i64::MIN;
            }
        }
        for i in first..self.next {
            let n = &score.notes[i];
            if silent(n) {
                continue;
            }
            let mut a = self.make(score, i, t);
            if score.merge {
                if self.active.iter().any(|b| b.start == t && pitch(b) == n.pitch) {
                    continue;
                }
                for m in score.notes[i + 1..self.next].iter().filter(|m| m.pitch == n.pitch && !silent(m)) {
                    a.velocity = a.velocity.max(m.velocity);
                    a.end = a.end.max(m.end);
                }
                if let Some(b) = self.active.iter().find(|b| b.start == i64::MIN && pitch(b) == n.pitch) {
                    a.end = a.end.max(b.end);
                }
            }
            self.insert(score, a);
        }
        self.active.retain(|a| a.start != i64::MIN);
        for a in self.active.iter_mut().filter(|a| !a.struck) {
            out.push(score.note_event(true, a, offset));
        }
        for a in self.active.iter().filter(|a| !a.struck) {
            if let Some(l) = score.notes[a.note as usize].lyric {
                out.push(score.lyric_event(&score.lyrics[l as usize], a, offset, text));
            }
        }
        for a in &mut self.active {
            let n = &score.notes[a.note as usize];
            let list = &score.expressions[a.next_expression as usize..n.expressions.1 as usize];
            let due = &list[..list.partition_point(|e| e.at <= t)];
            for (i, e) in due.iter().enumerate() {
                if e.id == PITCH {
                    a.offset = e.value;
                } else if due[i + 1..].iter().all(|later| later.id != e.id) {
                    out.push(score.expression_event(a, e.id, e.value, offset));
                }
            }
            a.next_expression += due.len() as u32;
            let bend = &score.tracks[n.track as usize].1;
            a.next_bend = bend.next_change(t);
            let sum = a.offset + bend.eval(t);
            if sum != a.sent {
                a.sent = sum;
                out.push(score.expression_event(a, PITCH, sum, offset));
            }
            a.struck = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        plan::{self, Key, Plugin},
        time::{Shape, Tempo},
    };
    use alloc::{string::ToString, vec};

    fn note(beat: f64, length: f64, pitch: f64, velocity: f32) -> plan::Note {
        plan::Note { beat, length, pitch, velocity, channel: 0xffff, articulation: 0, expressions: vec![], lyric: None }
    }

    fn score(merge: bool, tracks: &[&[plan::Note]], bend: Option<plan::Curve>) -> Score {
        let tempo = Tempo { beat: 0.0, end_beat: f64::INFINITY, bpm: 60.0, end_bpm: 60.0, shape: Shape::Step };
        let time = TimeMap::new(1000.0, &[tempo], &[]).unwrap();
        let tracks = tracks.iter().enumerate().map(|(i, n)| Track {
            id: i.to_string(),
            instrument: 0,
            channel: None,
            bend: bend.clone().unwrap_or(plan::Curve::constant(0.0)),
            notes: n.to_vec(),
        });
        let plan = Plan {
            tempo: vec![tempo],
            meter: vec![],
            length: 0.0,
            channels: vec![],
            master: 0,
            edges: vec![],
            plugins: vec![Plugin { merge, vocal: true, ..Default::default() }],
            tracks: tracks.collect(),
            clips: vec![], taps: vec![],
        };
        Score::new(&plan, 0, &time)
    }

    /// (sample, "on 60 0.5" / "off 60" / "x1 0.25")
    fn describe(at: i64, e: &Event, text: &[u8]) -> (i64, String) {
        let t = at + e.sample_offset as i64;
        let text = match e.kind {
            event_kind::NOTE_ON => format!("on {} {}", e.f64_at(24), e.f32_at(32)),
            event_kind::NOTE_OFF => format!("off {}", e.f64_at(24)),
            event_kind::VOCAL_LYRIC => {
                let part = |i: usize| std::str::from_utf8(&text[e.u32_at(i) as usize..][..e.u32_at(i + 4) as usize]).unwrap();
                format!("sing {} {} {} {} {}/{} {}", e.u32_at(24), part(32), part(40), part(48), e.u32_at(56) & 0xffff, e.u32_at(56) >> 16, e.u32_at(60))
            }
            _ => format!("x{} {}", e.u32_at(24), e.f64_at(32)),
        };
        (t, text)
    }
    use std::string::String;

    fn play(s: &Score, from: i64, to: i64, muted: impl Fn(usize) -> bool) -> Vec<(i64, String)> {
        let (mut p, mut out, mut t) = (Player::new(s), vec![], from);
        p.start(s, from, &muted);
        while t < to {
            let mut events = Vec::with_capacity(s.capacity());
            let mut text = Vec::with_capacity(s.text_capacity());
            let end = p.events(s, t, (t + 128).min(to), &muted, &mut events, &mut text);
            assert!(events.len() <= s.capacity());
            out.extend(events.iter().map(|e| describe(t, e, &text)));
            t = end;
        }
        out
    }
    fn expect(got: Vec<(i64, String)>, want: &[(i64, &str)]) {
        assert_eq!(got.iter().map(|(t, s)| (*t, s.as_str())).collect::<Vec<_>>(), want);
    }

    #[test]
    fn one_key_for_two_hands() {
        let hands: [&[plan::Note]; 2] = [&[note(0.1, 0.4, 60.0, 0.5), note(1.0, 0.5, 64.0, 0.3)], &[note(0.3, 0.1, 60.0, 0.9), note(1.0, 0.2, 64.0, 0.7)]];
        let merged = score(true, &hands, None);
        expect(play(&merged, 0, 2000, |_| false), &[(100, "on 60 0.5"), (300, "off 60"), (300, "on 60 0.9"), (500, "off 60"), (1000, "on 64 0.7"), (1500, "off 64")]);
        // A muted hand neither strikes nor holds the key.
        expect(play(&merged, 0, 2000, |t| t == 0), &[(300, "on 60 0.9"), (400, "off 60"), (1000, "on 64 0.7"), (1200, "off 64")]);
        let independent = score(false, &hands, None);
        assert_eq!(play(&independent, 0, 2000, |_| false).iter().filter(|e| e.1.starts_with("on")).count(), 4);
    }

    #[test]
    fn starting_in_the_middle_strikes_held_notes() {
        let s = score(true, &[&[note(0.0, 2.0, 50.0, 0.5), note(0.0, 0.5, 52.0, 0.5), note(1.5, 0.1, 55.0, 0.4)]], None);
        expect(play(&s, 1000, 3000, |_| false), &[(1000, "on 50 0.5"), (1500, "on 55 0.4"), (1600, "off 55"), (2000, "off 50")]);
    }

    #[test]
    fn wrapping_ends_notes_and_renames_them() {
        let s = score(false, &[&[note(0.0, 1.0, 60.0, 0.5)]], None);
        let mut p = Player::new(&s);
        let (mut a, mut b) = (Vec::with_capacity(s.capacity()), Vec::with_capacity(s.capacity()));
        p.start(&s, 0, &|_| false);
        p.events(&s, 0, 128, &|_| false, &mut a, &mut Vec::new());
        p.wrap(&s, 0);
        p.events(&s, 0, 128, &|_| false, &mut b, &mut Vec::new());
        assert_eq!(b.iter().map(|e| (e.kind, e.sample_offset)).collect::<Vec<_>>(), [(event_kind::NOTE_OFF, 0), (event_kind::NOTE_ON, 0)]);
        assert_eq!(b[0].event_id, a[0].event_id);
        assert_ne!(b[1].event_id, a[0].event_id);
    }

    #[test]
    fn bends_add_to_note_expressions() {
        let keys = [(0.0, 0.0, Shape::Step), (0.2, 2.0, Shape::Step)].map(|(beat, value, shape)| Key { beat, value, shape });
        let mut n = note(0.1, 0.3, 60.0, 0.5);
        n.expressions = vec![plan::Expression { offset: 0.0, id: 1, value: 0.5 }, plan::Expression { offset: 0.15, id: 3, value: 0.7 }];
        let s = score(false, &[&[n]], Some(plan::Curve(keys.into())));
        expect(play(&s, 0, 1000, |_| false), &[(100, "on 60 0.5"), (100, "x1 0.5"), (200, "x1 2.5"), (250, "x3 0.7"), (400, "off 60")]);
    }

    #[test]
    fn words_come_right_after_the_note() {
        let sung = |n: plan::Note, group, index, flags, surface: &str| plan::Note { lyric: Some(plan::Lyric { group, index, count: 2 - (group == 1) as u16, flags, texts: [surface, "ア", "ja"].map(|t| t.to_string()) }), ..n };
        let mut bent = sung(note(0.1, 0.1, 60.0, 0.5), 1, 0, 3, "亜");
        bent.expressions = vec![plan::Expression { offset: 0.0, id: 1, value: 0.5 }];
        let s = score(false, &[&[bent, sung(note(0.2, 0.1, 62.0, 0.5), 2, 0, 0, "い"), sung(note(0.3, 0.1, 64.0, 0.5), 2, 1, 4, "")]], None);
        let all = [
            (100, "on 60 0.5"), (100, "sing 1 亜 ア ja 0/1 3"), (100, "x1 0.5"), (200, "off 60"), (200, "on 62 0.5"), (200, "sing 2 い ア ja 0/2 0"),
            (300, "off 62"), (300, "on 64 0.5"), (300, "sing 2  ア ja 1/2 4"), (400, "off 64"),
        ];
        expect(play(&s, 0, 1000, |_| false), &all);
        // More words than one buffer holds divide the block.
        let notes: Vec<_> = (0..900).map(|i| sung(note(0.01 + i as f64 * 0.001, 0.0005, 60.0, 0.5), i + 2, 0, 0, &"長".repeat(20))).collect();
        assert_eq!(play(&score(false, &[&notes], None), 0, 1000, |_| false).iter().filter(|e| e.1.contains("長長")).count(), 900);
    }

    #[test]
    fn many_events_split_the_block_without_loss() {
        let notes: Vec<_> = (0..4000).map(|i| note(0.01 + (i / 8) as f64 * 0.001, 0.0005, 20.0 + (i % 8) as f64, 0.5)).collect();
        let got = play(&score(false, &[&notes], None), 0, 1000, |_| false);
        assert_eq!(got.len(), 8000);
        assert!(got.windows(2).all(|w| w[0].0 <= w[1].0));
    }
}
