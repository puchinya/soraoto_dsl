//! Services of the Host (§23.2) for work outside of `process`. A plugin that does not use them does not import them.
use soraoto_plugin_abi::abi::*;

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "soraoto_host_v1")]
extern "C" {
    fn asset_open(uri: *const u8, len: u32) -> i32;
    fn asset_size(handle: i32) -> i64;
    fn asset_read(handle: i32, offset: i64, to: *mut u8, len: u32) -> i32;
    fn asset_close(handle: i32);
    fn progress_begin(kind: i32, title: *const u8, len: u32) -> i64;
    fn progress_update(id: i64, normalized: f64) -> i32;
    fn progress_end(id: i64, status: i32) -> i32;
}

/// Tests of a crate run without a Host.
#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::missing_safety_doc)]
mod none {
    use super::*;
    pub unsafe fn asset_open(_: *const u8, _: u32) -> i32 {
        E_ASSET_UNAVAILABLE
    }
    pub unsafe fn asset_size(_: i32) -> i64 {
        E_ASSET_UNAVAILABLE as i64
    }
    pub unsafe fn asset_read(_: i32, _: i64, _: *mut u8, _: u32) -> i32 {
        E_ASSET_UNAVAILABLE
    }
    pub unsafe fn asset_close(_: i32) {}
    pub unsafe fn progress_begin(_: i32, _: *const u8, _: u32) -> i64 {
        1
    }
    pub unsafe fn progress_update(_: i64, _: f64) -> i32 {
        OK
    }
    pub unsafe fn progress_end(_: i64, _: i32) -> i32 {
        OK
    }
}
#[cfg(not(target_arch = "wasm32"))]
use none::*;

/// An open file of the song, the user or the plugin. Closes itself.
pub struct Asset(i32);

impl Asset {
    /// `uri` is what `SET_FILE` or a command gave, or `plugin://<id>/<path>`.
    pub fn open(uri: &str) -> Result<Self, i32> {
        // SAFETY: the Host reads the text during the call.
        match unsafe { asset_open(uri.as_ptr(), uri.len() as u32) } {
            handle if handle > 0 => Ok(Self(handle)),
            status => Err(status),
        }
    }
    pub fn size(&self) -> Result<u64, i32> {
        // SAFETY: the handle is open.
        let size = unsafe { asset_size(self.0) };
        u64::try_from(size).map_err(|_| size as i32)
    }
    /// Reads until `into` is full or the file ends. Returns the number of bytes.
    pub fn read(&self, offset: u64, into: &mut [u8]) -> Result<usize, i32> {
        let mut done = 0;
        while done < into.len() {
            let rest = &mut into[done..];
            // SAFETY: the Host writes at most `rest.len()` bytes during the call.
            match unsafe { asset_read(self.0, (offset + done as u64) as i64, rest.as_mut_ptr(), rest.len().min(1 << 20) as u32) } {
                0 => break,
                n if n < 0 => return Err(n),
                n => done += n as usize,
            }
        }
        Ok(done)
    }
}

impl Drop for Asset {
    fn drop(&mut self) {
        // SAFETY: the handle is open.
        unsafe { asset_close(self.0) }
    }
}

/// Tells the user how far a long command is.
pub struct Progress(i64);

impl Progress {
    pub fn begin(title: &str) -> Self {
        // SAFETY: the Host reads the text during the call.
        Self(unsafe { progress_begin(0, title.as_ptr(), title.len() as u32) })
    }
    /// `Err(E_CANCELLED)` when the user no longer wants the result. Return it, with nothing changed.
    pub fn update(&self, normalized: f64) -> Result<(), i32> {
        // SAFETY: a call without memory.
        match unsafe { progress_update(self.0, normalized) } {
            E_CANCELLED => Err(E_CANCELLED),
            _ => Ok(()),
        }
    }
}

impl Drop for Progress {
    fn drop(&mut self) {
        // SAFETY: a call without memory.
        unsafe { progress_end(self.0, OK) };
    }
}
