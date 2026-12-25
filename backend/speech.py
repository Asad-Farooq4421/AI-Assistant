"""Speech to text with Whisper, and text to speech with gTTS. Nothing is written to disk."""

import io
import logging
import threading
import wave
from functools import lru_cache

from backend.common import AppError

RATE = 16000  # Whisper needs 16,000 samples a second, and the page sends exactly that

logger = logging.getLogger(__name__)
one_at_a_time = threading.Lock()  # the Whisper model cannot safely serve two people at once


@lru_cache(maxsize=1)
def get_whisper():
    """Load the model the first time someone speaks, then keep it."""
    import whisper

    return whisper.load_model("tiny")


def read_wav(audio):
    """Turn a WAV recording into numbers from -1 to 1."""
    import numpy as np

    try:
        with wave.open(io.BytesIO(audio), "rb") as wav:
            shape = (wav.getnchannels(), wav.getsampwidth(), wav.getframerate())
            samples = wav.readframes(wav.getnframes())
    except (wave.Error, EOFError) as exc:
        raise AppError("This recording could not be read. Try again.") from exc
    if shape != (1, 2, RATE):
        raise AppError("The recording must be a 16-bit WAV with one channel at 16,000 Hz.")
    samples = samples[: len(samples) // 2 * 2]  # a cut off file can end in the middle of a number
    return np.frombuffer(samples, "<i2").astype(np.float32) / 32768


def hear(audio):
    """Return the words spoken in a WAV recording."""
    samples = read_wav(audio)
    if len(samples) < RATE // 4:
        raise AppError("That recording was too short. Speak, then press Stop.")
    try:
        with one_at_a_time:
            text = get_whisper().transcribe(samples, fp16=False)["text"].strip()
    except Exception as exc:
        logger.exception("Whisper failed")
        raise AppError("The speech model did not work. Type your message instead.") from exc
    if not text:
        raise AppError("No words were heard. Try again a little closer to the microphone.")
    return text


def say(text):
    """Return the text read aloud as MP3 bytes, or None if Google's voice service fails."""
    try:
        from gtts import gTTS

        audio = io.BytesIO()
        gTTS(text=text, lang="en").write_to_fp(audio)
        return audio.getvalue()
    except Exception:
        logger.exception("gTTS failed")
        return None  # the page then uses the browser's own voice
