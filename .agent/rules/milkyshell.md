# MilkyShell Architecture Rules

- **Two-Window Split**: Check `new URLSearchParams(window.location.search).get('layer') === 'shell'` in `src/main.tsx`. Render `<DesktopCanvas />` (wallpaper, milk-white `Hello (apple).lottie` boot curtain, `--top-gap`, left dock, HTTP shortcuts, sticky notes, top-right glossy calendar) on the default window, and `<ShellOverlay />` (bottom floating pill taskbar, Start Menu, Quick Settings Control Center, `Alt+Tab` switcher) on the `shell` window.
- **Click-Through Overlay**: On `<ShellOverlay />`, keep `set_overlay_clickthrough(true)` active by default and toggle it to `false` on `onMouseEnter` / `true` on `onMouseLeave` of interactive pills and open popups so desktop clicks pass through cleanly.
- **Visual & Motion Spec**: Render `/Hello (apple).lottie` via `@lottiefiles/dotlottie-react` on a `#ffffff`–`#eceae2` milk-white curtain; keep `--top-gap: calc(var(--taskbar-height) / 2)`; style glass panels with `backdrop-filter: blur(28px) saturate(185%)`, `1px solid rgba(255,255,255,0.24)`, and `inset 0 1px 0 rgba(255,255,255,0.42)`; use Framer Motion spring physics (`stiffness: 380, damping: 28`).
- **Incremental Delivery**: Build one increment at a time, run `cargo check` and `npm run build` to verify zero errors, and wait for user confirmation before starting the next increment.

## Windows Safeguards & Asset Rules
- **Win+D Protection**: Prevent `desktop-canvas` from staying minimized on `Win+D`; immediately restore it on minimize events and re-assert `HWND_BOTTOM` on display/focus changes.
- **Emergency Escape Hatch**: Register global hotkeys `Ctrl+Alt+R` (reload shell) and `Ctrl+Alt+Q` (restore native `Shell_TrayWnd` and exit cleanly).
- **Real App Discovery**: In Increments 3–4, scan Windows Start Menu `.lnk` directories in Rust to populate the docks and categorized Start Menu with real installed apps and icons.
- **Persistent State**: Save wallpaper path, dock items, HTTP shortcuts, sticky notes, and modular widget slot selections to `%APPDATA%/com.karthikeya.milkyshell/state.json` (never `localStorage`).
- **DPI Awareness**: Multiply logical CSS layout margins (`--top-gap`, left dock width, bottom `--taskbar-height`) by `window.scale_factor()` before calling Win32 `SHAppBarMessage` or `SetWindowPos`.
- **WebView2 Black Flash Prevention**: Hide native `Shell_TrayWnd` only after the frontend signals that `Hello (apple).lottie` has mounted its first frame.
- **Asset Hygiene**: Keep `Hello (apple).lottie` in `public/` with `assetsInclude: ['**/*.lottie']` in `vite.config.ts`, and keep `Scene.mp4` in `reference/` outside `public/`.
