import contextlib
import importlib.util
import io
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('stage_entrypoint', ROOT / 'scripts/launch.py')
launch = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(launch)


class StageEntrypointTests(unittest.TestCase):
    def test_default_starts_the_standalone_webgl_server(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            booth = root / 'web/webgl'
            (booth / 'dist').mkdir(parents=True)
            for asset in ['dj.html', 'dj.js']:
                (booth / 'dist' / asset).touch()
            with patch.object(launch, 'ROOT', root), patch.object(launch.shutil, 'which', return_value='/usr/bin/node'), patch.object(launch.os, 'execv') as execute:
                launch.main([])
                execute.assert_called_once_with('/usr/bin/node', ['/usr/bin/node', str(booth / 'server.cjs')])

    def test_missing_webgl_build_prints_setup_commands_and_starts_nothing(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(launch, 'ROOT', Path(directory)), patch.object(launch.shutil, 'which', return_value='/usr/bin/node'), patch.object(launch.os, 'execv') as execute:
                output = io.StringIO()
                with contextlib.redirect_stderr(output), self.assertRaises(SystemExit) as failure:
                    launch.main([])
                self.assertEqual(failure.exception.code, 1)
                self.assertIn('npm --prefix web/webgl run build', output.getvalue())
                execute.assert_not_called()

    def test_explicit_unreal_and_existing_commands_forward_legacy_flags(self):
        for arguments, forwarded in [
            (['--unreal'], []),
            (['--unreal', '--dj', '--no-browser'], ['--dj', '--no-browser']),
            (['--dj'], ['--dj']),
            (['--stop'], ['--stop']),
        ]:
            with self.subTest(arguments=arguments), patch.object(launch.os, 'execv') as execute:
                launch.main(arguments)
                execute.assert_called_once_with(sys.executable, [
                    sys.executable, str(ROOT / 'scripts/launch_unreal.py'), *forwarded,
                ])


if __name__ == '__main__':
    unittest.main()
