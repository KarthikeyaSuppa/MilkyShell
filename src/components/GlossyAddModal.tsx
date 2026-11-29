import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AppWindow,
  FolderSearch,
  Globe,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  extractExeIcon,
  listInstalledApps,
  pickApplicationFile,
} from "../lib/tauri";
import {
  DockAppItem,
  DockZone,
  HttpShortcutItem,
  InstalledAppInfo,
} from "../types/shell";
import { AppGlyph } from "./AppGlyph";

export type ModalConfig =
  | {
      kind: "app";
      zone: DockZone;
    }
  | {
      kind: "http";
      editing?: HttpShortcutItem | null;
    };

interface GlossyAddModalProps {
  config: ModalConfig | null;
  onClose: () => void;
  onSaveApp: (zone: DockZone, item: DockAppItem) => void;
  onSaveHttp: (item: HttpShortcutItem, isEdit: boolean) => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

const ACCENT_SWATCHES = [
  "#5e7cff",
  "#8b5cf6",
  "#2cd4a3",
  "#38bdf8",
  "#f472b6",
  "#ef4444",
];

const ZONE_LABELS: { id: DockZone; label: string }[] = [
  { id: "pinned", label: "Bottom Dock" },
  { id: "leftDock", label: "Left Tools" },
  { id: "miniDock", label: "Top Mini-Apps" },
  { id: "bottomRightApps", label: "Right Grid" },
];

export function GlossyAddModal({
  config,
  onClose,
  onSaveApp,
  onSaveHttp,
}: GlossyAddModalProps) {
  const [activeTab, setActiveTab] = useState<"app" | "http">("app");
  const [targetZone, setTargetZone] = useState<DockZone>("leftDock");

  // Application form fields
  const [appName, setAppName] = useState("");
  const [appTarget, setAppTarget] = useState("");
  const [appIconUrl, setAppIconUrl] = useState<string | null>(null);
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([]);
  const [loadingApps, setLoadingApps] = useState(false);
  const [appSearch, setAppSearch] = useState("");
  const [pickingExe, setPickingExe] = useState(false);

  // HTTP Shortcut form fields
  const [urlTitle, setUrlTitle] = useState("");
  const [urlValue, setUrlValue] = useState("");
  const [accentColor, setAccentColor] = useState(ACCENT_SWATCHES[0]);

  useEffect(() => {
    if (!config) return;
    if (config.kind === "app") {
      setActiveTab("app");
      setTargetZone(config.zone);
      setAppName("");
      setAppTarget("");
      setAppIconUrl(null);
      setAppSearch("");
    } else {
      setActiveTab("http");
      setUrlTitle(config.editing?.title ?? "");
      setUrlValue(config.editing?.url ?? "");
      setAccentColor(config.editing?.accentColor ?? ACCENT_SWATCHES[0]);
    }
  }, [config]);

  useEffect(() => {
    if (!config || activeTab !== "app") return;
    let cancelled = false;
    setLoadingApps(true);
    void listInstalledApps()
      .then((apps) => {
        if (!cancelled) {
          setInstalledApps(apps);
          setLoadingApps(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingApps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [config, activeTab]);

  const filteredApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    const list = q
      ? installedApps.filter(
          (a) =>
            a.name.toLowerCase().includes(q) ||
            a.category.toLowerCase().includes(q)
        )
      : installedApps;
    return list.slice(0, 18);
  }, [installedApps, appSearch]);

  // Lazily extract Windows icons for the currently visible search slice
  useEffect(() => {
    if (!config || activeTab !== "app") return;
    const missing = filteredApps.filter((a) => a.iconDataUrl === null).slice(0, 6);
    if (missing.length === 0) return;

    let cancelled = false;
    void Promise.all(
      missing.map(async (item) => {
        const icon = await extractExeIcon(item.target);
        return { id: item.id, icon };
      })
    ).then((patches) => {
      if (cancelled) return;
      const valid = patches.filter((p) => p.icon);
      if (valid.length === 0) return;
      const byId = new Map(valid.map((p) => [p.id, p.icon!]));
      setInstalledApps((prev) =>
        prev.map((a) => (byId.has(a.id) ? { ...a, iconDataUrl: byId.get(a.id)! } : a))
      );
    });

    return () => {
      cancelled = true;
    };
  }, [config, activeTab, filteredApps]);

  const handleBrowseExe = async () => {
    setPickingExe(true);
    try {
      const picked = await pickApplicationFile();
      if (picked) {
        setAppName(picked.name);
        setAppTarget(picked.target);
        setAppIconUrl(picked.iconDataUrl);
      }
    } finally {
      setPickingExe(false);
    }
  };

  const handlePickInstalled = async (item: InstalledAppInfo) => {
    const icon = item.iconDataUrl ?? (await extractExeIcon(item.target));
    onSaveApp(targetZone, {
      id: `app-${Date.now()}`,
      name: item.name,
      target: item.target,
      iconDataUrl: icon,
      fallbackIcon: item.name.toLowerCase(),
    });
    onClose();
  };

  const handleSubmitManualApp = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTarget = appTarget.trim();
    if (!trimmedTarget) return;
    const trimmedName =
      appName.trim() ||
      trimmedTarget.split(/[\\/]/).pop()?.replace(/\.(exe|lnk)$/i, "") ||
      "App";
    const resolvedIcon = appIconUrl ?? (await extractExeIcon(trimmedTarget));
    onSaveApp(targetZone, {
      id: `app-${Date.now()}`,
      name: trimmedName,
      target: trimmedTarget,
      iconDataUrl: resolvedIcon,
      fallbackIcon: trimmedName.toLowerCase(),
    });
    onClose();
  };

  const handleSubmitHttp = (e: React.FormEvent) => {
    e.preventDefault();
    const rawUrl = urlValue.trim();
    if (!rawUrl) return;
    const normalizedUrl = /^[a-z]+:\/\//i.test(rawUrl)
      ? rawUrl
      : `https://${rawUrl}`;
    const editingItem = config?.kind === "http" ? config.editing : null;
    const derivedTitle =
      urlTitle.trim() ||
      normalizedUrl.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0];

    onSaveHttp(
      {
        id: editingItem?.id ?? `web-${Date.now()}`,
        title: derivedTitle,
        url: normalizedUrl,
        accentColor,
      },
      Boolean(editingItem)
    );
    onClose();
  };

  const isEditingHttp = config?.kind === "http" && Boolean(config.editing);

  return (
    <AnimatePresence>
      {config && (
        <motion.div
          key="glossy-add-backdrop"
          data-milk-modal="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 120,
            background: "rgba(8, 10, 20, 0.48)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 10 }}
            transition={SPRING_SPEC}
            onClick={(e) => e.stopPropagation()}
            className="glossy-panel-dark specular-sheen"
            style={{
              width: "min(520px, 94vw)",
              maxHeight: "82vh",
              borderRadius: 26,
              padding: 20,
              display: "flex",
              flexDirection: "column",
              gap: 14,
              overflow: "hidden",
            }}
          >
            {/* Header + Tab Switcher */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Sparkles size={16} />
                <span style={{ fontSize: 15, fontWeight: 700 }}>
                  {isEditingHttp
                    ? "Edit Web Shortcut"
                    : activeTab === "app"
                      ? "Add Application"
                      : "Add Web Shortcut"}
                </span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {!isEditingHttp && (
                  <div
                    style={{
                      display: "flex",
                      padding: 3,
                      borderRadius: 999,
                      background: "rgba(255,255,255,0.08)",
                      border: "1px solid rgba(255,255,255,0.16)",
                    }}
                  >
                    {(
                      [
                        { id: "app", label: "App (.exe)", icon: <AppWindow size={12} /> },
                        { id: "http", label: "Web URL", icon: <Globe size={12} /> },
                      ] as const
                    ).map((t) => {
                      const active = activeTab === t.id;
                      return (
                        <button
                          key={t.id}
                          onClick={() => setActiveTab(t.id)}
                          style={{
                            border: "none",
                            background: active ? "#ffffff" : "transparent",
                            color: active ? "#141824" : "rgba(255,255,255,0.82)",
                            borderRadius: 999,
                            padding: "5px 11px",
                            fontSize: 11.5,
                            fontWeight: 650,
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            cursor: "pointer",
                          }}
                        >
                          {t.icon}
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                <button
                  onClick={onClose}
                  aria-label="Close modal"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 999,
                    border: "1px solid rgba(255,255,255,0.22)",
                    background: "rgba(255,255,255,0.1)",
                    color: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {activeTab === "app" ? (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  minHeight: 0,
                  overflow: "hidden",
                }}
              >
                {/* Destination Dock Selector */}
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11, color: "rgba(255,255,255,0.62)", fontWeight: 600 }}>
                    Add to:
                  </span>
                  {ZONE_LABELS.map((z) => {
                    const active = targetZone === z.id;
                    return (
                      <button
                        key={z.id}
                        onClick={() => setTargetZone(z.id)}
                        style={{
                          borderRadius: 999,
                          border: active
                            ? "1px solid rgba(255,255,255,0.75)"
                            : "1px solid rgba(255,255,255,0.18)",
                          background: active
                            ? "rgba(255,255,255,0.24)"
                            : "rgba(255,255,255,0.08)",
                          color: "#ffffff",
                          padding: "4px 10px",
                          fontSize: 11,
                          fontWeight: 620,
                          cursor: "pointer",
                        }}
                      >
                        {z.label}
                      </button>
                    );
                  })}
                </div>

                {/* Browse .exe or Manual Input */}
                <form
                  onSubmit={handleSubmitManualApp}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    padding: 12,
                    borderRadius: 16,
                    background: "rgba(255,255,255,0.07)",
                    border: "1px solid rgba(255,255,255,0.14)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <motion.button
                      type="button"
                      whileHover={{ scale: 1.03 }}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => void handleBrowseExe()}
                      disabled={pickingExe}
                      style={{
                        border: "1px solid rgba(255,255,255,0.34)",
                        background:
                          "linear-gradient(145deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.12) 100%)",
                        color: "#ffffff",
                        borderRadius: 12,
                        padding: "8px 12px",
                        fontSize: 12,
                        fontWeight: 650,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    >
                      <FolderSearch size={14} />
                      <span>{pickingExe ? "Browsing..." : "Pick .exe / .lnk"}</span>
                    </motion.button>

                    <div
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: 10,
                        background: "rgba(255,255,255,0.12)",
                        border: "1px solid rgba(255,255,255,0.2)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <AppGlyph
                        name={appName || "App"}
                        target={appTarget || "app"}
                        iconDataUrl={appIconUrl}
                        size={22}
                      />
                    </div>

                    <input
                      type="text"
                      placeholder="Display name"
                      value={appName}
                      onChange={(e) => setAppName(e.target.value)}
                      style={modalInputStyle}
                    />
                  </div>

                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      type="text"
                      placeholder="Executable path or command (e.g. C:\...\app.exe, notepad.exe)"
                      value={appTarget}
                      onChange={(e) => {
                        setAppTarget(e.target.value);
                        setAppIconUrl(null);
                      }}
                      style={{ ...modalInputStyle, flex: 1 }}
                    />
                    <button type="submit" style={primaryBtnStyle}>
                      <Plus size={14} />
                      <span>Add</span>
                    </button>
                  </div>
                </form>

                {/* Installed Start Menu Applications Picker */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "7px 11px",
                    borderRadius: 12,
                    background: "rgba(0,0,0,0.26)",
                    border: "1px solid rgba(255,255,255,0.16)",
                  }}
                >
                  <Search size={14} opacity={0.65} />
                  <input
                    type="text"
                    placeholder="Search installed Windows apps..."
                    value={appSearch}
                    onChange={(e) => setAppSearch(e.target.value)}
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

                <div
                  className="milk-scroll"
                  style={{
                    flex: 1,
                    minHeight: 150,
                    maxHeight: 240,
                    overflowY: "auto",
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))",
                    gap: 8,
                    paddingRight: 2,
                  }}
                >
                  {loadingApps ? (
                    <div style={{ fontSize: 12, color: "rgba(255,255,255,0.65)", padding: 10 }}>
                      Scanning Start Menu apps...
                    </div>
                  ) : (
                    filteredApps.map((item) => (
                      <motion.button
                        key={item.id}
                        type="button"
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.97 }}
                        onClick={() => void handlePickInstalled(item)}
                        style={{
                          border: "1px solid rgba(255,255,255,0.16)",
                          background: "rgba(255,255,255,0.09)",
                          color: "#ffffff",
                          borderRadius: 14,
                          padding: "8px 10px",
                          display: "flex",
                          alignItems: "center",
                          gap: 9,
                          textAlign: "left",
                          cursor: "pointer",
                          minWidth: 0,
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
                              color: "rgba(255,255,255,0.55)",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {item.category}
                          </div>
                        </div>
                      </motion.button>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <form
                onSubmit={handleSubmitHttp}
                style={{ display: "flex", flexDirection: "column", gap: 12 }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <label style={labelStyle}>Shortcut Title</label>
                  <input
                    type="text"
                    autoFocus
                    placeholder="e.g. GitHub, Linear, Gmail"
                    value={urlTitle}
                    onChange={(e) => setUrlTitle(e.target.value)}
                    style={modalInputStyle}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <label style={labelStyle}>Website URL</label>
                  <input
                    type="text"
                    placeholder="https://example.com"
                    value={urlValue}
                    onChange={(e) => setUrlValue(e.target.value)}
                    style={modalInputStyle}
                  />
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={labelStyle}>Badge Tint</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      {ACCENT_SWATCHES.map((swatch) => (
                        <button
                          key={swatch}
                          type="button"
                          onClick={() => setAccentColor(swatch)}
                          style={{
                            width: 18,
                            height: 18,
                            borderRadius: "50%",
                            border:
                              accentColor === swatch
                                ? "2px solid #ffffff"
                                : "1px solid rgba(255,255,255,0.3)",
                            background: swatch,
                            cursor: "pointer",
                            padding: 0,
                          }}
                        />
                      ))}
                    </div>
                  </div>

                  <button type="submit" style={primaryBtnStyle}>
                    <Plus size={14} />
                    <span>{isEditingHttp ? "Save Changes" : "Add Shortcut"}</span>
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const labelStyle: React.CSSProperties = {
  fontSize: 11.5,
  fontWeight: 620,
  color: "rgba(255,255,255,0.72)",
};

const modalInputStyle: React.CSSProperties = {
  borderRadius: 12,
  border: "1px solid rgba(255,255,255,0.22)",
  background: "rgba(0,0,0,0.26)",
  color: "#ffffff",
  padding: "8px 11px",
  fontSize: 12.5,
  outline: "none",
  minWidth: 0,
};

const primaryBtnStyle: React.CSSProperties = {
  borderRadius: 12,
  border: "none",
  background: "#ffffff",
  color: "#141824",
  padding: "8px 14px",
  fontSize: 12.5,
  fontWeight: 700,
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  gap: 5,
  flexShrink: 0,
};
