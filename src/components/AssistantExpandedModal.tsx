import { FormEvent, useState } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  Cpu,
  Download,
  FileDown,
  Layers,
  Plus,
  Power,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  AssistantConfig,
  AssistantMode,
  AssistantRuntimeStatus,
  AudioInputDeviceInfo,
  ChatMessageEntry,
  ToolCallAuditEntry,
  TrainingExportResult,
  UpdateCheckResult,
  VoiceTelemetryEvent,
} from "../types/shell";

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

const PHASES_PLAN = [
  {
    phase: "Phase 1",
    title: "Workshop & GPU Verify",
    detail: "Ollama + NVIDIA RTX 3050 4 GB VRAM + Qwen3.5-2B / 0.8B",
    status: "Integrated",
  },
  {
    phase: "Phase 2",
    title: "Local Brain & Memory",
    detail: "Loopback /api/chat streaming + persistent chat store",
    status: "Integrated",
  },
  {
    phase: "Phase 3",
    title: "Hands (Desktop + UI Tools)",
    detail: "Win32 local time + 34 OS & MilkyShell UI tool handlers",
    status: "Integrated",
  },
  {
    phase: "Phase 4",
    title: "Safety Gate & Audit Log",
    detail: "Allowlist, Yes/No prompt & assistant_audit.jsonl",
    status: "Integrated",
  },
  {
    phase: "Phase 5",
    title: "Ears (Native WASAPI + STT)",
    detail: "Auto Bluetooth/Earphone/Driver WASAPI + SAPI & Whisper Sidecar",
    status: "Integrated",
  },
  {
    phase: "Phase 6",
    title: "Voice (TTS)",
    detail: "Windows speech output + anti-echo gating & piper-tts bridge",
    status: "Integrated",
  },
  {
    phase: "Phase 7",
    title: "Hands-Free Wake & Modes",
    detail: "Continuous Wake up Milky/Daddy VAD listener + Gaming 0G VRAM",
    status: "Integrated",
  },
  {
    phase: "Phase 8",
    title: "Make It Yours (QLoRA & RAG)",
    detail: "1-click training_data.jsonl export + Sticky Notes search",
    status: "Integrated",
  },
];

interface AssistantExpandedModalProps {
  initialTab: "chat" | "resources" | "safety" | "phases";
  config: AssistantConfig;
  messages: ChatMessageEntry[];
  toolLogs: ToolCallAuditEntry[];
  runtimeStatus: AssistantRuntimeStatus | null;
  pullProgressLabel: string | null;
  audioDevices: AudioInputDeviceInfo[];
  voiceTelemetry: VoiceTelemetryEvent;
  appVersion: string;
  updateInfo: UpdateCheckResult | null;
  updateStatusMsg: string | null;
  onClose: () => void;
  onUpdateConfig: (patch: Partial<AssistantConfig>) => void;
  onSetMode: (mode: AssistantMode) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onRefreshAudioDevices: () => Promise<void>;
  onCheckUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onStartOllama: () => Promise<void>;
  onUnloadVram: () => Promise<void>;
  onPullModel: (model: string) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onExportTraining: () => Promise<TrainingExportResult>;
}

export function AssistantExpandedModal({
  initialTab,
  config,
  messages,
  toolLogs,
  runtimeStatus,
  pullProgressLabel,
  audioDevices,
  voiceTelemetry,
  appVersion,
  updateInfo,
  updateStatusMsg,
  onClose,
  onUpdateConfig,
  onSetMode,
  onRefreshStatus,
  onRefreshAudioDevices,
  onCheckUpdates,
  onInstallUpdate,
  onStartOllama,
  onUnloadVram,
  onPullModel,
  onClearHistory,
  onExportTraining,
}: AssistantExpandedModalProps) {
  const [tab, setTab] = useState<"chat" | "resources" | "safety" | "phases">(
    initialTab
  );
  const [newAllowApp, setNewAllowApp] = useState("");
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const hw = runtimeStatus?.hardware;

  const handleAddAllowApp = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newAllowApp.trim();
    if (!trimmed) return;
    if (!config.allowlistedApps.includes(trimmed)) {
      onUpdateConfig({
        allowlistedApps: [...config.allowlistedApps, trimmed],
      });
    }
    setNewAllowApp("");
  };

  const handleExport = async () => {
    const res = await onExportTraining();
    setExportStatus(`Exported ${res.recordCount} turn(s) to ${res.path}`);
  };

  return (
    <motion.div
      data-milk-modal="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 80,
        background: "rgba(8, 11, 22, 0.56)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={SPRING_SPEC}
        onClick={(e) => e.stopPropagation()}
        className="glossy-panel-dark"
        style={{
          width: "min(860px, 92vw)",
          height: "min(590px, 84vh)",
          borderRadius: 26,
          padding: 20,
          display: "flex",
          flexDirection: "column",
          gap: 14,
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <Sparkles size={17} color="#a5b4fc" />
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 720 }}>
                  MilkyWatch AI Cockpit
                </span>
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    fontFamily: "var(--font-mono)",
                    padding: "2px 7px",
                    borderRadius: 999,
                    background: "rgba(94, 124, 255, 0.34)",
                    border: "1px solid rgba(165, 180, 252, 0.45)",
                  }}
                >
                  v{appVersion}
                </span>
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: "rgba(255,255,255,0.62)",
                  fontFamily: "var(--font-mono)",
                }}
              >
                {hw?.gpuName ?? "NVIDIA GPU"} ·{" "}
                {hw ? `${hw.vramUsedMb}/${hw.vramTotalMb} MB VRAM` : "--"} ·{" "}
                {runtimeStatus?.ollamaRunning ? "Ollama Online" : "Ollama Offline"}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              onClick={() => void onRefreshStatus()}
              style={pillBtn(false)}
            >
              <RefreshCw size={12} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cockpit"
              style={pillBtn(false)}
            >
              <X size={13} />
            </button>
          </div>
        </div>

        {/* Navigation Pills */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {(
            [
              { id: "chat", label: "Trace & Prompt", icon: <Layers size={12} /> },
              {
                id: "resources",
                label: "Resources & Ollama",
                icon: <Cpu size={12} />,
              },
              {
                id: "safety",
                label: "Safety Gate & Allowlist",
                icon: <ShieldCheck size={12} />,
              },
              {
                id: "phases",
                label: "8-Phase Plan & Export",
                icon: <FileDown size={12} />,
              },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              style={pillBtn(tab === item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <div
          className="milk-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 12,
            paddingRight: 4,
          }}
        >
          {tab === "chat" && (
            <>
              <div style={cardBoxStyle}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                  Personalization System Prompt
                </div>
                <textarea
                  value={config.customSystemPrompt}
                  onChange={(e) =>
                    onUpdateConfig({ customSystemPrompt: e.target.value })
                  }
                  rows={3}
                  style={{
                    width: "100%",
                    borderRadius: 12,
                    border: "1px solid rgba(255,255,255,0.2)",
                    background: "rgba(0,0,0,0.3)",
                    color: "#ffffff",
                    padding: 10,
                    fontSize: 12,
                    resize: "vertical",
                    outline: "none",
                  }}
                />
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    marginTop: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({ thinkEnabled: !config.thinkEnabled })
                    }
                    style={pillBtn(config.thinkEnabled)}
                  >
                    <span>
                      Qwen Think Mode: {config.thinkEnabled ? "ON" : "FAST OFF"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onClearHistory()}
                    style={pillBtn(false)}
                  >
                    <Trash2 size={12} />
                    <span>Clear History</span>
                  </button>
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                  Recent Turns &amp; Tool Trace ({messages.length} msgs ·{" "}
                  {toolLogs.length} tool calls)
                </div>
                {messages.length === 0 ? (
                  <div style={{ fontSize: 12, opacity: 0.65 }}>
                    No messages yet. Use the AI Watch card below Web Shortcuts to
                    chat or invoke desktop commands.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {messages.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 12,
                          background:
                            m.role === "user"
                              ? "rgba(94,124,255,0.2)"
                              : "rgba(255,255,255,0.06)",
                          border: "1px solid rgba(255,255,255,0.12)",
                          fontSize: 12,
                        }}
                      >
                        <div
                          style={{
                            fontSize: 10,
                            fontFamily: "var(--font-mono)",
                            opacity: 0.65,
                            marginBottom: 3,
                          }}
                        >
                          {m.role.toUpperCase()} · {m.modelUsed}
                        </div>
                        <div>{m.content}</div>
                        {m.toolCalls.map((tc) => (
                          <div
                            key={tc.id}
                            style={{
                              marginTop: 5,
                              fontSize: 11,
                              fontFamily: "var(--font-mono)",
                              color: "#bfdbfe",
                            }}
                          >
                            [{tc.status}] {tc.name}({JSON.stringify(tc.arguments)}
                            ) -&gt; {tc.summary}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === "resources" && (
            <>
              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Resource Mode &amp; VRAM Budget (4 GB Ceiling)
                    </div>
                    <div style={{ fontSize: 11.5, opacity: 0.72 }}>
                      Active loads GPU 2B (~2.5 GB VRAM) · Gaming unloads GPU to
                      0 GB and uses 0.8B on CPU · Idle unloads everything.
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {(["idle", "active", "gaming"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => void onSetMode(m)}
                        style={pillBtn(config.mode === m)}
                      >
                        {m.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 8,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    Local Ollama Models &amp; Pulling
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => void onStartOllama()}
                      style={pillBtn(false)}
                    >
                      <Power size={12} />
                      <span>Start Ollama</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onUnloadVram()}
                      style={pillBtn(false)}
                    >
                      <span>Unload VRAM</span>
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 10,
                    marginBottom: 10,
                  }}
                >
                  <label style={fieldLabel}>
                    <span>Active GPU Model</span>
                    <input
                      type="text"
                      value={config.activeModel}
                      onChange={(e) =>
                        onUpdateConfig({ activeModel: e.target.value })
                      }
                      style={inputStyle}
                    />
                  </label>
                  <label style={fieldLabel}>
                    <span>Gaming CPU Model</span>
                    <input
                      type="text"
                      value={config.gamingCpuModel}
                      onChange={(e) =>
                        onUpdateConfig({ gamingCpuModel: e.target.value })
                      }
                      style={inputStyle}
                    />
                  </label>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => void onPullModel("qwen3.5:2b")}
                    style={pillBtn(false)}
                  >
                    <Download size={12} />
                    <span>Pull qwen3.5:2b (~2.0 GB)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onPullModel("qwen3.5:0.8b")}
                    style={pillBtn(false)}
                  >
                    <Download size={12} />
                    <span>Pull qwen3.5:0.8b (~0.7 GB)</span>
                  </button>
                </div>

                {pullProgressLabel && (
                  <div
                    style={{
                      marginTop: 8,
                      fontSize: 11,
                      fontFamily: "var(--font-mono)",
                      color: "#93c5fd",
                    }}
                  >
                    {pullProgressLabel}
                  </div>
                )}

                {runtimeStatus && runtimeStatus.installedModels.length > 0 && (
                  <div
                    style={{
                      marginTop: 10,
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 6,
                    }}
                  >
                    {runtimeStatus.installedModels.map((m) => (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() =>
                          onUpdateConfig({ activeModel: m.name })
                        }
                        style={pillBtn(config.activeModel === m.name)}
                      >
                        <span>
                          {m.name} ({m.sizeMb} MB{m.isLoaded ? " · LOADED" : ""})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Wake Word (openWakeWord · Phase 7)
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      &ldquo;Wake up Milky&rdquo; gives cleaner acoustic uniqueness
                      &amp; fewer accidental TV/YouTube false wakes than &ldquo;Wake up Daddy&rdquo;.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({ wakeEnabled: !config.wakeEnabled })
                    }
                    style={pillBtn(config.wakeEnabled)}
                  >
                    {config.wakeEnabled ? "Wake ON" : "Wake OFF"}
                  </button>
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: 8,
                    flexWrap: "wrap",
                    alignItems: "center",
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({
                        wakeWord: "Wake up Milky",
                        wakeEnabled: true,
                      })
                    }
                    style={pillBtn(/milky/i.test(config.wakeWord))}
                  >
                    Wake up Milky (Recommended)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({
                        wakeWord: "Wake up Daddy",
                        wakeEnabled: true,
                      })
                    }
                    style={pillBtn(/daddy/i.test(config.wakeWord))}
                  >
                    Wake up Daddy
                  </button>
                  <input
                    type="text"
                    value={config.wakeWord}
                    onChange={(e) =>
                      onUpdateConfig({ wakeWord: e.target.value })
                    }
                    aria-label="Custom wake phrase"
                    style={{ ...inputStyle, flex: 1, minWidth: 160 }}
                  />
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Microphone Routing &amp; Voice Level (Bluetooth / Earphones / Drivers)
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      Auto-follow prefers connected Bluetooth headsets &amp; wired earphones via Windows WASAPI, or pin a specific audio device below.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onRefreshAudioDevices()}
                    style={pillBtn(false)}
                  >
                    <RefreshCw size={11} />
                    <span>Refresh Mics</span>
                  </button>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1.4fr 1fr",
                    gap: 10,
                    alignItems: "end",
                  }}
                >
                  <label style={fieldLabel}>
                    <span>Active Capture Device ({audioDevices.length} found)</span>
                    <select
                      aria-label="Cockpit audio device selector"
                      value={config.audioInputDeviceId || "auto"}
                      onChange={(e) =>
                        onUpdateConfig({ audioInputDeviceId: e.target.value })
                      }
                      style={{ ...inputStyle, cursor: "pointer" }}
                    >
                      <option value="auto" style={{ background: "#121728" }}>
                        Auto (Bluetooth / Wired Headset Priority)
                      </option>
                      {audioDevices.map((dev) => (
                        <option
                          key={dev.id}
                          value={dev.id}
                          style={{ background: "#121728" }}
                        >
                          [{dev.kind.toUpperCase()}] {dev.name}
                          {dev.isRecommended ? " (Recommended)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={fieldLabel}>
                    <span>
                      Mic Boost Gain: {(config.micGain ?? 1.5).toFixed(1)}x
                    </span>
                    <input
                      type="range"
                      min={0.8}
                      max={4.0}
                      step={0.1}
                      value={config.micGain ?? 1.5}
                      onChange={(e) =>
                        onUpdateConfig({ micGain: Number(e.target.value) })
                      }
                      className="milk-slider"
                      style={{ width: "100%" }}
                    />
                  </label>
                </div>

                <div
                  style={{
                    marginTop: 8,
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    fontSize: 11,
                    fontFamily: "var(--font-mono)",
                  }}
                >
                  <span style={{ opacity: 0.78 }}>
                    Live Input ({voiceTelemetry.state}): {voiceTelemetry.deviceName}
                  </span>
                  <div
                    style={{
                      flex: 1,
                      height: 6,
                      borderRadius: 999,
                      background: "rgba(255,255,255,0.14)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        height: "100%",
                        width: `${Math.min(100, Math.round(voiceTelemetry.rms * 100))}%`,
                        background:
                          voiceTelemetry.state === "speech" ||
                          voiceTelemetry.state === "armed"
                            ? "#38bdf8"
                            : "#4ade80",
                        transition: "width 0.08s linear",
                      }}
                    />
                  </div>
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      MilkyShell Version &amp; Auto-Update (v{appVersion})
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      {updateStatusMsg ||
                        (updateInfo?.updateAvailable
                          ? `New release v${updateInfo.latestVersion} available on GitHub`
                          : `Installed build v${appVersion} — checks GitHub Releases automatically`)}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          autoCheckUpdates: !config.autoCheckUpdates,
                        })
                      }
                      style={pillBtn(config.autoCheckUpdates)}
                    >
                      Auto-Check: {config.autoCheckUpdates ? "ON" : "OFF"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onCheckUpdates()}
                      style={pillBtn(false)}
                    >
                      <RefreshCw size={11} />
                      <span>Check Updates</span>
                    </button>
                    {updateInfo?.updateAvailable && updateInfo.downloadUrl && (
                      <button
                        type="button"
                        onClick={() => void onInstallUpdate()}
                        style={pillBtn(true)}
                      >
                        <Download size={11} />
                        <span>Update to v{updateInfo.latestVersion}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === "safety" && (
            <div style={cardBoxStyle}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 10,
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    Safety Gate Allowlist (Phase 4)
                  </div>
                  <div style={{ fontSize: 11.5, opacity: 0.72 }}>
                    Only listed executables/schemes auto-run; everything else
                    and all destructive actions pause for Yes/No confirmation.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateConfig({
                      safetyMode:
                        config.safetyMode === "strict" ? "allowlist" : "strict",
                    })
                  }
                  style={pillBtn(config.safetyMode === "strict")}
                >
                  <span>
                    Policy:{" "}
                    {config.safetyMode === "strict"
                      ? "Strict (Ask All)"
                      : "Allowlist"}
                  </span>
                </button>
              </div>

              <form
                onSubmit={handleAddAllowApp}
                style={{ display: "flex", gap: 8, marginBottom: 10 }}
              >
                <input
                  type="text"
                  value={newAllowApp}
                  onChange={(e) => setNewAllowApp(e.target.value)}
                  placeholder="Add allowed exe or scheme (e.g. code.exe, spotify.exe)"
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button type="submit" style={pillBtn(true)}>
                  <Plus size={12} />
                  <span>Add</span>
                </button>
              </form>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {config.allowlistedApps.map((app) => (
                  <span
                    key={app}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      padding: "4px 9px",
                      borderRadius: 999,
                      background: "rgba(255,255,255,0.12)",
                      border: "1px solid rgba(255,255,255,0.2)",
                      fontSize: 11,
                      fontFamily: "var(--font-mono)",
                    }}
                  >
                    <span>{app}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          allowlistedApps: config.allowlistedApps.filter(
                            (x) => x !== app
                          ),
                        })
                      }
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "rgba(255,255,255,0.7)",
                        cursor: "pointer",
                        padding: 0,
                        display: "flex",
                      }}
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {tab === "phases" && (
            <>
              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    marginBottom: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Phase 8 Dataset Export &amp; Python Sidecar (`assistant-sidecar/`)
                    </div>
                    <div style={{ fontSize: 11.5, opacity: 0.72 }}>
                      Export verified chat + tool-call pairs into JSONL for
                      Qwen3.5 Unsloth QLoRA fine-tuning, or launch Python STT/TTS
                      on port 8765.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleExport()}
                    style={pillBtn(true)}
                  >
                    <FileDown size={13} />
                    <span>Export QLoRA JSONL</span>
                  </button>
                </div>
                {exportStatus && (
                  <div
                    style={{
                      fontSize: 11,
                      fontFamily: "var(--font-mono)",
                      color: "#86efac",
                    }}
                  >
                    {exportStatus}
                  </div>
                )}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                }}
              >
                {PHASES_PLAN.map((p) => (
                  <div key={p.phase} style={cardBoxStyle}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: 3,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 750,
                          color: "#a5b4fc",
                        }}
                      >
                        {p.phase} · {p.title}
                      </span>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 700,
                          padding: "2px 7px",
                          borderRadius: 999,
                          background:
                            p.status === "Integrated"
                              ? "rgba(34,197,94,0.22)"
                              : "rgba(245,158,11,0.24)",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 3,
                        }}
                      >
                        <CheckCircle2 size={10} />
                        {p.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.78 }}>{p.detail}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

const cardBoxStyle: React.CSSProperties = {
  borderRadius: 16,
  padding: 13,
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.14)",
};

const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 11,
  color: "rgba(255,255,255,0.78)",
};

const inputStyle: React.CSSProperties = {
  borderRadius: 10,
  border: "1px solid rgba(255,255,255,0.22)",
  background: "rgba(0,0,0,0.3)",
  color: "#ffffff",
  padding: "7px 10px",
  fontSize: 12,
  fontFamily: "var(--font-mono)",
  outline: "none",
};

function pillBtn(active: boolean): React.CSSProperties {
  return {
    border: active
      ? "1px solid rgba(165, 180, 252, 0.7)"
      : "1px solid rgba(255,255,255,0.2)",
    background: active ? "rgba(94, 124, 255, 0.44)" : "rgba(255,255,255,0.1)",
    color: "#ffffff",
    borderRadius: 999,
    padding: "5px 11px",
    fontSize: 11,
    fontWeight: 650,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
  };
}
