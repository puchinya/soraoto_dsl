use soraoto_plugin_abi::{
    abi::{E_INVALID_ARGUMENT, E_UNSUPPORTED},
    cbor::Reader,
};

/// The fields of `PluginConfigV1` (§28.3) a plugin needs.
#[derive(Clone, Copy)]
pub struct Config<'a> {
    pub sample_rate: f32,
    pub max_frames: u32,
    pub offline: bool,
    /// This instance works for the screen of the plugin and never makes sound (§70.3).
    pub editor: bool,
    /// Size of the state that will follow.
    pub state_bytes: u32,
    /// Working memory beyond what the plugin asks for, after a command ran out of it.
    pub spare_bytes: u32,
    /// Encoded values that must not change while active: rate, format, frames, mode, buses, queues.
    pub(crate) fixed: [&'a [u8]; 11],
}

const FIXED: [&[u8]; 11] =
    [b"sample_rate", b"sample_format", b"max_frames", b"process_mode", b"active_audio_buses", b"active_event_buses", b"data_exchange_queues", b"files", b"role", b"state_bytes", b"spare_bytes"];
const OTHER: [&[u8]; 7] = [b"abi", b"io_mode", b"automation_state", b"host_info", b"host_capabilities", b"control_quantum_samples", b"capacities"];

impl<'a> Config<'a> {
    /// Name and size of each file that will follow.
    pub fn files(&self) -> impl Iterator<Item = (&'a str, u64)> + 'a {
        let mut r = Reader::new(self.fixed[7]);
        (0..r.array().unwrap_or(0)).map_while(move |_| file(&mut r))
    }

    /// Whether the song uses the audio bus with this ID in the descriptor. This does not change while the plugin is active.
    pub fn has_bus(&self, id: u32) -> bool {
        let mut r = Reader::new(self.fixed[4]);
        (0..r.array().unwrap_or(0)).any(|_| {
            let mut found = false;
            let Some(mut map) = r.map() else { return false };
            while let Some(Some(key)) = r.next_key(&mut map) {
                let Some(value) = r.item() else { return false };
                found |= key == b"bus_id" && Reader::new(value).u32() == Some(id);
            }
            found
        })
    }

    pub fn parse(bytes: &'a [u8]) -> Result<Self, i32> {
        let mut r = Reader::new(bytes);
        let mut fixed: [&[u8]; 11] = [&[]; 11];
        let mut other = 0;
        let mut abi: &[u8] = &[];
        (|| {
            let mut map = r.map()?;
            while let Some(key) = r.next_key(&mut map)? {
                let value = r.item()?;
                if let Some(i) = FIXED.iter().position(|k| *k == key) {
                    fixed[i] = value;
                } else if OTHER.contains(&key) {
                    other += 1;
                    if key == b"abi" {
                        abi = value;
                    }
                } else if key != b"channel_context" && !key.starts_with(b"x-") {
                    return None;
                }
            }
            (r.at_end() && other == OTHER.len() && abi == [1]).then_some(())
        })()
        .ok_or(E_INVALID_ARGUMENT)?;
        let text = |i: usize| Reader::new(fixed[i]).text().ok_or(E_INVALID_ARGUMENT);
        let sample_rate = Reader::new(fixed[0]).f64().ok_or(E_INVALID_ARGUMENT)?;
        let max_frames = Reader::new(fixed[2]).u32().ok_or(E_INVALID_ARGUMENT)?;
        let offline = match text(3)? {
            b"offline" => true,
            b"realtime" | b"prefetch" => false,
            _ => return Err(E_INVALID_ARGUMENT),
        };
        if fixed[4..8].iter().any(|v| Reader::new(v).array().is_none()) || !(sample_rate > 0.0) || max_frames == 0 {
            return Err(E_INVALID_ARGUMENT);
        }
        let editor = match text(8)? {
            b"editor" => true,
            b"processor" => false,
            _ => return Err(E_INVALID_ARGUMENT),
        };
        let size = |i: usize| Reader::new(fixed[i]).u32().ok_or(E_INVALID_ARGUMENT);
        let (state_bytes, spare_bytes) = (size(9)?, size(10)?);
        let mut files = Reader::new(fixed[7]);
        if (0..files.array().unwrap_or(0)).any(|_| file(&mut files).is_none()) || (!editor && spare_bytes != 0) {
            return Err(E_INVALID_ARGUMENT);
        }
        match text(1)? {
            b"f32" => {}
            b"f64" => return Err(E_UNSUPPORTED),
            _ => return Err(E_INVALID_ARGUMENT),
        }
        // Keeps every size a plugin derives from the configuration far from overflow.
        if !(1_000.0..=1_536_000.0).contains(&sample_rate) || max_frames > 65_536 {
            return Err(E_UNSUPPORTED);
        }
        Ok(Self { sample_rate: sample_rate as f32, max_frames, offline, editor, state_bytes, spare_bytes, fixed })
    }
}

/// `{ name, size, slot? }`
fn file<'a>(r: &mut Reader<'a>) -> Option<(&'a str, u64)> {
    let (mut name, mut size) = (None, None);
    let mut map = r.map()?;
    while let Some(key) = r.next_key(&mut map)? {
        match key {
            b"name" => name = core::str::from_utf8(r.text()?).ok(),
            b"size" => size = Some(r.u64()?),
            b"slot" => drop(r.text()?),
            _ => return None,
        }
    }
    Some((name?, size?))
}
