import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  buildOllamaToolsPayload,
  buildSystemContextPrompt,
  canonicalizeOpenAppTarget,
  executeApprovedTool,
  isAuthoritativeDateTimeQuestion,
  stripWakeWordPrefix,
  tryParseDirectToolPlan,
} from "../lib/assistantTools";
import {
  appendAssistantAudit,
  assistantOllamaChat,
  checkForAppUpdate,
  classifyAssistantTool,
  clearAssistantHistory,
  configureVoiceListener,
  DEFAULT_ASSISTANT_STORE,
  downloadAndInstallUpdate,
  exportAssistantTraining,
  getAppVersion,
  getAssistantRuntimeStatus,
  getAssistantStore,
  isTauriRuntime,
  listAudioInputs,
  pullOllamaModel,
  saveAssistantStore,
  setVoicePtt,
  setVoiceTtsSpeaking,
  speakAssistantReply,
  startOllamaService,
  syncPttHotkey,
  testLlmConnection,
  unloadOllamaModels,
} from "../lib/tauri";
import {
  AssistantConfig,
  AssistantMode,
  AssistantRuntimeStatus,
  AssistantStore,
  AudioInputDeviceInfo,
  ChatMessageEntry,
  ChatToolCallRef,
  CloudFallbackEvent,
  OllamaHistoryMessage,
  PendingToolConfirmation,
  ShellState,
  ToolCallAuditEntry,
  TrainingExportResult,
  TransparencyWidgetId,
  UpdateCheckResult,
  VoiceTelemetryEvent,
  VoiceTranscriptEvent,
} from "../types/shell";

interface UseMilkyAssistantOptions {
  shellState: ShellState | null;
  mutateShellState: (updater: (prev: ShellState) => ShellState) => void;
  selectWidgetForTransparency: (widget: TransparencyWidgetId) => void;
}

export function useMilkyAssistant({
  shellState,
  mutateShellState,
  selectWidgetForTransparency,
}: UseMilkyAssistantOptions) {
  const [store, setStore] = useState<AssistantStore>(DEFAULT_ASSISTANT_STORE);
  const [runtimeStatus, setRuntimeStatus] =
    useState<AssistantRuntimeStatus | null>(null);
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingToolConfirmation | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [activeToolLabel, setActiveToolLabel] = useState<string | null>(null);
  const [pullProgressLabel, setPullProgressLabel] = useState<string | null>(
    null
  );
  const [audioDevices, setAudioDevices] = useState<AudioInputDeviceInfo[]>([]);
  const [voiceTelemetry, setVoiceTelemetry] = useState<VoiceTelemetryEvent>({
    state: "idle",
    rms: 0,
    peak: 0,
    deviceId: "",
    deviceName: "Auto (Headset / Bluetooth)",
    deviceKind: "mic",
    engine: "Windows WASAPI",
    errorMessage: null,
  });
  const [pttActive, setPttActive] = useState(false);
  const [lastHeardSpeech, setLastHeardSpeech] = useState<string | null>(null);
  const [dictatingDraft, setDictatingDraft] = useState<string | null>(null);
  const [cloudTransitionNotice, setCloudTransitionNotice] =
    useState<CloudFallbackEvent | null>(null);
  const [aiOnlineReady, setAiOnlineReady] = useState(false);
  const [appVersion, setAppVersion] = useState("3.1.1");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateStatusMsg, setUpdateStatusMsg] = useState<string | null>(null);

  const storeRef = useRef(store);
  const shellStateRef = useRef(shellState);
  const runtimeRef = useRef(runtimeStatus);
  const sendPromptRef = useRef<((text: string) => Promise<void>) | null>(null);
  const heardTimerRef = useRef<number | null>(null);

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  useEffect(() => {
    shellStateRef.current = shellState;
  }, [shellState]);

  useEffect(() => {
    runtimeRef.current = runtimeStatus;
  }, [runtimeStatus]);

  const persistStore = useCallback((next: AssistantStore) => {
    storeRef.current = next;
    setStore(next);
    void saveAssistantStore(next);
  }, []);

  const refreshStatus = useCallback(
    async (cfgOverride?: AssistantConfig) => {
      const cfg = cfgOverride ?? storeRef.current.config;
      try {
        const nextStatus = await getAssistantRuntimeStatus(cfg);
        runtimeRef.current = nextStatus;
        setRuntimeStatus(nextStatus);
      } catch {
        // Ignore transient status failures
      }
    },
    []
  );

  const refreshAudioDevices = useCallback(async () => {
    try {
      const list = await listAudioInputs();
      setAudioDevices(list);
    } catch {
      // Ignore transient audio device enumeration error
    }
  }, []);

  const checkUpdates = useCallback(async () => {
    setUpdateStatusMsg("Checking GitHub releases...");
    try {
      const res = await checkForAppUpdate();
      setUpdateInfo(res);
      if (res.error) {
        setUpdateStatusMsg(res.error);
      } else if (res.updateAvailable) {
        setUpdateStatusMsg(`Update v${res.latestVersion} ready`);
      } else {
        setUpdateStatusMsg(`Up to date (v${res.currentVersion})`);
      }
    } catch (err) {
      setUpdateStatusMsg(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const installLatestUpdate = useCallback(async () => {
    if (!updateInfo?.downloadUrl || !updateInfo?.assetName) return;
    setUpdateStatusMsg(`Downloading ${updateInfo.assetName}...`);
    try {
      const msg = await downloadAndInstallUpdate(
        updateInfo.downloadUrl,
        updateInfo.assetName
      );
      setUpdateStatusMsg(msg);
    } catch (err) {
      setUpdateStatusMsg(err instanceof Error ? err.message : String(err));
    }
  }, [updateInfo]);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      const [loaded, ver] = await Promise.all([
        getAssistantStore(),
        getAppVersion().catch(() => "3.1.1"),
      ]);
      if (cancelled) return;
      storeRef.current = loaded;
      setStore(loaded);
      setAppVersion(ver);
      await Promise.all([
        refreshStatus(loaded.config),
        refreshAudioDevices(),
        configureVoiceListener(loaded.config),
      ]);
    }
    void init();

    const pollTimer = window.setInterval(() => {
      void refreshStatus();
      void refreshAudioDevices();
    }, 15000);

    const startupUpdateTimer = window.setTimeout(() => {
      if (!cancelled && storeRef.current.config.autoCheckUpdates) {
        void checkForAppUpdate().then((res) => {
          if (!cancelled) setUpdateInfo(res);
        }).catch(() => {});
      }
    }, 5500);

    let unlistenToken: (() => void) | undefined;
    let unlistenPull: (() => void) | undefined;
    let unlistenVoiceLevel: (() => void) | undefined;
    let unlistenVoiceTranscript: (() => void) | undefined;
    let unlistenPttHotkey: (() => void) | undefined;
    let unlistenCloudFallback: (() => void) | undefined;

    if (isTauriRuntime()) {
      void listen<{ turnId: string; delta: string }>(
        "milkyshell:assistant-token",
        (event) => {
          if (!cancelled && event.payload?.delta) {
            setStreamingText((prev) => prev + event.payload.delta);
          }
        }
      ).then((fn) => {
        unlistenToken = fn;
      });

      void listen<{
        model: string;
        status: string;
        completed: number;
        total: number;
      }>("milkyshell:assistant-pull", (event) => {
        if (cancelled || !event.payload) return;
        const { model, status, completed, total } = event.payload;
        if (total > 0) {
          const pct = Math.min(100, Math.round((completed / total) * 100));
          setPullProgressLabel(`${model}: ${status} (${pct}%)`);
        } else {
          setPullProgressLabel(`${model}: ${status}`);
        }
      }).then((fn) => {
        unlistenPull = fn;
      });

      void listen<VoiceTelemetryEvent>("milkyshell:voice-level", (event) => {
        if (!cancelled && event.payload) {
          setVoiceTelemetry(event.payload);
        }
      }).then((fn) => {
        unlistenVoiceLevel = fn;
      });

      void listen<VoiceTranscriptEvent>(
        "milkyshell:voice-transcript",
        (event) => {
          if (cancelled || !event.payload) return;
          setPttActive(false);
          if (event.payload.kind === "armed") {
            setVoiceTelemetry((prev) => ({
              ...prev,
              state: "armed",
              deviceName: event.payload.deviceName,
              engine: event.payload.engine,
            }));
            setLastHeardSpeech(null);
            setDictatingDraft(null);
            const curCfg = storeRef.current.config;
            if (curCfg.aiEngineMode === "online" && curCfg.groqApiKey?.trim()) {
              setPullProgressLabel("Activating Groq Cloud models...");
              void testLlmConnection(
                "groq",
                curCfg.groqBaseUrl || "https://api.groq.com/openai/v1",
                curCfg.groqChatModel || "openai/gpt-oss-120b",
                curCfg.groqApiKey
              )
                .then((res) => {
                  setAiOnlineReady(res.ok);
                  if (!res.ok) {
                    const reason = `Groq warmup failed: ${res.message}`;
                    setCloudTransitionNotice({
                      stage: "llm",
                      reason,
                      switchedTo: "Local Ollama",
                      timestampMs: Date.now(),
                    });
                    persistStore({
                      ...storeRef.current,
                      config: {
                        ...storeRef.current.config,
                        lastCloudTransitionReason: reason,
                        lastCloudTransitionAt: Date.now(),
                      },
                    });
                    void startOllamaService(curCfg.ollamaBaseUrl).catch(() => {});
                  }
                })
                .finally(() => setPullProgressLabel(null))
                .catch(() => setPullProgressLabel(null));
            } else if (!runtimeRef.current?.ollamaRunning) {
              setPullProgressLabel("Starting Ollama...");
              void startOllamaService(curCfg.ollamaBaseUrl)
                .then(() => refreshStatus())
                .finally(() => setPullProgressLabel(null))
                .catch(() => {});
            }
            return;
          }
          if (event.payload.kind === "dictating") {
            setDictatingDraft(event.payload.text.trim());
            setLastHeardSpeech(null);
            return;
          }
          if (event.payload.kind === "heard" && event.payload.text.trim()) {
            setDictatingDraft(null);
            setLastHeardSpeech(event.payload.text.trim());
            if (heardTimerRef.current) {
              window.clearTimeout(heardTimerRef.current);
            }
            heardTimerRef.current = window.setTimeout(() => {
              setLastHeardSpeech(null);
            }, 8000);
            return;
          }
          if (event.payload.kind === "command" && event.payload.text.trim()) {
            setDictatingDraft(null);
            setLastHeardSpeech(null);
            void sendPromptRef.current?.(event.payload.text);
          }
        }
      ).then((fn) => {
        unlistenVoiceTranscript = fn;
      });

      void listen<boolean>("milkyshell:ptt-hotkey-state", (event) => {
        if (!cancelled && typeof event.payload === "boolean") {
          setPttActive(event.payload);
        }
      }).then((fn) => {
        unlistenPttHotkey = fn;
      });

      void listen<CloudFallbackEvent>("milkyshell:cloud-fallback", (event) => {
        if (cancelled || !event.payload) return;
        setCloudTransitionNotice(event.payload);
        setAiOnlineReady(false);
        persistStore({
          ...storeRef.current,
          config: {
            ...storeRef.current.config,
            lastCloudTransitionReason: `[${event.payload.stage.toUpperCase()}] ${event.payload.reason} -> ${event.payload.switchedTo}`,
            lastCloudTransitionAt: event.payload.timestampMs || Date.now(),
          },
        });
      }).then((fn) => {
        unlistenCloudFallback = fn;
      });
    }

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      window.clearTimeout(startupUpdateTimer);
      unlistenToken?.();
      unlistenPull?.();
      unlistenVoiceLevel?.();
      unlistenVoiceTranscript?.();
      unlistenPttHotkey?.();
      unlistenCloudFallback?.();
    };
  }, [persistStore, refreshAudioDevices, refreshStatus]);

  const speakIfEnabled = useCallback((text: string, cfg: AssistantConfig) => {
    if (!cfg.speakReplies || !text.trim()) return;
    if (isTauriRuntime()) {
      void setVoiceTtsSpeaking(true).catch(() => {});
      void speakAssistantReply(
        cfg.voiceSidecarUrl,
        text.slice(0, 320),
        cfg.voiceModel || "windows-sapi"
      )
        .catch(() => {})
        .finally(() => {
          void setVoiceTtsSpeaking(false).catch(() => {});
        });
      return;
    }
    if ("speechSynthesis" in globalThis) {
      try {
        globalThis.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text.slice(0, 260));
        utter.rate = 1.04;
        globalThis.speechSynthesis.speak(utter);
      } catch {
        // ignore
      }
    }
  }, []);

  const updateConfig = useCallback(
    (patch: Partial<AssistantConfig>) => {
      const next: AssistantStore = {
        ...storeRef.current,
        config: {
          ...storeRef.current.config,
          ...patch,
        },
      };
      persistStore(next);
      if (
        patch.wakeWord !== undefined ||
        patch.wakeEnabled !== undefined ||
        patch.audioInputDeviceId !== undefined ||
        patch.micGain !== undefined ||
        patch.voiceSidecarUrl !== undefined ||
        patch.personalVocabulary !== undefined ||
        patch.earsModel !== undefined ||
        patch.voiceModel !== undefined ||
        patch.aiEngineMode !== undefined ||
        patch.groqBaseUrl !== undefined ||
        patch.groqApiKey !== undefined ||
        patch.groqSttModel !== undefined
      ) {
        void configureVoiceListener(next.config);
      }
      if (
        patch.pttHotkey !== undefined ||
        patch.pttBehavior !== undefined ||
        patch.allowFullscreenPttPill !== undefined
      ) {
        void syncPttHotkey(
          next.config.pttHotkey || "Ctrl+Alt+Space",
          next.config.pttBehavior || "hold",
          Boolean(next.config.allowFullscreenPttPill)
        );
      }
      if (
        (patch.wakeWord !== undefined || patch.wakeEnabled !== undefined) &&
        runtimeRef.current?.sidecarRunning
      ) {
        void fetch(
          `${next.config.voiceSidecarUrl.replace(/\/$/, "")}/wake/config`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              wake_word: next.config.wakeWord,
              enabled: next.config.wakeEnabled,
            }),
          }
        ).catch(() => {});
      }
    },
    [persistStore]
  );

  const toggleToolConfirm = useCallback(
    (toolName: string, requireConfirm: boolean) => {
      const nextOverrides = {
        ...storeRef.current.config.confirmOverrides,
        [toolName]: requireConfirm,
      };
      updateConfig({ confirmOverrides: nextOverrides });
    },
    [updateConfig]
  );

  const setMode = useCallback(
    async (mode: AssistantMode) => {
      const nextCfg: AssistantConfig = {
        ...storeRef.current.config,
        mode,
      };
      persistStore({
        ...storeRef.current,
        config: nextCfg,
      });
      if (mode === "gaming" || mode === "idle") {
        try {
          await unloadOllamaModels(nextCfg);
        } catch {
          // Ignore unload when Ollama isn't running
        }
      }
      await refreshStatus(nextCfg);
    },
    [persistStore, refreshStatus]
  );

  const buildExecContext = useCallback(
    () => ({
      shellState: shellStateRef.current!,
      assistantConfig: storeRef.current.config,
      runtimeStatus: runtimeRef.current,
      mutateShellState,
      setAssistantMode: setMode,
      selectWidgetForTransparency,
    }),
    [mutateShellState, setMode, selectWidgetForTransparency]
  );

  const recordAudit = useCallback(
    (entry: ToolCallAuditEntry) => {
      const next: AssistantStore = {
        ...storeRef.current,
        toolLogs: [entry, ...storeRef.current.toolLogs].slice(0, 300),
      };
      persistStore(next);
      void appendAssistantAudit(entry);
    },
    [persistStore]
  );

  const runDirectSingleTool = useCallback(
    async (
      turnId: string,
      toolName: string,
      rawArgs: Record<string, unknown>,
      source: "direct" | "replay",
      userMessageText?: string
    ) => {
      const ss = shellStateRef.current;
      if (!ss) return;

      const args = { ...rawArgs };
      if (
        (toolName === "open_app" || toolName === "pin_app_to_bottom_dock") &&
        typeof args.target === "string"
      ) {
        args.target = canonicalizeOpenAppTarget(args.target, ss);
      }

      const cfg = storeRef.current.config;
      const decision = await classifyAssistantTool(toolName, args, cfg);
      const toolRefId = `tc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const msgId = `msg-a-${Date.now()}`;

      let currentMessages = [...storeRef.current.messages];
      if (userMessageText) {
        currentMessages.push({
          id: `msg-u-${Date.now()}`,
          role: "user",
          content: userMessageText,
          timestampMs: Date.now(),
          modelUsed: cfg.mode === "gaming" ? cfg.gamingCpuModel : cfg.activeModel,
          toolCalls: [],
        });
      }

      if (decision.decision === "block") {
        const ref: ChatToolCallRef = {
          id: toolRefId,
          name: toolName,
          arguments: args,
          status: "blocked",
          riskTier: decision.riskTier,
          summary: decision.reason,
          durationMs: 0,
        };
        currentMessages.push({
          id: msgId,
          role: "assistant",
          content: `Blocked by Safety Gate: ${decision.reason}`,
          timestampMs: Date.now(),
          modelUsed: "Safety Gate",
          toolCalls: [ref],
        });
        const audit: ToolCallAuditEntry = {
          id: toolRefId,
          timestampMs: Date.now(),
          turnId,
          toolName,
          arguments: args,
          riskTier: decision.riskTier,
          verdict: "blocked",
          summary: decision.reason,
          durationMs: 0,
          source,
        };
        persistStore({
          ...storeRef.current,
          messages: currentMessages,
          toolLogs: [audit, ...storeRef.current.toolLogs].slice(0, 300),
        });
        void appendAssistantAudit(audit);
        return;
      }

      if (decision.decision === "confirm") {
        const ref: ChatToolCallRef = {
          id: toolRefId,
          name: toolName,
          arguments: args,
          status: "pending_confirm",
          riskTier: decision.riskTier,
          summary: decision.reason,
          durationMs: 0,
        };
        currentMessages.push({
          id: msgId,
          role: "assistant",
          content: `Confirm ${toolName} before running.`,
          timestampMs: Date.now(),
          modelUsed: "Safety Gate",
          toolCalls: [ref],
        });
        persistStore({ ...storeRef.current, messages: currentMessages });
        setPendingConfirm({
          id: toolRefId,
          turnId,
          messageId: msgId,
          toolName,
          arguments: args,
          reason: decision.reason,
          source,
        });
        return;
      }

      setActiveToolLabel(toolName);
      const t0 = performance.now();
      const outcome = await executeApprovedTool(
        toolName,
        args,
        buildExecContext()
      );
      const elapsed = Math.round(performance.now() - t0);
      setActiveToolLabel(null);

      const status = outcome.ok ? "executed" : "error";
      const ref: ChatToolCallRef = {
        id: toolRefId,
        name: toolName,
        arguments: args,
        status,
        riskTier: decision.riskTier,
        summary: outcome.summary,
        durationMs: elapsed,
      };
      currentMessages.push({
        id: msgId,
        role: "assistant",
        content: outcome.summary,
        timestampMs: Date.now(),
        modelUsed: source === "replay" ? "Tool Replay" : "Direct Tool",
        toolCalls: [ref],
      });

      const audit: ToolCallAuditEntry = {
        id: toolRefId,
        timestampMs: Date.now(),
        turnId,
        toolName,
        arguments: args,
        riskTier: decision.riskTier,
        verdict: status,
        summary: outcome.summary,
        durationMs: elapsed,
        source,
      };
      persistStore({
        ...storeRef.current,
        messages: currentMessages,
        toolLogs: [audit, ...storeRef.current.toolLogs].slice(0, 300),
      });
      void appendAssistantAudit(audit);
      speakIfEnabled(outcome.summary, cfg);
    },
    [buildExecContext, persistStore, speakIfEnabled]
  );

  const sendPrompt = useCallback(
    async (rawInput: string) => {
      const cfg = storeRef.current.config;
      const text = stripWakeWordPrefix(rawInput, cfg.wakeWord);
      const ss = shellStateRef.current;
      if (!ss || isBusy) return;

      if (!text) {
        persistStore({
          ...storeRef.current,
          messages: [
            ...storeRef.current.messages,
            {
              id: `msg-a-${Date.now()}`,
              role: "assistant",
              content: `Listening after "${cfg.wakeWord}" — ask a command (e.g. date & time, open app, create note).`,
              timestampMs: Date.now(),
              modelUsed: "MilkyWatch Voice",
              toolCalls: [],
            },
          ],
        });
        return;
      }

      const turnId = `turn-${Date.now()}`;
      const isOnlineCloud =
        cfg.aiEngineMode === "online" && Boolean(cfg.groqApiKey?.trim());
      const hasAiEngine = Boolean(runtimeRef.current?.ollamaRunning) || isOnlineCloud;

      if (isAuthoritativeDateTimeQuestion(text)) {
        setIsBusy(true);
        try {
          await runDirectSingleTool(
            turnId,
            "get_time_and_date",
            {},
            "direct",
            text
          );
        } finally {
          setIsBusy(false);
        }
        return;
      }

      const directPlan = tryParseDirectToolPlan(text, !hasAiEngine);
      if (directPlan) {
        setIsBusy(true);
        try {
          await runDirectSingleTool(
            turnId,
            directPlan.toolName,
            directPlan.arguments,
            "direct",
            text
          );
        } finally {
          setIsBusy(false);
        }
        return;
      }

      const selectedModelLabel = isOnlineCloud
        ? cfg.groqChatModel || "openai/gpt-oss-120b"
        : cfg.mode === "gaming"
          ? cfg.gamingCpuModel
          : cfg.activeModel;

      const userMsg: ChatMessageEntry = {
        id: `msg-u-${Date.now()}`,
        role: "user",
        content: text,
        timestampMs: Date.now(),
        modelUsed: selectedModelLabel,
        toolCalls: [],
      };
      const baseMessages = [...storeRef.current.messages, userMsg];
      persistStore({ ...storeRef.current, messages: baseMessages });

      let modelOnline = hasAiEngine;
      if (!modelOnline) {
        setIsBusy(true);
        setPullProgressLabel("Starting Ollama...");
        try {
          const started = await startOllamaService(cfg.ollamaBaseUrl);
          if (started) {
            const nextStatus = await getAssistantRuntimeStatus(cfg).catch(() => null);
            if (nextStatus) {
              runtimeRef.current = nextStatus;
              setRuntimeStatus(nextStatus);
              modelOnline = nextStatus.ollamaRunning;
            }
          }
        } catch {
          // handled below
        } finally {
          setPullProgressLabel(null);
        }
      }

      if (!modelOnline) {
        setIsBusy(false);
        const offlineMsg: ChatMessageEntry = {
          id: `msg-a-${Date.now()}`,
          role: "assistant",
          content:
            cfg.aiEngineMode === "online"
              ? "Online mode is selected, but your Groq API key isn't entered yet (and local Ollama isn't running). Open Modes / Settings -> Online Mode or Start Ollama."
              : "Local Ollama isn't running yet. Click Start AI / Start Ollama or switch to Online (Groq) mode, or use slash commands like /vitals, /vol 50, /bright 80, /tile grid.",
          timestampMs: Date.now(),
          modelUsed: "MilkyWatch Info",
          toolCalls: [],
        };
        persistStore({
          ...storeRef.current,
          messages: [...baseMessages, offlineMsg],
        });
        return;
      }

      setIsBusy(true);
      setStreamingText("");

      try {
        const history: OllamaHistoryMessage[] = baseMessages
          .slice(-8)
          .map((m) => ({
            role: m.role,
            content: m.content,
          }));

        const toolsSchema = buildOllamaToolsPayload();
        const collectedRefs: ChatToolCallRef[] = [];
        let finalReply = "";
        let modelUsed =
          cfg.mode === "gaming" ? cfg.gamingCpuModel : cfg.activeModel;
        let haltedForConfirm = false;

        for (let step = 0; step < 3; step++) {
          setStreamingText("");
          const sysPrompt = buildSystemContextPrompt(
            cfg,
            shellStateRef.current ?? ss,
            runtimeRef.current
          );
          const resp = await assistantOllamaChat(
            cfg,
            history,
            toolsSchema,
            sysPrompt,
            turnId
          );
          modelUsed = resp.fallbackFromCloudReason
            ? `${resp.modelUsed} (Fallback from Groq)`
            : resp.modelUsed;
          if (resp.providerUsed === "groq") {
            setAiOnlineReady(true);
          } else if (resp.fallbackFromCloudReason) {
            setAiOnlineReady(false);
          }
          if (resp.assistantContent) {
            finalReply = resp.assistantContent;
          }

          if (resp.toolCalls.length === 0) {
            break;
          }

          history.push({
            role: "assistant",
            content: resp.assistantContent,
            toolCalls: resp.toolCalls.map((t, idx) => ({
              id: t.id ?? `call_${step}_${idx}`,
              type: "function",
              function: {
                name: t.name,
                arguments: t.arguments,
              },
            })),
          });

          for (const [tcIdx, proposed] of resp.toolCalls.entries()) {
            const proposedCallId = proposed.id ?? `call_${step}_${tcIdx}`;
            const args = { ...proposed.arguments };
            if (
              (proposed.name === "open_app" ||
                proposed.name === "pin_app_to_bottom_dock") &&
              typeof args.target === "string"
            ) {
              args.target = canonicalizeOpenAppTarget(
                args.target,
                shellStateRef.current ?? ss
              );
            }

            const decision = await classifyAssistantTool(
              proposed.name,
              args,
              cfg
            );
            const tcId = `tc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

            if (decision.decision === "block") {
              const ref: ChatToolCallRef = {
                id: tcId,
                name: proposed.name,
                arguments: args,
                status: "blocked",
                riskTier: decision.riskTier,
                summary: decision.reason,
                durationMs: 0,
              };
              collectedRefs.push(ref);
              recordAudit({
                id: tcId,
                timestampMs: Date.now(),
                turnId,
                toolName: proposed.name,
                arguments: args,
                riskTier: decision.riskTier,
                verdict: "blocked",
                summary: decision.reason,
                durationMs: 0,
                source: "ollama",
              });
              history.push({
                role: "tool",
                toolName: proposed.name,
                toolCallId: proposedCallId,
                content: `BLOCKED: ${decision.reason}`,
              });
              continue;
            }

            if (decision.decision === "confirm") {
              const msgId = `msg-a-${Date.now()}`;
              collectedRefs.push({
                id: tcId,
                name: proposed.name,
                arguments: args,
                status: "pending_confirm",
                riskTier: decision.riskTier,
                summary: decision.reason,
                durationMs: 0,
              });
              const assistantMsg: ChatMessageEntry = {
                id: msgId,
                role: "assistant",
                content:
                  finalReply ||
                  `Approval needed before executing ${proposed.name}.`,
                timestampMs: Date.now(),
                modelUsed,
                toolCalls: collectedRefs,
              };
              persistStore({
                ...storeRef.current,
                messages: [...storeRef.current.messages, assistantMsg],
              });
              setPendingConfirm({
                id: tcId,
                turnId,
                messageId: msgId,
                toolName: proposed.name,
                arguments: args,
                reason: decision.reason,
                source: "ollama",
              });
              haltedForConfirm = true;
              break;
            }

            setActiveToolLabel(proposed.name);
            const t0 = performance.now();
            const out = await executeApprovedTool(
              proposed.name,
              args,
              buildExecContext()
            );
            const elapsed = Math.round(performance.now() - t0);
            setActiveToolLabel(null);

            const status = out.ok ? "executed" : "error";
            collectedRefs.push({
              id: tcId,
              name: proposed.name,
              arguments: args,
              status,
              riskTier: decision.riskTier,
              summary: out.summary,
              durationMs: elapsed,
            });
            recordAudit({
              id: tcId,
              timestampMs: Date.now(),
              turnId,
              toolName: proposed.name,
              arguments: args,
              riskTier: decision.riskTier,
              verdict: status,
              summary: out.summary,
              durationMs: elapsed,
              source: "ollama",
            });
            history.push({
              role: "tool",
              toolName: proposed.name,
              toolCallId: proposedCallId,
              content: out.data
                ? `${out.summary}\n${JSON.stringify(out.data)}`
                : out.summary,
            });
          }

          if (haltedForConfirm) {
            return;
          }
        }

        const replyText =
          finalReply.trim() ||
          collectedRefs.map((r) => r.summary).join(" · ") ||
          "Done.";

        const assistantMsg: ChatMessageEntry = {
          id: `msg-a-${Date.now()}`,
          role: "assistant",
          content: replyText,
          timestampMs: Date.now(),
          modelUsed,
          toolCalls: collectedRefs,
        };
        persistStore({
          ...storeRef.current,
          messages: [...storeRef.current.messages, assistantMsg],
        });
        speakIfEnabled(replyText, cfg);
        void refreshStatus(cfg);
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        const hint = errMsg.toLowerCase().includes("not found")
          ? `${errMsg}. Open Modes -> Pull model to download it.`
          : errMsg;
        persistStore({
          ...storeRef.current,
          messages: [
            ...storeRef.current.messages,
            {
              id: `msg-a-${Date.now()}`,
              role: "assistant",
              content: `LLM Error: ${hint}`,
              timestampMs: Date.now(),
              modelUsed: "Ollama Error",
              toolCalls: [],
            },
          ],
        });
      } finally {
        setIsBusy(false);
        setStreamingText("");
        setActiveToolLabel(null);
      }
    },
    [
      buildExecContext,
      isBusy,
      persistStore,
      recordAudit,
      refreshStatus,
      runDirectSingleTool,
      speakIfEnabled,
    ]
  );

  const resolveConfirm = useCallback(
    async (allowed: boolean) => {
      const pending = pendingConfirm;
      if (!pending) return;
      setPendingConfirm(null);

      let status: "confirmed" | "denied" | "error" = allowed
        ? "confirmed"
        : "denied";
      let summary = allowed ? "Executed" : "Denied by user";
      let durationMs = 0;

      if (allowed) {
        setIsBusy(true);
        setActiveToolLabel(pending.toolName);
        const t0 = performance.now();
        try {
          const out = await executeApprovedTool(
            pending.toolName,
            pending.arguments,
            buildExecContext()
          );
          durationMs = Math.round(performance.now() - t0);
          status = out.ok ? "confirmed" : "error";
          summary = out.summary;
        } finally {
          setIsBusy(false);
          setActiveToolLabel(null);
        }
      }

      const nextMessages = storeRef.current.messages.map((m) => {
        if (m.id !== pending.messageId) return m;
        return {
          ...m,
          content: allowed ? summary : `Denied: ${pending.toolName}`,
          toolCalls: m.toolCalls.map((tc) =>
            tc.id === pending.id
              ? { ...tc, status, summary, durationMs }
              : tc
          ),
        };
      });

      const audit: ToolCallAuditEntry = {
        id: pending.id,
        timestampMs: Date.now(),
        turnId: pending.turnId,
        toolName: pending.toolName,
        arguments: pending.arguments,
        riskTier: "confirm_required",
        verdict: status,
        summary,
        durationMs,
        source: pending.source,
      };
      persistStore({
        ...storeRef.current,
        messages: nextMessages,
        toolLogs: [audit, ...storeRef.current.toolLogs].slice(0, 300),
      });
      void appendAssistantAudit(audit);
      if (allowed) {
        speakIfEnabled(summary, storeRef.current.config);
      }
    },
    [buildExecContext, pendingConfirm, persistStore, speakIfEnabled]
  );

  const replayTool = useCallback(
    async (entry: ToolCallAuditEntry) => {
      if (isBusy) return;
      setIsBusy(true);
      try {
        await runDirectSingleTool(
          `replay-${Date.now()}`,
          entry.toolName,
          entry.arguments,
          "replay"
        );
      } finally {
        setIsBusy(false);
      }
    },
    [isBusy, runDirectSingleTool]
  );

  const startAllAiModels = useCallback(async (overrideMode?: "online" | "offline") => {
    const cur = storeRef.current.config;
    const targetMode = overrideMode ?? cur.aiEngineMode ?? "offline";
    if (overrideMode && cur.aiEngineMode !== overrideMode) {
      updateConfig({ aiEngineMode: overrideMode });
    }
    if (targetMode === "online") {
      setPullProgressLabel("Connecting Groq Cloud pipeline...");
      try {
        const res = await testLlmConnection(
          "groq",
          cur.groqBaseUrl || "https://api.groq.com/openai/v1",
          cur.groqChatModel || "openai/gpt-oss-120b",
          cur.groqApiKey || ""
        );
        setAiOnlineReady(res.ok);
        if (res.ok) {
          setCloudTransitionNotice(null);
          setPullProgressLabel("Online Ready: Groq Whisper + LLM");
          window.setTimeout(() => setPullProgressLabel(null), 3200);
        } else {
          const ev: CloudFallbackEvent = {
            stage: "llm",
            reason: res.message,
            switchedTo: "Local Ollama Fallback",
            timestampMs: Date.now(),
          };
          setCloudTransitionNotice(ev);
          updateConfig({
            lastCloudTransitionReason: `[START] ${res.message} -> falling back to Local Ollama`,
            lastCloudTransitionAt: Date.now(),
          });
          setPullProgressLabel("Groq offline -> Starting Local Ollama...");
          await startOllamaService(cur.ollamaBaseUrl).catch(() => false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        updateConfig({
          lastCloudTransitionReason: `[START] ${msg}`,
          lastCloudTransitionAt: Date.now(),
        });
        setPullProgressLabel(`Cloud error -> ${msg}`);
      } finally {
        await refreshStatus();
        window.setTimeout(() => setPullProgressLabel(null), 3500);
      }
      return;
    }

    setPullProgressLabel("Starting Local Ollama + Whisper...");
    try {
      await startOllamaService(cur.ollamaBaseUrl);
      setAiOnlineReady(false);
      setCloudTransitionNotice(null);
      setPullProgressLabel("Offline Local AI Ready");
    } catch (err) {
      setPullProgressLabel(err instanceof Error ? err.message : String(err));
    } finally {
      await refreshStatus();
      window.setTimeout(() => setPullProgressLabel(null), 3000);
    }
  }, [refreshStatus, updateConfig]);

  const handleStartOllama = useCallback(async () => {
    await startAllAiModels("offline");
  }, [startAllAiModels]);

  const handleUnloadVram = useCallback(async () => {
    await unloadOllamaModels(storeRef.current.config);
    setPullProgressLabel("GPU VRAM unloaded (0 GB)");
    await refreshStatus();
  }, [refreshStatus]);

  const handlePullModel = useCallback(
    async (model: string) => {
      setPullProgressLabel(`Pulling ${model}...`);
      try {
        await startOllamaService(storeRef.current.config.ollamaBaseUrl).catch(
          () => {}
        );
        await pullOllamaModel(storeRef.current.config.ollamaBaseUrl, model);
        setPullProgressLabel(`${model} ready`);
      } catch (err) {
        setPullProgressLabel(
          `Pull failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
      await refreshStatus();
    },
    [refreshStatus]
  );

  sendPromptRef.current = sendPrompt;

  const togglePushToTalk = useCallback(async () => {
    const next = !pttActive;
    setPttActive(next);
    await setVoicePtt(next);
  }, [pttActive]);

  const handleClearHistory = useCallback(async () => {
    const next = await clearAssistantHistory();
    storeRef.current = next;
    setStore(next);
  }, []);

  const handleExportTraining = useCallback(async (): Promise<TrainingExportResult> => {
    return await exportAssistantTraining();
  }, []);

  return {
    config: store.config,
    messages: store.messages,
    toolLogs: store.toolLogs,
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
    clearLastHeardSpeech: () => setLastHeardSpeech(null),
    dictatingDraft,
    clearDictatingDraft: () => setDictatingDraft(null),
    cloudTransitionNotice,
    clearCloudTransitionNotice: () => setCloudTransitionNotice(null),
    aiOnlineReady,
    startAllAiModels,
    appVersion,
    updateInfo,
    updateStatusMsg,
    sendPrompt,
    resolveConfirm,
    replayTool,
    setMode,
    updateConfig,
    toggleToolConfirm,
    refreshStatus,
    refreshAudioDevices,
    togglePushToTalk,
    checkUpdates,
    installLatestUpdate,
    startOllama: handleStartOllama,
    unloadVram: handleUnloadVram,
    pullModel: handlePullModel,
    clearHistory: handleClearHistory,
    exportTraining: handleExportTraining,
  };
}
