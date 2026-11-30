"""Optional low-footprint Voice Sidecar for MilkyShell Phases 5-7 (127.0.0.1:8765).

Lazy-loads faster-whisper (int8 CPU) and piper-tts only on demand,
and releases heavy audio buffers when switched to 'gaming' or 'idle' mode.
"""

from __future__ import annotations

import gc
import subprocess
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
import uvicorn

app = FastAPI(title="MilkyWatch Voice Sidecar", version="0.1.0")

_state: dict[str, object] = {
    "mode": "active",
    "wake_word": "Wake up Milky",
    "wake_enabled": True,
    "whisper_model": None,
}


class ModeRequest(BaseModel):
    mode: Literal["active", "gaming", "idle"]


class WakeConfigRequest(BaseModel):
    wake_word: str
    enabled: bool = True


class SpeakRequest(BaseModel):
    text: str
    voice_model: str | None = None


@app.get("/health")
def health() -> dict[str, object]:
    return {
        "ok": True,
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
def transcribe_wav(wav_path: str) -> dict[str, str]:
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise HTTPException(status_code=501, detail=f"Install faster-whisper first: {exc}")

    if _state["whisper_model"] is None:
        _state["whisper_model"] = WhisperModel("base", device="cpu", compute_type="int8")

    model = _state["whisper_model"]
    segments, _ = model.transcribe(wav_path, beam_size=1)
    text = " ".join(seg.text.strip() for seg in segments).strip()
    return {"text": text}


@app.post("/tts/speak")
def speak(req: SpeakRequest) -> dict[str, object]:
    clean = req.text.strip()
    if not clean:
        return {"ok": True, "spoken": False}

    # Invokes Piper CLI if configured, cleanly returning error detail if model voice isn't downloaded yet
    if not req.voice_model:
        raise HTTPException(
            status_code=400,
            detail="Set voice_model path to a downloaded Piper .onnx file",
        )

    proc = subprocess.run(
        ["piper", "--model", req.voice_model, "--output_file", "reply.wav"],
        input=clean,
        text=True,
        capture_output=True,
        timeout=20,
    )
    if proc.returncode != 0:
        raise HTTPException(status_code=500, detail=proc.stderr.strip())
    return {"ok": True, "spoken": True, "wav": "reply.wav"}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="warning")
