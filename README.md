<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dawt-cover-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/dawt-cover-light.png">
  <img alt="dawt — A real-time DJ character and browser booth" src="docs/images/dawt-cover-light.png">
</picture>

# dawt

Dawt is a WebGL DJ booth. Three.js renders Dot, the record crates, lighting, and camera moves directly in the browser. Dot follows the beat and reacts as [Afterhours](https://github.com/robertschultz/afterhours) searches for records, builds the queue, and mixes in VirtualDJ.

## Using the booth

Open **Booth controls** to search for records, edit the queue, or change the scene. **Talk to Dot** sends spoken requests to the engine. **DJ activity** shows what the engine is doing, and **Cinematic camera** follows the performance.

## Source availability

The active WebGL booth runs from a local development checkout. The public `main` branch currently contains the earlier Unreal implementation and its Blender assets. The [legacy booth setup](docs/unreal-booth.md) covers that version.

[Blender assets](assets/) · [Third-party notices for the Unreal booth](web/epic-license.md) · [Voice client license](web/src/afterhours-license.md)
