//! The playback engine without any platform code: graph, scheduler, mixer, notes, automation, transport.
//! Memory is allocated only while a song is prepared.
#![cfg_attr(not(test), no_std)]
extern crate alloc;

pub mod clips;
mod curve;
pub mod engine;
pub mod graph;
mod notes;
pub mod plan;
pub mod rendered;
pub mod time;
