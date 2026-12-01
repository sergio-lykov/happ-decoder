from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import BinaryIO, ClassVar
from urllib.parse import urlsplit


class PreviewHandler(SimpleHTTPRequestHandler):
    """Раздаёт только готовую сборку на локальном адресе без журнала запросов."""

    extensions_map: ClassVar[dict[str, str]] = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
    }

    def send_head(self) -> BinaryIO | None:
        """Разрешает раздачу только готового index.html."""
        if urlsplit(self.path).path not in ("/", "/index.html"):
            self.send_error(HTTPStatus.NOT_FOUND)
            return None

        return super().send_head()

    def end_headers(self) -> None:
        """Запрещает кэширование локального предпросмотра и передачу Referer."""
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def log_message(self, format: str, *args: str) -> None:
        """Не сохраняет обращения в журнал."""


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    if not (root / "index.html").is_file():
        raise SystemExit("Сначала собери приложение: pnpm build")

    handler = partial(PreviewHandler, directory=str(root))
    with ThreadingHTTPServer(("127.0.0.1", 8765), handler) as server:
        print("Happ Decoder: http://127.0.0.1:8765", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
