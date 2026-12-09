"""Optional low-footprint Voice Sidecar for MilkyShell Phases 5-7 (127.0.0.1:8765).

Lazy-loads faster-whisper (int8 CPU) and piper-tts only on demand,
and releases heavy audio buffers when switched to 'gaming' or 'idle' mode.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
import gc
import io
import subprocess
import threading
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel
import uvicorn

_state: dict[str, object] = {
    "mode": "active",
    "wake_word": "Wake up Milky",
    "wake_enabled": True,
    "whisper_model": None,
}

DEFAULT_STT_PROMPT = (
    "Wake up Milky, Wake up Daddy, MilkyShell, AI Watch, calendar reminder, "
    "sticky note, Bottom Dock, date and time, volume, brightness, open terminal."
)


class ModeRequest(BaseModel):
    mode: Literal["active", "gaming", "idle"]


class WakeConfigRequest(BaseModel):
    wake_word: str
    enabled: bool = True


class SpeakRequest(BaseModel):
    text: str
    voice_model: str | None = None


def _get_whisper_model(model_size: str = "base"):
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise HTTPException(status_code=501, detail=f"Install faster-whisper first: {exc}")

    normalized = "tiny.en" if "tiny" in (model_size or "").lower() else "base.en"
    if _state.get("whisper_model") is None or _state.get("whisper_size") != normalized:
        # Strictly run CPU int8 to keep 100% of 4GB RTX 3050 VRAM free for Ollama & games.
        # Try local disk cache first for instant <300ms startup even offline.
        try:
            _state["whisper_model"] = WhisperModel(
                normalized,
                device="cpu",
                compute_type="int8",
                local_files_only=True,
            )
        except Exception:
            _state["whisper_model"] = WhisperModel(
                normalized,
                device="cpu",
                compute_type="int8",
            )
        _state["whisper_size"] = normalized
    return _state["whisper_model"]


def _transcribe_source(source: object, wake_word: str | None = None, model_size: str = "base") -> str:
    model = _get_whisper_model(model_size)
    prompt = f"{wake_word.strip()}, {DEFAULT_STT_PROMPT}" if wake_word else DEFAULT_STT_PROMPT
    segments, _ = model.transcribe(
        source,
        beam_size=1,
        language="en",
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 260},
        initial_prompt=prompt,
    )
    text = " ".join(seg.text.strip() for seg in segments).strip()
    if not text:
        # Retry once without strict VAD in case short wake phrases were clipped by VAD
        if hasattr(source, "seek"):
            source.seek(0)
        segments, _ = model.transcribe(
            source,
            beam_size=1,
            language="en",
            vad_filter=False,
            initial_prompt=prompt,
        )
        text = " ".join(seg.text.strip() for seg in segments).strip()
    return text


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    def _warm():
        try:
            _get_whisper_model("base.en")
        except Exception:
            pass
    threading.Thread(target=_warm, daemon=True).start()
    yield


app = FastAPI(title="MilkyWatch Voice Sidecar", version="3.0.0", lifespan=_lifespan)


@app.get("/health")
def health() -> dict[str, object]:
    return {
        "ok": True,
        "version": "2.1.0",
        "mode": _state["mode"],
        "wake_word": _state["wake_word"],
        "wake_enabled": _state["wake_enabled"],
        "whisper_loaded": _state["whisper_model"] is not None,
    }


@app.post("/wake/config")
def set_wake_config(req: WakeConfigRequest) -> dict[str, object]:
    clean = req.wake_word.strip() or "Wake up Milky"
    _state["wake_word"] = clean
    _state["wake_enabled"] = req.enabled
    return {"ok": True, "wake_word": clean, "wake_enabled": req.enabled}


@app.post("/mode")
def set_mode(req: ModeRequest) -> dict[str, object]:
    _state["mode"] = req.mode
    if req.mode in ("gaming", "idle") and _state["whisper_model"] is not None:
        _state["whisper_model"] = None
        gc.collect()
    return {"ok": True, "mode": req.mode}


@app.post("/stt/transcribe_wav")
def transcribe_wav(wav_path: str, wake_word: str | None = None, model_size: str = "base") -> dict[str, str]:
    text = _transcribe_source(wav_path, wake_word or str(_state["wake_word"]), model_size)
    return {"text": text}


@app.post("/stt/transcribe_bytes")
async def transcribe_bytes(
    request: Request,
    wake_word: str | None = None,
    model_size: str = "base",
) -> dict[str, str]:
    raw = await request.body()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty audio payload")
    audio_stream = io.BytesIO(raw)
    text = _transcribe_source(audio_stream, wake_word or str(_state["wake_word"]), model_size)
    return {"text": text}


@app.post("/tts/speak")
def speak(req: SpeakRequest) -> dict[str, object]:
    clean = req.text.strip()
    if not clean:
        return {"ok": True, "spoken": False}

    # Invokes Piper CLI if configured, or uses Windows native speech synthesis fallback
    if not req.voice_model:
        ps_script = (
            "Add-Type -AssemblyName System.Speech; "
            "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
            "$s.Rate = 1; "
            "$s.Speak([Console]::In.ReadToEnd())"
        )
        subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            input=clean,
            text=True,
            capture_output=True,
            timeout=20,
        )
        return {"ok": True, "spoken": True, "engine": "windows-sapi"}

    proc = subprocess.run(
        ["piper", "--model", req.voice_model, "--output_file", "reply.wav"],
        input=clean,
        text=True,
        capture_output=True,
        timeout=20,
    )
    if proc.returncode != 0:
        raise HTTPException(status_code=500, detail=proc.stderr.strip())
    return {"ok": True, "spoken": True, "engine": "piper", "wav": "reply.wav"}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="warning")
