import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowUp,
  Check,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  HardDrive,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Play,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import { ASSISTANT_TOOL_CATALOG } from "../lib/assistantTools";
import { getGlassPanelStyle } from "../lib/glassStyle";
import { isTauriRuntime } from "../lib/tauri";
import {
  AssistantConfig,
  AssistantMode,
  AssistantRuntimeStatus,
  AudioInputDeviceInfo,
  ChatMessageEntry,
  CloudFallbackEvent,
  PendingToolConfirmation,
  ToolCallAuditEntry,
  VoiceTelemetryEvent,
} from "../types/shell";

type WatchFace = "chat" | "tools" | "modes";
type ToolsSubTab = "log" | "registry";

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

const QUICK_CHIPS = [
  { label: "Date & Time", cmd: "/time" },
  { label: "Vitals", cmd: "/vitals" },
  { label: "Tile Grid", cmd: "/tile grid" },
  { label: "Focus Note", cmd: "/note Focus Sprint | Review desktop tasks" },
];

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface AssistantWatchWidgetProps {
  config: AssistantConfig;
  messages: ChatMessageEntry[];
  toolLogs: ToolCallAuditEntry[];
  runtimeStatus: AssistantRuntimeStatus | null;
  pendingConfirm: PendingToolConfirmation | null;
  isBusy: boolean;
  streamingText: string;
  activeToolLabel: string | null;
  pullProgressLabel: string | null;
  audioDevices: AudioInputDeviceInfo[];
  voiceTelemetry: VoiceTelemetryEvent;
  pttActive: boolean;
  lastHeardSpeech?: string | null;
  onClearLastHeard?: () => void;
  dictatingDraft?: string | null;
  onClearDictatingDraft?: () => void;
  cloudTransitionNotice?: CloudFallbackEvent | null;
  onClearCloudTransitionNotice?: () => void;
  aiOnlineReady?: boolean;
  onStartAllAiModels?: (mode?: "online" | "offline") => Promise<void>;
  bgOpacity: number;
  isSelectedForTransparency: boolean;
  onSelectForTransparency: () => void;
  onSendPrompt: (text: string) => Promise<void>;
  onResolveConfirm: (allowed: boolean) => Promise<void>;
  onReplayTool: (entry: ToolCallAuditEntry) => Promise<void>;
  onSetMode: (mode: AssistantMode) => Promise<void>;
  onUpdateConfig: (patch: Partial<AssistantConfig>) => void;
  onToggleToolConfirm: (toolName: string, requireConfirm: boolean) => void;
  onRefreshStatus: () => Promise<void>;
  onRefreshAudioDevices: () => Promise<void>;
  onTogglePtt: () => Promise<void>;
  onStartOllama: () => Promise<void>;
  onUnloadVram: () => Promise<void>;
  onPullModel: (model: string) => Promise<void>;
  onOpenExpanded: (tab?: "chat" | "resources" | "safety" | "phases") => void;
}

export function AssistantWatchWidget({
  config,
  messages,
  toolLogs,
  runtimeStatus,
  pendingConfirm,
  isBusy,
  streamingText,
  activeToolLabel,
  pullProgressLabel,
  audioDevices,
  voiceTelemetry,
  pttActive,
  lastHeardSpeech,
  onClearLastHeard,
  dictatingDraft,
  onClearDictatingDraft,
  cloudTransitionNotice,
  onClearCloudTransitionNotice,
  aiOnlineReady,
  onStartAllAiModels,
  bgOpacity,
  isSelectedForTransparency,
  onSelectForTransparency,
  onSendPrompt,
  onResolveConfirm,
  onReplayTool,
  onSetMode,
  onUpdateConfig,
  onToggleToolConfirm,
  onRefreshStatus,
  onRefreshAudioDevices,
  onTogglePtt,
  onStartOllama,
  onUnloadVram,
  onPullModel,
  onOpenExpanded,
}: AssistantWatchWidgetProps) {
  const [face, setFace] = useState<WatchFace>("chat");
  const [toolsSubTab, setToolsSubTab] = useState<ToolsSubTab>("log");
  const [input, setInput] = useState("");
  const [browserListening, setBrowserListening] = useState(false);
  const [highlightedLogId, setHighlightedLogId] = useState<string | null>(null);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const listening = isTauriRuntime()
    ? pttActive ||
      voiceTelemetry.state === "ptt" ||
      voiceTelemetry.state === "speech" ||
      voiceTelemetry.state === "armed"
    : browserListening;

  useEffect(() => {
    if (face !== "chat") return;
    const raf = window.requestAnimationFrame(() => {
      if (feedRef.current) {
        feedRef.current.scrollTop = feedRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [face, messages, streamingText, pendingConfirm]);

  const hw = runtimeStatus?.hardware;
  const vramUsedGb = hw ? (hw.vramUsedMb / 1024).toFixed(1) : "0.0";
  const vramTotalGb = hw ? Math.max(1, Math.round(hw.vramTotalMb / 1024)) : 4;
  const vramPct =
    hw && hw.vramTotalMb > 0
      ? Math.min(100, Math.round((hw.vramUsedMb / hw.vramTotalMb) * 100))
      : 0;
  const ramPct =
    hw && hw.ramTotalMb > 0
      ? Math.min(100, Math.round((hw.ramUsedMb / hw.ramTotalMb) * 100))
      : 0;

  const activeModelShort = useMemo(() => {
    const raw =
      config.mode === "gaming" ? config.gamingCpuModel : config.activeModel;
    return raw.replace(/^qwen/i, "Q").slice(0, 11);
  }, [config.mode, config.activeModel, config.gamingCpuModel]);

  const modeTone =
    config.mode === "gaming"
      ? { dot: "#f59e0b", pillBg: "rgba(245, 158, 11, 0.24)", label: "GAME" }
      : config.mode === "idle"
        ? { dot: "#94a3b8", pillBg: "rgba(148, 163, 184, 0.22)", label: "IDLE" }
        : { dot: "#4ade80", pillBg: "rgba(74, 222, 128, 0.22)", label: "ACTIVE" };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isBusy) return;
    setInput("");
    setFace("chat");
    void onSendPrompt(trimmed);
  };

  const toggleVoiceInput = () => {
    if (isTauriRuntime()) {
      void onTogglePtt();
      return;
    }

    if (browserListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setBrowserListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setFace("modes");
      onOpenExpanded("resources");
      return;
    }

    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript?.trim() ?? "";
      setBrowserListening(false);
      if (transcript) {
        setFace("chat");
        void onSendPrompt(transcript);
      }
    };
    rec.onerror = () => setBrowserListening(false);
    rec.onend = () => setBrowserListening(false);
    recognitionRef.current = rec;
    setBrowserListening(true);
    rec.start();
  };

  const deviceKindTag =
    voiceTelemetry.deviceKind === "bluetooth"
      ? "BT"
      : voiceTelemetry.deviceKind === "headset"
        ? "Earphones"
        : voiceTelemetry.deviceKind === "usb"
          ? "USB"
          : voiceTelemetry.deviceKind === "driver"
            ? "System"
            : "Mic";

  const groupedTools = useMemo(() => {
    return {
      "Desktop OS": ASSISTANT_TOOL_CATALOG.filter(
        (t) => t.category === "Desktop OS"
      ),
      "MilkyShell UI": ASSISTANT_TOOL_CATALOG.filter(
        (t) => t.category === "MilkyShell UI"
      ),
      "Info & Vitals": ASSISTANT_TOOL_CATALOG.filter(
        (t) => t.category === "Info & Vitals"
      ),
    };
  }, []);

  return (
    <div
      data-milk-widget="assistant"
      onPointerDownCapture={onSelectForTransparency}
      className="glossy-panel specular-sheen"
      style={{
        ...getGlassPanelStyle(
          bgOpacity,
          "light",
          isSelectedForTransparency
        ),
        flex: 1,
        minHeight: 220,
        borderRadius: 24,
        padding: "10px 11px",
        display: "flex",
        flexDirection: "column",
        gap: 7,
        overflow: "hidden",
      }}
    >
      {/* Watch Bezel Header: Live Mode + Ollama/VRAM Status + Expand Cockpit */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 5,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            minWidth: 0,
          }}
        >
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: "50%",
              background: modeTone.dot,
              boxShadow: `0 0 8px ${modeTone.dot}`,
              flexShrink: 0,
            }}
          />
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 720,
              letterSpacing: "-0.01em",
              whiteSpace: "nowrap",
            }}
          >
            AI Watch
          </span>
          <button
            type="button"
            onClick={() => {
              const nextMode = config.aiEngineMode === "online" ? "offline" : "online";
              if (onStartAllAiModels) {
                void onStartAllAiModels(nextMode);
              } else {
                onUpdateConfig({ aiEngineMode: nextMode });
              }
            }}
            title={
              config.aiEngineMode === "online"
                ? `Online Groq Mode (${config.groqChatModel || "openai/gpt-oss-120b"}) · click to switch Offline`
                : `Offline Local Mode (${activeModelShort}) · click to switch Online Groq`
            }
            style={{
              fontSize: 9,
              fontWeight: 750,
              fontFamily: "var(--font-mono)",
              padding: "1px 6px",
              borderRadius: 999,
              background:
                config.aiEngineMode === "online"
                  ? "rgba(56, 189, 248, 0.28)"
                  : modeTone.pillBg,
              border:
                config.aiEngineMode === "online"
                  ? "1px solid rgba(125, 211, 252, 0.55)"
                  : "1px solid rgba(255,255,255,0.2)",
              color: "#ffffff",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
            }}
          >
            {config.aiEngineMode === "online" ? <Cloud size={9} /> : <HardDrive size={9} />}
            <span>
              {config.aiEngineMode === "online"
                ? aiOnlineReady
                  ? "ONLINE · GROQ"
                  : "ONLINE"
                : `${modeTone.label} · ${vramUsedGb}/${vramTotalGb}G`}
            </span>
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            onClick={() =>
              void (onStartAllAiModels
                ? onStartAllAiModels(config.aiEngineMode === "online" ? "online" : "offline")
                : onStartOllama())
            }
            title={
              config.aiEngineMode === "online"
                ? "Start / Verify Groq Online Pipeline"
                : "Start Local Ollama Engine"
            }
            style={bezelIconBtn(
              config.aiEngineMode === "online"
                ? Boolean(aiOnlineReady)
                : Boolean(runtimeStatus?.ollamaRunning)
            )}
          >
            <Power size={10.5} />
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateConfig({ speakReplies: !config.speakReplies })
            }
            title={
              config.speakReplies
                ? "Spoken replies ON (click to mute)"
                : "Spoken replies OFF (click to speak)"
            }
            style={bezelIconBtn(config.speakReplies)}
          >
            {config.speakReplies ? (
              <Volume2 size={11} />
            ) : (
              <VolumeX size={11} />
            )}
          </button>

          <button
            type="button"
            onClick={() => void onRefreshStatus()}
            title="Refresh Ollama & GPU VRAM status"
            style={bezelIconBtn(false)}
          >
            <RefreshCw size={10.5} />
          </button>

          <button
            type="button"
            onClick={() => onOpenExpanded("chat")}
            title="Open Full AI Cockpit, Allowlist & 8-Phase Plan"
            style={bezelIconBtn(false)}
          >
            <Maximize2 size={10.5} />
          </button>
        </div>
      </div>

      {/* Watch Face Switcher: Chat | Tools History | Modes & Vitals */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          padding: 2.5,
          borderRadius: 999,
          background: "rgba(0,0,0,0.26)",
          border: "1px solid rgba(255,255,255,0.16)",
          gap: 2,
          flexShrink: 0,
        }}
      >
        {(
          [
            {
              id: "chat",
              label: "Chat",
              icon: <MessageSquare size={10.5} />,
            },
            {
              id: "tools",
              label: toolLogs.length > 0 ? `Tools (${toolLogs.length})` : "Tools",
              icon: <Wrench size={10.5} />,
            },
            {
              id: "modes",
              label: "Modes",
              icon: <Cpu size={10.5} />,
            },
          ] as const
        ).map((tab) => {
          const active = face === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFace(tab.id)}
              style={{
                border: "none",
                borderRadius: 999,
                padding: "4px 5px",
                fontSize: 10,
                fontWeight: 680,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
                background: active ? "rgba(255,255,255,0.92)" : "transparent",
                color: active ? "#121728" : "rgba(255,255,255,0.8)",
                whiteSpace: "nowrap",
                overflow: "hidden",
              }}
            >
              {tab.icon}
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* ========================= FACE 1: CHAT ========================= */}
      {face === "chat" && (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div
            ref={feedRef}
            className="milk-scroll"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 6,
              paddingRight: 2,
            }}
          >
            {messages.length === 0 && !isBusy ? (
              <div
                style={{
                  borderRadius: 14,
                  border: "1px dashed rgba(255,255,255,0.22)",
                  background: "rgba(0,0,0,0.16)",
                  padding: "9px 10px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    fontSize: 10.5,
                    fontWeight: 680,
                    color: "rgba(255,255,255,0.92)",
                  }}
                >
                  <Sparkles size={11.5} color="#a5b4fc" />
                  <span>
                    {runtimeStatus?.ollamaRunning
                      ? `${activeModelShort} Ready`
                      : "Direct Tools + Ollama Ready"}
                  </span>
                </div>
                <div
                  style={{
                    fontSize: 10,
                    lineHeight: 1.35,
                    color: "rgba(255,255,255,0.68)",
                  }}
                >
                  Ask naturally or tap a watch action to control OS &amp; widgets:
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {QUICK_CHIPS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => void onSendPrompt(chip.cmd)}
                      style={watchChipStyle}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === "user";
                return (
                  <div
                    key={msg.id}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: isUser ? "flex-end" : "flex-start",
                      gap: 3,
                    }}
                  >
                    <div
                      style={{
                        maxWidth: "90%",
                        borderRadius: isUser
                          ? "13px 13px 4px 13px"
                          : "13px 13px 13px 4px",
                        padding: "6px 9px",
                        fontSize: 10.8,
                        lineHeight: 1.38,
                        userSelect: "text",
                        WebkitUserSelect: "text",
                        background: isUser
                          ? "linear-gradient(145deg, rgba(94, 124, 255, 0.72), rgba(75, 102, 232, 0.56))"
                          : "rgba(15, 18, 30, 0.52)",
                        border: isUser
                          ? "1px solid rgba(165, 180, 252, 0.45)"
                          : "1px solid rgba(255, 255, 255, 0.16)",
                        color: "#ffffff",
                        wordBreak: "break-word",
                      }}
                    >
                      {!isUser && (
                        <div
                          style={{
                            fontSize: 8.5,
                            fontWeight: 700,
                            color: "rgba(255,255,255,0.52)",
                            marginBottom: 2,
                            fontFamily: "var(--font-mono)",
                          }}
                        >
                          {msg.modelUsed}
                        </div>
                      )}
                      <div>{msg.content}</div>
                    </div>

                    {/* Inline Called-Function Trace Badges */}
                    {msg.toolCalls.length > 0 && (
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 3,
                          maxWidth: "94%",
                        }}
                      >
                        {msg.toolCalls.map((tc) => (
                          <button
                            key={tc.id}
                            type="button"
                            onClick={() => {
                              setHighlightedLogId(tc.id);
                              setToolsSubTab("log");
                              setFace("tools");
                            }}
                            title={`${tc.summary} (click to inspect in Tools)`}
                            style={{
                              border: "1px solid rgba(255,255,255,0.2)",
                              background:
                                tc.status === "denied" || tc.status === "blocked"
                                  ? "rgba(239, 68, 68, 0.24)"
                                  : tc.status === "pending_confirm"
                                    ? "rgba(245, 158, 11, 0.26)"
                                    : tc.status === "error"
                                      ? "rgba(244, 63, 94, 0.26)"
                                      : "rgba(34, 197, 94, 0.2)",
                              color: "#ffffff",
                              borderRadius: 999,
                              padding: "2px 6px",
                              fontSize: 9,
                              fontFamily: "var(--font-mono)",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              cursor: "pointer",
                              maxWidth: "100%",
                            }}
                          >
                            <StatusGlyph status={tc.status} />
                            <span
                              style={{
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {tc.name}
                            </span>
                            {tc.durationMs > 0 && (
                              <span style={{ opacity: 0.65 }}>
                                {tc.durationMs}ms
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Streaming Live Bubble */}
            {isBusy && (
              <div
                style={{
                  borderRadius: "13px 13px 13px 4px",
                  padding: "6px 9px",
                  fontSize: 10.5,
                  lineHeight: 1.36,
                  background: "rgba(15, 18, 30, 0.52)",
                  border: "1px solid rgba(165, 180, 252, 0.36)",
                  color: "rgba(255,255,255,0.92)",
                  maxWidth: "90%",
                }}
              >
                {activeToolLabel && (
                  <div
                    style={{
                      fontSize: 9,
                      fontFamily: "var(--font-mono)",
                      color: "#93c5fd",
                      marginBottom: 2,
                    }}
                  >
                    Running {activeToolLabel}...
                  </div>
                )}
                <div>{streamingText || "Thinking..."}</div>
              </div>
            )}

            {/* Inline Phase 4 Safety Gate Confirmation Prompt */}
            {pendingConfirm && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={SPRING_SPEC}
                style={{
                  borderRadius: 14,
                  padding: "8px 9px",
                  background: "rgba(245, 158, 11, 0.22)",
                  border: "1px solid rgba(251, 191, 36, 0.58)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    fontSize: 10.5,
                    fontWeight: 700,
                    color: "#fde68a",
                  }}
                >
                  <ShieldAlert size={12} />
                  <span>Safety Gate Confirm</span>
                </div>
                <div
                  style={{
                    fontSize: 9.8,
                    fontFamily: "var(--font-mono)",
                    color: "#ffffff",
                    wordBreak: "break-word",
                  }}
                >
                  {pendingConfirm.toolName}(
                  {JSON.stringify(pendingConfirm.arguments)})
                </div>
                <div
                  style={{
                    fontSize: 9.5,
                    color: "rgba(255,255,255,0.78)",
                  }}
                >
                  {pendingConfirm.reason}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => void onResolveConfirm(true)}
                    style={{
                      flex: 1,
                      border: "1px solid rgba(74, 222, 128, 0.55)",
                      background: "rgba(34, 197, 94, 0.38)",
                      color: "#ffffff",
                      borderRadius: 999,
                      padding: "4px 8px",
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                    }}
                  >
                    <Check size={11} />
                    <span>Allow</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onResolveConfirm(false)}
                    style={{
                      flex: 1,
                      border: "1px solid rgba(248, 113, 113, 0.55)",
                      background: "rgba(239, 68, 68, 0.34)",
                      color: "#ffffff",
                      borderRadius: 999,
                      padding: "4px 8px",
                      fontSize: 10,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                    }}
                  >
                    <X size={11} />
                    <span>Deny</span>
                  </button>
                </div>
              </motion.div>
            )}
          </div>

          {/* Cloud -> Local Fallback Banner */}
          {cloudTransitionNotice && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                padding: "4px 8px",
                borderRadius: 11,
                background: "rgba(245, 158, 11, 0.2)",
                border: "1px solid rgba(251, 191, 36, 0.55)",
                fontSize: 9.2,
                color: "#fef3c7",
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                onClick={() => onOpenExpanded("resources")}
                title="Open Settings to inspect exact cloud transition diagnostics"
                style={{
                  border: "none",
                  background: "transparent",
                  color: "inherit",
                  padding: 0,
                  textAlign: "left",
                  cursor: "pointer",
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                Cloud err &rarr; switched to Local ({cloudTransitionNotice.reason.slice(0, 46)}) · Tap Settings
              </button>
              <button
                type="button"
                onClick={() => onClearCloudTransitionNotice?.()}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "rgba(255,255,255,0.75)",
                  cursor: "pointer",
                  padding: 0,
                  display: "flex",
                }}
              >
                <X size={10} />
              </button>
            </div>
          )}

          {/* Live Voice Input / Wake Word Strip */}
          {(config.wakeEnabled ||
            pttActive ||
            voiceTelemetry.state !== "idle") && (
            <div
              onClick={() => onOpenExpanded("resources")}
              title={
                voiceTelemetry.errorMessage ||
                `${voiceTelemetry.deviceName} · ${voiceTelemetry.engine} (click for Audio settings)`
              }
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                padding: "3px 7px",
                borderRadius: 999,
                background:
                  voiceTelemetry.state === "error"
                    ? "rgba(239, 68, 68, 0.24)"
                    : voiceTelemetry.state === "armed"
                      ? "rgba(56, 189, 248, 0.25)"
                      : "rgba(0, 0, 0, 0.28)",
                border:
                  voiceTelemetry.state === "armed" || voiceTelemetry.state === "speech"
                    ? "1px solid rgba(56, 189, 248, 0.55)"
                    : "1px solid rgba(255,255,255,0.14)",
                fontSize: 8.8,
                color: "rgba(255,255,255,0.88)",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background:
                      voiceTelemetry.state === "error"
                        ? "#f87171"
                        : voiceTelemetry.state === "armed" ||
                            voiceTelemetry.state === "speech" ||
                            pttActive
                          ? "#38bdf8"
                          : voiceTelemetry.state === "transcribing"
                            ? "#fbbf24"
                            : "#4ade80",
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {voiceTelemetry.state === "armed"
                    ? "Awake — speak prompt + say 'dot'..."
                    : voiceTelemetry.state === "transcribing"
                      ? `Recognizing (${deviceKindTag})...`
                      : voiceTelemetry.state === "error"
                        ? voiceTelemetry.errorMessage || "Mic unavailable"
                        : `${deviceKindTag} · ${voiceTelemetry.deviceName.replace(/\s*\([^)]*\)/g, "").slice(0, 18)}`}
                </span>
              </div>
              <div
                style={{
                  width: 34,
                  height: 4,
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.16)",
                  overflow: "hidden",
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    height: "100%",
                    width: `${Math.min(100, Math.round(voiceTelemetry.rms * 100))}%`,
                    background:
                      voiceTelemetry.state === "speech" || pttActive
                        ? "#38bdf8"
                        : "#4ade80",
                    transition: "width 0.08s linear",
                  }}
                />
              </div>
            </div>
          )}

          {dictatingDraft && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                padding: "4px 8px",
                borderRadius: 12,
                background: "rgba(56, 189, 248, 0.22)",
                border: "1px solid rgba(125, 211, 252, 0.55)",
                fontSize: 9.5,
                color: "#f0f9ff",
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                Draft: &ldquo;{dictatingDraft}&rdquo; · say &ldquo;dot&rdquo; to send
              </span>
              <button
                type="button"
                onClick={() => {
                  const cmd = dictatingDraft;
                  onClearDictatingDraft?.();
                  void onSendPrompt(cmd);
                }}
                title="Send dictated draft now"
                style={{
                  border: "none",
                  background: "rgba(34,197,94,0.35)",
                  color: "#fff",
                  borderRadius: 999,
                  padding: "2px 6px",
                  fontSize: 9,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Send
              </button>
              <button
                type="button"
                onClick={() => onClearDictatingDraft?.()}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "rgba(255,255,255,0.75)",
                  cursor: "pointer",
                  padding: 0,
                  display: "flex",
                }}
              >
                <X size={10} />
              </button>
            </div>
          )}

          {lastHeardSpeech && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                padding: "4px 8px",
                borderRadius: 12,
                background: "rgba(56, 189, 248, 0.14)",
                border: "1px solid rgba(56, 189, 248, 0.35)",
                fontSize: 9.5,
                color: "#e0f2fe",
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  const cmd = lastHeardSpeech;
                  onClearLastHeard?.();
                  void onSendPrompt(cmd);
                }}
                title="Click to send spoken text directly to AI"
                style={{
                  border: "none",
                  background: "transparent",
                  color: "inherit",
                  padding: 0,
                  textAlign: "left",
                  cursor: "pointer",
                  flex: 1,
                  minWidth: 0,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                Heard: &ldquo;{lastHeardSpeech}&rdquo; · tap to send
              </button>
              <button
                type="button"
                onClick={() => onClearLastHeard?.()}
                style={{
                  border: "none",
                  background: "transparent",
                  color: "rgba(255,255,255,0.7)",
                  cursor: "pointer",
                  padding: 0,
                  display: "flex",
                }}
              >
                <X size={10} />
              </button>
            </div>
          )}

          {/* Watch Crown Composer */}
          <form
            onSubmit={handleSubmit}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 5,
              padding: "3px 4px 3px 5px",
              borderRadius: 999,
              background: "rgba(10, 14, 26, 0.45)",
              border: "1px solid rgba(255,255,255,0.22)",
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              onClick={toggleVoiceInput}
              title={
                listening
                  ? "Stop voice capture"
                  : `Push-to-talk (${voiceTelemetry.deviceName})`
              }
              style={{
                width: 24,
                height: 24,
                borderRadius: "50%",
                border: "none",
                background: listening
                  ? "rgba(239, 68, 68, 0.85)"
                  : "rgba(255,255,255,0.12)",
                color: "#ffffff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                flexShrink: 0,
              }}
            >
              {listening ? <MicOff size={11} /> : <Mic size={11} />}
            </button>

            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                voiceTelemetry.state === "armed"
                  ? "Speak command now..."
                  : listening
                    ? "Listening..."
                    : "Ask AI or /cmd..."
              }
              aria-label="Assistant command input"
              style={{
                flex: 1,
                minWidth: 0,
                border: "none",
                outline: "none",
                background: "transparent",
                color: "#ffffff",
                fontSize: 11,
                padding: "2px 3px",
              }}
            />

            <button
              type="submit"
              disabled={!input.trim() || isBusy}
              title="Send message"
              style={{
                width: 24,
                height: 24,
                borderRadius: "50%",
                border: "none",
                background:
                  !input.trim() || isBusy
                    ? "rgba(255,255,255,0.12)"
                    : "var(--accent-primary)",
                color: "#ffffff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: !input.trim() || isBusy ? "default" : "pointer",
                flexShrink: 0,
              }}
            >
              <ArrowUp size={12} />
            </button>
          </form>
        </div>
      )}

      {/* ================= FACE 2: CALLED FUNCTIONS HISTORY & TOOLS ================= */}
      {face === "tools" && (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 4,
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                onClick={() => setToolsSubTab("log")}
                style={subTabPill(toolsSubTab === "log")}
              >
                Called ({toolLogs.length})
              </button>
              <button
                type="button"
                onClick={() => setToolsSubTab("registry")}
                style={subTabPill(toolsSubTab === "registry")}
              >
                Catalog ({ASSISTANT_TOOL_CATALOG.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => onOpenExpanded("safety")}
              title="Edit Safety Gate allowlist & audit settings"
              style={subTabPill(false)}
            >
              <ShieldCheck size={10} />
              <span>Gate</span>
            </button>
          </div>

          <div
            className="milk-scroll"
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 5,
              paddingRight: 2,
            }}
          >
            {toolsSubTab === "log" ? (
              toolLogs.length === 0 ? (
                <div
                  style={{
                    borderRadius: 12,
                    border: "1px dashed rgba(255,255,255,0.2)",
                    padding: 14,
                    textAlign: "center",
                    fontSize: 10.5,
                    color: "rgba(255,255,255,0.6)",
                  }}
                >
                  No functions called yet. Run a command in Chat or tap Catalog.
                </div>
              ) : (
                toolLogs.map((entry) => {
                  const highlighted = highlightedLogId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      style={{
                        borderRadius: 12,
                        padding: "6px 8px",
                        background: highlighted
                          ? "rgba(94, 124, 255, 0.25)"
                          : "rgba(0,0,0,0.22)",
                        border: highlighted
                          ? "1px solid rgba(165, 180, 252, 0.5)"
                          : "1px solid rgba(255,255,255,0.14)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 2,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 4,
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 4,
                            minWidth: 0,
                          }}
                        >
                          <StatusGlyph status={entry.verdict} />
                          <span
                            style={{
                              fontFamily: "var(--font-mono)",
                              fontSize: 10,
                              fontWeight: 700,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {entry.toolName}
                          </span>
                        </div>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            flexShrink: 0,
                          }}
                        >
                          <span
                            style={{
                              fontSize: 8.5,
                              color: "rgba(255,255,255,0.55)",
                              fontFamily: "var(--font-mono)",
                            }}
                          >
                            {entry.durationMs}ms
                          </span>
                          <button
                            type="button"
                            onClick={() => void onReplayTool(entry)}
                            title="Re-run this tool through Safety Gate"
                            style={bezelIconBtn(false)}
                          >
                            <Play size={9.5} />
                          </button>
                        </div>
                      </div>
                      <div
                        style={{
                          fontSize: 9.5,
                          color: "rgba(255,255,255,0.8)",
                          lineHeight: 1.3,
                        }}
                      >
                        {entry.summary}
                      </div>
                      <div
                        style={{
                          fontSize: 8.5,
                          fontFamily: "var(--font-mono)",
                          color: "rgba(255,255,255,0.48)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {JSON.stringify(entry.arguments)} ·{" "}
                        {new Date(entry.timestampMs).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    </div>
                  );
                })
              )
            ) : (
              Object.entries(groupedTools).map(([cat, list]) => (
                <div
                  key={cat}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    marginBottom: 4,
                  }}
                >
                  <div
                    style={{
                      fontSize: 9,
                      fontWeight: 750,
                      letterSpacing: "0.06em",
                      textTransform: "uppercase",
                      color: "rgba(255,255,255,0.55)",
                      paddingLeft: 2,
                    }}
                  >
                    {cat}
                  </div>
                  {list.map((tool) => {
                    const requireConfirm =
                      config.confirmOverrides[tool.name] ??
                      tool.defaultRiskTier === "confirm_required";
                    return (
                      <div
                        key={tool.name}
                        style={{
                          borderRadius: 10,
                          padding: "5px 7px",
                          background: "rgba(0,0,0,0.2)",
                          border: "1px solid rgba(255,255,255,0.12)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 10,
                              fontWeight: 650,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {tool.label}
                          </div>
                          <div
                            style={{
                              fontSize: 8.5,
                              fontFamily: "var(--font-mono)",
                              color: "rgba(255,255,255,0.52)",
                            }}
                          >
                            {tool.name}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onToggleToolConfirm(tool.name, !requireConfirm)
                          }
                          title={
                            requireConfirm
                              ? "Confirmation required (click to toggle)"
                              : "Auto-allowed (click to require confirmation)"
                          }
                          style={{
                            border: "1px solid rgba(255,255,255,0.2)",
                            background: requireConfirm
                              ? "rgba(245, 158, 11, 0.25)"
                              : "rgba(34, 197, 94, 0.22)",
                            color: "#ffffff",
                            borderRadius: 999,
                            padding: "2px 6px",
                            fontSize: 8.5,
                            fontWeight: 700,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 3,
                            flexShrink: 0,
                          }}
                        >
                          {requireConfirm ? (
                            <>
                              <Lock size={8.5} />
                              <span>Ask</span>
                            </>
                          ) : (
                            <span>Auto</span>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ================= FACE 3: MODES, VITALS & CONTROLS ================= */}
      {face === "modes" && (
        <div
          className="milk-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 3.5,
            paddingRight: 2,
          }}
        >
          {/* Dual AI Engine Mode Switcher: Online Groq Cloud vs Offline Local Ollama */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: 4,
            }}
          >
            <button
              type="button"
              onClick={() =>
                void (onStartAllAiModels ? onStartAllAiModels("online") : onUpdateConfig({ aiEngineMode: "online" }))
              }
              style={{
                borderRadius: 10,
                padding: "5px 6px",
                border:
                  config.aiEngineMode === "online"
                    ? "1px solid rgba(125, 211, 252, 0.8)"
                    : "1px solid rgba(255,255,255,0.16)",
                background:
                  config.aiEngineMode === "online"
                    ? "rgba(56, 189, 248, 0.28)"
                    : "rgba(0,0,0,0.22)",
                color: "#ffffff",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                fontSize: 10,
                fontWeight: 700,
              }}
            >
              <Cloud size={11} />
              <span>Online · Groq</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void (onStartAllAiModels ? onStartAllAiModels("offline") : onUpdateConfig({ aiEngineMode: "offline" }))
              }
              style={{
                borderRadius: 10,
                padding: "5px 6px",
                border:
                  config.aiEngineMode !== "online"
                    ? "1px solid rgba(74, 222, 128, 0.78)"
                    : "1px solid rgba(255,255,255,0.16)",
                background:
                  config.aiEngineMode !== "online"
                    ? "rgba(34, 197, 94, 0.25)"
                    : "rgba(0,0,0,0.22)",
                color: "#ffffff",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 5,
                fontSize: 10,
                fontWeight: 700,
              }}
            >
              <HardDrive size={11} />
              <span>Offline · Local</span>
            </button>
          </div>

          {/* 3-Way Mode Switcher matching user's Active / Gaming / Idle cards */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: 4,
            }}
          >
            {(
              [
                { id: "idle", label: "Idle", sub: "0G" },
                { id: "active", label: "Active", sub: "2.5G" },
                { id: "gaming", label: "Gaming", sub: "0G" },
              ] as const
            ).map((m) => {
              const selected = config.mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => void onSetMode(m.id)}
                  style={{
                    borderRadius: 10,
                    padding: "4px 4px",
                    border: selected
                      ? "1px solid rgba(255,255,255,0.72)"
                      : "1px solid rgba(255,255,255,0.16)",
                    background: selected
                      ? "rgba(255,255,255,0.24)"
                      : "rgba(0,0,0,0.22)",
                    color: "#ffffff",
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 0,
                  }}
                >
                  <span style={{ fontSize: 10, fontWeight: 700 }}>
                    {m.label}
                  </span>
                  <span
                    style={{
                      fontSize: 8,
                      fontFamily: "var(--font-mono)",
                      opacity: 0.72,
                    }}
                  >
                    {m.sub} VRAM
                  </span>
                </button>
              );
            })}
          </div>

          {/* Live Telemetry Bars */}
          <div
            style={{
              borderRadius: 10,
              padding: "4px 7px",
              background: "rgba(0,0,0,0.22)",
              border: "1px solid rgba(255,255,255,0.14)",
              display: "flex",
              flexDirection: "column",
              gap: 3.5,
            }}
          >
            <TelemetryBar
              label={`VRAM · ${hw?.gpuName?.replace(/NVIDIA GeForce |Laptop GPU/gi, "").trim() || "GPU"}`}
              valueText={`${hw ? hw.vramUsedMb : 0}/${hw ? hw.vramTotalMb : 4096} MB`}
              pct={vramPct}
              color="#60a5fa"
            />
            <TelemetryBar
              label="System RAM"
              valueText={`${hw ? (hw.ramUsedMb / 1024).toFixed(1) : "0"}/${hw ? (hw.ramTotalMb / 1024).toFixed(1) : "16"} GB`}
              pct={ramPct}
              color="#34d399"
            />
          </div>

          {/* 6 Smartwatch Complication Tiles */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr 1fr",
              gap: 4,
            }}
          >
            <SubsystemTile
              title="Brain"
              detail={
                config.aiEngineMode === "online"
                  ? (config.groqChatModel || "gpt-oss-120b").split("/").pop() || "gpt-oss-120b"
                  : config.mode === "gaming"
                    ? "0.8B CPU"
                    : config.activeModel
              }
              active={
                config.aiEngineMode === "online"
                  ? Boolean(aiOnlineReady || config.groqApiKey?.trim())
                  : Boolean(runtimeStatus?.ollamaRunning)
              }
              onClick={() => onOpenExpanded("resources")}
            />
            <SubsystemTile
              title="Gate"
              detail={config.safetyMode === "strict" ? "Strict" : "Allowlist"}
              active
              onClick={() =>
                onUpdateConfig({
                  safetyMode:
                    config.safetyMode === "strict" ? "allowlist" : "strict",
                })
              }
            />
            <SubsystemTile
              title="Hands"
              detail={`${ASSISTANT_TOOL_CATALOG.length} tools`}
              active
              onClick={() => setFace("tools")}
            />
            <SubsystemTile
              title="Ears"
              detail={
                voiceTelemetry.state === "error"
                  ? "Mic Err"
                  : config.wakeEnabled || listening
                    ? `${deviceKindTag} Live`
                    : "PTT Ready"
              }
              active={
                voiceTelemetry.state !== "error" &&
                (listening || config.wakeEnabled || Boolean(runtimeStatus?.sidecarRunning))
              }
              onClick={toggleVoiceInput}
            />
            <SubsystemTile
              title="Voice"
              detail={config.speakReplies ? "Speech ON" : "Muted"}
              active={config.speakReplies}
              onClick={() =>
                onUpdateConfig({ speakReplies: !config.speakReplies })
              }
            />
            <SubsystemTile
              title="Wake"
              detail={
                !config.wakeEnabled
                  ? "Paused"
                  : config.wakeWord.replace(/^wake\s+up\s+/i, "") || "Milky"
              }
              active={config.wakeEnabled}
              onClick={() => {
                const isMilky = /milky/i.test(config.wakeWord);
                onUpdateConfig({
                  wakeWord: isMilky ? "Wake up Daddy" : "Wake up Milky",
                  wakeEnabled: true,
                });
              }}
            />
          </div>

          {/* Audio Input Driver / Bluetooth Headset Quick Selector */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              background: "rgba(0,0,0,0.22)",
              border: "1px solid rgba(255,255,255,0.14)",
              borderRadius: 10,
              padding: "3px 6px",
            }}
          >
            <select
              aria-label="Select voice microphone input"
              value={config.audioInputDeviceId || "auto"}
              onChange={(e) =>
                onUpdateConfig({ audioInputDeviceId: e.target.value })
              }
              style={{
                flex: 1,
                minWidth: 0,
                background: "transparent",
                border: "none",
                color: "#ffffff",
                fontSize: 9.5,
                outline: "none",
                cursor: "pointer",
              }}
            >
              <option value="auto" style={{ background: "#141824", color: "#fff" }}>
                Mic: Auto (BT / Earphones Priority)
              </option>
              {audioDevices.map((d) => (
                <option
                  key={d.id}
                  value={d.id}
                  style={{ background: "#141824", color: "#fff" }}
                >
                  [{d.kind.toUpperCase()}] {d.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void onRefreshAudioDevices()}
              title="Refresh Bluetooth, earphones & system audio mics"
              style={bezelIconBtn(false)}
            >
              <RefreshCw size={9} />
            </button>
          </div>

          {/* Direct Runtime Actions */}
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={() =>
                void (onStartAllAiModels
                  ? onStartAllAiModels(config.aiEngineMode === "online" ? "online" : "offline")
                  : onStartOllama())
              }
              style={modeActionBtn(true)}
            >
              <Power size={10} />
              <span>
                {config.aiEngineMode === "online" ? "Start Cloud AI" : "Start Local AI"}
              </span>
            </button>
            {runtimeStatus?.ollamaRunning && (
              <button
                type="button"
                onClick={() => void onUnloadVram()}
                style={modeActionBtn(false)}
              >
                <Power size={10} />
                <span>Unload 0G</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void onPullModel(config.activeModel)}
              style={modeActionBtn(false)}
              title={`Download/verify ${config.activeModel} via Ollama`}
            >
              <Download size={10} />
              <span>Pull 2B</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenExpanded("phases")}
              style={modeActionBtn(false)}
            >
              <span>8-Phase Plan</span>
            </button>
          </div>

          {pullProgressLabel && (
            <div
              style={{
                fontSize: 9.5,
                fontFamily: "var(--font-mono)",
                color: "#93c5fd",
                padding: "2px 4px",
              }}
            >
              {pullProgressLabel}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StatusGlyph({ status }: { status: string }) {
  if (status === "denied" || status === "blocked" || status === "error") {
    return <XCircle size={10} color="#fca5a5" />;
  }
  if (status === "pending_confirm") {
    return <ShieldAlert size={10} color="#fcd34d" />;
  }
  return <CheckCircle2 size={10} color="#86efac" />;
}

function TelemetryBar({
  label,
  valueText,
  pct,
  color,
}: {
  label: string;
  valueText: string;
  pct: number;
  color: string;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 9,
          color: "rgba(255,255,255,0.85)",
        }}
      >
        <span style={{ fontWeight: 650 }}>{label}</span>
        <span style={{ fontFamily: "var(--font-mono)" }}>{valueText}</span>
      </div>
      <div
        style={{
          height: 4,
          borderRadius: 999,
          background: "rgba(255,255,255,0.14)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${pct}%`,
            borderRadius: 999,
            background: color,
            transition: "width 0.25s ease",
          }}
        />
      </div>
    </div>
  );
}

function SubsystemTile({
  title,
  detail,
  active,
  onClick,
}: {
  title: string;
  detail: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        borderRadius: 9,
        padding: "3.5px 5.5px",
        border: active
          ? "1px solid rgba(165, 180, 252, 0.36)"
          : "1px solid rgba(255,255,255,0.14)",
        background: active ? "rgba(255,255,255,0.13)" : "rgba(0,0,0,0.22)",
        color: "#ffffff",
        textAlign: "left",
        cursor: "pointer",
        display: "flex",
        flexDirection: "column",
        gap: 0.5,
        minWidth: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          fontSize: 9,
          fontWeight: 700,
        }}
      >
        <span>{title}</span>
        <span
          style={{
            width: 5,
            height: 5,
            borderRadius: "50%",
            background: active ? "#4ade80" : "rgba(255,255,255,0.35)",
          }}
        />
      </div>
      <div
        style={{
          fontSize: 8.5,
          color: "rgba(255,255,255,0.68)",
          fontFamily: "var(--font-mono)",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {detail}
      </div>
    </button>
  );
}

function bezelIconBtn(active: boolean): React.CSSProperties {
  return {
    width: 21,
    height: 21,
    borderRadius: 999,
    border: active
      ? "1px solid rgba(165, 180, 252, 0.6)"
      : "1px solid rgba(255,255,255,0.2)",
    background: active ? "rgba(94, 124, 255, 0.35)" : "rgba(255,255,255,0.1)",
    color: "#ffffff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    padding: 0,
  };
}

function subTabPill(active: boolean): React.CSSProperties {
  return {
    border: active
      ? "1px solid rgba(255,255,255,0.45)"
      : "1px solid rgba(255,255,255,0.16)",
    background: active ? "rgba(255,255,255,0.22)" : "rgba(0,0,0,0.2)",
    color: "#ffffff",
    borderRadius: 999,
    padding: "3px 8px",
    fontSize: 9.5,
    fontWeight: 680,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
  };
}

function modeActionBtn(accent: boolean): React.CSSProperties {
  return {
    flex: 1,
    minWidth: 70,
    border: "1px solid rgba(255,255,255,0.24)",
    background: accent ? "rgba(34, 197, 94, 0.34)" : "rgba(255,255,255,0.12)",
    color: "#ffffff",
    borderRadius: 999,
    padding: "4px 7px",
    fontSize: 9.5,
    fontWeight: 680,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    whiteSpace: "nowrap",
  };
}

const watchChipStyle: React.CSSProperties = {
  border: "1px solid rgba(255,255,255,0.22)",
  background: "rgba(255,255,255,0.11)",
  color: "#ffffff",
  borderRadius: 999,
  padding: "3px 8px",
  fontSize: 9.5,
  fontWeight: 650,
  cursor: "pointer",
};
