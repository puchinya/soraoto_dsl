use soraoto_plugin_abi::abi::SoraotoAudioBusBufferV1 as Bus;

/// The audio of one segment.
pub struct Audio<'a> {
    pub(crate) inputs: &'a [Bus],
    pub(crate) outputs: &'a [Bus],
    pub(crate) offset: usize,
    pub(crate) frames: usize,
}

/// # Safety
/// `bus` must describe `end` valid f32 samples in each non-null channel.
unsafe fn channel(buses: &[Bus], bus_id: u32, channel: u32, offset: usize) -> Option<*mut f32> {
    let bus = buses.iter().find(|b| b.bus_id == bus_id)?;
    if channel >= bus.channel_count || bus.channels_ptr == 0 {
        return None;
    }
    let pointer = *(bus.channels_ptr as usize as *const u32).add(channel as usize);
    (pointer != 0).then(|| (pointer as usize as *mut f32).add(offset))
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

    pub fn stereo_output(&mut self, output: u32) -> Option<[&mut [f32]; 2]> {
        // SAFETY: as above.
        unsafe {
            let o = |c| channel(self.outputs, output, c, self.offset).map(|p| core::slice::from_raw_parts_mut(p, self.frames));
            Some([o(0)?, o(1)?])
        }
    }
}
