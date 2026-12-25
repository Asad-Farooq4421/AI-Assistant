"""Checks the server without a key or the internet. Whisper, Groq and gTTS are replaced by fakes."""

import io
import sys
import wave
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import server
from backend import chat, speech

client = TestClient(server.app)


class FakeGroq:
    """Stands in for Groq. Its reply says how many messages it was sent, and nothing more."""

    sent = []  # everything it was given, for the tests to look at
    error = None

    def __init__(self, api_key):
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

    def create(self, **request):
        if self.error:
            raise self.error
        FakeGroq.sent.append(request)
        message = SimpleNamespace(content=f"Fake reply to {len(request['messages'])} messages")
        return SimpleNamespace(choices=[SimpleNamespace(message=message)])


class FakeWhisper:
    text = " fake words "

    def transcribe(self, samples, fp16):
        assert samples.dtype == "float32" and abs(samples).max() <= 1
        return {"text": self.text}


class FakeGTTS:
    def __init__(self, text, lang):
        self.text = text

    def write_to_fp(self, file):
        file.write(b"fake mp3 " + self.text.encode())


@pytest.fixture(autouse=True)
def fakes(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "fake-key")
    monkeypatch.delenv("GROQ_MODEL", raising=False)
    monkeypatch.setitem(sys.modules, "groq", SimpleNamespace(Groq=FakeGroq))
    monkeypatch.setitem(sys.modules, "gtts", SimpleNamespace(gTTS=FakeGTTS))
    monkeypatch.setattr(speech, "get_whisper", FakeWhisper)
    monkeypatch.setattr(FakeGroq, "sent", [])
    monkeypatch.setattr(server, "conversations", chat.Conversations())


def recording(seconds=1.0, rate=16000, channels=1):
    file = io.BytesIO()
    with wave.open(file, "wb") as wav:
        wav.setnchannels(channels)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(b"\x10\x20" * int(seconds * rate) * channels)
    return file.getvalue()


def send(text, conversation="", **extra):
    return client.post("/api/reply", json={"text": text, "conversation": conversation, **extra})


def contents(request):
    return [m["content"] for m in request["messages"]]


def test_status_names_what_is_missing_and_never_the_key(monkeypatch):
    monkeypatch.setattr(server, "missing", lambda: [])
    assert client.get("/api/status").json() == {"ready": True, "missing": []}
    monkeypatch.undo()
    monkeypatch.setenv("GROQ_API_KEY", " ")
    answer = client.get("/api/status").json()
    assert answer["ready"] is False and "GROQ_API_KEY" in answer["missing"]


def test_two_conversations_do_not_mix():
    first = send("My cat is called Pepper").json()["conversation"]
    second = send("My dog is called Biscuit").json()["conversation"]
    assert first != second
    send("What is my pet called?", first)
    assert "My cat is called Pepper" in contents(FakeGroq.sent[-1])
    assert "My dog is called Biscuit" not in contents(FakeGroq.sent[-1])
    send("What is my pet called?", second)
    assert "My dog is called Biscuit" in contents(FakeGroq.sent[-1])
    assert "My cat is called Pepper" not in contents(FakeGroq.sent[-1])


def test_forgetting_one_conversation_leaves_the_other():
    first = send("one").json()["conversation"]
    second = send("two").json()["conversation"]
    client.post("/api/forget", json={"conversation": first})
    assert server.conversations.history(first) == []
    assert len(server.conversations.history(second)) == 2


def test_visitors_cannot_choose_their_own_id():
    assert send("hello", "easy-to-guess").json()["conversation"] != "easy-to-guess"


def test_history_and_number_of_conversations_are_limited():
    small = chat.Conversations(most=2, messages=4)
    ids = [small.add("", str(n), "ok") for n in range(3)]
    assert small.history(ids[0]) == [] and small.history(ids[2])
    for n in range(5):
        small.add(ids[2], str(n), "ok")
    assert [m["content"] for m in small.history(ids[2])] == ["3", "ok", "4", "ok"]


def test_reply_uses_the_model_settings_and_returns_sound():
    answer = send("hello").json()
    assert answer["reply"] == "Fake reply to 2 messages"
    assert answer["audio"]
    assert FakeGroq.sent[0]["model"] == "openai/gpt-oss-120b"
    assert FakeGroq.sent[0]["reasoning_effort"] == "low"


def test_no_sound_when_the_voice_is_off_or_fails(monkeypatch):
    assert send("hello", voice=False).json()["audio"] is None
    monkeypatch.setattr(FakeGTTS, "write_to_fp", lambda *_: 1 / 0)
    answer = send("hello")
    assert answer.status_code == 200 and answer.json()["audio"] is None


def test_groq_errors_do_not_reach_the_visitor(monkeypatch):
    monkeypatch.setattr(FakeGroq, "error", RuntimeError("secret detail fake-key"))
    answer = send("hello")
    assert answer.status_code == 422
    assert "secret" not in answer.text and "fake-key" not in answer.text
    assert len(server.conversations.saved) == 0


def test_recording_becomes_words(monkeypatch):
    assert client.post("/api/hear", content=recording()).json() == {"text": "fake words"}
    monkeypatch.setattr(FakeWhisper, "text", "  ")
    assert "No words" in client.post("/api/hear", content=recording()).json()["detail"]


@pytest.mark.parametrize(
    "audio", [b"", b"not audio", recording()[:30], recording(0.1), recording(rate=44100), recording(channels=2)]
)
def test_bad_recordings_are_refused(audio):
    answer = client.post("/api/hear", content=audio)
    assert answer.status_code == 422 and "Traceback" not in answer.text


def test_size_limits():
    assert client.post("/api/hear", content=b"x" * 2_000_001).status_code == 413
    assert send("x" * 501).status_code == 422
    assert send("x" * 20_000).status_code == 413
    assert send("   ").status_code == 422
    assert client.post("/api/reply", content=b"not json").status_code == 422


def test_page_is_served():
    assert "Voice assistant" in client.get("/").text
    assert client.get("/skills.js").headers["content-type"].startswith("text/javascript")
