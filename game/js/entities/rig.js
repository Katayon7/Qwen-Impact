// ============================================================
// RIG — hierarchical bone rig built from primitives. Chosen over
// SkinnedMesh for browser robustness + zero-asset workflow: each
// "bone" is an Object3D pivot; meshes hang off pivots so standard
// FK animation (curves authored below) gives fully articulated,
// customizable characters. Spring bones = procedural secondary
// motion (RDR2 lesson).
// A stickman-with-cloth lead per brief: capsule limbs, cloth cape,
// tool in hand — customization slots are just pivot swaps.
// ============================================================
class Rig {
  constructor(opts = {}) {
    this.root = new THREE.Group();
    this.bones = {};
    this.springs = [];
    this._matCache = {};
    this.opts = opts;
  }

  mat(hex, kind = 'lambert') {
    const key = hex + kind;
    if (!this._matCache[key]) {
      this._matCache[key] = kind === 'basic'
        ? new THREE.MeshBasicMaterial({ color: hex })
        : new THREE.MeshLambertMaterial({ color: hex });
    }
    return this._matCache[key];
  }

  // create a named pivot bone parented to another (or root)
  bone(name, parentName, x = 0, y = 0, z = 0) {
    const b = new THREE.Group();
    b.position.set(x, y, z);
    const p = parentName ? this.bones[parentName] : this.root;
    p.add(b);
    this.bones[name] = b;
    return b;
  }

  mesh(geo, hex, boneName, pos = [0, 0, 0], rot = [0, 0, 0], shadow = true) {
    const m = new THREE.Mesh(geo, this.mat(hex));
    m.position.set(...pos); m.rotation.set(...rot);
    m.castShadow = shadow; m.receiveShadow = false;
    this.bones[boneName].add(m);
    return m;
  }

  // spring-driven bone (cape hem, ponytail, horse tail, antenna...)
  springBone(name, parentName, axis, stiffness = 70, damping = 9, length = 1) {
    const b = this.bone(name, parentName);
    const s = { bone: b, axis, spring: new Spring(stiffness, damping), length, rest: 0 };
    this.springs.push(s);
    return b;
  }

  updateSprings(dt, accelLocal /*{x,z} world accel projected*/, wind = { x: 0, z: 0 }, gust = 0) {
    for (const s of this.springs) {
      // target angle from acceleration opposing motion + wind push
      let target = 0;
      if (s.axis === 'x') target = MATH.clamp(-accelLocal.z * 0.045 + wind.x * 0.12 * (0.4 + gust), -0.7, 0.7);
      if (s.axis === 'z') target = MATH.clamp(accelLocal.x * 0.045 + wind.z * 0.12 * (0.4 + gust), -0.7, 0.7);
      const v = s.spring.update(target, dt);
      s.bone.rotation[s.axis] = v;
      s.bone.rotation[s.axis === 'x' ? 'z' : 'x'] = 0;
    }
  }

  // reset pose helper for state transitions
  setPose(fn) { fn(this.bones); }
}
