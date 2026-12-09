use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const REPO_LATEST_RELEASE_API: &str =
    "https://api.github.com/repos/KarthikeyaSuppa/MilkyShell/releases/latest";
const REPO_RELEASES_PAGE: &str = "https://github.com/KarthikeyaSuppa/MilkyShell/releases";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size_bytes: u64,
    pub error: Option<String>,
}

pub fn current_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

pub fn parse_semver_triplet(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?.trim();
    if core.is_empty() {
        return None;
    }
    let parts: Vec<&str> = core.split('.').collect();
    let major = parts.first()?.parse::<u64>().ok()?;
    let minor = parts
        .get(1)
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let patch = parts
        .get(2)
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    Some((major, minor, patch))
}

pub fn is_newer_semver(current: &str, latest: &str) -> bool {
    match (parse_semver_triplet(current), parse_semver_triplet(latest)) {
        (Some(c), Some(l)) => l > c,
        _ => false,
    }
}

pub fn is_trusted_github_asset_url(url: &str) -> bool {
    let trimmed = url.trim();
    trimmed.starts_with("https://github.com/KarthikeyaSuppa/MilkyShell/")
        || trimmed.starts_with("https://objects.githubusercontent.com/")
        || trimmed.starts_with("https://release-assets.githubusercontent.com/")
}

pub fn check_latest_release() -> UpdateCheckResult {
    let current = current_app_version();

    #[cfg(target_os = "windows")]
    {
        let script = format!(
            "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
            $headers = @{{ 'User-Agent' = 'MilkyShell-Updater/{current}'; 'Accept' = 'application/vnd.github+json' }}; \
            $rel = Invoke-RestMethod -Uri '{REPO_LATEST_RELEASE_API}' -Headers $headers -TimeoutSec 10; \
            $msi = $rel.assets | Where-Object {{ $_.name -like '*.msi' }} | Select-Object -First 1; \
            $exe = $rel.assets | Where-Object {{ $_.name -like '*-setup.exe' -or $_.name -like '*.exe' }} | Select-Object -First 1; \
            $pick = if ($msi) {{ $msi }} else {{ $exe }}; \
            @{{ tag = [string]$rel.tag_name; name = [string]$rel.name; body = [string]$rel.body; html = [string]$rel.html_url; url = if ($pick) {{ [string]$pick.browser_download_url }} else {{ '' }}; asset = if ($pick) {{ [string]$pick.name }} else {{ '' }}; size = if ($pick) {{ [int64]$pick.size }} else {{ 0 }} }} | ConvertTo-Json -Compress"
        );

        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW);

        match cmd.output() {
            Ok(out) if out.status.success() => {
                let raw = String::from_utf8_lossy(&out.stdout);
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw.trim()) {
                    let tag = val
                        .get("tag")
                        .and_then(|v| v.as_str())
                        .unwrap_or(&current)
                        .to_string();
                    let latest_clean = tag.trim().trim_start_matches(['v', 'V']).to_string();
                    let dl_raw = val
                        .get("url")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let asset_raw = val
                        .get("asset")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();

                    return UpdateCheckResult {
                        update_available: is_newer_semver(&current, &latest_clean),
                        current_version: current,
                        latest_version: if latest_clean.is_empty() {
                            tag.clone()
                        } else {
                            latest_clean
                        },
                        release_name: val
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Latest Release")
                            .to_string(),
                        release_notes: val
                            .get("body")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .chars()
                            .take(600)
                            .collect(),
                        release_url: val
                            .get("html")
                            .and_then(|v| v.as_str())
                            .unwrap_or(REPO_RELEASES_PAGE)
                            .to_string(),
                        download_url: if dl_raw.is_empty() { None } else { Some(dl_raw) },
                        asset_name: if asset_raw.is_empty() {
                            None
                        } else {
                            Some(asset_raw)
                        },
                        asset_size_bytes: val.get("size").and_then(|v| v.as_u64()).unwrap_or(0),
                        error: None,
                    };
                }
                UpdateCheckResult {
                    current_version: current.clone(),
                    latest_version: current,
                    update_available: false,
                    release_name: "Check Failed".to_string(),
                    release_notes: String::new(),
                    release_url: REPO_RELEASES_PAGE.to_string(),
                    download_url: None,
                    asset_name: None,
                    asset_size_bytes: 0,
                    error: Some("Unable to parse GitHub release metadata".to_string()),
                }
            }
            Ok(out) => {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                UpdateCheckResult {
                    current_version: current.clone(),
                    latest_version: current,
                    update_available: false,
                    release_name: "Offline / GitHub Unreachable".to_string(),
                    release_notes: String::new(),
                    release_url: REPO_RELEASES_PAGE.to_string(),
                    download_url: None,
                    asset_name: None,
                    asset_size_bytes: 0,
                    error: Some(if err.is_empty() {
                        "Unable to reach GitHub Releases".to_string()
                    } else {
                        err
                    }),
                }
            }
            Err(e) => UpdateCheckResult {
                current_version: current.clone(),
                latest_version: current,
                update_available: false,
                release_name: "Updater Error".to_string(),
                release_notes: String::new(),
                release_url: REPO_RELEASES_PAGE.to_string(),
                download_url: None,
                asset_name: None,
                asset_size_bytes: 0,
                error: Some(e.to_string()),
            },
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        UpdateCheckResult {
            current_version: current.clone(),
            latest_version: current,
            update_available: false,
            release_name: "Dev Build".to_string(),
            release_notes: String::new(),
            release_url: REPO_RELEASES_PAGE.to_string(),
            download_url: None,
            asset_name: None,
            asset_size_bytes: 0,
            error: None,
        }
    }
}

pub fn download_and_launch_installer(
    download_url: &str,
    asset_name: &str,
) -> Result<String, String> {
    if !is_trusted_github_asset_url(download_url) {
        return Err("Blocked untrusted update download URL".to_string());
    }
    let clean_name: String = asset_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    if clean_name.is_empty() || (!clean_name.ends_with(".msi") && !clean_name.ends_with(".exe")) {
        return Err("Unsupported update installer asset type".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let dir: PathBuf = std::env::temp_dir().join("MilkyShellUpdate");
        fs::create_dir_all(&dir).map_err(|e| format!("Failed creating temp update dir: {e}"))?;
        let target = dir.join(&clean_name);
        let escaped_url = download_url.replace('\'', "''");
        let escaped_path = target.to_string_lossy().replace('\'', "''");

        let dl_script = format!(
            "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
            Invoke-WebRequest -Uri '{escaped_url}' -OutFile '{escaped_path}' -TimeoutSec 120"
        );
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &dl_script])
            .creation_flags(CREATE_NO_WINDOW);
        let out = cmd
            .output()
            .map_err(|e| format!("Failed running updater download: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("Download failed: {err}"));
        }
        let meta = fs::metadata(&target).map_err(|e| format!("Downloaded file missing: {e}"))?;
        if meta.len() < 100_000 {
            return Err("Downloaded update package appears incomplete".to_string());
        }

        if clean_name.ends_with(".msi") {
            Command::new("msiexec.exe")
                .args(["/i", &target.to_string_lossy(), "/passive"])
                .spawn()
                .map_err(|e| format!("Failed launching MSI installer: {e}"))?;
        } else {
            Command::new(&target)
                .spawn()
                .map_err(|e| format!("Failed launching setup installer: {e}"))?;
        }

        Ok(format!(
            "Downloaded {} ({:.1} MB). Launching installer...",
            clean_name,
            (meta.len() as f64) / (1024.0 * 1024.0)
        ))
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = clean_name;
        Err("Auto-installer is Windows-only".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_tags_accurately() {
        assert!(!is_newer_semver("2.1.0", "2.1.0"));
        assert!(!is_newer_semver("2.1.0", "v2.0.5"));
        assert!(is_newer_semver("1.0.0", "v2.1.0"));
        assert!(is_newer_semver("2.1.0", "v2.1.1"));
        assert!(is_newer_semver("2.1.0", "v2.2.0"));
        assert!(is_newer_semver("2.1.0", "v3.0.0"));
    }

    #[test]
    fn enforces_trusted_github_asset_urls() {
        assert!(is_trusted_github_asset_url(
            "https://github.com/KarthikeyaSuppa/MilkyShell/releases/download/v3.0.0/MilkyShell_3.0.0_x64-setup.exe"
        ));
        assert!(is_trusted_github_asset_url(
            "https://objects.githubusercontent.com/github-production-release-asset/1234/app.msi"
        ));
        assert!(!is_trusted_github_asset_url("https://evil.example.com/setup.exe"));
        assert!(!is_trusted_github_asset_url("http://github.com/KarthikeyaSuppa/MilkyShell/x.exe"));
    }
}
