# GROQ AI Assistant

Minimal voice assistant built with FastAPI, Whisper, Groq, and gTTS.

## Setup

1. Create a virtual environment and install dependencies:

   ```bash
   pip install -r requirements.txt
   ```

2. Copy `.env.example` to `.env` and set `GROQ_API_KEY`.

3. Run the app with Streamlit:

   ```bash
   streamlit run main.py
   ```

4. Run the smoke tests:

   ```bash
   pytest -q
   ```

## Notes

- The app expects 16-bit WAV input from the browser recorder.
- Temporary audio is written to `temp_audio/` and cleared by the reset endpoint.