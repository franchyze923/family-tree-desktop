//! GEDCOM files come in UTF-8, ASCII, Windows "ANSI" (cp1252), UTF-16, or ANSEL,
//! the old library encoding that classic Family Tree Maker used. Decode all of them to String.

pub fn decode(bytes: &[u8]) -> String {
    // Byte order marks first.
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return utf16(&bytes[2..], true);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return utf16(&bytes[2..], false);
    }
    // Peek at the header's CHAR line, which is plain ASCII in every single-byte encoding.
    let head: String = bytes.iter().take(4096).map(|&b| b as char).collect();
    let declared = head
        .lines()
        .find_map(|l| l.trim().strip_prefix("1 CHAR ").map(|v| v.trim().to_ascii_uppercase()))
        .unwrap_or_default();
    match declared.as_str() {
        "ANSEL" => ansel(bytes),
        "ANSI" | "WINDOWS-1252" | "CP1252" | "IBMPC" | "IBM WINDOWS" => cp1252(bytes),
        "UNICODE" | "UTF-16" => utf16(bytes, true),
        "UTF-8" | "UTF8" | "ASCII" => String::from_utf8_lossy(bytes).into_owned(),
        _ => match std::str::from_utf8(bytes) {
            Ok(s) => s.to_string(),
            Err(_) => cp1252(bytes),
        },
    }
}

fn utf16(bytes: &[u8], little_endian: bool) -> String {
    let units: Vec<u16> = bytes
        .chunks(2)
        .filter(|c| c.len() == 2)
        .map(|c| if little_endian { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
        .collect();
    String::from_utf16_lossy(&units)
}

fn cp1252(bytes: &[u8]) -> String {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
        '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    bytes
        .iter()
        .map(|&b| match b {
            0x80..=0x9F => HIGH[(b - 0x80) as usize],
            _ => b as char,
        })
        .collect()
}

/// ANSEL: single high-byte characters plus combining diacritics that come *before* the
/// letter they modify. We emit the letter followed by the Unicode combining mark.
fn ansel(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len());
    let mut pending: Vec<char> = Vec::new();
    for &b in bytes {
        if let Some(mark) = ansel_combining(b) {
            pending.push(mark);
            continue;
        }
        let ch = if b < 0x80 { b as char } else { ansel_char(b) };
        out.push(ch);
        for m in pending.drain(..) {
            out.push(m);
        }
    }
    out
}

fn ansel_char(b: u8) -> char {
    match b {
        0xA1 => 'Ł', 0xA2 => 'Ø', 0xA3 => 'Đ', 0xA4 => 'Þ', 0xA5 => 'Æ', 0xA6 => 'Œ', 0xA7 => 'ʹ', 0xA8 => '·',
        0xA9 => '♭', 0xAA => '®', 0xAB => '±', 0xAC => 'Ơ', 0xAD => 'Ư', 0xAE => 'ʼ',
        0xB0 => 'ʻ', 0xB1 => 'ł', 0xB2 => 'ø', 0xB3 => 'đ', 0xB4 => 'þ', 0xB5 => 'æ', 0xB6 => 'œ', 0xB7 => 'ʺ',
        0xB8 => 'ı', 0xB9 => '£', 0xBA => 'ð', 0xBC => 'ơ', 0xBD => 'ư', 0xBE => '□', 0xBF => '■',
        0xC0 => '°', 0xC1 => 'ℓ', 0xC2 => '℗', 0xC3 => '©', 0xC4 => '♯', 0xC5 => '¿', 0xC6 => '¡', 0xC7 => 'ß',
        0xC8 => '€', 0xCD => 'e', 0xCE => 'o', 0xCF => 'ß',
        _ => '\u{FFFD}',
    }
}

fn ansel_combining(b: u8) -> Option<char> {
    Some(match b {
        0xE0 => '\u{0309}', 0xE1 => '\u{0300}', 0xE2 => '\u{0301}', 0xE3 => '\u{0302}', 0xE4 => '\u{0303}',
        0xE5 => '\u{0304}', 0xE6 => '\u{0306}', 0xE7 => '\u{0307}', 0xE8 => '\u{0308}', 0xE9 => '\u{030C}',
        0xEA => '\u{030A}', 0xEB => '\u{FE20}', 0xEC => '\u{FE21}', 0xED => '\u{0315}', 0xEE => '\u{030B}',
        0xEF => '\u{0310}', 0xF0 => '\u{0327}', 0xF1 => '\u{0328}', 0xF2 => '\u{0323}', 0xF3 => '\u{0324}',
        0xF4 => '\u{0325}', 0xF5 => '\u{0333}', 0xF6 => '\u{0332}', 0xF7 => '\u{0326}', 0xF8 => '\u{031C}',
        0xF9 => '\u{032E}', 0xFA => '\u{FE22}', 0xFB => '\u{FE23}', 0xFE => '\u{0313}',
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_with_bom() {
        let s = decode("\u{FEFF}0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME José /Núñez/\n".as_bytes());
        assert!(s.contains("José /Núñez/"));
        assert!(!s.starts_with('\u{FEFF}'));
    }

    #[test]
    fn ansel_diacritics_move_after_the_letter() {
        // "1 CHAR ANSEL" then "Jose" with ANSEL acute (0xE2) before the e.
        let mut bytes = b"0 HEAD\n1 CHAR ANSEL\n0 @I1@ INDI\n1 NAME Jos".to_vec();
        bytes.push(0xE2);
        bytes.extend_from_slice(b"e /Smith/\n");
        let s = decode(&bytes);
        assert!(s.contains("Jose\u{0301} /Smith/"), "{s:?}");
    }

    #[test]
    fn ansi_high_bytes() {
        let mut bytes = b"0 HEAD\n1 CHAR ANSI\n0 @I1@ INDI\n1 NAME Ren".to_vec();
        bytes.push(0xE9); // é in cp1252
        bytes.extend_from_slice(b" /Dupont/\n");
        assert!(decode(&bytes).contains("René /Dupont/"));
    }

    #[test]
    fn undeclared_invalid_utf8_falls_back_to_cp1252() {
        let mut bytes = b"0 HEAD\n0 @I1@ INDI\n1 NAME Bj".to_vec();
        bytes.push(0xF6);
        bytes.extend_from_slice(b"rn /Berg/\n");
        assert!(decode(&bytes).contains("Björn /Berg/"));
    }
}
