import * as THREE from 'three';
import { createRng } from './rng.js';
import { VARIANTS, makeChunkMaterials } from './materials.js';
import { mergedChunkGeometry, ROOF_VARIANTS, FLOOR_HEIGHT } from './parts.js';
import { ChunkLOD } from './lod.js';

// ---- City layout -----------------------------------------------------------
export const CITY = {
  seed: 1337,
  blocksX: 120,
  blocksZ: 120,
  blockSize: 40, // buildable square per block (world units ~ metres)
  roadWidth: 12, // road between blocks
  minBuildings: 4,
  maxBuildings: 8,
};
CITY.cell = CITY.blockSize + CITY.roadWidth;
CITY.width = CITY.blocksX * CITY.cell;
CITY.depth = CITY.blocksZ * CITY.cell;
CITY.originX = -CITY.width / 2;
CITY.originZ = -CITY.depth / 2;

// ---- Ground: roads, lane lines, sidewalks, street-light pools ---------------
function makeGround() {
  const size = Math.max(CITY.width, CITY.depth) + 4000;
  const geo = new THREE.PlaneGeometry(size, size);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uCell: { value: CITY.cell },
        uRoad: { value: CITY.roadWidth },
        uOrigin: { value: new THREE.Vector2(CITY.originX, CITY.originZ) },
        uSize: { value: new THREE.Vector2(CITY.width, CITY.depth) },
      },
    ]),
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uCell;
      uniform float uRoad;
      uniform vec2 uOrigin;
      uniform vec2 uSize;
      varying vec3 vWorld;

      void main() {
        vec2 p = vWorld.xz - uOrigin;
        vec2 l = mod(p, uCell);           // position inside one block+road cell
        float hr = uRoad * 0.5;
        vec2 fw = fwidth(p);
        float detail = 1.0 - clamp(max(fw.x, fw.y) * 0.6 - 0.2, 0.0, 1.0);

        // Distance from the road centre line (road straddles cell edges).
        vec2 dc = min(l, uCell - l);
        bool roadX = dc.x < hr; // road running along Z
        bool roadZ = dc.y < hr; // road running along X

        vec3 asphalt = vec3(0.016, 0.017, 0.022);
        vec3 sidewalk = vec3(0.045, 0.045, 0.05);
        vec3 plaza = vec3(0.028, 0.028, 0.032);
        vec3 col;

        if (roadX || roadZ) {
          col = asphalt;
          // Dashed yellow centre lines (not inside intersections).
          float lineW = 0.18 + fw.x;
          if (roadX && !roadZ) {
            float dash = step(mod(p.y, 9.0), 4.5);
            col = mix(col, vec3(0.35, 0.26, 0.06), (1.0 - smoothstep(lineW * 0.5, lineW, dc.x)) * dash * detail);
          }
          if (roadZ && !roadX) {
            float dash = step(mod(p.x, 9.0), 4.5);
            col = mix(col, vec3(0.35, 0.26, 0.06), (1.0 - smoothstep(lineW * 0.5, lineW, dc.y)) * dash * detail);
          }
          // Crosswalk stripes at intersection edges.
          if (roadX && roadZ) {
            float edge = max(dc.x, dc.y);
            float stripe = step(0.5, fract((dc.x + dc.y) * 0.5));
            col = mix(col, vec3(0.12), step(hr - 2.0, edge) * stripe * detail * 0.8);
          }
        } else {
          // Inside a block: sidewalk ring around a darker plaza.
          float inner = min(dc.x, dc.y) - hr;
          col = inner < 2.5 ? sidewalk : plaza;
        }

        // Street-light pools along the kerbs.
        float sx = abs(dc.x - hr);
        float sz = abs(dc.y - hr);
        float alongZ = mod(p.y, 26.0) - 13.0;
        float alongX = mod(p.x, 26.0) - 13.0;
        float glow = exp(-(sx * sx + alongZ * alongZ) / 40.0) + exp(-(sz * sz + alongX * alongX) / 40.0);
        col += vec3(1.0, 0.62, 0.28) * glow * 0.11;

        // Outside the city: plain dark ground.
        vec2 inside = step(vec2(0.0), p) * step(p, uSize);
        col = mix(vec3(0.012, 0.012, 0.016), col, inside.x * inside.y);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ground';
  return mesh;
}

// ---- Building heights: tall downtown core plus a few scattered towers -------
function heightFor(rng, wx, wz) {
  const r = Math.hypot(wx, wz) / (CITY.width * 0.5); // 0 at centre, ~1 at edge
  const core = Math.exp(-r * r * 9); // downtown
  const midtown = Math.exp(-((r - 0.55) ** 2) * 40) * 0.35; // ring of mid-rises
  const t = rng.next();
  let h = 8 + t * t * (25 + 240 * core + 80 * midtown);
  if (rng.next() < 0.004) h += rng.range(60, 160); // rare outlying tower
  return Math.max(2, Math.round(h / FLOOR_HEIGHT)) * FLOOR_HEIGHT; // whole floors
}

// ---- Chunks ------------------------------------------------------------------
// The city is split into CHUNK x CHUNK blocks. Each chunk is generated from
// (seed, chunkX, chunkZ) only, so it is identical every time it is rebuilt.
export const CHUNK = 8;
export const CHUNKS_X = Math.ceil(CITY.blocksX / CHUNK);
export const CHUNKS_Z = Math.ceil(CITY.blocksZ / CHUNK);
export const CHUNK_WORLD = CHUNK * CITY.cell; // chunk edge length in world units

export const chunkKey = (cx, cz) => cx + ',' + cz;

/** World position -> chunk coordinates (may be outside the city). */
export function worldToChunk(x, z) {
  return {
    cx: Math.floor((x - CITY.originX) / CHUNK_WORLD),
    cz: Math.floor((z - CITY.originZ) / CHUNK_WORLD),
  };
}

function chunkSeed(cx, cz) {
  let h = CITY.seed >>> 0;
  h = Math.imul(h ^ Math.imul(cx + 1, 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ Math.imul(cz + 1, 0xc2b2ae35), 0x27d4eb2f);
  return (h ^ (h >>> 15)) >>> 0;
}

export function makeGroundMesh() {
  return makeGround();
}

// Each chunk is a THREE.LOD:
//   near/middle: one BuildingLOD per building (detailed tower <-> textured box)
//   far:         the whole chunk merged into one mesh = 1 draw call
// The chunk owns its materials and merged geometry, so disposing it frees them.
// (Unit box, tower and roof-kit geometries are shared, cached city-wide.)
const VARIANT_COLORS = VARIANTS.map((v) => new THREE.Color(v.color));

export function buildChunk(cx, cz) {
  const t0 = performance.now();
  const rng = createRng(chunkSeed(cx, cz));
  const mats = makeChunkMaterials();

  const gap = 2; // spacing between buildings inside a block
  const bx0 = cx * CHUNK;
  const bz0 = cz * CHUNK;
  const bx1 = Math.min(bx0 + CHUNK, CITY.blocksX);
  const bz1 = Math.min(bz0 + CHUNK, CITY.blocksZ);

  // 1. Generate building data (deterministic from the chunk seed).
  const list = [];
  for (let bz = bz0; bz < bz1; bz++) {
    for (let bx = bx0; bx < bx1; bx++) {
      const x0 = CITY.originX + bx * CITY.cell + CITY.roadWidth / 2;
      const z0 = CITY.originZ + bz * CITY.cell + CITY.roadWidth / 2;
      const n = rng.int(CITY.minBuildings, CITY.maxBuildings);

      // Two rows of lots; front row gets the extra building if n is odd.
      const rows = [Math.ceil(n / 2), Math.floor(n / 2)];
      const split = rng.range(0.38, 0.62);
      const rowDepth = [CITY.blockSize * split, CITY.blockSize * (1 - split)];
      let zCursor = z0;

      for (let row = 0; row < 2; row++) {
        const count = rows[row];
        const depth = rowDepth[row];
        const lotW = CITY.blockSize / count;
        for (let i = 0; i < count; i++) {
          const lotX = x0 + i * lotW;
          const w = Math.max(4, (lotW - gap) * rng.range(0.7, 1.0));
          const d = Math.max(4, (depth - gap) * rng.range(0.7, 1.0));
          const x = lotX + gap / 2 + w / 2 + rng.range(0, lotW - gap - w);
          const z = zCursor + gap / 2 + d / 2 + rng.range(0, depth - gap - d);
          const h = heightFor(rng, x, z);
          const variant = rng.int(0, VARIANTS.length - 1);
          const roof = rng.int(0, ROOF_VARIANTS - 1);
          list.push({ x, z, w, h, d, variant, roof, color: VARIANT_COLORS[variant] });
        }
        zCursor += depth;
      }
    }
  }

  // 2. Assemble the LOD hierarchy.
  const center = new THREE.Vector3(
    CITY.originX + ((bx0 + bx1) / 2) * CITY.cell,
    0,
    CITY.originZ + ((bz0 + bz1) / 2) * CITY.cell
  );
  const farGeometry = mergedChunkGeometry(list, center);
  const lod = new ChunkLOD(list, mats, center, new THREE.Mesh(farGeometry, mats.far));
  lod.name = `chunk ${cx},${cz}`;

  return {
    cx,
    cz,
    group: lod,
    lod,
    farGeometry,
    materials: mats.all,
    buildings: list.length,
    buildMs: performance.now() - t0,
  };
}

export function disposeChunk(chunk) {
  chunk.group.removeFromParent();
  chunk.lod.near.clear();
  chunk.farGeometry.dispose();
  for (const m of chunk.materials) m.dispose();
  chunk.group = chunk.lod = null;
}
