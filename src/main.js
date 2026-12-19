import * as THREE from 'three';
import { CITY, makeGroundMesh } from './city.js';
import { ChunkStreamer, MODE_STREAMING, MODE_EVERYTHING } from './streaming.js';
import { MiniMap } from './minimap.js';
import { LOD_STATE } from './lod.js';
import { LOD_DEBUG } from './materials.js';
import { FlyControls } from './controls.js';
import { FlyThrough } from './flythrough.js';

// ---- Renderer / scene / camera ----------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);

const FOG_COLOR = new THREE.Color(0x0d0b1c);
const scene = new THREE.Scene();
scene.background = FOG_COLOR.clone();
// Static world: buildings never move, so don't recompute 100k+ transforms every frame.
// Chunks compute their matrices once when built; only the sky is updated per frame.
scene.matrixWorldAutoUpdate = false;
// Fog per mode: streaming hides the edge of the loaded area, like a real game.
const FOG = {
  [MODE_STREAMING]: { near: 200, far: 950 },
  [MODE_EVERYTHING]: { near: 200, far: 3000 },
};
scene.fog = new THREE.Fog(FOG_COLOR, FOG[MODE_STREAMING].near, FOG[MODE_STREAMING].far);

// Far plane covers the whole city diagonal, so the naive version really draws it all.
const camera = new THREE.PerspectiveCamera(
  60,
  window.innerWidth / window.innerHeight,
  0.5,
  Math.hypot(CITY.width, CITY.depth) + 1000
);

// ---- Night lighting ------------------------------------------------------------
scene.add(new THREE.HemisphereLight(0x4a5888, 0x120c08, 1.1));
const moon = new THREE.DirectionalLight(0x9fb4ff, 0.8);
moon.position.set(-0.4, 1, 0.25);
scene.add(moon);

// ---- Sky dome + stars (follow the camera, ignore fog) ---------------------------
const SKY_RADIUS = 6000;
const sky = new THREE.Group();
sky.name = 'sky';

const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  fog: false,
  uniforms: {
    uTop: { value: new THREE.Color(0x01020a) },
    uMid: { value: new THREE.Color(0x0b0a1e) },
    uHorizon: { value: FOG_COLOR },
    uGlow: { value: new THREE.Color(0x3a1f22) },
  },
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform vec3 uTop, uMid, uHorizon, uGlow;
    varying vec3 vDir;
    void main() {
      float y = vDir.y;
      vec3 col = mix(uMid, uTop, smoothstep(0.05, 0.6, y));
      col = mix(uHorizon, col, smoothstep(-0.02, 0.12, y));
      // Warm light pollution hugging the horizon.
      col += uGlow * exp(-abs(y) * 14.0) * 0.9;
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
});
const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 32, 16), skyMat);
skyMesh.renderOrder = -2;
sky.add(skyMesh);

{
  // Deterministic star field.
  let s = 42;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const count = 2500;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const u = rnd() * Math.PI * 2;
    const y = 0.08 + Math.pow(rnd(), 0.7) * 0.92;
    const r = Math.sqrt(1 - y * y);
    const d = SKY_RADIUS * 0.95;
    pos.set([Math.cos(u) * r * d, y * d, Math.sin(u) * r * d], i * 3);
    const b = 0.35 + rnd() * 0.65;
    const tint = rnd();
    col.set([b * (tint > 0.8 ? 1 : 0.85), b * 0.9, b * (tint < 0.3 ? 1 : 0.85)], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(
    g,
    new THREE.PointsMaterial({
      size: 1.6,
      sizeAttenuation: false,
      vertexColors: true,
      fog: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.85,
    })
  );
  stars.renderOrder = -1;
  sky.add(stars);
}
scene.add(sky);

// ---- Controls ------------------------------------------------------------------
const controls = new FlyControls(camera, renderer.domElement);
const START = { pos: new THREE.Vector3(-420, 300, 1650), yaw: -0.24, pitch: -0.2 };
controls.setPose(START.pos, START.yaw, START.pitch);

const flythrough = new FlyThrough(camera, { duration: 20 });

const hint = document.getElementById('hint');
controls.onLockChange = (locked) => hint.classList.toggle('hidden', locked);

// ---- Overlays: stats panel, record mode, key list, frame-time bar --------------------
const statsEl = document.getElementById('stats');
const recFpsEl = document.getElementById('recfps');
const helpEl = document.getElementById('help');
const barEl = document.getElementById('ftbar');
const barFill = barEl.querySelector('.fill');
const barValue = barEl.querySelector('.value');
const BAR_MAX_MS = 50; // bar scale: full width = 50 ms
const BUDGET_MS = 1000 / 30; // 33.3 ms = 30 FPS
barEl.style.setProperty('--budget', `${(BUDGET_MS / BAR_MAX_MS) * 100}%`);
let recording = false;

function updateFrameBar(ms) {
  barFill.style.transform = `scaleX(${Math.min(ms / BAR_MAX_MS, 1)})`;
  barEl.classList.toggle('over', ms > BUDGET_MS);
  barValue.textContent = `${ms.toFixed(1)} ms`;
}

// ---- City: ground + chunk streaming + mini-map + mode label ----------------------
scene.add(makeGroundMesh());
const streamer = new ChunkStreamer(scene, { radius: 2, buildsPerFrame: 2 });
const minimap = new MiniMap(streamer);
const modeEl = document.getElementById('mode');

function showMode() {
  const streaming = streamer.mode === MODE_STREAMING;
  modeEl.className = streaming ? 'streaming' : 'everything';
  modeEl.innerHTML =
    `<div>${streaming ? `MODE: STREAMING · radius ${streamer.radius} chunks` : 'MODE: DRAW EVERYTHING'}<span class="key">[C]</span></div>` +
    `<div class="${LOD_STATE.enabled ? 'on' : 'off'}">LOD: ${LOD_STATE.enabled ? 'ON' : 'OFF (full detail everywhere)'}<span class="key">[L]</span></div>` +
    (LOD_DEBUG.value
      ? '<div class="legend"><b class="g">■ near</b> <b class="y">■ middle</b> <b class="r">■ far</b><span class="key">[V]</span></div>'
      : '');
}

function setMode(mode) {
  streamer.setMode(mode);
  // Switching to "everything" builds the whole city right now (expect a hitch).
  streamer.update(camera.position, mode === MODE_EVERYTHING);
  showMode();
}

function setFlyThrough(on) {
  if (on) {
    flythrough.start();
    controls.enabled = false;
  } else {
    flythrough.stop();
    controls.syncFromCamera();
    controls.enabled = true;
  }
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'KeyH') helpEl.classList.toggle('hidden');
  if (e.code === 'KeyR') {
    recording = !recording;
    document.body.classList.toggle('rec', recording);
    if (recording) helpEl.classList.add('hidden');
  }
  if (e.code === 'KeyP') setFlyThrough(!flythrough.active);
  if (e.code === 'Digit0' || e.code === 'Numpad0') {
    if (flythrough.active) setFlyThrough(false);
    controls.setPose(START.pos, START.yaw, START.pitch);
  }
  if (e.code === 'KeyL') {
    LOD_STATE.enabled = !LOD_STATE.enabled;
    showMode();
  }
  if (e.code === 'KeyV') {
    LOD_DEBUG.value = LOD_DEBUG.value ? 0 : 1;
    showMode();
  }
  if (e.code === 'KeyC') {
    setMode(streamer.mode === MODE_STREAMING ? MODE_EVERYTHING : MODE_STREAMING);
  }
});

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const row = (label, value, cls = '') =>
  `<div class="row"><span class="label">${label}</span><span class="value ${cls}">${value}</span></div>`;

let frames = 0;
let accum = 0;
const STATS_INTERVAL = 0.25; // seconds

// How many loaded buildings are at each detail level right now.
function countLevels() {
  const c = { near: 0, middle: 0, far: 0, farChunks: 0 };
  for (const chunk of streamer.chunks.values()) {
    if (chunk.lod.getCurrentLevel() === 1) {
      c.far += chunk.buildings;
      c.farChunks++;
      continue;
    }
    for (const b of chunk.lod.buildingLods || []) {
      if (b.getCurrentLevel() === 0) c.near++;
      else c.middle++;
    }
  }
  return c;
}

function updateStats() {
  const fps = frames / accum;
  const ms = (accum / frames) * 1000;
  frames = 0;
  accum = 0;

  const info = renderer.info;
  const lv = countLevels();
  const mem = performance.memory; // Chrome-only
  const fpsCls = fps >= 55 ? 'good' : fps >= 30 ? 'warn' : 'bad';
  recFpsEl.className = fpsCls;
  recFpsEl.innerHTML = `${fps.toFixed(0)}<small>FPS</small>`;
  const callCls = info.render.calls < 1000 ? 'good' : info.render.calls < 5000 ? 'warn' : 'bad';

  statsEl.innerHTML =
    row('FPS', fps.toFixed(0), fpsCls) +
    row('Frame time', `${ms.toFixed(1)} ms`, fpsCls) +
    row('Draw calls', fmt(info.render.calls), callCls) +
    row('Triangles', fmt(info.render.triangles)) +
    '<div class="divider"></div>' +
    row('Geometries', fmt(info.memory.geometries)) +
    row('Textures', fmt(info.memory.textures)) +
    row('Programs', fmt(info.programs?.length ?? 0)) +
    row('JS heap', mem ? `${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB` : 'n/a') +
    '<div class="divider"></div>' +
    row('Mode', streamer.mode === MODE_STREAMING ? 'streaming' : 'everything') +
    row('Chunks loaded', `${streamer.chunks.size} / ${streamer.total}`) +
    row('Buildings loaded', fmt(streamer.stats.buildings)) +
    row('Chunk loads / unloads', `${fmt(streamer.stats.loads)} / ${fmt(streamer.stats.unloads)}`) +
    row('Last chunk build', `${streamer.stats.lastBuildMs.toFixed(1)} ms`) +
    '<div class="divider"></div>' +
    row('LOD', LOD_STATE.enabled ? 'on' : 'off', LOD_STATE.enabled ? 'good' : 'bad') +
    row('Near (detailed)', fmt(lv.near)) +
    row('Middle (box)', fmt(lv.middle)) +
    row('Far (merged)', `${fmt(lv.far)} in ${lv.farChunks} chunks`);
}

// ---- Resize -------------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---- Start: let the loading screen paint, then stream in the first chunks -----------
const clock = new THREE.Clock();

function frame() {
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.1); // clamp for movement only
  controls.update(dt);
  flythrough.update(dt);
  streamer.update(camera.position);
  sky.position.copy(camera.position);
  sky.updateMatrixWorld();

  // Ease fog toward the current mode's range; open it up with altitude so high shots
  // show the city (and, in streaming mode, the square of loaded chunks).
  const f = FOG[streamer.mode];
  const alt = Math.max(0, camera.position.y - 150);
  const k = 1 - Math.exp(-dt * 3);
  scene.fog.near += (f.near + alt * 0.5 - scene.fog.near) * k;
  scene.fog.far += (f.far + alt * (streamer.mode === MODE_STREAMING ? 0.9 : 1.6) - scene.fog.far) * k;
  renderer.render(scene, camera);
  minimap.draw(camera);
  updateFrameBar(rawDt * 1000);

  frames++;
  accum += rawDt; // stats use the real frame time
  if (accum >= STATS_INTERVAL) updateStats();
}

requestAnimationFrame(() =>
  requestAnimationFrame(() => {
    setMode(MODE_STREAMING); // builds the nearby chunks immediately
    scene.updateMatrixWorld(true); // ground, lights, sky: once
    renderer.compile(scene, camera);
    document.getElementById('loading').classList.add('done');
    clock.start();
    renderer.setAnimationLoop(frame);
  })
);

// Dev-only handle for debugging from the console (not included in production builds).
if (import.meta.env.DEV) window.__city = { camera, controls, streamer, THREE, scene, renderer, flythrough };
