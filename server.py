"""The website: serves the page in web/ and connects it to the code in backend/.

Run:  python -m uvicorn server:app --reload     then open http://127.0.0.1:8000
"""

import base64
import mimetypes
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from backend.chat import Conversations, ask_groq
from backend.common import AppError, missing
from backend.speech import hear, say

load_dotenv(Path(__file__).parent / ".env")

# Some Windows computers label these files wrongly, and browsers then refuse to run them
mimetypes.add_type("text/javascript", ".js")

MAX_AUDIO = 2_000_000  # bytes, a little over one minute
MAX_MESSAGE = 10_000  # bytes

app = FastAPI(title="Voice assistant")
conversations = Conversations()


@app.exception_handler(AppError)
async def show_problem(_, problem: AppError):
    return JSONResponse({"detail": str(problem)}, status_code=422)


async def read_body(request, limit):
    """Read what was sent, but stop as soon as it is larger than allowed."""
    body = bytearray()
    async for piece in request.stream():
        body += piece
        if len(body) > limit:
            raise HTTPException(413, "That is too large. Keep recordings under one minute.")
    return bytes(body)


class Message(BaseModel):
    text: str = Field("", max_length=500)
    conversation: str = Field("", max_length=64)  # the id given with the first reply
    voice: bool = True  # False when the visitor turned the voice off


async def read_message(request):
    try:
        message = Message.model_validate_json(await read_body(request, MAX_MESSAGE))
    except ValidationError as exc:
        raise AppError("Messages can be up to 500 characters.") from exc
    message.text = message.text.strip()
    return message


@app.get("/api/status")
def status():
    """The page uses this server for answers only when nothing is missing."""
    names = missing()
    return {"ready": not names, "missing": names}


@app.post("/api/hear")
async def hear_recording(request: Request):
    audio = await read_body(request, MAX_AUDIO)
    return {"text": await run_in_threadpool(hear, audio)}


def answer(message):
    reply = ask_groq(conversations.history(message.conversation), message.text)
    conversation = conversations.add(message.conversation, message.text, reply)
    sound = say(reply) if message.voice else None
    return {
        "reply": reply,
        "conversation": conversation,
        "audio": base64.b64encode(sound).decode() if sound else None,
    }


@app.post("/api/reply")
async def reply_to_message(request: Request):
    message = await read_message(request)
    if not message.text:
        raise AppError("Type or say something first.")
    return await run_in_threadpool(answer, message)


@app.post("/api/forget")
async def forget(request: Request):
    conversations.forget((await read_message(request)).conversation)
    return {"forgotten": True}


app.mount("/", StaticFiles(directory=Path(__file__).parent / "web", html=True), name="web")
