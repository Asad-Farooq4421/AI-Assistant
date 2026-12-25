"""Opens the page with nothing to install and no keys. Answers come from rules in your browser.

Run:  python demo.py     then open http://127.0.0.1:8000
"""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Page(SimpleHTTPRequestHandler):
    # Some Windows computers label these files wrongly, and browsers then refuse to run them
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".css": "text/css",
        ".svg": "image/svg+xml",
        ".woff2": "font/woff2",
    }

    def log_message(self, *_):
        pass  # keep the window quiet


if __name__ == "__main__":
    print("Open http://127.0.0.1:8000 in your browser. Press Ctrl+C to stop.")
    handler = partial(Page, directory=Path(__file__).parent / "web")
    try:
        ThreadingHTTPServer(("127.0.0.1", 8000), handler).serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")
