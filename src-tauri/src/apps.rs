use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use walkdir::WalkDir;

use crate::state::DockAppItem;

#[cfg(target_os = "windows")]
use windows::{
    core::{Interface, PCWSTR, PWSTR},
    Win32::Foundation::HWND,
    Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BI_RGB, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
    },
    Win32::Storage::FileSystem::FILE_ATTRIBUTE_NORMAL,
    Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, STGM_READ,
    },
    Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
        OPENFILENAMEW,
    },
    Win32::UI::Shell::{
        IShellLinkW, SHGetFileInfoW, ShellLink, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON,
        SLGP_RAWPATH,
    },
    Win32::UI::WindowsAndMessaging::{
        DestroyIcon, GetIconInfo, PrivateExtractIconsW, HICON, ICONINFO,
    },
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedAppInfo {
    pub name: String,
    pub target: String,
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAppInfo {
    pub id: String,
    pub name: String,
    pub target: String,
    pub category: String,
    pub icon_data_url: Option<String>,
}

static ICON_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();

fn icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Formats an executable/shortcut filename stem into a clean display name.
pub fn friendly_app_name(raw_name: &str) -> String {
    let trimmed = raw_name.trim();
    if trimmed.is_empty() {
        return "Application".to_string();
    }
    match trimmed.to_lowercase().as_str() {
        "explorer" => "File Explorer".to_string(),
        "wt" => "Windows Terminal".to_string(),
        "notepad" => "Notepad".to_string(),
        "msedge" => "Microsoft Edge".to_string(),
        "chrome" => "Google Chrome".to_string(),
        "firefox" => "Firefox".to_string(),
        "code" => "VS Code".to_string(),
        "calc" => "Calculator".to_string(),
        "taskmgr" => "Task Manager".to_string(),
        "mspaint" => "Paint".to_string(),
        "cmd" => "Command Prompt".to_string(),
        "resmon" => "Resource Monitor".to_string(),
        "control" => "Control Panel".to_string(),
        _ => trimmed.to_string(),
    }
}

/// Resolves an executable filename (e.g. `notepad.exe`, `msedge.exe`, `wt.exe`)
/// or full path to an existing file on disk so icons can be extracted.
pub fn resolve_target_path(target: &str) -> Option<PathBuf> {
    let trimmed = target.trim().trim_matches('"');
    if trimmed.is_empty()
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("shell:")
    {
        return None;
    }

    if trimmed.to_lowercase().starts_with("ms-settings:") {
        if let Ok(sys_root) = std::env::var("SystemRoot") {
            let settings_exe = PathBuf::from(&sys_root)
                .join("ImmersiveControlPanel")
                .join("SystemSettings.exe");
            if settings_exe.is_file() {
                return Some(settings_exe);
            }
        }
        return None;
    }

    if trimmed.starts_with("ms-") {
        return None;
    }

    let direct = PathBuf::from(trimmed);
    if direct.is_file() {
        return Some(direct);
    }

    let mut search_dirs: Vec<PathBuf> = Vec::new();
    if let Ok(sys_root) = std::env::var("SystemRoot") {
        let root = PathBuf::from(sys_root);
        search_dirs.push(root.join("System32"));
        search_dirs.push(root);
    }
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        search_dirs.push(PathBuf::from(&local_app_data).join("Microsoft").join("WindowsApps"));
        search_dirs.push(
            PathBuf::from(&local_app_data)
                .join("Programs")
                .join("Microsoft VS Code"),
        );
    }
    if let Ok(pf) = std::env::var("ProgramFiles") {
        search_dirs.push(PathBuf::from(&pf).join("Microsoft").join("Edge").join("Application"));
        search_dirs.push(PathBuf::from(&pf).join("Google").join("Chrome").join("Application"));
        search_dirs.push(PathBuf::from(&pf).join("Mozilla Firefox"));
    }
    if let Ok(pf86) = std::env::var("ProgramFiles(x86)") {
        search_dirs.push(
            PathBuf::from(&pf86)
                .join("Microsoft")
                .join("Edge")
                .join("Application"),
        );
        search_dirs.push(
            PathBuf::from(&pf86)
                .join("Google")
                .join("Chrome")
                .join("Application"),
        );
    }
    if let Ok(path_env) = std::env::var("PATH") {
        for entry in std::env::split_paths(&path_env) {
            search_dirs.push(entry);
        }
    }

    for dir in search_dirs {
        let candidate = dir.join(trimmed);
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    None
}

/// Extracts a high-resolution PNG data URL (`data:image/png;base64,...`) from
/// a Windows `.exe`, `.lnk`, `.ico`, or resolved executable name, with caching.
pub fn extract_icon_data_url(target: &str) -> Option<String> {
    let key = target.trim().to_lowercase();
    if key.is_empty() {
        return None;
    }

    if let Ok(cache) = icon_cache().lock() {
        if let Some(cached) = cache.get(&key) {
            return cached.clone();
        }
    }

    #[cfg(target_os = "windows")]
    let result = resolve_target_path(target).and_then(|resolved| extract_windows_icon_png(&resolved));

    #[cfg(not(target_os = "windows"))]
    let result: Option<String> = None;

    if let Ok(mut cache) = icon_cache().lock() {
        cache.insert(key, result.clone());
    }
    result
}

/// Populates `icon_data_url` in place for dock items missing an extracted icon.
pub fn hydrate_missing_icons(items: &mut [DockAppItem]) {
    for item in items.iter_mut() {
        if item.icon_data_url.is_none() {
            item.icon_data_url = extract_icon_data_url(&item.target);
        }
    }
}

#[cfg(target_os = "windows")]
fn expand_common_env_vars(raw: &str) -> String {
    let mut out = raw.trim().to_string();
    for var in [
        "SystemRoot",
        "WINDIR",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "LOCALAPPDATA",
        "APPDATA",
        "USERPROFILE",
    ] {
        if let Ok(val) = std::env::var(var) {
            let token = format!("%{var}%");
            if let Some(pos) = out.to_lowercase().find(&token.to_lowercase()) {
                out.replace_range(pos..pos + token.len(), &val);
            }
        }
    }
    out
}

#[cfg(target_os = "windows")]
fn resolve_lnk_icon_source(lnk_path: &Path) -> Option<(PathBuf, i32)> {
    unsafe {
        let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
        let result = (|| {
            let link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).ok()?;
            let pf: IPersistFile = link.cast().ok()?;
            let wide_lnk: Vec<u16> = lnk_path
                .to_string_lossy()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            pf.Load(PCWSTR(wide_lnk.as_ptr()), STGM_READ).ok()?;

            let mut icon_buf = [0u16; 260];
            let mut icon_idx = 0i32;
            if link.GetIconLocation(&mut icon_buf, &mut icon_idx).is_ok() {
                let nul = icon_buf.iter().position(|&c| c == 0).unwrap_or(icon_buf.len());
                let raw_icon = String::from_utf16_lossy(&icon_buf[..nul]);
                let expanded = expand_common_env_vars(&raw_icon);
                if !expanded.is_empty() {
                    let p = PathBuf::from(&expanded);
                    if p.is_file() {
                        return Some((p, icon_idx));
                    }
                }
            }

            let mut target_buf = [0u16; 260];
            if link
                .GetPath(&mut target_buf, std::ptr::null_mut(), SLGP_RAWPATH.0 as u32)
                .is_ok()
            {
                let nul = target_buf.iter().position(|&c| c == 0).unwrap_or(target_buf.len());
                let raw_target = String::from_utf16_lossy(&target_buf[..nul]);
                let expanded = expand_common_env_vars(&raw_target);
                if !expanded.is_empty() {
                    let p = PathBuf::from(&expanded);
                    if p.is_file() {
                        return Some((p, 0));
                    }
                }
            }
            None
        })();
        if com.is_ok() {
            CoUninitialize();
        }
        result
    }
}

#[cfg(target_os = "windows")]
fn extract_direct_binary_icon(target_file: &Path, icon_index: i32, allow_shgfi_fallback: bool) -> Option<String> {
    let path_str = target_file.to_string_lossy().to_string();
    let ext = target_file
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    unsafe {
        let mut hicon = HICON::default();

        // Try PrivateExtractIconsW (48x48 crisp icon) directly from binary/ico — NO shortcut overlay badge!
        if matches!(ext.as_str(), "exe" | "dll" | "ico") {
            let mut fixed_path = [0u16; 260];
            let encoded: Vec<u16> = path_str.encode_utf16().collect();
            if encoded.len() < 260 {
                fixed_path[..encoded.len()].copy_from_slice(&encoded);
                for try_idx in [icon_index, 0] {
                    let mut icons = [HICON::default()];
                    let mut icon_id = 0u32;
                    let count = PrivateExtractIconsW(
                        &fixed_path,
                        try_idx,
                        48,
                        48,
                        Some(&mut icons),
                        Some(&mut icon_id),
                        0,
                    );
                    if count > 0 && !icons[0].is_invalid() {
                        hicon = icons[0];
                        break;
                    }
                }
            }
        }

        if hicon.is_invalid() && allow_shgfi_fallback {
            let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            let wide_path: Vec<u16> = path_str.encode_utf16().chain(std::iter::once(0)).collect();
            let mut shfi = SHFILEINFOW::default();
            let res = SHGetFileInfoW(
                PCWSTR(wide_path.as_ptr()),
                FILE_ATTRIBUTE_NORMAL,
                Some(&mut shfi),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            );
            if res != 0 && !shfi.hIcon.is_invalid() {
                hicon = shfi.hIcon;
            }
            if com.is_ok() {
                CoUninitialize();
            }
        }

        if hicon.is_invalid() {
            return None;
        }

        let data_url = hicon_to_png_data_url_no_destroy(hicon);
        let _ = DestroyIcon(hicon);
        data_url
    }
}

#[cfg(target_os = "windows")]
fn extract_windows_icon_png(path: &Path) -> Option<String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .unwrap_or_default();

    // Resolve .lnk shortcut to its actual .exe / icon resource so we NEVER get
    // the Windows shell shortcut arrow badge overlay on Start Menu or Dock icons.
    if ext == "lnk" {
        if let Some((resolved_file, idx)) = resolve_lnk_icon_source(path) {
            if let Some(clean_icon) = extract_direct_binary_icon(&resolved_file, idx, true) {
                return Some(clean_icon);
            }
        }
        return None;
    }

    extract_direct_binary_icon(path, 0, true)
}

#[cfg(target_os = "windows")]
pub unsafe fn hicon_to_png_data_url_no_destroy(hicon: HICON) -> Option<String> {
    let mut icon_info = ICONINFO::default();
    if GetIconInfo(hicon, &mut icon_info).is_err() {
        return None;
    }

    let result = (|| -> Option<String> {
        let color_bmp: HBITMAP = if !icon_info.hbmColor.is_invalid() {
            icon_info.hbmColor
        } else {
            return None;
        };

        let mut bmp = BITMAP::default();
        let obj_bytes = GetObjectW(
            HGDIOBJ(color_bmp.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut _ as *mut _),
        );
        if obj_bytes == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0 {
            return None;
        }

        let width = bmp.bmWidth as u32;
        let height = bmp.bmHeight as u32;
        let pixel_count = (width * height) as usize;
        let mut rgba = read_topdown_bgra(color_bmp, width, height)?;

        // Convert BGRA -> RGBA and track whether an explicit alpha channel exists
        let mut has_alpha = false;
        for chunk in rgba.chunks_exact_mut(4) {
            chunk.swap(0, 2);
            if chunk[3] != 0 {
                has_alpha = true;
            }
        }

        // Legacy Win32 icons leave all alpha bytes at 0 and rely on hbmMask
        if !has_alpha && !icon_info.hbmMask.is_invalid() {
            if let Some(mask_bytes) = read_topdown_bgra(icon_info.hbmMask, width, height) {
                for i in 0..pixel_count {
                    let is_transparent = mask_bytes[i * 4] > 128;
                    rgba[i * 4 + 3] = if is_transparent { 0 } else { 255 };
                }
            } else {
                for i in 0..pixel_count {
                    rgba[i * 4 + 3] = 255;
                }
            }
        }

        let mut png_bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut png_bytes, width, height);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().ok()?;
            writer.write_image_data(&rgba).ok()?;
        }

        Some(format!("data:image/png;base64,{}", BASE64.encode(png_bytes)))
    })();

    if !icon_info.hbmColor.is_invalid() {
        let _ = DeleteObject(HGDIOBJ(icon_info.hbmColor.0));
    }
    if !icon_info.hbmMask.is_invalid() {
        let _ = DeleteObject(HGDIOBJ(icon_info.hbmMask.0));
    }

    result
}

#[cfg(target_os = "windows")]
unsafe fn read_topdown_bgra(hbm: HBITMAP, width: u32, height: u32) -> Option<Vec<u8>> {
    let hdc = GetDC(None);
    if hdc.is_invalid() {
        return None;
    }

    let mut bmi = BITMAPINFO::default();
    bmi.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width as i32,
        biHeight: -(height as i32),
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        ..Default::default()
    };

    let mut buffer = vec![0u8; (width * height * 4) as usize];
    let scanlines = GetDIBits(
        hdc,
        hbm,
        0,
        height,
        Some(buffer.as_mut_ptr() as *mut _),
        &mut bmi,
        DIB_RGB_COLORS,
    );
    let _ = ReleaseDC(None, hdc);

    if scanlines == 0 {
        None
    } else {
        Some(buffer)
    }
}

/// Opens a native Windows file picker for `.exe` or `.lnk` applications
/// and returns its display name, target path, and extracted icon PNG.
pub fn pick_application_dialog(owner_hwnd_raw: Option<isize>) -> Result<Option<PickedAppInfo>, String> {
    #[cfg(target_os = "windows")]
    {
        let mut filter: Vec<u16> = "Applications (*.exe;*.lnk)\0*.exe;*.lnk\0Executables (*.exe)\0*.exe\0Shortcuts (*.lnk)\0*.lnk\0All Files (*.*)\0*.*\0\0"
            .encode_utf16()
            .collect();
        let mut title: Vec<u16> = "Select Application (.exe or .lnk)\0".encode_utf16().collect();
        let mut file_buf = [0u16; 1024];

        let mut ofn = OPENFILENAMEW::default();
        ofn.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
        if let Some(raw) = owner_hwnd_raw {
            ofn.hwndOwner = HWND(raw as *mut _);
        }
        ofn.lpstrFilter = PCWSTR(filter.as_mut_ptr());
        ofn.nFilterIndex = 1;
        ofn.lpstrFile = PWSTR(file_buf.as_mut_ptr());
        ofn.nMaxFile = file_buf.len() as u32;
        ofn.lpstrTitle = PCWSTR(title.as_mut_ptr());
        ofn.Flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

        let accepted = unsafe { GetOpenFileNameW(&mut ofn).as_bool() };
        if !accepted {
            return Ok(None);
        }

        let end = file_buf
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(file_buf.len());
        let selected = String::from_utf16_lossy(&file_buf[..end]).trim().to_string();
        if selected.is_empty() {
            return Ok(None);
        }

        let raw_stem = Path::new(&selected)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Application");
        let name = friendly_app_name(raw_stem);
        let icon_data_url = extract_icon_data_url(&selected);

        Ok(Some(PickedAppInfo {
            name,
            target: selected,
            icon_data_url,
        }))
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = owner_hwnd_raw;
        Ok(None)
    }
}

/// Scans Windows Start Menu directories + core inbox utilities to list
/// installed applications for the dock customizer & App Drawer.
pub fn scan_installed_apps() -> Vec<InstalledAppInfo> {
    let mut results: Vec<InstalledAppInfo> = Vec::new();
    let mut seen_names: HashSet<String> = HashSet::new();

    // Seed core Windows system utilities first
    let system_seeds = [
        ("File Explorer", "explorer.exe", "System"),
        ("Windows Terminal", "wt.exe", "System"),
        ("Notepad", "notepad.exe", "Utilities"),
        ("Calculator", "calc.exe", "Utilities"),
        ("Paint", "mspaint.exe", "Creative"),
        ("Task Manager", "taskmgr.exe", "System"),
        ("Control Panel", "control.exe", "System"),
        ("Command Prompt", "cmd.exe", "Developer"),
        ("Resource Monitor", "resmon.exe", "System"),
        ("Settings", "ms-settings:", "System"),
    ];

    for (idx, (name, target, category)) in system_seeds.into_iter().enumerate() {
        seen_names.insert(name.to_lowercase());
        results.push(InstalledAppInfo {
            id: format!("sys-{idx}"),
            name: name.to_string(),
            target: target.to_string(),
            category: category.to_string(),
            icon_data_url: extract_icon_data_url(target),
        });
    }

    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(program_data) = std::env::var("ProgramData") {
        roots.push(
            PathBuf::from(program_data)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs"),
        );
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        roots.push(
            PathBuf::from(appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs"),
        );
    }

    let skip_terms = [
        "uninstall",
        "readme",
        "license",
        "manual",
        "help",
        "release notes",
        "documentation",
        "website",
    ];

    let mut lnk_counter = 0usize;
    for root in roots {
        if !root.exists() {
            continue;
        }
        for entry in WalkDir::new(&root)
            .max_depth(4)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            let is_lnk = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.eq_ignore_ascii_case("lnk"))
                .unwrap_or(false);
            if !is_lnk {
                continue;
            }

            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let lower = stem.to_lowercase();
            if skip_terms.iter().any(|term| lower.contains(term)) {
                continue;
            }
            if !seen_names.insert(lower) {
                continue;
            }

            let category = path
                .parent()
                .and_then(|p| p.strip_prefix(&root).ok())
                .and_then(|rel| rel.components().next())
                .and_then(|c| c.as_os_str().to_str())
                .map(|s| s.to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Applications".to_string());

            let path_str = path.to_string_lossy().to_string();
            let extracted_icon = if lnk_counter < 96 {
                extract_icon_data_url(&path_str)
            } else {
                None
            };
            lnk_counter += 1;
            results.push(InstalledAppInfo {
                id: format!("lnk-{lnk_counter}"),
                name: stem.to_string(),
                target: path_str,
                category,
                icon_data_url: extracted_icon,
            });

            if results.len() >= 180 {
                break;
            }
        }
    }

    results.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_windows_inbox_executables() {
        assert!(resolve_target_path("explorer.exe").is_some());
        assert!(resolve_target_path("notepad.exe").is_some());
        assert!(resolve_target_path("https://example.com").is_none());
    }

    #[test]
    fn extracts_png_icon_from_explorer() {
        let icon = extract_icon_data_url("explorer.exe");
        let data_url = icon.expect("expected explorer.exe icon data URL");
        assert!(data_url.starts_with("data:image/png;base64,"));
        assert!(data_url.len() > 200);
    }

    #[test]
    fn scans_installed_apps_with_seeds() {
        let apps = scan_installed_apps();
        assert!(!apps.is_empty());
        assert!(apps.iter().any(|a| a.target == "explorer.exe"));
    }
}
