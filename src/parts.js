import * as THREE from 'three';
import { createRng } from './rng.js';

export const FLOOR_HEIGHT = 3.6; // matches the window grid in the shader

// ---- Tiny box writer (non-indexed triangles) ----------------------------------
// faces: which faces to emit. Bottoms are never visible, so they're skipped.
const FACES = {
  px: { n: [1, 0, 0], v: (a, b) => [[b[0], a[1], b[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [b[0], b[1], b[2]]] },
  nx: { n: [-1, 0, 0], v: (a, b) => [[a[0], a[1], a[2]], [a[0], a[1], b[2]], [a[0], b[1], b[2]], [a[0], b[1], a[2]]] },
  pz: { n: [0, 0, 1], v: (a, b) => [[a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]] },
  nz: { n: [0, 0, -1], v: (a, b) => [[b[0], a[1], a[2]], [a[0], a[1], a[2]], [a[0], b[1], a[2]], [b[0], b[1], a[2]]] },
  py: { n: [0, 1, 0], v: (a, b) => [[a[0], b[1], b[2]], [b[0], b[1], b[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]]] },
  ny: { n: [0, -1, 0], v: (a, b) => [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], a[1], b[2]], [a[0], a[1], b[2]]] },
};
const SIDES_TOP = ['px', 'nx', 'pz', 'nz', 'py'];
const ALL = ['px', 'nx', 'pz', 'nz', 'py', 'ny'];

class BoxWriter {
  constructor(withDetail, withColor) {
    this.pos = [];
    this.nrm = [];
    this.det = withDetail ? [] : null;
    this.col = withColor ? [] : null;
  }
  box(min, max, { faces = SIDES_TOP, detail = 0, color = null } = {}) {
    for (const f of faces) {
      const { n, v } = FACES[f];
      const q = v(min, max);
      for (const i of [0, 1, 2, 0, 2, 3]) {
        this.pos.push(q[i][0], q[i][1], q[i][2]);
        this.nrm.push(n[0], n[1], n[2]);
        if (this.det) this.det.push(detail);
        if (this.col) this.col.push(color.r, color.g, color.b);
      }
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    if (this.det) g.setAttribute('aDetail', new THREE.Float32BufferAttribute(this.det, 1));
    if (this.col) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// ---- MIDDLE: one shared unit box (pivot at the bottom) -------------------------
export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

// ---- NEAR: tower body with a ledge on every floor ("window rows") ---------------
// Built in unit space for a building of `floors` floors, then scaled to (w, h, d).
// Shared by every building with the same floor count, so it costs no extra memory.
const towerCache = new Map();
export function towerGeometry(floors) {
  let g = towerCache.get(floors);
  if (g) return g;
  const w = new BoxWriter(true, false);
  w.box([-0.5, 0, -0.5], [0.5, 1, 0.5], { faces: SIDES_TOP, detail: 0 });
  const t = 0.07 / floors; // ~0.5 world units thick
  for (let i = 1; i < floors; i++) {
    const y = i / floors;
    w.box([-0.515, y - t, -0.515], [0.515, y + t, 0.515], { faces: ALL, detail: 1 });
  }
  g = w.geometry();
  towerCache.set(floors, g);
  return g;
}

// ---- NEAR: rooftop kits (parapet, AC units, stair hut, antenna + red beacon) -----
// Unit footprint in X/Z, real heights in Y. Scaled by (w, 1, d) on top of a building.
export const ROOF_VARIANTS = 10;
export const ROOF_KITS = (() => {
  const rng = createRng(4242);
  const kits = [];
  for (let k = 0; k < ROOF_VARIANTS; k++) {
    const w = new BoxWriter(true, false);
    const e = 0.03; // parapet thickness (unit)
    const ph = 1.1; // parapet height
    w.box([-0.5, 0, -0.5], [0.5, ph, -0.5 + e], { detail: 1 });
    w.box([-0.5, 0, 0.5 - e], [0.5, ph, 0.5], { detail: 1 });
    w.box([-0.5, 0, -0.5 + e], [-0.5 + e, ph, 0.5 - e], { detail: 1 });
    w.box([0.5 - e, 0, -0.5 + e], [0.5, ph, 0.5 - e], { detail: 1 });

    const ac = rng.int(1, 4);
    for (let i = 0; i < ac; i++) {
      const sx = rng.range(0.1, 0.2);
      const sz = rng.range(0.08, 0.16);
      const x = rng.range(-0.38 + sx / 2, 0.38 - sx / 2);
      const z = rng.range(-0.38 + sz / 2, 0.38 - sz / 2);
      const h = rng.range(1.2, 2.2);
      w.box([x - sx / 2, 0, z - sz / 2], [x + sx / 2, h, z + sz / 2], { detail: 1 });
    }
    if (rng.next() < 0.5) {
      const x = rng.range(-0.25, 0.25);
      const z = rng.range(-0.25, 0.25);
      w.box([x - 0.12, 0, z - 0.1], [x + 0.12, 3.2, z + 0.1], { detail: 1 }); // stair hut
    }
    if (rng.next() < 0.6) {
      const x = rng.range(-0.3, 0.3);
      const z = rng.range(-0.3, 0.3);
      const h = rng.range(8, 26);
      const r = 0.008;
      w.box([x - r, 0, z - r], [x + r, h, z + r], { detail: 1 }); // antenna mast
      const b = 0.02;
      w.box([x - b, h, z - b], [x + b, h + 0.8, z + b], { detail: 2 }); // red beacon
    }
    kits.push(w.geometry());
  }
  return kits;
})();

// ---- FAR: merge a whole chunk into one low-poly mesh ------------------------------
// buildings: [{ x, z, w, h, d, color: THREE.Color }], positions relative to `center`.
export function mergedChunkGeometry(buildings, center) {
  const w = new BoxWriter(false, true);
  for (const b of buildings) {
    w.box(
      [b.x - b.w / 2 - center.x, 0, b.z - b.d / 2 - center.z],
      [b.x + b.w / 2 - center.x, b.h, b.z + b.d / 2 - center.z],
      { faces: SIDES_TOP, color: b.color }
    );
  }
  return w.geometry();
}
