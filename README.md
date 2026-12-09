# MilkyShell (`v3.1.1`)

A lightweight, native-speed Windows 11 desktop shell overlay, smart workspace, and **hybrid local-first Desktop AI assistant** built with **Tauri v2**, **Rust (Win32 / WinRT / WASAPI / SQLite WAL+FTS5)**, **React 19**, **TypeScript**, and **Framer Motion**.

![MilkyShell Desktop Overview](docs/images/milkyshell-desktop.png)

---

## Highlights (v2.1 → v3.0.0)

### What's New in `v3.0.0`
- **SQLite (`WAL` + `FTS5`) Crash-Safe Persistence & React Error Boundaries (`db.rs`, `ErrorBoundary.tsx`)** — Migrated notes, reminders, layouts, widget storage/version vault, personal vocabulary, and audit logs cleanly to local SQLite with automatic JSON migration and FTS5 full-text triggers.
- **Safety & System Guardrails (`guardrails.rs`)** — Global **`Ctrl+Alt+Shift+Esc` Panic Hotkey** (hides overlay, unloads Ollama VRAM via `keep_alive: 0`, restores taskbar/`explorer.exe`), 15-second double-crash **Safe Layout Mode**, smart **Fullscreen / Gaming Freeze Guard** (`SHQueryUserNotificationState` + `!is_zoomed && !has_caption` check so maximized browser windows keep the Bottom Dock intact), and a strict **3-Tier Execution Gate** (**Green** Auto-Run / **Yellow** Confirmation Modal / **Red** Hard-Blocked).
- **Hybrid AI Router, Multi-Provider Coder & Hardware Auto-Detect (`assistant.rs`, `AssistantExpandedModal.tsx`)** — Auto-detects CPU cores, RAM, and GPU VRAM (`sysinfo`, `nvml-wrapper`, DXGI fallback) with 1-Click presets and 4 independent model slots (**Ears STT**, **Brain LLM**, **Voice TTS**, **Widget Coder**), **45 structured desktop/UI tool schemas**, **Personal Vocabulary**, configurable **Push-to-Talk hotkey recorder**, **Dedicated Coding API presets** (Google Gemini AI Studio, OpenRouter `:free`, Cerebras, Mistral, Groq Cloud kept separately, and Local Ollama) scrubbed by a **Rust Regex Secret Scanner**, and a built-in **Desktop Tools & Guide** tab inside Settings.
- **Zero-VRAM Loopback Whisper Sidecar & SAPI Guard (`voice.rs`, `assistant-sidecar/server.py`)** — Auto-starts local `faster-whisper` (`base.en` `int8` CPU) on `127.0.0.1:8765`, auto-wakes Ollama on voice commands, safely guards missing Windows SAPI recognizers, and routes Bluetooth/earphone/driver microphones reliably.
- **`DOG` Sandboxed Widget Dock, Quarantined Gmail, Notes Images & Shell Controls** —
  - **`DOG` (1x Square / 2x Wide) Widget Dock (`SmartwatchDockWidget.tsx`)**: 4-way swipe (`trackpad` / `PgUp` / `PgDn`) vibe-coded `<iframe sandbox="allow-scripts">` micro-app deck with robust HTML fence/truncation recovery (`max_tokens >= 4096`), 3-version Rollback Vault & SQLite Data Diode (`widget_storage`).
  - **Sticky Notes Images & Right-Click Menu (`StickyNotesHub.tsx`, `FloatingStickyNote.tsx`, `noteImages.ts`)**: Bottom thumbnail image strip (`Ctrl+V` / drag-drop / file picker) below `<textarea>`, uncluttered headers with note actions moved to right-click context menu, plus Blue/Green swap dots linking **Notes ↔ Quarantined Read-Only Gmail (`gmail.rs`, `tools: []`)**.
  - **Windows 11 Shell Polish, Power Timer & DPI Scaling**: Top-middle **Power Timer (`shutdown -s -t 3600` / `-f` / Sleep / `shutdown -a`)** centered modal, persistent native taskbar hide lock with top-right **Eye** toggle next to Date & Time, race-free `Ctrl+Alt+Q` taskbar restore, DPI-responsive scaling (`Bottom Dock`, `Widgets`, `Alt+Tab Switcher`), **Notifications Center (`notifications.rs`)**, arrow-free Start Menu `.lnk` + UWP `SystemSettings.exe` icon resolution, and right-click **`Win+X` menu** on Start.

### Earlier Core Milestones (`v2.0` + `v2.1.0`)
- **MilkyWatch Smartwatch AI (`v2.0` + `v2.1.0`)** — Compact smartwatch-inspired AI card right below **Web Shortcuts** with three faces (**Chat**, **Tools History & Policy**, **Modes & Vitals**) plus an expandable **MilkyWatch AI Cockpit** modal. Powered locally by **Ollama** (`qwen3.5:2b` / `qwen3.5:0.8b`) with streaming responses, inline tool execution badges, and a **Safety Gate** (`Allow / Deny` prompt + `audit_logs`).
- **Hands-Free Wake Word & Multi-Device Native Voice Capture (`v2.1.0`)** — Built-in **Windows WASAPI capture (`voice.rs`)** with automatic device priority across **Bluetooth headsets (`Hands-Free AG / LE Audio`), wired 3.5mm/USB earphones, USB mics, and system audio drivers**, 16 kHz resampling, adaptive noise-floor VAD, live RMS voice meter, and **`"Wake up Milky"`** *(recommended default)* / **`"Wake up Daddy"`** armed command capture.
- **Accurate Everyday Date & Time (`v2.1.0`)** — Backed natively by Win32 `GetLocalTime()` (`read_local_datetime`), keeping **Top-Gap Clock** and **Glossy Calendar** synced across sleep/resume and midnight rollovers.
- **Built-In GitHub Auto-Updater (`v2.1.0`)** — Automatically checks [GitHub Releases](https://github.com/KarthikeyaSuppa/MilkyShell/releases) for newer versions and downloads/launches verified `.msi` / `-setup.exe` updates cleanly from **Start Menu → Settings (`⚙`)** or **MilkyWatch Cockpit → Resources**.

### Core Desktop Shell Workspace
- **Milk-White Boot Curtain** — Launches cleanly over a `#ffffff` → `#eceae2` glass curtain with the calligraphic `hello` Lottie intro while wallpaper, icons, and persisted state hydrate underneath.
- **Non-Intrusive Top-Gap HUD** — Houses the **widget background transparency slider** and **Power menu** (top-left) plus live **day / date / clock** (top-right) on the `desktop-canvas` (`HWND_BOTTOM`) layer so open app **Minimize / Maximize / Close** buttons stay 100% unobstructed.
- **Click-to-Select Background Transparency** — Click any panel (`Left Dock`, `Quick Folders`, `Web Shortcuts`, `AI Watch`, `Sticky Notes`, `Calendar`, `Wallpaper`, or `Bottom Dock`) to adjust **only that widget's glass background** (`0%–100%`) while keeping text, dates, icons, and notes crisp at full opacity.
- **Full Windows 11 Taskbar & Switcher Controls** — Floating bottom pill dock with Start Menu app scanner, merged pinned + running apps, **Windows GSMTC** media player, **2-Page Quick Settings** (Wi-Fi, Bluetooth, Brightness, Volume, Night Light, Cast, Project), **`^` Background Tasks**, **Show Desktop**, and global **`Alt+Tab` Glossy Window Switcher & Win32 `SetWindowPos` Auto-Tiling** (`Side by Side`, `Grid`, `Focus Split`, `Cascade`).

---

## Screenshots

<p align="center">
  <img src="docs/images/milkyshell-ai-watch.png" alt="AI Watch Modes face with RTX 3050 VRAM budget and Bluetooth/Earphone Mic selector" width="100%" />
  <br />
  <em><strong>MilkyWatch Modes &amp; Audio Routing:</strong> Switch Active / Gaming (0 GB VRAM) / Idle modes, monitor RTX 3050 VRAM &amp; RAM, toggle Wake Word, and route Bluetooth / Wired Earphones / System Mics.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-ai-cockpit.png" alt="MilkyWatch AI Cockpit v2.1.0 Resources, Wake Word, Microphone Routing and Auto-Update" width="100%" />
  <br />
  <em><strong>MilkyWatch AI Cockpit (v2.1.0):</strong> Local Ollama models (<code>qwen3.5:2b</code> &amp; <code>0.8b</code>), Wake Word selector (<code>Wake up Milky</code> / <code>Wake up Daddy</code>), WASAPI Mic Boost &amp; Live Meter, and Built-In GitHub Auto-Updater.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-switcher.png" alt="Global Alt+Tab Glossy Window Switcher and Win32 Auto-Tiling layouts" width="100%" />
  <br />
  <em><strong>Global <code>Alt+Tab</code> Window Switcher &amp; Auto-Tiling:</strong> Switch live windows or auto-tile in Side by Side, Grid, Focus Split, or Cascade inside safe workspace bounds.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-quick-settings.png" alt="2-page Windows 11 Quick Settings Control Center" width="100%" />
  <br />
  <em><strong>2-Page Quick Settings Center:</strong> Live Wi-Fi SSID, Bluetooth radio toggle, Energy Saver, Brightness, Core Audio Volume, and battery telemetry.</em>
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

### Option A: Download Prebuilt Installer / Auto-Update (Recommended)
1. Download the latest `MilkyShell_3.1.1_x64-setup.exe` or `MilkyShell_3.1.1_x64_en-US.msi` from [GitHub Releases](https://github.com/KarthikeyaSuppa/MilkyShell/releases).
2. Or build installers locally with:
```powershell
npm run tauri build
```
Tauri outputs native Windows packages under `src-tauri/target/release/bundle/`:
- **NSIS Setup Installer**: `src-tauri/target/release/bundle/nsis/MilkyShell_3.1.1_x64-setup.exe`
- **Windows MSI Installer**: `src-tauri/target/release/bundle/msi/MilkyShell_3.1.1_x64_en-US.msi`
- **Direct Executable**: `src-tauri/target/release/milkyshell.exe`

Once installed, open **Start Menu → Settings (`⚙`)** or **MilkyWatch Cockpit → Resources** anytime to **Check Updates** and install new GitHub Releases in one click.

### Uninstalling, Quitting & Reverting Back to Windows
- **Uninstall (`.msi` or `-setup.exe`)**: Open **Windows Settings → Apps → Installed apps** (or *Control Panel → Programs and Features*), choose **MilkyShell**, and click **Uninstall**—or run the `.msi` again and select **Remove**.
- **Quit anytime without rebooting**: Press `Ctrl + Alt + Q`, choose **Quit MilkyShell** in the top-gap or Start Menu **Power** menu, or right-click the MilkyShell system tray icon → **Restore Windows Taskbar & Quit**. Windows' native taskbar (`Shell_TrayWnd`) is immediately restored.
- **Reboot behavior**: MilkyShell never modifies `Winlogon\Shell`. Restarting boots back into normal Windows 11 unless **Launch MilkyShell when Windows starts** is turned ON in **Start Menu → Settings (`⚙`)**.

---

## Controls, Hotkeys & AI Commands

### Desktop Shell Hotkeys & Actions
| Action | How |
| --- | --- |
| **Voice Wake Word** | Say `"Wake up Milky"` *(or `"Wake up Daddy"`)* + command, or pause for the armed beep/pill |
| **Push-to-Talk Mic** | Click the **Mic** icon in AI Watch (`Works with Bluetooth, Wired Earphones & System Drivers`) |
| **Adjust single widget background** | Click any widget panel → drag the top-left transparency slider |
| **Switch back to All Widgets** | Click empty wallpaper background or click the top-left target pill |
| **Power Menu (Lock / Sleep / Shutdown / Quit)** | Click **Power** beside the top-left slider, or **⏻** in Start Menu |
| **Window Switcher & Auto-Tiling** | Press `Alt + Tab` (or `Alt + \``) or click the **Switcher** icon on the dock |
| **Show Desktop / Minimize Open Apps** | Click the **Monitor** button on the right side of the bottom pill dock |
| **Background Apps & Hidden Tasks** | Click the **`^`** chevron in the bottom dock |
| **Pin / Unpin / Focus / Close Dock Apps** | Right-click any app icon in the bottom dock, use Start Menu, or ask AI |
| **Right-Click Windows `Win+X` Menu** | Right-click the **Start** icon in the bottom dock (`Terminal`, `Task Manager`, `Settings`, `Device Manager`, etc.) |
| **Temporarily show/hide Windows taskbar** | Click the **Eye** icon in the top-right HUD beside Date & Time |
| **Panic Hotkey / Safe Escape** | Press `Ctrl + Alt + Shift + Esc` to immediately restore Explorer/taskbar & unload Ollama VRAM |
| **Reload / Quit & Restore Taskbar** | `Ctrl + Alt + R` to reload · `Ctrl + Alt + Q` (or Tray menu) to restore taskbar & quit |

### AI Watch Quick `/cmd` Shortcuts *(Instant Even Offline)*
| Command | Action |
| --- | --- |
| `/time` or `/date` | Read authoritative OS local weekday, date, year, and time |
| `/vitals` | Live RAM, RTX GPU VRAM, Wi-Fi SSID, volume, brightness, and battery |
| `/note Title \| Body` / `/editnote` / `/delnote` | Create, modify/append, or delete Sticky Notes |
| `/remind Title \| today \| 18:30` / `/editremind` / `/delremind` | Manage Calendar events (`today`, `tomorrow`, weekdays, or `YYYY-MM-DD`) |
| `/open <app>` / `/openpin <app>` / `/pin <app>` / `/unpin <app>` / `/dock` | Open apps and manage Bottom Dock pins via Safety Gate |
| `/tile grid` / `side-by-side` / `focus-split` / `cascade` | Auto-tile open desktop windows inside safe bounds |
| `/vol 60` / `/bright 80` / `/mute` | Adjust system audio & display brightness |
| `/mode active` / `gaming` / `idle` | Switch VRAM budget (`Gaming` unloads GPU VRAM back to `0 GB`) |

All persisted user preferences and AI logs live under:
```text
%APPDATA%\com.karthikeya.milkyshell\
├── state.json            # Widgets, wallpaper, pinned apps, notes, reminders & opacity
├── assistant_store.json  # MilkyWatch config (model, wake word, mic device, gain, history)
├── assistant_audit.jsonl # Safety Gate audit log
└── training_data.jsonl   # Optional Phase 8 QLoRA fine-tuning export
```

---

## Optional Local LLM (`Ollama`) & Whisper Voice Sidecar

### 1. Local LLM Brain (`Ollama`)
MilkyWatch connects natively over loopback `http://127.0.0.1:11434` (tuned for 4 GB VRAM laptops like RTX 3050):
```powershell
ollama pull qwen3.5:2b     # Active Mode (~2.5 GB VRAM GPU)
ollama pull qwen3.5:0.8b   # Gaming Mode (~1 GB RAM CPU fallback; 0 GB VRAM)
```

### 2. Optional `faster-whisper` Voice Sidecar (`assistant-sidecar/`)
Built-in Windows WASAPI + SAPI works **out of the box** with zero Python setup. If you also want offline `faster-whisper` (`base` int8) accent-grade transcription on `127.0.0.1:8765`:
```powershell
cd assistant-sidecar
uv venv .venv --python 3.11
.\.venv\Scripts\Activate.ps1
uv pip install -r requirements.txt
python server.py
```
*(See [docs/ASSISTANT_ARCHITECTURE.md](docs/ASSISTANT_ARCHITECTURE.md) for the full 8-Phase architecture & resource plan.)*

---

## Developer Setup (Building From Source)

### Prerequisites
1. **Git** (`git`)
2. **Node.js** (v18 or newer) & `npm`
3. **Rust Toolchain** (`rustup` + `cargo`)
4. **Microsoft C++ Build Tools** (Visual Studio Build Tools with *Desktop development with C++* + Windows 10/11 SDK)

### Clone, Run & Test
```powershell
git clone https://github.com/KarthikeyaSuppa/MilkyShell.git
cd MilkyShell
npm install

# Run live dual-window desktop shell (Vite + Tauri Rust)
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
├── assistant-sidecar/           # Optional FastAPI Whisper STT / Piper TTS / wake sidecar
│   ├── phase1_smoke.py          # GPU, RAM & Ollama health check
│   ├── requirements.txt
│   └── server.py                # Loopback 127.0.0.1:8765 (/stt/transcribe_bytes, /tts/speak, /wake/config)
├── docs/
│   ├── ASSISTANT_ARCHITECTURE.md
│   └── images/                  # README showcase screenshots
├── public/                      # Static boot assets (Hello (apple).lottie, dotlottie-player.wasm)
├── src/                         # React 19 + TypeScript frontend
│   ├── components/
│   │   ├── DesktopCanvas.tsx    # Bottom layer: TopGapHud, 4-column widgets, AI Watch & floating notes
│   │   ├── ShellOverlay.tsx     # Topmost cursor-hit-tested pill dock, Quick Settings & Switcher
│   │   ├── AssistantWatchWidget.tsx # Compact Smartwatch AI widget (Chat / Tools / Modes + Mic meter)
│   │   ├── AssistantExpandedModal.tsx # Lazy-loaded AI Cockpit (Trace, Resources, Groq Playground, Tools Guide)
│   │   ├── SmartwatchDockWidget.tsx   # DOG 1x/2x swipeable <iframe sandbox="allow-scripts"> micro-app deck
│   │   ├── NotificationsPopover.tsx   # Windows toast notifications flyout panel
│   │   ├── ErrorBoundary.tsx          # Per-widget crash isolation boundary
│   │   ├── TopGapHud.tsx              # Top-left opacity + Power; top-right Date/Clock + Taskbar Eye toggle
│   │   ├── StickyNotesHub.tsx         # Categorized notes, bottom image strip, right-click menu & Notes/Mail swap dots
│   │   ├── FloatingStickyNote.tsx     # Popped-out always-on-top note with right-click menu & bottom image strip
│   │   ├── GlossyCalendar.tsx         # Month calendar with midnight/sleep rollover & per-day schedule
│   │   ├── ModularWidgets.tsx         # Swappable Quick Folders / Focus Timer / Wallpaper / Apps slots
│   │   ├── StartMenuPopover.tsx       # Start Menu app scanner, Win+X menu, Autostart & Updates
│   │   ├── QuickSettingsPopover.tsx   # 2-page Windows 11 radios, brightness, volume & battery control center
│   │   ├── WindowSwitcherOverlay.tsx  # Global Alt+Tab switcher & SetWindowPos auto-tiling controls
│   │   └── BootCurtain.tsx            # Milk-white "hello" startup overlay
│   ├── hooks/
│   │   └── useMilkyAssistant.ts       # Ollama/Groq hybrid loop, Safety Gate, voice events & updater hook
│   ├── lib/
│   │   ├── assistantTools.ts          # 45 JSON-schema tools, deterministic date/time router & /cmd parser
│   │   ├── glassStyle.ts              # Background-only frosted glass & backdrop-filter CSS generator
│   │   ├── noteImages.ts              # Client-side image compression/data URL helper for Sticky Notes
│   │   └── tauri.ts                   # Typed Tauri IPC wrappers & browser preview fallbacks
│   └── types/shell.ts                 # Shared TypeScript interfaces
└── src-tauri/                         # Rust + Tauri v2 native Windows backend
    ├── src/
    │   ├── lib.rs                     # Dual-window setup (HWND_BOTTOM / TOPMOST), taskbar lock, tray & hotkeys
    │   ├── db.rs                      # SQLite WAL + FTS5 persistence, auto-migration & audit/widget stores
    │   ├── guardrails.rs              # Panic hotkey, 15s Safe Layout Mode & fullscreen/game freeze guard
    │   ├── gmail.rs                   # Quarantined Read-Only Gmail OAuth & local summarization bridge
    │   ├── notifications.rs           # Native Windows UI Notification listener
    │   ├── assistant.rs               # Loopback Ollama + Groq router, Regex Secret Scanner & 3-tier Gate
    │   ├── voice.rs                   # Native WASAPI audio capture, SAPI guard & Whisper sidecar lifecycle
    │   ├── updater.rs                 # GitHub Releases version check & verified MSI/setup self-updater
    │   ├── state.rs                   # Persistent state schema, StickyNote images & unit tests
    │   ├── apps.rs                    # Win32 IShellLinkW .lnk / UWP icon extraction & Start Menu discovery
    │   ├── widget_rag.rs              # Hardcoded Nothing-OS/Glass widget spec & keyword RAG starter templates
    │   ├── windows_mgr.rs             # Open window enumeration, UWP CoreWindow PIDs, Alt+Tab hook & auto-tiling
    │   ├── media.rs                   # Windows GSMTC live media playback & album art bridge
    │   └── system.rs                  # Win32 GetLocalTime clock, Wi-Fi/BT radios, brightness, battery & Core Audio
    ├── Cargo.toml
    └── tauri.conf.json
```

---

## Feature & Fix Changelog

### v3.1.1 — Whisper Silence Hallucination Suppression & In-Note Image Sheet Hotfix
- **Zero Whisper Prompt Poisoning & Silence Hallucination Suppression:** Cleared `DEFAULT_STT_PROMPT` (`Wake up Milky, Ollama, Qwen`) across both local `faster-whisper` (`assistant-sidecar/server.py`) and Groq Whisper (`src-tauri/src/voice.rs`) so silent static never echoes seeded words, removed the `vad_filter=False` silence retry fallback, enabled `verbose_json` segment quality gating (`no_speech_prob`, `compression_ratio`, `avg_logprob`), tightened WASAPI VAD onset thresholds (`4` consecutive frames), gated low-RMS room noise out before transcription, and added repetition-loop detection (`is_whisper_hallucination`).
- **Images Inside Sticky Note Body Sheet:** Moved attached note image previews inside the inner `theme.inputBg` scrollable note sheet across both Grid/Focus cards (`StickyNotesHub.tsx`) and popped-out floating notes (`FloatingStickyNote.tsx`) instead of sitting outside at the bottom margin.

### `v3.1.0` — Online Groq Tool Pipeline, Two-Stage `"wake up <word> ... dot"` Voice, Portal Notes Menu & Visual Settings
- [x] **Online Groq Cloud Tool Pipeline & Automatic Local Fallback (`assistant.rs`, `voice.rs`)** — Added strict TLS HTTPS `run_groq_chat_turn` + `run_hybrid_chat_turn` powering Sticky Notes, Calendar Reminders, Shutdown/Sleep Timers (`schedule_power_countdown` / `abort_power_countdown`), Brightness, Audio, Apps, and Gmail Draft Composer (`compose_email_draft`), plus Groq Whisper (`whisper-large-v3-turbo`) STT and live fallback error telemetry saved to Settings.
- [x] **Two-Stage `"Wake up <any word>"` + `"dot"` End Cue (`voice.rs`)** — First wake phrase activates all Online/Offline models; subsequent spoken requests accumulate hands-free and submit automatically on `"dot"` without clicking Send.
- [x] **Sticky Notes Right-Click Portal Alignment & Gmail Quick Draft (`StickyNotesHub.tsx`, `FloatingStickyNote.tsx`)** — Portaled right-click context menus to `document.body` with edge-flip bounds (`clampPopupPosition`) and streamlined Blue Dot Mail into a clean Gmail Draft Composer without inbox OAuth/AI overhead.
- [x] **Visual Sub-Tabbed Settings UI (`AssistantExpandedModal.tsx`, `AssistantWatchWidget.tsx`)** — Split settings cleanly into `Online & Groq`, `Voice & Dot`, `DOG Coder`, and `Local & Updates`, added side-by-side Online/Offline Start AI cards, plain-English option descriptions, and Cloud Transition Diagnostics.

### `v3.0.2` — Windows HTTPS Inner-Error Diagnostics, Cloud → Ollama Fallback & Offline RAG Starter
- [x] **Windows HTTPS TLS 1.2/1.3 & Real Root-Cause Unwrapping (`assistant.rs`)** — Forced `Tls12`/`Tls13` and UTF-8 stdio encoding inside `run_windows_https_json`, added `User-Agent` header, and unwrapped `.NET Exception.InnerException` chains so DNS/offline/TLS errors explain why a request failed instead of showing `Exception calling "GetResult"`.
- [x] **Automatic Cloud → Ollama Fallback & One-Click Offline RAG Starter (`SmartwatchDockWidget.tsx`, `widget_rag.rs`)** — Automatically falls back to Local Ollama when cloud coding is offline/unreachable, clearly labels `Template: Auto (RAG)` vs `Raw Prompt`, and offers a one-click **Use Offline Starter** fallback whenever generation fails offline.

### `v3.0.1` — DOG Coding RAG Spec, Non-Reloading Data Diode Runtime & Deep Workspace Hygiene
- [x] **Local Keyword RAG & Hardcoded Widget Engineering Rules (`widget_rag.rs`)** — Added strict viewport/zero-overlap layout constraints calibrated to `1x` Square vs `2x` Wide slots, editable custom guidelines in **Settings → Resources**, and retrieved Nothing-OS / Hydration SVG `clipPath` / Timer / Counter reference templates so generated widgets wire real click handlers without overlapping controls.
- [x] **Click-Safe Sandbox Runtime & Iterative AI Refine (`SmartwatchDockWidget.tsx`)** — Memoized `<iframe srcDoc>` by `(widgetId, version, network, html)` so Data Diode SQLite saves no longer reload frames back to `0%`, added synchronous `window.MilkyWidget` + safe `localStorage`/`sessionStorage` polyfill, plus a per-card **Refine with AI (`Wand2`)** button.

### `v3.0.0` — SQLite WAL+FTS5, Guardrails, Hybrid Groq Router, `DOG` Dock, Notes Images & Shell Polish
- [x] **SQLite WAL + FTS5 Engine & Guardrails (`db.rs`, `guardrails.rs`)** — Crash-safe persistence (`WAL` + synchronized `FTS5`), 15s double-crash **Safe Layout Mode**, `Ctrl+Alt+Shift+Esc` Panic Hotkey, **Fullscreen Freeze Guard** (distinguishing true exclusive fullscreen from maximized Chrome), and strict Green/Yellow/Red execution tiers.
- [x] **Hardware Auto-Detect, 4-Slot Model Manager & Hybrid Groq Router (`assistant.rs`, `AssistantExpandedModal.tsx`)** — Auto GPU/RAM detection, Personal Vocabulary, configurable Push-to-Talk hotkey recorder, live Groq model dropdown + Base URL + Playground Test, Regex Secret Scanner, 45 tool schemas, and built-in **Desktop Tools & Guide** settings tab.
- [x] **Voice Sidecar Auto-Start & SAPI Resilience (`voice.rs`, `assistant-sidecar/server.py`)** — Loopback `faster-whisper` (`base.en` `int8` CPU) auto-lifecycle, Ollama auto-wake on voice, and Windows SAPI installed-recognizer guard.
- [x] **`DOG` 1x/2x Sandboxed Dock, Quarantined Gmail, Notes Images & Context Menu** — 4-way swipe + `PgUp`/`PgDn` `<iframe sandbox="allow-scripts">` cards with 3-version Rollback Vault, Quarantined Read-Only Gmail (`gmail.rs`) swapped via Blue/Green dots in Notes, bottom-strip sticky note images (`noteImages.ts`), and right-click note action menus.
- [x] **Taskbar Lock, Notifications, Start `Win+X` Menu & Arrow-Free Icons** — Persistent Windows taskbar hide lock with top-right Eye toggle, Windows Notification Center (`notifications.rs`), Start button right-click `Win+X` menu, COM `IShellLinkW` arrow-free `.lnk` extraction, and `SystemSettings.exe` + UWP `CoreWindow` icon resolution.

### `v2.1.0` — Native Multi-Device Voice, Everyday Clock Accuracy, Dock Pinning & Auto-Updater
- [x] **Native WASAPI Voice Capture & Bluetooth/Earphone Support (`voice.rs`)** — Replaced unreliable WebView2 `webkitSpeechRecognition` with shared-mode Win32 WASAPI audio capture + `IMMDeviceEnumerator` endpoint routing prioritizing Bluetooth headsets and wired earphones over virtual drivers, hot-plug re-binding, 16 kHz resampling, DC-filter + AGC gain normalization, live RMS level telemetry, and an offline persistent Windows SAPI recognizer + `faster-whisper` `/stt/transcribe_bytes` hook.
- [x] **Two-Stage Hands-Free Wake Window & Anti-Echo** — Supports single-shot commands (`"Wake up Milky, read date and time"`) and bare wake phrase arming (`"Wake up Milky"` → 10s armed command capture) with TTS microphone echo gating.
- [x] **Everyday Local Date & Time Fixes** — Added Win32 `GetLocalTime()` (`get_local_datetime`), fixed UTC `toISOString()` midnight offset in default reminders, added midnight & sleep-wake rollover sync to `TopGapHud` & `GlossyCalendar`, and made natural date/time questions resolve deterministically via OS time.
- [x] **App Open & Bottom Dock Pinning + Bundle Split** — Added `open_app` / `pin_app_to_bottom_dock` / `unpin_app_from_bottom_dock` / `list_pinned_dock_apps`, Vite vendor/assistant `manualChunks` splitting, and `React.lazy` loading for `AssistantExpandedModal`.
- [x] **Built-In GitHub Auto-Updater (`updater.rs`)** — Added `v2.1.0` release checking and one-click `.msi`/`-setup.exe` installation from Settings & Cockpit.

### `v2.0.0` — Smartwatch Local LLM Assistant (`MilkyWatch`)
- [x] **Smartwatch AI Card & Cockpit** — Chat, Tools History/Catalog, Modes/VRAM Telemetry faces below Web Shortcuts + 4-tab Cockpit modal (`Trace`, `Resources`, `Safety Gate`, `8-Phase Plan & QLoRA JSONL Export`).
- [x] **Wake Word Personalization & Calendar / Notes CRUD** — Configurable `"Wake up Milky"` / `"Wake up Daddy"` wake words and full Calendar + Sticky Notes creation, editing, and confirmation-gated deletion.

### `v1.1.0` — Windows 11 Controls & Smart Window Switcher (`feat/windows-controls` + `feat/alt-tab-tiling`)
- [x] **Full Start Menu, 2-Page Quick Settings, Show Desktop & `^` Background Tasks**.
- [x] **Global `Alt+Tab` Glossy Switcher & Win32 `SetWindowPos` Auto-Tiling** (`Side by Side`, `Grid`, `Focus Split`, `Cascade`).

### `v1.0.0` — Initial Glass Workspace Release
- [x] **Milk-White Boot Curtain, Top-Gap HUD, Click-to-Select Widget Background Transparency, Sticky Notes Hub, Glossy Calendar, Web Shortcuts & Floating Pill Dock**.
