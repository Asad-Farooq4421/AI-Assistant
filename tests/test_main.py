import asyncio
import io
import sys
from pathlib import Path

import httpx


PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import main


def run_request(method, url, **kwargs):
    async def _run():
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, url, **kwargs)

    return asyncio.run(_run())


def test_index_route_returns_html():
    response = run_request("GET", "/")

    assert response.status_code == 200
    assert "Groq AI Voice Assistant" in response.text


def test_clear_state_route_returns_success():
    response = run_request("POST", "/api/clear-state")

    assert response.status_code == 200
    assert response.json()["status"] == "success"


def test_process_audio_contract_without_external_services(monkeypatch, tmp_path):
    class DummyWav:
        def __init__(self, *_args, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def getframerate(self):
            return 16000

        def getnchannels(self):
            return 1

        def getsampwidth(self):
            return 2

        def getnframes(self):
            return 4

        def readframes(self, _count):
            return (b"\x00\x00" * 2)

    class DummyGroqClient:
        class chat:
            class completions:
                @staticmethod
                def create(**_kwargs):
                    class Response:
                        choices = [type("Choice", (), {"message": type("Message", (), {"content": "Hello there"})()})()]

                    return Response()

    class DummyTTS:
        def __init__(self, text, lang, slow):
            self.text = text
            self.lang = lang
            self.slow = slow

        def save(self, path):
            Path(path).write_bytes(b"fake-mp3")

    fake_model = type("Model", (), {"transcribe": staticmethod(lambda *_args, **_kwargs: {"text": "Say hello"})})()

    monkeypatch.setattr(main, "get_whisper_model", lambda: fake_model)
    monkeypatch.setattr(main, "get_groq_client", lambda: DummyGroqClient())
    monkeypatch.setattr(main, "gTTS", DummyTTS)
    monkeypatch.setattr(main.wave, "open", lambda *_args, **_kwargs: DummyWav())
    monkeypatch.setattr(main.shutil, "copyfileobj", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(main, "TEMP_AUDIO_DIR", tmp_path)
    monkeypatch.setattr(main, "conversation_history", [{"role": "system", "content": "system"}])

    response = run_request(
        "POST",
        "/api/process-audio",
        files={"file": ("user_voice.wav", io.BytesIO(b"fake wav"), "audio/wav")},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["user_text"] == "Say hello"
    assert payload["groq_text"] == "Hello there"
    assert payload["audio_url"] == "/api/stream-response"