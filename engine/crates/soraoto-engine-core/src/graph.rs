//! Builds the node graph of a plan and aligns the latency of its paths (spec §42, §46.1).
use crate::{
    curve::Curve,
    plan::{Edge, Place, Plan, Target},
    time::TimeMap,
};
use alloc::{vec, vec::Vec};
use soraoto_dsp::math;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Error {
    /// A tempo segment, meter or index in the plan is invalid.
    Plan(&'static str),
    /// Channels or sidechains feed back into themselves.
    Cycle,
    Loop,
}

/// Decibel curve. `None` keys mean a constant linear gain.
#[derive(PartialEq)]
pub enum Gain {
    Constant(f64),
    Curve(Curve),
}

pub fn from_db(db: f64) -> f64 {
    if db == 0.0 {
        1.0
    } else if db <= -200.0 {
        0.0
    } else {
        math::db_to_gain(db as f32) as f64
    }
}

impl Gain {
    fn new(plan: &crate::plan::Curve, time: &TimeMap) -> Self {
        let curve = Curve::new(plan, time);
        match curve.constant() {
            Some(db) => Self::Constant(from_db(db)),
            None => Self::Curve(curve),
        }
    }
    fn unity(&self) -> bool {
        matches!(self, Self::Constant(g) if *g == 1.0)
    }
}

pub struct Input {
    pub node: usize,
    /// Samples that align this path with the longest one.
    pub delay: usize,
    pub gain: Gain,
}

pub struct Fader {
    pub channel: usize,
    pub gain: Gain,
    pub balance: Curve,
    pub width: Curve,
}

pub enum Kind {
    /// Sums its inputs, in the byte order of their edge IDs.
    Mix(Option<Fader>),
    /// Reads input `i` as audio bus `buses[i]`.
    Plugin { plugin: usize, buses: Vec<u32>, outputs: Vec<u32> },
    /// One of the other outputs of its only input, counted from 0. It is silent when the channel is.
    Output { channel: usize, output: usize },
    /// The audio clips of a channel.
    Clips(usize),
}

/// What a node stands for in the plan.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Role {
    Plugin(usize),
    /// Of a channel.
    Fader(usize),
    /// Sum before the inserts of a channel.
    Sum(usize),
    /// Audio clips of a channel.
    Clips(usize),
    /// Sum in front of a sidechain bus of a plugin.
    Key(usize, u32),
    /// Another output bus of a plugin.
    Output(usize, u32),
    /// A tap of the plan. Its sound is as late as that of the master.
    Tap(usize),
}

pub struct Node {
    pub role: Role,
    pub kind: Kind,
    pub inputs: Vec<Input>,
    pub consumers: Vec<usize>,
    /// How many samples the audio that enters this node lags behind the song.
    pub latency: usize,
    /// Estimated work from here to the output.
    pub rank: u32,
}

pub struct Graph {
    pub nodes: Vec<Node>,
    pub master: usize,
    /// Latency at the output of the master.
    pub latency: usize,
}

struct Builder<'a> {
    time: &'a TimeMap,
    nodes: Vec<Node>,
}

impl Builder<'_> {
    fn add(&mut self, role: Role, kind: Kind, inputs: Vec<Input>) -> usize {
        self.nodes.push(Node { role, kind, inputs, consumers: Vec::new(), latency: 0, rank: 0 });
        self.nodes.len() - 1
    }
    fn direct(node: usize) -> Input {
        Input { node, delay: 0, gain: Gain::Constant(1.0) }
    }
}

impl Graph {
    pub fn new(plan: &Plan, latencies: &[u32], time: &TimeMap) -> Result<Self, Error> {
        let n = plan.plugins.len();
        let channels = plan.channels.len();
        if latencies.len() != n || plan.master >= channels {
            return Err(Error::Plan("master"));
        }
        let mut used = vec![0u32; n];
        for c in &plan.channels {
            for p in c.source.iter().chain(&c.inserts) {
                *used.get_mut(*p).ok_or(Error::Plan("plugin index"))? += 1;
            }
            if c.inserts.iter().any(|p| plan.plugins[*p].input_bus.is_none()) {
                return Err(Error::Plan("insert without an input bus"));
            }
        }
        if used.iter().any(|u| *u != 1) {
            return Err(Error::Plan("each plugin belongs to one channel"));
        }
        if plan.tracks.iter().any(|t| (t.instrument >= n && (t.instrument != usize::MAX || !t.notes.is_empty())) || t.channel.is_some_and(|c| c >= channels)) {
            return Err(Error::Plan("track"));
        }
        if plan.clips.iter().any(|c| c.channel >= channels) {
            return Err(Error::Plan("clip"));
        }
        if plan.taps.iter().any(|t| t.from >= channels || matches!(t.at, Place::Insert(k) if k >= plan.channels[t.from].inserts.len())) {
            return Err(Error::Plan("tap"));
        }
        let mut edges: Vec<&Edge> = plan.edges.iter().collect();
        edges.sort_by(|a, b| a.id.as_bytes().cmp(b.id.as_bytes()));
        for e in &edges {
            let ok = match e.to {
                Target::Channel(c) => c < channels,
                Target::Sidechain(p, _) => p < n,
            };
            let there = |bus: u32| plan.channels[e.from].source.is_some_and(|p| plan.plugins[p].outputs.iter().any(|o| o.0 == bus));
            if !ok || e.from >= channels || e.from == plan.master || e.output.is_some_and(|bus| e.pre || !there(bus)) {
                return Err(Error::Plan("edge"));
            }
        }
        if edges.windows(2).any(|e| e[0].id == e[1].id) {
            return Err(Error::Plan("duplicate edge ID"));
        }

        // Plugin nodes come first, then the fader of each channel, so that both can be named before they are filled.
        let mut b = Builder { time, nodes: Vec::new() };
        for (plugin, p) in plan.plugins.iter().enumerate() {
            b.add(Role::Plugin(plugin), Kind::Plugin { plugin, buses: Vec::new(), outputs: core::iter::once(p.output_bus).chain(p.outputs.iter().map(|o| o.0)).collect() }, Vec::new());
        }
        let post = |c: usize| n + c;
        for (i, c) in plan.channels.iter().enumerate() {
            let fader = Fader { channel: i, gain: Gain::new(&c.gain, time), balance: Curve::new(&c.balance, time), width: Curve::new(&c.width, time) };
            b.add(Role::Fader(i), Kind::Mix(Some(fader)), Vec::new());
        }
        // What sounds in a channel itself: its instrument, its clips or both.
        let own: Vec<Vec<usize>> = (0..channels).map(|i| plan.channels[i].source.into_iter().chain(plan.clips.iter().any(|c| c.channel == i).then(|| b.add(Role::Clips(i), Kind::Clips(i), Vec::new()))).collect()).collect();
        let single = |i: usize| if let [one] = own[i][..] { Some(one) } else { None };
        // Tap before each fader. `None` when the fader itself sums the inputs.
        let mut mixes = vec![None; channels];
        let mut pre = vec![None; channels];
        for (i, c) in plan.channels.iter().enumerate() {
            let fed = own[i].len() > 1 || edges.iter().any(|e| e.to == Target::Channel(i));
            let tapped = edges.iter().any(|e| e.from == i && e.pre) || plan.taps.iter().any(|t| t.from == i && t.at != Place::PostFader);
            if (!c.inserts.is_empty() && (fed || single(i).is_none())) || (c.inserts.is_empty() && fed && tapped) || (c.inserts.is_empty() && single(i).is_none() && tapped) {
                mixes[i] = Some(b.add(Role::Sum(i), Kind::Mix(None), Vec::new()));
            }
            pre[i] = c.inserts.last().copied().or(mixes[i]).or(if fed { None } else { single(i) });
        }
        let mut split: Vec<((usize, u32), usize)> = Vec::new();
        for e in &edges {
            let (Some(bus), Some(p)) = (e.output, plan.channels[e.from].source) else { continue };
            if split.iter().all(|s| s.0 != (p, bus)) {
                let output = plan.plugins[p].outputs.iter().position(|o| o.0 == bus).ok_or(Error::Plan("edge"))?;
                split.push(((p, bus), b.add(Role::Output(p, bus), Kind::Output { channel: e.from, output }, vec![Builder::direct(p)])));
            }
        }
        let other = |e: &Edge| split.iter().find(|s| Some(s.0) == plan.channels[e.from].source.zip(e.output)).map(|s| s.1);
        let tap = |e: &Edge| if let Some(node) = other(e) { node } else if e.pre { pre[e.from].unwrap_or(post(e.from)) } else { post(e.from) };
        for (i, c) in plan.channels.iter().enumerate() {
            let sum = |b: &Builder| {
                let own = own[i].iter().copied().map(Builder::direct);
                let routed = edges.iter().filter(|e| e.to == Target::Channel(i));
                own.chain(routed.map(|e| Input { node: tap(e), delay: 0, gain: Gain::new(&e.gain, b.time) })).collect::<Vec<_>>()
            };
            if let Some(m) = mixes[i] {
                b.nodes[m].inputs = sum(&b);
            }
            let mut last = mixes[i].or(if c.inserts.is_empty() { None } else { single(i) });
            for p in &c.inserts {
                let input = last.expect("a chain always has a first node");
                b.nodes[*p].inputs.push(Builder::direct(input));
                let bus = plan.plugins[*p].input_bus.unwrap_or(0);
                if let Kind::Plugin { buses, .. } = &mut b.nodes[*p].kind {
                    buses.push(bus);
                }
                last = Some(*p);
            }
            b.nodes[post(i)].inputs = match last {
                Some(node) => vec![Builder::direct(node)],
                None => sum(&b),
            };
        }
        let mut done: Vec<(usize, u32)> = Vec::new();
        for e in &edges {
            let Target::Sidechain(p, bus) = e.to else { continue };
            if done.contains(&(p, bus)) {
                continue;
            }
            done.push((p, bus));
            let mut inputs: Vec<_> = edges.iter().filter(|f| f.to == e.to).map(|f| Input { node: tap(f), delay: 0, gain: Gain::new(&f.gain, time) }).collect();
            let input = match &inputs[..] {
                [one] if one.gain.unity() => inputs.remove(0),
                _ => Builder::direct(b.add(Role::Key(p, bus), Kind::Mix(None), inputs)),
            };
            let node = &mut b.nodes[p];
            node.inputs.push(input);
            if let Kind::Plugin { buses, .. } = &mut node.kind {
                if buses.contains(&bus) {
                    return Err(Error::Plan("sidechain bus"));
                }
                buses.push(bus);
            }
        }
        for (i, t) in plan.taps.iter().enumerate() {
            let node = match t.at {
                Place::PreEffects => mixes[t.from].or(single(t.from)).expect("a tapped channel has a first node"),
                Place::PreFader => pre[t.from].expect("a tapped channel has a node before its fader"),
                Place::PostFader => post(t.from),
                Place::Insert(k) => plan.channels[t.from].inserts[k],
            };
            b.add(Role::Tap(i), Kind::Mix(None), vec![Input { node, delay: 0, gain: Gain::new(&t.gain, time) }]);
        }
        Self::order(b.nodes, latencies, post(plan.master))
    }

    fn order(mut nodes: Vec<Node>, latencies: &[u32], master: usize) -> Result<Self, Error> {
        let count = nodes.len();
        for i in 0..count {
            for k in 0..nodes[i].inputs.len() {
                let from = nodes[i].inputs[k].node;
                nodes[from].consumers.push(i);
            }
        }
        let mut waiting: Vec<usize> = nodes.iter().map(|n| n.inputs.len()).collect();
        let mut order: Vec<usize> = (0..count).filter(|i| waiting[*i] == 0).collect();
        let mut at = 0;
        while at < order.len() {
            for c in &nodes[order[at]].consumers {
                waiting[*c] -= 1;
                if waiting[*c] == 0 {
                    order.push(*c);
                }
            }
            at += 1;
        }
        if order.len() != count {
            return Err(Error::Cycle);
        }
        let mut out = vec![0usize; count];
        for i in &order {
            let latency = nodes[*i].inputs.iter().map(|x| out[x.node]).max().unwrap_or(0);
            let node = &mut nodes[*i];
            node.latency = latency;
            node.inputs.iter_mut().for_each(|x| x.delay = latency - out[x.node]);
            out[*i] = latency + if let Kind::Plugin { plugin, .. } = node.kind { latencies[plugin] as usize } else { 0 };
        }
        for n in nodes.iter_mut().filter(|n| matches!(n.role, Role::Tap(_))) {
            // Every channel sounds in the master, so none is later.
            let input = &mut n.inputs[0];
            input.delay = out[master].checked_sub(out[input.node]).ok_or(Error::Plan("tap"))?;
            n.latency = out[master];
        }
        for i in order.iter().rev() {
            let own = match &nodes[*i].kind {
                Kind::Mix(_) | Kind::Output { .. } => 1,
                Kind::Clips(_) => 2,
                // Instruments cost several times as much as effects (design §9).
                Kind::Plugin { .. } if nodes[*i].inputs.is_empty() => 40,
                Kind::Plugin { .. } => 8,
            };
            nodes[*i].rank = own + nodes[*i].consumers.iter().map(|c| nodes[*c].rank).max().unwrap_or(0);
        }
        Ok(Self { latency: out[master], nodes, master })
    }
}
