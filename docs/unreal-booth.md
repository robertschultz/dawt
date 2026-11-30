# Legacy Unreal booth

This version renders the stage in Unreal Engine and streams it to the browser with Pixel Streaming.

![Dot in the Hyphy Stage warehouse booth](../docs/images/hyphy-stage-warehouse.jpg)

## Quick start

On macOS, install Unreal Engine 5.8, Xcode, Node.js 24, and Python 3. Open
`unreal/DotPerformance.uproject` and build its modules when Unreal prompts you.

```sh
npm --prefix web/src ci
npm --prefix web/src run build
python3 scripts/launch.py --unreal
```

[Open the standalone stage](http://127.0.0.1:8170/) to preview Dot and cue moves.
For music, run `python3 scripts/launch.py --unreal --dj` and [open the DJ booth](http://127.0.0.1:8170/dj).
The booth uses VirtualDJ and a local [Hyphy Engine](https://github.com/robertschultz/hyphy-engine)
service. Set `HYPHY_STAGE_ENGINE` to your engine checkout if it’s not
already running. Choose **Hear stream** for music in the browser. Existing
`DOT_AFTERHOURS_ENGINE` and `DOT_AFTERHOURS_PORT` settings are supported.

## Booth controls

- **Booth controls** opens the queue, record search, set pacing, and venue selection.
- **Cinematic camera** follows record pulls, handoffs, and dance accents.
- **DJ activity** shows what Hyphy Stage is doing now.
- **Talk** sends voice requests to [Hyphy Engine](https://github.com/robertschultz/hyphy-engine).

## Project layout

- [`unreal/`](../unreal/) — Unreal project, character, and venues.
- [`web/src/`](../web/src/) — browser interface and Pixel Streaming server.
- [`assets/`](../assets/) — Blender scenes, FBX meshes, and material palettes.
- [`scripts/`](../scripts/) — launch, import, and macOS audio tools.

Run `python3 scripts/launch.py --unreal --stop` to stop the local preview. Launcher logs and PID files are in `unreal/Saved/DotSession/`. A separately running Hyphy Engine uses its own data directory. Existing `--dj` and `--stop` commands also select Unreal.

See [playback verification](playback-verification.md) for this booth’s automated and live checks.
