import { RefObject } from "react";
import { motion } from "framer-motion";
import {
  Bell,
  BellOff,
  CheckCheck,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  clearWindowsNotifications,
  dismissWindowsNotification,
  launchTarget,
  openWinNotifications,
} from "../lib/tauri";
import { NotificationsSnapshot } from "../types/shell";

interface NotificationsPopoverProps {
  panelRef?: RefObject<HTMLDivElement | null>;
  snapshot: NotificationsSnapshot;
  dndEnabled: boolean;
  onToggleDnd: () => void;
  onRefresh: (requestAccess?: boolean) => Promise<void>;
  onClose: () => void;
  onLayoutSync: () => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

function formatRelativeTime(tsMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(tsMs).toLocaleDateString();
}

export function NotificationsPopover({
  panelRef,
  snapshot,
  dndEnabled,
  onToggleDnd,
  onRefresh,
  onClose,
  onLayoutSync,
}: NotificationsPopoverProps) {
  const needsPermission =
    snapshot.supported && snapshot.accessStatus !== "allowed";

  return (
    <motion.div
      ref={panelRef}
      initial={{ opacity: 0, y: 12, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 10, scale: 0.96 }}
      transition={SPRING_SPEC}
      onAnimationComplete={onLayoutSync}
      className="glossy-panel-dark specular-sheen"
      style={{
        position: "fixed",
        bottom: "calc(var(--taskbar-height) + 22px)",
        right: 24,
        pointerEvents: "auto",
        width: 344,
        maxHeight: "56vh",
        borderRadius: 22,
        padding: 14,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <Bell size={14} color="#60cdff" />
          <span style={{ fontSize: 12.5, fontWeight: 700 }}>
            Notifications ({snapshot.items.length})
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <button
            onClick={onToggleDnd}
            title={dndEnabled ? "Turn off Do Not Disturb" : "Do Not Disturb"}
            style={{
              ...chipBtn,
              background: dndEnabled
                ? "rgba(251, 191, 36, 0.25)"
                : "rgba(255,255,255,0.08)",
              borderColor: dndEnabled
                ? "rgba(251, 191, 36, 0.55)"
                : "rgba(255,255,255,0.16)",
              color: dndEnabled ? "#fde68a" : "#ffffff",
            }}
          >
            {dndEnabled ? <BellOff size={11} /> : <Bell size={11} />}
            <span>DND</span>
          </button>

          {snapshot.items.length > 0 && (
            <button
              onClick={async () => {
                await clearWindowsNotifications();
                await onRefresh(false);
              }}
              title="Clear all notifications"
              style={iconBtn}
            >
              <CheckCheck size={12} />
            </button>
          )}

          <button
            onClick={() => void onRefresh(false)}
            title="Refresh Windows notifications"
            style={iconBtn}
          >
            <RefreshCw size={12} />
          </button>

          <button onClick={onClose} aria-label="Close Notifications" style={iconBtn}>
            <X size={12} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div
        className="milk-scroll"
        style={{
          flex: 1,
          minHeight: 110,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 7,
          paddingRight: 2,
        }}
      >
        {needsPermission ? (
          <div
            style={{
              borderRadius: 14,
              padding: 12,
              background: "rgba(76, 194, 255, 0.12)",
              border: "1px solid rgba(96, 205, 255, 0.35)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 680 }}>
              Connect Windows Notifications
            </div>
            <div style={{ fontSize: 11, color: "rgba(255,255,255,0.75)", lineHeight: 1.4 }}>
              Grant Windows Notification Listener permission so MilkyShell can mirror and dismiss toasts directly inside the Bottom Dock.
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button
                onClick={() => void onRefresh(true)}
                style={{
                  border: "1px solid rgba(96, 205, 255, 0.65)",
                  background: "rgba(76, 194, 255, 0.85)",
                  color: "#08121e",
                  borderRadius: 10,
                  padding: "6px 10px",
                  fontSize: 11,
                  fontWeight: 700,
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  cursor: "pointer",
                }}
              >
                <ShieldCheck size={12} />
                <span>Grant Listener Access</span>
              </button>
              <button
                onClick={() => {
                  void launchTarget("ms-settings:privacy-notifications");
                  onClose();
                }}
                style={chipBtn}
              >
                <ExternalLink size={11} />
                <span>Privacy Settings</span>
              </button>
            </div>
          </div>
        ) : snapshot.items.length === 0 ? (
          <div
            style={{
              borderRadius: 14,
              padding: 20,
              textAlign: "center",
              fontSize: 11.5,
              color: "rgba(255,255,255,0.62)",
              border: "1px dashed rgba(255,255,255,0.16)",
            }}
          >
            No active Windows notifications.
          </div>
        ) : (
          snapshot.items.map((item) => (
            <div
              key={item.id}
              style={{
                borderRadius: 14,
                padding: "9px 10px",
                background: "rgba(255,255,255,0.08)",
                border: "1px solid rgba(255,255,255,0.14)",
                display: "flex",
                flexDirection: "column",
                gap: 3,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    color: "#60cdff",
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                  }}
                >
                  {item.appName} • {formatRelativeTime(item.timestampMs)}
                </span>
                <button
                  onClick={async () => {
                    await dismissWindowsNotification(item.id);
                    await onRefresh(false);
                  }}
                  title="Dismiss notification"
                  style={{
                    ...iconBtn,
                    width: 18,
                    height: 18,
                    background: "rgba(255,255,255,0.06)",
                  }}
                >
                  <X size={10} />
                </button>
              </div>
              <div style={{ fontSize: 12, fontWeight: 650, color: "#ffffff" }}>
                {item.title}
              </div>
              {item.body && (
                <div
                  style={{
                    fontSize: 11,
                    color: "rgba(255,255,255,0.72)",
                    lineHeight: 1.35,
                  }}
                >
                  {item.body}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Footer fallback to Windows native Action Center */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          paddingTop: 6,
          borderTop: "1px solid rgba(255,255,255,0.12)",
        }}
      >
        <button
          onClick={() => {
            void openWinNotifications();
            onClose();
          }}
          style={chipBtn}
          title="Open native Windows Notification Center (Win + N)"
        >
          <ExternalLink size={11} />
          <span>Windows Action Center (Win+N)</span>
        </button>

        <button
          onClick={() => {
            void launchTarget("ms-settings:notifications");
            onClose();
          }}
          style={chipBtn}
        >
          <span>Settings</span>
        </button>
      </div>
    </motion.div>
  );
}

const iconBtn: React.CSSProperties = {
  width: 24,
  height: 24,
  borderRadius: 999,
  border: "none",
  background: "rgba(255,255,255,0.1)",
  color: "#ffffff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};

const chipBtn: React.CSSProperties = {
  border: "1px solid rgba(255,255,255,0.16)",
  background: "rgba(255,255,255,0.08)",
  color: "rgba(255,255,255,0.92)",
  borderRadius: 9,
  padding: "4px 8px",
  fontSize: 10.5,
  fontWeight: 620,
  display: "flex",
  alignItems: "center",
  gap: 4,
  cursor: "pointer",
};
