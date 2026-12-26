use core::mem::{offset_of, size_of};

pub const ABI_VERSION: u32 = 0x0001_0000;

pub const OK: i32 = 0;
pub const E_INVALID_ARGUMENT: i32 = -1;
pub const E_BAD_STATE: i32 = -2;
pub const E_UNSUPPORTED: i32 = -3;
pub const E_BUFFER_TOO_SMALL: i32 = -4;
pub const E_INCOMPATIBLE_LAYOUT: i32 = -5;
pub const E_OUT_OF_MEMORY: i32 = -6;
pub const E_ASSET_UNAVAILABLE: i32 = -8;
pub const E_INTERNAL: i32 = -9;
pub const E_CANCELLED: i32 = -10;

pub mod opcode {
    pub const GET_DESCRIPTOR: i32 = 1;
    pub const CONFIGURE: i32 = 2;
    pub const GET_ACTIVE_CONFIG: i32 = 3;
    pub const GET_PARAMETER_SNAPSHOT: i32 = 4;
    pub const SET_PARAMETER_VALUES: i32 = 9;
    pub const LOAD_FACTORY_PRESET: i32 = 10;
    pub const GET_PROGRAM_INFO: i32 = 20;
    pub const LOAD_PROGRAM: i32 = 21;
    pub const GET_STATE: i32 = 36;
    pub const SET_STATE: i32 = 37;
    pub const CHECK_STATE: i32 = 38;
    pub const LIST_FILES: i32 = 39;
    pub const GET_FILE: i32 = 40;
    pub const SET_FILE: i32 = 41;
    pub const RUN_COMMAND: i32 = 42;
    pub const UI_EVENTS: i32 = 43;
    pub const GET_UI_OUTPUT: i32 = 44;
}

pub mod event_kind {
    pub const NOTE_ON: u16 = 1;
    pub const NOTE_OFF: u16 = 2;
    pub const NOTE_EXPRESSION: u16 = 3;
    pub const CONTROLLER: u16 = 4;
    pub const PROGRAM_CHANGE: u16 = 5;
    pub const VOCAL_LYRIC: u16 = 17;
}

/// `SoraotoHostRequestV1.kind`: the plugin asks for its screen.
pub const REQUEST_OPEN_EDITOR: u32 = 35;

/// `SoraotoProcessBlockV1.process_status_flags`
pub const STATUS_WANTS_SLEEP: u32 = 1;

/// Result of `soraoto_plugin_layout` (§23.1.3).
#[repr(C)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct SoraotoInstanceLayoutV1 {
    pub size: u32,
    pub align: u32,
}

#[repr(C)]
#[derive(Copy, Clone)]
pub struct SoraotoAudioBusBufferV1 {
    pub bus_id: u32,
    pub channel_count: u32,
    pub channels_ptr: u32,
    pub flags: u32,
    pub silence_mask: u64,
    pub reserved: u64,
}

#[repr(C)]
#[derive(Copy, Clone)]
pub struct SoraotoParameterPointV1 {
    pub parameter_id: u32,
    pub sample_offset: u32,
    pub normalized_value: f64,
    pub gesture_id: u64,
}

#[repr(C)]
#[derive(Copy, Clone)]
pub struct SoraotoRealtimeEventV1 {
    pub kind: u16,
    pub flags: u16,
    pub size: u32,
    pub bus_id: u32,
    pub sample_offset: u32,
    pub event_id: u64,
    pub payload: [u8; 40],
}

#[repr(C)]
#[derive(Copy, Clone)]
pub struct SoraotoProcessContextV1 {
    pub size: u32,
    pub valid_flags: u32,
    pub state_flags: u64,
    pub project_sample: i64,
    pub continuous_sample: i64,
    pub beat_position: f64,
    pub bar_start_beat: f64,
    pub tempo_bpm: f64,
    pub cycle_start_beat: f64,
    pub cycle_end_beat: f64,
    pub time_sig_num: u32,
    pub time_sig_den: u32,
    pub system_time_ns: i64,
    pub smpte_offset_subframes: i32,
    pub frame_rate_num: u32,
    pub frame_rate_den: u32,
    pub frame_rate_flags: u32,
    pub samples_to_next_clock: i32,
    pub input_presentation_latency_samples: u32,
    pub output_presentation_latency_samples: u32,
    pub transport_epoch: u32,
    pub chord_key_pitch_class: u8,
    pub chord_bass_pitch_class: u8,
    pub chord_interval_mask: u16,
    pub scale_root_pitch_class: u8,
    pub reserved0: u8,
    pub scale_pitch_class_mask: u16,
    pub channel_context_revision: u64,
    pub reserved: [u8; 56],
}

#[repr(C)]
#[derive(Copy, Clone)]
pub struct SoraotoProcessBlockV1 {
    pub size: u32,
    pub abi_version: u32,
    pub num_frames: u32,
    pub flags: u32,
    pub audio_inputs_ptr: u32,
    pub audio_inputs_count: u32,
    pub audio_outputs_ptr: u32,
    pub audio_outputs_count: u32,
    pub input_events_ptr: u32,
    pub input_events_count: u32,
    pub output_events_ptr: u32,
    pub output_events_capacity: u32,
    pub output_events_count: u32,
    pub reserved0: u32,
    pub input_params_ptr: u32,
    pub input_params_count: u32,
    pub output_params_ptr: u32,
    pub output_params_capacity: u32,
    pub output_params_count: u32,
    pub reserved1: u32,
    pub modulations_ptr: u32,
    pub modulations_count: u32,
    pub context_ptr: u32,
    pub reserved2: u32,
    pub input_blob_ptr: u32,
    pub input_blob_size: u32,
    pub output_blob_ptr: u32,
    pub output_blob_capacity: u32,
    pub output_blob_size: u32,
    pub reserved3: u32,
    pub asset_requests_ptr: u32,
    pub asset_requests_capacity: u32,
    pub asset_requests_count: u32,
    pub asset_completions_ptr: u32,
    pub asset_completions_count: u32,
    pub host_requests_ptr: u32,
    pub host_requests_capacity: u32,
    pub host_requests_count: u32,
    pub process_status_flags: u32,
    pub reserved4: u32,
    pub data_exchange_packets_ptr: u32,
    pub data_exchange_packets_capacity: u32,
    pub data_exchange_packets_count: u32,
    pub reserved5: u32,
}

const _: () = {
    assert!(size_of::<SoraotoInstanceLayoutV1>() == 8);
    assert!(size_of::<SoraotoAudioBusBufferV1>() == 32);
    assert!(size_of::<SoraotoParameterPointV1>() == 24);
    assert!(size_of::<SoraotoRealtimeEventV1>() == 64);
    assert!(size_of::<SoraotoProcessContextV1>() == 192);
    assert!(size_of::<SoraotoProcessBlockV1>() == 176);
    assert!(offset_of!(SoraotoProcessBlockV1, input_params_ptr) == 56);
    assert!(offset_of!(SoraotoProcessBlockV1, data_exchange_packets_count) == 168);
};

impl SoraotoRealtimeEventV1 {
    /// Payload field at `offset` bytes from the start of the event, as in §29.6.
    pub fn u32_at(&self, offset: usize) -> u32 {
        u32::from_le_bytes(self.bytes(offset))
    }
    pub fn u16_at(&self, offset: usize) -> u16 {
        u16::from_le_bytes(self.bytes(offset))
    }
    pub fn f32_at(&self, offset: usize) -> f32 {
        f32::from_le_bytes(self.bytes(offset))
    }
    pub fn f64_at(&self, offset: usize) -> f64 {
        f64::from_le_bytes(self.bytes(offset))
    }
    fn bytes<const N: usize>(&self, offset: usize) -> [u8; N] {
        core::array::from_fn(|i| self.payload[offset - 24 + i])
    }
}
