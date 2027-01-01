// ============================================================
// ENEMIES — Sekiro-style posture combat (ER/Sekiro research):
//  - every attack = distinct wind-up pose + audio cue + colored
//    telegraph ring on ground (readable <100ms, Overwatch rule)
//  - damage goes to POSTURE meter; broken posture = execute window
//  - parry (player.parryWindow) beats any non-guard-breaker swing
//  - aggro via sight cone + disturbance level (GTA reactivity)
// Types: Husk (sword), HuskArcher (ranged volleys), Colossus arm
// segments are handled in colossus.js.
// Rigs reuse Rig/AnimMixer so enemies animate at hero standard.
// ============================================================

let emitterGlobal = null; // set by main.js — keeps entities decoupled from game state
const _boneSnap = new Map(); // saved rest transforms for pose-reset rigs

// AnimMixer is built around the hero POSES table (bone->euler maps).
// Enemies use direct-pose functions, so this tiny adapter drives them:
// pose(t01orT, rig) writes euler targets; we damp toward them for pops-free blending.
class PoseDriver {
  constructor(rig, poses) { this.rig = rig; this.poses = poses; this.name = 'idle'; this.t = 0; this.dur = 0; }
  play(name, dur = 0) { if (name !== this.name) { this.name = name; this.t = 0; this.dur = dur; } }
  update(dt, t01override) {
    this.t += dt;
    const p = this.poses[this.name] || this.poses.idle;
    if (!p) return;
    const t01 = t01override !== undefined ? t01override : (this.dur > 0 ? MATH.clamp(this.t / this.dur, 0, 1) : this.t);
    const target = {};
    p(t01, { rig: this.rig, t: this.t }, target);
    const B = this.rig.bones;
    for (const k in target) {
      const bone = B[k]; if (!bone) continue;
      const v = target[k];
      bone.rotation.x = MATH.damp(bone.rotation.x, v[0], 26, dt);
      bone.rotation.y = MATH.damp(bone.rotation.y, v[1], 26, dt);
      bone.rotation.z = MATH.damp(bone.rotation.z, v[2], 26, dt);
      if (v.length > 3 && v[3] !== undefined) bone.position.y = MATH.damp(bone.position.y, v[3], 26, dt);
    }
  }
}

function buildHuskRig(archer = false) {
  const rig = new Rig();
  const body = PAL.bank.rockDark, bone = PAL.bank.enemyBone, rust = PAL.bank.enemyRust;
  rig.bone('hips', null, 0, 0.92, 0);
  rig.bone('spine', 'hips', 0, 0.18, 0);
  rig.bone('chest', 'spine', 0, 0.24, 0);
  rig.bone('head', 'chest', 0, 0.3, 0);
  for (const s of ['L', 'R']) {
    const sx = s === 'L' ? 0.12 : -0.12;
    rig.bone('hip' + s, 'hips', sx, -0.05, 0);
    rig.bone('knee' + s, 'hip' + s, 0, -0.4, 0);
    rig.bone('ankle' + s, 'knee' + s, 0, -0.38, 0);
    rig.bone('shoulder' + s, 'chest', sx + 0.06, 0.1, 0);
    rig.bone('elbow' + s, 'shoulder' + s, 0, -0.3, 0);
    rig.bone('wrist' + s, 'elbow' + s, 0, -0.28, 0);
  }
  rig.mesh(GEO.capsule(0.19, 0.36), body, 'chest');
  const skull = rig.mesh(GEO.sphere(0.15, 8), bone, 'head', [0, 0.02, 0.02]);
  skull.scale.set(0.9, 1, 1.05);
  // glowing eye slit = hostility color channel (violet when hostile)
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x3a3f4a });
  const eye = new THREE.Mesh(GEO.box(0.16, 0.03, 0.02), eyeMat);
  eye.position.set(0, 0.03, 0.15); rig.bones.head.add(eye);
  rig.eyeMat = eyeMat;
  // shoulder plates rust
  for (const s of ['L', 'R']) {
    const p = rig.mesh(GEO.cone(0.14, 0.22, 5), rust, 'shoulder' + s, [s === 'L' ? 0.05 : -0.05, 0.06, 0], [0, 0, s === 'L' ? -0.5 : 0.5]);
    p.castShadow = true;
  }
  // limbs
  for (const s of ['L', 'R']) {
    rig.mesh(GEO.capsule(0.06, 0.26), body, 'elbow' + s, [0, -0.14, 0]);
    rig.mesh(GEO.capsule(0.07, 0.3), body, 'knee' + s, [0, -0.18, 0]);
  }
  if (archer) {
    // bow held at left wrist
    const bow = new THREE.Group();
    const arc = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.03, 4, 10, Math.PI * 1.3), rig.mat(rust));
    arc.rotation.z = -Math.PI * 0.15;
    const str = new THREE.Mesh(GEO.cyl(0.01, 0.01, 0.78, 4), rig.mat(bone));
    str.rotation.z = Math.PI / 2; str.position.x = 0.12;
    bow.add(arc, str); bow.position.set(0, -0.2, 0.1);
    rig.bones.wristL.add(bow); rig.bow = bow;
  } else {
    // rusty blade at right wrist
    const sw = new THREE.Group();
    const blade = new THREE.Mesh(GEO.box(0.07, 0.95, 0.14), rig.mat(0x8b8f96));
    blade.position.y = 0.55;
    const hilt = new THREE.Mesh(GEO.cyl(0.04, 0.05, 0.2, 5), rig.mat(rust)); hilt.position.y = 0.05;
    sw.add(blade, hilt); sw.position.set(0, -0.24, 0.05); sw.rotation.x = -0.2;
    rig.bones.wristR.add(sw); rig.weapon = sw;
    blade.castShadow = true;
  }
  // tattered cloth spring
  rig.springBone('rag', 'chest', 'x', 40, 7);
  rig.bones.rag.position.set(0, -0.2, -0.14);
  const rag = rig.mesh(GEO.plane(0.4, 0.7), 0x4a443c, 'rag', [0, -0.35, 0], [0.2, 0, 0]);
  rag.material.side = THREE.DoubleSide;
  return rig;
}

// Shared procedural anim poses for humanoid enemies.
// Convention: pose(t, p, out) writes bone -> [rx,ry,rz,(hipY)] into `out`.
const HuskRest = { hipY: 0.92 };
const HuskPoses = {
  idle(t, p, b) {
    const s = Math.sin(t * 1.6);
    b.chest = [0.06 + s * 0.02, Math.sin(t * 0.5) * 0.25, 0];
    b.head = [0, Math.sin(t * 0.5) * 0.25, 0];
    b.hips = [0, 0, 0, HuskRest.hipY + s * 0.015];
    b.shoulderL = [0, 0, -0.18]; b.shoulderR = [0, 0, 0.18];
    b.elbowL = [-0.25, 0, 0]; b.elbowR = [-0.25, 0, 0];
    b.hipL = [0, 0, 0]; b.hipR = [0, 0, 0]; b.kneeL = [0.05, 0, 0]; b.kneeR = [0.05, 0, 0];
  },
  walk(t, p, b) {
    const w = t * 6.5, s = Math.sin(w);
    b.hipL = [s * 0.5, 0, 0]; b.hipR = [-s * 0.5, 0, 0];
    b.kneeL = [Math.max(0, -s) * 0.7 + 0.05, 0, 0]; b.kneeR = [Math.max(0, s) * 0.7 + 0.05, 0, 0];
    b.shoulderL = [-s * 0.35, 0, -0.16]; b.shoulderR = [s * 0.35, 0, 0.16];
    b.elbowL = [-0.3, 0, 0]; b.elbowR = [-0.3, 0, 0];
    b.chest = [0.08, s * 0.08, 0]; b.head = [0, 0, 0];
    b.hips = [0, 0, 0, HuskRest.hipY + Math.abs(Math.cos(w)) * 0.03];
  },
  windup(t01, p, b) { // raise sword overhead, lean back — clear silhouette change
    const e = easeOutBack(Math.min(t01 * 1.4, 1));
    b.shoulderR = [-2.4 * e, 0, 0.4 * e]; b.elbowR = [-0.6 * e - 0.25, 0, 0];
    b.shoulderL = [0, 0, -0.3]; b.elbowL = [-0.4, 0, 0];
    b.chest = [-0.25 * e, 0.35 * e, 0]; b.head = [0.2 * e, 0, 0];
    b.hips = [0, 0, 0, HuskRest.hipY - 0.04 * e];
    b.hipL = [-0.15 * e, 0, 0]; b.hipR = [0.2 * e, 0, 0]; b.kneeL = [0.1, 0, 0]; b.kneeR = [0.25 * e, 0, 0];
  },
  slash(t01, p, b) { // fast downward diagonal
    const e = easeInQuad(Math.min(t01 * 2.2, 1));
    b.shoulderR = [MATH.lerp(-2.4, 0.9, e), 0, MATH.lerp(0.4, -0.5, e)]; b.elbowR = [MATH.lerp(-0.85, -0.1, e), 0, 0];
    b.shoulderL = [0.3 * e, 0, -0.4 * e]; b.elbowL = [-0.5, 0, 0];
    b.chest = [MATH.lerp(-0.25, 0.45, e), MATH.lerp(0.35, -0.4, e), 0]; b.head = [MATH.lerp(0.2, -0.15, e), 0, 0];
    b.hips = [0, 0, 0, HuskRest.hipY - 0.04 + e * 0.06];
    b.hipL = [-0.5 * e, 0, 0]; b.kneeL = [0.25 * e + 0.05, 0, 0]; b.hipR = [0.3 * e, 0, 0]; b.kneeR = [0.1, 0, 0];
  },
  draw(t01, p, b) { // archer nock & pull
    const e = Math.min(t01 * 1.6, 1);
    b.shoulderL = [-1.5 * e, 0, -0.2]; b.shoulderR = [-1.2 * e, 0, 0.3];
    b.elbowR = [-0.25 - 1.35 * e, 0, 0]; b.elbowL = [-0.3, 0, 0];
    b.chest = [0.05, 0.2 * e, 0]; b.head = [-0.1 * e, 0.15, 0];
    b.hips = [0, 0, 0, HuskRest.hipY];
    b.hipL = [0, 0, -0.05]; b.hipR = [0, 0, 0.05]; b.kneeL = [0.1, 0, 0]; b.kneeR = [0.1, 0, 0];
  },
  release(t01, p, b) {
    const e = Math.min(t01 * 3, 1);
    b.shoulderL = [-1.5, 0, -0.2]; b.shoulderR = [MATH.lerp(-1.2, -1.9, e), 0, 0.1];
    b.elbowR = [MATH.lerp(-1.6, -0.2, e), 0, 0]; b.elbowL = [-0.3, 0, 0];
    b.chest = [0.1, 0.1, 0]; b.head = [0, 0.1, 0];
    b.hips = [0, 0, 0, HuskRest.hipY];
  },
  hurt(t01, p, b) {
    const e = Math.sin(t01 * Math.PI);
    b.chest = [-0.5 * e + 0.06, 0, 0]; b.head = [-0.4 * e, 0, 0];
    b.shoulderL = [-0.5 * e, 0, -0.5 * e - 0.15]; b.shoulderR = [-0.5 * e, 0, 0.5 * e + 0.15];
    b.elbowL = [-0.4, 0, 0]; b.elbowR = [-0.4, 0, 0];
    b.hips = [0, 0, 0, HuskRest.hipY - 0.08 * e];
    b.hipL = [0.2 * e, 0, 0]; b.hipR = [-0.2 * e, 0, 0]; b.kneeL = [0.2 * e, 0, 0]; b.kneeR = [0.2 * e, 0, 0];
  },
  stagger(t01, p, b) { // posture-broken: arms wide, head down — the execute window read
    const e = Math.min(t01 * 3, 1);
    b.shoulderL = [0.2, 0, 1.4 * e + 0.2]; b.shoulderR = [0.2, 0, -1.4 * e - 0.2];
    b.elbowL = [-0.3, 0, 0]; b.elbowR = [-0.3, 0, 0];
    b.chest = [0.35 * e, 0, 0]; b.head = [0.5 * e, 0, 0];
    b.hips = [0, 0, 0, HuskRest.hipY - 0.12 * e];
    b.kneeL = [0.3 * e, 0, 0]; b.kneeR = [0.3 * e, 0, 0];
  },
  death(t01, p, b) {
    const e = easeInQuad(Math.min(t01 * 1.6, 1));
    b.hips = [0, 0, 0, MATH.lerp(HuskRest.hipY, 0.22, e)];
    b.chest = [0.9 * e, 0, 0]; b.head = [0.5 * e, 0, 0];
    b.shoulderL = [0.4 * e, 0, 0.9 * e + 0.15]; b.shoulderR = [0.4 * e, 0, -0.9 * e - 0.15];
    b.elbowL = [-0.2, 0, 0]; b.elbowR = [-0.2, 0, 0];
    b.hipL = [-0.4 * e, 0, 0]; b.hipR = [0.5 * e, 0, 0]; b.kneeL = [0.8 * e, 0, 0]; b.kneeR = [0.5 * e, 0, 0];
  },
};
function easeOutBack(x) { const c = 1.70158; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); }
function easeInQuad(x) { return x * x; }

class Husk {
  constructor(scene, terrain, opts) {
    this.scene = scene; this.terrain = terrain;
    this.archer = !!opts.archer;
    this.rig = buildHuskRig(this.archer);
    this.pose = new PoseDriver(this.rig, HuskPoses);
    scene.add(this.rig.root);
    this.pos = opts.pos.clone();
    if (this.pos.y < terrain.seaLevel) this.pos.y = terrain.height(this.pos.x, this.pos.z);
    this.home = this.pos.clone();
    this.facing = Math.random() * 6.28;
    this.vel = new THREE.Vector3();
    this.hp = this.archer ? 2 : 3;
    this.posture = this.maxPosture = this.archer ? 3 : 4;
    this.postureDecayT = 0;
    this.dead = false; this.deathT = 0;
    this.state = 'idle'; this.stateT = 0;
    this.aggro = false;
    this.speed = this.archer ? 2.4 : 3.4;
    this.attackRange = this.archer ? 22 : 2.6;
    this.cooldown = 0;
    this.hitFlash = 0;
    this._animT = 0;
    // ground telegraph ring (additive, palette danger red)
    const rg = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.15, 20),
      new THREE.MeshBasicMaterial({ color: PAL.bank.poisonViolet, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    rg.rotation.x = -Math.PI / 2; rg.visible = false;
    scene.add(rg); this.ring = rg;
    this.updateMesh();
  }

  updateMesh() {
    const r = this.rig.root;
    r.position.copy(this.pos);
    r.rotation.y = this.facing;
    const flash = this.hitFlash > 0 && Math.floor(this.hitFlash * 20) % 2 === 0;
    this.rig.eyeMat.color.setHex(this.aggro ? PAL.bank.poisonViolet : 0x3a3f4a);
    r.traverse(o => { if (o.isMesh && o.material.emissive !== undefined && o.material.emissive) o.material.emissive.setHex(flash ? 0x552222 : 0x000000); });
  }

  breakAggro() { this.aggro = false; }

  takeHit(dmg, postureDmg, fromDir, player, fx) {
    if (this.dead) return;
    this.hp -= dmg; this.posture -= postureDmg;
    this.hitFlash = 0.18;
    this.postureDecayT = 4;
    this.aggro = true;
    fx.burstSparks(this.pos.clone().setY(this.pos.y + 1.2), fromDir, PAL.bank.poisonViolet, 10, 0.8);
    if (this.posture <= 0 && !this.staggered) {
      this.staggered = true; this.state = 'stagger'; this.stateT = 0;
      fx.stop(90); fx.kick(0.5);
      fx.ringMagic(this.pos.clone(), PAL.bank.runeGold, 20, 3, 1);
    } else if (this.hp <= 0) {
      this.die(fx);
    } else {
      this.state = 'hurt'; this.stateT = 0;
      this.vel.addScaledVector(fromDir, 2.2);
    }
  }

  die(fx) {
    this.dead = true; this.deathT = 0; this.state = 'death'; this.stateT = 0;
    this.ring.visible = false;
    fx.ringMagic(this.pos.clone(), PAL.bank.poisonViolet, 24, 2.5, 0.8);
    emitterGlobal.emit('enemyKilled', { pos: this.pos.clone(), archer: this.archer });
  }

  update(dt, player, world) {
    if (hitStop > 0) return;
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    this._animT += dt;
    const r = this.rig;
    if (this.dead) {
      this.deathT += dt;
      this.pose.play('death');
      this.pose.update(dt, Math.min(this.deathT / 1.1, 1));
      this.pos.y = MATH.damp(this.pos.y, this.terrain.height(this.pos.x, this.pos.z) - 0.15, 4, dt);
      this.updateMesh();
      if (this.deathT > 3) r.root.visible = false;
      return;
    }
    const dist = this.pos.distanceTo(player.pos);
    const canSee = dist < (this.aggro ? 60 : 24) && world.hasLineOfSight(this.pos, player.pos);
    if (!this.aggro && canSee && dist < (this.archer ? 26 : 16)) {
      this.aggro = true; emitterGlobal.emit('enemyAggro', { pos: this.pos.clone() });
    }
    if (this.aggro && dist > 55) this.aggro = false;

    this.cooldown = Math.max(0, this.cooldown - dt);
    this.stateT += dt;
    let anim = 'idle';

    // posture regen when not recently hit
    if (this.postureDecayT > 0) this.postureDecayT -= dt;
    else if (this.posture < this.maxPosture) this.posture = Math.min(this.maxPosture, this.posture + dt * 0.5);
    if (this.staggered && this.stateT > 2.4) { this.staggered = false; this.posture = this.maxPosture; }

    const toP = player.pos.clone().sub(this.pos).setY(0);
    const wantFace = Math.atan2(toP.x, toP.z);

    if (this.staggered) {
      anim = 'stagger';
    } else if (this.state === 'windup') {
      anim = this.archer ? 'draw' : 'windup';
      const dur = this.archer ? 0.9 : 0.55;
      this.ring.visible = true; this.ring.material.opacity = 0.5 + Math.sin(this.stateT * 30) * 0.2;
      if (this.stateT >= dur) { this.state = 'strike'; this.stateT = 0; this.ring.visible = false; this._doStrike(player, world); }
    } else if (this.state === 'strike') {
      anim = 'release';
      const dur = 0.3;
      if (this.stateT >= dur) { this.state = 'recover'; this.stateT = 0; this.cooldown = this.archer ? 2.2 : 1.1; }
    } else if (this.state === 'hurt') {
      anim = 'hurt';
      if (this.stateT > 0.35) this.state = 'chase';
    } else if (this.aggro) {
      this.facing = MATH.angLerp(this.facing, wantFace, 1 - Math.exp(-7 * dt));
      if (dist > this.attackRange * 0.85 && this.cooldown <= 0) {
        // move toward player (arrows keep distance)
        let mv = 1;
        if (this.archer && dist < 12) mv = -0.8; // back off
        const dir = toP.normalize();
        this.pos.addScaledVector(dir, this.speed * mv * dt);
        this.pos.y = MATH.damp(this.pos.y, this.terrain.height(this.pos.x, this.pos.z), 10, dt);
        anim = 'walk';
      } else if (this.cooldown <= 0) {
        this.state = 'windup'; this.stateT = 0;
        emitterGlobal.emit('enemyWindup', { pos: this.pos.clone(), archer: this.archer });
      } else anim = 'idle';
    } else {
      // patrol around home
      const th = this.home.clone().sub(this.pos).setY(0);
      if (th.length() > 6) {
        const dir = th.normalize();
        this.pos.addScaledVector(dir, this.speed * 0.4 * dt);
        this.facing = MATH.angLerp(this.facing, Math.atan2(dir.x, dir.z), 1 - Math.exp(-5 * dt));
        anim = 'walk';
      }
      this.pos.y = MATH.damp(this.pos.y, this.terrain.height(this.pos.x, this.pos.z), 10, dt);
    }
    // gravity settle
    const g = this.terrain.height(this.pos.x, this.pos.z);
    if (this.pos.y < g) this.pos.y = g;

    this.pose.play(anim, (this.state === 'windup' || this.state === 'strike' || this.state === 'hurt') ? undefined : 0);
    this.pose.update(dt);
    const localAcc = { x: 0, z: this.aggro ? -1.5 : 0 };
    r.updateSprings(dt, localAcc, FX.windAt(this.pos), FX.gust.value);
    this.updateMesh();
  }

  _doStrike(player, world) {
    if (this.archer) {
      emitterGlobal.emit('arrowLoosed', { from: this.pos.clone().setY(this.pos.y + 1.4), target: player.pos.clone().setY(player.pos.y + 1), shooter: this });
      return;
    }
    // melee arc check — parry first (Sekiro)
    const dist = this.pos.distanceTo(player.pos);
    if (dist < 3.2) {
      const toP = player.pos.clone().sub(this.pos).setY(0).normalize();
      const face = new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
      if (toP.dot(face) > 0.4) {
        emitterGlobal.emit('enemyAttackLanded', { enemy: this, dir: toP, pos: player.pos.clone() });
      }
    }
  }
}

// ---- Colossus: multi-part stone guardian (SotC at small scale) ----
// Two arms you can stun by striking wrists, then a vulnerable core.
// Attacks: ground slam (AoE shockwave), sweeping grab (sidestep/roll).
class Colossus {
  constructor(scene, terrain, pos) {
    this.scene = scene; this.terrain = terrain;
    this.pos = pos.clone(); this.facing = 0;
    this.hp = 10; this.coreVulnerable = 0;
    this.dead = false; this.awake = false; this.phase = 0;
    this.state = 'sleep'; this.stateT = 0; this.cooldown = 3;
    this.armStun = [0, 0];
    this.rig = this._build();
    this.vel = new THREE.Vector3();
    this.hitFlash = 0;
    emitterGlobal; // wired via main
  }
  _build() {
    const rig = new Rig();
    const st = PAL.bank.guardianStone, gl = PAL.bank.guardianGlow, dark = 0x3a404d;
    rig.bone('hips', null, 0, 3.4, 0);
    rig.bone('torso', 'hips', 0, 0.9, 0);
    rig.bone('head', 'torso', 0, 1.5, 0.2);
    const torsoMesh = rig.mesh(GEO.box(2.6, 2.6, 1.8), st, 'torso');
    torsoMesh.castShadow = true;
    const core = rig.mesh(GEO.sphere(0.5, 8), gl, 'torso', [0, 0.2, 0.95]);
    core.material = new THREE.MeshStandardMaterial({ color: dark, emissive: PAL.bank.guardianGlow, emissiveIntensity: 0.2 });
    rig.core = core;
    const hd = rig.mesh(GEO.box(1.1, 0.8, 1.3), dark, 'head');
    const eye = rig.mesh(GEO.box(0.7, 0.12, 0.05), gl, 'head', [0, 0.1, 0.66], [0, 0, 0], false);
    eye.material = new THREE.MeshBasicMaterial({ color: 0x2a3040 }); rig.eye = eye;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 'L' : 'R', sx = i === 0 ? 1.7 : -1.7;
      rig.bone('sh' + s, 'torso', sx, 0.9, 0);
      rig.bone('el' + s, 'sh' + s, 0, -1.5, 0);
      rig.bone('wr' + s, 'el' + s, 0, -1.4, 0);
      const u = rig.mesh(GEO.box(0.9, 1.7, 0.9), st, 'sh' + s, [0, -0.75, 0]); u.castShadow = true;
      const f = rig.mesh(GEO.box(0.8, 1.5, 0.8), dark, 'el' + s, [0, -0.65, 0]); f.castShadow = true;
      const h = rig.mesh(GEO.box(1.1, 1.0, 1.2), st, 'wr' + s, [0, -0.4, 0]); h.castShadow = true;
      // wrist rune band = the hittable/stunnable part
      const band = rig.mesh(new THREE.TorusGeometry(0.62, 0.1, 5, 8), gl, 'wr' + s, [0, -0.15, 0], [Math.PI / 2, 0, 0], false);
      band.material = new THREE.MeshStandardMaterial({ color: dark, emissive: PAL.bank.shrineCyan, emissiveIntensity: 0.6 });
      rig['band' + s] = band;
    }
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 'L' : 'R', sx = i === 0 ? 0.8 : -0.8;
      rig.bone('leg' + s, 'hips', sx, -0.2, 0);
      rig.bone('foot' + s, 'leg' + s, 0, -1.6, 0);
      const l = rig.mesh(GEO.box(1.0, 1.8, 1.0), st, 'leg' + s, [0, -0.8, 0]); l.castShadow = true;
      const f = rig.mesh(GEO.box(1.2, 0.5, 1.7), dark, 'foot' + s, [0, -0.15, 0.3]); f.castShadow = true;
    }
    return rig;
  }

  wake() {
    if (this.awake) return;
    this.awake = true; this.state = 'rise'; this.stateT = 0;
    FX.kick(1.2, 1.2);
    emitterGlobal.emit('colossusWoke', { pos: this.pos.clone() });
  }

  getArmWorld(i) {
    const s = i === 0 ? 'L' : 'R';
    return this.rig.bones['wr' + s].getWorldPosition(new THREE.Vector3());
  }

  hitArm(i, player) {
    if (this.armStun[i] > 0 || !this.awake) return false;
    this.armStun[i] = 5;
    FX.stop(110); FX.kick(0.7);
    FX.burstSparks(this.getArmWorld(i), new THREE.Vector3(0, 1, 0), PAL.bank.shrineCyan, 26, 1.4);
    emitterGlobal.emit('colossusArmStunned', { i });
    if (this.armStun[0] > 0 && this.armStun[1] > 0) {
      this.coreVulnerable = 6; // both stunned -> core opens (SotC reward moment)
      emitterGlobal.emit('colossusCoreOpen', { pos: this.pos.clone() });
    }
    return true;
  }

  hitCore(dmg) {
    if (this.coreVulnerable <= 0) return false;
    this.hp -= dmg;
    FX.stop(80); FX.kick(0.6);
    FX.burstSparks(this.rig.core.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0, 1, 0), PAL.bank.runeGold, 22, 1.2);
    if (this.hp <= 0) this.die();
    return true;
  }

  die() {
    this.dead = true; this.state = 'collapse'; this.stateT = 0;
    FX.kick(1.4, 1.5);
    emitterGlobal.emit('colossusSlain', { pos: this.pos.clone() });
  }

  update(dt, player, world) {
    if (hitStop > 0) return;
    const r = this.rig;
    this.stateT += dt;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.armStun[0] = Math.max(0, this.armStun[0] - dt);
    this.armStun[1] = Math.max(0, this.armStun[1] - dt);
    this.coreVulnerable = Math.max(0, this.coreVulnerable - dt);
    r.core.material.emissiveIntensity = this.coreVulnerable > 0 ? 2.5 + Math.sin(this.stateT * 12) * 1 : 0.2;
    r.bandL.material.emissiveIntensity = this.armStun[0] > 0 ? 0.1 : 0.6 + Math.sin(this.stateT * 3) * 0.2;
    r.bandR.material.emissiveIntensity = this.armStun[1] > 0 ? 0.1 : 0.6 + Math.cos(this.stateT * 3) * 0.2;
    r.eye.material.color.setHex(this.awake && !this.dead ? PAL.bank.poisonViolet : 0x2a3040);

    if (this.dead) {
      const e = Math.min(this.stateT / 2.2, 1);
      r.bones.hips.position.y = MATH.lerp(3.4, 0.6, easeInQuad(e));
      r.bones.torso.rotation.x = e * 0.9;
      r.bones.head.rotation.x = -e * 0.5;
      if (this.stateT > 1.2 && this.stateT - dt <= 1.2) { FX.kick(1.0); world.scenery.shockwave && world.scenery.shockwave(this.pos); }
      this.sync(); return;
    }
    if (!this.awake) {
      // dormant: subtle breathing hum
      r.bones.torso.position.y = 0.9 + Math.sin(this.stateT * 0.7) * 0.05;
      this.sync(); return;
    }
    if (this.state === 'rise') {
      const e = Math.min(this.stateT / 1.8, 1);
      r.bones.hips.position.y = MATH.lerp(1.2, 3.4, e);
      r.bones.torso.rotation.x = MATH.lerp(0.7, 0, e);
      if (e >= 1) { this.state = 'chase'; this.stateT = 0; }
      this.sync(); return;
    }
    const dist = this.pos.distanceTo(player.pos);
    const toP = player.pos.clone().sub(this.pos).setY(0);
    const wantFace = Math.atan2(toP.x, toP.z);

    // choose attack
    if (this.state === 'chase') {
      this.facing = MATH.angLerp(this.facing, wantFace, 1 - Math.exp(-2.5 * dt));
      if (dist > 6) {
        const dir = toP.clone().normalize();
        this.pos.addScaledVector(dir, 2.6 * dt);
        // lumbering step bob + dust
        this._stepT = (this._stepT || 0) + dt * 3.2;
        r.bones.hips.position.y = 3.4 + Math.abs(Math.sin(this._stepT)) * 0.22;
        r.bones.legL.rotation.x = Math.sin(this._stepT) * 0.4;
        r.bones.legR.rotation.x = -Math.sin(this._stepT) * 0.4;
        if (Math.sin(this._stepT) > 0.995) FX.puffDust(this.pos.clone().setY(this.terrain.height(this.pos.x, this.pos.z)), 8, 2.4, 0x8a8272);
      } else r.bones.hips.position.y = 3.4 + Math.sin(this.stateT * 2) * 0.04;
      if (this.cooldown <= 0) {
        this.state = dist < 7 ? (Math.random() < 0.55 ? 'slamWind' : 'grabWind') : 'slamWind';
        this.stateT = 0;
        emitterGlobal.emit('colossusTelegraph', { kind: this.state, pos: this.pos.clone() });
      }
    } else if (this.state === 'slamWind') {
      const e = Math.min(this.stateT / 1.0, 1);
      r.bones.shL.rotation.x = -2.2 * e; r.bones.shR.rotation.x = -2.2 * e;
      r.bones.torso.rotation.x = -0.3 * e;
      if (e >= 1) { this.state = 'slamHit'; this.stateT = 0; this._slam(player); }
    } else if (this.state === 'slamHit') {
      const e = Math.min(this.stateT / 0.18, 1);
      r.bones.shL.rotation.x = MATH.lerp(-2.2, 0.4, e); r.bones.shR.rotation.x = MATH.lerp(-2.2, 0.4, e);
      r.bones.torso.rotation.x = MATH.lerp(-0.3, 0.5, e);
      if (e >= 1 && !this._slammed) {
        this._slammed = true; FX.kick(0.9); FX.puffDust(this.pos.clone(), 20, 4, 0x8a8272);
        emitterGlobal.emit('shockwave', { pos: this.pos.clone(), radius: 8, dmg: 1 });
        this.state = 'recover'; this.stateT = 0; this.cooldown = 2.6;
      }
      if (this.state === 'recover') this._slammed = false;
    } else if (this.state === 'grabWind') {
      const side = this._grabSide = this._grabSide || (Math.random() < 0.5 ? 'L' : 'R');
      const e = Math.min(this.stateT / 0.8, 1);
      r.bones['sh' + side].rotation.x = -1.8 * e; r.bones['sh' + side].rotation.z = (side === 'L' ? -1 : 1) * 0.8 * e;
      this.facing = MATH.angLerp(this.facing, wantFace, 1 - Math.exp(-4 * dt));
      if (e >= 1) { this.state = 'grabSwing'; this.stateT = 0; }
    } else if (this.state === 'grabSwing') {
      const side = this._grabSide;
      const e = Math.min(this.stateT / 0.3, 1);
      r.bones['sh' + side].rotation.z = MATH.lerp(side === 'L' ? -1.8 : 1.8, side === 'L' ? 0.4 : -0.4, e);
      if (e >= 1 && !this._grabbed) {
        this._grabbed = true;
        // horizontal sweep in front
        const fwd = new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
        const rel = player.pos.clone().sub(this.pos);
        if (rel.length() < 8 && rel.setY(0).normalize().dot(fwd) > 0.75 && player.pos.y < this.pos.y + 4.5) {
          emitterGlobal.emit('colossusSweep', { dir: fwd, pos: player.pos.clone() });
        }
        FX.kick(0.4);
        this.state = 'recover'; this.stateT = 0; this.cooldown = 2.2;
      }
      if (this.state === 'recover') this._grabbed = false;
    } else if (this.state === 'recover') {
      r.bones.shL.rotation.x = MATH.damp(r.bones.shL.rotation.x, 0, 8, dt);
      r.bones.shR.rotation.x = MATH.damp(r.bones.shR.rotation.x, 0, 8, dt);
      r.bones.torso.rotation.x = MATH.damp(r.bones.torso.rotation.x, 0, 8, dt);
      if (this.stateT > 0.8) { this.state = 'chase'; this.stateT = 0; }
    }
    const g = this.terrain.height(this.pos.x, this.pos.z);
    this.pos.y = g;
    this.sync();
  }

  sync() {
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.y = this.facing;
  }
}
