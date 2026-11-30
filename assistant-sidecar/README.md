# MilkyWatch Voice & Phase 5–8 Python Sidecar

Optional companion service for MilkyShell's Smartwatch AI widget:
- **Phase 1–4** (Chat, Ollama `qwen3.5:2b`/`0.8b`, Desktop & UI Tool Calling, Safety Gate, Audit Log, GPU/RAM Telemetry) already run natively inside MilkyShell's Rust backend without Python.
- **Phase 5 (`Ears`)**: `faster-whisper` (`base` in `int8`)
- **Phase 6 (`Voice`)**: `piper-tts`
- **Phase 7 (`Wake`)**: `openwakeword` + `silero-vad`
- **Phase 8 (`Make It Yours`)**: Consume `%APPDATA%\com.karthikeya.milkyshell\training_data.jsonl` exported from MilkyWatch Cockpit for QLoRA fine-tuning -> GGUF -> `ollama create`.

## Quick Setup (`uv` + Python 3.11)

```powershell
cd assistant-sidecar
uv venv .venv --python 3.11
.\.venv\Scripts\Activate.ps1
uv pip install -r requirements.txt
```

## Phase 1 Terminal Verification

```powershell
ollama pull qwen3.5:2b
ollama pull qwen3.5:0.8b
python phase1_smoke.py
```

## Launch Voice Sidecar (Loopback `127.0.0.1:8765`)

```powershell
python server.py
```
