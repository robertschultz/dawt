#!/usr/bin/env python3
"""Launch the local Hyphy Stage booth."""
import argparse
import os
from pathlib import Path
import shutil
import sys


ROOT = Path(__file__).resolve().parent.parent


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--unreal', action='store_true', help='Launch the legacy Unreal booth.')
    parser.add_argument('--dj', action='store_true', help='Open the legacy Unreal DJ booth.')
    parser.add_argument('--stop', action='store_true', help='Stop the legacy Unreal booth.')
    parser.add_argument('--no-browser', action='store_true', help='Skip opening the legacy Unreal booth in a browser.')
    args = parser.parse_args(argv)

    if args.unreal or args.dj or args.stop:
        options = [flag for flag, enabled in (
            ('--dj', args.dj), ('--stop', args.stop), ('--no-browser', args.no_browser),
        ) if enabled]
        os.execv(sys.executable, [sys.executable, str(ROOT / 'scripts/launch_unreal.py'), *options])
        return

    node = shutil.which('node')
    if not node:
        parser.exit(1, 'Install Node.js 24 to run the WebGL booth.\n')
    booth = ROOT / 'web/webgl'
    if not all((booth / name).is_file() for name in ('dist/dj.html', 'dist/dj.js')):
        parser.exit(1, 'Build the WebGL booth from the repository root.\n'
                       '  npm --prefix web/webgl ci\n'
                       '  npm --prefix web/webgl run build\n')
    os.execv(node, [node, str(booth / 'server.cjs')])


if __name__ == '__main__':
    main()
