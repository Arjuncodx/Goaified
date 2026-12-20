"""Speech in and out. Sarvam when a key is set; otherwise Whisper runs locally and the browser speaks."""
import asyncio
import base64
import io
import logging
import re
from functools import lru_cache

import av
import httpx
import numpy as np

from .config import settings

log = logging.getLogger("staffdesk.voice")
SARVAM = "https://api.sarvam.ai"
MAX_SECONDS = 30
HINT = "HR and IT helpdesk. Employee numbers look like E115. Payslip, VPN, laptop, ticket."


@lru_cache
def _whisper():
    from faster_whisper import WhisperModel
    return WhisperModel("base.en", device="cpu", compute_type="int8", cpu_threads=4, download_root=settings().models_dir)


def _decode(audio: bytes) -> np.ndarray:
    """Any browser recording format to the 16 kHz mono samples Whisper expects."""
    parts, length = [], 0
    with av.open(io.BytesIO(audio)) as recording:
        resample = av.AudioResampler(format="s16", layout="mono", rate=16000)
        for frame in recording.decode(audio=0):
            for out in resample.resample(frame):
                parts.append(out.to_ndarray().reshape(-1))
                length += len(parts[-1])
            if length > MAX_SECONDS * 16000:
                raise ValueError(f"Please keep it under {MAX_SECONDS} seconds.")
    return np.concatenate(parts or [np.zeros(0, np.int16)]).astype(np.float32) / 32768


def _local(audio: bytes) -> str:
    segments, _ = _whisper().transcribe(_decode(audio), beam_size=3, vad_filter=True, initial_prompt=HINT)
    return " ".join(x.text.strip() for x in segments)


async def listen(audio: bytes, content_type: str) -> tuple[str, str]:
    s = settings()
    if s.sarvam_api_key:
        try:
            async with httpx.AsyncClient(timeout=20) as http:
                r = await http.post(f"{SARVAM}/speech-to-text", headers={"api-subscription-key": s.sarvam_api_key},
                                    files={"file": ("question", audio, content_type.split(";")[0])}, data={"model": s.sarvam_stt_model, "language_code": "unknown"})
            r.raise_for_status()
            return r.json()["transcript"], "Sarvam"
        except (httpx.HTTPError, KeyError, ValueError) as e:
            log.warning("Sarvam speech-to-text failed (%s); using the local model", type(e).__name__)
    return await asyncio.to_thread(_local, audio), "Whisper on this computer"


def spoken_text(answer: str) -> str:
    """Short version for the ear: the first three sentences."""
    return " ".join(re.split(r"(?<=[.!?])\s+(?=[A-Z])", answer)[:3])[:600]


async def speak(text: str) -> bytes | None:
    """WAV audio, or None to let the browser's own voice read it."""
    s = settings()
    if not s.sarvam_api_key:
        return None
    try:
        async with httpx.AsyncClient(timeout=20) as http:
            r = await http.post(f"{SARVAM}/text-to-speech", headers={"api-subscription-key": s.sarvam_api_key},
                                json={"text": text, "language_code": "en-IN", "model": s.sarvam_tts_model, "speaker": s.sarvam_speaker})
        r.raise_for_status()
        return base64.b64decode(r.json()["audios"][0])
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as e:
        log.warning("Sarvam text-to-speech failed (%s); the browser will speak", type(e).__name__)
        return None
