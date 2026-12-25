"""Keeps each conversation apart and asks Groq for the next reply."""

import logging
import os
import secrets
import threading
from collections import OrderedDict

from backend.common import AppError

DEFAULT_MODEL = "openai/gpt-oss-120b"
SYSTEM_PROMPT = (
    "You are a concise, smart voice assistant. Your replies are read aloud, so use at most "
    "three short sentences of plain text, with no lists or formatting. "
    "You cannot set alarms, open websites or look things up."
)

logger = logging.getLogger(__name__)


class Conversations:
    """Every visitor gets a random id, and only that id opens their history."""

    def __init__(self, most=200, messages=20):
        self.most = most  # the oldest conversation is dropped after this many
        self.messages = messages  # only the latest messages are sent to the model
        self.saved = OrderedDict()
        self.lock = threading.Lock()

    def history(self, conversation):
        with self.lock:
            return list(self.saved.get(conversation, []))

    def add(self, conversation, text, reply):
        """Save one question and its reply. Returns the id, a new one if it was not known."""
        with self.lock:
            if conversation not in self.saved:
                conversation = secrets.token_hex(16)
            turn = [{"role": "user", "content": text}, {"role": "assistant", "content": reply}]
            self.saved[conversation] = (self.saved.get(conversation, []) + turn)[-self.messages :]
            self.saved.move_to_end(conversation)
            while len(self.saved) > self.most:
                self.saved.popitem(last=False)
            return conversation

    def forget(self, conversation):
        with self.lock:
            self.saved.pop(conversation, None)


def ask_groq(history, text):
    """Send the conversation so far and the new message, and return the reply."""
    from groq import Groq

    model = os.getenv("GROQ_MODEL", "").strip() or DEFAULT_MODEL
    # gpt-oss models think before answering, and that thinking counts towards the token limit
    options = {"reasoning_effort": "low"} if model.startswith("openai/gpt-oss") else {}
    try:
        completion = Groq(api_key=os.getenv("GROQ_API_KEY", "").strip()).chat.completions.create(
            model=model,
            messages=[{"role": "system", "content": SYSTEM_PROMPT}, *history, {"role": "user", "content": text}],
            temperature=0.7,
            max_completion_tokens=1024,
            **options,
        )
        reply = (completion.choices[0].message.content or "").strip()
    except Exception as exc:
        logger.exception("Groq failed")  # the details stay in the server's window
        if getattr(exc, "status_code", None) == 429:
            raise AppError("The Groq usage limit was reached. Wait a little, then try again.") from exc
        raise AppError("The language model did not answer. Try again in a moment.") from exc
    if not reply:
        raise AppError("The language model sent back an empty reply. Try asking again.")
    return reply
