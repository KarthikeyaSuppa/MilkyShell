import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { DesktopCanvas } from "./components/DesktopCanvas";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ShellOverlay } from "./components/ShellOverlay";

const layer = new URLSearchParams(window.location.search).get("layer");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary label={layer === "shell" ? "Bottom Dock" : "MilkyShell Desktop"}>
      {layer === "shell" ? <ShellOverlay /> : <DesktopCanvas />}
    </ErrorBoundary>
  </React.StrictMode>
);
