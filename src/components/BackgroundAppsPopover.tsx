import { RefObject, useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  ExternalLink,
  Eye,
  RefreshCw,
  Rocket,
  X,
  XCircle,
} from "lucide-react";
import {
  focusOrToggleWindow,
  launchTarget,
  listBackgroundProcesses,
  restoreNativeTaskbar,
  terminateBackgroundProcess,
} from "../lib/tauri";
import { BackgroundProcessInfo } from "../types/shell";
import { AppGlyph } from "./AppGlyph";

interface BackgroundAppsPopoverProps {
  panelRef?: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onLayoutSync: () => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

export function BackgroundAppsPopover({
  panelRef,
  onClose,
  onLayoutSync,
}: BackgroundAppsPopoverProps) {
  const [processes, setProcesses] = useState<BackgroundProcessInfo[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listBackgroundProcesses();
      setProcesses(list);
    } finally {
      setLoading(false);
      onLayoutSync();
    }
  }, [onLayoutSync]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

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
        right: 118,
        pointerEvents: "auto",
        width: 318,
        maxHeight: "52vh",
        borderRadius: 20,
        padding: 13,
        display: "flex",
        flexDirection: "column",
        gap: 10,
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
        <span style={{ fontSize: 12.5, fontWeight: 700 }}>
          Background Apps &amp; Tasks ({processes.length})
        </span>

        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            onClick={() => void refresh()}
            title="Refresh background apps"
            style={iconBtnStyle}
          >
            <RefreshCw size={12} />
          </button>
          <button
            onClick={onClose}
            aria-label="Close Background Apps"
            style={iconBtnStyle}
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <div
        className="milk-scroll"
        style={{
          flex: 1,
          minHeight: 120,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 6,
          paddingRight: 2,
        }}
      >
        {loading ? (
          <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.65)", padding: 8 }}>
            Scanning background apps...
          </div>
        ) : processes.length === 0 ? (
          <div style={{ fontSize: 11.5, color: "rgba(255,255,255,0.65)", padding: 8 }}>
            No user background tasks found.
          </div>
        ) : (
          processes.map((proc) => (
            <div
              key={`${proc.pid}-${proc.processName}`}
              style={{
                borderRadius: 12,
                padding: "6px 8px",
                background: "rgba(255,255,255,0.08)",
                border: "1px solid rgba(255,255,255,0.12)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <button
                onClick={() => {
                  if (proc.hwnd) {
                    void focusOrToggleWindow(proc.hwnd);
                  } else if (proc.exePath) {
                    void launchTarget(proc.exePath);
                  }
                  onClose();
                }}
                title={
                  proc.hwnd
                    ? `Focus ${proc.windowTitle || proc.name}`
                    : `Open ${proc.name}`
                }
                style={{
                  flex: 1,
                  minWidth: 0,
                  border: "none",
                  background: "transparent",
                  color: "#ffffff",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  textAlign: "left",
                  cursor: "pointer",
                  padding: 0,
                }}
              >
                <div style={{ flexShrink: 0, display: "flex" }}>
                  <AppGlyph
                    name={proc.name}
                    target={proc.exePath || proc.processName}
                    iconDataUrl={proc.iconDataUrl}
                    size={18}
                  />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 11.5,
                      fontWeight: 620,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {proc.name}
                  </div>
                  <div
                    style={{
                      fontSize: 10,
                      color: "rgba(255,255,255,0.55)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {proc.memoryMb} MB
                    {proc.hwnd ? " • Open" : " • Background"}
                  </div>
                </div>
              </button>

              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  onClick={() => {
                    if (proc.hwnd) {
                      void focusOrToggleWindow(proc.hwnd);
                    } else if (proc.exePath) {
                      void launchTarget(proc.exePath);
                    }
                    onClose();
                  }}
                  title="Open / Focus"
                  style={iconBtnStyle}
                >
                  <ExternalLink size={11} />
                </button>
                <button
                  onClick={async () => {
                    try {
                      await terminateBackgroundProcess(proc.pid);
                      setProcesses((prev) =>
                        prev.filter((p) => p.pid !== proc.pid)
                      );
                    } catch {
                      // Protected process
                    }
                  }}
                  title={`End ${proc.name} task`}
                  style={{ ...iconBtnStyle, color: "#fca5a5" }}
                >
                  <XCircle size={11} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer Quick Tools */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          paddingTop: 6,
          borderTop: "1px solid rgba(255,255,255,0.12)",
        }}
      >
        <button
          onClick={() => {
            void launchTarget("taskmgr.exe");
            onClose();
          }}
          style={footerChipStyle}
        >
          <Activity size={11} />
          <span>Task Mgr</span>
        </button>

        <button
          onClick={() => {
            void launchTarget("ms-settings:startupapps");
            onClose();
          }}
          style={footerChipStyle}
        >
          <Rocket size={11} />
          <span>Startup Apps</span>
        </button>

        <button
          onClick={() => {
            void restoreNativeTaskbar();
            onClose();
          }}
          title="Temporarily show native Windows taskbar & tray icons"
          style={footerChipStyle}
        >
          <Eye size={11} />
          <span>Win Tray</span>
        </button>
      </div>
    </motion.div>
  );
}

const iconBtnStyle: React.CSSProperties = {
  width: 22,
  height: 22,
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

const footerChipStyle: React.CSSProperties = {
  border: "1px solid rgba(255,255,255,0.16)",
  background: "rgba(255,255,255,0.08)",
  color: "rgba(255,255,255,0.9)",
  borderRadius: 9,
  padding: "5px 8px",
  fontSize: 10.5,
  fontWeight: 620,
  display: "flex",
  alignItems: "center",
  gap: 4,
  cursor: "pointer",
};
