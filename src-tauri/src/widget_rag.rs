use crate::guardrails::scrub_secrets_for_cloud;

pub const DEFAULT_WIDGET_GUIDELINES: &str = "\
1. Strictly fit inside the card container (width: 100%; height: 100%; overflow: hidden; box-sizing: border-box) with ZERO scrollbars and ZERO overlapping elements.\n\
2. NEVER use min-height: 100vh, position: fixed, blocking splash overlays ('Start' covers), or alert()/confirm()/prompt().\n\
3. Put icons, numeric percentages, labels, and action buttons into distinct non-overlapping CSS Grid or Flex cells.\n\
4. Wire every button with addEventListener('click', ...) and persist state via window.MilkyWidget.save(state, 'state') & .load('state', def) & .onUpdate(cb).";

const REFERENCE_HYDRATION_SVG: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: system-ui, -apple-system, sans-serif; color: #f8fafc; }
  .card {
    width: 100%; height: 100%; padding: 8px 10px;
    display: grid; grid-template-columns: auto 1fr; gap: 10px; align-items: center;
    background: linear-gradient(155deg, rgba(255,255,255,0.08), rgba(15,23,42,0.72));
  }
  .left { display: flex; align-items: center; gap: 6px; height: 100%; }
  .pct { font-size: 20px; font-weight: 800; font-variant-numeric: tabular-nums; min-width: 44px; text-align: left; }
  .bottle-wrap { width: 46px; height: 86px; display: flex; align-items: center; justify-content: center; background: rgba(248,250,252,0.92); border-radius: 10px; padding: 4px; }
  .right { display: flex; flex-direction: column; justify-content: space-between; height: 100%; min-width: 0; gap: 4px; }
  .title { font-size: 11px; font-weight: 700; opacity: 0.85; letter-spacing: 0.03em; text-transform: uppercase; }
  .vol { font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .sub { font-size: 10px; opacity: 0.65; }
  .btns { display: flex; gap: 5px; flex-wrap: nowrap; }
  button {
    flex: 1; height: 26px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.22);
    background: rgba(56,189,248,0.24); color: #ffffff; font-size: 10.5px; font-weight: 700; cursor: pointer;
  }
  button.sec { background: rgba(255,255,255,0.1); flex: 0 0 auto; padding: 0 9px; }
  button:active { transform: scale(0.96); }
</style>
</head>
<body>
<div class="card">
  <div class="left">
    <div class="pct" id="pctText">0%</div>
    <div class="bottle-wrap">
      <svg viewBox="0 0 64 112" width="38" height="76" aria-label="Water Bottle">
        <defs>
          <clipPath id="bottleClip">
            <path d="M22 6 H42 V16 L50 26 V100 A8 8 0 0 1 42 108 H22 A8 8 0 0 1 14 100 V26 L22 16 Z" />
          </clipPath>
          <linearGradient id="waterGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#38bdf8" />
            <stop offset="100%" stop-color="#0284c7" />
          </linearGradient>
        </defs>
        <rect id="waterRect" x="10" y="108" width="44" height="0" fill="url(#waterGrad)" clip-path="url(#bottleClip)" />
        <path d="M22 6 H42 V16 L50 26 V100 A8 8 0 0 1 42 108 H22 A8 8 0 0 1 14 100 V26 L22 16 Z" fill="none" stroke="#000000" stroke-width="4" stroke-linejoin="round" />
      </svg>
    </div>
  </div>
  <div class="right">
    <div>
      <div class="title">Hydration · 2.5 L</div>
      <div class="vol" id="volText">0 / 2500 ml</div>
      <div class="sub" id="remText">2500 ml remaining</div>
    </div>
    <div class="btns">
      <button type="button" id="addBtn">+100 ml</button>
      <button type="button" class="sec" id="subBtn">-100</button>
      <button type="button" class="sec" id="resetBtn">0</button>
    </div>
  </div>
</div>
<script>
(function(){
  const MAX_ML = 2500, STEP_ML = 100, CLIP_TOP = 6, CLIP_BOTTOM = 108;
  let state = Object.assign({ ml: 0 }, (window.MilkyWidget && window.MilkyWidget.load("state", { ml: 0 })) || {});
  const pctEl = document.getElementById("pctText");
  const volEl = document.getElementById("volText");
  const remEl = document.getElementById("remText");
  const rectEl = document.getElementById("waterRect");
  function render(){
    const ml = Math.max(0, Math.min(MAX_ML, Number(state.ml) || 0));
    const pct = Math.round((ml / MAX_ML) * 100);
    const totalH = CLIP_BOTTOM - CLIP_TOP;
    const fillH = (ml / MAX_ML) * totalH;
    rectEl.setAttribute("y", (CLIP_BOTTOM - fillH).toFixed(2));
    rectEl.setAttribute("height", fillH.toFixed(2));
    pctEl.textContent = pct + "%";
    volEl.textContent = ml + " / " + MAX_ML + " ml";
    remEl.textContent = ml >= MAX_ML ? "Daily goal reached" : (MAX_ML - ml) + " ml left";
  }
  function commit(nextMl){
    state.ml = Math.max(0, Math.min(MAX_ML, nextMl));
    render();
    if (window.MilkyWidget) window.MilkyWidget.save(state, "state");
  }
  document.getElementById("addBtn").addEventListener("click", function(){ commit((state.ml || 0) + STEP_ML); });
  document.getElementById("subBtn").addEventListener("click", function(){ commit((state.ml || 0) - STEP_ML); });
  document.getElementById("resetBtn").addEventListener("click", function(){ commit(0); });
  if (window.MilkyWidget) window.MilkyWidget.onUpdate(function(s){ if (s && typeof s === "object") { state = Object.assign({ ml: 0 }, s); render(); } });
  render();
})();
</script>
</body>
</html>"##;

const REFERENCE_NOTHING_GRID: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: ui-monospace, 'Segoe UI', sans-serif; color: #ffffff; }
  .nothing-card {
    width: 100%; height: 100%; padding: 8px 10px;
    display: flex; flex-direction: column; justify-content: space-between; gap: 6px;
    background: #0b0d12;
  }
  .hdr { display: flex; justify-content: space-between; align-items: center; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: #94a3b8; border-bottom: 1px solid rgba(255,255,255,0.12); padding-bottom: 4px; }
  .dot { width: 6px; height: 6px; border-radius: 50%; background: #d71921; display: inline-block; }
  .val { font-size: 24px; font-weight: 800; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
  .row { display: flex; gap: 6px; }
  button { flex: 1; height: 25px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.1); color: #fff; font-size: 10.5px; font-weight: 650; cursor: pointer; }
</style>
</head>
<body>
<div class="nothing-card">
  <div class="hdr"><span>COUNTER</span><span class="dot"></span></div>
  <div class="val" id="countVal">0</div>
  <div class="row">
    <button type="button" id="decBtn">-1</button>
    <button type="button" id="incBtn">+1</button>
  </div>
</div>
<script>
(function(){
  let state = Object.assign({ count: 0 }, (window.MilkyWidget && window.MilkyWidget.load("state", { count: 0 })) || {});
  const el = document.getElementById("countVal");
  function render(){ el.textContent = String(state.count || 0); }
  function save(v){ state.count = v; render(); if (window.MilkyWidget) window.MilkyWidget.save(state, "state"); }
  document.getElementById("decBtn").addEventListener("click", function(){ save((state.count || 0) - 1); });
  document.getElementById("incBtn").addEventListener("click", function(){ save((state.count || 0) + 1); });
  if (window.MilkyWidget) window.MilkyWidget.onUpdate(function(s){ if (s && typeof s === "object") { state = Object.assign({ count: 0 }, s); render(); } });
  render();
})();
</script>
</body>
</html>"##;

const REFERENCE_TIMER_WIDGET: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; font-family: ui-monospace, 'Segoe UI', sans-serif; color: #f8fafc; }
  .wrap { width: 100%; height: 100%; padding: 8px 10px; display: flex; flex-direction: column; justify-content: space-between; background: rgba(10,14,24,0.72); }
  .top { display: flex; justify-content: space-between; align-items: center; font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #94a3b8; }
  .clock { font-size: 26px; font-weight: 800; font-variant-numeric: tabular-nums; text-align: center; }
  .row { display: flex; gap: 6px; }
  button { flex: 1; height: 26px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.2); background: rgba(96,205,255,0.24); color: #fff; font-size: 10.5px; font-weight: 700; cursor: pointer; }
  button.sec { background: rgba(255,255,255,0.1); flex: 0 0 auto; padding: 0 10px; }
</style>
</head>
<body>
<div class="wrap">
  <div class="top"><span>Focus Timer</span><span id="statusTxt">Paused</span></div>
  <div class="clock" id="timeTxt">25:00</div>
  <div class="row">
    <button type="button" id="toggleBtn">Start</button>
    <button type="button" class="sec" id="resetBtn">Reset</button>
  </div>
</div>
<script>
(function(){
  const TOTAL = 1500;
  let state = Object.assign({ left: TOTAL, running: false }, (window.MilkyWidget && window.MilkyWidget.load("state", { left: TOTAL, running: false })) || {});
  let timer = null;
  const timeEl = document.getElementById("timeTxt");
  const statusEl = document.getElementById("statusTxt");
  const toggleBtn = document.getElementById("toggleBtn");
  function render(){
    const s = Math.max(0, Number(state.left) || 0);
    const m = String(Math.floor(s / 60)).padStart(2, "0");
    const r = String(s % 60).padStart(2, "0");
    timeEl.textContent = m + ":" + r;
    statusEl.textContent = state.running ? "Running" : (s === 0 ? "Done" : "Paused");
    toggleBtn.textContent = state.running ? "Pause" : "Start";
  }
  function syncInterval(){
    if (timer) { clearInterval(timer); timer = null; }
    if (state.running) {
      timer = setInterval(function(){
        if (state.left <= 1) { state.left = 0; state.running = false; syncInterval(); } else { state.left -= 1; }
        render();
        if (window.MilkyWidget) window.MilkyWidget.save(state, "state");
      }, 1000);
    }
  }
  toggleBtn.addEventListener("click", function(){
    if (state.left <= 0) state.left = TOTAL;
    state.running = !state.running;
    syncInterval();
    render();
    if (window.MilkyWidget) window.MilkyWidget.save(state, "state");
  });
  document.getElementById("resetBtn").addEventListener("click", function(){
    state.running = false; state.left = TOTAL; syncInterval(); render();
    if (window.MilkyWidget) window.MilkyWidget.save(state, "state");
  });
  if (window.MilkyWidget) window.MilkyWidget.onUpdate(function(s){ if (s && typeof s === "object") { state = Object.assign({ left: TOTAL, running: false }, s); syncInterval(); render(); } });
  syncInterval();
  render();
})();
</script>
</body>
</html>"##;

pub fn select_widget_archetype(template_hint: Option<&str>, prompt: &str) -> &'static str {
    if let Some(raw) = template_hint {
        match raw.trim().to_ascii_lowercase().as_str() {
            "hydration" | "gauge" | "bottle" => return "hydration",
            "timer" | "clock" | "pomodoro" => return "timer",
            "counter" | "habit" | "nothing-grid" => return "nothing-grid",
            "blank" => return "blank",
            _ => {}
        }
    }
    let lower = prompt.to_ascii_lowercase();
    if ["water", "bottle", "drink", "hydrat", "ml", "liter", "litre", "gauge", "tank", "fill"]
        .iter()
        .any(|k| lower.contains(k))
    {
        "hydration"
    } else if ["timer", "pomodoro", "countdown", "stopwatch", "clock", "focus", "minute"]
        .iter()
        .any(|k| lower.contains(k))
    {
        "timer"
    } else {
        "nothing-grid"
    }
}

pub fn retrieve_rag_reference(archetype: &str) -> Option<&'static str> {
    match archetype {
        "hydration" => Some(REFERENCE_HYDRATION_SVG),
        "timer" => Some(REFERENCE_TIMER_WIDGET),
        "nothing-grid" | "counter" | "habit" => Some(REFERENCE_NOTHING_GRID),
        _ => None,
    }
}

pub fn build_widget_coder_system_prompt(
    slot_span: u8,
    custom_guidelines: &str,
    template_hint: Option<&str>,
    user_prompt: &str,
) -> String {
    let viewport_desc = if slot_span >= 2 {
        "2x Wide Rectangle slot (~290px wide x ~135px tall visible interior)"
    } else {
        "1x Square slot (~138px wide x ~125px tall visible interior)"
    };
    let archetype = select_widget_archetype(template_hint, user_prompt);
    let guidelines = if custom_guidelines.trim().is_empty() {
        DEFAULT_WIDGET_GUIDELINES.to_string()
    } else {
        scrub_secrets_for_cloud(custom_guidelines).scrubbed_text
    };

    let mut sys = format!(
        "You are an expert UI engineer building compact Windows desktop micro-widgets (inspired by Nothing OS Community Widgets grid discipline + frosted glass) inside a strictly sandboxed <iframe sandbox=\"allow-scripts\">.\n\
TARGET SLOT GEOMETRY: {viewport_desc}.\n\
CRITICAL OUTPUT RULE: Output ONLY ONE complete raw HTML5 document starting with <!DOCTYPE html> and ending with </html>. Zero prose, zero explanation, zero markdown fences.\n\
MANDATORY LAYOUT & FUNCTIONALITY GUIDELINES:\n\
{guidelines}\n\
SANDBOX PERSISTENCE API (already injected cleanly before your script runs):\n\
- Synchronous read on boot: const st = window.MilkyWidget.load('state', defaultObj);\n\
- Save on every click/change: window.MilkyWidget.save(st, 'state');\n\
- External AI sync listener: window.MilkyWidget.onUpdate((s) => {{ ... }});\n\
- Note: localStorage/sessionStorage are also safely shimmed to MilkyWidget, never call alert()/confirm()/prompt()."
    );

    if let Some(ref_html) = retrieve_rag_reference(archetype) {
        sys.push_str(&format!(
            "\n\nVERIFIED REFERENCE ARCHITECTURE TEMPLATE ({archetype} — adapt layout/SVG/click handlers directly from this proven pattern so nothing overlaps and every click updates state & UI immediately):\n{ref_html}"
        ));
    }
    sys
}

pub fn build_offline_starter_html(
    template_hint: Option<&str>,
    user_prompt: &str,
) -> (&'static str, &'static str) {
    let normalized_hint = match template_hint.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("blank") | Some("auto") | None => None,
        _ => template_hint,
    };
    let arch = select_widget_archetype(normalized_hint, user_prompt);
    let html = retrieve_rag_reference(arch).unwrap_or(REFERENCE_NOTHING_GRID);
    (arch, html)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rag_selects_hydration_bottle_reference_and_keeps_svg_clip_pattern() {
        let prompt = "Design a water bottle icon on left outline just black fill it with blue color from bottom towards top as i click add 100 ml up to 2.5 liters and show percentage on left";
        let arch = select_widget_archetype(None, prompt);
        assert_eq!(arch, "hydration");
        let sys = build_widget_coder_system_prompt(2, "", Some("auto"), prompt);
        assert!(sys.contains("2x Wide Rectangle"));
        assert!(sys.contains("clipPath id=\"bottleClip\""));
        assert!(sys.contains("stroke=\"#000000\""));
        assert!(sys.contains("window.MilkyWidget.save"));
    }

    #[test]
    fn rag_respects_custom_guidelines_and_1x_geometry() {
        let sys = build_widget_coder_system_prompt(
            1,
            "Use Nothing Red #D71921 accent only.",
            Some("timer"),
            "pomodoro",
        );
        assert!(sys.contains("1x Square"));
        assert!(sys.contains("Use Nothing Red #D71921 accent only."));
        assert!(sys.contains("Focus Timer"));
    }

    #[test]
    fn offline_starter_returns_hydration_even_when_blank_hint_was_selected() {
        let (arch, html) = build_offline_starter_html(Some("blank"), "drink 100 ml water bottle");
        assert_eq!(arch, "hydration");
        assert!(html.contains("bottleClip"));
        assert!(html.contains("window.MilkyWidget.save"));
    }
}
