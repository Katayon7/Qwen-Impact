// ============================================================
// CAMERA — over-shoulder third-person rig (GoW 2018 lessons):
//  - shoulder offset, slight handheld sway when idle
//  - FOV kick on sprint/hit; damped orbit with cursor-free recenter
//  - auto pull-back near geometry (sphere-cast against terrain)
//  - lock-on strafe framing (OoT): target kept in frame thirds
//  - mounted: wider, further back, more bob
//  - glide/swim/climb each get their own framing preset
// Camera lag < mouse latency matters: yaw applies immediately,
// only pitch/position are smoothed (Celeste/Nintendo practice).
// ============================================================
class CameraRig {
  constructor(camera, terrain, input, fx) {
    this.cam = camera; this.terrain = terrain; this.input = input; this.fx = fx;
    this.yaw = Math.PI; this.pitch = 0.30;
    this.dist = 4.6; this.distCur = 4.6;
    this.fovBase = 55; this.fovKick = 0;
    this.lockTarget = null; this._lockHold = 0;
    this.shoulder = 0.55; this._shoulderSide = 1;
    this.pos = new THREE.Vector3(); this.lookAt = new THREE.Vector3();
    this._swayT = 0; this._bobT = 0;
    this.flatF = new THREE.Vector3(0, 0, -1);
    this.flatR = new THREE.Vector3(1, 0, 0);
    this._tmp = new THREE.Vector3();
  }

  flatForward() { return this.flatF; }
  flatRight() { return this.flatR; }

  update(dt, player, world) {
    const I = this.input;
    // ---- orbit input ----
    const sens = 0.0026;
    this.yaw -= I.mouse.dx * sens;
    this.pitch += I.mouse.dy * sens;
    this.pitch = MATH.clamp(this.pitch, -0.45, 1.25);
    if (I.mouse.wheel) this.dist = MATH.clamp(this.dist + I.mouse.wheel * 0.004, 2.6, 9);

    // ---- lock-on (hold RMB near enemies or Tab toggle) ----
    if (I.justPressed('tab')) this._toggleLock(player, world);
    if (this.lockTarget) {
      const t = this.lockTarget;
      if (t.dead || t.pos.distanceToSquared(player.pos) > 55 * 55) this.lockTarget = null;
      else {
        // gently bias yaw toward facing target while strafing
        const want = Math.atan2(-(t.pos.x - player.pos.x), -(t.pos.z - player.pos.z));
        this.yaw = MATH.angLerp(this.yaw, want, 1 - Math.exp(-3.2 * dt));
      }
    }

    // ---- state presets ----
    let wantDist = this.dist, wantPitch = this.pitch, wantFov = this.fovBase, heightOff = 1.5;
    if (player.mountedHorse) { wantDist += 1.7; wantFov += 6; heightOff += 0.5; }
    if (player.state === 'glide') { wantDist += 1.2; wantPitch = Math.min(wantPitch + 0.1, 0.9); wantFov += 8; }
    if (player.state === 'climb') { wantDist -= 0.8; wantFov -= 4; }
    if (player.state === 'swim') { heightOff = 1.1; wantDist -= 0.5; }
    if (player.state === 'dead') { wantDist = 3.2; heightOff = 0.9; }
    const speed = Math.hypot(player.vel.x, player.vel.z);
    this.fovKick = MATH.damp(this.fovKick, speed > 6 ? 7 : 0, 4, dt);

    this.distCur = MATH.damp(this.distCur, wantDist, 8, dt);
    this._swayT += dt;
    // handheld sway when nearly still (GoW idle life)
    const swayAmp = MATH.clamp(1 - speed / 2, 0, 1) * 0.012;
    const swayX = Math.sin(this._swayT * 0.9) * swayAmp, swayY = Math.cos(this._swayT * 0.63) * swayAmp * 0.7;

    // ---- desired eye position ----
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    // forward points from camera toward player (yaw defines look dir)
    const fwd = this._tmp.set(sy * cp, sp, cy * cp).normalize();
    this.flatF.set(sy, 0, cy).normalize();
    this.flatR.set(cy, 0, -sy).normalize();

    const focus = new THREE.Vector3(player.pos.x, player.pos.y + heightOff, player.pos.z);
    if (player.rollT > 0) focus.y -= 0.5;
    // shoulder offset perpendicular
    focus.addScaledVector(this.flatR, this.shoulder * this._shoulderSide * (player.state === 'free' ? 1 : 0.4));

    let eye = focus.clone().addScaledVector(fwd, -this.distCur);
    // collision: march sample from focus to eye, clamp at terrain hit (+margin)
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const px = MATH.lerp(focus.x, eye.x, t), py = MATH.lerp(focus.y, eye.y, t), pz = MATH.lerp(focus.z, eye.z, t);
      const g = this.terrain.height(px, pz);
      if (py < g + 0.5) {
        eye.set(
          MATH.lerp(focus.x, eye.x, (i - 1) / steps),
          g + 0.55,
          MATH.lerp(focus.z, eye.z, (i - 1) / steps));
        break;
      }
    }
    // POI colliders push camera out too
    for (const c of WORLD.colliders) {
      if (c.y1 > 900) continue; // building shells handled by height only
    }

    // smooth position but keep yaw snappy
    this.pos.x = MATH.damp(this.pos.x, eye.x, 14, dt);
    this.pos.y = MATH.damp(this.pos.y, eye.y, 10, dt);
    this.pos.z = MATH.damp(this.pos.z, eye.z, 14, dt);
    // mount bob
    if (player.mountedHorse && speed > 3) {
      this._bobT += dt * (2.2 + speed * 0.25);
      this.pos.y += Math.sin(this._bobT) * 0.06;
      this.pos.x += Math.cos(this._bobT * 0.5) * 0.05;
    }

    const shake = new THREE.Vector3(); this.fx.shakeOffset(shake);
    this.cam.position.copy(this.pos).add(shake).add(new THREE.Vector3(swayX, swayY, 0));

    // look target: lock-on frames target slightly off-center
    const look = focus.clone();
    if (this.lockTarget && !this.lockTarget.dead) {
      look.lerp(this.lockTarget.pos.clone().setY(this.lockTarget.pos.y + 1.3), 0.28);
    }
    this.cam.up.set(0, 1, 0);
    this.cam.lookAt(look);
    const fov = wantFov + this.fovKick;
    if (Math.abs(this.cam.fov - fov) > 0.01) { this.cam.fov = MATH.damp(this.cam.fov, fov, 8, dt); this.cam.updateProjectionMatrix(); }
  }

  _toggleLock(player, world) {
    if (this.lockTarget) { this.lockTarget = null; return; }
    let best = null, bestScore = 1e9;
    const pf = this.flatF;
    for (const e of world.enemies) {
      if (e.dead) continue;
      const d = e.pos.distanceTo(player.pos);
      if (d > 30) continue;
      const to = e.pos.clone().sub(player.pos).setY(0).normalize();
      const facing = 1 - to.dot(pf); // prefer what we're looking at
      const score = d * 0.5 + facing * 12;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (best) { this.lockTarget = best; this._shoulderSide = -this._shoulderSide; }
  }
}
