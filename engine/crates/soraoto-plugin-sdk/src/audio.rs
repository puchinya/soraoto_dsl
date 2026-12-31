use soraoto_plugin_abi::abi::SoraotoAudioBusBufferV1 as Bus;

/// A stereo bus of a plugin that is linked into the engine. The channels start at the first frame of the call.
#[derive(Copy, Clone)]
pub struct StereoBus {
    pub id: u32,
    pub channels: [*mut f32; 2],
}

#[derive(Copy, Clone)]
pub(crate) enum Buses<'a> {
    Abi(&'a [Bus]),
    Stereo(&'a [StereoBus]),
}

/// The audio of one segment.
pub struct Audio<'a> {
    pub(crate) inputs: Buses<'a>,
    pub(crate) outputs: Buses<'a>,
    pub(crate) offset: usize,
    pub(crate) frames: usize,
}

/// # Safety
/// The bus must describe `offset` valid f32 samples and those of the segment in each non-null channel.
unsafe fn channel(buses: Buses, bus_id: u32, channel: u32, offset: usize) -> Option<*mut f32> {
    let pointer = match buses {
        Buses::Abi(buses) => {
            let bus = buses.iter().find(|b| b.bus_id == bus_id)?;
            if channel >= bus.channel_count || bus.channels_ptr == 0 {
                return None;
            }
            *(bus.channels_ptr as usize as *const u32).add(channel as usize) as usize as *mut f32
        }
        Buses::Stereo(buses) => *buses.iter().find(|b| b.id == bus_id)?.channels.get(channel as usize)?,
    };
    (!pointer.is_null()).then(|| pointer.add(offset))
}

impl Audio<'_> {
    pub fn frames(&self) -> usize {
        self.frames
    }

    /// Input channel of an active bus, by the bus ID in the descriptor.
    pub fn input(&self, bus_id: u32, index: u32) -> Option<&[f32]> {
        // SAFETY: the Host guarantees valid ranges that do not overlap the outputs, because the
        // SDK does not support in-place processing.
        unsafe { channel(self.inputs, bus_id, index, self.offset).map(|p| core::slice::from_raw_parts(p, self.frames)) }
    }

    pub fn output(&mut self, bus_id: u32, index: u32) -> Option<&mut [f32]> {
        // SAFETY: as above; the borrow of `self` keeps the slice unique.
        unsafe { channel(self.outputs, bus_id, index, self.offset).map(|p| core::slice::from_raw_parts_mut(p, self.frames)) }
    }

    /// Left and right of a stereo input and output, for the common effect shape.
    pub fn stereo_io(&mut self, input: u32, output: u32) -> Option<([&[f32]; 2], [&mut [f32]; 2])> {
        // SAFETY: as above; the four channel buffers are distinct.
        unsafe {
            let i = |c| channel(self.inputs, input, c, self.offset).map(|p| core::slice::from_raw_parts(p, self.frames));
            let o = |c| channel(self.outputs, output, c, self.offset).map(|p| core::slice::from_raw_parts_mut(p, self.frames));
            Some(([i(0)?, i(1)?], [o(0)?, o(1)?]))
        }
    }

    /// `stereo_io` with a sidechain, which is `None` when the Host did not connect it.
    #[allow(clippy::type_complexity)]
    pub fn stereo_io_with_key(&mut self, input: u32, key: u32, output: u32) -> Option<([&[f32]; 2], Option<[&[f32]; 2]>, [&mut [f32]; 2])> {
        // SAFETY: as above.
        let k = |c| unsafe { channel(self.inputs, key, c, self.offset).map(|p| core::slice::from_raw_parts(p, self.frames)) };
        let key = k(0).zip(k(1)).map(|(l, r)| [l, r]);
        let (input, output) = self.stereo_io(input, output)?;
        Some((input, key, output))
    }

    /// Several stereo outputs at once. One that the song does not use is `None`.
    pub fn stereo_outputs<const N: usize>(&mut self, outputs: [u32; N]) -> [Option<[&mut [f32]; 2]>; N] {
        core::array::from_fn(|i| {
            if outputs[..i].contains(&outputs[i]) {
                return None;
            }
            // SAFETY: as above; no bus is taken twice, and the buffers of the buses are distinct.
            unsafe {
                let o = |c| channel(self.outputs, outputs[i], c, self.offset).map(|p| core::slice::from_raw_parts_mut(p, self.frames));
                Some([o(0)?, o(1)?])
            }
        })
    }

    pub fn stereo_output(&mut self, output: u32) -> Option<[&mut [f32]; 2]> {
        // SAFETY: as above.
        unsafe {
            let o = |c| channel(self.outputs, output, c, self.offset).map(|p| core::slice::from_raw_parts_mut(p, self.frames));
            Some([o(0)?, o(1)?])
        }
    }
}
