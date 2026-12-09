import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
} from "lucide-react";
import { getGlassPanelStyle } from "../lib/glassStyle";
import { formatLocalIsoDateFromDate, getLocalDateTime, isTauriRuntime } from "../lib/tauri";
import { CalendarReminder } from "../types/shell";

interface GlossyCalendarProps {
  reminders: CalendarReminder[];
  bgOpacity: number;
  isSelectedForTransparency: boolean;
  onSelectForTransparency: () => void;
  onAddReminder: (reminder: CalendarReminder) => void;
  onRemoveReminder: (id: string) => void;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

function toIsoDate(d: Date): string {
  return formatLocalIsoDateFromDate(d);
}

export function GlossyCalendar({
  reminders,
  bgOpacity,
  isSelectedForTransparency,
  onSelectForTransparency,
  onAddReminder,
  onRemoveReminder,
}: GlossyCalendarProps) {
  const [now, setNow] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [viewMonth, setViewMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  );
  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newTime, setNewTime] = useState("18:00");
  const prevTodayIsoRef = useRef(toIsoDate(now));
  const selectedIsoRef = useRef(toIsoDate(selectedDate));
  selectedIsoRef.current = toIsoDate(selectedDate);

  // Sync everyday midnight rollover & sleep/hibernate resume with OS local date
  useEffect(() => {
    let cancelled = false;
    const refreshToday = async () => {
      let current = new Date();
      if (isTauriRuntime()) {
        try {
          const dt = await getLocalDateTime();
          if (!cancelled) {
            current = new Date(dt.year, dt.month - 1, dt.day, dt.hour24, dt.minute, dt.second);
          }
        } catch {
          // Keep JS local Date fallback
        }
      }
      if (cancelled) return;
      const nextTodayIso = toIsoDate(current);
      setNow(current);
      if (nextTodayIso !== prevTodayIsoRef.current) {
        const wasTrackingToday = selectedIsoRef.current === prevTodayIsoRef.current;
        prevTodayIsoRef.current = nextTodayIso;
        if (wasTrackingToday) {
          setSelectedDate(current);
          setViewMonth(new Date(current.getFullYear(), current.getMonth(), 1));
        }
      }
    };

    void refreshToday();
    const timer = window.setInterval(() => void refreshToday(), 10_000);
    window.addEventListener("focus", refreshToday);
    document.addEventListener("visibilitychange", refreshToday);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshToday);
      document.removeEventListener("visibilitychange", refreshToday);
    };
  }, []);

  const todayIso = toIsoDate(now);
  const selectedIso = toIsoDate(selectedDate);

  const monthCells = useMemo(() => {
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();

    const cells: { date: Date; inMonth: boolean; iso: string }[] = [];

    for (let i = firstWeekday - 1; i >= 0; i--) {
      const d = new Date(year, month - 1, daysInPrevMonth - i);
      cells.push({ date: d, inMonth: false, iso: toIsoDate(d) });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const d = new Date(year, month, day);
      cells.push({ date: d, inMonth: true, iso: toIsoDate(d) });
    }
    const trailing = 42 - cells.length;
    for (let day = 1; day <= trailing; day++) {
      const d = new Date(year, month + 1, day);
      cells.push({ date: d, inMonth: false, iso: toIsoDate(d) });
    }

    return cells;
  }, [viewMonth]);

  const reminderDates = useMemo(
    () => new Set(reminders.map((r) => r.dateIso)),
    [reminders]
  );

  const dayReminders = useMemo(
    () =>
      reminders
        .filter((r) => r.dateIso === selectedIso)
        .sort((a, b) => a.time.localeCompare(b.time)),
    [reminders, selectedIso]
  );

  const monthLabel = viewMonth.toLocaleDateString([], {
    month: "long",
    year: "numeric",
  });

  const shiftMonth = (delta: number) => {
    setViewMonth(
      (prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1)
    );
  };

  const snapToToday = () => {
    const t = new Date();
    setSelectedDate(t);
    setViewMonth(new Date(t.getFullYear(), t.getMonth(), 1));
  };

  const handleSubmitReminder = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    onAddReminder({
      id: `rem-${Date.now()}`,
      dateIso: selectedIso,
      time: newTime || "09:00",
      title: trimmed,
    });
    setNewTitle("");
    setAdding(false);
  };

  return (
    <motion.section
      data-milk-widget="calendar"
      onPointerDownCapture={onSelectForTransparency}
      initial={{ opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={SPRING_SPEC}
      className="glossy-panel specular-sheen"
      style={{
        ...getGlassPanelStyle(bgOpacity, "light", isSelectedForTransparency),
        borderRadius: "clamp(18px, 2vh, 24px)",
        padding: "clamp(10px, 1.2vh, 14px) clamp(12px, 1.1vw, 16px)",
        display: "flex",
        flexDirection: "column",
        gap: "clamp(6px, 0.9vh, 10px)",
        overflow: "hidden",
        flexShrink: 0,
      }}
    >
      {/* Compact Header: Month & Year + Today + Prev/Next */}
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
            fontSize: 15,
            fontWeight: 700,
            letterSpacing: "-0.015em",
            color: "rgba(255,255,255,0.96)",
          }}
        >
          {monthLabel}
        </span>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            transition={SPRING_SPEC}
            onClick={snapToToday}
            title="Jump to Today"
            style={{
              border: "1px solid rgba(255,255,255,0.28)",
              background: "rgba(255,255,255,0.16)",
              color: "#ffffff",
              borderRadius: 999,
              padding: "4px 10px",
              fontSize: 11,
              fontWeight: 620,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 4,
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.35)",
            }}
          >
            <CalendarIcon size={11} />
            Today
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            onClick={() => shiftMonth(-1)}
            aria-label="Previous Month"
            style={navBtnStyle}
          >
            <ChevronLeft size={14} />
          </motion.button>
          <motion.button
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.92 }}
            onClick={() => shiftMonth(1)}
            aria-label="Next Month"
            style={navBtnStyle}
          >
            <ChevronRight size={14} />
          </motion.button>
        </div>
      </div>

      {/* Weekday Row + Interactive Date Grid */}
      <div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(7, 1fr)",
            gap: 3,
            marginBottom: 4,
          }}
        >
          {WEEKDAYS.map((wd) => (
            <div
              key={wd}
              style={{
                textAlign: "center",
                fontSize: 10.5,
                fontWeight: 600,
                color: "rgba(255,255,255,0.58)",
              }}
            >
              {wd}
            </div>
          ))}
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(7, 1fr)",
            gap: 2,
          }}
        >
          {monthCells.map((cell) => {
            const isSelected = cell.iso === selectedIso;
            const isToday = cell.iso === todayIso;
            const hasReminder = reminderDates.has(cell.iso);

            return (
              <button
                key={cell.iso}
                onClick={() => setSelectedDate(cell.date)}
                style={{
                  position: "relative",
                  height: "clamp(22px, 2.7vh, 27px)",
                  borderRadius: 9,
                  border:
                    isToday && !isSelected
                      ? "1px solid rgba(255,255,255,0.52)"
                      : "1px solid transparent",
                  background: "transparent",
                  color: isSelected
                    ? "#141824"
                    : cell.inMonth
                      ? "rgba(255,255,255,0.94)"
                      : "rgba(255,255,255,0.34)",
                  fontSize: 12,
                  fontWeight: isSelected || isToday ? 700 : 500,
                  cursor: "pointer",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 0,
                }}
              >
                {isSelected && (
                  <motion.div
                    layoutId="calendar-selected-pill"
                    transition={SPRING_SPEC}
                    style={{
                      position: "absolute",
                      inset: 0,
                      borderRadius: 9,
                      background:
                        "linear-gradient(155deg, #ffffff 0%, rgba(255,255,255,0.88) 100%)",
                      boxShadow:
                        "0 6px 16px rgba(0, 0, 0, 0.22), inset 0 1px 0 #ffffff",
                      zIndex: 0,
                    }}
                  />
                )}
                <span style={{ position: "relative", zIndex: 1 }}>
                  {cell.date.getDate()}
                </span>
                {hasReminder && (
                  <span
                    style={{
                      position: "relative",
                      zIndex: 1,
                      width: 3.5,
                      height: 3.5,
                      borderRadius: "50%",
                      marginTop: 1,
                      background: isSelected
                        ? "var(--accent-primary)"
                        : "#ffffff",
                      opacity: 0.9,
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Upcoming Reminders for Selected Day */}
      <div
        style={{
          borderTop: "1px solid rgba(255,255,255,0.16)",
          paddingTop: 9,
          display: "flex",
          flexDirection: "column",
          gap: 7,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 650,
              color: "rgba(255,255,255,0.82)",
            }}
          >
            {selectedIso === todayIso
              ? "Today's Schedule"
              : selectedDate.toLocaleDateString([], {
                  month: "short",
                  day: "numeric",
                })}
          </span>
          <motion.button
            whileHover={{ scale: 1.12 }}
            whileTap={{ scale: 0.92 }}
            animate={{ rotate: adding ? 45 : 0 }}
            transition={SPRING_SPEC}
            onClick={() => setAdding((v) => !v)}
            title={adding ? "Cancel" : "Add Reminder"}
            style={navBtnStyle}
          >
            <Plus size={13} />
          </motion.button>
        </div>

        <AnimatePresence initial={false}>
          {adding && (
            <motion.form
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              onSubmit={handleSubmitReminder}
              style={{
                display: "flex",
                gap: 6,
                overflow: "hidden",
              }}
            >
              <input
                type="time"
                value={newTime}
                onChange={(e) => setNewTime(e.target.value)}
                style={{
                  width: 80,
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.24)",
                  background: "rgba(0,0,0,0.22)",
                  color: "#ffffff",
                  padding: "4px 6px",
                  fontSize: 11,
                  outline: "none",
                }}
              />
              <input
                type="text"
                placeholder="Reminder title..."
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.24)",
                  background: "rgba(0,0,0,0.22)",
                  color: "#ffffff",
                  padding: "4px 8px",
                  fontSize: 11,
                  outline: "none",
                }}
              />
              <button
                type="submit"
                style={{
                  borderRadius: 10,
                  border: "none",
                  background: "#ffffff",
                  color: "#151822",
                  padding: "0 9px",
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Add
              </button>
            </motion.form>
          )}
        </AnimatePresence>

        <div
          className="milk-scroll"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 5,
            maxHeight: 82,
            overflowY: "auto",
          }}
        >
          {dayReminders.length === 0 ? (
            <div
              style={{
                fontSize: 11,
                color: "rgba(255,255,255,0.54)",
                padding: "2px 2px",
              }}
            >
              No reminders scheduled
            </div>
          ) : (
            dayReminders.map((rem) => (
              <motion.div
                key={rem.id}
                layout
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94 }}
                transition={SPRING_SPEC}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  padding: "6px 9px",
                  borderRadius: 11,
                  background: "rgba(255,255,255,0.12)",
                  border: "1px solid rgba(255,255,255,0.16)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 10.5,
                      fontWeight: 600,
                      color: "rgba(255,255,255,0.78)",
                    }}
                  >
                    {rem.time}
                  </span>
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 540,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {rem.title}
                  </span>
                </div>
                <button
                  onClick={() => onRemoveReminder(rem.id)}
                  title="Remove reminder"
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "rgba(255,255,255,0.5)",
                    cursor: "pointer",
                    padding: 2,
                    display: "flex",
                  }}
                >
                  <Trash2 size={11} />
                </button>
              </motion.div>
            ))
          )}
        </div>
      </div>
    </motion.section>
  );
}

const navBtnStyle: React.CSSProperties = {
  width: 24,
  height: 24,
  borderRadius: 999,
  border: "1px solid rgba(255,255,255,0.22)",
  background: "rgba(255,255,255,0.12)",
  color: "#ffffff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};
