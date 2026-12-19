# Night City — Open-World Rendering Demo

A small Vite + Three.js demo for a video about how open-world games draw huge cities.

The city is 120 × 120 blocks (~86,000 buildings), split into **15 × 15 chunks of 8 × 8 blocks**.
Two techniques can be switched on and off live:

**Streaming (C)**

- **STREAMING** (default) — only chunks within 2 chunks of the camera (a 5 × 5 square, 25 chunks)
  exist. New chunks are built as you approach (nearest first, 2 per frame) and chunks behind you are
  removed and disposed.
- **DRAW EVERYTHING** — all 225 chunks loaded at once.

**Level of detail (L)** — built with `THREE.LOD`, three levels:

| Level  | Distance                    | What's drawn                                                   | Cost                       |
| ------ | --------------------------- | -------------------------------------------------------------- | -------------------------- |
| Near   | building < 220 units        | Tower with a ledge on every floor + rooftop kit (parapet, AC units, stair hut, antenna with red beacon), per-window lights | 2 draw calls per building  |
| Middle | building ≥ 220 units        | Plain box with a tiled **window texture**                      | 1 draw call per building   |
| Far    | chunk centre ≥ 650 units    | Whole chunk **merged into one low-poly mesh**                  | **1 draw call per chunk**  |

With LOD **off**, every building is drawn at full (near) detail, everywhere. That's the worst case,
so expect a big jump in draw calls and triangles (in draw-everything mode: about 52,000 draw calls and
5 million triangles, versus about 350 with LOD on).

## Run it

Needs Node.js 18+.

```bash
npm install
npm run dev
```

Then open **http://localhost:5181** and click the canvas to start flying.

Production build: `npm run build` then `npm run preview`.

## Controls

Press **H** in the app to see this list on screen.

| Key / input      | Action                                                        |
| ---------------- | ------------------------------------------------------------- |
| Click canvas     | Capture mouse (start flying)                                  |
| Mouse            | Look around                                                   |
| W / S            | Fly forward / back (where you're looking)                     |
| A / D            | Strafe left / right                                           |
| E or Space       | Rise                                                          |
| Q                | Descend                                                       |
| Shift (hold)     | Fly 6× faster                                                 |
| C                | Switch: streaming ↔ draw everything                           |
| L                | Level of detail on / off                                      |
| V                | Colour buildings by detail level (green near, yellow middle, red far) |
| R                | Record mode: hide everything except FPS, frame-time bar and mini-map |
| P                | Auto fly-through on / off (20 s loop)                          |
| H                | Show / hide the on-screen key list                            |
| 0                | Reset camera to the start view (also stops the fly-through)   |
| Esc              | Release the mouse                                             |

## On screen

- **Stats panel (top-left)** — FPS, frame time, draw calls, triangles, geometries, textures,
  shader programs, JS heap (Chrome/Edge only); streaming info (mode, chunks loaded, buildings
  loaded, chunk loads/unloads, last chunk build time); and LOD info (on/off, and how many loaded
  buildings are currently near, middle or far).
- **Labels (top-right)** — streaming mode (green/orange), LOD on/off, and the colour legend when V is on.
- **Mini-map (bottom-right)** — one square per chunk: green = loaded, grey = unloaded.
  The white dot and arrow show where you are and which way you're facing (north is up).
- **Frame-time bar (bottom)** — fills with *this frame's* time (0–50 ms across the screen).
  The white line is the 33 ms / 30 FPS budget: the bar is green under it and red over it.

## Recording a 9:16 short

1. Size the browser window to portrait (e.g. 1080 × 1920, or 540 × 960 for a quick test).
   Everything is laid out to work in a tall, narrow window.
2. Press **R** for record mode (big FPS readout, frame-time bar, mini-map only).
3. Press **P** for the fly-through. It loops every 20 seconds:
   - **0–8 s:** street level down the central avenue and between the downtown towers.
   - **8–17 s:** climb out of the skyline and circle high over the city, looking at the centre.
   - **17–20 s:** dive back down onto the avenue, matching the start of the loop.
4. Switch C / L / V live while it flies. Good combinations:
   - **Streaming + LOD on** (default): from up high you see the 5 × 5 island of loaded chunks.
   - **Draw everything + LOD on** (C): the *whole* city in the high shot, still at 60 FPS.
   - **Draw everything + LOD off** (C, then L): the worst case. The bar goes red and FPS drops to single digits.
   - **V** during the high orbit: green/yellow/red rings of detail around the camera.

The fly-through path was checked against every building in the city: it never gets closer
than 7 units to any building, and the horizon never tilts.

Press **P** again (or **0**) to take back manual control from wherever the camera is.

## How it works

- `src/city.js` — layout, ground shader, and `buildChunk(cx, cz)` / `disposeChunk()`. Each chunk's
  random generator is seeded from `seed + chunk coordinates`, so a chunk is identical every time it
  comes back. A chunk owns its materials and its merged far mesh; disposing it frees them.
- `src/lod.js` — `ChunkLOD` (buildings ↔ merged chunk) and `BuildingLOD` (detailed ↔ textured box),
  both `THREE.LOD` subclasses; distances live in `LOD_DIST`. Detail is created only when needed:
  a chunk creates its per-building LODs only while it's close, and a building creates its detailed
  meshes only while it's near.
- `src/parts.js` — geometry: per-floor tower templates and rooftop kits (shared and cached, so detail
  costs no per-building memory), and the merged low-poly chunk mesh.
- `src/materials.js` — one shader patch for all levels: per-window procedural lights (near/far),
  the window texture (middle), and the V colour-by-level view.
- `src/streaming.js` — `ChunkStreamer`: which chunks should exist, unload the rest, load missing
  ones nearest-first with a per-frame budget.
- `src/flythrough.js` — the P camera path: two closed Catmull-Rom curves (camera position and
  look-at point), so the motion is smooth and the horizon stays level.
- `src/minimap.js` — the 2D canvas mini-map. `src/controls.js` — fly camera.
  `src/main.js` — renderer, sky, fog, lights, stats, labels, frame-time bar, record mode and main loop.

The scene graph is treated as static: building transforms are computed once when a chunk is built,
instead of re-computing every object's transform every frame.

Fog changes with streaming mode: it closes in (≈950 units) to hide the edge of the loaded area, as
open-world games do, and opens back up (≈3000 units) in draw-everything mode. It also thins out
with altitude, so high shots can see the city.
Tune `radius` in `src/main.js`, `LOD_DIST` in `src/lod.js` and the `FOG` table to trade view
distance for performance.

Note on memory: geometry counts drop immediately when chunks are unloaded, but the **JS heap** only
falls once the browser runs a full garbage collection, which it can put off for a while after a
big spike (such as LOD off in draw-everything mode).

## License

[MIT](LICENSE)
