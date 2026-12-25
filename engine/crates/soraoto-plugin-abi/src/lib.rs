//! Plugin ABI 1.0 wire types and the Deterministic CBOR Profile 1 codec.
//! Specification: `docs/specs/soraotoDSL/spec/03-plugin-model.md` §23, `04-realtime-abi.md` §29 and §61.
#![cfg_attr(not(test), no_std)]

pub mod abi;
pub mod cbor;
