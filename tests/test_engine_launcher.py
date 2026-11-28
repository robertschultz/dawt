import importlib.util
import json
import os
from pathlib import Path
import socket
import sys
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("stage_launcher", ROOT / "scripts/afterhours.py")
launcher = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(launcher)

SERVER = """import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
class Health(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(dict(service=SERVICE, data=os.environ['HYPHY_ENGINE_DATA_ROOT'],
            oldData=os.environ['AFTERHOURS_DATA_ROOT'])).encode())
HTTPServer(('127.0.0.1', int(sys.argv[-1])), Health).serve_forever()
"""


class StageLauncherTests(unittest.TestCase):
    def test_launch_and_reuse_each_engine_generation(self):
        for module, service, prefix in [
            ("hyphy_engine", "hyphy-engine-music", "HYPHY_STAGE_ENGINE"),
            ("afterhours", "afterhours-music", "DOT_AFTERHOURS"),
        ]:
            with self.subTest(service=service), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                python = root / ".venv/bin/python"
                python.parent.mkdir(parents=True)
                python.symlink_to(sys.executable)
                package = root / "src" / module
                package.mkdir(parents=True)
                (package / "server.py").write_text("SERVICE = " + repr(service) + "\n" + SERVER)
                with socket.socket() as listener:
                    listener.bind(("127.0.0.1", 0))
                    port = listener.getsockname()[1]
                env = {prefix if module == "hyphy_engine" else prefix + "_ENGINE": str(root),
                       prefix + "_PORT": str(port), prefix + "_DATA_ROOT": str(root / "data")}
                processes = []
                start = subprocess.Popen
                def capture(*args, **kwargs):
                    processes.append(start(*args, **kwargs))
                    return processes[-1]

                with patch.object(launcher.subprocess, "Popen", capture), patch.object(launcher, "PROJECT", root), patch.object(launcher, "LOCAL_ENGINE_CONFIG", root/"missing"), patch.dict(os.environ, env, clear=True):
                    pidfile = root / "Saved/Afterhours/engine.pid"
                    try:
                        self.assertEqual(launcher.ensure_music(), "Hyphy Engine started")
                        pid = pidfile.read_text()
                        self.assertEqual(launcher.ensure_music(), "Hyphy Engine already running")
                        self.assertEqual(pidfile.read_text(), pid)
                        with launcher.OPENER.open(f"http://127.0.0.1:{port}/api/config") as reply:
                            config = json.load(reply)
                        self.assertEqual(config, dict(service=service, data=str(root.resolve()/"data"),
                                                      oldData=str(root.resolve()/"data")))
                    finally:
                        if pidfile.exists():
                            for process in processes:
                                process.terminate()
                                process.wait(timeout=5)
