import * as THREE from 'three';
import { createRng } from './rng.js';

// Building colour/window variants (shared by every detail level).
export const VARIANTS = [
  { color: 0x2b3040, litChance: 0.2, windowTint: [1.0, 1.0, 1.0] },
  { color: 0x313541, litChance: 0.13, windowTint: [1.0, 0.9, 0.8] },
  { color: 0x3a342e, litChance: 0.26, windowTint: [1.0, 0.95, 0.85] },
  { color: 0x252a36, litChance: 0.1, windowTint: [0.95, 1.0, 1.05] },
  { color: 0x36323d, litChance: 0.18, windowTint: [1.05, 0.85, 0.75] },
  { color: 0x2d3238, litChance: 0.23, windowTint: [1.0, 1.0, 0.95] },
];

// Press V: colour by detail level. One shared uniform flips every material.
export const LOD_DEBUG = { value: 0 };
const LOD_COLORS = {
  near: new THREE.Color(0.15, 1.0, 0.3),
  middle: new THREE.Color(1.0, 0.85, 0.1),
  far: new THREE.Color(1.0, 0.15, 0.1),
};

// ---- Window texture for the MIDDLE level (8 x 8 windows, tiles seamlessly) ----
export const WINDOW_TEX_WINDOWS = 8;
const WINDOW_TEX = (() => {
  const size = 256;
  const cell = size / WINDOW_TEX_WINDOWS;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const rng = createRng(9001);
  for (let y = 0; y < WINDOW_TEX_WINDOWS; y++) {
    for (let x = 0; x < WINDOW_TEX_WINDOWS; x++) {
      if (rng.next() > 0.24) continue; // unlit
      const b = 0.55 + rng.next() * 0.45;
      const cool = rng.next() > 0.86;
      const [r, g, bl] = cool ? [158, 199, 255] : [255, 173, 92];
      ctx.fillStyle = `rgb(${(r * b) | 0},${(g * b) | 0},${(bl * b) | 0})`;
      // Same pane proportions as the procedural near-level windows.
      ctx.fillRect(x * cell + cell * 0.24, size - (y + 0.74) * cell, cell * 0.52, cell * 0.44);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
})();

const WINDOW_GLSL = /* glsl */ `
  float wHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
`;

// One shader patch for all three levels, switched with #defines:
//   CITY_DETAIL  - near level: geometry has aDetail (0 wall, 1 trim/roof kit, 2 red beacon)
//   CITY_TEXTURE - middle level: windows come from WINDOW_TEX instead of per-window maths
function cityOnBeforeCompile(shader) {
  const ud = this.userData;
  shader.uniforms.uLitChance = { value: ud.litChance };
  shader.uniforms.uWindowTint = { value: ud.windowTint };
  shader.uniforms.uLodColor = { value: ud.lodColor };
  shader.uniforms.uLodDebug = LOD_DEBUG;
  shader.uniforms.uWinTex = { value: WINDOW_TEX };
  shader.uniforms.uTexOffset = { value: ud.texOffset };

  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vCityPos;
      varying vec3 vCityNormal;
      #ifdef CITY_DETAIL
        attribute float aDetail;
        varying float vDetail;
      #endif`
    )
    .replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vCityPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vCityNormal = normalize(mat3(modelMatrix) * objectNormal);
      #ifdef CITY_DETAIL
        vDetail = aDetail;
      #endif`
    );

  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vCityPos;
      varying vec3 vCityNormal;
      #ifdef CITY_DETAIL
        varying float vDetail;
      #endif
      uniform float uLitChance;
      uniform vec3 uWindowTint;
      uniform vec3 uLodColor;
      uniform float uLodDebug;
      uniform sampler2D uWinTex;
      uniform vec2 uTexOffset;
      ${WINDOW_GLSL}`
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      {
        vec3 n = normalize(vCityNormal);
        float isWall = 1.0 - step(0.5, abs(n.y));
        vec2 coord = abs(n.x) > 0.5 ? vec2(vCityPos.z, vCityPos.y) : vec2(vCityPos.x, vCityPos.y);
        vec2 cellSize = vec2(3.2, 3.6);
        float aboveStreet = step(3.0, vCityPos.y);
        vec3 emis = vec3(0.0);

      #ifdef CITY_TEXTURE
        // MIDDLE: sample the tiled window texture in world space (mipmapped).
        vec2 tuv = coord / (cellSize * ${WINDOW_TEX_WINDOWS.toFixed(1)}) + uTexOffset;
        emis = texture2D(uWinTex, tuv).rgb * uWindowTint * 1.3;
      #else
        // NEAR / FAR: per-window procedural lights.
        vec2 g = coord / cellSize;
        vec2 cell = floor(g);
        vec2 f = fract(g);
        vec2 fw = fwidth(g);
        float px = smoothstep(0.24 - fw.x, 0.24 + fw.x, f.x) * (1.0 - smoothstep(0.76 - fw.x, 0.76 + fw.x, f.x));
        float py = smoothstep(0.30 - fw.y, 0.30 + fw.y, f.y) * (1.0 - smoothstep(0.74 - fw.y, 0.74 + fw.y, f.y));
        float pane = px * py;
        vec2 key = cell + n.xz * 17.0;
        float h = wHash(key);
        float floorBoost = step(0.96, wHash(vec2(cell.y, floor(coord.x / 40.0)) + 3.7));
        float lit = max(step(1.0 - uLitChance, h), floorBoost * step(0.3, h));
        float cool = step(0.86, wHash(key + 9.1));
        vec3 col = mix(vec3(1.0, 0.68, 0.36) * uWindowTint, vec3(0.62, 0.78, 1.0), cool) * (0.55 + 0.75 * wHash(key + 2.3));
        vec3 windows = col * lit * pane;
        float far = clamp(max(fw.x, fw.y) * 1.6 - 0.35, 0.0, 1.0);
        vec3 avgGlow = vec3(1.0, 0.72, 0.45) * uWindowTint * (uLitChance + 0.03) * 0.25;
        windows = mix(windows, avgGlow, far);
        float glass = pane * (1.0 - lit) * (1.0 - far) * isWall;
        #ifdef CITY_DETAIL
          glass *= step(vDetail, 0.5);
        #endif
        diffuseColor.rgb *= mix(1.0, 0.55, glass);
        emis = windows * 1.35;
      #endif

        emis *= isWall * aboveStreet;

      #ifdef CITY_DETAIL
        // Ledges and roof kit: no windows, slightly lighter concrete; beacons glow red.
        float trim = step(0.5, vDetail);
        emis *= 1.0 - trim;
        diffuseColor.rgb *= 1.0 + 1.3 * trim;
        emis += vec3(1.0, 0.0, 0.0) * step(1.5, vDetail) * 1.6;
      #endif

        totalEmissiveRadiance += emis;

        if (uLodDebug > 0.5) {
          diffuseColor.rgb = uLodColor * 0.35;
          totalEmissiveRadiance = uLodColor * 0.3 + emis * 0.25;
        }
      }`
    );
}

function cityMaterial({ color = 0xffffff, variant, level, defines, vertexColors = false, texOffset }) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.1, vertexColors });
  m.defines = defines;
  m.userData.litChance = variant.litChance;
  m.userData.windowTint = new THREE.Vector3(...variant.windowTint);
  m.userData.lodColor = LOD_COLORS[level];
  m.userData.texOffset = texOffset || new THREE.Vector2();
  m.onBeforeCompile = cityOnBeforeCompile;
  return m;
}

/** Materials owned by one chunk (disposed with it). */
export function makeChunkMaterials() {
  const near = VARIANTS.map((v) =>
    cityMaterial({ color: v.color, variant: v, level: 'near', defines: { CITY_DETAIL: '' } })
  );
  const middle = VARIANTS.map((v, i) =>
    cityMaterial({
      color: v.color,
      variant: v,
      level: 'middle',
      defines: { CITY_TEXTURE: '' },
      texOffset: new THREE.Vector2((i * 3) / WINDOW_TEX_WINDOWS, (i * 5) / WINDOW_TEX_WINDOWS),
    })
  );
  // Far: one material for the whole merged chunk; per-building colour lives in vertex colours.
  const far = cityMaterial({
    variant: { litChance: 0.18, windowTint: [1, 0.95, 0.9] },
    level: 'far',
    defines: {},
    vertexColors: true,
  });
  return { near, middle, far, all: [...near, ...middle, far] };
}
