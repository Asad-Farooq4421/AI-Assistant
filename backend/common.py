"""Pieces shared by the speech and chat code."""

import importlib.util
import os


class AppError(Exception):
    """A problem whose message can be shown to the visitor as it is."""


def missing():
    """What the full version still needs. Looks for the packages without loading them."""
    names = [] if os.getenv("GROQ_API_KEY", "").strip() else ["GROQ_API_KEY"]
    packages = {"whisper": "openai-whisper", "groq": "groq", "gtts": "gTTS"}
    return names + [install for name, install in packages.items() if not importlib.util.find_spec(name)]
