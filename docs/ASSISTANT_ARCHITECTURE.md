# MilkyShell Personalized Local LLM & Smartwatch Assistant Architecture

Designed specifically for **NVIDIA GeForce RTX 3050 Laptop GPU (4 GB VRAM)**, **16 GB System RAM**, **Python 3.11.9**, **Ollama (`0.40.x`)**, and MilkyShell's dual-window **Tauri v2 (Rust) + React 19** desktop shell.

---

## 1. Recommended Architecture: Hybrid Native-Rust + Ollama + Python Voice Sidecar

```
+-------------------------------------------------------------------------+
| MilkyShell Left Column -> Web Shortcuts -> [ MilkyWatch AI Widget ]     |
|  Faces: [Chat + Inline Tool Chips] | [Tools & History Log] | [Modes]    |
|  + Expandable Full Cockpit & 8-Phase Resource / Allowlist Inspector     |
+------------------------------------+------------------------------------+
                                     | Tauri IPC + Event Bridge
                                     v
+-------------------------------------------------------------------------+
| Rust Core (`src-tauri/src/assistant.rs`)                                |
|  1. Loopback Ollama Client (127.0.0.1:11434) -> streaming + `tools`     |
|  2. Safety Gate Engine -> Allowlist + Risk Tiers + [Allow / Deny] Queue |
|  3. Telemetry -> Real VRAM (`nvidia-smi`), RAM (`GlobalMemoryStatusEx`) |
|  4. Persistent Store -> `assistant_store.json` + `assistant_audit.jsonl`|
|  5. Export -> Phase 8 QLoRA `training_data.jsonl`                       |
+--------------------+---------------------------------+------------------+
                     |                                 | (Phases 5-8 Voice)
                     v                                 v
+------------------------------------+  +---------------------------------+
| Native Hands (Rust Win32 + UI)     |  | Python Sidecar (127.0.0.1:8765) |
| - Windows: Tile, Focus, Close,     |  | - Ears: faster-whisper (int8)   |
|   Show Desktop, Process Monitor    |  | - Voice: piper-tts              |
| - OS: Volume, Mute, Brightness,    |  | - Wake: openWakeWord + VAD      |
|   Wi-Fi, Bluetooth, Power, Media   |  | - Phase 8: QLoRA + Notes RAG    |
| - MilkyShell UI: Sticky Notes,     |  | (0 MB until user enables voice) |
|   Reminders, Opacity, Wallpaper,   |  |                                 |
|   Shortcuts, Focus Timer, Slots    |  |                                 |
+------------------------------------+  +---------------------------------+
```

### Why this architecture beats a pure-Python bot
1. **Zero cold-start lag (`~0 ms`) for UI & Desktop tools:** Text commands, system controls, window tiling, and MilkyShell widget mutations execute inside native Win32/Rust and React state without launching Python or duplicating Windows COM/WinRT logic.
2. **Respects the 4 GB VRAM ceiling strictly:** Direct Ollama `/api/generate` (`keep_alive: 0`) lets **Gaming** and **Idle** modes evict GPU weights instantaneously back to `0 GB VRAM`.
3. **Hard Safety Gate before execution:** Even if a compact `0.8B` or `2B` model hallucinates an unexpected tool call, Rust intercepts every call against `assistant_policy.json` (`safe_read`, `safe_action`, `confirm_required`) and pauses risky actions (`power_action`, `terminate_process`, `close_window`, unallowlisted executables) until explicitly confirmed in the Smartwatch card.
4. **Decoupled Voice & Fine-Tuning (`assistant-sidecar/`):** Heavy audio/ML dependencies (`faster-whisper`, `piper-tts`, `openwakeword`, `silero-vad`) stay isolated in a `uv` Python 3.11 `.venv` so MilkyShell's `.msi` / `.exe` stays lean and reliable.

---

## 2. Hardware & Resource Plan (4 GB VRAM + 16 GB RAM)

| Subsystem | Engine / Tool | Active Mode | Gaming Mode | Idle Mode |
|---|---|---:|---:|---:|
| **Brain (LLM)** | Ollama `qwen3.5:2b` (Q4) / `qwen3.5:0.8b` (CPU fallback) | ~2.5 GB VRAM | Unloaded (`0 GB` VRAM; optional `0.8b` CPU ~1 GB RAM) | Unloaded (`0 GB` VRAM) |
| **Hands (Tools)** | MilkyShell Rust Win32 + React UI Bridge | Built-in (~15 MB) | Built-in | Built-in |
| **Safety Gate** | Rust Policy Engine + `assistant_audit.jsonl` | Built-in (< 5 MB) | Built-in | Built-in |
| **Ears (Phase 5)** | `faster-whisper` (`base`, `int8` CPU) | ~300 MB RAM | Unloaded (`0 MB`) | Unloaded (`0 MB`) |
| **Voice (Phase 6)** | `piper-tts` (local) / Windows Web Speech fallback | ~100 MB RAM | Unloaded (`0 MB`) | Unloaded (`0 MB`) |
| **Wake (Phase 7)** | `openWakeWord` + `silero-vad` | ~60 MB RAM | ~60 MB (CPU) or Off | ~60 MB (CPU) |
| **Total GPU VRAM** | NVIDIA RTX 3050 Laptop (4096 MiB) | **~2.5 / 4.0 GB** | **0 GB** | **0 GB** |
| **Disk Footprint** | Ollama GGUFs + Whisper + Piper + Sidecar `.venv` | **~3.5–4.5 GB** | **~3.5–4.5 GB** | **~3.5–4.5 GB** |

---

## 3. 8-Phase Rollout Status in MilkyShell

1. **Phase 1 (Workshop & GPU Verify):** Ollama `v0.40.18` detected + RTX 3050 4 GB VRAM live telemetry wired (`nvidia-smi` + `/api/tags` + `/api/ps`). Pull `ollama pull qwen3.5:2b` and `ollama pull qwen3.5:0.8b`.
2. **Phase 2 (Local Brain & Memory):** Native loopback `/api/chat` client with streaming + persistent conversation history (`assistant_store.json`) and smartwatch UI right below Web Shortcuts.
3. **Phase 3 (Desktop & MilkyShell Hands):** 22+ structured JSON-schema tools across OS controls, window management (`SetWindowPos` tiling), system vitals, Sticky Notes, Calendar, Wallpaper, and Widget Transparency.
4. **Phase 4 (Safety Gate & Audit):** 3-tier classification (`safe_read`, `safe_action`, `confirm_required`), editable app allowlist, interactive `[Allow / Deny]` card, and persistent `assistant_audit.jsonl`.
5. **Phase 5 (Ears — Push-to-Talk STT):** Web Speech API immediate mic button + `assistant-sidecar/` `faster-whisper` `int8` `/stt` endpoint.
6. **Phase 6 (Voice — TTS):** Spoken toggle with `piper-tts` sidecar endpoint + immediate browser speech synthesis fallback.
7. **Phase 7 (Hands-Free Wake & Modes):** One-tap `Active` / `Gaming` (`0 GB` VRAM) / `Idle` switcher + auto-unload (`keep_alive: 0`) + `openWakeWord` hook point.
8. **Phase 8 (Make It Yours — QLoRA & Notes RAG):** One-click **Export Training JSONL** in the expanded Watch Cockpit to turn verified Chat + Tool Call logs into fine-tuning datasets for Unsloth/Colab -> GGUF -> Ollama, plus direct Sticky Notes search/retrieval tools.

---

## 4. Release Milestones (`v2.0` -> `v3.0`)

- **Version 2.0 (`feat/local-llm-assistant`):**
  - Personalized Wake Word (`"Wake up Milky"` recommended default + `"Wake up Daddy"` switchable option + prefix stripper + `/wake/config` Python sidecar hook)
  - Full **Calendar Events Control** (`list_reminders`, `add_calendar_reminder` with `today`/`tomorrow`, `update_calendar_reminder`, `delete_calendar_reminder` gated by confirmation)
  - Full **Sticky Notes CRUD** (`list_sticky_notes`, `create_sticky_note`, `update_sticky_note` for title/body/append/color/pin/popOut, `delete_sticky_note` gated by confirmation)
- **Version 2.1 (`feat/v2.1-app-dock-pinning`):**
  - Open applications via allowlist + installed-app matching and **Pin / Unpin applications directly to the Bottom Dock** (`list_pinned_dock_apps`, `pin_app_to_bottom_dock`, `unpin_app_from_bottom_dock`) with automatic `.exe` icon extraction.
- **Version 3.0 (`main`):**
  - Local SQLite WAL + FTS5 (`db.rs`), Safe Layout Mode + Panic Hotkey + Fullscreen Freeze Guard (`guardrails.rs`), Hardware Auto-Detect & 4-slot Model Manager, Groq Cloud Hybrid Router + Playground + Regex Secret Scanner, `faster-whisper` (`base.en` `int8` CPU) sidecar auto-start, Quarantined Read-Only Gmail (`gmail.rs`), `DOG` 1x/2x sandboxed widget dock (`SmartwatchDockWidget.tsx`), Windows Notifications (`notifications.rs`), Sticky Note bottom image strip & right-click menus, and Win32 taskbar/Start/icon polish.
