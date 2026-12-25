"""Cloudflare Container adapter. All transfer grants come from the job Worker."""

import http.client
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import tempfile
import time
from urllib.parse import urlsplit

from encode import encode
from source import MAX_BYTES, InvalidMedia, parse_edit, remaining


MIME_TYPES = {
    ".ts": "video/mp2t",
    ".mp4": "video/mp4",
    ".jpg": "image/jpeg",
    ".m3u8": "application/vnd.apple.mpegurl",
}
# The Worker gives up on an attempt after ten minutes. Transfers have their own
# share, so a slow network can never look like a video that takes too long.
ATTEMPT_SECONDS = 9 * 60
DOWNLOAD_SECONDS = 90
ENCODE_SECONDS = 7 * 60


class InvalidJob(Exception):
    pass


def transfer_path(url: str, origin: str, *, base: bool = False) -> str:
    if not isinstance(url, str) or not url.startswith(origin + "/"):
        raise InvalidJob
    parsed = urlsplit(url)
    if parsed.fragment or parsed.path.startswith("//") or (base and parsed.query):
        raise InvalidJob
    return parsed.path + ("?" + parsed.query if parsed.query else "")


def download(connection: http.client.HTTPConnection, path: str, destination: Path, deadline: float):
    # No redirects. The Worker streams a single private object from R2.
    connection.request("GET", path)
    with connection.getresponse() as response:
        if response.status != 200:
            raise OSError
        if response.length is not None and response.length > MAX_BYTES:
            raise InvalidMedia("too_large")
        with destination.open("xb") as target:
            while block := response.read(256 * 1024):
                remaining(deadline)
                if target.tell() + len(block) > MAX_BYTES:
                    raise InvalidMedia("too_large")
                target.write(block)
        if response.length:
            raise OSError


def upload(connection: http.client.HTTPConnection, base: str, file: Path):
    with file.open("rb") as body:
        connection.request("PUT", base + "/" + file.name, body=body, headers={
            "Content-Type": MIME_TYPES[file.suffix],
            "Content-Length": str(file.stat().st_size),
        })
        with connection.getresponse() as response:
            if response.status not in (200, 201, 204):
                raise OSError
            response.read()


def execute(job: dict) -> dict:
    origin = os.environ["WORKER_ORIGIN"].rstrip("/")
    worker = urlsplit(origin)
    if worker.scheme != "https" or not worker.netloc or worker.path or worker.query or worker.fragment:
        raise RuntimeError("Invalid worker origin")
    if not isinstance(job, dict):
        raise InvalidJob
    source_path = transfer_path(job.get("sourceUrl"), origin)
    output_base = transfer_path(job.get("outputBaseUrl"), origin, base=True).rstrip("/")
    try:
        edit = parse_edit(job.get("edit"))
    except ValueError as exc:
        raise InvalidJob from exc
    # A Worker from before this rule doesn't send it, nor does it for a pilot clip.
    portrait_only = job.get("portraitOnly") is True
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="beta-") as scratch:
        root = Path(scratch)
        source = root / "source"
        connection = http.client.HTTPSConnection(worker.netloc, timeout=25)
        try:
            download(connection, source_path, source, started + DOWNLOAD_SECONDS)
        finally:
            connection.close()

        deadline = time.monotonic() + ENCODE_SECONDS
        files, media = encode(source, root / "output", edit, portrait_only, deadline)
        connection = http.client.HTTPSConnection(worker.netloc, timeout=25)
        try:
            for file in files:
                remaining(started + ATTEMPT_SECONDS)
                upload(connection, output_base, file)
        finally:
            connection.close()
        return {"files": [file.name for file in files], "media": media}


class Encoder(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        # Transfer URLs are bearer grants. Never log inputs or command output.
        pass

    def reply(self, status: int, payload: dict):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.reply(200 if self.path == "/health" else 404, {})

    def do_POST(self):
        if self.path != "/encode":
            return self.reply(404, {})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 16 * 1024:
                raise InvalidJob
            job = json.loads(self.rfile.read(length))
        except (InvalidJob, ValueError):
            return self.reply(400, {})
        try:
            result = execute(job)
        except InvalidJob:
            return self.reply(400, {})
        except InvalidMedia as rejection:
            return self.reply(422, {"reason": rejection.reason})
        except Exception:
            return self.reply(503, {})
        self.reply(200, result)


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8080), Encoder).serve_forever()
