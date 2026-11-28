# dawt

Dawt is a WebGL DJ booth. Three.js renders Dot, the record crates, lighting, and camera moves directly in the browser. Dot follows the beat and reacts as [Afterhours](https://github.com/robertschultz/afterhours) searches for records, builds the queue, and mixes in VirtualDJ.

## Quick start

In the local WebGL checkout, open the running booth at `http://127.0.0.1:8181/dj`. Open **Booth controls** to search for records, edit the queue, or change the scene. **Talk to Dot** sends spoken requests to the engine. **DJ activity** shows what the engine is doing, and **Cinematic camera** follows the performance.

## Verification

For the public checkout, follow the [playback verification guide](docs/playback-verification.md) to run the fixture suite and build the Unreal client.

## Documentation

The active WebGL booth runs from a local development checkout. The public `main` branch currently contains the earlier Unreal implementation and its Blender assets. The [legacy booth setup](docs/unreal-booth.md) covers that version.

[Blender assets](assets/) · [Third-party notices for the Unreal booth](web/epic-license.md) · [Voice client license](web/src/afterhours-license.md)
