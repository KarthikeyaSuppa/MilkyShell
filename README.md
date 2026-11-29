# MilkyShell

A lightweight, native-speed Windows 11 desktop shell overlay and widget workspace built with **Tauri v2**, **Rust (Win32 / WinRT)**, **React 19**, **TypeScript**, and **Framer Motion**.

![MilkyShell Desktop Overview](docs/images/milkyshell-desktop.png)

---

## Highlights (v1.0.0)

- **Milk-White Boot Curtain** — Launches seamlessly over a `#ffffff` → `#eceae2` glass curtain with the calligraphic `hello` Lottie intro while wallpaper, icons, and persisted state hydrate underneath.
- **Non-Intrusive Top-Gap HUD** — Displays a **widget background transparency slider** (top-left) and **day / date / live clock** (top-right) on the `desktop-canvas` (`HWND_BOTTOM`) layer so open app titlebars and **Minimize / Maximize / Close** buttons stay 100% unobstructed.
- **Click-to-Select Background Transparency** — Click any MilkyShell panel (`Left Dock`, `Quick Folders`, `Web Shortcuts`, `Sticky Notes`, `Calendar`, `Wallpaper`, or `Bottom Dock` background) to adjust **only that widget's glass background** (`0%–100%`) while keeping text, dates, icons, and cards sharp at full opacity. Click empty wallpaper or the HUD target badge to switch back to **All Widgets**.
- **Interactive Sticky Notes Hub** — Segmented categories (`Pinned`, `Work`, `Ideas`, plus custom sections), Always-On Focus view, pastel/glass themes, popped-out draggable & resizable floating notes, and non-overlapping **Auto-Arrange**.
- **Customizable Docks & Web Shortcuts** — Far-left quick-tools dock, swappable Top Modular Slot (`Quick Folders` / `Focus Timer` / `Mini Apps`), HTTP shortcut cards, and Bottom-Right Modular Slot (`Wallpaper Studio` / `Custom Apps`) with native `.exe` / `.lnk` Win32 icon extraction.
- **Floating Pill Bottom Dock** — Start Menu app launcher with Start Menu scanning and search, unified pinned + live running Windows apps (right-click to Pin/Unpin, Focus/Minimize, or Close), live **Windows GSMTC** media player controls & artwork, and system tray indicators (Wi-Fi/Ethernet, volume slider/mute, battery).

---

## Screenshots

<p align="center">
  <img src="docs/images/milkyshell-transparency.png" alt="Per-widget background transparency targeting Calendar at 25%" width="100%" />
  <br />
  <em>Clicking Calendar targets only its frosted glass background (25%) while keeping text, dates, and other widgets sharp.</em>
</p>

<p align="center">
  <img src="docs/images/milkyshell-boot.png" alt="MilkyShell milk-white hello boot curtain" width="80%" />
  <br />
  <em>Milk-white boot curtain with Lottie wordmark intro.</em>
</p>

---

## Installing & Using on Another PC (End Users)

Another Windows PC **does not need Node.js, Rust, or Visual Studio** once you build the release installer.

### Target PC Requirements
- **Windows 11** (64-bit) — Microsoft Edge **WebView2 Runtime** is built in by default.  
  *(On Windows 10, Tauri's NSIS/MSI installer automatically ensures WebView2 Runtime is installed.)*

### Option A: Build & Install via Setup Installer (Recommended)
On your build machine, run:
```powershell
npm run tauri build
```
Tauri outputs native Windows installers under `src-tauri/target/release/bundle/`:
- **NSIS Setup Installer**: `src-tauri/target/release/bundle/nsis/MilkyShell_1.0.0_x64-setup.exe`
- **Windows MSI Installer**: `src-tauri/target/release/bundle/msi/MilkyShell_1.0.0_x64_en-US.msi`
- **Direct Executable**: `src-tauri/target/release/milkyshell.exe`

Copy the `-setup.exe` (or `.msi`) to the target PC and run it—or upload the installer directly to a [GitHub Release](https://github.com/KarthikeyaSuppa/MilkyShell/releases) so any PC can download and install it cleanly.

### Controls, Hotkeys & Safety Hatch
| Action | How |
| --- | --- |
| **Adjust single widget background** | Click any widget panel → drag the top-left transparency slider |
| **Switch back to All Widgets** | Click empty wallpaper background or click the top-left target pill |
| **Pin / Unpin / Focus / Close Dock Apps** | Right-click any app icon in the bottom pill dock or use the Start Menu |
| **Temporarily show Windows taskbar** | Click the **Eye** icon on the right side of the bottom pill dock |
| **Reload MilkyShell** | Press `Ctrl + Alt + R` or right-click the MilkyShell tray icon → `Reload MilkyShell` |
| **Restore Windows taskbar & Quit** | Press `Ctrl + Alt + Q` or right-click the MilkyShell tray icon → `Restore Windows Taskbar & Quit` |

All user preferences, wallpaper paths, pinned apps, shortcuts, notes, and per-widget opacity levels are stored locally in:
```text
%APPDATA%\com.karthikeya.milkyshell\state.json
```

---

## Developer Setup (Building From Source)

### Prerequisites
1. **Git** (`git`)
2. **Node.js** (v18 or newer) & `npm`
3. **Rust Toolchain** (`rustup` + `cargo`)
4. **Microsoft C++ Build Tools** (Visual Studio Build Tools with *Desktop development with C++* + Windows 10/11 SDK)

### Clone, Run & Test
```powershell
# 1. Clone the repository
git clone https://github.com/KarthikeyaSuppa/MilkyShell.git
cd MilkyShell

# 2. Install frontend dependencies
npm install

# 3. Run in live development mode (launches Vite + Rust Tauri windows)
npm run tauri dev

# 4. Run checks & unit tests
npm run build
cargo check --manifest-path src-tauri/Cargo.toml --offline
cargo test --manifest-path src-tauri/Cargo.toml --offline

# 5. Build production .exe / .msi installers
npm run tauri build
```

---

## Git Branching & Safe Workflow

To protect working releases (`main` / `v1.0.0`), keep **`main` clean and stable** and develop every feature, bugfix, or documentation update on a dedicated branch:

```powershell
# Start a new feature or fix branch from main
git checkout main
git pull origin main
git checkout -b feat/alt-tab-tiling   # or fix/..., docs/...

# Commit your changes in small logical steps
git status
git add -A
git commit -m "Add smart Alt+Tab switcher and Win32 window tiling"

# Push branch to GitHub and open a Pull Request
git push -u origin feat/alt-tab-tiling
gh pr create --fill
```

### Merging & Tagging a New Version
After reviewing and testing the branch:
```powershell
git checkout main
git merge --no-ff feat/alt-tab-tiling
git tag -a v1.1.0 -m "MilkyShell v1.1.0"
git push origin main --tags
```

### Reverting Back to v1.0.0 Anytime
If an experiment ever goes wrong, you can return cleanly to the `v1.0.0` milestone:
```powershell
# Inspect commits/tags
git tag -l

# Hard-reset current branch back to exact v1.0.0 snapshot
git reset --hard v1.0.0

# Or inspect/branch safely from v1.0.0 without touching current history
git checkout -b recovery-v1.0 v1.0.0
```

---

## Architecture & Repository Layout

```text
MilkyShell/
├── docs/images/                 # README preview screenshots
├── public/                      # Static boot assets (Hello (apple).lottie, dotlottie-player.wasm)
├── src/                         # React 19 + TypeScript frontend
│   ├── components/
│   │   ├── DesktopCanvas.tsx    # Bottom desktop layer: TopGapHud, 4-column widgets & floating notes
│   │   ├── ShellOverlay.tsx     # Always-on-top cursor-hit-tested bottom pill dock & popovers
│   │   ├── TopGapHud.tsx        # Top-left widget opacity slider + top-right date/clock pill
│   │   ├── StickyNotesHub.tsx   # Categorized notes, Always-On focus mode & auto-arrange trigger
│   │   ├── GlossyCalendar.tsx   # Month calendar & per-day schedule reminders
│   │   ├── ModularWidgets.tsx   # Swappable Quick Folders / Focus Timer / Wallpaper / Apps slots
│   │   ├── StartMenuPopover.tsx # Searchable Start Menu app scanner & dock pin toggles
│   │   ├── GlossyAddModal.tsx   # Modal for adding .exe/.lnk apps & HTTP shortcuts
│   │   └── BootCurtain.tsx      # Milk-white "hello" startup overlay
│   ├── lib/
│   │   ├── glassStyle.ts        # Background-only frosted glass & backdrop-filter CSS generator
│   │   ├── tauri.ts             # Typed Tauri IPC wrappers
│   │   ├── autoArrange.ts       # Non-overlapping desktop grid layout solver
│   │   ├── wallpapers.ts        # Built-in macOS-inspired gradient presets
│   │   └── noteThemes.ts        # Sticky note palette definitions
│   └── types/shell.ts           # Shared TypeScript interfaces
└── src-tauri/                   # Rust + Tauri v2 native Windows backend
    ├── src/
    │   ├── lib.rs               # Window setup (HWND_BOTTOM / TOPMOST), hit-test loop, tray & hotkeys
    │   ├── state.rs             # Persistent state schema & unit tests
    │   ├── apps.rs              # Win32 .lnk/.exe icon extraction & Start Menu discovery
    │   ├── windows_mgr.rs       # Open desktop window enumeration, focus/minimize & close
    │   ├── media.rs             # Windows GSMTC live media playback & album art bridge
    │   └── system.rs            # Windows battery, network & Core Audio master volume controls
    ├── capabilities/default.json
    ├── Cargo.toml
    └── tauri.conf.json
```

---

## Roadmap

- [x] **Increment 1**: Milk-white `"hello"` boot curtain, top-gap layout, changeable glossy wallpaper & interactive Calendar
- [x] **Increment 2**: Sticky Notes Hub with custom categories, Always-On Focus mode, floating notes & Auto-Arrange
- [x] **Increment 3**: Editable docks, Start Menu `.exe` icon extraction, HTTP shortcuts & swappable modular slots
- [x] **Increment 4**: Bottom pill taskbar with live opened windows, Windows GSMTC media controller, system tray & widget background-only transparency
- [ ] **Increment 5**: Global `Alt+Tab` glossy window switcher & Win32 `SetWindowPos` auto-tiling layouts
