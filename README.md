# Hyphy Stage

Hyphy Stage is the DJ audience experience starring Dot. This public checkout contains the Unreal booth, its Blender assets and a Pixel Streaming client. A separately maintained local WebGL version renders Dot, the record crates, lighting, and camera moves directly in the browser. Dot follows the beat and reacts as [Hyphy Engine](https://github.com/robertschultz/hyphy-engine) searches for records, builds the queue, and mixes in VirtualDJ.

## Quick start

For this checkout, follow the [Unreal booth setup](docs/unreal-booth.md). For the separately installed WebGL checkout, open the running booth at `http://127.0.0.1:8181/dj`. Open **Booth controls** to search for records, edit the queue, or change the scene. **Talk to Dot** sends spoken requests to the engine. **DJ activity** shows what the engine is doing, and **Cinematic camera** follows the performance.

## Verification

For the public checkout, follow the [playback verification guide](docs/playback-verification.md) to run the fixture suite and build the Unreal client.

[Blender assets](assets/) · [Third-party notices for the Unreal booth](web/epic-license.md) · [Voice client license](web/src/afterhours-license.md)

## Connecting the engine

Set `HYPHY_STAGE_ENGINE` to a local Hyphy Engine checkout and `HYPHY_STAGE_ENGINE_PORT` to its loopback port (default 8765). Existing `DOT_AFTERHOURS_ENGINE` and `DOT_AFTERHOURS_PORT` settings and older engine services are supported. Dot’s Unreal project name and asset paths are stable across this rename. The macOS capture helper keeps its existing bundle identifier and the launcher reuses the existing data directory.
