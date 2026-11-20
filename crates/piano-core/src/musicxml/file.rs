//! Lấy chuỗi MusicXML từ bytes: `.mxl` (zip) hoặc XML thô (UTF-8, UTF-16 có BOM, Latin-1).

use std::io::{Cursor, Read};

use super::MusicXmlError;
use super::dom;

fn is_zip(bytes: &[u8]) -> bool {
    bytes.starts_with(b"PK\x03\x04")
}

/// Đổi bytes thành chuỗi: bỏ BOM UTF-8, giải UTF-16 (có BOM), không phải UTF-8 thì coi là Latin-1.
pub(crate) fn decode_text(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(rest).into_owned();
    }
    let utf16 = |rest: &[u8], le: bool| {
        let units: Vec<u16> = rest
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&c| {
                if le {
                    u16::from_le_bytes(c)
                } else {
                    u16::from_be_bytes(c)
                }
            })
            .collect();
        String::from_utf16_lossy(&units)
    };
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return utf16(rest, true);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return utf16(rest, false);
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => bytes.iter().map(|&b| char::from(b)).collect(),
    }
}

/// Đọc file chính trong `.mxl`: theo `META-INF/container.xml`, không có thì lấy file
/// `.xml`/`.musicxml` đầu tiên ngoài `META-INF`.
fn unzip(bytes: &[u8]) -> Result<Vec<u8>, MusicXmlError> {
    let zip_err = |e: zip::result::ZipError| MusicXmlError::Zip(e.to_string());
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(zip_err)?;
    let read = |archive: &mut zip::ZipArchive<Cursor<&[u8]>>, name: &str| {
        let mut file = archive.by_name(name).map_err(zip_err)?;
        let mut out = Vec::new();
        file.read_to_end(&mut out)
            .map_err(|e| MusicXmlError::Zip(e.to_string()))?;
        Ok::<_, MusicXmlError>(out)
    };

    let from_container = read(&mut archive, "META-INF/container.xml")
        .ok()
        .and_then(|c| dom::parse(&decode_text(&c)).ok())
        .and_then(|root| {
            root.path(&["rootfiles", "rootfile"])
                .into_iter()
                .filter(|r| {
                    r.attr("media-type")
                        .is_none_or(|m| m.contains("musicxml") || m.ends_with("xml"))
                })
                .find_map(|r| r.attr("full-path").map(str::to_string))
        });
    if let Some(path) = from_container
        && let Ok(data) = read(&mut archive, &path)
    {
        return Ok(data);
    }
    let fallback = archive
        .file_names()
        .filter(|n| {
            let lower = n.to_lowercase();
            !lower.starts_with("meta-inf/")
                && (lower.ends_with(".xml") || lower.ends_with(".musicxml"))
        })
        .min_by_key(|n| n.to_string())
        .map(str::to_string)
        .ok_or_else(|| MusicXmlError::Zip("không có file .xml nào trong .mxl".into()))?;
    read(&mut archive, &fallback)
}

/// Chuỗi MusicXML (đã giải nén nếu là `.mxl`).
pub fn musicxml_text(bytes: &[u8]) -> Result<String, MusicXmlError> {
    if is_zip(bytes) {
        Ok(decode_text(&unzip(bytes)?))
    } else {
        Ok(decode_text(bytes))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn make_zip(files: &[(&str, &str)]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut w = zip::ZipWriter::new(&mut buf);
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            for (name, content) in files {
                w.start_file(*name, opts).unwrap();
                w.write_all(content.as_bytes()).unwrap();
            }
            w.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn reads_rootfile_from_container() {
        let bytes = make_zip(&[
            ("a.xml", "<wrong/>"),
            (
                "META-INF/container.xml",
                r#"<container><rootfiles><rootfile full-path="score/main.musicxml"/></rootfiles></container>"#,
            ),
            ("score/main.musicxml", "<score-partwise/>"),
        ]);
        assert_eq!(musicxml_text(&bytes).unwrap(), "<score-partwise/>");
    }

    #[test]
    fn falls_back_to_first_xml_outside_meta_inf() {
        let bytes = make_zip(&[("META-INF/x.xml", "<no/>"), ("song.xml", "<yes/>")]);
        assert_eq!(musicxml_text(&bytes).unwrap(), "<yes/>");
    }

    #[test]
    fn decodes_utf16_and_bom() {
        let mut le = vec![0xFF, 0xFE];
        for u in "<a>ả</a>".encode_utf16() {
            le.extend(u.to_le_bytes());
        }
        assert_eq!(musicxml_text(&le).unwrap(), "<a>ả</a>");
        assert_eq!(musicxml_text(b"\xEF\xBB\xBF<a/>").unwrap(), "<a/>");
        assert_eq!(musicxml_text(b"<a>\xE9</a>").unwrap(), "<a>é</a>");
    }
}
