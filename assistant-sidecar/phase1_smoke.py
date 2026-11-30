"""Phase 1 & 2 terminal verification for MilkyWatch local Ollama + RTX 3050 setup."""

from __future__ import annotations

import json
import subprocess
import urllib.error
import urllib.request

OLLAMA_URL = "http://127.0.0.1:11434"


def check_nvidia() -> str:
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,memory.free",
                "--format=csv,noheader",
            ],
            text=True,
            timeout=5,
        )
        return out.strip()
    except Exception as exc:
        return f"GPU check failed: {exc}"


def check_ollama() -> tuple[bool, list[str]]:
    try:
        with urllib.request.urlopen(f"{OLLAMA_URL}/api/tags", timeout=3) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = [m["name"] for m in data.get("models", []) if "name" in m]
        return True, models
    except urllib.error.URLError as exc:
        print(f"Ollama offline at {OLLAMA_URL}: {exc}")
        return False, []


def main() -> None:
    print("GPU:", check_nvidia())
    online, models = check_ollama()
    if not online:
        print("Start Ollama with: ollama serve")
        return
    print("Installed Ollama models:", models)
    for target in ("qwen3.5:2b", "qwen3.5:0.8b"):
        status = "OK" if any(m.startswith(target) for m in models) else f"MISSING (run: ollama pull {target})"
        print(f" - {target}: {status}")


if __name__ == "__main__":
    main()
