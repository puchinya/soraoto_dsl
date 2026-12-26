//! The ZIP of `soraoto.archive` (§70.1). Files are stored as they are, in the order of their paths, so that it is
//! the same on every computer.
use std::{fs, path::Path};

const FOLDERS: [&str; 3] = ["ui/", "resources/", "docs/"];
const MOST_BYTES: usize = 64 << 20;
const MOST_FILES: usize = 4096;

/// Path and content of every file.
pub fn read(folder: &Path) -> Vec<(String, Vec<u8>)> {
    let mut files = Vec::new();
    add(folder, "", &mut files);
    files.sort();
    assert!(files.len() <= MOST_FILES && files.iter().map(|f| f.1.len()).sum::<usize>() <= MOST_BYTES, "archive: at most {MOST_FILES} files and 64 MiB");
    for (path, _) in &files {
        assert!(FOLDERS.iter().any(|f| path.starts_with(f)), "archive: {path} is not in ui, resources or docs");
    }
    files
}

fn add(folder: &Path, prefix: &str, files: &mut Vec<(String, Vec<u8>)>) {
    for entry in fs::read_dir(folder).unwrap_or_else(|e| panic!("{}: {e}", folder.display())) {
        let entry = entry.unwrap();
        let name = entry.file_name().into_string().expect("a file name must be Unicode");
        if name.starts_with('.') {
            continue;
        }
        if entry.path().is_dir() {
            add(&entry.path(), &format!("{prefix}{name}/"), files);
        } else {
            files.push((format!("{prefix}{name}"), fs::read(entry.path()).unwrap()));
        }
    }
}

fn crc(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(!0u32, |c, b| (0..8).fold(c ^ *b as u32, |c, _| (c >> 1) ^ (0xedb8_8320 & (c & 1).wrapping_neg())))
}

pub fn pack(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let (mut out, mut list) = (Vec::new(), Vec::new());
    for (path, bytes) in files {
        let at = out.len() as u32;
        // Version 2.0, UTF-8 names, stored, 1980-01-01.
        let mut head = Vec::new();
        head.extend([20u16, 0x800, 0, 0, 0x21].iter().flat_map(|v| v.to_le_bytes()));
        head.extend([crc(bytes), bytes.len() as u32, bytes.len() as u32].iter().flat_map(|v| v.to_le_bytes()));
        head.extend([path.len() as u16, 0].iter().flat_map(|v| v.to_le_bytes()));
        out.extend(b"PK\x03\x04");
        out.extend(&head);
        out.extend(path.as_bytes());
        out.extend(bytes);
        list.extend(b"PK\x01\x02\x14\x00");
        list.extend(&head);
        list.extend([0u8; 10]);
        list.extend(at.to_le_bytes());
        list.extend(path.as_bytes());
    }
    let (at, count) = (out.len() as u32, files.len() as u16);
    out.extend(&list);
    out.extend(b"PK\x05\x06\0\0\0\0");
    out.extend([count, count].iter().flat_map(|v| v.to_le_bytes()));
    out.extend([list.len() as u32, at].iter().flat_map(|v| v.to_le_bytes()));
    out.extend([0, 0]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksums() {
        assert_eq!(crc(b"123456789"), 0xcbf4_3926);
    }
}
