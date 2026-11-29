import { RefObject, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  Accessibility,
  Battery,
  BatteryCharging,
  BatteryPlus,
  Bluetooth,
  Captions,
  Cast,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Monitor,
  MoonStar,
  Plane,
  Radio,
  Settings,
  Share2,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  launchTarget,
  setSystemBrightness,
  setSystemVolume,
  toggleBluetooth,
  toggleSystemMute,
  toggleWifi,
  triggerCastFlyout,
} from "../lib/tauri";
import { SystemStatusInfo } from "../types/shell";

interface QuickSettingsPopoverProps {
  panelRef?: RefObject<HTMLDivElement | null>;
  sysStatus: SystemStatusInfo;
  onPatchStatus: (patch: Partial<SystemStatusInfo>) => void;
  onClose: () => void;
  onLayoutSync: () => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

export function QuickSettingsPopover({
  panelRef,
  sysStatus,
  onPatchStatus,
  onClose,
  onLayoutSync,
}: QuickSettingsPopoverProps) {
  const [page, setPage] = useState<0 | 1>(0);
  const [showA11yMenu, setShowA11yMenu] = useState(false);
  const brightnessTimerRef = useRef<number | null>(null);

  const openAndClose = (target: string) => {
    void launchTarget(target);
    onClose();
  };

  const handleToggleWifi = async () => {
    try {
      const next = await toggleWifi();
      onPatchStatus({ wifiEnabled: next });
    } catch {
      openAndClose("ms-settings:network-wifi");
    }
  };

  const handleToggleBt = async () => {
    try {
      const next = await toggleBluetooth();
      onPatchStatus({ bluetoothEnabled: next });
    } catch {
      openAndClose("ms-settings:bluetooth");
    }
  };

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
        borderRadius: 22,
        padding: 14,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      {/* 2-Page Quick Tiles Grid + Right Vertical Page Rail */}
      <div
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > 6) {
            setPage(e.deltaY > 0 ? 1 : 0);
          }
        }}
        style={{
          display: "flex",
          alignItems: "stretch",
          gap: 8,
        }}
      >
        <div
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
            gap: 8,
          }}
        >
          {page === 0 ? (
            <>
              {/* 1. Wi-Fi Split Tile */}
              <SplitQuickTile
                active={sysStatus.wifiEnabled && sysStatus.connectionType === "wifi"}
                icon={
                  sysStatus.wifiEnabled ? <Wifi size={16} /> : <WifiOff size={16} />
                }
                label={sysStatus.wifiSsid || "Wi-Fi"}
                onMainClick={() => void handleToggleWifi()}
                onChevronClick={() => openAndClose("ms-settings:network-wifi")}
              />

              {/* 2. Bluetooth Split Tile */}
              <SplitQuickTile
                active={sysStatus.bluetoothEnabled}
                icon={<Bluetooth size={16} />}
                label="Bluetooth"
                onMainClick={() => void handleToggleBt()}
                onChevronClick={() => openAndClose("ms-settings:bluetooth")}
              />

              {/* 3. Airplane mode */}
              <SingleQuickTile
                active={false}
                icon={<Plane size={16} />}
                label="Airplane mode"
                onClick={() => openAndClose("ms-settings:network-airplanemode")}
              />

              {/* 4. Accessibility */}
              <SingleQuickTile
                active={showA11yMenu}
                icon={<Accessibility size={16} />}
                label="Accessibility"
                hasArrow
                onClick={() => {
                  setShowA11yMenu((v) => !v);
                  onLayoutSync();
                }}
              />

              {/* 5. Energy saver */}
              <SingleQuickTile
                active={sysStatus.energySaverActive}
                icon={<BatteryPlus size={16} />}
                label="Energy saver"
                onClick={() => openAndClose("ms-settings:batterysaver")}
              />

              {/* 6. Live captions */}
              <SingleQuickTile
                active={false}
                icon={<Captions size={16} />}
                label="Live captions"
                onClick={() => openAndClose("LiveCaptions.exe")}
              />
            </>
          ) : (
            <>
              {/* Page 2: Night light, Mobile hotspot, Nearby sharing, Cast, Project */}
              <SingleQuickTile
                active={false}
                icon={<MoonStar size={16} />}
                label="Night light"
                onClick={() => openAndClose("ms-settings:nightlight")}
              />

              <SingleQuickTile
                active={false}
                icon={<Radio size={16} />}
                label="Mobile hotspot"
                onClick={() => openAndClose("ms-settings:network-mobilehotspot")}
              />

              <SingleQuickTile
                active={false}
                icon={<Share2 size={16} />}
                label="Nearby sharing"
                onClick={() => openAndClose("ms-settings:nearbysharing")}
              />

              <SingleQuickTile
                active={false}
                icon={<Cast size={16} />}
                label="Cast"
                hasArrow
                onClick={() => {
                  void triggerCastFlyout();
                  onClose();
                }}
              />

              <SingleQuickTile
                active={false}
                icon={<Monitor size={16} />}
                label="Project"
                hasArrow
                onClick={() => openAndClose("DisplaySwitch.exe")}
              />
            </>
          )}
        </div>

        {/* Page Indicator & Up/Down Switcher */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
            width: 14,
          }}
        >
          <button
            onClick={() => setPage(0)}
            title="Page 1 (Network, Bluetooth, Energy Saver)"
            style={{
              border: "none",
              background: "transparent",
              color: page === 0 ? "rgba(255,255,255,0.35)" : "#ffffff",
              cursor: "pointer",
              padding: 0,
              display: "flex",
            }}
          >
            <ChevronUp size={12} />
          </button>
          {[0, 1].map((idx) => (
            <button
              key={idx}
              onClick={() => setPage(idx as 0 | 1)}
              aria-label={`Quick Settings Page ${idx + 1}`}
              style={{
                width: 5,
                height: 5,
                borderRadius: "50%",
                border: "none",
                background:
                  page === idx ? "#ffffff" : "rgba(255,255,255,0.35)",
                padding: 0,
                cursor: "pointer",
              }}
            />
          ))}
          <button
            onClick={() => setPage(1)}
            title="Page 2 (Night Light, Hotspot, Cast, Project)"
            style={{
              border: "none",
              background: "transparent",
              color: page === 1 ? "rgba(255,255,255,0.35)" : "#ffffff",
              cursor: "pointer",
              padding: 0,
              display: "flex",
            }}
          >
            <ChevronDown size={12} />
          </button>
        </div>
      </div>

      {/* Accessibility Sub-strip */}
      {showA11yMenu && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 6,
            padding: 8,
            borderRadius: 12,
            background: "rgba(255,255,255,0.08)",
            border: "1px solid rgba(255,255,255,0.14)",
          }}
        >
          {[
            { label: "Magnifier", target: "magnify.exe" },
            { label: "Narrator", target: "narrator.exe" },
            { label: "Color filters", target: "ms-settings:easeofaccess-colorfilter" },
            { label: "All Accessibility", target: "ms-settings:easeofaccess" },
          ].map((item) => (
            <button
              key={item.target}
              onClick={() => openAndClose(item.target)}
              style={{
                border: "1px solid rgba(255,255,255,0.16)",
                background: "rgba(255,255,255,0.1)",
                color: "#ffffff",
                borderRadius: 8,
                padding: "4px 8px",
                fontSize: 10.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Sliders: Brightness & Master Volume */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 10,
          padding: "10px 10px",
          borderRadius: 14,
          background: "rgba(255,255,255,0.07)",
          border: "1px solid rgba(255,255,255,0.12)",
        }}
      >
        {/* Screen Brightness Slider */}
        <div
          title={
            sysStatus.brightnessSupported
              ? "Adjust monitor brightness"
              : "Display brightness (supported on laptop/DDC displays)"
          }
          style={{ display: "flex", alignItems: "center", gap: 10 }}
        >
          <div style={sliderIconStyle}>
            <Sun size={14} opacity={sysStatus.brightnessSupported ? 1 : 0.45} />
          </div>
          <input
            type="range"
            min={5}
            max={100}
            value={sysStatus.brightnessPercent}
            onChange={(e) => {
              const next = Number(e.target.value);
              onPatchStatus({ brightnessPercent: next });
              if (brightnessTimerRef.current) {
                window.clearTimeout(brightnessTimerRef.current);
              }
              brightnessTimerRef.current = window.setTimeout(() => {
                void setSystemBrightness(next);
              }, 55);
            }}
            className="milk-slider"
            style={{ flex: 1 }}
            aria-label="Screen brightness slider"
          />
          <span style={sliderValStyle}>{sysStatus.brightnessPercent}%</span>
        </div>

        {/* Master Volume Slider + Sound Mixer button */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            onClick={() => {
              void toggleSystemMute().then((muted) =>
                onPatchStatus({ isMuted: muted })
              );
            }}
            title={sysStatus.isMuted ? "Unmute" : "Mute"}
            style={{
              ...sliderIconStyle,
              border: "none",
              background: "rgba(255,255,255,0.14)",
              color: "#ffffff",
              cursor: "pointer",
            }}
          >
            {sysStatus.isMuted || sysStatus.volumePercent === 0 ? (
              <VolumeX size={14} />
            ) : (
              <Volume2 size={14} />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={sysStatus.isMuted ? 0 : sysStatus.volumePercent}
            onChange={(e) => {
              const next = Number(e.target.value);
              onPatchStatus({
                volumePercent: next,
                isMuted: next === 0,
              });
              void setSystemVolume(next);
            }}
            className="milk-slider"
            style={{ flex: 1 }}
            aria-label="Master volume slider"
          />

          <button
            onClick={() => openAndClose("ms-settings:sound")}
            title="Select sound output & volume mixer"
            style={{
              border: "none",
              background: "rgba(255,255,255,0.1)",
              color: "#ffffff",
              borderRadius: 8,
              height: 24,
              padding: "0 6px",
              display: "flex",
              alignItems: "center",
              gap: 2,
              cursor: "pointer",
            }}
          >
            <SlidersHorizontal size={12} />
            <ChevronRight size={11} />
          </button>
        </div>
      </div>

      {/* Footer: Battery Percentage + All Settings Gear */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          paddingTop: 2,
        }}
      >
        {sysStatus.hasBattery ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              fontWeight: 650,
              color: "rgba(255,255,255,0.9)",
            }}
          >
            {sysStatus.isCharging ? (
              <BatteryCharging size={16} color="#4ade80" />
            ) : (
              <Battery size={16} />
            )}
            <span>{sysStatus.batteryPercent}%</span>
          </div>
        ) : (
          <span style={{ fontSize: 11, color: "rgba(255,255,255,0.55)" }}>
            AC Power Connected
          </span>
        )}

        <button
          onClick={() => openAndClose("ms-settings:")}
          title="Open Windows Settings"
          style={{
            width: 28,
            height: 28,
            borderRadius: 9,
            border: "1px solid rgba(255,255,255,0.16)",
            background: "rgba(255,255,255,0.1)",
            color: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            padding: 0,
          }}
        >
          <Settings size={14} />
        </button>
      </div>
    </motion.div>
  );
}

function SplitQuickTile({
  active,
  icon,
  label,
  onMainClick,
  onChevronClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onMainClick: () => void;
  onChevronClick: () => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <div
        style={{
          height: 44,
          borderRadius: 11,
          overflow: "hidden",
          display: "flex",
          border: active
            ? "1px solid rgba(96, 205, 255, 0.7)"
            : "1px solid rgba(255,255,255,0.14)",
          background: active
            ? "rgba(76, 194, 255, 0.88)"
            : "rgba(255,255,255,0.1)",
          color: active ? "#08121e" : "#ffffff",
        }}
      >
        <button
          onClick={onMainClick}
          title={`Toggle ${label}`}
          style={{
            flex: 1,
            border: "none",
            background: "transparent",
            color: "inherit",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            padding: 0,
          }}
        >
          {icon}
        </button>
        <div
          style={{
            width: 1,
            background: active
              ? "rgba(8, 18, 30, 0.22)"
              : "rgba(255,255,255,0.16)",
          }}
        />
        <button
          onClick={onChevronClick}
          title={`${label} settings`}
          style={{
            width: 30,
            border: "none",
            background: "transparent",
            color: "inherit",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            padding: 0,
          }}
        >
          <ChevronRight size={13} />
        </button>
      </div>
      <span style={tileLabelStyle} title={label}>
        {label}
      </span>
    </div>
  );
}

function SingleQuickTile({
  active,
  icon,
  label,
  hasArrow,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  hasArrow?: boolean;
  onClick: () => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <button
        onClick={onClick}
        style={{
          height: 44,
          borderRadius: 11,
          border: active
            ? "1px solid rgba(96, 205, 255, 0.7)"
            : "1px solid rgba(255,255,255,0.14)",
          background: active
            ? "rgba(76, 194, 255, 0.88)"
            : "rgba(255,255,255,0.1)",
          color: active ? "#08121e" : "#ffffff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          cursor: "pointer",
          padding: 0,
        }}
      >
        {icon}
        {hasArrow && <ChevronRight size={12} />}
      </button>
      <span style={tileLabelStyle} title={label}>
        {label}
      </span>
    </div>
  );
}

const tileLabelStyle: React.CSSProperties = {
  fontSize: 10.5,
  fontWeight: 560,
  color: "rgba(255,255,255,0.88)",
  textAlign: "center",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

const sliderIconStyle: React.CSSProperties = {
  width: 26,
  height: 26,
  borderRadius: 999,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
};

const sliderValStyle: React.CSSProperties = {
  fontFamily: "var(--font-mono)",
  fontSize: 10.5,
  fontWeight: 620,
  minWidth: 34,
  textAlign: "right",
  color: "rgba(255,255,255,0.8)",
};
