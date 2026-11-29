use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use crate::apps::{extract_icon_data_url, friendly_app_name};

#[cfg(target_os = "windows")]
use crate::apps::hicon_to_png_data_url_no_destroy;

#[cfg(target_os = "windows")]
use windows::{
    core::{BOOL, PWSTR},
    Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT, WPARAM},
    Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
    Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    },
    Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
    Win32::System::Threading::{
        AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
        TerminateProcess, PROCESS_NAME_FORMAT, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_TERMINATE,
    },
    Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetClassLongPtrW, GetClassNameW, GetForegroundWindow,
        GetWindowLongPtrW, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible, PostMessageW,
        SendMessageTimeoutW, SetForegroundWindow, ShowWindow, GCLP_HICON, GCLP_HICONSM,
        GWL_EXSTYLE, ICON_BIG, ICON_SMALL2, SMTO_ABORTIFHUNG, SW_MINIMIZE, SW_RESTORE, SW_SHOW,
        WM_CLOSE, WM_GETICON, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    },
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWindowInfo {
    pub hwnd: isize,
    pub title: String,
    pub process_name: String,
    pub exe_path: String,
    pub icon_data_url: Option<String>,
    pub is_minimized: bool,
    pub is_foreground: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundProcessInfo {
    pub pid: u32,
    pub name: String,
    pub process_name: String,
    pub exe_path: String,
    pub memory_mb: u32,
    pub icon_data_url: Option<String>,
    pub hwnd: Option<isize>,
    pub window_title: Option<String>,
}

static WINDOW_ICON_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
static SHOW_DESKTOP_RESTORE: OnceLock<Mutex<Vec<isize>>> = OnceLock::new();

fn win_icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    WINDOW_ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn show_desktop_store() -> &'static Mutex<Vec<isize>> {
    SHOW_DESKTOP_RESTORE.get_or_init(|| Mutex::new(Vec::new()))
}

#[cfg(target_os = "windows")]
fn read_hwnd_title(hwnd: HWND) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; (len as usize) + 1];
        let copied = GetWindowTextW(hwnd, &mut buf);
        String::from_utf16_lossy(&buf[..copied as usize])
            .trim()
            .to_string()
    }
}

#[cfg(target_os = "windows")]
fn read_hwnd_class(hwnd: HWND) -> String {
    unsafe {
        let mut buf = [0u16; 256];
        let len = GetClassNameW(hwnd, &mut buf);
        String::from_utf16_lossy(&buf[..len as usize])
    }
}

#[cfg(target_os = "windows")]
fn read_hwnd_exe(hwnd: HWND) -> (u32, String, String) {
    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return (0, String::new(), String::new());
        }
        let Ok(proc_handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return (pid, String::new(), String::new());
        };

        let mut buf = vec![0u16; 1024];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            proc_handle,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(proc_handle);

        if !ok || size == 0 {
            return (pid, String::new(), String::new());
        }

        let exe_path = String::from_utf16_lossy(&buf[..size as usize]);
        let proc_name = Path::new(&exe_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        (pid, exe_path, proc_name)
    }
}

#[cfg(target_os = "windows")]
fn is_cloaked_window(hwnd: HWND) -> bool {
    unsafe {
        let mut cloaked = 0u32;
        let hr = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut _,
            std::mem::size_of::<u32>() as u32,
        );
        hr.is_ok() && cloaked != 0
    }
}

#[cfg(target_os = "windows")]
fn is_eligible_taskbar_window(hwnd: HWND, own_pid: u32) -> bool {
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == own_pid {
            return false;
        }

        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TOOLWINDOW.0) != 0 && (ex_style & WS_EX_APPWINDOW.0) == 0 {
            return false;
        }

        if is_cloaked_window(hwnd) {
            return false;
        }

        let title = read_hwnd_title(hwnd);
        if title.is_empty() {
            return false;
        }

        let cls = read_hwnd_class(hwnd);
        if matches!(
            cls.as_str(),
            "Progman"
                | "WorkerW"
                | "Shell_TrayWnd"
                | "Shell_SecondaryTrayWnd"
                | "Windows.UI.Core.CoreWindow"
                | "ApplicationManager_DesktopShellWindow"
        ) {
            return false;
        }

        let mut rect = RECT::default();
        if !IsIconic(hwnd).as_bool() && GetWindowRect(hwnd, &mut rect).is_ok() {
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            if w < 60 || h < 40 {
                return false;
            }
        }

        true
    }
}

#[cfg(target_os = "windows")]
fn get_window_icon_cached(hwnd: HWND, exe_path: &str) -> Option<String> {
    let cache_key = if !exe_path.is_empty() {
        format!("exe:{}", exe_path.to_lowercase())
    } else {
        format!("hwnd:{}", hwnd.0 as isize)
    };

    if let Ok(cache) = win_icon_cache().lock() {
        if let Some(found) = cache.get(&cache_key) {
            return found.clone();
        }
    }

    let extracted = if !exe_path.is_empty() {
        extract_icon_data_url(exe_path)
    } else {
        None
    }
    .or_else(|| unsafe {
        let mut result_ptr = 0usize;
        let _ = SendMessageTimeoutW(
            hwnd,
            WM_GETICON,
            WPARAM(ICON_BIG as usize),
            LPARAM(0),
            SMTO_ABORTIFHUNG,
            120,
            Some(&mut result_ptr),
        );
        if result_ptr == 0 {
            let _ = SendMessageTimeoutW(
                hwnd,
                WM_GETICON,
                WPARAM(ICON_SMALL2 as usize),
                LPARAM(0),
                SMTO_ABORTIFHUNG,
                120,
                Some(&mut result_ptr),
            );
        }
        if result_ptr == 0 {
            result_ptr = GetClassLongPtrW(hwnd, GCLP_HICON);
        }
        if result_ptr == 0 {
            result_ptr = GetClassLongPtrW(hwnd, GCLP_HICONSM);
        }
        if result_ptr != 0 {
            let hicon = windows::Win32::UI::WindowsAndMessaging::HICON(result_ptr as *mut _);
            hicon_to_png_data_url_no_destroy(hicon)
        } else {
            None
        }
    });

    if let Ok(mut cache) = win_icon_cache().lock() {
        cache.insert(cache_key, extracted.clone());
    }
    extracted
}

/// Enumerates visible top-level Windows desktop applications cleanly for
/// Bottom Dock opened-app display and window management.
pub fn enumerate_open_windows() -> Vec<OpenWindowInfo> {
    #[cfg(target_os = "windows")]
    {
        struct EnumCtx {
            own_pid: u32,
            fg_hwnd: isize,
            hwnds: Vec<HWND>,
        }

        unsafe extern "system" fn callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut EnumCtx);
            if is_eligible_taskbar_window(hwnd, ctx.own_pid) {
                ctx.hwnds.push(hwnd);
            }
            BOOL(1)
        }

        let fg = unsafe { GetForegroundWindow() };
        let fg_raw = fg.0 as isize;

        let mut ctx = EnumCtx {
            own_pid: std::process::id(),
            fg_hwnd: fg_raw,
            hwnds: Vec::new(),
        };

        unsafe {
            let _ = EnumWindows(Some(callback), LPARAM(&mut ctx as *mut _ as isize));
        }

        let mut items: Vec<OpenWindowInfo> = ctx
            .hwnds
            .into_iter()
            .map(|hwnd| {
                let raw = hwnd.0 as isize;
                let title = read_hwnd_title(hwnd);
                let (_pid, exe_path, process_name) = read_hwnd_exe(hwnd);
                let icon_data_url = get_window_icon_cached(hwnd, &exe_path);
                let is_minimized = unsafe { IsIconic(hwnd).as_bool() };
                let is_foreground = raw == ctx.fg_hwnd && !is_minimized;

                OpenWindowInfo {
                    hwnd: raw,
                    title,
                    process_name,
                    exe_path,
                    icon_data_url,
                    is_minimized,
                    is_foreground,
                }
            })
            .collect();

        items.sort_by_key(|item| item.hwnd);
        items
    }

    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

/// Minimizes all visible OS windows to show the MilkyShell desktop, or restores
/// the previously minimized batch if clicked again. Never minimizes MilkyShell itself.
pub fn toggle_show_desktop_windows() -> bool {
    #[cfg(target_os = "windows")]
    {
        let open = enumerate_open_windows();
        let active: Vec<isize> = open
            .iter()
            .filter(|w| !w.is_minimized)
            .map(|w| w.hwnd)
            .collect();

        if !active.is_empty() {
            for raw in &active {
                unsafe {
                    let hwnd = HWND(*raw as *mut _);
                    let _ = ShowWindow(hwnd, SW_MINIMIZE);
                }
            }
            if let Ok(mut guard) = show_desktop_store().lock() {
                *guard = active;
            }
            return true;
        }

        if let Ok(mut guard) = show_desktop_store().lock() {
            for raw in guard.drain(..) {
                unsafe {
                    let hwnd = HWND(raw as *mut _);
                    if IsWindow(Some(hwnd)).as_bool() {
                        let _ = ShowWindow(hwnd, SW_RESTORE);
                    }
                }
            }
        }
        false
    }

    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

/// Lists user-facing background apps and active tray/desktop processes
/// (filtering out OS kernel plumbing) for the bottom-dock `^` overflow popover.
pub fn enumerate_background_processes() -> Vec<BackgroundProcessInfo> {
    #[cfg(target_os = "windows")]
    {
        let open_windows = enumerate_open_windows();
        let mut window_by_exe: HashMap<String, (isize, String)> = HashMap::new();
        for w in &open_windows {
            if !w.exe_path.is_empty() {
                window_by_exe
                    .entry(w.exe_path.to_lowercase())
                    .or_insert((w.hwnd, w.title.clone()));
            }
        }

        let own_pid = std::process::id();
        let ignored_procs: HashSet<&str> = [
            "system",
            "registry",
            "smss.exe",
            "csrss.exe",
            "wininit.exe",
            "services.exe",
            "lsass.exe",
            "svchost.exe",
            "fontdrvhost.exe",
            "dwm.exe",
            "conhost.exe",
            "audiodg.exe",
            "wmiprvse.exe",
            "sihost.exe",
            "ctfmon.exe",
            "dllhost.exe",
            "runtimebroker.exe",
            "taskhostw.exe",
            "searchindexer.exe",
            "searchhost.exe",
            "startmenuexperiencehost.exe",
            "shellexperiencehost.exe",
            "textinputhost.exe",
            "applicationframehost.exe",
            "msedgewebview2.exe",
            "spoolsv.exe",
            "dashost.exe",
            "memory compression",
        ]
        .into_iter()
        .collect();

        let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
            return Vec::new();
        };

        let mut by_exe: HashMap<String, BackgroundProcessInfo> = HashMap::new();
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };

        unsafe {
            if Process32FirstW(snap, &mut entry).is_ok() {
                loop {
                    let pid = entry.th32ProcessID;
                    if pid > 4 && pid != own_pid {
                        let nul_pos = entry
                            .szExeFile
                            .iter()
                            .position(|&c| c == 0)
                            .unwrap_or(entry.szExeFile.len());
                        let proc_name = String::from_utf16_lossy(&entry.szExeFile[..nul_pos]);
                        let proc_lower = proc_name.to_lowercase();

                        if !ignored_procs.contains(proc_lower.as_str()) {
                            if let Ok(proc_h) = OpenProcess(
                                PROCESS_QUERY_LIMITED_INFORMATION,
                                false,
                                pid,
                            ) {
                                let mut path_buf = vec![0u16; 1024];
                                let mut size = path_buf.len() as u32;
                                let exe_path = if QueryFullProcessImageNameW(
                                    proc_h,
                                    PROCESS_NAME_FORMAT(0),
                                    PWSTR(path_buf.as_mut_ptr()),
                                    &mut size,
                                )
                                .is_ok()
                                    && size > 0
                                {
                                    String::from_utf16_lossy(&path_buf[..size as usize])
                                } else {
                                    String::new()
                                };

                                let mut mem = PROCESS_MEMORY_COUNTERS {
                                    cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                                    ..Default::default()
                                };
                                let mem_mb = if GetProcessMemoryInfo(
                                    proc_h,
                                    &mut mem,
                                    std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
                                )
                                .is_ok()
                                {
                                    (mem.WorkingSetSize / (1024 * 1024)) as u32
                                } else {
                                    0
                                };
                                let _ = CloseHandle(proc_h);

                                if !exe_path.is_empty() {
                                    let exe_lower = exe_path.to_lowercase();
                                    let is_user_space = !exe_lower.contains("\\windows\\system32\\")
                                        && !exe_lower.contains("\\windows\\syswow64\\")
                                        || matches!(
                                            proc_lower.as_str(),
                                            "securityhealthsystray.exe"
                                                | "taskmgr.exe"
                                                | "explorer.exe"
                                                | "notepad.exe"
                                        );

                                    if is_user_space {
                                        let stem = Path::new(&proc_name)
                                            .file_stem()
                                            .and_then(|s| s.to_str())
                                            .unwrap_or(&proc_name);
                                        let win_match = window_by_exe.get(&exe_lower).cloned();
                                        let entry_ref = by_exe.entry(exe_lower).or_insert_with(|| {
                                            BackgroundProcessInfo {
                                                pid,
                                                name: friendly_app_name(stem),
                                                process_name: proc_name.clone(),
                                                exe_path: exe_path.clone(),
                                                memory_mb: 0,
                                                icon_data_url: extract_icon_data_url(&exe_path),
                                                hwnd: win_match.as_ref().map(|m| m.0),
                                                window_title: win_match.map(|m| m.1),
                                            }
                                        });
                                        entry_ref.memory_mb = entry_ref.memory_mb.saturating_add(mem_mb);
                                    }
                                }
                            }
                        }
                    }

                    if Process32NextW(snap, &mut entry).is_err() {
                        break;
                    }
                }
            }
            let _ = CloseHandle(snap);
        }

        let mut list: Vec<BackgroundProcessInfo> = by_exe.into_values().collect();
        list.sort_by(|a, b| {
            b.hwnd
                .is_none()
                .cmp(&a.hwnd.is_none())
                .then_with(|| b.memory_mb.cmp(&a.memory_mb))
        });
        list.truncate(32);
        list
    }

    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

pub fn terminate_process_pid(pid: u32) -> Result<(), String> {
    if pid <= 4 || pid == std::process::id() {
        return Err("Refusing to terminate protected system or self process".to_string());
    }
    #[cfg(target_os = "windows")]
    unsafe {
        let handle = OpenProcess(PROCESS_TERMINATE, false, pid)
            .map_err(|e| format!("Permission denied or process exited: {e}"))?;
        let res = TerminateProcess(handle, 1);
        let _ = CloseHandle(handle);
        res.map_err(|e| format!("Failed ending task: {e}"))?;
    }
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn force_focus_hwnd(hwnd: HWND) {
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        } else {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        let fg = GetForegroundWindow();
        let fg_tid = if !fg.is_invalid() {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let cur_tid = GetCurrentThreadId();
        let attached = fg_tid != 0 && fg_tid != cur_tid && AttachThreadInput(cur_tid, fg_tid, true).as_bool();
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        if attached {
            let _ = AttachThreadInput(cur_tid, fg_tid, false);
        }
    }
}

pub fn focus_or_toggle_hwnd(hwnd_raw: isize) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        if !IsWindow(Some(hwnd)).as_bool() {
            return Err("Window no longer exists".to_string());
        }
        let fg = GetForegroundWindow();
        if IsIconic(hwnd).as_bool() {
            force_focus_hwnd(hwnd);
        } else if fg == hwnd {
            let _ = ShowWindow(hwnd, SW_MINIMIZE);
        } else {
            force_focus_hwnd(hwnd);
        }
    }
    Ok(())
}

pub fn close_hwnd(hwnd_raw: isize) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        if IsWindow(Some(hwnd)).as_bool() {
            let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
    }
    Ok(())
}
