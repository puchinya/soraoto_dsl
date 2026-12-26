//! Reader and writer for Soraoto Deterministic CBOR Profile 1 (§61.1).
//! The reader rejects every encoding that is not the canonical one, except Unicode normalisation.

#[derive(Clone)]
pub struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

/// Iterates over the entries of a map whose keys must be strictly ascending.
pub struct Map<'a> {
    left: u64,
    last: Option<&'a [u8]>,
}

impl<'a> Reader<'a> {
    pub fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    pub fn at_end(&self) -> bool {
        self.pos == self.data.len()
    }

    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let end = self.pos.checked_add(n)?;
        let out = self.data.get(self.pos..end)?;
        self.pos = end;
        Some(out)
    }

    fn head(&mut self) -> Option<(u8, u64)> {
        let b = self.take(1)?[0];
        let (major, info) = (b >> 5, b & 31);
        if major == 7 {
            return match info {
                20..=22 => Some((7, info as u64)),
                27 => {
                    let bits = u64::from_be_bytes(self.take(8)?.try_into().ok()?);
                    let v = f64::from_bits(bits);
                    (v.is_finite() && bits != 1 << 63).then_some((8, bits))
                }
                _ => None,
            };
        }
        let value = match info {
            0..=23 => return Some((major, info as u64)),
            24..=27 => self.take(1 << (info - 24))?.iter().fold(0u64, |v, &x| (v << 8) | x as u64),
            _ => return None,
        };
        let minimum = [24, 0x100, 0x1_0000, 0x1_0000_0000][(info - 24) as usize];
        (value >= minimum && major != 6).then_some((major, value))
    }

    fn expect(&mut self, major: u8) -> Option<u64> {
        let (m, v) = self.head()?;
        (m == major).then_some(v)
    }

    pub fn u32(&mut self) -> Option<u32> {
        self.expect(0)?.try_into().ok()
    }

    pub fn u64(&mut self) -> Option<u64> {
        self.expect(0)
    }

    pub fn f64(&mut self) -> Option<f64> {
        self.expect(8).map(f64::from_bits)
    }

    pub fn text(&mut self) -> Option<&'a [u8]> {
        let n = self.expect(3)?;
        let text = self.take(n.try_into().ok()?)?;
        core::str::from_utf8(text).ok()?;
        Some(text)
    }

    pub fn bytes(&mut self) -> Option<&'a [u8]> {
        let n = self.expect(2)?;
        self.take(n.try_into().ok()?)
    }

    /// Any integer or float, as a float.
    pub fn number(&mut self) -> Option<f64> {
        match self.head()? {
            (0, v) => Some(v as f64),
            (1, v) => Some(-1.0 - v as f64),
            (8, bits) => Some(f64::from_bits(bits)),
            _ => None,
        }
    }

    pub fn bool(&mut self) -> Option<bool> {
        match self.head()? {
            (7, 20) => Some(false),
            (7, 21) => Some(true),
            _ => None,
        }
    }

    pub fn position(&self) -> usize {
        self.pos
    }

    /// Whether the next item is a Float64.
    pub fn is_float(&self) -> bool {
        self.data.get(self.pos) == Some(&0xfb)
    }

    /// Major type of the next item: 4 for an array.
    pub fn major(&self) -> Option<u8> {
        self.data.get(self.pos).map(|b| b >> 5)
    }

    pub fn null(&mut self) -> Option<()> {
        (self.expect(7)? == 22).then_some(())
    }

    pub fn array(&mut self) -> Option<u64> {
        self.expect(4)
    }

    pub fn map(&mut self) -> Option<Map<'a>> {
        Some(Map { left: self.expect(5)?, last: None })
    }

    /// Next key, `Some(None)` at the end of the map, `None` on malformed input.
    pub fn next_key(&mut self, map: &mut Map<'a>) -> Option<Option<&'a [u8]>> {
        if map.left == 0 {
            return Some(None);
        }
        map.left -= 1;
        let key = self.text()?;
        if map.last.is_some_and(|last| last >= key) {
            return None;
        }
        map.last = Some(key);
        Some(Some(key))
    }

    /// Validates one item, with at most 32 levels of lists and maps, and returns its bytes.
    pub fn item(&mut self) -> Option<&'a [u8]> {
        let start = self.pos;
        self.skip(32)?;
        Some(&self.data[start..self.pos])
    }

    fn skip(&mut self, depth: u32) -> Option<()> {
        let inner = depth.checked_sub(1);
        let mark = self.pos;
        match self.head()? {
            (2, n) => {
                self.take(n.try_into().ok()?)?;
            }
            (3, _) => {
                self.pos = mark;
                self.text()?;
            }
            (4, n) => {
                let inner = inner?;
                for _ in 0..n {
                    self.skip(inner)?;
                }
            }
            (5, _) => {
                let inner = inner?;
                self.pos = mark;
                let mut map = self.map()?;
                while self.next_key(&mut map)?.is_some() {
                    self.skip(inner)?;
                }
            }
            _ => {}
        }
        Some(())
    }
}

/// Writes into `out`, or only counts when `out` is `None`.
pub struct Writer<'a> {
    out: Option<&'a mut [u8]>,
    pos: usize,
}

impl<'a> Writer<'a> {
    pub fn new(out: Option<&'a mut [u8]>) -> Self {
        Self { out, pos: 0 }
    }

    /// Bytes the document needs. Writing stops at the end of the buffer but counting does not.
    pub fn len(&self) -> usize {
        self.pos
    }

    pub fn is_empty(&self) -> bool {
        self.pos == 0
    }

    pub fn raw(&mut self, bytes: &[u8]) {
        let end = self.pos + bytes.len();
        if let Some(out) = self.out.as_deref_mut().and_then(|o| o.get_mut(self.pos..end)) {
            out.copy_from_slice(bytes);
        }
        self.pos = end;
    }

    fn head(&mut self, major: u8, value: u64) {
        let bytes = value.to_be_bytes();
        let (info, from) = match value {
            0..=23 => return self.raw(&[(major << 5) | value as u8]),
            24..=0xff => (24, 7),
            0x100..=0xffff => (25, 6),
            0x1_0000..=0xffff_ffff => (26, 4),
            _ => (27, 0),
        };
        self.raw(&[(major << 5) | info]);
        self.raw(&bytes[from..]);
    }

    pub fn u32(&mut self, v: u32) {
        self.u64(v as u64);
    }
    pub fn u64(&mut self, v: u64) {
        self.head(0, v);
    }
    pub fn i64(&mut self, v: i64) {
        self.head((v < 0) as u8, if v < 0 { !v as u64 } else { v as u64 });
    }
    pub fn bool(&mut self, v: bool) {
        self.raw(&[0xf4 + v as u8]);
    }
    pub fn null(&mut self) {
        self.raw(&[0xf6]);
    }
    pub fn bytes(&mut self, v: &[u8]) {
        self.head(2, v.len() as u64);
        self.raw(v);
    }
    /// `n` bytes that `fill` writes. It is not called when they are only counted or do not fit.
    pub fn bytes_with(&mut self, n: usize, fill: impl FnOnce(&mut [u8])) {
        self.head(2, n as u64);
        let end = self.pos + n;
        if let Some(out) = self.out.as_deref_mut().and_then(|o| o.get_mut(self.pos..end)) {
            fill(out);
        }
        self.pos = end;
    }
    pub fn f64(&mut self, v: f64) {
        self.raw(&[0xfb]);
        self.raw(&(if v == 0.0 { 0.0 } else { v }).to_bits().to_be_bytes());
    }
    pub fn text(&mut self, v: &str) {
        self.head(3, v.len() as u64);
        self.raw(v.as_bytes());
    }
    pub fn array(&mut self, n: usize) {
        self.head(4, n as u64);
    }
    pub fn map(&mut self, n: usize) {
        self.head(5, n as u64);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid(bytes: &[u8]) -> bool {
        let mut r = Reader::new(bytes);
        r.item().is_some() && r.at_end()
    }

    #[test]
    fn round_trip() {
        let mut buf = [0u8; 64];
        let mut w = Writer::new(Some(&mut buf));
        w.map(2);
        w.text("a");
        w.u32(70_000);
        w.text("b");
        w.f64(-0.0);
        let n = w.len();
        let mut r = Reader::new(&buf[..n]);
        let mut m = r.map().unwrap();
        assert_eq!(r.next_key(&mut m), Some(Some(&b"a"[..])));
        assert_eq!(r.u32(), Some(70_000));
        assert_eq!(r.next_key(&mut m), Some(Some(&b"b"[..])));
        assert_eq!(r.f64().map(f64::to_bits), Some(0));
        assert_eq!(r.next_key(&mut m), Some(None));
        assert!(r.at_end());
    }

    #[test]
    fn numbers_and_bools() {
        let mut r = Reader::new(&[0x05, 0x24, 0xfb, 0x3f, 0xf8, 0, 0, 0, 0, 0, 0, 0xf5, 0xf6]);
        assert_eq!((r.number(), r.number(), r.number(), r.bool(), r.bool()), (Some(5.0), Some(-5.0), Some(1.5), Some(true), None));
    }

    #[test]
    fn whole_numbers_and_bytes() {
        let mut buf = [0u8; 40];
        let mut w = Writer::new(Some(&mut buf));
        w.array(5);
        w.i64(-1);
        w.i64(i64::MIN);
        w.u64(u64::MAX);
        w.bytes_with(3, |b| b.copy_from_slice(&[1, 2, 3]));
        w.bool(true);
        let n = w.len();
        assert!(valid(&buf[..n]));
        let mut r = Reader::new(&buf[..n]);
        assert_eq!((r.array(), r.number(), r.number(), r.u64(), r.bytes(), r.bool()), (Some(5), Some(-1.0), Some(i64::MIN as f64), Some(u64::MAX), Some(&[1u8, 2, 3][..]), Some(true)));
    }

    #[test]
    fn counts_past_the_buffer() {
        let mut buf = [0u8; 2];
        let mut w = Writer::new(Some(&mut buf));
        w.text("abcdef");
        assert_eq!(w.len(), 7);
        assert_eq!(buf, [0x66, 0]);
    }

    #[test]
    fn rejects_non_canonical_input() {
        assert!(valid(&[0xf6]));
        assert!(valid(&[0xa2, 0x61, b'a', 0x01, 0x61, b'b', 0x02]));
        for bad in [
            &[][..],
            &[0x18, 0x17],                               // not the shortest integer
            &[0x19, 0x00, 0xff],                         // not the shortest integer
            &[0xa2, 0x61, b'b', 0x01, 0x61, b'a', 0x02], // key order
            &[0xa2, 0x61, b'a', 0x01, 0x61, b'a', 0x02], // duplicate key
            &[0xa1, 0x01, 0x01],                         // key is not text
            &[0x9f, 0xff],                               // indefinite length
            &[0xc0, 0x60],                               // tag
            &[0xf9, 0x3c, 0x00],                         // half float
            &[0xfb, 0x80, 0, 0, 0, 0, 0, 0, 0],          // negative zero
            &[0xfb, 0x7f, 0xf0, 0, 0, 0, 0, 0, 0],       // infinity
            &[0x61, 0xff],                               // invalid UTF-8
            &[0x62, b'a'],                               // truncated
            &[0x01, 0x01],                               // trailing data
        ] {
            assert!(!valid(bad), "{bad:?}");
        }
        let nested = |n: usize| {
            let mut v = [0x81; 40];
            v[n] = 1;
            valid(&v[..=n])
        };
        assert!(nested(32) && !nested(33));
    }
}
