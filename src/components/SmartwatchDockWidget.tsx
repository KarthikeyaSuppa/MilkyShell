import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  FolderGit2,
  Globe,
  History,
  LayoutGrid,
  OctagonX,
  Plus,
  ShieldAlert,
  ShieldOff,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from "lucide-react";
import { getGlassPanelStyle } from "../lib/glassStyle";
import {
  deleteCustomWidget,
  deleteSpaceDock,
  generateWidgetHtml,
  getOfflineWidgetStarter,
  launchTarget,
  listCustomWidgets,
  listSpaceDocks,
  rollbackCustomWidget,
  saveCustomWidget,
  updateCustomWidgetFlags,
  upsertSpaceDock,
  widgetStorageGetAll,
  widgetStorageSet,
} from "../lib/tauri";
import {
  AssistantConfig,
  CrashBootStatus,
  CustomWidgetRecord,
  FullscreenGuardEvent,
  SpaceDockWorkspace,
} from "../types/shell";

type DockTab = "widgets" | "spaces";

interface SmartwatchDockWidgetProps {
  config: AssistantConfig;
  bgOpacity: number;
  isSelectedForTransparency: boolean;
  fullscreenGuard: FullscreenGuardEvent;
  crashStatus: CrashBootStatus | null;
  onSelectForTransparency: () => void;
  onExitSafeMode: () => Promise<void>;
}

/**
 * Packs widgets cleanly into horizontal pages where each page holds up to
 * 2 width units: `[1x square | empty]`, `[1x square | 1x square]`, or `[2x wide rectangle]`.
 */
function packDogPages(widgets: CustomWidgetRecord[]): CustomWidgetRecord[][] {
  const pages: CustomWidgetRecord[][] = [];
  let curPage: CustomWidgetRecord[] = [];
  let curUnits = 0;

  for (const w of widgets) {
    const span = w.slotSpan === 2 ? 2 : 1;
    if (curUnits + span > 2 && curPage.length > 0) {
      pages.push(curPage);
      curPage = [];
      curUnits = 0;
    }
    curPage.push(w);
    curUnits += span;
    if (curUnits >= 2) {
      pages.push(curPage);
      curPage = [];
      curUnits = 0;
    }
  }
  if (curPage.length > 0) {
    pages.push(curPage);
  }
  return pages;
}

function hasValidWidgetHtml(rawHtml: string): boolean {
  const lower = rawHtml.trim().toLowerCase();
  if (!lower) return false;
  return ["<!doctype", "<html", "<body", "<div", "<svg", "<canvas", "<main", "<section", "<style", "<script"].some(
    (tag) => lower.includes(tag)
  );
}

/**
 * Sandboxes user/AI vibe-coded HTML strictly inside `<iframe sandbox="allow-scripts">`
 * (NO allow-same-origin, NO window.__TAURI__) and injects strict CSP meta tags so
 * `connect-src 'none'` holds unless both per-widget internet toggle is ON AND
 * Fullscreen Guard is inactive.
 */
function buildSandboxedSrcDoc(
  widgetId: string,
  rawHtml: string,
  allowNetwork: boolean,
  initialStorage: Record<string, unknown>
): string {
  const connectPolicy = allowNetwork ? "https: http:" : "'none'";
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https:; font-src data: https:; connect-src ${connectPolicy};">`;
  const viewportCss = `<style data-milk-base="true">html,body{width:100%;height:100%;margin:0;box-sizing:border-box;overflow:auto;background:transparent;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;}*,*::before,*::after{box-sizing:border-box;}</style>`;
  const diodeScript = `<script>
(function(){
  const __WID = ${JSON.stringify(widgetId)};
  let __store = ${JSON.stringify(initialStorage)};
  if (!__store || typeof __store !== "object") __store = {};
  const __listeners = [];
  window.__MILKY_STORAGE = __store;
  function __persist(key, val) {
    const k = String(key || "state");
    __store[k] = val;
    window.__MILKY_STORAGE = __store;
    try {
      window.parent.postMessage({ type: "milk-widget-save", key: k, value: val }, "*");
    } catch (_) {}
  }
  window.MilkyWidget = {
    load: function(key, fallback) {
      const k = String(key || "state");
      if (Object.prototype.hasOwnProperty.call(__store, k)) return __store[k];
      return fallback;
    },
    save: function(value, key) {
      __persist(key || "state", value);
    },
    onUpdate: function(cb) {
      if (typeof cb === "function") __listeners.push(cb);
    }
  };
  // Safe in-memory polyfill so LLM code calling localStorage/sessionStorage inside null-origin iframe never crashes
  const __lsShim = {
    getItem: function(k) {
      const key = String(k);
      if (Object.prototype.hasOwnProperty.call(__store, key)) {
        const v = __store[key];
        return typeof v === "string" ? v : JSON.stringify(v);
      }
      if (__store.state && typeof __store.state === "object" && Object.prototype.hasOwnProperty.call(__store.state, key)) {
        const v = __store.state[key];
        return typeof v === "string" ? v : JSON.stringify(v);
      }
      return null;
    },
    setItem: function(k, val) {
      let parsed = val;
      try { parsed = JSON.parse(String(val)); } catch (_) { parsed = String(val); }
      __persist(String(k), parsed);
    },
    removeItem: function(k) {
      delete __store[String(k)];
      __persist(String(k), null);
    },
    clear: function() {
      __store = {};
      __persist("state", {});
    },
    key: function(i) { return Object.keys(__store)[i] || null; },
    get length() { return Object.keys(__store).length; }
  };
  try { Object.defineProperty(window, "localStorage", { value: __lsShim, configurable: true }); } catch (_) {}
  try { Object.defineProperty(window, "sessionStorage", { value: __lsShim, configurable: true }); } catch (_) {}
  window.addEventListener("message", function(ev){
    if (ev && ev.data && ev.data.type === "milk-widget-storage" && (!ev.data.widgetId || ev.data.widgetId === __WID)) {
      const next = ev.data.storage || {};
      __store = Object.assign({}, __store, next);
      window.__MILKY_STORAGE = __store;
      const payload = Object.prototype.hasOwnProperty.call(__store, "state") ? __store.state : __store;
      for (let i = 0; i < __listeners.length; i++) {
        try { __listeners[i](payload, __store); } catch (_) {}
      }
    }
  });
})();
</script>`;

  let html = rawHtml || "<div style='color:#fff;font-family:sans-serif;padding:12px'>Empty Widget</div>";
  if (!hasValidWidgetHtml(html)) {
    const escaped = html
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    html = `<div style="padding:10px;display:flex;flex-direction:column;gap:6px;font-size:11px;line-height:1.35;color:#fca5a5"><strong style="color:#fde68a">Text response (not valid HTML code)</strong><div style="color:rgba(255,255,255,0.75);font-family:monospace;white-space:pre-wrap;overflow:auto">${escaped}</div></div>`;
  }
  const headInject = `${cspMeta}\n${viewportCss}\n${diodeScript}`;
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>\n${headInject}`);
  } else if (/<html[^>]*>/i.test(html)) {
    html = html.replace(/<html([^>]*)>/i, `<html$1><head>${headInject}</head>`);
  } else {
    html = `<!doctype html><html><head>${headInject}</head><body>${html}</body></html>`;
  }
  return html;
}

export function SmartwatchDockWidget({
  config,
  bgOpacity,
  isSelectedForTransparency,
  fullscreenGuard,
  crashStatus,
  onSelectForTransparency,
  onExitSafeMode,
}: SmartwatchDockWidgetProps) {
  const [tab, setTab] = useState<DockTab>("widgets");
  const [pageIdx, setPageIdx] = useState(0);
  const [widgets, setWidgets] = useState<CustomWidgetRecord[]>([]);
  const [storageMap, setStorageMap] = useState<Record<string, Record<string, unknown>>>({});
  const [killNonce, setKillNonce] = useState<Record<string, number>>({});

  // Vibe-Coder & Yellow Modal Confirmation state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingWidgetId, setEditingWidgetId] = useState<string | null>(null);
  const [editingExistingHtml, setEditingExistingHtml] = useState<string | undefined>(undefined);
  const [promptTitle, setPromptTitle] = useState("");
  const [promptBody, setPromptBody] = useState("");
  const [promptSpan, setPromptSpan] = useState<1 | 2>(1);
  const [templateHint, setTemplateHint] = useState<
    "auto" | "hydration" | "timer" | "counter" | "nothing-grid" | "blank"
  >("auto");
  const [generating, setGenerating] = useState(false);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [pendingSave, setPendingSave] = useState<{
    id: string;
    title: string;
    prompt: string;
    htmlCode: string;
    slotSpan: 1 | 2;
    redactedCount: number;
    modelUsed: string;
  } | null>(null);

  // Space Dock state
  const [spaces, setSpaces] = useState<SpaceDockWorkspace[]>([]);
  const [newSpaceName, setNewSpaceName] = useState("");
  const [newSpaceUrl, setNewSpaceUrl] = useState("");

  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const storageMapRef = useRef<Record<string, Record<string, unknown>>>({});
  storageMapRef.current = storageMap;
  const srcDocCacheRef = useRef<Record<string, { sig: string; doc: string }>>({});
  const wheelLockUntilRef = useRef<number>(0);
  const swipeStartXRef = useRef<number | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [wList, sMap, spList] = await Promise.all([
        listCustomWidgets(),
        widgetStorageGetAll(),
        listSpaceDocks(),
      ]);
      setWidgets(wList);
      setStorageMap(sMap);
      setSpaces(spList);
    } catch {
      // Ignore transient startup DB errors
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // One-Way Data Diode postMessage listener from sandboxed null-origin iframes
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data || typeof data !== "object") return;
      if (data.type !== "milk-widget-save") return;

      // Resolve which mounted iframe sent this message cleanly by source reference
      let matchedWidgetId: string | null = null;
      for (const [wid, frame] of Object.entries(iframeRefs.current)) {
        if (frame && frame.contentWindow === ev.source) {
          matchedWidgetId = wid;
          break;
        }
      }
      if (!matchedWidgetId) return;

      const key = String(data.key || "state").slice(0, 64);
      const val = data.value ?? {};
      void widgetStorageSet(matchedWidgetId, key, val).then(() => {
        setStorageMap((prev) => ({
          ...prev,
          [matchedWidgetId!]: {
            ...(prev[matchedWidgetId!] ?? {}),
            [key]: val,
          },
        }));
      });
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const enabledWidgets = useMemo(() => {
    if (crashStatus?.safeLayoutMode) return [];
    return widgets.filter((w) => w.isEnabled);
  }, [widgets, crashStatus?.safeLayoutMode]);

  const pages = useMemo(() => packDogPages(enabledWidgets), [enabledWidgets]);
  const totalPages = Math.max(1, pages.length);
  const clampedPage = Math.min(pageIdx, totalPages - 1);
  const visibleWidgets = useMemo(
    () => pages[clampedPage] ?? [],
    [pages, clampedPage]
  );

  // Global PgUp / PgDn horizontal swipe navigation when no text field is focused
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (tab !== "widgets" || totalPages <= 1) return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.isContentEditable)
      ) {
        return;
      }
      if (e.key === "PageDown") {
        e.preventDefault();
        setPageIdx((p) => (p + 1) % totalPages);
      } else if (e.key === "PageUp") {
        e.preventDefault();
        setPageIdx((p) => (p - 1 + totalPages) % totalPages);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, totalPages]);

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (!promptBody.trim()) return;
    setGenerating(true);
    setBuilderError(null);
    try {
      const res = await generateWidgetHtml(
        config,
        promptBody.trim(),
        editingExistingHtml,
        promptSpan,
        templateHint
      );
      if (!hasValidWidgetHtml(res.htmlCode)) {
        setBuilderError(
          `Model (${res.modelUsed}) returned explanation text instead of HTML widget code. Pick a coding model (Gemini Flash, OpenRouter :free, openai/gpt-oss-120b, qwen/qwen3.8-27b) in Settings -> Resources.`
        );
        return;
      }
      const title =
        promptTitle.trim() || promptBody.trim().split(/\s+/).slice(0, 3).join(" ");
      setPendingSave({
        id: editingWidgetId ?? `sw-${Date.now()}`,
        title,
        prompt: promptBody.trim(),
        htmlCode: res.htmlCode,
        slotSpan: promptSpan,
        redactedCount: res.redactedSecretsCount,
        modelUsed: res.usedFallbackLocal
          ? `${res.modelUsed} (Local Fallback)`
          : res.modelUsed,
      });
      setBuilderOpen(false);
      setEditingWidgetId(null);
      setEditingExistingHtml(undefined);
    } catch (err) {
      setBuilderError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleUseOfflineStarter = async () => {
    const prompt = promptBody.trim() || promptTitle.trim() || "hydration tracker";
    setGenerating(true);
    setBuilderError(null);
    try {
      const res = await getOfflineWidgetStarter(prompt, templateHint);
      const title =
        promptTitle.trim() || promptBody.trim().split(/\s+/).slice(0, 3).join(" ") || "Tracker";
      setPendingSave({
        id: editingWidgetId ?? `sw-${Date.now()}`,
        title,
        prompt,
        htmlCode: res.htmlCode,
        slotSpan: promptSpan,
        redactedCount: res.redactedSecretsCount,
        modelUsed: `${res.modelUsed} (Offline Verified Starter)`,
      });
      setBuilderOpen(false);
      setEditingWidgetId(null);
      setEditingExistingHtml(undefined);
    } catch (err) {
      setBuilderError(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  };

  const confirmSaveWidget = async () => {
    if (!pendingSave) return;
    const updated = await saveCustomWidget({
      id: pendingSave.id,
      title: pendingSave.title,
      htmlCode: pendingSave.htmlCode,
      prompt: pendingSave.prompt,
      slotSpan: pendingSave.slotSpan,
      allowInternet: false, // Default CSP connect-src 'none'
    });
    setWidgets(updated);
    setPendingSave(null);
    setPromptTitle("");
    setPromptBody("");
    setPageIdx(Math.max(0, packDogPages(updated.filter((w) => w.isEnabled)).length - 1));
  };

  const handleAddSpace = async (e: FormEvent) => {
    e.preventDefault();
    const name = newSpaceName.trim();
    let url = newSpaceUrl.trim();
    if (!name || !url) return;
    if (!url.startsWith("http://") && !url.startsWith("https://")) {
      url = `https://${url}`;
    }
    const existing = spaces.find(
      (s) => s.name.toLowerCase() === name.toLowerCase()
    );
    const payload: SpaceDockWorkspace = existing
      ? {
          ...existing,
          sites: [
            ...existing.sites,
            { id: `site-${Date.now()}`, title: new URL(url).hostname, url },
          ],
          updatedAt: Date.now(),
        }
      : {
          id: `space-${Date.now()}`,
          sortOrder: spaces.length,
          name,
          sites: [{ id: `site-${Date.now()}`, title: new URL(url).hostname, url }],
          focusMinutes: 25,
          updatedAt: Date.now(),
        };
    const next = await upsertSpaceDock(payload);
    setSpaces(next);
    setNewSpaceUrl("");
  };

  return (
    <div
      data-milk-widget="smartwatch-dock"
      tabIndex={0}
      onPointerDownCapture={onSelectForTransparency}
      className="glossy-panel specular-sheen"
      style={{
        ...getGlassPanelStyle(bgOpacity, "light", isSelectedForTransparency),
        borderRadius: "clamp(18px, 2vh, 24px)",
        padding: "clamp(9px, 1.1vh, 13px)",
        display: "flex",
        flexDirection: "column",
        gap: "clamp(6px, 0.8vh, 9px)",
        flex: 1,
        minHeight: "clamp(190px, 24vh, 260px)",
        outline: "none",
      }}
    >
      {/* Header Row: DOG + Deck/Spaces */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <LayoutGrid size={14} color="#60cdff" />
          <span style={{ fontSize: 13, fontWeight: 800, letterSpacing: "0.06em" }}>
            DOG
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          {(
            [
              { id: "widgets", icon: <Sparkles size={11} />, label: "Deck" },
              { id: "spaces", icon: <FolderGit2 size={11} />, label: "Spaces" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              style={{
                border:
                  tab === item.id
                    ? "1px solid rgba(96, 205, 255, 0.72)"
                    : "1px solid rgba(255,255,255,0.18)",
                background:
                  tab === item.id
                    ? "rgba(76, 194, 255, 0.28)"
                    : "rgba(255,255,255,0.08)",
                color: "#ffffff",
                borderRadius: 999,
                padding: "3px 9px",
                fontSize: 10,
                fontWeight: 650,
                display: "flex",
                alignItems: "center",
                gap: 4,
                cursor: "pointer",
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Crash-Loop Safe Layout Banner */}
      {crashStatus?.safeLayoutMode && (
        <div
          style={{
            borderRadius: 12,
            padding: "8px 10px",
            background: "rgba(245, 158, 11, 0.2)",
            border: "1px solid rgba(251, 191, 36, 0.5)",
            fontSize: 10.5,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <span>Safe Layout Mode: DOG custom widgets paused after startup crashes.</span>
          <button onClick={() => void onExitSafeMode()} style={miniPillBtn}>
            Restore
          </button>
        </div>
      )}

      {/* TAB 1: Vibe-Coded Sandboxed DOG Cards (Square 1x / Wide 2x + 4-way Scroll/Swipe + PgUp/PgDn) */}
      {tab === "widgets" && (
        <div
          onWheel={(e) => {
            const now = Date.now();
            if (now < wheelLockUntilRef.current) return;
            const horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
            const d = e.shiftKey ? e.deltaY : e.deltaX;
            if (horiz && Math.abs(d) > 18 && totalPages > 1) {
              wheelLockUntilRef.current = now + 260;
              setPageIdx((p) => (p + (d > 0 ? 1 : -1) + totalPages) % totalPages);
            }
          }}
          onPointerDown={(e) => {
            swipeStartXRef.current = e.clientX;
          }}
          onPointerUp={(e) => {
            if (swipeStartXRef.current === null || totalPages <= 1) return;
            const dx = e.clientX - swipeStartXRef.current;
            swipeStartXRef.current = null;
            if (Math.abs(dx) > 48) {
              setPageIdx((p) => (p + (dx < 0 ? 1 : -1) + totalPages) % totalPages);
            }
          }}
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {/* Controls Strip: Horizontal Page Switcher + Vibe-Code */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                onClick={() =>
                  setPageIdx((p) => (p - 1 + totalPages) % totalPages)
                }
                disabled={totalPages <= 1}
                style={iconCircleBtn}
                title="Previous page (PgUp / Swipe Left)"
              >
                <ChevronLeft size={12} />
              </button>
              <span style={{ fontSize: 10, color: "rgba(255,255,255,0.72)", fontFamily: "var(--font-mono)" }}>
                {enabledWidgets.length === 0 ? "0/0" : `${clampedPage + 1}/${totalPages}`}
              </span>
              <button
                onClick={() => setPageIdx((p) => (p + 1) % totalPages)}
                disabled={totalPages <= 1}
                style={iconCircleBtn}
                title="Next page (PgDn / Swipe Right)"
              >
                <ChevronRight size={12} />
              </button>
              <span style={{ fontSize: 9.5, color: "rgba(255,255,255,0.48)", marginLeft: 3 }}>
                PgUp/PgDn · 4-way
              </span>
            </div>

            <button
              onClick={() => {
                setEditingWidgetId(null);
                setEditingExistingHtml(undefined);
                setPromptTitle("");
                setPromptBody("");
                setBuilderOpen((v) => !v);
              }}
              style={{
                ...miniPillBtn,
                background: "rgba(94, 124, 255, 0.38)",
                borderColor: "rgba(165, 180, 252, 0.6)",
              }}
            >
              <Plus size={11} />
              <span>Vibe-Code</span>
            </button>
          </div>

          {/* Yellow Safety Confirmation Modal for Generated Widget */}
          {pendingSave && (
            <div
              style={{
                borderRadius: 14,
                padding: 10,
                background: "rgba(245, 158, 11, 0.16)",
                border: "1px solid rgba(251, 191, 36, 0.55)",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 700, color: "#fde68a" }}>
                <ShieldAlert size={13} />
                <span>Confirm New Sandboxed Widget ({pendingSave.modelUsed})</span>
              </div>
              <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.8)" }}>
                Save &ldquo;{pendingSave.title}&rdquo; into isolated <code>custom_widgets/</code>? Network is disabled by default (`connect-src &apos;none&apos;`).
                {pendingSave.redactedCount > 0 &&
                  ` (${pendingSave.redactedCount} secret pattern(s) scrubbed before Groq!)`}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  onClick={() => void confirmSaveWidget()}
                  style={{
                    ...miniPillBtn,
                    background: "rgba(34, 197, 94, 0.35)",
                    borderColor: "rgba(74, 222, 128, 0.65)",
                  }}
                >
                  Save &amp; Mount
                </button>
                <button onClick={() => setPendingSave(null)} style={miniPillBtn}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Prompt Creator Form */}
          {builderOpen ? (
            <form
              onSubmit={(e) => void handleGenerate(e)}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 7,
                padding: 9,
                borderRadius: 14,
                background: "rgba(0,0,0,0.28)",
                border: "1px solid rgba(255,255,255,0.16)",
              }}
            >
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <input
                  type="text"
                  value={promptTitle}
                  onChange={(e) => setPromptTitle(e.target.value)}
                  placeholder="Widget title (optional)"
                  style={{ ...darkInputStyle, flex: 1, minWidth: 110 }}
                />
                <select
                  value={promptSpan}
                  onChange={(e) => setPromptSpan(Number(e.target.value) as 1 | 2)}
                  style={darkInputStyle}
                >
                  <option value={1}>Square (1x)</option>
                  <option value={2}>Wide (2x)</option>
                </select>
                <select
                  value={templateHint}
                  onChange={(e) =>
                    setTemplateHint(
                      e.target.value as
                        | "auto"
                        | "hydration"
                        | "timer"
                        | "counter"
                        | "nothing-grid"
                        | "blank"
                    )
                  }
                  title="RAG Coding Template Guide"
                  style={darkInputStyle}
                >
                  <option value="auto">Template: Auto (RAG)</option>
                  <option value="hydration">Starter: Water Bottle</option>
                  <option value="timer">Starter: Focus Timer</option>
                  <option value="counter">Starter: Nothing Counter</option>
                  <option value="blank">Raw Prompt (No Starter)</option>
                </select>
              </div>
              {editingWidgetId && (
                <div style={{ fontSize: 10, color: "#93c5fd" }}>
                  Refining existing widget (&ldquo;{promptTitle}&rdquo;) cleanly into the Rollback Vault.
                </div>
              )}
              <textarea
                rows={2}
                value={promptBody}
                onChange={(e) => setPromptBody(e.target.value)}
                placeholder="Describe what to build or fix (e.g. Move % to left, wire +100ml click cleanly)..."
                style={{ ...darkInputStyle, resize: "none" }}
              />
              {builderError && (
                <div style={{ fontSize: 10.5, color: "#fca5a5" }}>{builderError}</div>
              )}
              <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
                {builderError && (
                  <button
                    type="button"
                    disabled={generating}
                    onClick={handleUseOfflineStarter}
                    style={{
                      ...miniPillBtn,
                      background: "rgba(52, 211, 153, 0.22)",
                      borderColor: "rgba(110, 231, 183, 0.45)",
                      color: "#a7f3d0",
                    }}
                  >
                    Use Offline Starter
                  </button>
                )}
                <button type="button" onClick={() => setBuilderOpen(false)} style={miniPillBtn}>
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={generating}
                  style={{
                    ...miniPillBtn,
                    background: "rgba(76, 194, 255, 0.35)",
                    borderColor: "rgba(96, 205, 255, 0.65)",
                  }}
                >
                  <Sparkles size={10} />
                  <span>{generating ? "Generating..." : "Generate Safely"}</span>
                </button>
              </div>
            </form>
          ) : visibleWidgets.length === 0 ? (
            <div
              style={{
                flex: 1,
                borderRadius: 16,
                border: "1px dashed rgba(255,255,255,0.2)",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                padding: 14,
                textAlign: "center",
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 680, color: "rgba(255,255,255,0.86)" }}>
                DOG Sandbox Ready
              </div>
              <div style={{ fontSize: 10, color: "rgba(255,255,255,0.58)", lineHeight: 1.35 }}>
                Add Square (1x left/pair) or Wide Rectangle (2x) micro-apps inside isolated <code>&lt;iframe sandbox=&quot;allow-scripts&quot;&gt;</code> cards with 3-version Rollback Vault.
              </div>
            </div>
          ) : (
            /* 2-Column Adaptive DOG Grid: 1x renders Square (left + empty right / two squares), 2x renders Full Horizontal Rectangle */
            <div
              className="milk-scroll"
              style={{
                flex: 1,
                minHeight: 140,
                overflowY: "auto",
                overflowX: "auto",
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 8,
                alignContent: "start",
              }}
            >
              {visibleWidgets.map((w) => {
                const netAllowed =
                  w.allowInternet && !fullscreenGuard.isExclusiveFullscreen;
                const nonce = killNonce[w.id] ?? 0;
                const sig = `${w.id}:${w.activeVersion}:${netAllowed}:${nonce}:${w.htmlCode}`;
                let cached = srcDocCacheRef.current[w.id];
                if (!cached || cached.sig !== sig) {
                  cached = {
                    sig,
                    doc: buildSandboxedSrcDoc(
                      w.id,
                      w.htmlCode,
                      netAllowed,
                      storageMapRef.current[w.id] ?? {}
                    ),
                  };
                  srcDocCacheRef.current[w.id] = cached;
                }
                const doc = cached.doc;
                const isWide = w.slotSpan === 2;

                return (
                  <div
                    key={`${w.id}-${nonce}`}
                    style={{
                      gridColumn: isWide ? "1 / -1" : "span 1",
                      aspectRatio: isWide ? undefined : "1 / 1",
                      minHeight: isWide
                        ? "clamp(132px, 16.5vh, 175px)"
                        : "clamp(124px, 15vh, 165px)",
                      display: "flex",
                      flexDirection: "column",
                      borderRadius: 14,
                      overflow: "hidden",
                      border: "1px solid rgba(255,255,255,0.18)",
                      background: "rgba(8, 12, 22, 0.72)",
                    }}
                  >
                    {/* External Parent Watchdog Bar (completely outside the untrusted iframe) */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "4px 7px",
                        background: "rgba(255,255,255,0.06)",
                        borderBottom: "1px solid rgba(255,255,255,0.1)",
                        gap: 4,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 680,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {w.title} <span style={{ opacity: 0.55 }}>v{w.activeVersion}</span>
                      </span>

                      <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                        <button
                          onClick={() => {
                            setEditingWidgetId(w.id);
                            setEditingExistingHtml(w.htmlCode);
                            setPromptTitle(w.title);
                            setPromptSpan(isWide ? 2 : 1);
                            setPromptBody(
                              w.versions.find((v) => v.version === w.activeVersion)?.prompt || ""
                            );
                            setBuilderError(null);
                            setBuilderOpen(true);
                          }}
                          title="Refine / fix this widget with AI"
                          style={{ ...tinyIconBtn, color: "#a5b4fc" }}
                        >
                          <Wand2 size={10} />
                        </button>

                        <button
                          onClick={async () => {
                            const updated = await updateCustomWidgetFlags({
                              id: w.id,
                              slotSpan: isWide ? 1 : 2,
                            });
                            setWidgets(updated);
                          }}
                          title={isWide ? "Switch to Square (1x)" : "Switch to Full Rectangle (2x)"}
                          style={tinyIconBtn}
                        >
                          {isWide ? <Square size={9.5} /> : <Columns2 size={9.5} />}
                        </button>

                        <button
                          onClick={async () => {
                            const updated = await updateCustomWidgetFlags({
                              id: w.id,
                              allowInternet: !w.allowInternet,
                            });
                            setWidgets(updated);
                          }}
                          title={
                            netAllowed
                              ? "Internet ON (click to isolate connect-src 'none')"
                              : "Isolated connect-src 'none' (click to allow public internet)"
                          }
                          style={{
                            ...tinyIconBtn,
                            color: netAllowed ? "#38bdf8" : "#94a3b8",
                          }}
                        >
                          {netAllowed ? <Globe size={10} /> : <ShieldOff size={10} />}
                        </button>

                        {w.versions.length > 1 && (
                          <button
                            onClick={async () => {
                              try {
                                const updated = await rollbackCustomWidget(w.id);
                                setWidgets(updated);
                              } catch {
                                // Already at oldest version in 3-version vault
                              }
                            }}
                            title="Undo to previous version (3-Version Rollback Vault)"
                            style={tinyIconBtn}
                          >
                            <History size={10} />
                          </button>
                        )}

                        <button
                          onClick={() =>
                            setKillNonce((prev) => ({
                              ...prev,
                              [w.id]: (prev[w.id] ?? 0) + 1,
                            }))
                          }
                          title="Kill / Reset frozen widget iframe"
                          style={{ ...tinyIconBtn, color: "#fbbf24" }}
                        >
                          <OctagonX size={10} />
                        </button>

                        <button
                          onClick={async () => {
                            const updated = await deleteCustomWidget(w.id);
                            setWidgets(updated);
                          }}
                          title="Delete widget"
                          style={{ ...tinyIconBtn, color: "#fca5a5" }}
                        >
                          <Trash2 size={10} />
                        </button>
                      </div>
                    </div>

                    <iframe
                      ref={(el) => {
                        iframeRefs.current[w.id] = el;
                      }}
                      title={w.title}
                      sandbox="allow-scripts"
                      srcDoc={doc}
                      onLoad={(e) => {
                        const win = e.currentTarget.contentWindow;
                        if (win) {
                          win.postMessage(
                            {
                              type: "milk-widget-storage",
                              widgetId: w.id,
                              storage: storageMapRef.current[w.id] ?? {},
                            },
                            "*"
                          );
                        }
                      }}
                      style={{
                        flex: 1,
                        width: "100%",
                        minHeight: 96,
                        border: "none",
                        background: "transparent",
                      }}
                    />
                  </div>
                );
              })}

              {/* Empty Right Square Slot when only one 1x Square widget is on this page */}
              {visibleWidgets.length === 1 && visibleWidgets[0].slotSpan !== 2 && (
                <button
                  type="button"
                  onClick={() => {
                    setPromptSpan(1);
                    setBuilderOpen(true);
                  }}
                  title="Add a second Square widget in the right slot"
                  style={{
                    gridColumn: "span 1",
                    aspectRatio: "1 / 1",
                    minHeight: 138,
                    borderRadius: 14,
                    border: "1px dashed rgba(255,255,255,0.18)",
                    background: "rgba(255,255,255,0.03)",
                    color: "rgba(255,255,255,0.5)",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                    fontSize: 10,
                    cursor: "pointer",
                  }}
                >
                  <Plus size={14} opacity={0.65} />
                  <span>Empty Square</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Space Dock Workspaces */}
      {tab === "spaces" && (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            gap: 7,
          }}
        >
          <div
            className="milk-scroll"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            {spaces.map((sp) => (
              <div
                key={sp.id}
                style={{
                  borderRadius: 12,
                  padding: "7px 9px",
                  background: "rgba(255,255,255,0.08)",
                  border: "1px solid rgba(255,255,255,0.14)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                }}
              >
                <button
                  onClick={() => {
                    for (const s of sp.sites) {
                      void launchTarget(s.url);
                    }
                  }}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    border: "none",
                    background: "transparent",
                    color: "#ffffff",
                    textAlign: "left",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  <div style={{ fontSize: 11.5, fontWeight: 680 }}>{sp.name}</div>
                  <div
                    style={{
                      fontSize: 9.5,
                      color: "rgba(255,255,255,0.62)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {sp.sites.length} site(s): {sp.sites.map((x) => x.title).join(", ")} · {sp.focusMinutes}m
                  </div>
                </button>

                <button
                  onClick={async () => {
                    const updated = await deleteSpaceDock(sp.id);
                    setSpaces(updated);
                  }}
                  style={{ ...tinyIconBtn, color: "#fca5a5" }}
                  title="Remove workspace"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
          </div>

          <form
            onSubmit={(e) => void handleAddSpace(e)}
            style={{ display: "flex", gap: 5 }}
          >
            <input
              type="text"
              value={newSpaceName}
              onChange={(e) => setNewSpaceName(e.target.value)}
              placeholder="Space name"
              style={{ ...darkInputStyle, width: 92 }}
            />
            <input
              type="text"
              value={newSpaceUrl}
              onChange={(e) => setNewSpaceUrl(e.target.value)}
              placeholder="https://site.com"
              style={{ ...darkInputStyle, flex: 1 }}
            />
            <button type="submit" style={miniPillBtn} title="Add site to workspace">
              <Plus size={11} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

const miniPillBtn: React.CSSProperties = {
  border: "1px solid rgba(255,255,255,0.22)",
  background: "rgba(255,255,255,0.11)",
  color: "#ffffff",
  borderRadius: 999,
  padding: "4px 8px",
  fontSize: 10,
  fontWeight: 650,
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  cursor: "pointer",
};

const iconCircleBtn: React.CSSProperties = {
  width: 22,
  height: 22,
  borderRadius: 999,
  border: "1px solid rgba(255,255,255,0.18)",
  background: "rgba(255,255,255,0.08)",
  color: "#ffffff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};

const tinyIconBtn: React.CSSProperties = {
  width: 20,
  height: 20,
  borderRadius: 6,
  border: "none",
  background: "rgba(255,255,255,0.08)",
  color: "#ffffff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};

const darkInputStyle: React.CSSProperties = {
  borderRadius: 9,
  border: "1px solid rgba(255,255,255,0.2)",
  background: "rgba(0,0,0,0.32)",
  color: "#ffffff",
  padding: "5px 8px",
  fontSize: 11,
  outline: "none",
};
