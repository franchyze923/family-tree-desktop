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
    let img = decode(bytes)?;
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

fn is_heic(path: &Path) -> bool {
    matches!(path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref(), Some("heic" | "heif"))
}

/// macOS can convert HEIC with the built-in `sips` tool; elsewhere we ask for a JPEG.
fn read_heic(path: &Path) -> AppResult<Vec<u8>> {
    if !cfg!(target_os = "macos") {
        return Err(AppError::Invalid("HEIC photos from iPhones are not supported on this computer yet. Please save the photo as a JPEG first.".into()));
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

/// The file's bytes as we would process them (HEIC already converted).
pub fn read_source(path: &Path) -> AppResult<Vec<u8>> {
    if !path.exists() {
        return Err(AppError::NotFound(format!("Could not find {}", path.display())));
    }
    if is_heic(path) { read_heic(path) } else { Ok(std::fs::read(path)?) }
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
    fn garbage_is_rejected_politely() {
        let err = process_bytes(b"not a photo at all").err().expect("should fail");
        assert!(matches!(err, AppError::Invalid(_)));
    }
}
