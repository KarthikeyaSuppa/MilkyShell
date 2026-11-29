use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock};

#[cfg(target_os = "windows")]
use windows::{
    Media::Control::{
        GlobalSystemMediaTransportControlsSession,
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    },
    Storage::Streams::{DataReader, InputStreamOptions},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSessionInfo {
    pub has_session: bool,
    pub title: String,
    pub artist: String,
    pub source_app: String,
    pub is_playing: bool,
    pub thumbnail_data_url: Option<String>,
}

impl Default for MediaSessionInfo {
    fn default() -> Self {
        Self {
            has_session: false,
            title: String::new(),
            artist: String::new(),
            source_app: String::new(),
            is_playing: false,
            thumbnail_data_url: None,
        }
    }
}

static LAST_THUMB_CACHE: OnceLock<Mutex<(String, Option<String>)>> = OnceLock::new();

fn thumb_cache() -> &'static Mutex<(String, Option<String>)> {
    LAST_THUMB_CACHE.get_or_init(|| Mutex::new((String::new(), None)))
}

#[cfg(target_os = "windows")]
fn friendly_source_name(raw_id: &str) -> String {
    let lower = raw_id.to_lowercase();
    if lower.contains("spotify") {
        "Spotify".to_string()
    } else if lower.contains("chrome") {
        "Chrome".to_string()
    } else if lower.contains("msedge") || lower.contains("edge") {
        "Edge".to_string()
    } else if lower.contains("firefox") {
        "Firefox".to_string()
    } else if lower.contains("vlc") {
        "VLC".to_string()
    } else if lower.contains("music") || lower.contains("apple") {
        "Music".to_string()
    } else {
        raw_id
            .split('!')
            .next()
            .unwrap_or(raw_id)
            .replace(".exe", "")
    }
}

#[cfg(target_os = "windows")]
fn pick_preferred_session(
    manager: &GlobalSystemMediaTransportControlsSessionManager,
) -> Option<GlobalSystemMediaTransportControlsSession> {
    if let Ok(sessions) = manager.GetSessions() {
        for session in sessions {
            if let Ok(info) = session.GetPlaybackInfo() {
                if let Ok(status) = info.PlaybackStatus() {
                    if status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing {
                        return Some(session);
                    }
                }
            }
        }
    }
    manager.GetCurrentSession().ok()
}

#[cfg(target_os = "windows")]
fn read_thumbnail_data_url(
    session: &GlobalSystemMediaTransportControlsSession,
    props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
    cache_key: &str,
) -> Option<String> {
    if let Ok(guard) = thumb_cache().lock() {
        if guard.0 == cache_key {
            return guard.1.clone();
        }
    }

    let _ = session;
    let computed = (|| -> Option<String> {
        let thumb_ref = props.Thumbnail().ok()?;
        let stream = thumb_ref.OpenReadAsync().ok()?.get().ok()?;
        let size = stream.Size().ok()? as usize;
        if size == 0 || size > 2_500_000 {
            return None;
        }
        let input_stream = stream.GetInputStreamAt(0).ok()?;
        let reader = DataReader::CreateDataReader(&input_stream).ok()?;
        let loaded = reader.LoadAsync(size as u32).ok()?.get().ok()? as usize;
        if loaded == 0 {
            return None;
        }
        let mut buf = vec![0u8; loaded];
        reader.ReadBytes(&mut buf).ok()?;
        let mime = if buf.starts_with(&[0x89, 0x50, 0x4E, 0x47]) {
            "image/png"
        } else {
            "image/jpeg"
        };
        let _ = InputStreamOptions::None;
        Some(format!("data:{mime};base64,{}", BASE64.encode(&buf)))
    })();

    if let Ok(mut guard) = thumb_cache().lock() {
        *guard = (cache_key.to_string(), computed.clone());
    }
    computed
}

/// Reads the current Windows GlobalSystemMediaTransportControls (GSMTC) session.
pub fn fetch_media_session() -> MediaSessionInfo {
    #[cfg(target_os = "windows")]
    {
        let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() else {
            return MediaSessionInfo::default();
        };
        let Ok(manager) = op.get() else {
            return MediaSessionInfo::default();
        };
        let Some(session) = pick_preferred_session(&manager) else {
            return MediaSessionInfo::default();
        };

        let raw_source = session
            .SourceAppUserModelId()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default();
        let source_app = friendly_source_name(&raw_source);

        let is_playing = session
            .GetPlaybackInfo()
            .ok()
            .and_then(|p| p.PlaybackStatus().ok())
            .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);

        let Ok(props_op) = session.TryGetMediaPropertiesAsync() else {
            return MediaSessionInfo {
                has_session: true,
                title: source_app.clone(),
                artist: String::new(),
                source_app,
                is_playing,
                thumbnail_data_url: None,
            };
        };
        let Ok(props) = props_op.get() else {
            return MediaSessionInfo::default();
        };

        let title = props
            .Title()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default()
            .trim()
            .to_string();
        let artist = props
            .Artist()
            .map(|s| s.to_string_lossy())
            .unwrap_or_default()
            .trim()
            .to_string();

        if title.is_empty() && artist.is_empty() {
            return MediaSessionInfo::default();
        }

        let cache_key = format!("{raw_source}|{title}|{artist}");
        let thumbnail_data_url = read_thumbnail_data_url(&session, &props, &cache_key);

        MediaSessionInfo {
            has_session: true,
            title,
            artist,
            source_app,
            is_playing,
            thumbnail_data_url,
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        MediaSessionInfo::default()
    }
}

/// Dispatches `"toggle"`, `"next"`, or `"prev"` to the active GSMTC session.
pub fn dispatch_media_action(action: &str) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .map_err(|e| e.to_string())?
            .get()
            .map_err(|e| e.to_string())?;
        let Some(session) = pick_preferred_session(&manager) else {
            return Ok(false);
        };
        let result = match action {
            "toggle" => session
                .TryTogglePlayPauseAsync()
                .map_err(|e| e.to_string())?
                .get()
                .map_err(|e| e.to_string())?,
            "next" => session
                .TrySkipNextAsync()
                .map_err(|e| e.to_string())?
                .get()
                .map_err(|e| e.to_string())?,
            "prev" => session
                .TrySkipPreviousAsync()
                .map_err(|e| e.to_string())?
                .get()
                .map_err(|e| e.to_string())?,
            _ => false,
        };
        Ok(result)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = action;
        Ok(false)
    }
}
