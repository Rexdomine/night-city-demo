import * as THREE from 'three';
import { UNIT_BOX, towerGeometry, ROOF_KITS, FLOOR_HEIGHT } from './parts.js';

// Distances (world units, camera -> object pivot).
export const LOD_DIST = {
  middle: 220, // building switches from detailed -> textured box
  far: 650, // whole chunk switches to one merged mesh (measured from chunk centre)
  hysteresis: 0.1, // 10% band so objects don't flicker at the boundary
};

// Press L: when disabled, every level is forced to full detail.
export const LOD_STATE = { enabled: true };

function forceLevel(lod, index) {
  const levels = lod.levels;
  for (let i = 0; i < levels.length; i++) levels[i].object.visible = i === index;
  lod._currentLevel = index;
}

function staticMesh(geometry, material, x, y, z, sx, sy, sz) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  return m;
}

// One building:
//   level 0 (near)   - tower with a ledge per floor + rooftop kit (2 draw calls)
//   level 1 (middle) - plain box with the window texture (1 draw call)
// The near meshes are created only while the building is actually near.
export class BuildingLOD extends THREE.LOD {
  constructor(b, mats) {
    super();
    this.b = b;
    this.mats = mats;
    this.position.set(b.x, 0, b.z);
    this.matrixAutoUpdate = false;
    this.updateMatrix();

    this.near = new THREE.Group();
    this.near.matrixAutoUpdate = false;
    this.addLevel(this.near, 0);
    this.addLevel(
      staticMesh(UNIT_BOX, mats.middle[b.variant], 0, 0, 0, b.w, b.h, b.d),
      LOD_DIST.middle,
      LOD_DIST.hysteresis
    );
  }

  update(camera) {
    if (LOD_STATE.enabled) super.update(camera);
    else forceLevel(this, 0);

    const wantNear = this._currentLevel === 0;
    const hasNear = this.near.children.length > 0;
    if (wantNear && !hasNear) this.buildNear();
    else if (!wantNear && hasNear) this.near.clear(); // geometry is shared: nothing to dispose
  }

  buildNear() {
    const { b, mats } = this;
    const floors = Math.round(b.h / FLOOR_HEIGHT);
    const mat = mats.near[b.variant];
    this.near.add(staticMesh(towerGeometry(floors), mat, 0, 0, 0, b.w, b.h, b.d));
    this.near.add(staticMesh(ROOF_KITS[b.roof], mat, 0, b.h, 0, b.w, 1, b.d));
    this.near.updateMatrixWorld(true);
  }
}

// One chunk:
//   level 0 - the chunk's BuildingLODs (created only while the chunk is close)
//   level 1 - the whole chunk merged into one mesh (1 draw call)
export class ChunkLOD extends THREE.LOD {
  constructor(list, mats, center, farMesh) {
    super();
    this.list = list;
    this.mats = mats;
    this.position.copy(center);
    this.buildingLods = null;

    this.near = new THREE.Group(); // buildings use world coordinates
    this.near.position.set(-center.x, 0, -center.z);
    this.addLevel(this.near, 0);
    this.addLevel(farMesh, LOD_DIST.far, LOD_DIST.hysteresis);

    this.traverse((o) => {
      o.matrixAutoUpdate = false;
      o.updateMatrix();
    });
    this.updateMatrixWorld(true);
  }

  update(camera) {
    if (LOD_STATE.enabled) super.update(camera);
    else forceLevel(this, 0);

    if (this._currentLevel === 0 && !this.buildingLods) {
      this.buildingLods = this.list.map((b) => {
        const bl = new BuildingLOD(b, this.mats);
        this.near.add(bl);
        return bl;
      });
      this.near.updateMatrixWorld(true);
    } else if (this._currentLevel === 1 && this.buildingLods) {
      this.near.clear(); // shared geometry/materials: nothing to dispose here
      this.buildingLods = null;
    }
  }
}
