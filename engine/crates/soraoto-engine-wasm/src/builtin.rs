//! The effects linked into the engine. Add one with its crate and a line in `effects!`.
//!
//! The host creates them through the `builtin_*` exports, which follow the exports of a plugin module (spec §23)
//! with the number of the effect in front. `Thread::process` calls them directly.
use soraoto_plugin_abi::abi::*;
use soraoto_plugin_sdk::{raw, Metadata, Plugin, StereoBus};

macro_rules! effects {
    ($($number:literal $name:literal $plugin:ty,)*) => {
        const EFFECTS: &[(&str, &Metadata)] = &[$(($name, <$plugin as Plugin>::METADATA)),*];

        /// Runs `$body` with the type `$p` of the effect `$kind`.
        macro_rules! with {
            ($kind:expr, $p:ident, $body:expr) => {
                match $kind {
                    $($number => { type $p = $plugin; $body })*
                    _ => E_INVALID_ARGUMENT.into(),
                }
            };
        }
    };
}

effects! {
    0 "builtin:soraoto/gain" soraoto_fx_gain::Gain,
    1 "builtin:soraoto/channel-strip" soraoto_fx_channel_strip::ChannelStrip,
    2 "builtin:soraoto/sidechain" soraoto_fx_sidechain::Sidechain,
    3 "builtin:soraoto/reverb" soraoto_fx_reverb::Reverb,
    4 "builtin:soraoto/stereo-delay" soraoto_fx_stereo_delay::StereoDelay,
    5 "builtin:soraoto/master-limiter" soraoto_fx_master_limiter::MasterLimiter,
    6 "builtin:soraoto/compressor" soraoto_fx_compressor::Compressor,
    7 "builtin:soraoto/eq" soraoto_fx_eq::Eq,
    8 "builtin:soraoto/delay" soraoto_fx_delay::Delay,
    9 "builtin:soraoto/distortion" soraoto_fx_distortion::Distortion,
    10 "builtin:soraoto/chorus" soraoto_fx_chorus::Chorus,
    11 "builtin:soraoto/noise-gate" soraoto_fx_noise_gate::NoiseGate,
    12 "builtin:soraoto/flanger" soraoto_fx_flanger::Flanger,
    13 "builtin:soraoto/phaser" soraoto_fx_phaser::Phaser,
    14 "builtin:soraoto/tremolo" soraoto_fx_tremolo::Tremolo,
    15 "builtin:soraoto/auto-filter" soraoto_fx_auto_filter::AutoFilter,
    16 "builtin:soraoto/expander" soraoto_fx_expander::Expander,
    17 "builtin:soraoto/de-esser" soraoto_fx_de_esser::DeEsser,
    18 "builtin:soraoto/enveloper" soraoto_fx_enveloper::Enveloper,
    19 "builtin:soraoto/multiband-compressor" soraoto_fx_multiband_compressor::MultibandCompressor,
    20 "builtin:soraoto/amp-simulator" soraoto_fx_amp_simulator::AmpSimulator,
    21 "builtin:soraoto/bitcrusher" soraoto_fx_bitcrusher::Bitcrusher,
    22 "builtin:soraoto/exciter" soraoto_fx_exciter::Exciter,
    23 "builtin:soraoto/pitch-shifter" soraoto_fx_pitch_shifter::PitchShifter,
}

/// Result of a processing call, or an ABI status.
struct Outcome(Result<bool, i32>);
impl From<i32> for Outcome {
    fn from(status: i32) -> Self {
        Self(Err(status))
    }
}

pub unsafe fn process(kind: u32, inst: *mut u8, frames: u32, inputs: &[StereoBus], output: StereoBus, events: &[SoraotoRealtimeEventV1], points: &[SoraotoParameterPointV1], context: &SoraotoProcessContextV1) -> Result<bool, i32> {
    let outcome: Outcome = with!(kind, P, Outcome(raw::process_linked::<P>(inst, frames, inputs, output, events, points, context)));
    outcome.0
}

pub unsafe fn reset(kind: u32, inst: *mut u8) -> i32 {
    with!(kind, P, {
        raw::stop_processing::<P>(inst);
        raw::reset::<P>(inst);
        raw::start_processing::<P>(inst)
    })
}

/// Writes address and length of the identifier and of the descriptor. Returns 0 behind the last effect.
#[no_mangle]
pub unsafe extern "C" fn builtin_describe(kind: u32, out: *mut [u32; 4]) -> u32 {
    let Some((name, meta)) = EFFECTS.get(kind as usize) else { return 0 };
    *out = [name.as_ptr() as u32, name.len() as u32, meta.descriptor.as_ptr() as u32, meta.descriptor.len() as u32];
    1
}
#[no_mangle]
pub unsafe extern "C" fn builtin_layout(kind: u32, config: *const u8, len: u32, out: *mut SoraotoInstanceLayoutV1) -> i32 {
    with!(kind, P, raw::layout::<P>(config, len, out))
}
#[no_mangle]
pub unsafe extern "C" fn builtin_create(kind: u32, inst: *mut u8, config: *const u8, len: u32) -> i32 {
    with!(kind, P, raw::create::<P>(inst, config, len))
}
#[no_mangle]
pub unsafe extern "C" fn builtin_control(kind: u32, inst: *mut u8, opcode: i32, request: *const u8, request_len: u32, response: *mut u8, capacity: u32) -> i32 {
    with!(kind, P, raw::control::<P>(inst, opcode, request, request_len, response, capacity))
}
#[no_mangle]
pub unsafe extern "C" fn builtin_activate(kind: u32, inst: *mut u8) -> i32 {
    with!(kind, P, raw::activate::<P>(inst))
}
#[no_mangle]
pub unsafe extern "C" fn builtin_start_processing(kind: u32, inst: *mut u8) -> i32 {
    with!(kind, P, raw::start_processing::<P>(inst))
}
#[no_mangle]
pub unsafe extern "C" fn builtin_latency_samples(kind: u32, inst: *mut u8) -> i32 {
    with!(kind, P, raw::latency::<P>(inst))
}
