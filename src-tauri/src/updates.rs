//! "Is there a newer version?" Asks GitHub's public releases API once, when the program
//! starts, if the user has not turned it off. Nothing about the user or their tree is sent:
//! the request is a plain GET with a generic User-Agent.

use serde::{Deserialize, Serialize};
use std::time::Duration;

use crate::error::{AppError, AppResult};

pub const RELEASES_API: &str = "https://api.github.com/repos/franchyze923/family-tree-desktop/releases/latest";
pub const RELEASES_PAGE: &str = "https://github.com/franchyze923/family-tree-desktop/releases";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    /// The release page, with the notes and every file.
    pub page_url: String,
    /// The installer for this computer when the release has one; otherwise the page.
    pub download_url: String,
    pub notes: String,
    pub published: String,
}

#[derive(Debug, Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

#[derive(Debug, Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

/// "v1.2.3" or "1.2.3" to (1, 2, 3). Anything else is None.
pub fn parse_version(s: &str) -> Option<(u64, u64, u64)> {
    let s = s.trim().trim_start_matches(['v', 'V']);
    let core = s.split(['-', '+']).next()?;
    let mut parts = core.split('.').map(|p| p.parse::<u64>().ok());
    let major = parts.next()??;
    let minor = parts.next().flatten().unwrap_or(0);
    let patch = parts.next().flatten().unwrap_or(0);
    Some((major, minor, patch))
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    match (parse_version(latest), parse_version(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

/// The installer that fits this computer, by file name.
fn asset_for_this_os(assets: &[Asset]) -> Option<&Asset> {
    let wanted: &[&str] = if cfg!(target_os = "macos") {
        &[".dmg"]
    } else if cfg!(target_os = "windows") {
        &["-setup.exe", ".msi"]
    } else {
        &[".AppImage", ".deb"]
    };
    wanted.iter().find_map(|suffix| assets.iter().find(|a| a.name.to_ascii_lowercase().ends_with(&suffix.to_ascii_lowercase())))
}

fn fetch(url: &str) -> AppResult<Release> {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(8)).build();
    let response = agent
        .get(url)
        .set("User-Agent", "family-tree-desktop-update-check")
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| AppError::Other(format!("Could not reach GitHub: {e}")))?;
    response.into_json::<Release>().map_err(|e| AppError::Other(format!("GitHub sent an unexpected answer: {e}")))
}

fn describe(release: Release, current: &str) -> Option<UpdateInfo> {
    if release.draft || release.prerelease || !is_newer(&release.tag_name, current) {
        return None;
    }
    let download_url = asset_for_this_os(&release.assets).map(|a| a.browser_download_url.clone()).unwrap_or_else(|| release.html_url.clone());
    Some(UpdateInfo {
        current: current.to_string(),
        latest: release.tag_name.trim_start_matches(['v', 'V']).to_string(),
        page_url: release.html_url,
        download_url,
        notes: release.body.unwrap_or_default().trim().to_string(),
        published: release.published_at.unwrap_or_default(),
    })
}

/// None when this is the newest version or the newest one is being skipped.
pub fn check(current: &str, skip_version: &str) -> AppResult<Option<UpdateInfo>> {
    let info = describe(fetch(RELEASES_API)?, current);
    Ok(info.filter(|i| i.latest != skip_version.trim().trim_start_matches(['v', 'V'])))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Talks to GitHub for real: `cargo test real_github -- --ignored`.
    #[test]
    #[ignore]
    fn real_github_call_parses() {
        let release = fetch(RELEASES_API).expect("GitHub reachable");
        assert!(parse_version(&release.tag_name).is_some(), "tag {}", release.tag_name);
        assert!(check("0.0.1", "").unwrap().is_some(), "0.0.1 must be offered an update");
    }

    #[test]
    fn versions_compare_numerically() {
        assert!(is_newer("v0.2.0", "0.1.0"));
        assert!(is_newer("v0.10.0", "0.9.3"));
        assert!(is_newer("1.0.0", "0.99.99"));
        assert!(!is_newer("v0.1.0", "0.1.0"));
        assert!(!is_newer("v0.1.0-beta", "0.1.0"));
        assert!(!is_newer("garbage", "0.1.0"));
        assert_eq!(parse_version("v2.3"), Some((2, 3, 0)));
    }

    #[test]
    fn release_json_becomes_update_info_with_the_right_installer() {
        let json = r#"{"tag_name":"v0.2.0","html_url":"https://example.test/r/v0.2.0","body":"Search fixed.\n","published_at":"2026-12-24T10:00:00Z",
            "assets":[{"name":"Family-Tree-0.2.0-macOS-Apple-Silicon.dmg","browser_download_url":"https://example.test/a.dmg"},
                      {"name":"Family Tree_0.2.0_x64-setup.exe","browser_download_url":"https://example.test/a.exe"}]}"#;
        let release: Release = serde_json::from_str(json).unwrap();
        let info = describe(release, "0.1.0").expect("newer");
        assert_eq!((info.latest.as_str(), info.notes.as_str()), ("0.2.0", "Search fixed."));
        let expected = if cfg!(target_os = "macos") { "https://example.test/a.dmg" } else if cfg!(target_os = "windows") { "https://example.test/a.exe" } else { "https://example.test/r/v0.2.0" };
        assert_eq!(info.download_url, expected);
        let same: Release = serde_json::from_str(json).unwrap();
        assert!(describe(same, "0.2.0").is_none(), "already on the newest version");
        let pre: Release = serde_json::from_str(&json.replace("\"tag_name\"", "\"prerelease\":true,\"tag_name\"")).unwrap();
        assert!(describe(pre, "0.1.0").is_none(), "pre-releases are not offered");
    }
}
