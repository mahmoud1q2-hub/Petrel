"""Exercise real HTTP requests on an ephemeral loopback port."""
import json
import socket
import threading
import time
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import uvicorn
from src.api import create_app


class HTTPTests(unittest.TestCase):
    candidate = False

    @classmethod
    def make_app(cls):
        return create_app(cls.candidate)

    @classmethod
    def setUpClass(cls):
        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        cls.url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        cls.server = uvicorn.Server(uvicorn.Config(cls.make_app(), log_level="error"))
        thread = threading.Thread(target=cls.server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        cls.addClassCleanup(sock.close)
        cls.addClassCleanup(thread.join, 5)
        cls.addClassCleanup(setattr, cls.server, "should_exit", True)
        for _ in range(200):
            if cls.server.started:
                return
            time.sleep(.05)
        raise RuntimeError("API startup failed")

    def call(self, path, data=None, expected=200):
        req = Request(self.url + path, None if data is None else json.dumps(data).encode(),
                      {"Content-Type": "application/json"})
        try:
            with urlopen(req, timeout=10) as response:
                self.assertEqual(response.status, expected)
                return json.load(response)
        except HTTPError as error:
            self.assertEqual(error.code, expected, error.read())
            error.close()


class Baseline(HTTPTests):
    def test_routes(self):
        self.assertFalse(self.call("/health")["pump_candidate"])
        catalog = self.call("/models")
        self.assertIn("/predict", self.call("/openapi.json")["paths"])
        items = []
        for key, n in [("engine", 24), ("pump", 26), ("compressor", 15)]:
            names = catalog[key]["features"]
            self.assertEqual(len(names), n)
            body = dict(equipment_id=key, sensor_data=dict.fromkeys(reversed(names), 1))
            result = self.call("/predict/"+key, body)
            self.assertEqual(result["model_version"], catalog[key]["version"])
            items.append(dict(body, equipment_type=key))
            self.assertEqual(self.call("/predict", items[-1])["equipment_type"], key)
        results = self.call("/batch-predict", dict(items=items))
        self.assertEqual([r["equipment_id"] for r in results], ["engine","pump","compressor"])

    def test_bad_input(self):
        for row in ([1], {"bad": 1}, ["1"]*26, [True]*26):
            self.call("/predict/pump", dict(equipment_id="p", sensor_data=row), 422)
        self.call("/batch-predict", {"items":[]}, 422)


class Candidate(HTTPTests):
    candidate = True

    def test_history(self):
        def item(sec, eid="p"):
            return dict(equipment_type="pump", equipment_id=eid, sensor_data=[1.5]*26,
                        observed_at=f"2026-01-01T00:00:{sec:02d}Z")
        self.call("/batch-predict", {"items":[item(1), item(1)]}, 409)
        self.assertEqual(self.call("/predict", item(1))["history_count"], 1)
        self.assertEqual(self.call("/predict", item(2,"other"))["history_count"], 1)
        results = self.call("/batch-predict", {"items":[item(i) for i in range(2,6)]})
        self.assertEqual(results[-1]["model_used"], "RandomForest+VibrationZ")
        self.assertEqual(results[-1]["failure_stage"], 4)
        self.assertEqual(self.call("/predict", item(7))["history_count"], 1)
