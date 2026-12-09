# MilkyShell (`v3.1.1`)

A lightweight, native-speed Windows 11 desktop shell overlay, smart workspace, and **hybrid local-first Desktop AI assistant** built with **Tauri v2**, **Rust (Win32 / WinRT / WASAPI / SQLite WAL+FTS5)**, **React 19**, **TypeScript**, and **Framer Motion**.

![MilkyShell Desktop Environment Showcase](docs/images/milkyshell-showcase.jpg)

---

## Intent

MilkyShell was created to deliver an ultra-responsive, translucent Windows 11 desktop shell and local-first AI assistant that runs cleanly on consumer laptops (such as RTX 3050 4 GB VRAM systems) without altering critical Windows registry shell keys (`Winlogon\Shell`), while keeping personal data, notes, and audit trails stored locally in SQLite.

---

## Highlights (`v3.1.1`)

### What's New (`v3.0.0` → `v3.1.1`)
- **Online Groq Tool Pipeline & Automatic Local Fallback (`v3.1.0`–`v3.1.1`)** — Strict TLS 1.2/1.3 HTTPS client (`run_windows_https_json`) powering Groq tool calling (`run_groq_chat_turn` + `run_hybrid_chat_turn`), Groq Whisper (`whisper-large-v3-turbo`) STT, live Cloud Transition Diagnostics, Whisper silence hallucination suppression (`verbose_json` segment quality gating + `is_whisper_hallucination`), and in-sheet scrollable note image attachments.
- **Two-Stage Hands-Free Voice (`v3.1.0`–`v3.1.1`)** — Native WASAPI multi-mic capture (`voice.rs`) with adaptive VAD, Bluetooth/earphone priority, and `"Wake up <word> ... dot"` hands-free accumulation + submit cues.
- **SQLite (`WAL` + `FTS5`) Crash-Safe Persistence & Error Boundaries (`db.rs`, `ErrorBoundary.tsx`)** — Stores notes, reminders, layouts, widget storage/version vault, personal vocabulary, and audit logs cleanly in `milkyshell.db` with automatic JSON migration and FTS5 full-text triggers.
- **Safety & System Guardrails (`guardrails.rs`)** — Global **`Ctrl+Alt+Shift+Esc` Panic Hotkey** (hides overlay, unloads Ollama VRAM via `keep_alive: 0`, restores taskbar/`explorer.exe`), 15-second double-crash **Safe Layout Mode**, smart **Fullscreen / Gaming Freeze Guard** (`SHQueryUserNotificationState` + `!is_zoomed && !has_caption`), and a strict **3-Tier Execution Gate** (**Green** Auto-Run / **Yellow** Confirmation Modal / **Red** Hard-Blocked).
- **Hybrid AI Router, Multi-Provider Coder & Hardware Auto-Detect (`assistant.rs`, `AssistantExpandedModal.tsx`)** — Auto-detects CPU cores, RAM, and GPU VRAM (`sysinfo`, `nvml-wrapper`, DXGI fallback) with 1-Click presets and 4 independent model slots (**Ears STT**, **Brain LLM**, **Voice TTS**, **Widget Coder**), **46 structured desktop/UI tool schemas**, **Personal Vocabulary**, configurable **Push-to-Talk hotkey recorder**, **Dedicated Coding API presets** (Google Gemini AI Studio, OpenRouter `:free`, Cerebras, Mistral, Groq Cloud, and Local Ollama) scrubbed by a **Rust Regex Secret Scanner**, and a built-in **Desktop Tools & Guide** tab inside Settings.
- **Zero-VRAM Loopback Whisper Sidecar & SAPI Guard (`voice.rs`, `assistant-sidecar/server.py`)** — Auto-starts local `faster-whisper` (`tiny.en` / `base.en` `int8` CPU) on `127.0.0.1:8765`, auto-wakes Ollama on voice commands, and safely guards missing Windows SAPI recognizers.
- **`DOG` Sandboxed Widget Dock, Quick Draft Mail, Notes Images & Shell Controls** —
  - **`DOG` (1x Square / 2x Wide) Widget Dock (`SmartwatchDockWidget.tsx`)**: 4-way swipe (`trackpad` / `PgUp` / `PgDn`) vibe-coded `<iframe sandbox="allow-scripts">` micro-app deck with HTML fence/truncation recovery, keyword RAG templates (`widget_rag.rs`), 3-version Rollback Vault & SQLite Data Diode (`widget_storage`), plus **Spaces** website launcher dock.
  - **Sticky Notes Images, Right-Click Menu & Quick Draft Mail (`StickyNotesHub.tsx`, `FloatingStickyNote.tsx`, `noteImages.ts`)**: Scrollable in-note image previews (`Ctrl+V` / drag-drop / file picker), portaled right-click context menus (`clampPopupPosition`), and Blue/Green swap dots linking **Notes ↔ Gmail Quick Draft Composer (`compose_email_draft`)**.
  - **Windows 11 Shell Polish, Power Timer & DPI Scaling**: Top-middle **Power Timer (`shutdown -s -t` / `-f` / Sleep / `shutdown -a`)** modal, persistent native taskbar hide lock with top-right **Eye** toggle next to Date & Time, race-free `Ctrl+Alt+Q` taskbar restore, DPI-responsive scaling, **Notifications Center (`notifications.rs`)**, arrow-free Start Menu `.lnk` + UWP `SystemSettings.exe` icon resolution, and right-click **`Win+X` menu** on Start.

### Core Desktop Shell & Smartwatch AI Experience
- **Milk-White Boot Curtain** — Launches over a `#ffffff` → `#eceae2` glass curtain with the calligraphic `hello` Lottie intro while wallpaper, icons, and persisted SQLite state hydrate underneath.
- **Non-Intrusive Top-Gap HUD** — Houses the **widget background transparency slider** and **Power menu** (top-left) plus live **day / date / clock** and **Taskbar Eye** (top-right) on the `desktop-canvas` (`HWND_BOTTOM`) layer so open app **Minimize / Maximize / Close** buttons stay unobstructed.
- **Click-to-Select Background Transparency** — Click any panel (`Left Dock`, `Quick Folders`, `Web Shortcuts`, `AI Watch`, `Sticky Notes`, `Calendar`, `Wallpaper`, `DOG Dock`, or `Bottom Dock`) to adjust **only that widget's glass background** (`0%–100%`) while keeping text, dates, icons, and notes crisp at full opacity.
- **Full Windows 11 Taskbar & Switcher Controls** — Floating bottom pill dock with Start Menu app scanner, merged pinned + running apps, **Windows GSMTC** media player, **2-Page Quick Settings** (Wi-Fi, Bluetooth, Brightness, Volume, Night Light, Cast, Project), **`^` Background Tasks**, **Show Desktop**, and global **`Alt+Tab` Glossy Window Switcher & Win32 `SetWindowPos` Auto-Tiling** (`Side by Side`, `Grid`, `Focus Split`, `Cascade`).

---

## Feature Screenshots

<p align="center">
  <img src="docs/images/milkyshell-ai-watch.png" alt="AI Watch Modes face with VRAM budget and Bluetooth/Earphone Mic selector" width="100%" />
  <br />
  <em><strong>MilkyWatch Modes &amp; Audio Routing:</strong> Switch Active / Gaming (0 GB VRAM) / Idle modes, monitor VRAM &amp; RAM, toggle Wake Word, and route Bluetooth / Wired Earphones / System Mics.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-ai-cockpit.png" alt="MilkyWatch AI Cockpit Resources, Wake Word, Microphone Routing and Auto-Update" width="100%" />
  <br />
  <em><strong>MilkyWatch AI Cockpit:</strong> Local Ollama models, Wake Word selector, WASAPI Mic Boost &amp; Live Meter, and Built-In GitHub Auto-Updater.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-switcher.png" alt="Global Alt+Tab Glossy Window Switcher and Win32 Auto-Tiling layouts" width="100%" />
  <br />
  <em><strong>Global <code>Alt+Tab</code> Window Switcher &amp; Auto-Tiling:</strong> Switch live windows or auto-tile in Side by Side, Grid, Focus Split, or Cascade inside safe workspace bounds.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-quick-settings.png" alt="2-page Windows 11 Quick Settings Control Center" width="100%" />
  <br />
  <em><strong>2-Page Quick Settings Center:</strong> Live Wi-Fi, Bluetooth toggle, Energy Saver, Brightness, Core Audio Volume, and battery telemetry.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-transparency.png" alt="Per-widget background transparency targeting Calendar at 25%" width="100%" />
  <br />
  <em><strong>Click-to-Select Glass Opacity:</strong> Clicking Calendar targets only its glass background (25%) while keeping text, dates, and surrounding widgets sharp.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-boot.png" alt="MilkyShell milk-white hello boot curtain" width="80%" />
  <br />
  <em>Milk-white boot curtain with Lottie wordmark intro.</em>
</p>

---

## Installing, Updating & Using on Another PC

Another Windows PC **does not need Node.js, Rust, Python, or Visual Studio** once you install the release `.exe` or `.msi`.

### Target PC Requirements
- **Windows 11** (64-bit) — Microsoft Edge **WebView2 Runtime** is built in by default.  
  *(On Windows 10, Tauri's NSIS/MSI installer automatically ensures WebView2 Runtime is installed.)*

### Option A: Download Prebuilt Installer / Auto-Update
1. Download the latest `MilkyShell_3.1.1_x64-setup.exe` or `MilkyShell_3.1.1_x64_en-US.msi` from [GitHub Releases](https://github.com/KarthikeyaSuppa/MilkyShell/releases).
2. Or build installers locally with:
   ```powershell
   npm run tauri build
   ```
   Tauri outputs native Windows packages under `src-tauri/target/release/bundle/`:
   - **NSIS Setup Installer:** `src-tauri/target/release/bundle/nsis/MilkyShell_3.1.1_x64-setup.exe`
   - **Windows MSI Installer:** `src-tauri/target/release/bundle/msi/MilkyShell_3.1.1_x64_en-US.msi`
   - **Direct Executable:** `src-tauri/target/release/milkyshell.exe`

Once installed, open **Start Menu → Settings (`⚙`)** or **MilkyWatch Cockpit → Resources** anytime to **Check Updates** and install new GitHub Releases in one click.

### Uninstalling, Quitting & Reverting Back to Windows
- **Uninstall (`.msi` or `-setup.exe`):** Open **Windows Settings → Apps → Installed apps**, choose **MilkyShell**, and click **Uninstall**—or run the `.msi` again and select **Remove**.
- **Quit anytime without rebooting:** Press `Ctrl + Alt + Q`, choose **Quit MilkyShell** in the top-gap or Start Menu **Power** menu, or right-click the MilkyShell system tray icon → **Restore Windows Taskbar & Quit**. Windows' native taskbar (`Shell_TrayWnd`) is immediately restored.
- **Reboot behavior:** MilkyShell never modifies `Winlogon\Shell`. Restarting boots back into normal Windows 11 unless **Launch MilkyShell when Windows starts** is turned ON in **Start Menu → Settings (`⚙`)**.

---

## Controls, Hotkeys & AI Commands

### Desktop Shell Hotkeys & Actions
| Action | How |
| --- | --- |
| **Voice Wake Word** | Say `"Wake up <word>"` + command, or pause for the armed beep/pill and end with `"dot"` |
| **Push-to-Talk Mic** | Click the **Mic** icon in AI Watch (or custom PTT hotkey) |
| **Adjust single widget background** | Click any widget panel → drag the top-left transparency slider |
| **Switch back to All Widgets** | Click empty wallpaper background or click the top-left target pill |
| **Power Menu (Lock / Sleep / Shutdown / Quit)** | Click **Power** beside the top-left slider, or **⏻** in Start Menu |
| **Window Switcher & Auto-Tiling** | Press `Alt + Tab` (or `Alt + \``) or click the **Switcher** icon on the dock |
| **Show Desktop / Minimize Open Apps** | Click the **Monitor** button on the right side of the bottom pill dock |
| **Background Apps & Hidden Tasks** | Click the **`^`** chevron in the bottom dock |
| **Pin / Unpin / Focus / Close Dock Apps** | Right-click any app icon in the bottom dock, use Start Menu, or ask AI |
| **Right-Click Windows `Win+X` Menu** | Right-click the **Start** icon in the bottom dock |
| **Temporarily show/hide Windows taskbar** | Click the **Eye** icon in the top-right HUD beside Date & Time |
| **Panic Hotkey / Safe Escape** | Press `Ctrl + Alt + Shift + Esc` to immediately restore Explorer/taskbar & unload Ollama VRAM |
| **Reload / Quit & Restore Taskbar** | `Ctrl + Alt + R` to reload · `Ctrl + Alt + Q` (or Tray menu) to restore taskbar & quit |

### AI Watch Quick `/cmd` Shortcuts *(Instant Even Offline)*
| Command | Action |
| --- | --- |
| `/time` or `/date` | Read authoritative OS local weekday, date, year, and time |
| `/vitals` | Live RAM, GPU VRAM, Wi-Fi SSID, volume, brightness, and battery |
| `/note Title \| Body` / `/editnote` / `/delnote` | Create, modify/append, or delete Sticky Notes |
| `/remind Title \| today \| 18:30` / `/editremind` / `/delremind` | Manage Calendar events (`today`, `tomorrow`, weekdays, or `YYYY-MM-DD`) |
| `/open <app>` / `/openpin <app>` / `/pin <app>` / `/unpin <app>` / `/dock` | Open apps and manage Bottom Dock pins via Safety Gate |
| `/tile grid` / `side-by-side` / `focus-split` / `cascade` | Auto-tile open desktop windows inside safe bounds |
| `/vol 60` / `/bright 80` / `/mute` | Adjust system audio & display brightness |
| `/mode active` / `gaming` / `idle` | Switch VRAM budget (`Gaming` unloads GPU VRAM back to `0 GB`) |

### Local Storage Layout (`%APPDATA%\com.karthikeya.milkyshell\`)
```text
%APPDATA%\com.karthikeya.milkyshell\
├── milkyshell.db         # SQLite WAL + FTS5 database (notes, reminders, dock, shortcuts, chats, audit logs, widget vault)
├── layout.json           # Persisted window/layout state snapshot
├── custom_widgets/       # Stored custom micro-widget assets
├── wallpapers/           # Imported local wallpaper assets
└── training_data.jsonl   # Optional Phase 8 QLoRA fine-tuning export
```

---

## Optional Local LLM (`Ollama`) & Whisper Voice Sidecar

### 1. Local LLM Brain (`Ollama`)
MilkyWatch connects natively over loopback `http://127.0.0.1:11434`:
```powershell
ollama pull qwen3.5:2b     # Active Mode (~2.5 GB VRAM GPU)
ollama pull qwen3.5:0.8b   # Gaming Mode (~1 GB RAM CPU fallback; 0 GB VRAM)
```

### 2. Optional `faster-whisper` Voice Sidecar (`assistant-sidecar/`)
Built-in Windows WASAPI + SAPI works **out of the box** with zero Python setup. For offline `faster-whisper` (`tiny.en` / `base.en` CPU `int8`) transcription on `127.0.0.1:8765`:
```powershell
cd assistant-sidecar
uv venv .venv --python 3.11
.\.venv\Scripts\Activate.ps1
uv pip install -r requirements.txt
python server.py
```
*(See [docs/ASSISTANT_ARCHITECTURE.md](docs/ASSISTANT_ARCHITECTURE.md) for the full 8-Phase architecture & resource plan.)*

---

## Requirements & Developer Setup (Building From Source)

### Toolchain & Stack Versions
- **Node.js:** `>= 18` + `npm`
- **Rust:** `edition = "2021"` (`tauri = "2"`, `windows = "0.61"`, `rusqlite = "0.32"`, `sysinfo = "0.32"`, `nvml-wrapper = "0.10"`, `cpal = "0.15"`, `hound = "3.5"`)
- **Frontend:** `react` `^19.1.0`, `typescript` `^5.8.3`, `vite` `^6.3.5`, `framer-motion` `^12.18.1`, `@tauri-apps/api` `^2.9.0`
- **C++ Build Tools:** Microsoft Visual Studio Build Tools (*Desktop development with C++* + Windows 10/11 SDK)
- **Sidecar (optional):** Python `3.11`, `fastapi>=0.115.0`, `uvicorn>=0.32.0`, `faster-whisper>=1.1.0`

### Clone, Run & Test
```powershell
git clone https://github.com/KarthikeyaSuppa/MilkyShell.git
cd MilkyShell
npm install

# Run live dual-window desktop shell (Vite on :1420 + Tauri Rust)
npm run tauri dev

# TypeScript build + Rust unit & hardware tests
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --offline

# Build production .exe & .msi installers
npm run tauri build
```

---

## Architecture & Repository Layout

```text
MilkyShell/
├── .agent/rules/milkyshell.md         # Project guidelines
├── assistant-sidecar/                 # Optional FastAPI Whisper STT / Piper TTS / wake sidecar
│   ├── phase1_smoke.py                # GPU, RAM & Ollama health check
│   ├── requirements.txt
│   └── server.py                      # Loopback 127.0.0.1:8765 (/stt/transcribe_bytes, /tts/speak, /wake/config)
├── docs/
│   ├── ASSISTANT_ARCHITECTURE.md
│   └── images/                        # Showcase & feature screenshots
├── public/                            # Static boot assets (Hello (apple).lottie, dotlottie-player.wasm)
├── src/                               # React 19 + TypeScript frontend
│   ├── components/                    # 22 UI components (DesktopCanvas, ShellOverlay, StickyNotesHub,
│   │                                  # FloatingStickyNote, GlossyCalendar, SmartwatchDockWidget,
│   │                                  # AssistantWatchWidget, AssistantExpandedModal, QuickSettingsPopover,
│   │                                  # StartMenuPopover, WindowSwitcherOverlay, WallpaperLayer, WidgetSlot, etc.)
│   ├── hooks/useMilkyAssistant.ts     # Ollama/Groq hybrid loop, Safety Gate, voice events & updater hook
│   ├── lib/                           # assistantTools.ts (46 tools), autoArrange.ts, glassStyle.ts,
│   │                                  # noteImages.ts, noteThemes.ts, wallpapers.ts, tauri.ts
│   └── types/shell.ts                 # Shared TypeScript interfaces
├── src-tauri/                         # Rust + Tauri v2 native Windows backend
│   ├── src/                           # 15 Rust modules (lib, db, guardrails, assistant, voice,
│   │                                  # widget_rag, apps, windows_mgr, system, media, notifications,
│   │                                  # updater, gmail, state, main)
│   ├── Cargo.toml
│   └── tauri.conf.json
├── package.json
└── vite.config.ts
```

---

## Version Changes & Changelog

- **`v3.1.1` (Dec 9, 2026):** Whisper silence hallucination suppression (`verbose_json` segment gating, `is_whisper_hallucination`), tightened WASAPI VAD, and in-sheet scrollable note image previews.
- **`v3.1.0` (Dec 9, 2026):** Online Groq tool-calling pipeline + Groq Whisper STT, two-stage `"wake up <word> ... dot"` voice submission, portaled Sticky Notes context menus, Gmail Quick Draft Composer (`compose_email_draft`), and sub-tabbed Settings UI.
- **`v3.0.2` (Dec 9, 2026):** Windows HTTPS TLS 1.2/1.3 & `.NET Exception.InnerException` unwrapping, automatic Cloud → Ollama fallback, and One-Click Offline RAG Starter in DOG builder.
- **`v3.0.1` (Dec 9, 2026):** DOG keyword RAG + Hydration/Nothing/Timer templates (`widget_rag.rs`), non-reloading Data Diode runtime, and per-card AI refinement.
- **`v3.0.0` (Dec 9, 2026):** SQLite WAL + FTS5 migration (`db.rs`), `guardrails.rs` Panic/Fullscreen guards, hardware auto-detect + hybrid Groq/Coder router, `DOG` widget dock, Notes image attachments, Power Timer, taskbar lock + Eye toggle, Notifications Center, and `Win+X` menu.
- **`v2.1.0` (Dec 8, 2026):** Native WASAPI multi-device microphone capture, Win32 `GetLocalTime()` sync, bottom dock pinning tools, bundle splitting, and GitHub Releases self-updater.
- **`v2.0.0` (Nov 29–30, 2026):** MilkyWatch smartwatch AI card, 4-tab Cockpit, Safety Gate, and Calendar/Notes CRUD.
- **`v1.0.0`–`v1.1.0` (Nov 29, 2026):** Dual-window glass desktop workspace, boot curtain, per-widget transparency, Start Menu, Quick Settings, and `Alt+Tab` window switcher + auto-tiling.

---

## License

Copyright (c) 2026 Karthikeya Suppa. **All Rights Reserved.** See [LICENSE](LICENSE) for details.
