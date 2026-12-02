# WebGL booth

The WebGL booth runs on your computer and renders in the browser. Use Node.js 24, Python 3, and Blender 4.5 or newer.

From the repository root, export the models and build the browser app.

```sh
blender -b --factory-startup --python-exit-code 1 --python scripts/export-webgl-assets.py
npm --prefix web/webgl ci
npm --prefix web/webgl run build
```

Run `python3 scripts/launch.py` and open [Hyphy Stage](http://127.0.0.1:8181/dj). Press Ctrl+C in the terminal to stop the booth. **Booth controls** has the scene, table, crate, and headphone options. Scenes and the cinematic camera work with the Engine disconnected.

## Venues

Choose a venue under **Booth controls → Scene**. If your saved venue was retired, Stage opens Warehouse. Each new venue is drawn from original geometry and materials in the browser.

- **Burning Man, Red Rocks, and Coachella** use the Black Rock playa, slanted sandstone and amphitheatre seating, and Indio’s palms and Ferris wheel. [Black Rock City](https://burningman.org/black-rock-city/) · [Red Rocks architecture](https://www.redrocksonline.com/our-story/architecture/) · [Coachella gallery](https://coachella.com/photo-gallery)
- **Outside Lands, Palace of Fine Arts, and Painted Ladies** draw on Golden Gate Park’s festival grounds, the lagoon rotunda and colonnades, and the Victorian row above Alamo Square. [Outside Lands](https://sfoutsidelands.com/faq-app/) · [Palace of Fine Arts](https://sfrecpark.org/Facilities/Facility/Details/Palace-of-Fine-Arts-423) · [Painted Ladies](https://www.sftravel.com/things-to-do/attractions/iconic-sf/painted-ladies)
- **Tomorrowland Mainstage and Sphere** take their cues from Tomorrowland’s 2024 LIFE stage and Sphere’s LED exterior. [Tomorrowland LIFE](https://www.tomorrowland.com/article/tomorrowland-belgium-2024-mainstage-reveal/) · [Sphere Exosphere](https://www.thesphere.com/studios-proxy/spherestudios/canvases)

## Connect music and Talk

Run [Hyphy Engine](https://github.com/robertschultz/hyphy-engine) separately with your local music setup. Hyphy Stage connects to it on port 8765. Set `HYPHY_STAGE_ENGINE_PORT` before starting the booth if your Engine uses another port.

Stop playback and close Talk before choosing **New set**. This clears the stopped queue and keeps the crate. Use **Search** when you’re ready to find records for the new set.

Music plays through VirtualDJ’s own output by default. For browser audio, build `scripts/virtualdj-audio/build.sh` and open the generated **Hyphy Stage VirtualDJ Audio** app. Start the booth with `HYPHY_STAGE_WEBGL_AUDIO_UDP_PORT=8176`, or set `HYPHY_STAGE_AUDIO_UPSTREAM` to a single loopback relay that supports the same audio route protocol. Choose **Hear music** to move playback to this tab. VirtualDJ keeps its own output when the capture helper cannot confirm the browser route, and resumes it when the browser releases the route. **Talk to Dot** uses the Engine’s voice settings.

Set `HYPHY_STAGE_WEBGL_PORT` for a separate local booth port. The server listens on loopback.

## Measure the master locally

Set `HYPHY_STAGE_MASTER_METER_FILE` to a new absolute JSONL path outside the checkout when starting the Stage instance that receives VirtualDJ audio over UDP. Stage writes private 50 ms stereo level summaries and stops at 128 MiB. The file contains RMS, peak, rail counts, packet and frame ranges, and data for matching the windows to a capture. It contains no PCM.

A window’s `route` is `device` only when the matching helper has recently confirmed device routing across the window. `unknown` means that readback is unavailable. The wall and monotonic timestamps describe packet receipt. If more than 150 ms elapses between packets, the meter discards the partial window and starts a new segment marked `receipt-gap`. The uncovered interval is missing capture. Join the measurements to verified Afterhours handoff receipts to grade a set.

## Verification

Run `npm --prefix web/webgl test` for the renderer and booth fixtures. CI runs these tests and builds the browser app. Review the [Unreal booth setup](unreal-booth.md) for the separate Pixel Streaming entry point.

The exporter reads [the public model manifest](../web/webgl/public-models.json) and builds ignored files in `web/webgl/models/`. Build the models locally from the tracked sources.
