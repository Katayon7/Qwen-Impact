// ============================================================
// PLAYER — the game-feel core. Celeste-tuned jump (coyote/buffer/
// variable height), BotW climb+stamina+glide, Sekiro parry,
// combo attack chain with hitboxes driven from pose timing.
// Physics: capsule vs analytic terrain + cylinder colliders.
// ============================================================
class Player {
  constructor(scene, terrain, cameraRig, input, emitter, fx) {
    this.scene = scene; this.terrain = terrain; this.input = input;
    this.emitter = emitter; this.fx = fx; this.camRig = cameraRig;

    this.rig = buildHeroRig();
    scene.add(this.rig.root);
    this.mixer = new AnimMixer(this.rig);

    // physics state
    this.pos = new THREE.Vector3(-40, 0, 95); // spawn on south beach facing village
    this.vel = new THREE.Vector3();
    this.radius = 0.32; this.height = 1.8;
    this.facing = Math.PI; // toward -z/village
    this.grounded = false; this.coyote = 0; this.jumpBuffer = 0;
    this.state = 'free';   // free | climb | glide | swim | mounted | dead | interact
    this.stamina = 100; this.maxStamina = 100;
    this.hearts = 3; this.maxHearts = 3; this.invuln = 0;
    this.abilities = { updraft: false };
    this.lastGroundY = 0;
    this.fallStartY = 0;
    this.pushTarget = null;

    // combat state
    this.attackChain = 0; this.attackTimer = 0; this.comboWindow = 0;
    this.hasHitThisSwing = false;
    this.parryWindow = 0; this.parryCooldown = 0;
    this.rollT = 0; this.rollDir = new THREE.Vector3();
    this.mountedHorse = null;

    // smoothing refs for anim params
    this._speedSm = 0; this._prevVel = new THREE.Vector3();
    this.accelVec = new THREE.Vector3();

    this.SPEEDS = { walk: 2.6, run: 5.2, sprint: 7.6, swim: 2.2, climb: 1.6, mount: 10.5 };
  }

  get eyePos() { return this.pos.clone().setY(this.pos.y + 1.55); }

  // ---------- main update ----------
  update(dt, world) {
    if (hitStop > 0) return; // global hit-stop freezes gameplay sim only
    const I = this.input, T = this.terrain;
    this.invuln = Math.max(0, this.invuln - dt);
    this.parryWindow = Math.max(0, this.parryWindow - dt);
    this.parryCooldown = Math.max(0, this.parryCooldown - dt);
    this.comboWindow = Math.max(0, this.comboWindow - dt);
    this.coyote = Math.max(0, this.coyote - dt);
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);

    if (this.state === 'dead') { this.mixer.update(dt, { speed: 0 }); this._syncRig(); return; }

    // wish direction in camera space
    let wish = new THREE.Vector3();
    const mv = I.moveVec; // {x,y} normalized
    if (mv.len > 0.15) {
      const fwd = this.camRig.flatForward(), right = this.camRig.flatRight();
      wish.addScaledVector(fwd, mv.y).addScaledVector(right, mv.x).normalize().multiplyScalar(mv.len);
    }

    switch (this.state) {
      case 'climb': this._updateClimb(dt, wish, world); break;
      case 'glide': this._updateGlide(dt, wish, world); break;
      case 'swim': this._updateSwim(dt, wish, world); break;
      default: this._updateGround(dt, wish, world);
    }

    // stamina regen when not spent
    if (this.state !== 'climb' && !this._sprinting)
      this.stamina = Math.min(this.maxStamina, this.stamina + dt * 22);

    this._applyCollisions();
    this._syncRig();

    // animation state selection
    const speed = Math.hypot(this.vel.x, this.vel.z);
    this._speedSm = MATH.damp(this._speedSm, speed, 10, dt);
    let anim = 'idle';
    if (this.state === 'climb') anim = 'climb';
    else if (this.state === 'glide') anim = 'glide';
    else if (this.state === 'swim') anim = 'swim';
    else if (this.mountedHorse) anim = 'mount';
    else if (!this.grounded) anim = this.vel.y > 1 ? 'jumpApex' : 'fall';
    else if (speed > 6.4) anim = 'sprint';
    else if (speed > 1.2) anim = speed > 3.4 ? 'run' : 'walk';
    if (this.pushTarget) anim = 'push';
    this.mixer.play(anim, { blendRate: 10 });
    this.mixer.update(dt, { speed: this._speedSm / this.SPEEDS.run, climbSpeed: this._climbMove || 0 });
    // secondary motion springs
    const accel = this.vel.clone().sub(this._prevVel).divideScalar(Math.max(dt, 1e-4));
    this._prevVel.copy(this.vel);
    this.accelVec.lerp(accel, 0.35);
    const wind = FX.windAt(this.pos);
    const localAcc = { x: accel.x, z: accel.z };
    this.rig.updateSprings(dt, localAcc, wind, FX.gust.value);
    // glider visibility
    this.rig.glider.visible = this.state === 'glide';
    // sword sheath-ish: hide during climb/swim
    this.rig.sword.visible = !(this.state === 'climb' || this.state === 'swim');

    // footstep events
    if (this.grounded && this._speedSm > 1.2) {
      this._stepPhase = (this._stepPhase || 0) + dt * (this._speedSm / 1.1);
      if (this._stepPhase >= 1) {
        this._stepPhase -= 1;
        const surface = T.inRiver(this.pos.x, this.pos.z) ? 'water' : T.biome(this.pos.x, this.pos.z);
        this.emitter.emit('footstep', { pos: this.pos.clone(), surface, speed: this._speedSm });
      }
    }
  }

  // ---------- ground locomotion ----------
  _updateGround(dt, wish, world) {
    const I = this.input, T = this.terrain;
    const wantSprint = I.down('shift') && wish.len > 0.1 && this.stamina > 1 && !this.mountedHorse;
    this._sprinting = wantSprint;
    const maxSpeed = this.mountedHorse ? this.SPEEDS.mount : wantSprint ? this.SPEEDS.sprint : this.SPEEDS.run;
    if (wantSprint) this.stamina = Math.max(0, this.stamina - dt * 12);

    // acceleration model (Celeste snappy ramp ~0.15s): damp toward wish*max
    const targetV = wish.clone().multiplyScalar(maxSpeed);
    const lambda = wish.len > 0.1 ? (this.grounded ? 14 : 4) : (this.grounded ? 12 : 1.5);
    this.vel.x = MATH.damp(this.vel.x, targetV.x, lambda, dt);
    this.vel.z = MATH.damp(this.vel.z, targetV.z, lambda, dt);

    // gravity
    this.vel.y -= 22 * dt;
    if (this.vel.y < -40) this.vel.y = -40;

    // jump: buffer + coyote + variable height
    if (I.justPressed('space')) this.jumpBuffer = 0.15;
    if (this.jumpBuffer > 0 && (this.grounded || this.coyote > 0)) {
      this.jumpBuffer = 0; this.coyote = 0;
      this.vel.y = 8.2;
      this.grounded = false;
      this.emitter.emit('jumped', { pos: this.pos.clone() });
    }
    if (!I.down('space') && this.vel.y > 3.4) this.vel.y = MATH.damp(this.vel.y, 3.4, 12, dt); // variable height cut

    // integrate
    this.pos.addScaledVector(this.vel, dt);

    // terrain contact
    const g = T.height(this.pos.x, this.pos.z);
    const waterD = T.waterDepth(this.pos.x, this.pos.z);
    // bridge deck platform check
    let floor = g;
    const br = world.pois.built.bridge;
    if (br && Math.abs(this.pos.x - br.x) < 6.2 && Math.abs(this.pos.z - br.z) < 1.4) floor = Math.max(floor, br.y);
    if (this.pos.y <= floor + 0.02 && this.vel.y <= 0) {
      const fallDist = this.fallStartY - floor;
      this.pos.y = floor;
      if (!this.grounded) this._onLand(fallDist, floor);
      this.grounded = true; this.coyote = 0.1; this.vel.y = 0;
      this.lastGroundY = floor;
      // enter water?
      if (waterD > 0.6) this._enterWater();
      // start climb on steep slope while pressing forward
      const slope = T.slopeAt(this.pos.x, this.pos.z);
      if (slope > 0.42 && wish.len > 0.4 && this.stamina > 4 && !this.mountedHorse) this._enterClimb();
    } else {
      if (this.grounded) { this.grounded = false; this.coyote = 0.1; }
      if (this.pos.y < floor) this.pos.y = floor; // pushed into hill: slide up
      if (waterD > 0.9 && this.pos.y < T.seaLevel + 0.4) this._enterWater();
      if (this.vel.y < -1 && this.pos.y > floor + 0.3) this.fallStartY = Math.max(this.fallStartY, this.pos.y);
    }
    if (this.grounded) this.fallStartY = this.pos.y;

    // glide: hold jump in air after fall threshold OR anytime airborne w/ skill feel (BotW: press jump mid-air)
    if (I.justPressed('space') && !this.grounded && this.vel.y < 2 && this.pos.y > T.height(this.pos.x, this.pos.z) + 8) {
      this._enterGlide();
    }

    // roll (dodge): Ctrl/G
    if (I.justPressed('g') && this.grounded && this.rollT <= 0 && this.stamina > 12) {
      this.stamina -= 12;
      this.rollT = 0.55;
      const d = wish.len > 0.1 ? wish.clone() : new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.facing);
      this.rollDir.copy(d).normalize();
      this.invuln = Math.max(this.invuln, 0.35);
      this.emitter.emit('rolled', { pos: this.pos.clone(), dir: this.rollDir.clone() });
    }
    if (this.rollT > 0) {
      this.rollT -= dt;
      const p = 1 - this.rollT / 0.55;
      const burst = 11 * Math.exp(-p * 2.6);
      this.vel.x += this.rollDir.x * burst * dt * 6;
      this.vel.z += this.rollDir.z * burst * dt * 6;
      this.rig.root.rotation.x = Math.sin(p * Math.PI) * -Math.PI * 2; // forward roll spin
    } else this.rig.root.rotation.x = MATH.damp(this.rig.root.rotation.x, 0, 14, dt);

    // attacks
    if (I.justPressed('mouse0')) this._tryAttack();
    if (I.justPressed('mouse2') && this.parryCooldown <= 0) this._tryParry();

    // face movement direction (smooth, like GoW strafe when locked)
    if (wish.len > 0.1 && !this.camRig.lockTarget) {
      const want = Math.atan2(wish.x, wish.z);
      this.facing = MATH.angLerp(this.facing, want, 1 - Math.exp(-12 * dt));
    } else if (this.camRig.lockTarget) {
      const t = this.camRig.lockTarget;
      this.facing = MATH.angLerp(this.facing, Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z), 1 - Math.exp(-14 * dt));
    }

    // interact
    if (I.justPressed('e')) this.emitter.emit('interactAttempt', { pos: this.pos.clone() });

    // mount/dismount
    if (I.justPressed('f')) this.emitter.emit('mountAttempt', { pos: this.pos.clone() });
  }

  // ---------- climbing (BotW) ----------
  _enterClimb() {
    this.state = 'climb'; this.vel.set(0, 0, 0);
    this._climbAnchor = this.pos.clone();
    this.emitter.emit('climbStart', {});
  }
  _updateClimb(dt, wish, world) {
    const I = this.input, T = this.terrain;
    // stick to wall: find surface point ahead
    const fwd = new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
    if (wish.len > 0.1) {
      const want = Math.atan2(wish.x, wish.z);
      this.facing = MATH.angLerp(this.facing, want, 1 - Math.exp(-8 * dt));
    }
    // move along wall plane: up by input y-projection onto wall-up, lateral = cross
    const n = T.normal(this.pos.x + fwd.x * 0.4, this.pos.z + fwd.z * 0.4, new THREE.Vector3());
    const wallUp = new THREE.Vector3(0, 1, 0);
    const lateral = new THREE.Vector3().crossVectors(n, wallUp).normalize();
    let moveUp = wish.dot(wallUp) * (I.down('space') ? 0 : 1);
    // jump off wall
    if (I.justPressed('space')) {
      this.state = 'free';
      this.vel.copy(n).multiplyScalar(6.5); this.vel.y = 6.8;
      this.coyote = 0.12;
      this.emitter.emit('wallJump', { pos: this.pos.clone() });
      return;
    }
    // stamina drain
    const moving = Math.abs(moveUp) + Math.abs(wish.dot(lateral));
    this._climbMove = moving;
    this.stamina -= dt * (moving > 0.1 ? 14 : 5);
    if (T.weather && T.weather.rain > 0.5) this.stamina -= dt * 6; // rain slippery (BotW)
    if (this.stamina <= 0) { this.stamina = 0; this.state = 'free'; this.emitter.emit('climbFail', {}); return; }
    // apply velocity along wall
    const v = new THREE.Vector3()
      .addScaledVector(wallUp, moveUp * this.SPEEDS.climb)
      .addScaledVector(lateral, wish.dot(lateral) * this.SPEEDS.climb);
    // slight outward push so we don't tunnel
    this.pos.addScaledVector(v, dt);
    this.pos.addScaledVector(n, -dt * 0.5);
    // keep glued at correct radius from surface
    const surfY = T.height(this.pos.x, this.pos.z);
    const slope = T.slopeAt(this.pos.x, this.pos.z);
    if (slope < 0.3) { // topped out or wall ended
      if (v.y > 0 || this.pos.y > surfY + 0.2) {
        this.state = 'free';
        this.pos.y = Math.max(this.pos.y, surfY);
        this.vel.y = 2.5; this.coyote = 0.1;
        this.emitter.emit('climbTop', { pos: this.pos.clone() });
        return;
      }
    }
    if (this.pos.y < surfY + 0.05) this.pos.y = surfY + 0.05;
    // handhold particles occasionally
    if (moving > 0.1 && Math.random() < dt * 6) this.emitter.emit('handhold', { pos: this.pos.clone().setY(this.pos.y + 1.4) });
  }

  // ---------- gliding ----------
  _enterGlide() {
    this.state = 'glide';
    this.emitter.emit('glideStart', { pos: this.pos.clone() });
  }
  _updateGlide(dt, wish, world) {
    const I = this.input, T = this.terrain;
    // vertical: damp fall to gentle descent (BotW curve)
    const targetVy = this.abilities.updraft && I.down('shift') ? 2.5 : -3.4;
    this.vel.y = MATH.damp(this.vel.y, targetVy, 3.5, dt);
    // horizontal: accelerate toward wish, capped; wind pushes you (functional!)
    const wind = FX.windAt(this.pos);
    const tgt = wish.clone().multiplyScalar(this.abilities.updraft && I.down('shift') ? 11 : 7.5);
    this.vel.x = MATH.damp(this.vel.x, tgt.x + wind.x * 2.2, 2.2, dt);
    this.vel.z = MATH.damp(this.vel.z, tgt.z + wind.z * 2.2, 2.2, dt);
    this.pos.addScaledVector(this.vel, dt);
    if (wish.len > 0.1) this.facing = MATH.angLerp(this.facing, Math.atan2(this.vel.x, this.vel.z), 1 - Math.exp(-6 * dt));
    // release
    if (I.justPressed('space') || I.down('shift') && false) { /* toggle handled below */ }
    if (I.justReleased('space')) { /* keep gliding until land or re-press per BotW */ }
    if (I.pressedCount && I.pressedCount('space') % 2 === 0 && I.spaceToggle) {
      // simplified: double tap exits
    }
    if (I.justPressed('keyq')) this.state = 'free';
    const g = T.height(this.pos.x, this.pos.z);
    const waterD = T.waterDepth(this.pos.x, this.pos.z);
    if (this.pos.y <= g + 0.1 || (waterD > 0.5 && this.pos.y <= T.seaLevel)) {
      this.state = 'free'; this.vel.y = 0; this.pos.y = Math.max(g, T.seaLevel);
      this.grounded = true; this.fallStartY = this.pos.y;
      this.emitter.emit('glideEnd', { pos: this.pos.clone() });
      if (waterD > 0.5) this._enterWater();
    }
    // canopy trail
    if (Math.random() < dt * 10) this.emitter.emit('glideTrail', { pos: this.pos.clone(), vel: this.vel.clone() });
  }

  // ---------- swimming ----------
  _enterWater() {
    if (this.state === 'glide') this.emitter.emit('splash', { pos: this.pos.clone(), big: true });
    else this.emitter.emit('splash', { pos: this.pos.clone(), big: false });
    this.state = 'swim';
    this.vel.multiplyScalar(0.4);
  }
  _updateSwim(dt, wish, world) {
    const I = this.input, T = this.terrain;
    this.vel.y = MATH.damp(this.vel.y, 0.4, 4, dt); // float at surface
    const tgt = wish.clone().multiplyScalar(this.SPEEDS.swim);
    this.vel.x = MATH.damp(this.vel.x, tgt.x, 5, dt);
    this.vel.z = MATH.damp(this.vel.z, tgt.z, 5, dt);
    this.pos.addScaledVector(this.vel, dt);
    // stay buoyant near surface
    const targetY = T.seaLevel - 0.35 + Math.sin(performance.now() * 0.002) * 0.08;
    this.pos.y = MATH.damp(this.pos.y, targetY, 6, dt);
    if (wish.len > 0.1) this.facing = MATH.angLerp(this.facing, Math.atan2(wish.x, wish.z), 1 - Math.exp(-8 * dt));
    // shallow exit
    if (T.waterDepth(this.pos.x, this.pos.z) < 0.45) {
      this.state = 'free'; this.grounded = false;
      const g = T.height(this.pos.x, this.pos.z);
      this.pos.y = Math.max(this.pos.y, g); this.vel.y = 2.5;
    }
    // dive
    if (I.down('c')) { this.pos.y -= dt * 2; this.stamina -= dt * 8; if (this.stamina <= 0) this._damage(1, 'drown'); }
    else this.stamina = Math.min(this.maxStamina, this.stamina + dt * 10);
    if (Math.random() < dt * 8) this.emitter.emit('swimRipple', { pos: this.pos.clone().setY(T.seaLevel) });
  }

  // ---------- landing ----------
  _onLand(fallDist, floorY) {
    if (fallDist > 4) {
      const dmg = fallDist > 26 ? Math.floor((fallDist - 26) / 6) + 1 : 0;
      this.emitter.emit('landed', { pos: this.pos.clone(), strength: MATH.clamp(fallDist / 14, 0, 1.4) });
      if (fallDist > 6) this.mixer.trigger('landCrouch', 0.28);
      if (dmg > 0) this._damage(dmg, 'fall');
    } else {
      this.emitter.emit('landed', { pos: this.pos.clone(), strength: 0.12 });
    }
    this.fallStartY = floorY;
  }

  // ---------- combat ----------
  _tryAttack() {
    if (this.attackTimer > 0.05) return; // allow cancel into next only late in swing
    if (this.attackChain >= 3 || this.mountedHorse) { this.attackChain = 0; }
    this.attackChain++;
    const names = ['attack1', 'attack2', 'attack3'];
    const dur = [0.42, 0.4, 0.6][this.attackChain - 1];
    this.attackTimer = dur;
    this.hasHitThisSwing = false;
    this._swingActiveFrom = dur * 0.3; this._swingActiveTo = dur * 0.75;
    this.stamina = Math.max(0, this.stamina - 6);
    this.emitter.emit('swing', { pos: this.eyePos.clone(), dir: new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing)), chain: this.attackChain });
    this.mixer.trigger(names[this.attackChain - 1], dur, null);
    if (this.attackChain >= 3) this.attackChain = 0;
    this.comboWindow = dur + 0.35;
  }
  _tryParry() {
    this.parryWindow = 0.18; this.parryCooldown = 0.5;
    this.mixer.trigger('perfect', 0.3);
    this.emitter.emit('parryTry', { pos: this.pos.clone() });
  }

  damage(amount, cause, fromPos) {
    if (this.invuln > 0 || this.state === 'dead') return false;
    // parry is checked by enemies before calling damage; roll i-frames too
    this._damage(amount, cause, fromPos);
    return true;
  }
  _damage(amount, cause, fromPos) {
    if (this.invuln > 0) return;
    this.hearts -= amount;
    this.invuln = 1.1;
    this.emitter.emit('playerHurt', { hearts: this.hearts, cause, pos: this.pos.clone(), from: fromPos });
    this.mixer.trigger('hurt', 0.4);
    if (fromPos) {
      const kb = this.pos.clone().sub(fromPos).setY(0).normalize().multiplyScalar(4);
      this.vel.x += kb.x; this.vel.z += kb.z; this.vel.y = Math.max(this.vel.y, 3);
    }
    if (this.hearts <= 0) this.die();
  }

  die() {
    this.state = 'dead'; this.hearts = 0;
    this.emitter.emit('playerDied', {});
    this.mixer.oneShot = null;
    this.mixer.play('death', { blendRate: 4 });
    this.deathT = 0;
  }

  respawn() {
    const s = WORLD.lastShrinePos || new THREE.Vector3(-40, 0, 95);
    this.pos.copy(s); this.pos.y = Math.max(this.terrain.height(s.x, s.z), this.terrain.seaLevel) + 0.2;
    this.vel.set(0, 0, 0);
    this.hearts = this.maxHearts; this.stamina = this.maxStamina;
    this.state = 'free'; this.invuln = 1.5;
    this.mixer.play('idle', { force: true });
    this.emitter.emit('respawn', {});
  }

  addHeart() { this.maxHearts++; this.hearts = this.maxHearts; }

  heal(n) { this.hearts = Math.min(this.maxHearts, this.hearts + n); }

  // ---------- collisions & rig sync ----------
  _applyCollisions() {
    const T = this.terrain;
    const cols = WORLD.colliders;
    for (const c of cols) {
      const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
      const d = Math.hypot(dx, dz);
      const minD = c.r + this.radius;
      if (d < minD && d > 1e-4 && this.pos.y < c.y1 && this.pos.y + this.height > c.y0) {
        const push = (minD - d);
        this.pos.x += dx / d * push; this.pos.z += dz / d * push;
        // kill inward velocity
        const nx = dx / d, nz = dz / d;
        const vn = this.vel.x * nx + this.vel.z * nz;
        if (vn < 0) { this.vel.x -= vn * nx; this.vel.z -= vn * nz; }
      }
    }
    // world bounds: storm wall warning handled by director; clamp hard
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > 235) { const s = 235 / r; this.pos.x *= s; this.pos.z *= s; }
  }

  _syncRig() {
    const root = this.rig.root;
    root.position.copy(this.pos);
    // lean into movement accel (RDR2 weight feel)
    const lean = MATH.clamp(-this.accelVec.z * 0.012, -0.22, 0.22);
    const tilt = MATH.clamp(this.accelVec.x * 0.012, -0.18, 0.18);
    root.rotation.y = this.facing;
    if (this.rollT <= 0) {
      root.rotation.x = MATH.damp(root.rotation.x, lean, 8, 1 / 60);
      root.rotation.z = MATH.damp(root.rotation.z, tilt, 8, 1 / 60);
    }
    // hips bob handled in poses; feet IK on slopes: align lower body to normal slightly
    const n = this.terrain.normal(this.pos.x, this.pos.z, new THREE.Vector3());
    if (this.grounded && n.y < 0.98) {
      this.rig.bones.hips.rotation.x = MATH.damp(this.rig.bones.hips.rotation.x, MATH.angDiff(0, -Math.atan2(n.z, 1)) * 0.4, 10, 1 / 60);
    }
    // hurt flash tint
    const flash = this.invuln > 0 && Math.floor(this.invuln * 12) % 2 === 0;
    root.traverse(o => { if (o.isMesh && o.material.emissive !== undefined) o.material.emissive?.setHex(flash ? 0x551515 : 0x000000); });
  }
}
