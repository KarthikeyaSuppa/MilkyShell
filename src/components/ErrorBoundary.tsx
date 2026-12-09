import { Component, ErrorInfo, ReactNode } from "react";
import { AlertTriangle, RotateCcw, ShieldAlert } from "lucide-react";
import { triggerPanicRecovery } from "../lib/tauri";

interface ErrorBoundaryProps {
  label?: string;
  children: ReactNode;
  compact?: boolean;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMsg: string;
}

/**
 * Crash-safe React ErrorBoundary so individual widgets or overlay errors
 * never lock out the user's desktop shell.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMsg: "",
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMsg: error?.message || "Unexpected UI error",
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error is safely isolated to this component boundary
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="glossy-panel-dark"
        style={{
          borderRadius: 18,
          padding: this.props.compact ? 10 : 16,
          display: "flex",
          flexDirection: "column",
          gap: 8,
          border: "1px solid rgba(248, 113, 113, 0.45)",
          background: "rgba(30, 14, 18, 0.88)",
          color: "#ffffff",
          pointerEvents: "auto",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color: "#fca5a5" }}>
          <AlertTriangle size={14} />
          <span>{this.props.label || "Component"} paused safely</span>
        </div>
        <div style={{ fontSize: 11, color: "rgba(255,255,255,0.72)", wordBreak: "break-word" }}>
          {this.state.errorMsg}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            onClick={() => this.setState({ hasError: false, errorMsg: "" })}
            style={{
              border: "1px solid rgba(255,255,255,0.22)",
              background: "rgba(255,255,255,0.12)",
              color: "#ffffff",
              borderRadius: 9,
              padding: "5px 10px",
              fontSize: 11,
              fontWeight: 620,
              display: "flex",
              alignItems: "center",
              gap: 5,
              cursor: "pointer",
            }}
          >
            <RotateCcw size={11} />
            <span>Reset Widget</span>
          </button>
          {!this.props.compact && (
            <button
              onClick={() => void triggerPanicRecovery()}
              style={{
                border: "1px solid rgba(248, 113, 113, 0.45)",
                background: "rgba(239, 68, 68, 0.25)",
                color: "#fecaca",
                borderRadius: 9,
                padding: "5px 10px",
                fontSize: 11,
                fontWeight: 620,
                display: "flex",
                alignItems: "center",
                gap: 5,
                cursor: "pointer",
              }}
            >
              <ShieldAlert size={11} />
              <span>Restore Windows Taskbar</span>
            </button>
          )}
        </div>
      </div>
    );
  }
}
