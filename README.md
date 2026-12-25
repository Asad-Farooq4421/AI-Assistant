# Voice assistant

Speak or type, and get a short answer that is shown and read aloud.

![A short conversation above an orange sound wave, with a Speak button and a box for typing](docs/screenshot.png)

There are two versions of the same page:

| | Quick version | Full version |
| --- | --- | --- |
| Needs | A browser | Python and a Groq key |
| Who answers | Rules written in code, not an AI model | A language model on Groq |
| Speech to text | The browser's own (Chrome and Edge) | Whisper, on the server |
| Reading aloud | The browser's own voice | gTTS, Google's voice service |

The page picks the full version by itself when the server has everything it needs.

## Try the quick version

You only need Python. There is nothing to install.

    python demo.py

Then open http://127.0.0.1:8000. It can help with:

- the time and date, here or in another city
- sums, percentages and unit conversions
- timers that ring
- coins and dice
- remembering something you tell it, until you close the page

The `web/` folder also works by itself on any host for plain files.

## Run the full version

You need Python 3.11 or newer and a [Groq](https://console.groq.com/) key.

1. Copy `.env.example` to a new file named `.env` and fill in `GROQ_API_KEY`.
2. Then run:

```bash
pip install -r requirements.txt
python -m uvicorn server:app --reload
```

3. Open http://127.0.0.1:8000

The first recording takes longer because the Whisper model is downloaded. If the page still says its answers come from rules, http://127.0.0.1:8000/api/status lists what is missing.

## Run the tests

They need no key. Whisper, Groq and gTTS are replaced by fakes. The second command needs [Node.js](https://nodejs.org/).

```bash
pip install -r requirements-dev.txt
python -m pytest
node --test tests/skills.test.mjs
```

## How it works

| File | What it does |
| --- | --- |
| `web/app.js` | Connects the page: takes your words, gets an answer, shows it |
| `web/skills.js` | The quick version's rules. Each skill looks for certain words and answers, or passes to the next |
| `web/sums.js` | Reads and works out sums piece by piece. Text is never run as code |
| `web/units.js`, `web/timers.js`, `web/numbers.js` | Unit conversions, countdowns, and number words such as "twenty five" |
| `web/listen.js` | Speech recognition, or a recording for the server |
| `web/sound.js` | Reading aloud and the timer bell |
| `web/wave.js` | The sound wave |
| `web/api.js` | Talks to the server |
| `server.py` | The full version's engine, built with FastAPI |
| `backend/speech.py` | Whisper and gTTS |
| `backend/chat.py` | Keeps each conversation apart and asks Groq |
| `demo.py` | Opens the quick version |

The wave shows the real loudness of the microphone, or of the server's voice. The browser's own voice gives no sound to measure, so a plain curve is drawn while it talks. On phones only speech recognition can use the microphone, so the line stays still there.

## Limits

- The quick version only understands the kinds of questions listed above, in English.
- In Chrome, speech recognition may send your voice to Google. Other browsers may use their own maker's service.
- Timers ring only while the page is open. A sleeping computer or phone can delay them.
- The full version sends your messages to Groq and the replies to Google. The language model can be wrong.
- Recordings can be up to one minute and are not saved. The server keeps the last 20 messages of each conversation in memory until you press "Start again", it restarts, or 200 newer conversations replace it.
- The `tiny` Whisper model is fast but mishears more than the larger ones.
- There are no user accounts. If you put the full version online, anyone who opens it uses your Groq limit.
