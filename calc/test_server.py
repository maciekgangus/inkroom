"""Tests of the calculation server (R-154): `uv run --with sympy python -m unittest -v` in calc/."""

import http.client
import json
import os
import socket
import tempfile
import threading
import unittest

import server


class RunTest(unittest.TestCase):
    def test_exact_answers_from_sympy(self):
        got = server.run("x = symbols('x')\nprint(solve(x**2 - 5*x + 6, x))\nprint(Rational(1, 3) + Rational(1, 6))")
        self.assertEqual(got, {"output": "[2, 3]\n1/2\n", "error": ""})

    def test_error_goes_back_with_what_was_printed(self):
        got = server.run("print('przed')\n1/0")
        self.assertEqual(got["output"], "przed\n")
        self.assertEqual(got["error"], "ZeroDivisionError: division by zero")

    def test_endless_loop_is_stopped(self):
        got = server.run("while True: pass", timeout=1)
        self.assertIn("limit czasu", got["error"])

    def test_memory_is_limited(self):
        got = server.run("x = bytearray(512 << 20)", memory=256 << 20)
        self.assertIn("MemoryError", got["error"])

    def test_no_files_and_no_processes(self):
        path = os.path.join(tempfile.gettempdir(), "calc-test-file")
        got = server.run(f"with open({path!r}, 'w') as f:\n    f.write('x' * 10)")
        self.assertIn("Error", got["error"])
        if os.path.exists(path):
            self.assertEqual(os.path.getsize(path), 0)
            os.unlink(path)
        got = server.run("import os\nos.fork()")
        self.assertIn("Error", got["error"])

    def test_long_output_and_code_are_cut(self):
        self.assertEqual(len(server.run("print('a' * 10000)")["output"]), server.MAX_OUTPUT)
        self.assertIn("dłuższy", server.run("#" * (server.MAX_CODE + 1))["error"])


class UnixHTTP(http.client.HTTPConnection):
    def __init__(self, path):
        super().__init__("localhost")
        self.path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.connect(self.path)


class ServerTest(unittest.TestCase):
    def test_runs_over_the_socket(self):
        path = os.path.join(tempfile.mkdtemp(), "calc.sock")
        httpd = server.Server(path, server.Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        c = UnixHTTP(path)
        c.request("POST", "/run", json.dumps({"code": "print(sqrt(8))"}), {"Content-Type": "application/json"})
        resp = c.getresponse()
        self.assertEqual(resp.status, 200)
        self.assertEqual(json.loads(resp.read()), {"output": "2*sqrt(2)\n", "error": ""})
        c = UnixHTTP(path)
        c.request("POST", "/run", "{}")
        self.assertEqual(c.getresponse().status, 400)


if __name__ == "__main__":
    unittest.main()
