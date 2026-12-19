import { CITY, CHUNKS_X, CHUNKS_Z } from './city.js';

// Bottom-right mini-map: one cell per chunk, green = loaded, grey = unloaded,
// white dot + arrow = camera position and heading.
export class MiniMap {
  constructor(streamer, size = 220) {
    this.streamer = streamer;
    this.size = size;
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'minimap';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = size * dpr;
    this.canvas.height = size * dpr;
    this.canvas.style.width = size + 'px';
    this.canvas.style.height = size + 'px';
    this.ctx = this.canvas.getContext('2d');
    this.ctx.scale(dpr, dpr);
    document.body.appendChild(this.canvas);
  }

  setVisible(v) {
    this.canvas.classList.toggle('hidden', !v);
  }

  draw(camera) {
    const { ctx, size, streamer } = this;
    const pad = 10;
    const inner = size - pad * 2;
    const cell = inner / Math.max(CHUNKS_X, CHUNKS_Z);
    const gap = 1.5;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(6, 8, 18, 0.78)';
    ctx.fillRect(0, 0, size, size);

    for (let cz = 0; cz < CHUNKS_Z; cz++) {
      for (let cx = 0; cx < CHUNKS_X; cx++) {
        ctx.fillStyle = streamer.isLoaded(cx, cz) ? '#3ccf6a' : '#3a3d48';
        ctx.fillRect(pad + cx * cell + gap / 2, pad + cz * cell + gap / 2, cell - gap, cell - gap);
      }
    }

    // Camera: world -> map (north = -Z is up).
    const u = (camera.position.x - CITY.originX) / CITY.width;
    const v = (camera.position.z - CITY.originZ) / CITY.depth;
    const x = pad + Math.max(0, Math.min(1, u)) * inner;
    const y = pad + Math.max(0, Math.min(1, v)) * inner;

    const dir = camera.getWorldDirection(this._dir || (this._dir = camera.position.clone()));
    const angle = Math.atan2(dir.z, dir.x);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1;
    ctx.beginPath(); // arrow
    ctx.moveTo(14, 0);
    ctx.lineTo(5, -5);
    ctx.lineTo(5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath(); // dot
    ctx.arc(0, 0, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
