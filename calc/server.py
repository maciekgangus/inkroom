"""Runs the AI chat's calculations (R-154, ADR 0053): Python with SymPy, one process per run.

The code comes from a language model steered by anyone with a board link, so it is treated as
hostile: the container has no network and a read-only file system, and every run is a forked
child with limits on memory, processor time, files and processes, killed after a wall-clock
timeout. The app talks to this server over a Unix socket on a shared volume.

    POST /run {"code": "..."} -> {"output": "...", "error": "..."}
    GET /healthz -> ok
"""

import argparse
import contextlib
import io
import json
import os
import resource
import select
import signal
import socketserver
import time
from http.server import BaseHTTPRequestHandler

MAX_CODE = 10_000  # characters
MAX_OUTPUT = 4_000  # characters
MAX_ERROR = 500
MEMORY = 256 << 20
TIMEOUT = 5.0  # seconds, both processor and wall clock

# SymPy loads once, in the parent; every child starts from a copy of these names.
BASE = {"__name__": "__calc__"}
exec("import math\nimport sympy\nimport sympy as sp\nfrom sympy import *", BASE)


def _child(code: str, w: int, memory: int, timeout: float) -> None:
    """Runs in the forked process: never returns."""
    result = {"output": "", "error": ""}
    out = io.StringIO()
    try:
        cpu = max(1, int(timeout))
        resource.setrlimit(resource.RLIMIT_CPU, (cpu, cpu))
        resource.setrlimit(resource.RLIMIT_AS, (memory, memory))
        resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
        resource.setrlimit(resource.RLIMIT_NPROC, (0, 0))
        # A write past the file limit then fails with an error instead of killing the run.
        signal.signal(signal.SIGXFSZ, signal.SIG_IGN)
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            exec(compile(code, "<calc>", "exec"), dict(BASE))
    except MemoryError:
        result["error"] = "MemoryError: przekroczony limit pamięci"
    except BaseException as e:  # noqa: BLE001 - whatever the code raised goes back to the model
        result["error"] = f"{type(e).__name__}: {e}"[:MAX_ERROR]
    result["output"] = out.getvalue()[:MAX_OUTPUT]
    try:
        os.write(w, json.dumps(result).encode())
    finally:
        os._exit(0)


def run(code: str, memory: int = MEMORY, timeout: float = TIMEOUT) -> dict:
    """Runs code in a fresh child and returns what it printed and the error, if any."""
    if len(code) > MAX_CODE:
        return {"output": "", "error": f"Kod dłuższy niż {MAX_CODE} znaków"}
    r, w = os.pipe()
    pid = os.fork()
    if pid == 0:
        os.close(r)
        _child(code, w, memory, timeout)
    os.close(w)
    data = b""
    deadline = time.monotonic() + timeout + 0.5
    try:
        while True:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([r], [], [], left)[0]:
                os.kill(pid, signal.SIGKILL)
                break
            chunk = os.read(r, 65536)
            if not chunk:
                break
            data += chunk
    finally:
        os.close(r)
        os.waitpid(pid, 0)
    try:
        return json.loads(data)
    except ValueError:
        return {"output": "", "error": f"Przekroczony limit czasu ({timeout:g} s) albo pamięci"}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: bytes, kind: str = "application/json") -> None:
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 - the name http.server calls
        if self.path == "/healthz":
            self._send(200, b"ok", "text/plain")
        else:
            self._send(404, b"{}")

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/run":
            self._send(404, b"{}")
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size > 4 * MAX_CODE:
                raise ValueError("too big")
            code = json.loads(self.rfile.read(size))["code"]
            if not isinstance(code, str):
                raise ValueError("code")
        except (ValueError, KeyError, TypeError):
            self._send(400, b'{"error": "bad request"}')
            return
        self._send(200, json.dumps(run(code)).encode())

    def address_string(self) -> str:
        return "unix"

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass  # the app logs every run; the code itself is never logged


class Server(socketserver.ForkingMixIn, socketserver.UnixStreamServer):
    max_children = 8


def serve(path: str) -> None:
    with contextlib.suppress(FileNotFoundError):
        os.unlink(path)
    with Server(path, Handler) as httpd:
        os.chmod(path, 0o666)  # the app runs as another user
        print(f"calc: listening on {path}", flush=True)
        httpd.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--socket", default="/run/calc/calc.sock")
    serve(parser.parse_args().socket)
