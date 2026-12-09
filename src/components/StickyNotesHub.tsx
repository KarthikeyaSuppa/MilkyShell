import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ExternalLink,
  Eye,
  FolderPlus,
  ImagePlus,
  Layers,
  LayoutGrid,
  Mail,
  NotebookPen,
  Pin,
  PinOff,
  Plus,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { clampPopupPosition } from "../lib/autoArrange";
import { getGlassPanelStyle } from "../lib/glassStyle";
import { extractImagesFromClipboardOrFiles } from "../lib/noteImages";
import { NOTE_COLOR_ORDER, NOTE_THEMES } from "../lib/noteThemes";
import { launchTarget } from "../lib/tauri";
import {
  NoteCategory,
  NotesViewMode,
  StickyNote,
  StickyNoteColor,
} from "../types/shell";

interface StickyNotesHubProps {
  categories: NoteCategory[];
  notes: StickyNote[];
  viewMode: NotesViewMode;
  alwaysOnNoteId: string | null;
  saveStatus: "idle" | "saving" | "saved";
  bgOpacity: number;
  isSelectedForTransparency: boolean;
  onSelectForTransparency: () => void;
  onChangeViewMode: (mode: NotesViewMode) => void;
  onSelectAlwaysOnNote: (id: string) => void;
  onCreateCategory: (name: string) => void;
  onDeleteCategory: (id: string) => void;
  onCreateNote: (categoryId: string) => void;
  onUpdateNote: (id: string, patch: Partial<StickyNote>) => void;
  onDeleteNote: (id: string) => void;
  onTogglePopOut: (id: string) => void;
  onAutoArrangeFloating: () => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

export function StickyNotesHub({
  categories,
  notes,
  viewMode,
  alwaysOnNoteId,
  saveStatus,
  bgOpacity,
  isSelectedForTransparency,
  onSelectForTransparency,
  onChangeViewMode,
  onSelectAlwaysOnNote,
  onCreateCategory,
  onDeleteCategory,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onTogglePopOut,
  onAutoArrangeFloating,
}: StickyNotesHubProps) {
  const [zoneView, setZoneView] = useState<"notes" | "mail">("notes");
  const [activeCategoryId, setActiveCategoryId] = useState<string>(
    () => categories[0]?.id ?? "pinned"
  );
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [uploadTargetNoteId, setUploadTargetNoteId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [noteContextMenu, setNoteContextMenu] = useState<{
    noteId: string;
    x: number;
    y: number;
  } | null>(null);
  const noteImgInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!noteContextMenu) return;
    const close = () => setNoteContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [noteContextMenu]);

  // Quick Gmail Draft Composer state (handled cleanly via browser compose, no local/cloud AI inbox ingestion)
  const [draftTo, setDraftTo] = useState("");
  const [draftSubject, setDraftSubject] = useState("");
  const [draftBody, setDraftBody] = useState("");

  const appendImagesToNote = async (
    noteId: string,
    files: FileList | File[] | null | undefined
  ) => {
    const imgs = await extractImagesFromClipboardOrFiles(files);
    if (imgs.length === 0) return;
    const current = notes.find((n) => n.id === noteId)?.images ?? [];
    onUpdateNote(noteId, { images: [...current, ...imgs] });
  };

  const triggerImagePicker = (noteId: string) => {
    setUploadTargetNoteId(noteId);
    noteImgInputRef.current?.click();
  };

  const handleOpenGmailCompose = async () => {
    const params = new URLSearchParams({ view: "cm", fs: "1" });
    if (draftTo.trim()) params.set("to", draftTo.trim());
    if (draftSubject.trim()) params.set("su", draftSubject.trim());
    if (draftBody.trim()) params.set("body", draftBody.trim());
    await launchTarget(`https://mail.google.com/mail/?${params.toString()}`);
  };

  const effectiveCategoryId = useMemo(() => {
    if (categories.some((c) => c.id === activeCategoryId)) {
      return activeCategoryId;
    }
    return categories[0]?.id ?? "pinned";
  }, [categories, activeCategoryId]);

  const poppedOutCount = useMemo(
    () => notes.filter((n) => n.isPoppedOut).length,
    [notes]
  );

  const visibleNotes = useMemo(() => {
    if (effectiveCategoryId === "pinned") {
      return notes.filter((n) => n.isPinned);
    }
    return notes.filter((n) => n.categoryId === effectiveCategoryId);
  }, [notes, effectiveCategoryId]);

  const focusedNote = useMemo(() => {
    return (
      notes.find((n) => n.id === alwaysOnNoteId) ??
      notes.find((n) => n.isPinned) ??
      notes[0] ??
      null
    );
  }, [notes, alwaysOnNoteId]);

  const handleCategorySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    onCreateCategory(trimmed);
    setNewCategoryName("");
    setAddingCategory(false);
  };

  return (
    <section
      data-milk-widget="sticky-notes"
      onPointerDownCapture={onSelectForTransparency}
      className="glossy-panel specular-sheen"
      style={{
        ...getGlassPanelStyle(bgOpacity, "light", isSelectedForTransparency),
        borderRadius: 28,
        padding: 20,
        display: "flex",
        flexDirection: "column",
        gap: 14,
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      {/* Top Row: Title + Blue/Green Dot Swap + Controls */}
      <input
        ref={noteImgInputRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: "none" }}
        onChange={(e) => {
          const files = e.target.files;
          if (uploadTargetNoteId) {
            void appendImagesToNote(uploadTargetNoteId, files);
          }
          e.target.value = "";
        }}
      />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
          {zoneView === "notes" ? <Layers size={17} /> : <Mail size={17} color="#60cdff" />}
          <span style={{ fontSize: 15, fontWeight: 680 }}>
            {zoneView === "notes" ? "Sticky Notes Hub" : "Gmail Quick Draft"}
          </span>

          {/* Side-by-Side Dot Swap Slot: Blue=Mail (visible on Notes), Green=Notes (visible on Mail) */}
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: 2 }}>
            {zoneView === "notes" && (
              <button
                type="button"
                onClick={() => setZoneView("mail")}
                title="Switch to Gmail Quick Draft"
                aria-label="Switch to Gmail Quick Draft"
                style={{
                  width: 13,
                  height: 13,
                  borderRadius: "50%",
                  border: "1px solid rgba(255,255,255,0.65)",
                  background: "radial-gradient(circle at 30% 30%, #93c5fd, #2563eb)",
                  boxShadow: "0 0 10px rgba(59, 130, 246, 0.72)",
                  cursor: "pointer",
                  padding: 0,
                }}
              />
            )}
            {zoneView === "mail" && (
              <button
                type="button"
                onClick={() => setZoneView("notes")}
                title="Switch back to Sticky Notes"
                aria-label="Switch back to Sticky Notes"
                style={{
                  width: 13,
                  height: 13,
                  borderRadius: "50%",
                  border: "1px solid rgba(255,255,255,0.65)",
                  background: "radial-gradient(circle at 30% 30%, #86efac, #16a34a)",
                  boxShadow: "0 0 10px rgba(34, 197, 94, 0.72)",
                  cursor: "pointer",
                  padding: 0,
                }}
              />
            )}
          </div>

          {/* Scene.mp4 Dual-Circle / Morphing Save Feedback Pill */}
          <AnimatePresence mode="wait">
            {zoneView === "notes" && saveStatus !== "idle" && (
              <motion.div
                key={saveStatus}
                initial={{ opacity: 0, scale: 0.82 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.82 }}
                transition={SPRING_SPEC}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  padding: "3px 9px",
                  borderRadius: 999,
                  fontSize: 10.5,
                  fontWeight: 650,
                  background:
                    saveStatus === "saved"
                      ? "rgba(52, 199, 89, 0.25)"
                      : "rgba(255, 255, 255, 0.16)",
                  border:
                    saveStatus === "saved"
                      ? "1px solid rgba(52, 199, 89, 0.55)"
                      : "1px solid rgba(255, 255, 255, 0.24)",
                  color: "#ffffff",
                }}
              >
                {saveStatus === "saved" ? (
                  <>
                    <Check size={11} strokeWidth={3} color="#4ade80" />
                    <span>Saved</span>
                  </>
                ) : (
                  <span>Syncing...</span>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {zoneView === "notes" ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {poppedOutCount > 0 && (
            <motion.button
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.96 }}
              transition={SPRING_SPEC}
              onClick={onAutoArrangeFloating}
              title="Tile popped-out sticky notes neatly without overlap"
              style={{
                border: "1px solid rgba(255,255,255,0.34)",
                background:
                  "linear-gradient(145deg, rgba(190, 250, 26, 0.88) 0%, rgba(162, 224, 16, 0.82) 100%)",
                color: "#141907",
                borderRadius: 999,
                padding: "6px 12px",
                fontSize: 11.5,
                fontWeight: 700,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
                boxShadow: "0 8px 20px rgba(0,0,0,0.22)",
              }}
            >
              <LayoutGrid size={13} />
              <span>Auto-Arrange ({poppedOutCount})</span>
            </motion.button>
          )}

          {/* Sections vs Always-On Focus Mode Toggle */}
          <div
            style={{
              display: "flex",
              padding: 3,
              borderRadius: 999,
              background: "rgba(0,0,0,0.24)",
              border: "1px solid rgba(255,255,255,0.16)",
            }}
          >
            {(
              [
                { id: "sections", label: "Sections" },
                { id: "always-on", label: "Always-On" },
              ] as const
            ).map((m) => {
              const active = viewMode === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => onChangeViewMode(m.id)}
                  style={{
                    position: "relative",
                    border: "none",
                    background: "transparent",
                    color: active ? "#141824" : "rgba(255,255,255,0.8)",
                    fontSize: 11.5,
                    fontWeight: 650,
                    padding: "5px 11px",
                    borderRadius: 999,
                    cursor: "pointer",
                  }}
                >
                  {active && (
                    <motion.div
                      layoutId="notes-viewmode-pill"
                      transition={SPRING_SPEC}
                      style={{
                        position: "absolute",
                        inset: 0,
                        borderRadius: 999,
                        background: "#ffffff",
                        zIndex: 0,
                      }}
                    />
                  )}
                  <span style={{ position: "relative", zIndex: 1 }}>
                    {m.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              onClick={() => void launchTarget("https://mail.google.com/mail/u/0/#inbox")}
              style={mailHeaderBtn(false)}
            >
              <ExternalLink size={11} />
              <span>Open Gmail Tab</span>
            </button>
            <button
              type="button"
              onClick={() => void handleOpenGmailCompose()}
              style={mailHeaderBtn(true)}
            >
              <Send size={11} />
              <span>Compose in Gmail</span>
            </button>
          </div>
        )}
      </div>

      {zoneView === "mail" ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            style={{
              borderRadius: 16,
              padding: "10px 12px",
              background: "rgba(59, 130, 246, 0.14)",
              border: "1px solid rgba(96, 165, 250, 0.35)",
              fontSize: 11.5,
              color: "#dbeafe",
              lineHeight: 1.45,
            }}
          >
            Direct Gmail Draft Composer — ask AI Watch to draft an email anytime (e.g. &ldquo;draft an email to alex about Friday demo&rdquo;), or type below and click <strong>Compose in Gmail</strong>. Reading/summarizing inbox stays inside Gmail itself.
          </div>

          <input
            type="text"
            value={draftTo}
            onChange={(e) => setDraftTo(e.target.value)}
            placeholder="To (e.g. alex@example.com)"
            style={{
              borderRadius: 12,
              border: "1px solid rgba(255,255,255,0.2)",
              background: "rgba(0,0,0,0.24)",
              color: "#ffffff",
              padding: "8px 11px",
              fontSize: 12,
              outline: "none",
            }}
          />
          <input
            type="text"
            value={draftSubject}
            onChange={(e) => setDraftSubject(e.target.value)}
            placeholder="Subject..."
            style={{
              borderRadius: 12,
              border: "1px solid rgba(255,255,255,0.2)",
              background: "rgba(0,0,0,0.24)",
              color: "#ffffff",
              padding: "8px 11px",
              fontSize: 12,
              outline: "none",
            }}
          />
          <textarea
            className="milk-scroll"
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            placeholder="Draft body (or paste/edit before opening Gmail tab)..."
            style={{
              flex: 1,
              minHeight: 0,
              borderRadius: 14,
              border: "1px solid rgba(255,255,255,0.2)",
              background: "rgba(0,0,0,0.24)",
              color: "#ffffff",
              padding: "10px 12px",
              fontSize: 12.5,
              lineHeight: 1.5,
              resize: "none",
              outline: "none",
            }}
          />
        </div>
      ) : (
        <>

      {/* Category Segmented Bar + Category Creation (visible in Sections mode) */}
      {viewMode === "sections" && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div
            className="milk-scroll"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: 4,
              borderRadius: 999,
              background: "rgba(0,0,0,0.24)",
              border: "1px solid rgba(255,255,255,0.16)",
              overflowX: "auto",
              maxWidth: "100%",
            }}
          >
            {categories.map((cat) => {
              const active = effectiveCategoryId === cat.id;
              return (
                <div
                  key={cat.id}
                  style={{
                    position: "relative",
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  {active && (
                    <motion.div
                      layoutId="notes-segmented-pill"
                      transition={SPRING_SPEC}
                      style={{
                        position: "absolute",
                        inset: 0,
                        borderRadius: 999,
                        background: "#ffffff",
                        boxShadow: "0 4px 12px rgba(0,0,0,0.18)",
                        zIndex: 0,
                      }}
                    />
                  )}
                  <button
                    onClick={() => setActiveCategoryId(cat.id)}
                    style={{
                      position: "relative",
                      zIndex: 1,
                      border: "none",
                      background: "transparent",
                      color: active ? "#141824" : "rgba(255,255,255,0.82)",
                      fontSize: 12,
                      fontWeight: 650,
                      padding: cat.isSystem
                        ? "6px 13px"
                        : active
                          ? "6px 6px 6px 13px"
                          : "6px 13px",
                      borderRadius: 999,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {cat.name}
                  </button>
                  {!cat.isSystem && active && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCategory(cat.id);
                      }}
                      title={`Delete '${cat.name}' category`}
                      style={{
                        position: "relative",
                        zIndex: 1,
                        border: "none",
                        background: "transparent",
                        color: "rgba(20,24,36,0.58)",
                        cursor: "pointer",
                        padding: "0 8px 0 2px",
                        display: "flex",
                        alignItems: "center",
                      }}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}

            <motion.button
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              onClick={() => setAddingCategory((v) => !v)}
              title="Create new category"
              style={{
                width: 28,
                height: 28,
                borderRadius: 999,
                border: "1px solid rgba(255,255,255,0.22)",
                background: "rgba(255,255,255,0.12)",
                color: "#ffffff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <FolderPlus size={13} />
            </motion.button>
          </div>

          <motion.button
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.96 }}
            transition={SPRING_SPEC}
            onClick={() => onCreateNote(effectiveCategoryId)}
            style={{
              border: "1px solid rgba(255,255,255,0.3)",
              background: "rgba(255,255,255,0.18)",
              color: "#ffffff",
              borderRadius: 999,
              padding: "7px 14px",
              fontSize: 12,
              fontWeight: 650,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Plus size={14} />
            <span>New Note</span>
          </motion.button>
        </div>
      )}

      {/* Inline Add Category Input */}
      <AnimatePresence initial={false}>
        {viewMode === "sections" && addingCategory && (
          <motion.form
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            onSubmit={handleCategorySubmit}
            style={{ display: "flex", gap: 8, overflow: "hidden" }}
          >
            <input
              type="text"
              autoFocus
              placeholder="New category name (e.g. Study, Design)..."
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              style={{
                flex: 1,
                borderRadius: 12,
                border: "1px solid rgba(255,255,255,0.28)",
                background: "rgba(0,0,0,0.24)",
                color: "#ffffff",
                padding: "7px 12px",
                fontSize: 12,
                outline: "none",
              }}
            />
            <button
              type="submit"
              style={{
                borderRadius: 12,
                border: "none",
                background: "#ffffff",
                color: "#151822",
                padding: "0 14px",
                fontSize: 12,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              Create
            </button>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Body: Sections Grid OR Always-On Single-Note Focus View */}
      {viewMode === "sections" ? (
        <div
          className="milk-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            paddingRight: 2,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
            gap: 12,
            alignContent: "start",
          }}
        >
          {visibleNotes.length === 0 ? (
            <div
              style={{
                gridColumn: "1 / -1",
                borderRadius: 20,
                border: "1px dashed rgba(255,255,255,0.24)",
                background: "rgba(255,255,255,0.06)",
                padding: 28,
                textAlign: "center",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 10,
              }}
            >
              <NotebookPen size={26} opacity={0.75} />
              <div style={{ fontSize: 14, fontWeight: 650 }}>
                {effectiveCategoryId === "pinned"
                  ? "No pinned notes yet"
                  : "This section is empty"}
              </div>
              <p
                style={{
                  margin: 0,
                  fontSize: 12,
                  color: "rgba(255,255,255,0.68)",
                  maxWidth: 320,
                }}
              >
                Click &ldquo;New Note&rdquo; to create a glossy sticky note or
                pin an existing note so it stays here.
              </p>
            </div>
          ) : (
            visibleNotes.map((note) => {
              const theme = NOTE_THEMES[note.color] ?? NOTE_THEMES.glass;
              return (
                <motion.article
                  key={note.id}
                  layout
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={SPRING_SPEC}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const pos = clampPopupPosition(e.clientX, e.clientY, 188, 210);
                    setNoteContextMenu({
                      noteId: note.id,
                      x: pos.x,
                      y: pos.y,
                    });
                  }}
                  style={{
                    position: "relative",
                    borderRadius: 20,
                    padding: 14,
                    minHeight: 196,
                    background: theme.cardBg,
                    border: `1px solid ${theme.border}`,
                    boxShadow:
                      "inset 0 1px 0 rgba(255,255,255,0.48), 0 12px 24px rgba(0,0,0,0.2)",
                    color: theme.text,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  {/* Card Top Bar */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      {NOTE_COLOR_ORDER.map((c: StickyNoteColor) => (
                        <button
                          key={c}
                          onClick={() => onUpdateNote(note.id, { color: c })}
                          title={NOTE_THEMES[c].label}
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: "50%",
                            border:
                              note.color === c
                                ? "2px solid #ffffff"
                                : "1px solid rgba(0,0,0,0.2)",
                            background: NOTE_THEMES[c].swatch,
                            cursor: "pointer",
                            padding: 0,
                          }}
                        />
                      ))}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      {note.isPinned && (
                        <span
                          title="Pinned note (Right-click note to unpin, add image, or delete)"
                          style={{ opacity: 0.65, display: "flex", alignItems: "center" }}
                        >
                          <Pin size={11} />
                        </span>
                      )}

                      {/* Scene.mp4 Corner + -> × Pop-Out Toggle */}
                      <motion.button
                        whileHover={{ scale: 1.12 }}
                        whileTap={{ scale: 0.9 }}
                        animate={{ rotate: note.isPoppedOut ? 45 : 0 }}
                        transition={SPRING_SPEC}
                        onClick={() => onTogglePopOut(note.id)}
                        title={
                          note.isPoppedOut
                            ? "Dock floating note back (Right-click note for more options)"
                            : "Pop out as floating note (Right-click note for more options)"
                        }
                        style={{
                          ...cardIconBtn(theme.text),
                          background: note.isPoppedOut
                            ? "rgba(0,0,0,0.26)"
                            : "rgba(255,255,255,0.34)",
                          boxShadow: note.isPoppedOut
                            ? "0 0 12px rgba(255,255,255,0.35)"
                            : "none",
                        }}
                      >
                        <Plus size={13} />
                      </motion.button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={note.title}
                    placeholder="Title..."
                    onChange={(e) =>
                      onUpdateNote(note.id, { title: e.target.value })
                    }
                    style={{
                      border: "none",
                      background: "transparent",
                      color: theme.text,
                      fontSize: 14,
                      fontWeight: 720,
                      outline: "none",
                      width: "100%",
                    }}
                  />

                  {/* Unified Inner Note Body Sheet (text + attached images live inside the same note box) */}
                  <div
                    className="milk-scroll"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      void appendImagesToNote(note.id, e.dataTransfer?.files);
                    }}
                    style={{
                      flex: 1,
                      minHeight: 96,
                      borderRadius: 12,
                      background: theme.inputBg,
                      padding: "8px 10px",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                      overflowY: "auto",
                    }}
                  >
                    <textarea
                      className="milk-scroll"
                      value={note.content}
                      placeholder="Capture a quick note (Ctrl+V or drop images)..."
                      onChange={(e) =>
                        onUpdateNote(note.id, { content: e.target.value })
                      }
                      onPaste={(e) => {
                        const files = e.clipboardData?.files;
                        if (files && files.length > 0) {
                          void appendImagesToNote(note.id, files);
                        }
                      }}
                      style={{
                        flex: (note.images?.length ?? 0) > 0 ? "0 0 auto" : 1,
                        minHeight: (note.images?.length ?? 0) > 0 ? 54 : 76,
                        width: "100%",
                        resize: "none",
                        border: "none",
                        background: "transparent",
                        color: theme.text,
                        fontSize: 12,
                        lineHeight: 1.48,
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
                              : "repeat(auto-fill, minmax(84px, 1fr))",
                          gap: 6,
                        }}
                      >
                        {(note.images ?? []).map((src, idx) => (
                          <div
                            key={`${note.id}-img-${idx}`}
                            style={{
                              position: "relative",
                              width: "100%",
                              height: (note.images?.length ?? 0) === 1 ? 102 : 70,
                              borderRadius: 9,
                              overflow: "hidden",
                              border: "1px solid rgba(0,0,0,0.12)",
                              background: "rgba(0,0,0,0.06)",
                            }}
                          >
                            <img
                              src={src}
                              alt={`Note visual ${idx + 1}`}
                              onClick={() => setLightboxImage(src)}
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                                cursor: "zoom-in",
                              }}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateNote(note.id, {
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
                              <X size={9} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {note.isPoppedOut && (
                    <div
                      style={{
                        fontSize: 10.5,
                        fontWeight: 650,
                        color: theme.mutedText,
                      }}
                    >
                      Popped out on desktop • Click × to dock
                    </div>
                  )}
                </motion.article>
              );
            })
          )}
        </div>
      ) : (
        /* Always-On Single-Note Focus Mode */
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          {focusedNote ? (
            (() => {
              const theme =
                NOTE_THEMES[focusedNote.color] ?? NOTE_THEMES.glass;
              return (
                <motion.div
                  key={focusedNote.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={SPRING_SPEC}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const pos = clampPopupPosition(e.clientX, e.clientY, 188, 210);
                    setNoteContextMenu({
                      noteId: focusedNote.id,
                      x: pos.x,
                      y: pos.y,
                    });
                  }}
                  style={{
                    flex: 1,
                    minHeight: 0,
                    borderRadius: 22,
                    padding: 18,
                    background: theme.cardBg,
                    border: `1px solid ${theme.border}`,
                    boxShadow:
                      "inset 0 1px 0 rgba(255,255,255,0.52), 0 16px 32px rgba(0,0,0,0.22)",
                    color: theme.text,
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
                    }}
                  >
                    <div
                      style={{ display: "flex", alignItems: "center", gap: 6 }}
                    >
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          textTransform: "uppercase",
                          letterSpacing: "0.08em",
                          padding: "3px 9px",
                          borderRadius: 999,
                          background: "rgba(0,0,0,0.12)",
                        }}
                      >
                        Always-On Pinned Focus
                      </span>
                      <div style={{ display: "flex", gap: 4 }}>
                        {NOTE_COLOR_ORDER.map((c) => (
                          <button
                            key={c}
                            onClick={() =>
                              onUpdateNote(focusedNote.id, { color: c })
                            }
                            style={{
                              width: 11,
                              height: 11,
                              borderRadius: "50%",
                              border:
                                focusedNote.color === c
                                  ? "2px solid #ffffff"
                                  : "1px solid rgba(0,0,0,0.2)",
                              background: NOTE_THEMES[c].swatch,
                              cursor: "pointer",
                              padding: 0,
                            }}
                          />
                        ))}
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      {focusedNote.isPinned && (
                        <span
                          title="Pinned note (Right-click note for more options)"
                          style={{ opacity: 0.65, display: "flex", alignItems: "center" }}
                        >
                          <Pin size={12} />
                        </span>
                      )}
                      <motion.button
                        animate={{
                          rotate: focusedNote.isPoppedOut ? 45 : 0,
                        }}
                        transition={SPRING_SPEC}
                        onClick={() => onTogglePopOut(focusedNote.id)}
                        style={cardIconBtn(theme.text)}
                        title="Pop out floating note (Right-click note to pin, add image, or delete)"
                      >
                        <Plus size={14} />
                      </motion.button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={focusedNote.title}
                    onChange={(e) =>
                      onUpdateNote(focusedNote.id, { title: e.target.value })
                    }
                    placeholder="Pinned note title..."
                    style={{
                      border: "none",
                      background: "transparent",
                      color: theme.text,
                      fontSize: 19,
                      fontWeight: 750,
                      letterSpacing: "-0.02em",
                      outline: "none",
                    }}
                  />

                  {/* Unified Inner Focus Note Body Sheet (text + attached images live inside the same sheet) */}
                  <div
                    className="milk-scroll"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      void appendImagesToNote(focusedNote.id, e.dataTransfer?.files);
                    }}
                    style={{
                      flex: 1,
                      minHeight: 0,
                      borderRadius: 14,
                      background: theme.inputBg,
                      padding: 12,
                      display: "flex",
                      flexDirection: "column",
                      gap: 10,
                      overflowY: "auto",
                    }}
                  >
                    <textarea
                      className="milk-scroll"
                      value={focusedNote.content}
                      onChange={(e) =>
                        onUpdateNote(focusedNote.id, { content: e.target.value })
                      }
                      onPaste={(e) => {
                        const files = e.clipboardData?.files;
                        if (files && files.length > 0) {
                          void appendImagesToNote(focusedNote.id, files);
                        }
                      }}
                      placeholder="Keep your primary focus note visible here (Ctrl+V or drop images)..."
                      style={{
                        flex: (focusedNote.images?.length ?? 0) > 0 ? "0 0 auto" : 1,
                        minHeight: (focusedNote.images?.length ?? 0) > 0 ? 72 : 120,
                        width: "100%",
                        resize: "none",
                        border: "none",
                        background: "transparent",
                        color: theme.text,
                        fontSize: 13.5,
                        lineHeight: 1.6,
                        fontFamily: "inherit",
                        padding: 0,
                        outline: "none",
                      }}
                    />

                    {(focusedNote.images?.length ?? 0) > 0 && (
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns:
                            (focusedNote.images?.length ?? 0) === 1
                              ? "minmax(0, 1fr)"
                              : "repeat(auto-fill, minmax(140px, 1fr))",
                          gap: 8,
                        }}
                      >
                        {(focusedNote.images ?? []).map((src, idx) => (
                          <div
                            key={`${focusedNote.id}-focus-img-${idx}`}
                            style={{
                              position: "relative",
                              width: "100%",
                              height: (focusedNote.images?.length ?? 0) === 1 ? 185 : 120,
                              borderRadius: 11,
                              overflow: "hidden",
                              border: "1px solid rgba(0,0,0,0.12)",
                              background: "rgba(0,0,0,0.06)",
                            }}
                          >
                            <img
                              src={src}
                              alt={`Focus attachment ${idx + 1}`}
                              onClick={() => setLightboxImage(src)}
                              style={{
                                width: "100%",
                                height: "100%",
                                objectFit: "cover",
                                cursor: "zoom-in",
                              }}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateNote(focusedNote.id, {
                                  images: (focusedNote.images ?? []).filter((_, i) => i !== idx),
                                })
                              }
                              title="Remove image"
                              style={{
                                position: "absolute",
                                top: 5,
                                right: 5,
                                width: 19,
                                height: 19,
                                borderRadius: 999,
                                border: "none",
                                background: "rgba(0,0,0,0.7)",
                                color: "#ffffff",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                cursor: "pointer",
                                padding: 0,
                              }}
                            >
                              <X size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              );
            })()
          ) : (
            <div style={{ fontSize: 13, color: "rgba(255,255,255,0.72)" }}>
              No notes available. Switch to Sections to create one.
            </div>
          )}

          {/* Quick Note Selector Strip */}
          {notes.length > 0 && (
            <div
              className="milk-scroll"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                overflowX: "auto",
                paddingBottom: 2,
              }}
            >
              {notes.map((n) => {
                const selected = focusedNote?.id === n.id;
                return (
                  <button
                    key={n.id}
                    onClick={() => onSelectAlwaysOnNote(n.id)}
                    style={{
                      border: selected
                        ? "1px solid rgba(255,255,255,0.7)"
                        : "1px solid rgba(255,255,255,0.2)",
                      background: selected
                        ? "rgba(255,255,255,0.28)"
                        : "rgba(255,255,255,0.08)",
                      color: "#ffffff",
                      borderRadius: 999,
                      padding: "5px 11px",
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                    }}
                  >
                    {n.isPinned && <Pin size={10} />}
                    <span>{n.title || "Untitled"}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
        </>
      )}

      {noteContextMenu &&
        (() => {
          const ctxNote = notes.find((n) => n.id === noteContextMenu.noteId);
          if (!ctxNote) return null;
          return createPortal(
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="glossy-panel-dark"
              style={{
                position: "fixed",
                left: noteContextMenu.x,
                top: noteContextMenu.y,
                zIndex: 9998,
                minWidth: 176,
                borderRadius: 14,
                padding: 6,
                display: "flex",
                flexDirection: "column",
                gap: 3,
                background:
                  "linear-gradient(155deg, rgba(22, 26, 38, 0.96) 0%, rgba(12, 16, 26, 0.95) 100%)",
                border: "1px solid rgba(255,255,255,0.22)",
                boxShadow: "0 18px 38px rgba(0,0,0,0.45)",
              }}
            >
              <button
                type="button"
                onClick={() => {
                  triggerImagePicker(ctxNote.id);
                  setNoteContextMenu(null);
                }}
                style={noteCtxItemStyle}
              >
                <ImagePlus size={13} />
                <span>Insert Image</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onUpdateNote(ctxNote.id, { isPinned: !ctxNote.isPinned });
                  setNoteContextMenu(null);
                }}
                style={noteCtxItemStyle}
              >
                {ctxNote.isPinned ? <PinOff size={13} /> : <Pin size={13} />}
                <span>{ctxNote.isPinned ? "Unpin Note" : "Pin Note"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onSelectAlwaysOnNote(ctxNote.id);
                  onChangeViewMode("always-on");
                  setNoteContextMenu(null);
                }}
                style={noteCtxItemStyle}
              >
                <Eye size={13} />
                <span>Focus Mode</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onTogglePopOut(ctxNote.id);
                  setNoteContextMenu(null);
                }}
                style={noteCtxItemStyle}
              >
                <Plus size={13} />
                <span>{ctxNote.isPoppedOut ? "Dock Back" : "Pop Out"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onDeleteNote(ctxNote.id);
                  setNoteContextMenu(null);
                }}
                style={{ ...noteCtxItemStyle, color: "#fca5a5" }}
              >
                <Trash2 size={13} />
                <span>Delete Note</span>
              </button>
            </div>,
            document.body
          );
        })()}

      {lightboxImage &&
        createPortal(
          <div
            onClick={() => setLightboxImage(null)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 9999,
              background: "rgba(5, 8, 16, 0.78)",
              backdropFilter: "blur(10px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 28,
              cursor: "zoom-out",
            }}
          >
            <img
              src={lightboxImage}
              alt="Sticky note attachment preview"
              style={{
                maxWidth: "85vw",
                maxHeight: "82vh",
                borderRadius: 18,
                border: "1px solid rgba(255,255,255,0.28)",
                boxShadow: "0 28px 60px rgba(0,0,0,0.55)",
              }}
            />
          </div>,
          document.body
        )}
    </section>
  );
}

function mailHeaderBtn(accent: boolean): React.CSSProperties {
  return {
    border: accent
      ? "1px solid rgba(96, 165, 250, 0.65)"
      : "1px solid rgba(255,255,255,0.24)",
    background: accent ? "rgba(59, 130, 246, 0.3)" : "rgba(255,255,255,0.12)",
    color: "#ffffff",
    borderRadius: 999,
    padding: "5px 11px",
    fontSize: 11,
    fontWeight: 650,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
  };
}

function cardIconBtn(color: string): React.CSSProperties {
  return {
    width: 24,
    height: 24,
    borderRadius: 999,
    border: "none",
    background: "rgba(255,255,255,0.22)",
    color,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    padding: 0,
  };
}

const noteCtxItemStyle: React.CSSProperties = {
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
