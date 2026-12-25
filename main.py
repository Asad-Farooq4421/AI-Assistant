import os
import base64
import hashlib
import html
import io
import textwrap
import shutil
import socket
import audioop
import wave
from pathlib import Path
from fastapi import FastAPI, UploadFile, File, Request
from fastapi.responses import HTMLResponse, FileResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from dotenv import load_dotenv
import whisper
from gtts import gTTS
import numpy as np
from groq import Groq
import streamlit as st
import streamlit.components.v1 as components

# 1. Load environment variables & initialize configurations
load_dotenv()
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")

app = FastAPI(title="AI Voice Assistant")

# 2. Setup Directories (Ensures folders exist safely on your drive)
BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
TEMPLATES_DIR = BASE_DIR / "templates"
TEMP_AUDIO_DIR = BASE_DIR / "temp_audio"

for folder in [STATIC_DIR, TEMPLATES_DIR, TEMP_AUDIO_DIR]:
    folder.mkdir(exist_ok=True)

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
app.mount("/templates", StaticFiles(directory=str(TEMPLATES_DIR)), name="templates")
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))

# 3. Load Whisper STT Model Locally
whisper_model = None

def get_whisper_model():
    """Load the Whisper model on demand so the app can start without preloading it."""
    global whisper_model
    if whisper_model is None:
        print("--> Loading Whisper STT Model locally into memory...")
        whisper_model = whisper.load_model("tiny")
        print("--> Whisper STT Loaded successfully!")
    return whisper_model

def get_groq_client():
    """Create the Groq client only when the API key is actually available."""
    if not GROQ_API_KEY:
        raise ValueError("CRITICAL ERROR: GROQ_API_KEY is missing from your .env file!")
    return Groq(api_key=GROQ_API_KEY)

# Global State tracker
SYSTEM_PROMPT = {
    "role": "system",
    "content": "You are a concise, smart AI voice assistant. Keep your responses under 2-3 sentences max since they will be read aloud to the user.",
}

conversation_history = [SYSTEM_PROMPT.copy()]

def reset_conversation_history() -> list[dict[str, str]]:
    return [SYSTEM_PROMPT.copy()]

def clear_temp_audio_folder() -> None:
    if TEMP_AUDIO_DIR.exists():
        shutil.rmtree(TEMP_AUDIO_DIR)
    TEMP_AUDIO_DIR.mkdir(exist_ok=True)

def read_uploaded_audio_bytes(uploaded_file: UploadFile | None) -> bytes:
    if uploaded_file is None:
        return b""
    if hasattr(uploaded_file, "getvalue"):
        return uploaded_file.getvalue()
    if hasattr(uploaded_file, "read"):
        return uploaded_file.read()
    return b""

def audio_bytes_to_pcm(audio_bytes: bytes) -> bytes:
    with wave.open(io.BytesIO(audio_bytes), "rb") as wav_file:
        sample_rate = wav_file.getframerate()
        channel_count = wav_file.getnchannels()
        sample_width = wav_file.getsampwidth()
        pcm_audio = wav_file.readframes(wav_file.getnframes())

    if sample_width != 2:
        raise ValueError("Only 16-bit WAV audio is supported by this build.")

    if channel_count > 1:
        pcm_audio = audioop.tomono(pcm_audio, sample_width, 0.5, 0.5)

    if sample_rate != 16000:
        pcm_audio, _ = audioop.ratecv(pcm_audio, sample_width, 1, sample_rate, 16000, None)

    return pcm_audio

def process_audio_bytes(audio_bytes: bytes, history: list[dict[str, str]]) -> dict[str, object]:
    input_audio_path = TEMP_AUDIO_DIR / "user_input.wav"
    output_audio_path = TEMP_AUDIO_DIR / "groq_response.mp3"

    if input_audio_path.exists():
        os.remove(input_audio_path)
    if output_audio_path.exists():
        os.remove(output_audio_path)

    with open(input_audio_path, "wb") as buffer:
        buffer.write(audio_bytes)

    pcm_audio = audio_bytes_to_pcm(audio_bytes)
    audio_samples = np.frombuffer(pcm_audio, np.int16).astype(np.float32) / 32768.0
    result = get_whisper_model().transcribe(audio_samples, fp16=False)
    user_text = result.get("text", "").strip()

    if not user_text:
        raise ValueError("No clear voice input caught. Try speaking again.")

    history.append({"role": "user", "content": user_text})

    try:
        groq_client = get_groq_client()
        completion = groq_client.chat.completions.create(
            model=GROQ_MODEL,
            messages=history,
            temperature=0.7,
            max_completion_tokens=1024,  # includes the model's hidden thinking, replies stay short
            **({"reasoning_effort": "low"} if GROQ_MODEL.startswith("openai/gpt-oss") else {}),
        )
        groq_response_text = completion.choices[0].message.content.strip()
        if not groq_response_text:
            raise ValueError("Groq returned an empty response")
    except Exception as groq_error:
        print(f"--> Groq API fallback activated: {groq_error}")
        groq_response_text = (
            "I heard you, but Groq is unavailable right now. "
            "Please try again later."
        )

    history.append({"role": "assistant", "content": groq_response_text})

    tts = gTTS(text=groq_response_text, lang="en", slow=False)
    tts.save(str(output_audio_path))

    return {
        "user_text": user_text,
        "groq_text": groq_response_text,
        "audio_bytes": output_audio_path.read_bytes(),
        "audio_url": "/api/stream-response",
    }

def build_audio_player_html(audio_bytes: bytes | None) -> str:
    if not audio_bytes:
        return '<audio id="audio-playback" controls style="display: none;"></audio>'
    audio_b64 = base64.b64encode(audio_bytes).decode("ascii")
    return (
        '<audio id="audio-playback" controls autoplay style="width: 100%; margin-top: 10px;">'
        f'<source src="data:audio/mp3;base64,{audio_b64}" type="audio/mp3">'
        "</audio>"
    )

def build_shell_html(status: str, status_text: str, chat_history: list[dict[str, str]], audio_bytes: bytes | None) -> str:
    messages_html = ""
    if not chat_history:
        messages_html = """
        <div class="message-block user-block">
            <h3>You Said:</h3>
            <div class="text-display placeholder-text">Awaiting your voice input...</div>
        </div>
        <div class="message-block grok-block">
            <h3>Groq Responded:</h3>
            <div class="text-display placeholder-text">Awaiting Groq processing...</div>
        </div>
        """
    else:
        for turn in chat_history:
            u_val = html.escape(turn.get("user", ""))
            g_val = html.escape(turn.get("groq", ""))
            messages_html += f"""
            <div class="message-block user-block" style="margin-bottom: 12px;">
                <h3>You Said:</h3>
                <div class="text-display">{u_val}</div>
            </div>
            <div class="message-block grok-block" style="margin-bottom: 20px;">
                <h3>Groq Responded:</h3>
                <div class="text-display">{g_val}</div>
            </div>
            """

    return textwrap.dedent(f"""
    <div class="assistant-container">
        <header class="app-header">
            <h1>🎙️ Groq AI Voice Assistant</h1>
            <p>Real-time Speech-to-Text, Groq LLM Processing, and Synthesis Pipeline</p>
        </header>

        <main class="interaction-space">
            <div class="status-card">
                <span id="status-badge" class="badge {status}">{status.capitalize()}</span>
                <p id="status-text">{html.escape(status_text)}</p>
            </div>

            <div class="transcript-box" id="transcript-scrollbox">
                {messages_html}
            </div>

            <div class="audio-player-container">
                {build_audio_player_html(audio_bytes)}
            </div>
        </main>
    </div>
    <script>
        const box = document.getElementById('transcript-scrollbox');
        if (box) box.scrollTop = box.scrollHeight;
    </script>
    """).strip()

def build_streamlit_page(status: str, status_text: str, chat_history: list[dict[str, str]], audio_bytes: bytes | None) -> str:
    css_path = STATIC_DIR / "style.css"
    css = css_path.read_text(encoding="utf-8") if css_path.exists() else ""

    responsive_css = textwrap.dedent("""
    body {
        margin: 0;
        background: #0f141c;
        color: #f3f4f6;
        overflow-x: hidden;
    }

    .page-shell {
        background: #0f141c;
        min-height: 100vh;
        padding: 10px;
        display: flex;
        justify-content: center;
        box-sizing: border-box;
    }

    .page-shell .assistant-container {
        width: 100%;
        max-width: 850px;
        margin: 0 auto;
    }

    .transcript-box {
        max-height: 380px;
        overflow-y: auto;
        padding-right: 8px;
    }

    .transcript-box::-webkit-scrollbar {
        width: 6px;
    }
    .transcript-box::-webkit-scrollbar-thumb {
        background: #2f3336;
        border-radius: 4px;
    }

    @media (max-width: 768px) {
        .page-shell .assistant-container {
            max-width: 100%;
            padding: 10px;
        }
        .transcript-box {
            max-height: 280px;
        }
    }
    """).strip()

    return textwrap.dedent(f"""
    <!doctype html>
    <html lang="en">
    <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{css}</style>
        <style>{responsive_css}</style>
    </head>
    <body>
        <div class="page-shell">
            {build_shell_html(status, status_text, chat_history, audio_bytes)}
        </div>
    </body>
    </html>
    """).strip()

def render_streamlit_page(status: str, status_text: str, chat_history: list[dict[str, str]], audio_bytes: bytes | None) -> None:
    components.html(
        build_streamlit_page(status, status_text, chat_history, audio_bytes),
        height=720,
        scrolling=False,
    )

def inject_streamlit_styles() -> None:
    streamlit_css = textwrap.dedent("""
    <style>
        .stApp {
            background: #0f141c;
            color: #f3f4f6;
        }

        header[data-testid="stHeader"], footer[data-testid="stFooter"], #MainMenu {
            display: none;
        }

        div[data-testid="stAppViewContainer"] {
            background: #0f141c;
        }

        div.block-container {
            max-width: 850px !important;
            padding-top: 1rem;
            padding-bottom: 1rem;
        }

        div[data-testid="stAudioInput"] button,
        div[data-testid="stButton"] button {
            border-radius: 30px !important;
            min-height: 50px;
            font-weight: 600;
        }

        div[data-testid="stButton"] button {
            background: transparent;
            border: 1px solid #2f3336;
            color: #9ca3af;
        }

        div[data-testid="stButton"] button:hover {
            background: rgba(255, 255, 255, 0.03);
            color: #f3f4f6;
            border-color: #9ca3af;
        }

        div[data-testid="stAudioInput"] label {
            display: none;
        }

        div[data-testid="stAudioInput"] button {
            background-color: #1d9bf0 !important;
            color: white !important;
            border: none !important;
            width: 100%;
        }

        div[data-testid="stAudioInput"] button:hover {
            background-color: #1a8cd8 !important;
        }
    </style>
    """).strip()

    st.markdown(streamlit_css, unsafe_allow_html=True)

def run_streamlit_app() -> None:
    st.set_page_config(page_title="AI Voice Assistant (Groq)", page_icon="🎙️", layout="centered")
    inject_streamlit_styles()

    if "conversation_history" not in st.session_state:
        st.session_state.conversation_history = reset_conversation_history()
    if "chat_display_history" not in st.session_state:
        st.session_state.chat_display_history = []
    if "status" not in st.session_state:
        st.session_state.status = "idle"
    if "status_text" not in st.session_state:
        st.session_state.status_text = "Click the microphone to begin speaking..."
    if "audio_bytes" not in st.session_state:
        st.session_state.audio_bytes = None
    if "last_audio_hash" not in st.session_state:
        st.session_state.last_audio_hash = ""

    render_streamlit_page(
        st.session_state.status,
        st.session_state.status_text,
        st.session_state.chat_display_history,
        st.session_state.audio_bytes,
    )

    control_col_1, control_col_2 = st.columns([2, 1])

    with control_col_1:
        audio_input = st.audio_input("Tap to Speak", key="mic_input")

    with control_col_2:
        if st.button("🔄 Reset Session", use_container_width=True):
            st.session_state.conversation_history = reset_conversation_history()
            st.session_state.chat_display_history = []
            st.session_state.status = "idle"
            st.session_state.status_text = "Session reset complete. Storage memory cleared."
            st.session_state.audio_bytes = None
            st.session_state.last_audio_hash = ""
            clear_temp_audio_folder()
            st.rerun()

    if audio_input is not None:
        audio_bytes = read_uploaded_audio_bytes(audio_input)
        if audio_bytes:
            audio_hash = hashlib.sha256(audio_bytes).hexdigest()
            if audio_hash != st.session_state.last_audio_hash:
                st.session_state.last_audio_hash = audio_hash
                st.session_state.status = "processing"
                st.session_state.status_text = "Processing your voice entry..."
                try:
                    result = process_audio_bytes(audio_bytes, st.session_state.conversation_history)
                    
                    st.session_state.chat_display_history.append({
                        "user": str(result["user_text"]),
                        "groq": str(result["groq_text"])
                    })
                    
                    st.session_state.audio_bytes = result["audio_bytes"]
                    st.session_state.status = "speaking"
                    st.session_state.status_text = "Groq is speaking..."
                    st.rerun()
                except Exception as exc:
                    st.session_state.status = "idle"
                    st.session_state.status_text = f"Pipeline failure occurred: {exc}"

def get_available_port(start_port: int = 8000, host: str = "127.0.0.1") -> int:
    """Return the first free port at or above the requested port."""
    port = start_port
    while True:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                probe.bind((host, port))
            except OSError:
                port += 1
                continue
            return port

# --- ENDPOINTS ---

@app.get("/", response_class=HTMLResponse)
async def serve_index(request: Request):
    """Serves the main HTML User Interface."""
    return templates.TemplateResponse("index.html", {"request": request})

@app.post("/api/clear-state")
async def clear_state():
    """Resets the speech/listen state and session history cleanly."""
    global conversation_history
    conversation_history = [SYSTEM_PROMPT.copy()]
    if TEMP_AUDIO_DIR.exists():
        shutil.rmtree(TEMP_AUDIO_DIR)
        TEMP_AUDIO_DIR.mkdir(exist_ok=True)
    return {"status": "success", "message": "State and conversation memory reset successfully."}

@app.post("/api/process-audio")
async def process_audio(file: UploadFile = File(...)):
    """Core Pipeline Logic"""
    try:
        audio_bytes = await file.read()
        result = process_audio_bytes(audio_bytes, conversation_history)
        return {
            "user_text": result["user_text"],
            "groq_text": result["groq_text"],
            "audio_url": result["audio_url"],
        }
    except Exception as e:
        return {"error": f"Pipeline failure occurred: {str(e)}"}

@app.get("/api/stream-response")
async def stream_response():
    """Streams the generated MP3 file back to the browser interface."""
    output_audio_path = TEMP_AUDIO_DIR / "groq_response.mp3"
    if output_audio_path.exists():
        return FileResponse(output_audio_path, media_type="audio/mp3")
    return {"error": "Audio track not found or state cleared prematurely."}

# Direct invocation for Streamlit Community Cloud execution
run_streamlit_app()