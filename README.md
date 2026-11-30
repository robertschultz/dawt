# Hyphy Stage

Hyphy Stage is the DJ audience experience starring Dot. The WebGL booth renders Dot, the record crates, lighting, and camera moves in the browser. The Unreal booth uses Pixel Streaming. Dot follows the beat and reacts as [Hyphy Engine](https://github.com/robertschultz/hyphy-engine) searches for records, builds the queue, and mixes in VirtualDJ.

## Quick start

Follow the [WebGL booth setup](docs/webgl-booth.md) once to build the public models and browser app. Then run `python3 scripts/launch.py` and open [Hyphy Stage](http://127.0.0.1:8181/dj).

Open **Booth controls** to change the scene, search for records, or edit the queue. **DJ activity** shows what the engine is doing, **Talk to Dot** sends spoken requests, and **Cinematic camera** follows the performance.

For Pixel Streaming, run `python3 scripts/launch.py --unreal` after following the [Unreal booth setup](docs/unreal-booth.md).

## Verification

CI builds and tests both booths. See the [WebGL verification steps](docs/webgl-booth.md#verification) and [Unreal playback verification guide](docs/playback-verification.md).

[Blender assets](assets/) · [Third-party notices for the Unreal booth](web/epic-license.md) · [Voice client license](web/src/afterhours-license.md)

## Connecting the engine

Start a local [Hyphy Engine](https://github.com/robertschultz/hyphy-engine) for music and Talk. The WebGL booth connects on port 8765 by default. Set `HYPHY_STAGE_ENGINE_PORT` if your engine uses another port.
