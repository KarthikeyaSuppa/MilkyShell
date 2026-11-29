use serde::{Deserialize, Serialize};

#[cfg(target_os = "windows")]
use windows::{
    Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation},
    Win32::Media::Audio::{
        eConsole, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator, MMDeviceEnumerator,
    },
    Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    },
    Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatusInfo {
    pub is_connected: bool,
    pub connection_type: String, // "wifi" | "ethernet" | "offline"
    pub has_battery: bool,
    pub battery_percent: u8,
    pub is_charging: bool,
    pub volume_percent: u8,
    pub is_muted: bool,
}

impl Default for SystemStatusInfo {
    fn default() -> Self {
        Self {
            is_connected: true,
            connection_type: "wifi".to_string(),
            has_battery: false,
            battery_percent: 100,
            is_charging: false,
            volume_percent: 65,
            is_muted: false,
        }
    }
}

#[cfg(target_os = "windows")]
fn read_connectivity() -> (bool, String) {
    let Ok(profile) = NetworkInformation::GetInternetConnectionProfile() else {
        return (false, "offline".to_string());
    };
    let level = profile
        .GetNetworkConnectivityLevel()
        .unwrap_or(NetworkConnectivityLevel::None);
    let is_connected = matches!(
        level,
        NetworkConnectivityLevel::InternetAccess | NetworkConnectivityLevel::ConstrainedInternetAccess
    );
    if !is_connected {
        return (false, "offline".to_string());
    }
    let is_wlan = profile.IsWlanConnectionProfile().unwrap_or(false);
    (
        true,
        if is_wlan {
            "wifi".to_string()
        } else {
            "ethernet".to_string()
        },
    )
}

#[cfg(target_os = "windows")]
fn read_battery() -> (bool, u8, bool) {
    let mut sps = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut sps).is_err() } {
        return (false, 100, false);
    }
    // BatteryFlag == 128 indicates no system battery (desktop PC)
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
    unsafe {
        let init = CoInitializeEx(None, COINIT_MULTITHREADED);
        let needs_uninit = init.is_ok();

        let result = (|| -> Result<T, String> {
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
        })();

        if needs_uninit {
            CoUninitialize();
        }
        result
    }
}

pub fn fetch_system_status() -> SystemStatusInfo {
    #[cfg(target_os = "windows")]
    {
        let (is_connected, connection_type) = read_connectivity();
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
            has_battery,
            battery_percent,
            is_charging,
            volume_percent,
            is_muted,
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        SystemStatusInfo::default()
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
