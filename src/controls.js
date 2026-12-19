import * as THREE from 'three';

// Free-fly camera: pointer-lock mouse look + WASD, with smoothed velocity so
// camera moves look good on video.
export class FlyControls {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.baseSpeed = 60; // units per second
    this.fastMultiplier = 6; // Shift
    this.lookSensitivity = 0.0022;
    this.smoothing = 6; // higher = snappier

    this.keys = new Set();
    this.velocity = new THREE.Vector3();
    this.euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.euler.setFromQuaternion(camera.quaternion);
    this.locked = false;
    this.enabled = true; // false while the auto fly-through drives the camera
    this.onLockChange = null;

    this._tmp = new THREE.Vector3();
    this._target = new THREE.Vector3();

    dom.addEventListener('click', () => {
      // Some browsers return a promise that rejects (e.g. embedded views): ignore that.
      if (!this.locked) dom.requestPointerLock()?.catch?.(() => {});
    });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === dom;
      if (!this.locked) this.keys.clear();
      this.onLockChange?.(this.locked);
    });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked || !this.enabled) return;
      this.euler.y -= e.movementX * this.lookSensitivity;
      this.euler.x -= e.movementY * this.lookSensitivity;
      const limit = Math.PI / 2 - 0.01;
      this.euler.x = Math.max(-limit, Math.min(limit, this.euler.x));
      this.camera.quaternion.setFromEuler(this.euler);
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') e.preventDefault();
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  setPose(position, yaw, pitch) {
    this.camera.position.copy(position);
    this.euler.set(pitch, yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(this.euler);
    this.velocity.set(0, 0, 0);
  }

  /** Take over from wherever the camera is now (e.g. after the fly-through). */
  syncFromCamera() {
    this.euler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.euler.z = 0;
    this.camera.quaternion.setFromEuler(this.euler);
    this.velocity.set(0, 0, 0);
  }

  update(dt) {
    if (!this.enabled) return;
    const k = this.keys;
    const input = this._tmp.set(0, 0, 0);
    if (k.has('KeyW')) input.z -= 1;
    if (k.has('KeyS')) input.z += 1;
    if (k.has('KeyA')) input.x -= 1;
    if (k.has('KeyD')) input.x += 1;

    // Move where the camera looks (true fly mode)...
    input.applyQuaternion(this.camera.quaternion);
    // ...plus world-space up/down.
    if (k.has('KeyE') || k.has('Space')) input.y += 1;
    if (k.has('KeyQ')) input.y -= 1;

    const fast = k.has('ShiftLeft') || k.has('ShiftRight');
    const speed = this.baseSpeed * (fast ? this.fastMultiplier : 1);
    if (input.lengthSq() > 0) input.normalize().multiplyScalar(speed);

    this._target.copy(input);
    this.velocity.lerp(this._target, 1 - Math.exp(-this.smoothing * dt));
    this.camera.position.addScaledVector(this.velocity, dt);
    if (this.camera.position.y < 1.7) this.camera.position.y = 1.7; // stay above the street
  }
}
