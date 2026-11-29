import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { DesktopCanvas } from "./components/DesktopCanvas";
import { ShellOverlay } from "./components/ShellOverlay";

const layer = new URLSearchParams(window.location.search).get("layer");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {layer === "shell" ? <ShellOverlay /> : <DesktopCanvas />}
  </React.StrictMode>
);
