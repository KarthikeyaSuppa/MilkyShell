import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { GripHorizontal, ImagePlus, Pin, PinOff, Plus, X } from "lucide-react";
import { NOTE_COLOR_ORDER, NOTE_THEMES } from "../lib/noteThemes";
import { extractImagesFromClipboardOrFiles } from "../lib/noteImages";
import { clampPopupPosition, getDesktopSafeBounds } from "../lib/autoArrange";
import { StickyNote, StickyNoteColor } from "../types/shell";

interface FloatingStickyNoteProps {
  note: StickyNote;
  onUpdate: (id: string, patch: Partial<StickyNote>) => void;
  onBringToFront: (id: string) => void;
  onDockBack: (id: string) => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

export function FloatingStickyNote({
  note,
  onUpdate,
  onBringToFront,
  onDockBack,
}: FloatingStickyNoteProps) {
  const theme = NOTE_THEMES[note.color] ?? NOTE_THEMES.glass;
  const [isInteracting, setIsInteracting] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu]);
  const startRef = useRef<{
    pointerX: number;
    pointerY: number;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    onBringToFront(note.id);
    setIsInteracting(true);
    startRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      x: note.x,
      y: note.y,
      width: note.width,
      height: note.height,
    };

    const onMove = (ev: PointerEvent) => {
      if (!startRef.current) return;
      const bounds = getDesktopSafeBounds();
      const dx = ev.clientX - startRef.current.pointerX;
      const dy = ev.clientY - startRef.current.pointerY;

      const minX = 16;
      const maxX = Math.max(minX, window.innerWidth - startRef.current.width - 16);
      const minY = bounds.top;
      const maxY = Math.max(
        minY,
        bounds.top + bounds.height - startRef.current.height
      );

      const nextX = Math.min(maxX, Math.max(minX, startRef.current.x + dx));
      const nextY = Math.min(maxY, Math.max(minY, startRef.current.y + dy));
      onUpdate(note.id, { x: Math.round(nextX), y: Math.round(nextY) });
    };

    const onUp = () => {
      setIsInteracting(false);
      startRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onBringToFront(note.id);
    setIsInteracting(true);
    startRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      x: note.x,
      y: note.y,
      width: note.width,
      height: note.height,
    };

    const onMove = (ev: PointerEvent) => {
      if (!startRef.current) return;
      const dx = ev.clientX - startRef.current.pointerX;
      const dy = ev.clientY - startRef.current.pointerY;
      const nextW = Math.min(
        520,
        Math.max(220, startRef.current.width + dx)
      );
      const nextH = Math.min(
        480,
        Math.max(180, startRef.current.height + dy)
      );
      onUpdate(note.id, {
        width: Math.round(nextW),
        height: Math.round(nextH),
      });
    };

    const onUp = () => {
      setIsInteracting(false);
      startRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <motion.div
      data-milk-modal="true"
      layout={false}
      initial={{ opacity: 0, scale: 0.88, left: note.x, top: note.y }}
      animate={{
        opacity: 1,
        scale: 1,
        left: note.x,
        top: note.y,
        width: note.width,
        height: note.height,
      }}
      exit={{ opacity: 0, scale: 0.88 }}
      transition={isInteracting ? { duration: 0 } : SPRING_SPEC}
      onPointerDown={() => onBringToFront(note.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setCtxMenu(clampPopupPosition(e.clientX, e.clientY, 174, 96));
      }}
      className="specular-sheen"
      style={{
        position: "fixed",
        zIndex: 40 + note.zIndex,
        borderRadius: 24,
        background: theme.cardBg,
        border: `1px solid ${theme.border}`,
        backdropFilter: "blur(28px) saturate(185%)",
        WebkitBackdropFilter: "blur(28px) saturate(185%)",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,0.55), 0 26px 52px -12px rgba(8, 12, 24, 0.45)",
        color: theme.text,
        display: "flex",
        flexDirection: "column",
        padding: 14,
        gap: 8,
        overflow: "hidden",
      }}
    >
      {/* Draggable Header */}
      <div
        onPointerDown={startDrag}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          cursor: "grab",
          paddingBottom: 4,
          borderBottom: `1px solid ${
            note.color === "glass"
              ? "rgba(255,255,255,0.18)"
              : "rgba(0,0,0,0.08)"
          }`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <GripHorizontal size={15} color={theme.mutedText} />
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {NOTE_COLOR_ORDER.map((c: StickyNoteColor) => (
              <button
                key={c}
                onClick={() => onUpdate(note.id, { color: c })}
                title={NOTE_THEMES[c].label}
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: "50%",
                  border:
                    note.color === c
                      ? "2px solid rgba(255,255,255,0.95)"
                      : "1px solid rgba(0,0,0,0.22)",
                  background: NOTE_THEMES[c].swatch,
                  cursor: "pointer",
                  padding: 0,
                }}
              />
            ))}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              const files = e.target.files;
              void extractImagesFromClipboardOrFiles(files).then((imgs) => {
                if (imgs.length > 0) {
                  onUpdate(note.id, { images: [...(note.images ?? []), ...imgs] });
                }
              });
              e.target.value = "";
            }}
          />
          {note.isPinned && (
            <span
              title="Pinned note (Right-click note to unpin or insert image)"
              style={{ opacity: 0.65, display: "flex", alignItems: "center" }}
            >
              <Pin size={12} />
            </span>
          )}

          {/* Corner + rotated 45deg to × for docking back into Hub */}
          <motion.button
            whileHover={{ scale: 1.12 }}
            whileTap={{ scale: 0.92 }}
            onClick={() => onDockBack(note.id)}
            title="Dock back into Sticky Notes Hub (Right-click note to insert image or pin)"
            style={{
              width: 26,
              height: 26,
              borderRadius: 999,
              border: "none",
              background: "rgba(0,0,0,0.14)",
              color: theme.text,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <Plus size={14} style={{ transform: "rotate(45deg)" }} />
          </motion.button>
        </div>
      </div>

      {/* Title Input */}
      <input
        type="text"
        value={note.title}
        placeholder="Note title..."
        onChange={(e) => onUpdate(note.id, { title: e.target.value })}
        style={{
          border: "none",
          background: "transparent",
          color: theme.text,
          fontSize: 15,
          fontWeight: 720,
          letterSpacing: "-0.015em",
          outline: "none",
          width: "100%",
          padding: "2px 2px",
        }}
      />

      {/* Unified Note Body Sheet (text + attached images live inside the same sheet) */}
      <div
        className="milk-scroll"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const files = e.dataTransfer?.files;
          if (files && files.length > 0) {
            void extractImagesFromClipboardOrFiles(files).then((imgs) => {
              if (imgs.length > 0) {
                onUpdate(note.id, { images: [...(note.images ?? []), ...imgs] });
              }
            });
          }
        }}
        style={{
          flex: 1,
          minHeight: 76,
          borderRadius: 12,
          background: theme.inputBg,
          padding: "9px 10px",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          overflowY: "auto",
        }}
      >
        <textarea
          className="milk-scroll"
          value={note.content}
          placeholder="Write something (Ctrl+V to paste images)..."
          onChange={(e) => onUpdate(note.id, { content: e.target.value })}
          onPaste={(e) => {
            const files = e.clipboardData?.files;
            if (files && files.length > 0) {
              void extractImagesFromClipboardOrFiles(files).then((imgs) => {
                if (imgs.length > 0) {
                  onUpdate(note.id, { images: [...(note.images ?? []), ...imgs] });
                }
              });
            }
          }}
          style={{
            flex: (note.images?.length ?? 0) > 0 ? "0 0 auto" : 1,
            minHeight: (note.images?.length ?? 0) > 0 ? 48 : 68,
            width: "100%",
            resize: "none",
            border: "none",
            background: "transparent",
            color: theme.text,
            fontSize: 12.5,
            lineHeight: 1.5,
            fontFamily: "inherit",
            padding: 0,
            outline: "none",
          }}
        />

        {(note.images?.length ?? 0) > 0 && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns:
                (note.images?.length ?? 0) === 1
                  ? "minmax(0, 1fr)"
                  : "repeat(auto-fill, minmax(76px, 1fr))",
              gap: 6,
            }}
          >
            {(note.images ?? []).map((src, idx) => (
              <div
                key={`${idx}-${src.slice(0, 24)}`}
                style={{
                  position: "relative",
                  width: "100%",
                  height: (note.images?.length ?? 0) === 1 ? 92 : 62,
                  borderRadius: 9,
                  overflow: "hidden",
                  border: "1px solid rgba(0,0,0,0.12)",
                }}
              >
                <img
                  src={src}
                  alt={`Note attachment ${idx + 1}`}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
                <button
                  type="button"
                  onClick={() =>
                    onUpdate(note.id, {
                      images: (note.images ?? []).filter((_, i) => i !== idx),
                    })
                  }
                  title="Remove image"
                  style={{
                    position: "absolute",
                    top: 3,
                    right: 3,
                    width: 16,
                    height: 16,
                    borderRadius: 999,
                    border: "none",
                    background: "rgba(0,0,0,0.68)",
                    color: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Corner Resize Handle */}
      <div
        onPointerDown={startResize}
        title="Drag to resize"
        style={{
          position: "absolute",
          right: 6,
          bottom: 6,
          width: 16,
          height: 16,
          cursor: "nwse-resize",
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "flex-end",
          opacity: 0.55,
        }}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
          <path
            d="M2 9L9 2M6 9L9 6"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </div>
      {ctxMenu &&
        createPortal(
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="glossy-panel-dark"
            style={{
              position: "fixed",
              left: ctxMenu.x,
              top: ctxMenu.y,
              zIndex: 9999,
              minWidth: 162,
              borderRadius: 14,
              padding: 6,
              display: "flex",
              flexDirection: "column",
              gap: 3,
              background:
                "linear-gradient(155deg, rgba(22, 26, 38, 0.96) 0%, rgba(12, 16, 26, 0.95) 100%)",
              border: "1px solid rgba(255,255,255,0.22)",
              boxShadow: "0 18px 36px rgba(0,0,0,0.45)",
            }}
          >
            <button
              type="button"
              onClick={() => {
                fileInputRef.current?.click();
                setCtxMenu(null);
              }}
              style={floatingCtxBtn}
            >
              <ImagePlus size={13} />
              <span>Insert Image</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onUpdate(note.id, { isPinned: !note.isPinned });
                setCtxMenu(null);
              }}
              style={floatingCtxBtn}
            >
              {note.isPinned ? <PinOff size={13} /> : <Pin size={13} />}
              <span>{note.isPinned ? "Unpin Note" : "Pin Note"}</span>
            </button>
          </div>,
          document.body
        )}
    </motion.div>
  );
}

const floatingCtxBtn: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: "#ffffff",
  borderRadius: 9,
  padding: "7px 10px",
  fontSize: 12,
  fontWeight: 600,
  display: "flex",
  alignItems: "center",
  gap: 8,
  cursor: "pointer",
  textAlign: "left",
};
