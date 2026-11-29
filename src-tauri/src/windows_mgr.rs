use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{
    atomic::{AtomicBool, AtomicU32, Ordering},
    Mutex, OnceLock,
};
use std::thread;
use tauri::{AppHandle, Emitter, Manager};

use crate::apps::{extract_icon_data_url, friendly_app_name};

#[cfg(target_os = "windows")]
use crate::apps::hicon_to_png_data_url_no_destroy;

#[cfg(target_os = "windows")]
use windows::{
    core::{BOOL, PWSTR},
    Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, RECT, WPARAM},
    Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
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
    Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_ESCAPE, VK_LMENU, VK_LWIN, VK_MENU, VK_RMENU, VK_RWIN,
        VK_SHIFT, VK_TAB,
    },
    Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, CallNextHookEx, DispatchMessageW, EnumWindows, GetClassLongPtrW,
        GetClassNameW, GetForegroundWindow, GetMessageW, GetSystemMetrics, GetWindowLongPtrW,
        GetWindowRect, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
        IsWindow, IsWindowVisible, IsZoomed, PostMessageW, PostThreadMessageW, SendMessageTimeoutW,
        SetForegroundWindow, SetWindowPos, SetWindowsHookExW, ShowWindow, TranslateMessage,
        UnhookWindowsHookEx, GCLP_HICON, GCLP_HICONSM, GWL_EXSTYLE, HC_ACTION, ICON_BIG,
        ICON_SMALL2, KBDLLHOOKSTRUCT, LLKHF_ALTDOWN, MSG, SMTO_ABORTIFHUNG, SM_CXSCREEN,
        SM_CYSCREEN, SWP_NOACTIVATE, SWP_NOZORDER, SW_MINIMIZE, SW_RESTORE, SW_SHOW,
        WH_KEYBOARD_LL, WM_CLOSE, WM_GETICON, WM_KEYDOWN, WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN,
        WM_SYSKEYUP, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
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

pub fn focus_window_strict_hwnd(hwnd_raw: isize) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut _);
        if !IsWindow(Some(hwnd)).as_bool() {
            return Err("Window no longer exists".to_string());
        }
        force_focus_hwnd(hwnd);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = hwnd_raw;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TileBounds {
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TileRect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TileLayout {
    SideBySide,
    Grid,
    FocusSplit,
    Cascade,
}

impl TileLayout {
    pub fn from_str(raw: &str) -> Self {
        match raw.trim().to_lowercase().as_str() {
            "side-by-side" => Self::SideBySide,
            "focus-split" => Self::FocusSplit,
            "cascade" => Self::Cascade,
            _ => Self::Grid,
        }
    }
}

/// Computes non-overlapping desktop tiling coordinates within `bounds`
/// (except `Cascade`, which steps cleanly inside bounds).
pub fn compute_tiling_rects(
    count: usize,
    bounds: TileBounds,
    layout: TileLayout,
    gap: i32,
) -> Vec<TileRect> {
    if count == 0 || bounds.width <= 0 || bounds.height <= 0 {
        return Vec::new();
    }
    let gap = gap.max(0);

    match layout {
        TileLayout::Cascade => {
            let step_x = 36;
            let step_y = 30;
            let w = ((bounds.width as f64) * 0.72).round() as i32;
            let h = ((bounds.height as f64) * 0.74).round() as i32;
            let max_dx = (bounds.width - w).max(0);
            let max_dy = (bounds.height - h).max(0);
            (0..count)
                .map(|i| {
                    let offset_step = (i % 7) as i32;
                    let dx = (offset_step * step_x).min(max_dx);
                    let dy = (offset_step * step_y).min(max_dy);
                    TileRect {
                        x: bounds.left + dx,
                        y: bounds.top + dy,
                        width: w.max(240),
                        height: h.max(180),
                    }
                })
                .collect()
        }
        TileLayout::FocusSplit => {
            if count == 1 {
                return vec![TileRect {
                    x: bounds.left,
                    y: bounds.top,
                    width: bounds.width,
                    height: bounds.height,
                }];
            }
            let master_w = (((bounds.width - gap) as f64) * 0.58).round() as i32;
            let stack_w = (bounds.width - gap - master_w).max(200);
            let stack_x = bounds.left + master_w + gap;
            let stack_count = count - 1;
            let total_stack_gaps = gap * ((stack_count as i32) - 1);
            let each_h = ((bounds.height - total_stack_gaps) / (stack_count as i32)).max(120);

            let mut out = Vec::with_capacity(count);
            out.push(TileRect {
                x: bounds.left,
                y: bounds.top,
                width: master_w,
                height: bounds.height,
            });
            for idx in 0..stack_count {
                let y = bounds.top + (idx as i32) * (each_h + gap);
                let h = if idx + 1 == stack_count {
                    (bounds.top + bounds.height - y).max(120)
                } else {
                    each_h
                };
                out.push(TileRect {
                    x: stack_x,
                    y,
                    width: stack_w,
                    height: h,
                });
            }
            out
        }
        TileLayout::SideBySide | TileLayout::Grid => {
            let cols = match layout {
                TileLayout::SideBySide => count.min(4).max(1),
                TileLayout::Grid => (count as f64).sqrt().ceil().max(1.0) as usize,
                _ => 1,
            };
            let rows = count.div_ceil(cols);
            let total_row_gaps = gap * ((rows as i32) - 1);
            let row_h = ((bounds.height - total_row_gaps) / (rows as i32)).max(140);

            let mut out = Vec::with_capacity(count);
            let mut idx = 0;
            for r in 0..rows {
                let remaining = count - idx;
                let items_in_row = remaining.min(cols);
                let total_col_gaps = gap * ((items_in_row as i32) - 1);
                let col_w = ((bounds.width - total_col_gaps) / (items_in_row as i32)).max(180);
                let y = bounds.top + (r as i32) * (row_h + gap);
                let h = if r + 1 == rows {
                    (bounds.top + bounds.height - y).max(140)
                } else {
                    row_h
                };

                for c in 0..items_in_row {
                    let x = bounds.left + (c as i32) * (col_w + gap);
                    let w = if c + 1 == items_in_row {
                        (bounds.left + bounds.width - x).max(180)
                    } else {
                        col_w
                    };
                    out.push(TileRect {
                        x,
                        y,
                        width: w,
                        height: h,
                    });
                    idx += 1;
                }
            }
            out
        }
    }
}

/// Tiles open desktop windows cleanly using Win32 `SetWindowPos`, respecting MilkyShell's
/// `--top-gap`, Far-Left Tools Dock (`74px` + gutters), and bottom floating pill taskbar bounds.
pub fn tile_open_windows_on_monitor(app: &AppHandle, layout_raw: &str) -> Result<usize, String> {
    #[cfg(target_os = "windows")]
    {
        let mut windows = enumerate_open_windows();
        let mut targets: Vec<OpenWindowInfo> =
            windows.iter().filter(|w| !w.is_minimized).cloned().collect();
        if targets.is_empty() {
            // If all windows were minimized, restore up to 4 most recent open windows
            targets = windows.drain(..).take(4).collect();
        }
        if targets.is_empty() {
            return Ok(0);
        }

        // Move current foreground window to index 0 so Focus Split favors active app
        if let Some(fg_idx) = targets.iter().position(|w| w.is_foreground) {
            if fg_idx > 0 {
                let active = targets.remove(fg_idx);
                targets.insert(0, active);
            }
        }

        let (mon_x, mon_y, mon_w, mon_h, scale) = app
            .get_webview_window("desktop-canvas")
            .or_else(|| app.get_webview_window("shell-bar"))
            .and_then(|win| {
                let scale = win.scale_factor().unwrap_or(1.0);
                win.primary_monitor().ok().flatten().map(|m| {
                    let p = m.position();
                    let s = m.size();
                    (p.x, p.y, s.width as i32, s.height as i32, scale)
                })
            })
            .unwrap_or_else(|| unsafe {
                (0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN), 1.0)
            });

        // Respect MilkyShell gutters:
        // Left dock: 18px outer + 74px bar + 16px gutter = 108 logical px
        // Top gap: 31px --top-gap + 8px breathing = 39 logical px
        // Right margin: 18 logical px
        // Bottom pill taskbar: 62px --taskbar-height + 24px margin = 86 logical px
        let pad_left = (108.0 * scale).round() as i32;
        let pad_top = (39.0 * scale).round() as i32;
        let pad_right = (18.0 * scale).round() as i32;
        let pad_bottom = (86.0 * scale).round() as i32;
        let gap = (12.0 * scale).round() as i32;

        let bounds = TileBounds {
            left: mon_x + pad_left,
            top: mon_y + pad_top,
            width: (mon_w - pad_left - pad_right).max(360),
            height: (mon_h - pad_top - pad_bottom).max(260),
        };

        let layout = TileLayout::from_str(layout_raw);
        let rects = compute_tiling_rects(targets.len(), bounds, layout, gap);

        for (win_info, rect) in targets.iter().zip(rects.iter()) {
            let hwnd = HWND(win_info.hwnd as *mut _);
            unsafe {
                if !IsWindow(Some(hwnd)).as_bool() {
                    continue;
                }
                if IsIconic(hwnd).as_bool() || IsZoomed(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }

                // Compensate for Windows 11 invisible DWM resize shadow border
                let (mut pad_l, mut pad_t, mut pad_r, mut pad_b) = (0, 0, 0, 0);
                let mut wr = RECT::default();
                let mut ext = RECT::default();
                if GetWindowRect(hwnd, &mut wr).is_ok()
                    && DwmGetWindowAttribute(
                        hwnd,
                        DWMWA_EXTENDED_FRAME_BOUNDS,
                        &mut ext as *mut _ as *mut _,
                        std::mem::size_of::<RECT>() as u32,
                    )
                    .is_ok()
                {
                    pad_l = (ext.left - wr.left).clamp(0, 24);
                    pad_t = (ext.top - wr.top).clamp(0, 24);
                    pad_r = (wr.right - ext.right).clamp(0, 24);
                    pad_b = (wr.bottom - ext.bottom).clamp(0, 24);
                }

                let _ = SetWindowPos(
                    hwnd,
                    None,
                    rect.x - pad_l,
                    rect.y - pad_t,
                    rect.width + pad_l + pad_r,
                    rect.height + pad_t + pad_b,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
        }

        Ok(targets.len())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, layout_raw);
        Ok(0)
    }
}

static HOOK_APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static ALT_TAB_ACTIVE: AtomicBool = AtomicBool::new(false);
static HOOK_THREAD_ID: AtomicU32 = AtomicU32::new(0);

#[cfg(target_os = "windows")]
unsafe extern "system" fn alt_tab_ll_hook(ncode: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if ncode == HC_ACTION as i32 {
        let kb = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let msg = wparam.0 as u32;
        let is_down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
        let is_up = msg == WM_KEYUP || msg == WM_SYSKEYUP;

        if is_down && kb.vkCode == VK_TAB.0 as u32 && (kb.flags.0 & LLKHF_ALTDOWN.0) != 0 {
            let ctrl_down = (GetAsyncKeyState(VK_CONTROL.0 as i32) as u16 & 0x8000) != 0;
            let win_down = ((GetAsyncKeyState(VK_LWIN.0 as i32) as u16 & 0x8000) != 0)
                || ((GetAsyncKeyState(VK_RWIN.0 as i32) as u16 & 0x8000) != 0);
            if !ctrl_down && !win_down {
                let shift_down = (GetAsyncKeyState(VK_SHIFT.0 as i32) as u16 & 0x8000) != 0;
                ALT_TAB_ACTIVE.store(true, Ordering::SeqCst);
                if let Some(app) = HOOK_APP_HANDLE.get() {
                    let _ = app.emit_to(
                        "shell-bar",
                        "milkyshell:alt-tab-step",
                        if shift_down { -1i32 } else { 1i32 },
                    );
                }
                return LRESULT(1);
            }
        } else if is_down && kb.vkCode == VK_ESCAPE.0 as u32 && ALT_TAB_ACTIVE.load(Ordering::SeqCst)
        {
            ALT_TAB_ACTIVE.store(false, Ordering::SeqCst);
            if let Some(app) = HOOK_APP_HANDLE.get() {
                let _ = app.emit_to("shell-bar", "milkyshell:alt-tab-cancel", true);
            }
            return LRESULT(1);
        } else if is_up
            && (kb.vkCode == VK_LMENU.0 as u32
                || kb.vkCode == VK_RMENU.0 as u32
                || kb.vkCode == VK_MENU.0 as u32)
            && ALT_TAB_ACTIVE.swap(false, Ordering::SeqCst)
        {
            if let Some(app) = HOOK_APP_HANDLE.get() {
                let _ = app.emit_to("shell-bar", "milkyshell:alt-tab-commit", true);
            }
        }
    }

    CallNextHookEx(None, ncode, wparam, lparam)
}

pub fn start_alt_tab_hook(app: AppHandle) {
    let _ = HOOK_APP_HANDLE.set(app);
    #[cfg(target_os = "windows")]
    {
        if HOOK_THREAD_ID.load(Ordering::SeqCst) != 0 {
            return;
        }
        thread::spawn(|| unsafe {
            let tid = GetCurrentThreadId();
            HOOK_THREAD_ID.store(tid, Ordering::SeqCst);
            let Ok(hhook) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(alt_tab_ll_hook), None, 0)
            else {
                HOOK_THREAD_ID.store(0, Ordering::SeqCst);
                return;
            };
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            let _ = UnhookWindowsHookEx(hhook);
            HOOK_THREAD_ID.store(0, Ordering::SeqCst);
        });
    }
}

pub fn stop_alt_tab_hook() {
    #[cfg(target_os = "windows")]
    {
        let tid = HOOK_THREAD_ID.swap(0, Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn safe_bounds() -> TileBounds {
        TileBounds {
            left: 108,
            top: 39,
            width: 1410,
            height: 739,
        }
    }

    #[test]
    fn tiles_side_by_side_within_safe_bounds() {
        let b = safe_bounds();
        let rects = compute_tiling_rects(3, b, TileLayout::SideBySide, 12);
        assert_eq!(rects.len(), 3);
        for r in &rects {
            assert!(r.x >= b.left);
            assert!(r.y >= b.top);
            assert!(r.x + r.width <= b.left + b.width);
            assert!(r.y + r.height <= b.top + b.height);
        }
        assert!(rects[0].x + rects[0].width < rects[1].x);
        assert!(rects[1].x + rects[1].width < rects[2].x);
    }

    #[test]
    fn tiles_grid_without_overlap() {
        let b = safe_bounds();
        let rects = compute_tiling_rects(4, b, TileLayout::Grid, 12);
        assert_eq!(rects.len(), 4);
        for i in 0..rects.len() {
            for j in (i + 1)..rects.len() {
                let a = rects[i];
                let c = rects[j];
                let overlaps_x = a.x < c.x + c.width && c.x < a.x + a.width;
                let overlaps_y = a.y < c.y + c.height && c.y < a.y + a.height;
                assert!(!(overlaps_x && overlaps_y), "Tile {i} overlaps {j}");
            }
        }
    }

    #[test]
    fn tiles_focus_split_master_and_stack() {
        let b = safe_bounds();
        let rects = compute_tiling_rects(3, b, TileLayout::FocusSplit, 12);
        assert_eq!(rects.len(), 3);
        assert_eq!(rects[0].height, b.height);
        assert!(rects[0].width > rects[1].width);
        assert!(rects[1].y + rects[1].height < rects[2].y);
    }
}
