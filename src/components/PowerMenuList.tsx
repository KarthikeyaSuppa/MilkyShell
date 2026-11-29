import { motion } from "framer-motion";
import {
  Lock,
  LogOut,
  Moon,
  Power,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { executePowerAction, quitMilkyShell } from "../lib/tauri";
import { PowerAction } from "../types/shell";

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

const POWER_ACTIONS: {
  action: PowerAction;
  label: string;
  icon: React.ReactNode;
  needsConfirm?: boolean;
  danger?: boolean;
}[] = [
  { action: "lock", label: "Lock", icon: <Lock size={13} /> },
  { action: "sleep", label: "Sleep", icon: <Moon size={13} /> },
  { action: "signout", label: "Sign out", icon: <LogOut size={13} />, needsConfirm: true },
  { action: "restart", label: "Restart", icon: <RotateCcw size={13} />, needsConfirm: true },
  {
    action: "shutdown",
    label: "Shut down",
    icon: <Power size={13} />,
    needsConfirm: true,
    danger: true,
  },
];

interface PowerMenuListProps {
  onActionDone: () => void;
  style?: React.CSSProperties;
}

/**
 * Shared Windows Power & MilkyShell Quit menu used inside Start Menu and Top-Gap HUD.
 */
export function PowerMenuList({ onActionDone, style }: PowerMenuListProps) {
  const [confirmAction, setConfirmAction] = useState<PowerAction | "quit" | null>(
    null
  );

  const handleAction = (item: (typeof POWER_ACTIONS)[number]) => {
    if (item.needsConfirm && confirmAction !== item.action) {
      setConfirmAction(item.action);
      return;
    }
    setConfirmAction(null);
    onActionDone();
    void executePowerAction(item.action);
  };

  const handleQuit = () => {
    if (confirmAction !== "quit") {
      setConfirmAction("quit");
      return;
    }
    setConfirmAction(null);
    onActionDone();
    void quitMilkyShell();
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 4, scale: 0.95 }}
      transition={SPRING_SPEC}
      style={{
        width: 215,
        borderRadius: 16,
        padding: 7,
        display: "flex",
        flexDirection: "column",
        gap: 3,
        zIndex: 30,
        background:
          "linear-gradient(160deg, rgba(16, 18, 28, 0.96) 0%, rgba(11, 13, 21, 0.98) 100%)",
        border: "1px solid rgba(255, 255, 255, 0.24)",
        backdropFilter: "blur(28px) saturate(185%)",
        WebkitBackdropFilter: "blur(28px) saturate(185%)",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,0.3), 0 18px 36px rgba(0,0,0,0.65)",
        ...style,
      }}
    >
      {POWER_ACTIONS.map((item) => {
        const awaitingConfirm = confirmAction === item.action;
        return (
          <button
            key={item.action}
            onClick={() => handleAction(item)}
            style={menuBtnStyle(awaitingConfirm, Boolean(item.danger))}
          >
            {awaitingConfirm ? <ShieldAlert size={13} /> : item.icon}
            <span>{awaitingConfirm ? `Confirm ${item.label}` : item.label}</span>
          </button>
        );
      })}

      <div
        style={{
          height: 1,
          background: "rgba(255,255,255,0.14)",
          margin: "3px 4px",
        }}
      />

      <button
        onClick={handleQuit}
        title="Restore Windows taskbar and exit MilkyShell"
        style={menuBtnStyle(confirmAction === "quit", false)}
      >
        {confirmAction === "quit" ? (
          <ShieldAlert size={13} />
        ) : (
          <XCircle size={13} />
        )}
        <span>
          {confirmAction === "quit" ? "Confirm Quit Shell" : "Quit MilkyShell"}
        </span>
      </button>
    </motion.div>
  );
}

function menuBtnStyle(confirm: boolean, danger: boolean): React.CSSProperties {
  return {
    border: "none",
    borderRadius: 10,
    padding: "7px 10px",
    background: confirm ? "rgba(239, 68, 68, 0.36)" : "transparent",
    color: danger ? "#fca5a5" : "#ffffff",
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 12,
    fontWeight: 600,
    cursor: "pointer",
    textAlign: "left",
    width: "100%",
  };
}
