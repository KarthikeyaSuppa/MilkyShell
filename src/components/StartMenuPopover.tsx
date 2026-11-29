import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Check, FolderSearch, Pin, Search, X } from "lucide-react";
import {
  extractExeIcon,
  launchTarget,
  listInstalledApps,
  pickApplicationFile,
} from "../lib/tauri";
import { DockAppItem, InstalledAppInfo } from "../types/shell";
import { AppGlyph } from "./AppGlyph";

interface StartMenuPopoverProps {
  pinnedApps: DockAppItem[];
  onClose: () => void;
  onTogglePinApp: (app: {
    name: string;
    target: string;
    iconDataUrl: string | null;
  }) => void;
  onLayoutSync: () => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

export function StartMenuPopover({
  pinnedApps,
  onClose,
  onTogglePinApp,
  onLayoutSync,
}: StartMenuPopoverProps) {
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [pickingExe, setPickingExe] = useState(false);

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
    return () => {
      cancelled = true;
    };
  }, [onLayoutSync]);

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

  return (
    <motion.div
      initial={{ opacity: 0, y: 14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.96 }}
      transition={SPRING_SPEC}
      onAnimationComplete={onLayoutSync}
      className="glossy-panel-dark specular-sheen"
      style={{
        pointerEvents: "auto",
        width: "min(520px, 92vw)",
        maxHeight: "56vh",
        borderRadius: 24,
        padding: 16,
        display: "flex",
        flexDirection: "column",
        gap: 11,
        overflow: "hidden",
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
        <span style={{ fontSize: 14, fontWeight: 700 }}>Start Menu</span>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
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

          <button
            onClick={onClose}
            aria-label="Close Start Menu"
            style={{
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
            }}
          >
            <X size={13} />
          </button>
        </div>
      </div>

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
          placeholder="Search Windows apps..."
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
                background: active
                  ? "#ffffff"
                  : "rgba(255,255,255,0.08)",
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
          minHeight: 160,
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
                      item.iconDataUrl ?? (await extractExeIcon(item.target));
                    onTogglePinApp({
                      name: item.name,
                      target: item.target,
                      iconDataUrl: icon,
                    });
                  }}
                  title={pinned ? "Unpin from bottom dock" : "Pin to bottom dock"}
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

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 10.5,
          color: "rgba(255,255,255,0.54)",
        }}
      >
        <span>Right-click any dock icon to Pin/Unpin or Close</span>
        <span>
          <code>Ctrl+Alt+R</code> reload • <code>Ctrl+Alt+Q</code> exit
        </span>
      </div>
    </motion.div>
  );
}
