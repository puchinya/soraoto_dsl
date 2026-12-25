/// Position arithmetic for a circular delay line of power-of-two length.
/// The samples stay in memory owned by the caller.
#[derive(Copy, Clone)]
pub struct DelayLine {
    mask: usize,
    write: usize,
}

impl DelayLine {
    /// Buffer length for delays of up to `max_delay` samples.
    pub const fn len_for(max_delay: usize) -> usize {
        (max_delay + 1).next_power_of_two()
    }

    /// `len` must be a power of two.
    pub fn new(len: usize) -> Self {
        assert!(len.is_power_of_two());
        Self { mask: len - 1, write: 0 }
    }

    /// Sample written `delay` pushes ago; 1 is the most recent.
    #[inline(always)]
    pub fn read(&self, buffer: &[f32], delay: usize) -> f32 {
        buffer[self.write.wrapping_sub(delay) & self.mask]
    }

    #[inline(always)]
    pub fn push(&mut self, buffer: &mut [f32], value: f32) {
        self.write(buffer, value);
        self.advance();
    }

    /// `push` in two steps, for several buffers that share one position.
    #[inline(always)]
    pub fn write(&self, buffer: &mut [f32], value: f32) {
        buffer[self.write & self.mask] = value;
    }
    #[inline(always)]
    pub fn advance(&mut self) {
        self.write = self.write.wrapping_add(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delays_by_the_requested_length() {
        let mut buffer = vec![0.0; DelayLine::len_for(5)];
        let mut line = DelayLine::new(buffer.len());
        for i in 1..=20 {
            line.push(&mut buffer, i as f32);
            for d in 1..=5.min(i) {
                assert_eq!(line.read(&buffer, d), (i + 1 - d) as f32);
            }
        }
    }
}
