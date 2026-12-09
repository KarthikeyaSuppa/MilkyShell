use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Mutex, OnceLock,
};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
use windows::{
    core::{GUID, HSTRING},
    Devices::Bluetooth::BluetoothDevice,
    Devices::Enumeration::DeviceInformation,
    Devices::Radios::{Radio, RadioKind, RadioState},
    Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation},
    Networking::NetworkOperators::{NetworkOperatorTetheringManager, TetheringOperationalState},
    System::Power::{EnergySaverStatus, PowerManager},
    Win32::Devices::Display::{
        DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR,
        GetPhysicalMonitorsFromHMONITOR, SetMonitorBrightness, PHYSICAL_MONITOR,
    },
    Win32::Foundation::{CloseHandle, HANDLE, POINT, SYSTEMTIME},
    Win32::Graphics::Gdi::{GetDC, MonitorFromPoint, ReleaseDC, MONITOR_DEFAULTTOPRIMARY},
    Win32::UI::ColorSystem::{GetDeviceGammaRamp, SetDeviceGammaRamp},
    Win32::Media::Audio::{
        eConsole, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator,
    },
    Win32::NetworkManagement::WiFi::{
        dot11_radio_state_off, dot11_radio_state_on, wlan_interface_state_connected,
        wlan_intf_opcode_current_connection, wlan_intf_opcode_radio_state, WlanCloseHandle,
        WlanEnumInterfaces, WlanFreeMemory, WlanGetAvailableNetworkList, WlanOpenHandle,
        WlanQueryInterface, WlanScan, WlanSetInterface, WLAN_AVAILABLE_NETWORK_LIST,
        WLAN_CONNECTION_ATTRIBUTES, WLAN_INTERFACE_INFO_LIST, WLAN_PHY_RADIO_STATE,
    },
    Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    },
    Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    },
    Win32::System::Power::{GetSystemPowerStatus, SetSuspendState, SYSTEM_POWER_STATUS},
    Win32::System::Shutdown::{ExitWindowsEx, LockWorkStation, EWX_LOGOFF, SHUTDOWN_REASON},
    Win32::System::SystemInformation::GetLocalTime,
    Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY,
        VK_CONTROL, VK_LWIN,
    },
};

static NIGHT_LIGHT_ACTIVE: AtomicBool = AtomicBool::new(false);
static AIRPLANE_MODE_ACTIVE: AtomicBool = AtomicBool::new(false);
static POWER_TIMER_GEN: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone)]
struct ActivePowerTimer {
    kind: String, // "shutdown" | "sleep"
    force: bool,
    total_seconds: u64,
    deadline: Instant,
    command_preview: String,
}

fn power_timer_store() -> &'static Mutex<Option<ActivePowerTimer>> {
    static STORE: OnceLock<Mutex<Option<ActivePowerTimer>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(None))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerCountdownStatus {
    pub active: bool,
    pub kind: String, // "none" | "shutdown" | "sleep"
    pub force: bool,
    pub total_seconds: u64,
    pub seconds_remaining: u64,
    pub command_preview: String,
}

pub fn format_shutdown_command_preview(kind: &str, seconds: u64, force: bool) -> String {
    if kind == "sleep" {
        format!("Sleep timer in {seconds}s")
    } else if force {
        format!("shutdown -s -f -t {seconds}")
    } else {
        format!("shutdown -s -t {seconds}")
    }
}

pub fn get_power_countdown_status() -> PowerCountdownStatus {
    let mut guard = match power_timer_store().lock() {
        Ok(g) => g,
        Err(_) => {
            return PowerCountdownStatus {
                active: false,
                kind: "none".to_string(),
                force: false,
                total_seconds: 0,
                seconds_remaining: 0,
                command_preview: "No active timer".to_string(),
            }
        }
    };
    let Some(timer) = guard.as_ref() else {
        return PowerCountdownStatus {
            active: false,
            kind: "none".to_string(),
            force: false,
            total_seconds: 0,
            seconds_remaining: 0,
            command_preview: "No active timer".to_string(),
        };
    };
    let now = Instant::now();
    if now >= timer.deadline {
        *guard = None;
        return PowerCountdownStatus {
            active: false,
            kind: "none".to_string(),
            force: false,
            total_seconds: 0,
            seconds_remaining: 0,
            command_preview: "No active timer".to_string(),
        };
    }
    let rem = timer.deadline.saturating_duration_since(now).as_secs();
    PowerCountdownStatus {
        active: true,
        kind: timer.kind.clone(),
        force: timer.force,
        total_seconds: timer.total_seconds,
        seconds_remaining: rem.max(1),
        command_preview: timer.command_preview.clone(),
    }
}

pub fn abort_power_countdown() -> Result<PowerCountdownStatus, String> {
    POWER_TIMER_GEN.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut guard) = power_timer_store().lock() {
        *guard = None;
    }

    #[cfg(target_os = "windows")]
    {
        let out = Command::new("shutdown")
            .args(["-a"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed executing shutdown -a: {e}"))?;
        // Exit code 0 = aborted cleanly; 1116 = no OS shutdown was scheduled (e.g. cancelling Sleep timer)
        let code = out.status.code().unwrap_or(0);
        if code != 0 && code != 1116 {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                format!("shutdown -a failed (exit {code})")
            } else {
                err
            });
        }
    }

    Ok(PowerCountdownStatus {
        active: false,
        kind: "none".to_string(),
        force: false,
        total_seconds: 0,
        seconds_remaining: 0,
        command_preview: "shutdown -a".to_string(),
    })
}

pub fn schedule_power_countdown(
    kind: &str,
    seconds: u64,
    force: bool,
) -> Result<PowerCountdownStatus, String> {
    let clamped_secs = seconds.clamp(10, 86_400);
    let clean_kind = match kind.trim().to_ascii_lowercase().as_str() {
        "sleep" => "sleep",
        "shutdown" => "shutdown",
        other => return Err(format!("Unsupported countdown timer kind: {other}")),
    };

    // Cancel any existing Windows shutdown schedule or Sleep countdown first
    POWER_TIMER_GEN.fetch_add(1, Ordering::SeqCst);
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("shutdown")
            .args(["-a"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }

    let preview = format_shutdown_command_preview(clean_kind, clamped_secs, force);
    if clean_kind == "shutdown" {
        #[cfg(target_os = "windows")]
        {
            let secs_str = clamped_secs.to_string();
            let args: Vec<&str> = if force {
                vec!["-s", "-f", "-t", &secs_str]
            } else {
                vec!["-s", "-t", &secs_str]
            };
            let out = Command::new("shutdown")
                .args(&args)
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Failed launching {preview}: {e}"))?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
                return Err(if !err.is_empty() {
                    err
                } else if !stdout.is_empty() {
                    stdout
                } else {
                    format!("{preview} failed with exit {:?}", out.status.code())
                });
            }
        }
    } else {
        let my_gen = POWER_TIMER_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        let deadline = Instant::now() + Duration::from_secs(clamped_secs);
        thread::spawn(move || {
            while Instant::now() < deadline {
                if POWER_TIMER_GEN.load(Ordering::SeqCst) != my_gen {
                    return;
                }
                thread::sleep(Duration::from_millis(250));
            }
            if POWER_TIMER_GEN.load(Ordering::SeqCst) != my_gen {
                return;
            }
            if let Ok(mut guard) = power_timer_store().lock() {
                *guard = None;
            }
            let _ = perform_power_action("sleep");
        });
    }

    if let Ok(mut guard) = power_timer_store().lock() {
        *guard = Some(ActivePowerTimer {
            kind: clean_kind.to_string(),
            force: force && clean_kind == "shutdown",
            total_seconds: clamped_secs,
            deadline: Instant::now() + Duration::from_secs(clamped_secs),
            command_preview: preview,
        });
    }
    Ok(get_power_countdown_status())
}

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
    pub airplane_mode: bool,
    pub night_light_enabled: bool,
    pub mobile_hotspot_enabled: bool,
    pub live_captions_active: bool,
    pub brightness_supported: bool,
    pub brightness_percent: u8,
    pub has_battery: bool,
    pub battery_percent: u8,
    pub is_charging: bool,
    pub volume_percent: u8,
    pub is_muted: bool,
    pub username: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WifiNetworkItem {
    pub ssid: String,
    pub signal_quality: u32,
    pub is_connected: bool,
    pub security_enabled: bool,
    pub profile_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BluetoothDeviceItem {
    pub id: String,
    pub name: String,
    pub is_connected: bool,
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
            airplane_mode: false,
            night_light_enabled: false,
            mobile_hotspot_enabled: false,
            live_captions_active: false,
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
fn toggle_wlan_hardware_radio(desired_on: Option<bool>) -> Result<bool, String> {
    unsafe {
        let mut neg_version = 0u32;
        let mut handle = HANDLE::default();
        let err = WlanOpenHandle(2, None, &mut neg_version, &mut handle);
        if err != 0 {
            return Err(format!("WlanOpenHandle failed ({err})"));
        }

        let mut list_ptr: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        if WlanEnumInterfaces(handle, None, &mut list_ptr) != 0 || list_ptr.is_null() {
            let _ = WlanCloseHandle(handle, None);
            return Err("No Wi-Fi adapter interface found".to_string());
        }

        let list = &*list_ptr;
        if list.dwNumberOfItems == 0 {
            WlanFreeMemory(list_ptr as *const _);
            let _ = WlanCloseHandle(handle, None);
            return Err("No wireless network adapters present".to_string());
        }
        let info = &*list.InterfaceInfo.as_ptr();
        let guid = info.InterfaceGuid;

        let next_on = match desired_on {
            Some(v) => v,
            None => info.isState != wlan_interface_state_connected && !read_radios_state().0,
        };
        let radio_state = WLAN_PHY_RADIO_STATE {
            dwPhyIndex: 0,
            dot11SoftwareRadioState: if next_on {
                dot11_radio_state_on
            } else {
                dot11_radio_state_off
            },
            dot11HardwareRadioState: dot11_radio_state_on,
        };
        let set_err = WlanSetInterface(
            handle,
            &guid,
            wlan_intf_opcode_radio_state,
            std::mem::size_of::<WLAN_PHY_RADIO_STATE>() as u32,
            &radio_state as *const _ as *const _,
            None,
        );
        WlanFreeMemory(list_ptr as *const _);
        let _ = WlanCloseHandle(handle, None);
        if set_err != 0 {
            return Err(format!("WlanSetInterface failed ({set_err})"));
        }
        Ok(next_on)
    }
}

#[cfg(target_os = "windows")]
fn toggle_radio_kind(target_kind: RadioKind, force_state: Option<bool>) -> Result<bool, String> {
    with_com_mta(|| {
        if let Ok(req) = Radio::RequestAccessAsync() {
            let _ = req.get();
        }
        let radios = Radio::GetRadiosAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;

        for radio in radios {
            if radio.Kind().ok() == Some(target_kind) {
                let current_on = radio.State().map(|s| s == RadioState::On).unwrap_or(false);
                let target_on = force_state.unwrap_or(!current_on);
                let next_state = if target_on {
                    RadioState::On
                } else {
                    RadioState::Off
                };
                if let Ok(op) = radio.SetStateAsync(next_state) {
                    if op.get().is_ok() {
                        let verified = radio
                            .State()
                            .map(|s| s == RadioState::On)
                            .unwrap_or(target_on);
                        return Ok(verified);
                    }
                }
            }
        }

        if target_kind == RadioKind::WiFi {
            if let Ok(ok) = toggle_wlan_hardware_radio(force_state) {
                return Ok(ok);
            }
        }

        Err("Radio control requires Windows Settings toggle on this adapter".to_string())
    })
}

pub fn toggle_bluetooth_radio() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        toggle_radio_kind(RadioKind::Bluetooth, None)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

pub fn toggle_wifi_radio() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        let res = toggle_radio_kind(RadioKind::WiFi, None);
        if res.is_ok() {
            AIRPLANE_MODE_ACTIVE.store(false, Ordering::SeqCst);
        }
        res
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

pub fn scan_wifi_networks() -> Vec<WifiNetworkItem> {
    #[cfg(target_os = "windows")]
    {
        unsafe {
            let mut neg_version = 0u32;
            let mut handle = HANDLE::default();
            if WlanOpenHandle(2, None, &mut neg_version, &mut handle) != 0 {
                return vec![];
            }
            let mut list_ptr: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
            if WlanEnumInterfaces(handle, None, &mut list_ptr) != 0 || list_ptr.is_null() {
                let _ = WlanCloseHandle(handle, None);
                return vec![];
            }
            let list = &*list_ptr;
            let mut map: HashMap<String, WifiNetworkItem> = HashMap::new();
            let count = list.dwNumberOfItems as usize;
            let base = list.InterfaceInfo.as_ptr();
            for idx in 0..count {
                let info = &*base.add(idx);
                let guid = info.InterfaceGuid;
                let _ = WlanScan(handle, &guid, None, None, None);
                let mut net_ptr: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
                if WlanGetAvailableNetworkList(handle, &guid, 0, None, &mut net_ptr) == 0
                    && !net_ptr.is_null()
                {
                    let nlist = &*net_ptr;
                    let ncount = nlist.dwNumberOfItems as usize;
                    let nbase = nlist.Network.as_ptr();
                    for nidx in 0..ncount {
                        let net = &*nbase.add(nidx);
                        let raw = &net.dot11Ssid;
                        let len = (raw.uSSIDLength as usize).min(raw.ucSSID.len());
                        let ssid = String::from_utf8_lossy(&raw.ucSSID[..len])
                            .trim()
                            .to_string();
                        if ssid.is_empty() {
                            continue;
                        }
                        let profile_nul = net
                            .strProfileName
                            .iter()
                            .position(|&c| c == 0)
                            .unwrap_or(net.strProfileName.len());
                        let profile_name =
                            String::from_utf16_lossy(&net.strProfileName[..profile_nul])
                                .trim()
                                .to_string();
                        let is_connected = (net.dwFlags & 0x1) != 0; // WLAN_AVAILABLE_NETWORK_CONNECTED
                        let security_enabled = net.bSecurityEnabled.as_bool();
                        let sig = net.wlanSignalQuality;

                        map.entry(ssid.clone())
                            .and_modify(|e| {
                                if sig > e.signal_quality {
                                    e.signal_quality = sig;
                                }
                                if is_connected {
                                    e.is_connected = true;
                                }
                            })
                            .or_insert(WifiNetworkItem {
                                ssid,
                                signal_quality: sig,
                                is_connected,
                                security_enabled,
                                profile_name,
                            });
                    }
                    WlanFreeMemory(net_ptr as *const _);
                }
            }
            WlanFreeMemory(list_ptr as *const _);
            let _ = WlanCloseHandle(handle, None);

            let mut out: Vec<WifiNetworkItem> = map.into_values().collect();
            out.sort_by(|a, b| {
                b.is_connected
                    .cmp(&a.is_connected)
                    .then_with(|| b.signal_quality.cmp(&a.signal_quality))
            });
            out.truncate(14);
            out
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        vec![]
    }
}

pub fn connect_wifi_profile(profile_or_ssid: &str) -> Result<String, String> {
    let clean: String = profile_or_ssid
        .trim()
        .chars()
        .filter(|c| !matches!(c, '"' | '&' | '|' | ';' | '<' | '>' | '`'))
        .collect();
    if clean.is_empty() {
        return Err("Empty Wi-Fi network name".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        let out = Command::new("netsh")
            .args(["wlan", "connect", &format!("name={clean}")])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Failed connecting Wi-Fi: {e}"))?;
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if out.status.success() {
            Ok(if text.is_empty() {
                format!("Connecting to {clean}...")
            } else {
                text
            })
        } else {
            Err("No saved Windows profile for this SSID — open Wi-Fi Settings to enter security key".to_string())
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(clean)
    }
}

pub fn list_paired_bluetooth_devices() -> Vec<BluetoothDeviceItem> {
    #[cfg(target_os = "windows")]
    {
        with_com_mta(|| {
            let Ok(aqs) = BluetoothDevice::GetDeviceSelectorFromPairingState(true) else {
                return vec![];
            };
            let Ok(op) = DeviceInformation::FindAllAsyncAqsFilter(&aqs) else {
                return vec![];
            };
            let Ok(devs) = op.get() else {
                return vec![];
            };
            let mut out = Vec::new();
            for dev in devs {
                let id = dev.Id().map(|s| s.to_string_lossy()).unwrap_or_default();
                let name = dev
                    .Name()
                    .map(|s| s.to_string_lossy().trim().to_string())
                    .unwrap_or_default();
                if name.is_empty() {
                    continue;
                }
                let is_connected = BluetoothDevice::FromIdAsync(&HSTRING::from(&id))
                    .ok()
                    .and_then(|f| f.get().ok())
                    .and_then(|bd| bd.ConnectionStatus().ok())
                    .map(|st| st.0 == 1)
                    .unwrap_or(false);
                out.push(BluetoothDeviceItem {
                    id,
                    name,
                    is_connected,
                });
            }
            out.sort_by(|a, b| b.is_connected.cmp(&a.is_connected).then_with(|| a.name.cmp(&b.name)));
            out.truncate(12);
            out
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        vec![]
    }
}

#[cfg(target_os = "windows")]
fn is_process_running(exe_name_lower: &str) -> bool {
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return false;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut found = false;
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                let nul = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..nul]).to_lowercase();
                if name == exe_name_lower {
                    found = true;
                    break;
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
        found
    }
}

#[cfg(target_os = "windows")]
pub fn apply_display_gamma_warmth(warm: bool) -> bool {
    unsafe {
        let hdc = GetDC(None);
        if hdc.is_invalid() {
            return false;
        }
        let mut ramp = [[0u16; 256]; 3];
        for i in 0..256 {
            let base = (i as u32) * 256;
            if warm {
                ramp[0][i] = base.min(65535) as u16;
                ramp[1][i] = (((base as f64) * 0.84) as u32).min(65535) as u16;
                ramp[2][i] = (((base as f64) * 0.62) as u32).min(65535) as u16;
            } else {
                ramp[0][i] = base.min(65535) as u16;
                ramp[1][i] = base.min(65535) as u16;
                ramp[2][i] = base.min(65535) as u16;
            }
        }
        let mut _dummy = [[0u16; 256]; 3];
        let _ = GetDeviceGammaRamp(hdc, _dummy.as_mut_ptr() as *mut _);
        let ok = SetDeviceGammaRamp(hdc, ramp.as_ptr() as *const _);
        let _ = ReleaseDC(None, hdc);
        ok.as_bool()
    }
}

pub fn restore_normal_display_gamma() {
    #[cfg(target_os = "windows")]
    if NIGHT_LIGHT_ACTIVE.swap(false, Ordering::SeqCst) {
        let _ = apply_display_gamma_warmth(false);
    }
}

pub fn toggle_night_light() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        let next = !NIGHT_LIGHT_ACTIVE.load(Ordering::SeqCst);
        if apply_display_gamma_warmth(next) {
            NIGHT_LIGHT_ACTIVE.store(next, Ordering::SeqCst);
            Ok(next)
        } else {
            Err("Display driver rejected gamma ramp adjustment".to_string())
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

#[cfg(target_os = "windows")]
fn read_mobile_hotspot_state() -> bool {
    with_com_mta(|| {
        let Ok(profile) = NetworkInformation::GetInternetConnectionProfile() else {
            return false;
        };
        let Ok(mgr) = NetworkOperatorTetheringManager::CreateFromConnectionProfile(&profile) else {
            return false;
        };
        mgr.TetheringOperationalState()
            .map(|st| st == TetheringOperationalState::On)
            .unwrap_or(false)
    })
}

pub fn toggle_mobile_hotspot() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        with_com_mta(|| {
            let profile = NetworkInformation::GetInternetConnectionProfile()
                .map_err(|e| format!("No active internet profile for hotspot: {e}"))?;
            let mgr = NetworkOperatorTetheringManager::CreateFromConnectionProfile(&profile)
                .map_err(|e| format!("Mobile Hotspot unsupported on this adapter: {e}"))?;
            let currently_on = mgr
                .TetheringOperationalState()
                .map(|st| st == TetheringOperationalState::On)
                .unwrap_or(false);
            if currently_on {
                mgr.StopTetheringAsync()
                    .map_err(|e| e.to_string())?
                    .get()
                    .map_err(|e| e.to_string())?;
                Ok(false)
            } else {
                mgr.StartTetheringAsync()
                    .map_err(|e| e.to_string())?
                    .get()
                    .map_err(|e| e.to_string())?;
                Ok(true)
            }
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

pub fn toggle_energy_saver() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        let active = PowerManager::EnergySaverStatus()
            .map(|st| st == EnergySaverStatus::On)
            .unwrap_or(false);
        let threshold = if active { "20" } else { "100" };
        let _ = Command::new("powercfg")
            .args([
                "/setdcvalueindex",
                "SCHEME_CURRENT",
                "SUB_ENERGYSAVER",
                "ESBATTTHRESHOLD",
                threshold,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        let _ = Command::new("powercfg")
            .args(["/setactive", "SCHEME_CURRENT"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        thread::sleep(Duration::from_millis(90));
        let now_active = PowerManager::EnergySaverStatus()
            .map(|st| st == EnergySaverStatus::On)
            .unwrap_or(!active);
        Ok(now_active)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

pub fn toggle_airplane_mode() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        let next_airplane = !AIRPLANE_MODE_ACTIVE.load(Ordering::SeqCst);
        let target_radios_on = !next_airplane;
        let _ = toggle_radio_kind(RadioKind::WiFi, Some(target_radios_on));
        let _ = toggle_radio_kind(RadioKind::Bluetooth, Some(target_radios_on));
        AIRPLANE_MODE_ACTIVE.store(next_airplane, Ordering::SeqCst);
        Ok(next_airplane)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

pub fn toggle_live_captions() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        let before = is_process_running("livecaptions.exe");
        unsafe {
            let vk_l = VIRTUAL_KEY(0x4C);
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
                mk_key(VK_CONTROL, Default::default()),
                mk_key(vk_l, Default::default()),
                mk_key(vk_l, KEYEVENTF_KEYUP),
                mk_key(VK_CONTROL, KEYEVENTF_KEYUP),
                mk_key(VK_LWIN, KEYEVENTF_KEYUP),
            ];
            SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
        Ok(!before)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

pub fn send_win_notifications_shortcut() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        thread::spawn(|| {
            thread::sleep(Duration::from_millis(80));
            unsafe {
                let vk_n = VIRTUAL_KEY(0x4E);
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
                    mk_key(vk_n, Default::default()),
                    mk_key(vk_n, KEYEVENTF_KEYUP),
                    mk_key(VK_LWIN, KEYEVENTF_KEYUP),
                ];
                SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
            }
        });
    }
    Ok(())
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
            let airplane_mode = AIRPLANE_MODE_ACTIVE.load(Ordering::SeqCst)
                || (!wifi_enabled && (!bluetooth_supported || !bluetooth_enabled));
            let night_light_enabled = NIGHT_LIGHT_ACTIVE.load(Ordering::SeqCst);
            let mobile_hotspot_enabled = read_mobile_hotspot_state();
            let live_captions_active = is_process_running("livecaptions.exe");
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
                airplane_mode,
                night_light_enabled,
                mobile_hotspot_enabled,
                live_captions_active,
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

        assert_eq!(
            format_shutdown_command_preview("shutdown", 3600, false),
            "shutdown -s -t 3600"
        );
        assert_eq!(
            format_shutdown_command_preview("shutdown", 3600, true),
            "shutdown -s -f -t 3600"
        );
    }
}
