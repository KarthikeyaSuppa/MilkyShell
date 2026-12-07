use serde::{Deserialize, Serialize};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
use windows::{
    core::GUID,
    Devices::Radios::{Radio, RadioKind, RadioState},
    Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation},
    System::Power::{EnergySaverStatus, PowerManager},
    Win32::Devices::Display::{
        DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR,
        GetPhysicalMonitorsFromHMONITOR, SetMonitorBrightness, PHYSICAL_MONITOR,
    },
    Win32::Foundation::{HANDLE, POINT, SYSTEMTIME},
    Win32::Graphics::Gdi::{MonitorFromPoint, MONITOR_DEFAULTTOPRIMARY},
    Win32::Media::Audio::{
        eConsole, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator,
    },
    Win32::NetworkManagement::WiFi::{
        wlan_interface_state_connected, wlan_intf_opcode_current_connection, WlanCloseHandle,
        WlanEnumInterfaces, WlanFreeMemory, WlanOpenHandle, WlanQueryInterface,
        WLAN_CONNECTION_ATTRIBUTES, WLAN_INTERFACE_INFO_LIST,
    },
    Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    },
    Win32::System::Power::{GetSystemPowerStatus, SetSuspendState, SYSTEM_POWER_STATUS},
    Win32::System::Shutdown::{ExitWindowsEx, LockWorkStation, EWX_LOGOFF, SHUTDOWN_REASON},
    Win32::System::SystemInformation::GetLocalTime,
    Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_LWIN,
    },
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatusInfo {
    pub is_connected: bool,
    pub connection_type: String, // "wifi" | "ethernet" | "offline"
    pub wifi_ssid: String,
    pub wifi_enabled: bool,
    pub bluetooth_supported: bool,
    pub bluetooth_enabled: bool,
    pub energy_saver_active: bool,
    pub brightness_supported: bool,
    pub brightness_percent: u8,
    pub has_battery: bool,
    pub battery_percent: u8,
    pub is_charging: bool,
    pub volume_percent: u8,
    pub is_muted: bool,
    pub username: String,
}

impl Default for SystemStatusInfo {
    fn default() -> Self {
        Self {
            is_connected: true,
            connection_type: "wifi".to_string(),
            wifi_ssid: String::new(),
            wifi_enabled: true,
            bluetooth_supported: false,
            bluetooth_enabled: false,
            energy_saver_active: false,
            brightness_supported: false,
            brightness_percent: 100,
            has_battery: false,
            battery_percent: 100,
            is_charging: false,
            volume_percent: 65,
            is_muted: false,
            username: "User".to_string(),
        }
    }
}

static WMI_BRIGHTNESS_CACHE: OnceLock<Mutex<(Option<(bool, u8)>, Instant)>> = OnceLock::new();

fn wmi_brightness_cache() -> &'static Mutex<(Option<(bool, u8)>, Instant)> {
    WMI_BRIGHTNESS_CACHE.get_or_init(|| Mutex::new((None, Instant::now() - Duration::from_secs(60))))
}

#[cfg(target_os = "windows")]
fn with_com_mta<T, F>(op: F) -> T
where
    F: FnOnce() -> T,
{
    unsafe {
        let init = CoInitializeEx(None, COINIT_MULTITHREADED);
        let res = op();
        if init.is_ok() {
            CoUninitialize();
        }
        res
    }
}

#[cfg(target_os = "windows")]
fn read_connectivity() -> (bool, String, String) {
    let Ok(profile) = NetworkInformation::GetInternetConnectionProfile() else {
        return (false, "offline".to_string(), String::new());
    };
    let level = profile
        .GetNetworkConnectivityLevel()
        .unwrap_or(NetworkConnectivityLevel::None);
    let is_connected = matches!(
        level,
        NetworkConnectivityLevel::InternetAccess | NetworkConnectivityLevel::ConstrainedInternetAccess
    );
    if !is_connected {
        return (false, "offline".to_string(), String::new());
    }
    let is_wlan = profile.IsWlanConnectionProfile().unwrap_or(false);
    let profile_name = profile
        .ProfileName()
        .map(|s| s.to_string_lossy())
        .unwrap_or_default()
        .trim()
        .to_string();
    (
        true,
        if is_wlan {
            "wifi".to_string()
        } else {
            "ethernet".to_string()
        },
        profile_name,
    )
}

#[cfg(target_os = "windows")]
fn read_wifi_ssid(fallback_profile_name: &str) -> String {
    let queried = unsafe {
        let mut neg_version = 0u32;
        let mut handle = HANDLE::default();
        if WlanOpenHandle(2, None, &mut neg_version, &mut handle) != 0 {
            String::new()
        } else {
            let mut list_ptr: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
            let mut ssid_out = String::new();

            if WlanEnumInterfaces(handle, None, &mut list_ptr) == 0 && !list_ptr.is_null() {
                let list = &*list_ptr;
                let count = list.dwNumberOfItems as usize;
                let base = list.InterfaceInfo.as_ptr();
                for idx in 0..count {
                    let info = &*base.add(idx);
                    if info.isState == wlan_interface_state_connected {
                        let mut data_size = 0u32;
                        let mut conn_ptr: *mut core::ffi::c_void = std::ptr::null_mut();
                        let guid: GUID = info.InterfaceGuid;
                        if WlanQueryInterface(
                            handle,
                            &guid,
                            wlan_intf_opcode_current_connection,
                            None,
                            &mut data_size,
                            &mut conn_ptr,
                            None,
                        ) == 0
                            && !conn_ptr.is_null()
                        {
                            let attrs = &*(conn_ptr as *const WLAN_CONNECTION_ATTRIBUTES);
                            let raw_ssid = &attrs.wlanAssociationAttributes.dot11Ssid;
                            let len = (raw_ssid.uSSIDLength as usize).min(raw_ssid.ucSSID.len());
                            ssid_out = String::from_utf8_lossy(&raw_ssid.ucSSID[..len])
                                .trim()
                                .to_string();
                            WlanFreeMemory(conn_ptr);
                            if !ssid_out.is_empty() {
                                break;
                            }
                        }
                    }
                }
                WlanFreeMemory(list_ptr as *const _);
            }

            let _ = WlanCloseHandle(handle, None);
            ssid_out
        }
    };

    if !queried.is_empty() {
        queried
    } else {
        fallback_profile_name.to_string()
    }
}

#[cfg(target_os = "windows")]
fn read_radios_state() -> (bool, bool, bool) {
    let mut wifi_on = true;
    let mut bt_supported = false;
    let mut bt_on = false;

    if let Ok(op) = Radio::GetRadiosAsync() {
        if let Ok(radios) = op.get() {
            for r in radios {
                let Ok(kind) = r.Kind() else { continue };
                let is_on = r.State().map(|s| s == RadioState::On).unwrap_or(false);
                if kind == RadioKind::WiFi {
                    wifi_on = is_on;
                } else if kind == RadioKind::Bluetooth {
                    bt_supported = true;
                    bt_on = is_on;
                }
            }
        }
    }

    (wifi_on, bt_supported, bt_on)
}

#[cfg(target_os = "windows")]
fn toggle_radio_kind(target_kind: RadioKind) -> Result<bool, String> {
    with_com_mta(|| {
        let _ = Radio::RequestAccessAsync().and_then(|op| op.get());
        let radios = Radio::GetRadiosAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        for radio in radios {
            if radio.Kind().ok() == Some(target_kind) {
                let current_on = radio.State().map(|s| s == RadioState::On).unwrap_or(false);
                let next_state = if current_on {
                    RadioState::Off
                } else {
                    RadioState::On
                };
                radio
                    .SetStateAsync(next_state)
                    .map_err(|e| e.to_string())?
                    .get()
                    .map_err(|e| e.to_string())?;
                let verified = radio
                    .State()
                    .map(|s| s == RadioState::On)
                    .unwrap_or(!current_on);
                return Ok(verified);
            }
        }

        Err("No matching hardware radio adapter found".to_string())
    })
}

pub fn toggle_bluetooth_radio() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        toggle_radio_kind(RadioKind::Bluetooth)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

pub fn toggle_wifi_radio() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        toggle_radio_kind(RadioKind::WiFi)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

#[cfg(target_os = "windows")]
fn read_dxva_brightness() -> Option<u8> {
    unsafe {
        let hmon = MonitorFromPoint(POINT { x: 8, y: 8 }, MONITOR_DEFAULTTOPRIMARY);
        let mut count = 0u32;
        if GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count).is_err() || count == 0 {
            return None;
        }
        let mut monitors = vec![PHYSICAL_MONITOR::default(); count as usize];
        if GetPhysicalMonitorsFromHMONITOR(hmon, &mut monitors).is_err() {
            return None;
        }
        let mut min_b = 0u32;
        let mut cur_b = 0u32;
        let mut max_b = 0u32;
        let ok = GetMonitorBrightness(
            monitors[0].hPhysicalMonitor,
            &mut min_b,
            &mut cur_b,
            &mut max_b,
        ) != 0;
        let _ = DestroyPhysicalMonitors(&monitors);

        if ok && max_b > min_b {
            let pct = (((cur_b.saturating_sub(min_b)) as f32 / (max_b - min_b) as f32) * 100.0)
                .round()
                .clamp(0.0, 100.0) as u8;
            Some(pct)
        } else {
            None
        }
    }
}

#[cfg(target_os = "windows")]
fn read_brightness_cached() -> (bool, u8) {
    if let Some(pct) = read_dxva_brightness() {
        return (true, pct);
    }

    if let Ok(guard) = wmi_brightness_cache().lock() {
        if let (Some(cached), when) = *guard {
            if when.elapsed() < Duration::from_secs(12) {
                return cached;
            }
        }
    }

    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-Command",
            "(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty CurrentBrightness)",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let resolved = match output {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if let Ok(val) = text.parse::<u8>() {
                (true, val.min(100))
            } else {
                (false, 100)
            }
        }
        _ => (false, 100),
    };

    if let Ok(mut guard) = wmi_brightness_cache().lock() {
        *guard = (Some(resolved), Instant::now());
    }
    resolved
}

pub fn set_monitor_brightness(percent: u8) -> Result<u8, String> {
    let clamped = percent.clamp(0, 100);
    #[cfg(target_os = "windows")]
    {
        let mut applied_dxva = false;
        unsafe {
            let hmon = MonitorFromPoint(POINT { x: 8, y: 8 }, MONITOR_DEFAULTTOPRIMARY);
            let mut count = 0u32;
            if GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count).is_ok() && count > 0 {
                let mut monitors = vec![PHYSICAL_MONITOR::default(); count as usize];
                if GetPhysicalMonitorsFromHMONITOR(hmon, &mut monitors).is_ok() {
                    let mut min_b = 0u32;
                    let mut cur_b = 0u32;
                    let mut max_b = 0u32;
                    if GetMonitorBrightness(
                        monitors[0].hPhysicalMonitor,
                        &mut min_b,
                        &mut cur_b,
                        &mut max_b,
                    ) != 0
                        && max_b > min_b
                    {
                        let target = min_b
                            + (((max_b - min_b) as f32) * (clamped as f32 / 100.0)).round() as u32;
                        if SetMonitorBrightness(monitors[0].hPhysicalMonitor, target) != 0 {
                            applied_dxva = true;
                        }
                    }
                    let _ = DestroyPhysicalMonitors(&monitors);
                }
            }
        }

        if !applied_dxva {
            let script = format!(
                "$m = Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue; if ($m) {{ $m.WmiSetBrightness(1, {clamped}) | Out-Null }}"
            );
            let status = Command::new("powershell")
                .args(["-NoProfile", "-Command", &script])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map_err(|e| format!("Failed updating WMI brightness: {e}"))?;
            if !status.success() {
                return Err("Brightness adjustment is not supported on this display".to_string());
            }
            if let Ok(mut guard) = wmi_brightness_cache().lock() {
                *guard = (Some((true, clamped)), Instant::now());
            }
        }
    }
    Ok(clamped)
}

#[cfg(target_os = "windows")]
fn read_battery() -> (bool, u8, bool) {
    let mut sps = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut sps).is_err() } {
        return (false, 100, false);
    }
    let has_battery = (sps.BatteryFlag & 128) == 0 && sps.BatteryFlag != 255;
    let pct = if sps.BatteryLifePercent <= 100 {
        sps.BatteryLifePercent
    } else {
        100
    };
    let charging = sps.ACLineStatus == 1;
    (has_battery, pct, charging)
}

#[cfg(target_os = "windows")]
fn with_audio_endpoint<T, F>(op: F) -> Result<T, String>
where
    F: FnOnce(&IAudioEndpointVolume) -> Result<T, String>,
{
    with_com_mta(|| unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| format!("Audio enumerator error: {e}"))?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|e| format!("Audio endpoint error: {e}"))?;
        let volume: IAudioEndpointVolume = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| format!("Audio activation error: {e}"))?;
        op(&volume)
    })
}

pub fn fetch_system_status() -> SystemStatusInfo {
    let username = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "User".to_string());

    #[cfg(target_os = "windows")]
    {
        with_com_mta(|| {
            let (is_connected, connection_type, profile_name) = read_connectivity();
            let wifi_ssid = if connection_type == "wifi" {
                read_wifi_ssid(&profile_name)
            } else {
                String::new()
            };
            let (wifi_enabled, bluetooth_supported, bluetooth_enabled) = read_radios_state();
            let energy_saver_active = PowerManager::EnergySaverStatus()
                .map(|st| st == EnergySaverStatus::On)
                .unwrap_or(false);
            let (brightness_supported, brightness_percent) = read_brightness_cached();
            let (has_battery, battery_percent, is_charging) = read_battery();
            let (volume_percent, is_muted) = with_audio_endpoint(|vol| unsafe {
                let scalar = vol.GetMasterVolumeLevelScalar().unwrap_or(0.5);
                let muted = vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
                Ok(((scalar * 100.0).round().clamp(0.0, 100.0) as u8, muted))
            })
            .unwrap_or((65, false));

            SystemStatusInfo {
                is_connected,
                connection_type,
                wifi_ssid,
                wifi_enabled,
                bluetooth_supported,
                bluetooth_enabled,
                energy_saver_active,
                brightness_supported,
                brightness_percent,
                has_battery,
                battery_percent,
                is_charging,
                volume_percent,
                is_muted,
                username,
            }
        })
    }

    #[cfg(not(target_os = "windows"))]
    {
        SystemStatusInfo {
            username,
            ..SystemStatusInfo::default()
        }
    }
}

pub fn set_master_volume(percent: u8) -> Result<u8, String> {
    let clamped = percent.clamp(0, 100);
    #[cfg(target_os = "windows")]
    with_audio_endpoint(|vol| unsafe {
        let scalar = (clamped as f32) / 100.0;
        vol.SetMasterVolumeLevelScalar(scalar, std::ptr::null())
            .map_err(|e| format!("Failed setting volume: {e}"))?;
        if clamped > 0 {
            let _ = vol.SetMute(false, std::ptr::null());
        }
        Ok(())
    })?;
    Ok(clamped)
}

pub fn toggle_master_mute() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        return with_audio_endpoint(|vol| unsafe {
            let current = vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
            let next = !current;
            vol.SetMute(next, std::ptr::null())
                .map_err(|e| format!("Failed toggling mute: {e}"))?;
            Ok(next)
        });
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

pub fn perform_power_action(action: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        match action {
            "lock" => unsafe {
                LockWorkStation().map_err(|e| format!("Failed locking workstation: {e}"))?;
            },
            "sleep" => {
                thread::spawn(|| {
                    thread::sleep(Duration::from_millis(80));
                    unsafe {
                        let _ = SetSuspendState(false, false, false);
                    }
                });
            }
            "hibernate" => {
                thread::spawn(|| {
                    thread::sleep(Duration::from_millis(80));
                    unsafe {
                        let _ = SetSuspendState(true, false, false);
                    }
                });
            }
            "signout" => unsafe {
                ExitWindowsEx(EWX_LOGOFF, SHUTDOWN_REASON(0))
                    .map_err(|e| format!("Failed signing out: {e}"))?;
            },
            "restart" => {
                Command::new("shutdown")
                    .args(["/r", "/t", "0"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| format!("Failed restarting PC: {e}"))?;
            }
            "shutdown" => {
                Command::new("shutdown")
                    .args(["/s", "/t", "0"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .map_err(|e| format!("Failed shutting down PC: {e}"))?;
            }
            _ => return Err(format!("Unsupported power action: {action}")),
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = action;
    Ok(())
}

/// Sends Windows' native `Win + K` keystroke after a short yield so mouse release
/// completes before Windows opens the Cast flyout.
pub fn send_win_cast_shortcut() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        thread::spawn(|| {
            thread::sleep(Duration::from_millis(90));
            unsafe {
                let vk_k = VIRTUAL_KEY(0x4B);
                let mk_key = |vk: VIRTUAL_KEY, flags| INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: vk,
                            wScan: 0,
                            dwFlags: flags,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                };
                let inputs = [
                    mk_key(VK_LWIN, Default::default()),
                    mk_key(vk_k, Default::default()),
                    mk_key(vk_k, KEYEVENTF_KEYUP),
                    mk_key(VK_LWIN, KEYEVENTF_KEYUP),
                ];
                SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
            }
        });
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDateTimeInfo {
    pub year: u16,
    pub month: u16,
    pub day: u16,
    pub weekday_index: u16,
    pub hour24: u16,
    pub minute: u16,
    pub second: u16,
    pub date_iso: String,
    pub weekday_short: String,
    pub weekday_long: String,
    pub month_short: String,
    pub month_long: String,
    pub time12: String,
    pub time24: String,
    pub display_summary: String,
    pub spoken_summary: String,
}

const WEEKDAYS_SHORT: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_LONG: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];
const MONTHS_SHORT: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const MONTHS_LONG: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

pub fn format_local_datetime_parts(
    year: u16,
    month: u16,
    day: u16,
    weekday_index: u16,
    hour24: u16,
    minute: u16,
    second: u16,
) -> LocalDateTimeInfo {
    let wd_idx = (weekday_index as usize).min(6);
    let mo_idx = month.saturating_sub(1).min(11) as usize;
    let weekday_short = WEEKDAYS_SHORT[wd_idx].to_string();
    let weekday_long = WEEKDAYS_LONG[wd_idx].to_string();
    let month_short = MONTHS_SHORT[mo_idx].to_string();
    let month_long = MONTHS_LONG[mo_idx].to_string();

    let am_pm = if hour24 >= 12 { "PM" } else { "AM" };
    let h12 = match hour24 % 12 {
        0 => 12,
        v => v,
    };
    let time12 = format!("{h12:02}:{minute:02}:{second:02} {am_pm}");
    let time12_no_sec = format!("{h12}:{minute:02} {am_pm}");
    let time24 = format!("{hour24:02}:{minute:02}:{second:02}");
    let date_iso = format!("{year:04}-{month:02}-{day:02}");
    let display_summary = format!("{weekday_short}, {month_short} {day}, {year} · {time12}");
    let spoken_summary = format!("{weekday_long}, {month_long} {day}, {year} at {time12_no_sec}");

    LocalDateTimeInfo {
        year,
        month,
        day,
        weekday_index,
        hour24,
        minute,
        second,
        date_iso,
        weekday_short,
        weekday_long,
        month_short,
        month_long,
        time12,
        time24,
        display_summary,
        spoken_summary,
    }
}

pub fn read_local_datetime() -> LocalDateTimeInfo {
    #[cfg(target_os = "windows")]
    unsafe {
        let st: SYSTEMTIME = GetLocalTime();
        format_local_datetime_parts(
            st.wYear,
            st.wMonth,
            st.wDay,
            st.wDayOfWeek,
            st.wHour,
            st.wMinute,
            st.wSecond,
        )
    }
    #[cfg(not(target_os = "windows"))]
    {
        format_local_datetime_parts(2026, 12, 8, 2, 0, 0, 0)
    }
}

pub fn current_local_date_iso() -> String {
    read_local_datetime().date_iso
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_local_midnight_and_noon_dates_accurately() {
        let midnight = format_local_datetime_parts(2026, 12, 8, 2, 0, 5, 9);
        assert_eq!(midnight.date_iso, "2026-12-08");
        assert_eq!(midnight.weekday_long, "Tuesday");
        assert_eq!(midnight.month_long, "December");
        assert_eq!(midnight.time12, "12:05:09 AM");
        assert_eq!(
            midnight.spoken_summary,
            "Tuesday, December 8, 2026 at 12:05 AM"
        );

        let noon = format_local_datetime_parts(2026, 12, 8, 2, 12, 30, 0);
        assert_eq!(noon.time12, "12:30:00 PM");
        assert_eq!(noon.spoken_summary, "Tuesday, December 8, 2026 at 12:30 PM");

        let live = read_local_datetime();
        assert!(live.year >= 2026);
        assert!((1..=12).contains(&live.month));
        assert!((1..=31).contains(&live.day));
        assert_eq!(live.date_iso.len(), 10);
    }
}
