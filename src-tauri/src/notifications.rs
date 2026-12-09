use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use windows::{
    UI::Notifications::{
        KnownNotificationBindings, NotificationKinds, UserNotification,
    },
    UI::Notifications::Management::{
        UserNotificationListener, UserNotificationListenerAccessStatus,
    },
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowsNotificationItem {
    pub id: u32,
    pub app_name: String,
    pub title: String,
    pub body: String,
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationsSnapshot {
    pub supported: bool,
    pub access_status: String, // "allowed" | "denied" | "unspecified" | "unsupported"
    pub items: Vec<WindowsNotificationItem>,
    pub error: Option<String>,
}

#[cfg(target_os = "windows")]
fn windows_filetime_to_epoch_ms(universal_time_100ns: i64) -> i64 {
    // Windows FILETIME epoch is Jan 1, 1601; Unix epoch is Jan 1, 1970 (11644473600 seconds difference).
    const DIFF_100NS: i64 = 116_444_736_000_000_000;
    if universal_time_100ns <= DIFF_100NS {
        return SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or(Duration::ZERO)
            .as_millis() as i64;
    }
    (universal_time_100ns - DIFF_100NS) / 10_000
}

#[cfg(target_os = "windows")]
fn extract_notification_item(notif: &UserNotification) -> Option<WindowsNotificationItem> {
    let id = notif.Id().ok()?;
    let app_name = notif
        .AppInfo()
        .ok()
        .and_then(|ai| ai.DisplayInfo().ok())
        .and_then(|di| di.DisplayName().ok())
        .map(|s| s.to_string_lossy().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Windows App".to_string());

    let timestamp_ms = notif
        .CreationTime()
        .map(|dt| windows_filetime_to_epoch_ms(dt.UniversalTime))
        .unwrap_or_else(|_| {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or(Duration::ZERO)
                .as_millis() as i64
        });

    let mut lines: Vec<String> = Vec::new();
    if let Ok(inner) = notif.Notification() {
        if let Ok(visual) = inner.Visual() {
            if let Ok(toast_name) = KnownNotificationBindings::ToastGeneric() {
                if let Ok(binding) = visual.GetBinding(&toast_name) {
                    if let Ok(text_elems) = binding.GetTextElements() {
                        for elem in text_elems {
                            if let Ok(txt) = elem.Text() {
                                let cleaned = txt.to_string_lossy().trim().to_string();
                                if !cleaned.is_empty() {
                                    lines.push(cleaned);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let title = lines.first().cloned().unwrap_or_else(|| app_name.clone());
    let body = if lines.len() > 1 {
        lines[1..].join(" — ")
    } else {
        String::new()
    };

    Some(WindowsNotificationItem {
        id,
        app_name,
        title,
        body,
        timestamp_ms,
    })
}

pub fn fetch_windows_notifications(request_access: bool) -> NotificationsSnapshot {
    #[cfg(target_os = "windows")]
    {
        let Ok(listener) = UserNotificationListener::Current() else {
            return NotificationsSnapshot {
                supported: false,
                access_status: "unsupported".to_string(),
                items: vec![],
                error: Some("UserNotificationListener unavailable on this Windows build".to_string()),
            };
        };

        let mut status = listener
            .GetAccessStatus()
            .unwrap_or(UserNotificationListenerAccessStatus::Unspecified);

        if request_access && status != UserNotificationListenerAccessStatus::Allowed {
            if let Ok(op) = listener.RequestAccessAsync() {
                if let Ok(next) = op.get() {
                    status = next;
                }
            }
        }

        let status_str = if status == UserNotificationListenerAccessStatus::Allowed {
            "allowed"
        } else if status == UserNotificationListenerAccessStatus::Denied {
            "denied"
        } else {
            "unspecified"
        };

        if status != UserNotificationListenerAccessStatus::Allowed {
            return NotificationsSnapshot {
                supported: true,
                access_status: status_str.to_string(),
                items: vec![],
                error: Some(
                    "Enable Notification Access in Windows Settings -> Privacy & security -> Notifications"
                        .to_string(),
                ),
            };
        }

        let Ok(op) = listener.GetNotificationsAsync(NotificationKinds::Toast) else {
            return NotificationsSnapshot {
                supported: true,
                access_status: status_str.to_string(),
                items: vec![],
                error: Some("Unable to query toast notifications".to_string()),
            };
        };

        match op.get() {
            Ok(list) => {
                let mut items: Vec<WindowsNotificationItem> = Vec::new();
                for n in list {
                    if let Some(item) = extract_notification_item(&n) {
                        items.push(item);
                    }
                }
                items.sort_by(|a, b| b.timestamp_ms.cmp(&a.timestamp_ms));
                items.truncate(40);
                NotificationsSnapshot {
                    supported: true,
                    access_status: "allowed".to_string(),
                    items,
                    error: None,
                }
            }
            Err(e) => NotificationsSnapshot {
                supported: true,
                access_status: status_str.to_string(),
                items: vec![],
                error: Some(format!("Failed reading notifications: {e}")),
            },
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = request_access;
        NotificationsSnapshot {
            supported: false,
            access_status: "unsupported".to_string(),
            items: vec![],
            error: None,
        }
    }
}

pub fn dismiss_windows_notification(notification_id: u32) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let listener = UserNotificationListener::Current().map_err(|e| e.to_string())?;
        listener
            .RemoveNotification(notification_id)
            .map_err(|e| format!("Failed dismissing notification {notification_id}: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    let _ = notification_id;
    Ok(())
}

pub fn clear_all_windows_notifications() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let listener = UserNotificationListener::Current().map_err(|e| e.to_string())?;
        listener
            .ClearNotifications()
            .map_err(|e| format!("Failed clearing notifications: {e}"))?;
    }
    Ok(())
}
