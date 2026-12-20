"""Speech in and out. Hearing: Sarvam, then Whisper on Groq, then Whisper on this computer. Speaking: Sarvam, then the browser."""
import asyncio
import base64
import io
import logging
import re
import time
from functools import lru_cache

import av
import httpx
import numpy as np

from .config import settings

log = logging.getLogger("staffdesk.voice")
SARVAM = "https://api.sarvam.ai"
MAX_SECONDS = 30
_off: dict[str, float] = {}  # a service that refused us (no credit, bad key) is left alone for 10 minutes
DAYS = {"Mon": "Monday", "Tue": "Tuesday", "Wed": "Wednesday", "Thu": "Thursday", "Fri": "Friday", "Sat": "Saturday", "Sun": "Sunday"}
MONTH = "(January|February|March|April|May|June|July|August|September|October|November|December)"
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


def _usable(name: str, key: str) -> bool:
    return bool(key) and _off.get(name, 0) < time.monotonic()


def _failed(name: str, e: Exception) -> None:
    status = getattr(getattr(e, "response", None), "status_code", None)
    if status in (401, 402, 403, 429):
        _off[name] = time.monotonic() + 600
    log.warning("%s failed (%s %s); using the next option", name, type(e).__name__, status or "")


async def _groq(audio: bytes, content_type: str) -> str:
    kind = content_type.split(";")[0].split("/")[-1].removeprefix("x-") or "webm"
    async with httpx.AsyncClient(timeout=20) as http:
        r = await http.post("https://api.groq.com/openai/v1/audio/transcriptions", headers={"Authorization": f"Bearer {settings().groq_api_key}"},
                            files={"file": (f"question.{kind}", audio, content_type.split(";")[0])},
                            data={"model": "whisper-large-v3-turbo", "prompt": HINT, "temperature": "0", "response_format": "verbose_json"})
    r.raise_for_status()
    # Whisper invents words for silence, so parts it marks as "no speech" are dropped.
    return " ".join(x["text"].strip() for x in r.json().get("segments", []) if x.get("no_speech_prob", 0) < 0.6)


async def listen(audio: bytes, content_type: str) -> tuple[str, str]:
    s = settings()
    if _usable("Sarvam hearing", s.sarvam_api_key):
        try:
            async with httpx.AsyncClient(timeout=20) as http:
                r = await http.post(f"{SARVAM}/speech-to-text", headers={"api-subscription-key": s.sarvam_api_key},
                                    files={"file": ("question", audio, content_type.split(";")[0])}, data={"model": s.sarvam_stt_model, "language_code": "unknown"})
            r.raise_for_status()
            return r.json()["transcript"], "Sarvam"
        except (httpx.HTTPError, KeyError, ValueError) as e:
            _failed("Sarvam hearing", e)
    if _usable("Groq hearing", s.groq_api_key):
        try:
            return await _groq(audio, content_type), "Whisper on Groq"
        except (httpx.HTTPError, KeyError, ValueError) as e:
            _failed("Groq hearing", e)
    return await asyncio.to_thread(_local, audio), "Whisper on this computer"


def spoken_text(answer: str) -> str:
    """Short version for the ear: three sentences, with short forms written out."""
    text = " ".join(sentences(answer)[:3])[:600]
    for short, full in DAYS.items():
        text = re.sub(rf"\b{short}(?= \d)", full, text)
    text = re.sub(r"\bINR ([\d,]+)", r"\1 rupees", text)
    return re.sub(rf"(\b{MONTH}) (20\d\d)\b", lambda m: m[1] if int(m[3]) >= settings().today().year else m[0], text)


def sentences(text: str) -> list[str]:
    return re.split(r"(?<=[.!?\u0964])\s+(?=[^\sa-z])", text)


def language_of(text: str) -> str:
    """The voice to read with, from the script the answer is written in."""
    for code, first, last in (("ta-IN", "\u0b80", "\u0bff"), ("hi-IN", "\u0900", "\u097f"), ("te-IN", "\u0c00", "\u0c7f"), ("kn-IN", "\u0c80", "\u0cff"), ("ml-IN", "\u0d00", "\u0d7f"), ("bn-IN", "\u0980", "\u09ff")):
        if sum(first <= c <= last for c in text) > 5:
            return code
    return "en-IN"


async def speak(text: str) -> bytes | None:
    """WAV audio, or None to let the browser's own voice read it."""
    s = settings()
    if not _usable("Sarvam speaking", s.sarvam_api_key):
        return None
    try:
        async with httpx.AsyncClient(timeout=20) as http:
            r = await http.post(f"{SARVAM}/text-to-speech", headers={"api-subscription-key": s.sarvam_api_key},
                                json={"text": text, "language_code": language_of(text), "target_language_code": language_of(text), "model": s.sarvam_tts_model, "speaker": s.sarvam_speaker})
        r.raise_for_status()
        return base64.b64decode(r.json()["audios"][0])
    except (httpx.HTTPError, KeyError, IndexError, ValueError) as e:
        _failed("Sarvam speaking", e)
        return None
