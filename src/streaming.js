import { buildChunk, disposeChunk, chunkKey, worldToChunk, CHUNKS_X, CHUNKS_Z } from './city.js';

export const MODE_STREAMING = 'streaming';
export const MODE_EVERYTHING = 'everything';

// Keeps the right set of chunks in the scene.
//  - streaming:  only chunks within `radius` chunks of the camera (square ring)
//  - everything: all chunks
export class ChunkStreamer {
  constructor(scene, { radius = 2, buildsPerFrame = 2 } = {}) {
    this.scene = scene;
    this.radius = radius;
    this.buildsPerFrame = buildsPerFrame; // spread work out to avoid hitches
    this.mode = MODE_STREAMING;
    this.chunks = new Map(); // key -> chunk
    this.center = { cx: 0, cz: 0 };
    this.stats = { loads: 0, unloads: 0, lastBuildMs: 0, buildings: 0 };
  }

  get total() {
    return CHUNKS_X * CHUNKS_Z;
  }

  isLoaded(cx, cz) {
    return this.chunks.has(chunkKey(cx, cz));
  }

  wanted(cx, cz) {
    if (this.mode === MODE_EVERYTHING) return true;
    return Math.max(Math.abs(cx - this.center.cx), Math.abs(cz - this.center.cz)) <= this.radius;
  }

  setMode(mode) {
    this.mode = mode;
  }

  _load(cx, cz) {
    const chunk = buildChunk(cx, cz);
    this.scene.add(chunk.group);
    this.chunks.set(chunkKey(cx, cz), chunk);
    this.stats.loads++;
    this.stats.lastBuildMs = chunk.buildMs;
    this.stats.buildings += chunk.buildings;
  }

  _unload(key) {
    const chunk = this.chunks.get(key);
    this.stats.buildings -= chunk.buildings;
    disposeChunk(chunk);
    this.chunks.delete(key);
    this.stats.unloads++;
  }

  /**
   * @param {THREE.Vector3} position camera position
   * @param {boolean} immediate build every missing chunk now (startup / mode switch)
   */
  update(position, immediate = false) {
    this.center = worldToChunk(position.x, position.z);

    // 1. Drop chunks we no longer want (behind / too far away).
    for (const [key, chunk] of this.chunks) {
      if (!this.wanted(chunk.cx, chunk.cz)) this._unload(key);
    }

    // 2. Find missing chunks, nearest first.
    const missing = [];
    for (let cz = 0; cz < CHUNKS_Z; cz++) {
      for (let cx = 0; cx < CHUNKS_X; cx++) {
        if (!this.wanted(cx, cz) || this.isLoaded(cx, cz)) continue;
        const d = Math.max(Math.abs(cx - this.center.cx), Math.abs(cz - this.center.cz));
        missing.push({ cx, cz, d });
      }
    }
    missing.sort((a, b) => a.d - b.d);

    // 3. Build a few per frame (or all of them when asked).
    const budget = immediate ? missing.length : this.buildsPerFrame;
    for (let i = 0; i < Math.min(budget, missing.length); i++) {
      this._load(missing[i].cx, missing[i].cz);
    }
    return missing.length - Math.min(budget, missing.length); // still pending
  }
}
