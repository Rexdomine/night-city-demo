import * as THREE from 'three';

// Press P: a looping ~20 s camera path.
// Low sweep down the avenue at x = 0 (a road centre line) into downtown, climb out of the
// towers, rise high and circle the whole city, then dive back down onto the avenue.
// Each waypoint: camera position, and the point the camera looks at there.
// Both are smoothed with closed Catmull-Rom curves; looking at an interpolated target
// with a fixed "up" keeps the horizon level (no roll).
const WAYPOINTS = [
  // street level, heading north up the avenue (x = 0 is a road centre line)
  { pos: [0, 24, 1500], look: [0, 30, 700] },
  { pos: [0, 22, 900], look: [0, 35, 100] },
  { pos: [0, 26, 350], look: [0, 60, -450] },
  // between the downtown towers, starting to climb
  { pos: [0, 70, -150], look: [0, 200, -900] },
  // straight up the avenue until clear of the skyline...
  { pos: [0, 380, -700], look: [650, 280, -1350] },
  // ...then turn (camera swings right, toward the city, ~45° per waypoint) while the path banks left
  { pos: [0, 750, -1250], look: [900, 100, -1250] },
  // high orbit: whole-city view, always looking at the centre
  { pos: [-900, 1000, -1000], look: [0, 0, 0] },
  { pos: [-1700, 1100, 200], look: [0, 0, 0] },
  { pos: [-1100, 700, 1700], look: [0, 0, 300] },
  // swing back over the avenue while still high, then dive straight down it
  { pos: [0, 330, 2650], look: [0, 0, 1300] },
  { pos: [0, 110, 2050], look: [0, 20, 1200] },
];

const UP = new THREE.Vector3(0, 1, 0);

export class FlyThrough {
  constructor(camera, { duration = 20 } = {}) {
    this.camera = camera;
    this.duration = duration;
    const v = (a) => new THREE.Vector3(...a);
    this.curve = new THREE.CatmullRomCurve3(WAYPOINTS.map((w) => v(w.pos)), true, 'catmullrom', 0.5);
    this.lookCurve = new THREE.CatmullRomCurve3(WAYPOINTS.map((w) => v(w.look)), true, 'catmullrom', 0.5);
    this.active = false;
    this.t = 0;
    this.blend = 1;

    this._pos = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._fromPos = new THREE.Vector3();
    this._fromQuat = new THREE.Quaternion();
  }

  start() {
    this.active = true;
    this.t = 0;
    this.blend = 0; // ease from wherever the camera is
    this._fromPos.copy(this.camera.position);
    this._fromQuat.copy(this.camera.quaternion);
    this.lookCurve.getPoint(0, this._look);
  }

  stop() {
    this.active = false;
  }

  /** Camera pose on the path at u in [0, 1). */
  _pose(u, outPos, outQuat) {
    this.curve.getPoint(u, outPos);
    this.lookCurve.getPoint(u, this._target);
    this._m.lookAt(outPos, this._target, UP);
    outQuat.setFromRotationMatrix(this._m);
  }

  update(dt) {
    if (!this.active) return;
    this.t = (this.t + dt / this.duration) % 1;
    this.curve.getPoint(this.t, this._pos);
    this.lookCurve.getPoint(this.t, this._target);
    // Ease the look target (not the rotation): spreads out fast turns, horizon stays level.
    this._look.lerp(this._target, 1 - Math.exp(-dt / 0.45));
    this._m.lookAt(this._pos, this._look, UP);
    this._q.setFromRotationMatrix(this._m);

    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / 1.5);
      const k = THREE.MathUtils.smootherstep(this.blend, 0, 1);
      this.camera.position.lerpVectors(this._fromPos, this._pos, k);
      this.camera.quaternion.slerpQuaternions(this._fromQuat, this._q, k);
    } else {
      this.camera.position.copy(this._pos);
      this.camera.quaternion.copy(this._q);
    }
  }
}
