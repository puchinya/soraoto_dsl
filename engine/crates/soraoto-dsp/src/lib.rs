//! SIMD math and small building blocks shared by the engine and its plugins.
//! Every function gives the same bits on wasm32 and natively, so native tests cover the wasm build.
#![cfg_attr(not(test), no_std)]

pub mod biquad;
pub mod curve;
pub mod delay;
pub mod lfo;
pub mod math;
pub mod math64;
pub mod oversample;
pub mod rest;
pub mod rng;
pub mod simd;
pub mod svf;
mod zeroed;

pub use zeroed::Zeroed;
