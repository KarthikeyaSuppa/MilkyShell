import { RefObject, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  AppWindow,
  Check,
  ChevronLeft,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Image,
  MonitorCog,
  Palette,
  Pin,
  Power,
  RotateCcw,
  Search,
  Settings,
  Terminal,
  User,
  Wifi,
  X,
} from "lucide-react";
import {
  checkForAppUpdate,
  downloadAndInstallUpdate,
  extractExeIcon,
  getAppVersion,
  getAutostartEnabled,
  launchTarget,
  listInstalledApps,
  openStateDirectory,
  pickApplicationFile,
  restoreNativeTaskbar,
  setAutostartEnabled,
} from "../lib/tauri";
import { DockAppItem, InstalledAppInfo, UpdateCheckResult } from "../types/shell";
import { AppGlyph } from "./AppGlyph";
import { PowerMenuList } from "./PowerMenuList";

interface StartMenuPopoverProps {
  panelRef?: RefObject<HTMLDivElement | null>;
  pinnedApps: DockAppItem[];
  username: string;
  onClose: () => void;
  onTogglePinApp: (app: {
    name: string;
    target: string;
    iconDataUrl: string | null;
  }) => void;
  onLayoutSync: () => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

const QUICK_PLACES = [
  { label: "Documents", target: "shell:Personal", icon: <FileText size={13} /> },
  { label: "Downloads", target: "shell:Downloads", icon: <Download size={13} /> },
  { label: "Pictures", target: "shell:My Pictures", icon: <Image size={13} /> },
  { label: "Desktop", target: "shell:Desktop", icon: <Folder size={13} /> },
  { label: "Explorer", target: "explorer.exe", icon: <FolderOpen size={13} /> },
  { label: "Terminal", target: "wt.exe", icon: <Terminal size={13} /> },
  { label: "Task Mgr", target: "taskmgr.exe", icon: <Activity size={13} /> },
];

const WINDOWS_SETTINGS_LINKS = [
  { label: "Windows Settings", target: "ms-settings:", icon: <Settings size={14} /> },
  { label: "System", target: "ms-settings:about", icon: <MonitorCog size={14} /> },
  { label: "Personalization", target: "ms-settings:personalization", icon: <Palette size={14} /> },
  { label: "Network & Internet", target: "ms-settings:network", icon: <Wifi size={14} /> },
  { label: "Apps & Features", target: "ms-settings:appsfeatures", icon: <AppWindow size={14} /> },
  { label: "Startup Apps", target: "ms-settings:startupapps", icon: <RotateCcw size={14} /> },
  { label: "Account", target: "ms-settings:yourinfo", icon: <User size={14} /> },
];

export function StartMenuPopover({
  panelRef,
  pinnedApps,
  username,
  onClose,
  onTogglePinApp,
  onLayoutSync,
}: StartMenuPopoverProps) {
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [pickingExe, setPickingExe] = useState(false);

  const [subView, setSubView] = useState<"apps" | "settings">("apps");
  const [powerOpen, setPowerOpen] = useState(false);
  const [autostart, setAutostart] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [appVer, setAppVer] = useState("3.0.2");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void listInstalledApps()
      .then((apps) => {
        if (!cancelled) {
          setInstalledApps(apps);
          setLoading(false);
          onLayoutSync();
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });

    void getAutostartEnabled().then((enabled) => {
      if (!cancelled) setAutostart(enabled);
    });
    void getAppVersion().then((v) => {
      if (!cancelled) setAppVer(v);
    });

    return () => {
      cancelled = true;
    };
  }, [onLayoutSync]);

  useEffect(() => {
    onLayoutSync();
  }, [subView, powerOpen, onLayoutSync]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const app of installedApps) {
      counts.set(app.category, (counts.get(app.category) ?? 0) + 1);
    }
    const topCats = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name]) => name);
    return ["All", ...topCats];
  }, [installedApps]);

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    return installedApps
      .filter((a) => {
        if (selectedCategory !== "All" && a.category !== selectedCategory) {
          return false;
        }
        if (!q) return true;
        return (
          a.name.toLowerCase().includes(q) ||
          a.category.toLowerCase().includes(q)
        );
      })
      .slice(0, 28);
  }, [installedApps, query, selectedCategory]);

  // Lazy icon hydration for visible filtered apps
  useEffect(() => {
    const missing = filteredApps
      .filter((a) => a.iconDataUrl === null)
      .slice(0, 8);
    if (missing.length === 0) return;

    let cancelled = false;
    void Promise.all(
      missing.map(async (item) => ({
        id: item.id,
        icon: await extractExeIcon(item.target),
      }))
    ).then((patches) => {
      if (cancelled) return;
      const byId = new Map(
        patches.filter((p) => p.icon).map((p) => [p.id, p.icon!])
      );
      if (byId.size === 0) return;
      setInstalledApps((prev) =>
        prev.map((a) =>
          byId.has(a.id) ? { ...a, iconDataUrl: byId.get(a.id)! } : a
        )
      );
    });
    return () => {
      cancelled = true;
    };
  }, [filteredApps]);

  const isPinned = (target: string) => {
    const lower = target.trim().toLowerCase();
    return pinnedApps.some((p) => p.target.trim().toLowerCase() === lower);
  };

  const handleBrowseExe = async () => {
    setPickingExe(true);
    try {
      const picked = await pickApplicationFile();
      if (picked) {
        onTogglePinApp({
          name: picked.name,
          target: picked.target,
          iconDataUrl: picked.iconDataUrl,
        });
      }
    } finally {
      setPickingExe(false);
    }
  };

  const handleToggleAutostart = async () => {
    setAutostartBusy(true);
    try {
      const next = await setAutostartEnabled(!autostart);
      setAutostart(next);
    } finally {
      setAutostartBusy(false);
    }
  };

  return (
    <motion.div
      ref={panelRef}
      initial={{ opacity: 0, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.96 }}
      transition={SPRING_SPEC}
      onAnimationComplete={onLayoutSync}
      className="glossy-panel-dark specular-sheen"
      style={{
        position: "relative",
        pointerEvents: "auto",
        width: "min(560px, 94vw)",
        maxHeight: "66vh",
        borderRadius: 24,
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 11,
        overflow: "hidden",
      }}
    >
      {/* Top Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {subView === "settings" && (
            <button
              onClick={() => setSubView("apps")}
              title="Back to Start Apps"
              style={roundIconBtn}
            >
              <ChevronLeft size={14} />
            </button>
          )}
          <span style={{ fontSize: 14, fontWeight: 700 }}>
            {subView === "settings" ? "Settings & Startup" : "Start Menu"}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {subView === "apps" && (
            <motion.button
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              onClick={() => void handleBrowseExe()}
              disabled={pickingExe}
              style={{
                border: "1px solid rgba(255,255,255,0.28)",
                background: "rgba(255,255,255,0.16)",
                color: "#ffffff",
                borderRadius: 999,
                padding: "5px 11px",
                fontSize: 11.5,
                fontWeight: 620,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <FolderSearch size={12} />
              <span>{pickingExe ? "Selecting..." : "Pin .exe"}</span>
            </motion.button>
          )}

          <button
            onClick={onClose}
            aria-label="Close Start Menu"
            style={roundIconBtn}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {subView === "apps" ? (
        <>
          {/* Search Bar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "7px 11px",
              borderRadius: 12,
              background: "rgba(0,0,0,0.28)",
              border: "1px solid rgba(255,255,255,0.16)",
            }}
          >
            <Search size={14} opacity={0.65} />
            <input
              type="text"
              autoFocus
              placeholder="Type here to search Windows apps..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              style={{
                flex: 1,
                border: "none",
                background: "transparent",
                color: "#ffffff",
                fontSize: 12.5,
                outline: "none",
              }}
            />
          </div>

          {/* Category Filter Pills */}
          <div
            className="milk-scroll"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 5,
              overflowX: "auto",
              paddingBottom: 2,
            }}
          >
            {categories.map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  style={{
                    borderRadius: 999,
                    border: active
                      ? "1px solid rgba(255,255,255,0.75)"
                      : "1px solid rgba(255,255,255,0.16)",
                    background: active ? "#ffffff" : "rgba(255,255,255,0.08)",
                    color: active ? "#141824" : "rgba(255,255,255,0.82)",
                    padding: "4px 10px",
                    fontSize: 11,
                    fontWeight: 650,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                  }}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {/* Apps List */}
          <div
            className="milk-scroll"
            style={{
              flex: 1,
              minHeight: 165,
              overflowY: "auto",
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 8,
              paddingRight: 2,
            }}
          >
            {loading ? (
              <div
                style={{
                  gridColumn: "1 / -1",
                  fontSize: 12,
                  color: "rgba(255,255,255,0.65)",
                  padding: 12,
                }}
              >
                Scanning installed Start Menu applications...
              </div>
            ) : (
              filteredApps.map((item) => {
                const pinned = isPinned(item.target);
                return (
                  <div
                    key={item.id}
                    style={{
                      border: "1px solid rgba(255,255,255,0.14)",
                      background: "rgba(255,255,255,0.08)",
                      borderRadius: 14,
                      padding: "7px 8px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      minWidth: 0,
                    }}
                  >
                    <button
                      onClick={() => {
                        void launchTarget(item.target);
                        onClose();
                      }}
                      title={`Launch ${item.name}`}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        border: "none",
                        background: "transparent",
                        color: "#ffffff",
                        display: "flex",
                        alignItems: "center",
                        gap: 9,
                        textAlign: "left",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      <div style={{ flexShrink: 0, display: "flex" }}>
                        <AppGlyph
                          name={item.name}
                          target={item.target}
                          iconDataUrl={item.iconDataUrl}
                          size={22}
                        />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 12,
                            fontWeight: 620,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {item.name}
                        </div>
                        <div
                          style={{
                            fontSize: 10,
                            color: "rgba(255,255,255,0.52)",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {item.category}
                        </div>
                      </div>
                    </button>

                    <button
                      onClick={async () => {
                        const icon =
                          item.iconDataUrl ??
                          (await extractExeIcon(item.target));
                        onTogglePinApp({
                          name: item.name,
                          target: item.target,
                          iconDataUrl: icon,
                        });
                      }}
                      title={
                        pinned ? "Unpin from bottom dock" : "Pin to bottom dock"
                      }
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 999,
                        border: "1px solid rgba(255,255,255,0.18)",
                        background: pinned
                          ? "rgba(94, 124, 255, 0.45)"
                          : "rgba(255,255,255,0.1)",
                        color: "#ffffff",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    >
                      {pinned ? <Check size={12} /> : <Pin size={11} />}
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Native-style Quick Places Strip */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 5,
              paddingTop: 2,
            }}
          >
            {QUICK_PLACES.map((place) => (
              <button
                key={place.target}
                onClick={() => {
                  void launchTarget(place.target);
                  onClose();
                }}
                style={{
                  border: "1px solid rgba(255,255,255,0.15)",
                  background: "rgba(255,255,255,0.08)",
                  color: "rgba(255,255,255,0.92)",
                  borderRadius: 9,
                  padding: "4px 8px",
                  fontSize: 10.5,
                  fontWeight: 580,
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {place.icon}
                <span>{place.label}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        /* Start Menu Settings View */
        <div
          className="milk-scroll"
          style={{
            flex: 1,
            minHeight: 220,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 10,
            paddingRight: 2,
          }}
        >
          {/* MilkyShell Startup Launcher Toggle */}
          <div
            style={{
              borderRadius: 16,
              padding: "11px 13px",
              background: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.16)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 680 }}>
                Launch MilkyShell when Windows starts
              </div>
              <div
                style={{
                  fontSize: 10.5,
                  color: "rgba(255,255,255,0.6)",
                  marginTop: 2,
                }}
              >
                {autostart
                  ? "Enabled — MilkyShell will start automatically after PC reboot"
                  : "Disabled — Windows boots with native taskbar unless started"}
              </div>
            </div>

            <button
              disabled={autostartBusy}
              onClick={() => void handleToggleAutostart()}
              style={{
                width: 44,
                height: 24,
                borderRadius: 999,
                border: "1px solid rgba(255,255,255,0.28)",
                background: autostart
                  ? "#38bdf8"
                  : "rgba(255,255,255,0.14)",
                position: "relative",
                cursor: "pointer",
                flexShrink: 0,
                transition: "background 0.16s ease",
              }}
              aria-label="Toggle MilkyShell autostart"
            >
              <span
                style={{
                  position: "absolute",
                  top: 2,
                  left: autostart ? 22 : 2,
                  width: 18,
                  height: 18,
                  borderRadius: "50%",
                  background: "#ffffff",
                  transition: "left 0.16s ease",
                }}
              />
            </button>
          </div>

          {/* Windows Settings Shortcuts Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 7,
            }}
          >
            {WINDOWS_SETTINGS_LINKS.map((item) => (
              <button
                key={item.target}
                onClick={() => {
                  void launchTarget(item.target);
                  onClose();
                }}
                style={{
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "rgba(255,255,255,0.08)",
                  color: "#ffffff",
                  borderRadius: 13,
                  padding: "9px 11px",
                  fontSize: 12,
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  cursor: "pointer",
                  textAlign: "left",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                <ExternalLink size={11} opacity={0.55} />
              </button>
            ))}

            <button
              onClick={() => {
                void openStateDirectory();
                onClose();
              }}
              style={{
                border: "1px solid rgba(255,255,255,0.14)",
                background: "rgba(255,255,255,0.08)",
                color: "#ffffff",
                borderRadius: 13,
                padding: "9px 11px",
                fontSize: 12,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <FolderOpen size={14} />
                <span>Saved Config Folder</span>
              </span>
              <ExternalLink size={11} opacity={0.55} />
            </button>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "9px 12px",
              borderRadius: 14,
              background: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.16)",
            }}
          >
            <div>
              <div style={{ fontSize: 12, fontWeight: 680 }}>
                MilkyShell v{appVer}
              </div>
              <div
                style={{
                  fontSize: 10.5,
                  color: "rgba(255,255,255,0.62)",
                  marginTop: 1,
                }}
              >
                {updateInfo
                  ? updateInfo.error
                    ? updateInfo.error
                    : updateInfo.updateAvailable
                      ? `Update v${updateInfo.latestVersion} available`
                      : `Up to date (latest v${updateInfo.latestVersion})`
                  : "Check GitHub Releases for newer builds"}
              </div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={() => {
                  setCheckingUpdate(true);
                  void checkForAppUpdate()
                    .then((res) => setUpdateInfo(res))
                    .finally(() => setCheckingUpdate(false));
                }}
                style={{
                  border: "1px solid rgba(255,255,255,0.22)",
                  background: "rgba(255,255,255,0.12)",
                  color: "#ffffff",
                  borderRadius: 999,
                  padding: "4px 10px",
                  fontSize: 11,
                  fontWeight: 620,
                  cursor: "pointer",
                }}
              >
                {checkingUpdate ? "Checking..." : "Check Updates"}
              </button>
              {updateInfo?.updateAvailable &&
                updateInfo.downloadUrl &&
                updateInfo.assetName && (
                  <button
                    type="button"
                    onClick={() => {
                      if (updateInfo.downloadUrl && updateInfo.assetName) {
                        void downloadAndInstallUpdate(
                          updateInfo.downloadUrl,
                          updateInfo.assetName
                        );
                      }
                    }}
                    style={{
                      border: "1px solid rgba(56, 189, 248, 0.55)",
                      background: "rgba(56, 189, 248, 0.28)",
                      color: "#ffffff",
                      borderRadius: 999,
                      padding: "4px 10px",
                      fontSize: 11,
                      fontWeight: 680,
                      cursor: "pointer",
                    }}
                  >
                    Install v{updateInfo.latestVersion}
                  </button>
                )}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingTop: 2,
              fontSize: 11,
              color: "rgba(255,255,255,0.62)",
            }}
          >
            <span>
              Shortcuts: <code>Ctrl+Alt+R</code> reload •{" "}
              <code>Ctrl+Alt+Q</code> restore taskbar &amp; exit
            </span>
            <button
              onClick={() => {
                void restoreNativeTaskbar();
                onClose();
              }}
              style={{
                border: "1px solid rgba(255,255,255,0.22)",
                background: "rgba(255,255,255,0.12)",
                color: "#ffffff",
                borderRadius: 999,
                padding: "4px 10px",
                fontSize: 11,
                fontWeight: 620,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              <Eye size={12} />
              <span>Show Windows Taskbar</span>
            </button>
          </div>
        </div>
      )}

      {/* Windows 11 Start Menu Bottom Footer: User + Settings Gear + Power Menu */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          paddingTop: 8,
          borderTop: "1px solid rgba(255,255,255,0.14)",
        }}
      >
        <button
          onClick={() => {
            void launchTarget("ms-settings:yourinfo");
            onClose();
          }}
          title="Open Windows Account settings"
          style={{
            border: "none",
            background: "rgba(255,255,255,0.08)",
            color: "#ffffff",
            borderRadius: 999,
            padding: "5px 12px 5px 7px",
            display: "flex",
            alignItems: "center",
            gap: 8,
            cursor: "pointer",
            fontSize: 12,
            fontWeight: 620,
          }}
        >
          <span
            style={{
              width: 24,
              height: 24,
              borderRadius: "50%",
              background: "rgba(94, 124, 255, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <User size={13} />
          </span>
          <span>{username || "User"}</span>
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            onClick={() => {
              setPowerOpen(false);
              setSubView((v) => (v === "settings" ? "apps" : "settings"));
            }}
            title="Settings (Windows Settings & MilkyShell Startup)"
            style={{
              ...footerActionBtn,
              background:
                subView === "settings"
                  ? "rgba(94, 124, 255, 0.45)"
                  : "rgba(255,255,255,0.1)",
            }}
          >
            <Settings size={15} />
          </button>

          <button
            onClick={() => setPowerOpen((v) => !v)}
            title="Power options (Lock, Sleep, Restart, Shut down, Quit MilkyShell)"
            style={{
              ...footerActionBtn,
              background: powerOpen
                ? "rgba(239, 68, 68, 0.45)"
                : "rgba(255,255,255,0.1)",
            }}
          >
            <Power size={15} />
          </button>
        </div>
      </div>

      {/* Floating Power Off Menu Popover */}
      <AnimatePresence>
        {powerOpen && (
          <PowerMenuList
            onActionDone={() => {
              setPowerOpen(false);
              onClose();
            }}
            style={{
              position: "absolute",
              right: 16,
              bottom: 56,
            }}
          />
        )}
      </AnimatePresence>
    </motion.div>
  );
}

const roundIconBtn: React.CSSProperties = {
  width: 26,
  height: 26,
  borderRadius: 999,
  border: "1px solid rgba(255,255,255,0.2)",
  background: "rgba(255,255,255,0.1)",
  color: "#ffffff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};

const footerActionBtn: React.CSSProperties = {
  width: 34,
  height: 34,
  borderRadius: 11,
  border: "1px solid rgba(255,255,255,0.18)",
  color: "#ffffff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};
