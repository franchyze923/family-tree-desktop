//! Turn a photo file into what we store: a resized JPEG plus a small thumbnail,
//! both with the camera's rotation applied so sideways phone photos come out upright.

use std::io::Cursor;
use std::path::Path;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageDecoder, ImageReader};

use crate::error::{AppError, AppResult};

pub const MAX_EDGE: u32 = 2400;
pub const THUMB_EDGE: u32 = 320;

pub struct ProcessedImage {
    pub original: Vec<u8>,
    pub thumbnail: Vec<u8>,
    pub mime: &'static str,
    pub width: u32,
    pub height: u32,
}

fn decode(bytes: &[u8]) -> AppResult<DynamicImage> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| AppError::Invalid(format!("Could not read that photo: {e}")))?;
    let mut decoder = reader.into_decoder().map_err(|e| AppError::Invalid(format!("Could not read that photo: {e}")))?;
    let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| AppError::Invalid(format!("Could not read that photo: {e}")))?;
    img.apply_orientation(orientation);
    Ok(img)
}

fn to_jpeg(img: &DynamicImage, quality: u8) -> AppResult<Vec<u8>> {
    let rgb = img.to_rgb8();
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, quality)
        .encode_image(&rgb)
        .map_err(|e| AppError::Other(format!("Could not save the photo: {e}")))?;
    Ok(out)
}

pub fn process_bytes(bytes: &[u8]) -> AppResult<ProcessedImage> {
    let img = if is_heic_bytes(bytes) { decode_heic(bytes)? } else { decode(bytes)? };
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 {
        return Err(AppError::Invalid("That photo is empty.".into()));
    }
    let stored = if w.max(h) > MAX_EDGE { img.resize(MAX_EDGE, MAX_EDGE, FilterType::Triangle) } else { img.clone() };
    let thumb = img.resize(THUMB_EDGE, THUMB_EDGE, FilterType::Triangle);
    Ok(ProcessedImage {
        original: to_jpeg(&stored, 88)?,
        thumbnail: to_jpeg(&thumb, 80)?,
        mime: "image/jpeg",
        width: stored.width(),
        height: stored.height(),
    })
}

/// HEIF container: an `ftyp` box whose brands include a HEIC/HEIF family brand.
pub fn is_heic_bytes(bytes: &[u8]) -> bool {
    if bytes.len() < 16 || &bytes[4..8] != b"ftyp" {
        return false;
    }
    let size = u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    let end = size.min(bytes.len()).max(16);
    bytes[8..end].chunks(4).any(|b| matches!(b, b"heic" | b"heix" | b"hevc" | b"hevx" | b"heim" | b"heis" | b"mif1" | b"msf1"))
}

/// Decode an iPhone/Mac HEIC photo in pure Rust (works the same on Windows and macOS).
/// Rotation and cropping stored in the container are applied by the decoder.
fn decode_heic(bytes: &[u8]) -> AppResult<DynamicImage> {
    let opts = heic_rs::DecodeOptions { layout: heic_rs::PixelLayout::Rgb8, ..Default::default() };
    match heic_rs::decode(bytes, &opts) {
        Ok(img) => {
            let rgb = image::RgbImage::from_raw(img.width, img.height, img.data)
                .ok_or_else(|| AppError::Other("HEIC decoder returned an unexpected buffer size.".into()))?;
            Ok(DynamicImage::ImageRgb8(rgb))
        }
        Err(e) => {
            // Rare or unusual files: on macOS the system converter is a second chance.
            if cfg!(target_os = "macos") {
                if let Ok(jpeg) = heic_via_sips(bytes) {
                    return decode(&jpeg);
                }
            }
            Err(AppError::Invalid(format!("This iPhone photo could not be read ({e}). Ask for it to be sent again as a JPEG.")))
        }
    }
}

fn is_heic(path: &Path) -> bool {
    matches!(path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref(), Some("heic" | "heif"))
}

/// Fallback only: macOS converts HEIC with the built-in `sips` tool.
fn heic_via_sips(bytes: &[u8]) -> AppResult<Vec<u8>> {
    let src = std::env::temp_dir().join(format!("ftree-heic-in-{}-{}.heic", std::process::id(), chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
    std::fs::write(&src, bytes)?;
    let out = read_heic(&src);
    let _ = std::fs::remove_file(&src);
    out
}

fn read_heic(path: &Path) -> AppResult<Vec<u8>> {
    if !cfg!(target_os = "macos") {
        return Err(AppError::Invalid("This iPhone photo could not be read. Ask for it to be sent again as a JPEG.".into()));
    }
    let tmp = std::env::temp_dir().join(format!("ftree-heic-{}-{}.jpg", std::process::id(), chrono::Utc::now().timestamp_nanos_opt().unwrap_or(0)));
    let status = std::process::Command::new("sips")
        .args(["-s", "format", "jpeg", "-s", "formatOptions", "95"])
        .arg(path)
        .arg("--out")
        .arg(&tmp)
        .output()
        .map_err(|e| AppError::Other(format!("Could not convert the HEIC photo: {e}")))?;
    if !status.status.success() {
        return Err(AppError::Invalid("Could not convert that HEIC photo.".into()));
    }
    let bytes = std::fs::read(&tmp)?;
    let _ = std::fs::remove_file(&tmp);
    Ok(bytes)
}

/// The file's raw bytes. HEIC is decoded later, in `process_bytes`, so the fingerprint
/// of a photo is the same on every platform.
pub fn read_source(path: &Path) -> AppResult<Vec<u8>> {
    if !path.exists() {
        return Err(AppError::NotFound(format!("Could not find {}", path.display())));
    }
    let _ = is_heic; // extension no longer decides anything; the bytes do
    Ok(std::fs::read(path)?)
}

/// Stable fingerprint of a file's contents (FNV-1a 64 plus length), used to spot the
/// same picture stored under different names or in copied folders.
pub fn fingerprint(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}-{}", bytes.len())
}

pub fn process_file(path: &Path) -> AppResult<ProcessedImage> {
    let bytes = read_source(path)?;
    process_bytes(&bytes).map_err(|e| match e {
        AppError::Invalid(msg) => AppError::Invalid(format!("{}: {msg}", path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default())),
        other => other,
    })
}

#[cfg(test)]
pub fn test_png(w: u32, h: u32) -> Vec<u8> {
    use image::{ImageBuffer, Rgb};
    let img = ImageBuffer::from_fn(w, h, |x, y| Rgb([(x % 256) as u8, (y % 256) as u8, 120u8]));
    let mut out = Vec::new();
    DynamicImage::ImageRgb8(img).write_to(&mut Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_image_kept_at_size_with_thumbnail() {
        let p = process_bytes(&test_png(800, 600)).unwrap();
        assert_eq!((p.width, p.height), (800, 600));
        assert_eq!(p.mime, "image/jpeg");
        let thumb = decode(&p.thumbnail).unwrap();
        assert_eq!((thumb.width(), thumb.height()), (320, 240));
    }

    #[test]
    fn large_image_is_shrunk_to_max_edge() {
        let p = process_bytes(&test_png(4800, 1200)).unwrap();
        assert_eq!(p.width, MAX_EDGE);
        assert_eq!(p.height, 600);
    }

    /// macOS ships HEIC desktop pictures, which makes a realistic iPhone-photo test.
    #[test]
    #[cfg(target_os = "macos")]
    fn heic_is_converted_on_macos() {
        let path = Path::new("/System/Library/Desktop Pictures/Mac Blue.heic");
        if !path.exists() {
            return;
        }
        let p = process_file(path).unwrap();
        assert!(p.width > 0 && p.width <= MAX_EDGE);
        assert_eq!(p.mime, "image/jpeg");
    }

    #[test]
    fn heic_magic_is_detected_from_bytes() {
        let mut heic = vec![0, 0, 0, 24];
        heic.extend_from_slice(b"ftypheic");
        heic.extend_from_slice(&[0, 0, 0, 0]);
        heic.extend_from_slice(b"mif1heic");
        assert!(is_heic_bytes(&heic));
        assert!(!is_heic_bytes(&test_png(4, 4)));
        let mut mp4 = vec![0, 0, 0, 20];
        mp4.extend_from_slice(b"ftypisom");
        mp4.extend_from_slice(&[0, 0, 0, 0]);
        mp4.extend_from_slice(b"isom");
        assert!(!is_heic_bytes(&mp4));
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn heic_decodes_in_pure_rust_without_sips() {
        // The system sample is a real HEIC; decode it through heic-rs directly.
        let bytes = std::fs::read("/System/Library/Desktop Pictures/Mac Blue.heic").unwrap();
        assert!(is_heic_bytes(&bytes));
        let img = decode_heic(&bytes).unwrap();
        assert_eq!((img.width(), img.height()), (6016, 6016));
    }

    #[test]
    fn garbage_is_rejected_politely() {
        let err = process_bytes(b"not a photo at all").err().expect("should fail");
        assert!(matches!(err, AppError::Invalid(_)));
    }
}
