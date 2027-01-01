// ============================================================
// HORSE — BotW calm-and-mount loop + RDR2 weight feel.
//  - wild: wanders, flees when player rushes within ~6m;
//    hearts fill by staying near & still (E to mount when tamed)
//  - mounted: speed/turn rate scale with trust; gallop FOV/camera
//    handled by CameraRig via player.mountedHorse
//  - procedural quadruped gait: walk/trot/gallop phase functions,
//    neck counter-bob, tail spring (already a Rig springBone)
// ============================================================

const HorsePoses = {
  idle(t, p, b) {
    const s = Math.sin(t * 1.3);
    b.body = [0, 0, 0, 1.18 + s * 0.02];
    b.neck = [0.12 + s * 0.03, Math.sin(t * 0.4) * 0.3, 0];
    b.head = [-0.25 - s * 0.05, 0, 0];
    for (const l of ['FL', 'FR', 'BL', 'BR']) { b['leg' + l] = [0, 0, 0]; b['knee' + l] = [0.05, 0, 0]; }
  },
  graze(t, p, b) {
    const s = Math.sin(t * 0.7);
    b.body = [0, 0, 0, 1.16];
    b.neck = [0.9 + s * 0.1, 0.2, 0];
    b.head = [-0.5, 0, 0];
    for (const l of ['FL', 'FR', 'BL', 'BR']) { b['leg' + l] = [0, 0, 0]; b['knee' + l] = [0.06, 0, 0]; }
  },
  walk(t, p, b) {
    const w = t * 5.2, s = Math.sin(w);
    b.body = [0, 0, Math.sin(w) * 0.02, 1.18 + Math.abs(Math.sin(w)) * 0.03];
    b.neck = [0.1 - s * 0.08, 0, 0]; b.head = [-0.1 + s * 0.06, 0, 0];
    b.legFL = [s * 0.5, 0, 0]; b.kneeFL = [Math.max(0, -s) * 0.6 + 0.05, 0, 0];
    b.legFR = [-s * 0.5, 0, 0]; b.kneeFR = [Math.max(0, s) * 0.6 + 0.05, 0, 0];
    b.legBL = [-s * 0.45, 0, 0]; b.kneeBL = [Math.max(0, s) * 0.5 + 0.05, 0, 0];
    b.legBR = [s * 0.45, 0, 0]; b.kneeBR = [Math.max(0, -s) * 0.5 + 0.05, 0, 0];
  },
  trot(t, p, b) {
    const w = t * 8, s = Math.sin(w);
    b.body = [0, 0, 0, 1.2 + Math.abs(s) * 0.07];
    b.neck = [0.05 - s * 0.12, 0, 0]; b.head = [s * 0.1, 0, 0];
    b.legFL = [s * 0.8, 0, 0]; b.kneeFL = [Math.max(0, -s) * 1.0 + 0.1, 0, 0];
    b.legFR = [s * 0.78, 0, 0]; b.kneeFR = [Math.max(0, -s) * 1.0 + 0.1, 0, 0];
    b.legBL = [-s * 0.75, 0, 0]; b.kneeBL = [Math.max(0, s) * 0.9 + 0.1, 0, 0];
    b.legBR = [-s * 0.77, 0, 0]; b.kneeBR = [Math.max(0, s) * 0.9 + 0.1, 0, 0];
  },
  gallop(t, p, b) {
    const w = t * 10.5, s = Math.sin(w), c = Math.cos(w);
    b.body = [c * 0.08, 0, 0, 1.22 + s * 0.1];
    b.neck = [0.15 - c * 0.25, 0, 0]; b.head = [-0.2 + c * 0.2, 0, 0];
    b.legFL = [MATH.lerp(-1.1, 0.7, (s + 1) / 2), 0, 0]; b.kneeFL = [0.9 - s * 0.5, 0, 0];
    b.legFR = [MATH.lerp(-1.0, 0.6, (s + 1) / 2), 0, 0]; b.kneeFR = [0.85 - s * 0.5, 0, 0];
    b.legBL = [MATH.lerp(0.8, -0.9, (s + 1) / 2), 0, 0]; b.kneeBL = [0.7 + s * 0.5, 0, 0];
    b.legBR = [MATH.lerp(0.75, -0.85, (s + 1) / 2), 0, 0]; b.kneeBR = [0.7 + s * 0.5, 0, 0];
  },
  rear(t01, p, b) {
    const e = Math.sin(t01 * Math.PI);
    b.body = [-0.55 * e, 0, 0, 1.2 + e * 0.25];
    b.neck = [-0.4 * e, 0, 0]; b.head = [0.3 * e, 0, 0];
    b.legFL = [-0.9 * e, 0, 0]; b.legFR = [-0.8 * e, 0, 0];
    b.kneeFL = [0.7 * e, 0, 0]; b.kneeFR = [0.7 * e, 0, 0];
  },
};

class Horse {
  constructor(scene, terrain, pos, rng) {
    this.scene = scene; this.terrain = terrain;
    const rig = new Rig();
    const coat = rng.chance(0.5) ? PAL.bank.horseCoat : 0x6e5847;
    const mane = 0x2f2620;
    rig.bone('body', null, 0, 1.2, 0);
    rig.mesh(GEO.capsule(0.42, 1.15), coat, 'body', [0, 0, 0], [Math.PI / 2, 0, 0]).castShadow = true;
    rig.bone('neck', 'body', 0, 0.28, 0.78);
    const nk = rig.mesh(GEO.capsule(0.17, 0.5), coat, 'neck', [0, 0.12, 0.2], [-0.7, 0, 0]); nk.castShadow = true;
    rig.bone('head', 'neck', 0, 0.42, 0.52);
    const hd = rig.mesh(GEO.box(0.2, 0.24, 0.5), coat, 'head', [0, 0, 0.12]); hd.castShadow = true;
    const muzzle = rig.mesh(GEO.box(0.14, 0.13, 0.18), 0x241d18, 'head', [0, -0.04, 0.4]);
    for (const ex of [0.09, -0.09]) {
      const ear = rig.mesh(GEO.cone(0.04, 0.14, 4), mane, 'head', [ex, 0.16, 0.05]);
      ear.rotation.x = -0.2;
    }
    // mane strip
    const mn = rig.mesh(GEO.box(0.06, 0.16, 0.62), mane, 'neck', [0, 0.2, 0.05], [-0.7, 0, 0]);
    // legs: hip -> knee(half) -> hoof
    for (const [name, px, pz, isFront] of [['FL', 0.24, 0.52, true], ['FR', -0.24, 0.52, true], ['BL', 0.26, -0.55, false], ['BR', -0.26, -0.55, false]]) {
      rig.bone('leg' + name, 'body', px, -0.32, pz);
      rig.bone('knee' + name, 'leg' + name, 0, -0.42, 0);
      rig.bone('hoof' + name, 'knee' + name, 0, -0.4, 0);
      const up = rig.mesh(GEO.capsule(0.07, 0.3), coat, 'leg' + name, [0, -0.18, 0]);
      const lo = rig.mesh(GEO.cyl(0.045, 0.05, 0.4, 5), 0x2a2320, 'knee' + name, [0, -0.18, 0]);
      const hb = rig.mesh(GEO.cyl(0.06, 0.065, 0.1, 5), 0x191512, 'hoof' + name, [0, -0.03, 0]);
    }
    // tail spring bone
    rig.springBone('tailBase', 'body', 'x', 35, 6);
    rig.bones.tailBase.position.set(0, 0.12, -0.68);
    rig.bones.tailBase.rotation.x = 0.7;
    rig.mesh(GEO.capsule(0.05, 0.5), mane, 'tailBase', [0, -0.3, -0.05], [0.4, 0, 0]);
    this.rig = rig;
    this.pose = new PoseDriver(rig, HorsePoses);
    scene.add(rig.root);

    this.pos = pos.clone(); this.pos.y = terrain.height(pos.x, pos.z);
    this.vel = new THREE.Vector3();
    this.facing = rng.range(0, 6.28);
    this.trust = 0;            // 0..1 taming meter
    this.tamed = false;
    this.mounted = false;
    this.state = 'wander'; this.stateT = 0;
    this._grazeTarget = rng.range(4, 8);
    this.gait = 'idle';
    this.spookT = 0;
  }

  tryMount(player) {
    if (!this.tamed || this.mounted) return false;
    this.mounted = true;
    player.mountedHorse = this;
    emitterGlobal.emit('horseMounted', { pos: this.pos.clone() });
    return true;
  }
  dismount(player) {
    this.mounted = false;
    player.mountedHorse = null;
    emitterGlobal.emit('horseDismounted', { pos: this.pos.clone() });
  }

  update(dt, player, world) {
    if (hitStop > 0) return;
    const T = this.terrain, R = Math.random;
    this.stateT += dt;
    const d = this.pos.distanceTo(player.pos);

    if (this.mounted) {
      // physics owned by Player; we just carry + animate from speed
      this.pos.copy(player.pos);
      this.facing = player.facing;
      const sp = Math.hypot(player.vel.x, player.vel.z);
      this.gait = sp > 6.5 ? 'gallop' : sp > 2.2 ? 'trot' : sp > 0.4 ? 'walk' : 'idle';
      if (sp > 6 && R() < dt * 8) FX.puffDust(this.pos.clone().setY(T.height(this.pos.x, this.pos.z)), 2, 0.8, 0xa89878);
      if (sp > 6 && R() < dt * 3) emitterGlobal.emit('hoofbeat', { pos: this.pos.clone(), hard: true });
      else if (sp > 1 && R() < dt * (sp * 0.7)) emitterGlobal.emit('hoofbeat', { pos: this.pos.clone(), hard: false });
    } else {
      // wild behaviour
      const panic = !this.tamed && d < 7 && Math.hypot(player.vel.x, player.vel.z) > 4;
      if (panic) { this.spookT = 1.2; this.state = 'flee'; this.stateT = 0; }
      if (player.state === 'dead') this.spookT = Math.max(this.spookT, 0.6);

      // taming: proximity + player stillness raises trust
      if (!this.tamed && d < 5.5 && this.spookT <= 0) {
        const still = Math.hypot(player.vel.x, player.vel.z) < 1.2 ? 1 : 0.25;
        this.trust = MATH.clamp(this.trust + dt * 0.16 * still, 0, 1);
        if (this.trust >= 1) {
          this.tamed = true;
          FX.ringMagic(this.pos.clone(), PAL.bank.runeGold, 24, 2, 1.4);
          emitterGlobal.emit('horseTamed', { pos: this.pos.clone() });
        }
      }
      this.spookT = Math.max(0, this.spookT - dt);

      let targetSpeed = 0;
      if (this.state === 'flee' && this.stateT < 2.5) {
        const away = this.pos.clone().sub(player.pos).setY(0).normalize();
        this.facing = MATH.angLerp(this.facing, Math.atan2(away.x, away.z), 1 - Math.exp(-5 * dt));
        targetSpeed = 7.5; this.gait = 'gallop';
      } else {
        if (this.state === 'flee') { this.state = 'wander'; this.stateT = 0; }
        if (this.state === 'wander') {
          if (this.stateT > this._grazeTarget) {
            this.state = R() < 0.55 ? 'graze' : 'walk'; this.stateT = 0;
            if (this.state === 'walk') this._walkDir = R() * 6.28;
            if (this.state === 'graze') this._grazeTarget = 2.5 + R() * 4;
          }
          if (this.state === 'walk') {
            this.facing = MATH.angLerp(this.facing, this._walkDir, 1 - Math.exp(-2 * dt));
            targetSpeed = 1.6; this.gait = 'walk';
          } else { this.gait = this.stateT < 1 ? 'idle' : 'graze'; }
        }
      }
      // keep on land, inside island
      const ahead = new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
      const nx = this.pos.x + ahead.x * 2, nz = this.pos.z + ahead.z * 2;
      if (T.isWater(nx, nz) || Math.hypot(nx, nz) > 215) {
        this._walkDir = Math.atan2(-ahead.x, -ahead.z) + (R() - 0.5);
        this.facing = this._walkDir;
      }
      this.vel.copy(ahead).multiplyScalar(targetSpeed);
      this.pos.addScaledVector(this.vel, dt);
      this.pos.y = MATH.damp(this.pos.y, T.height(this.pos.x, this.pos.z), 12, dt);
    }

    this.pose.play(this.gait);
    this.pose.update(dt);
    // tail swish: oppose motion + wind
    const localAcc = { x: 0, z: -Math.hypot(this.vel.x, this.vel.z) * 0.5 };
    this.rig.updateSprings(dt, localAcc, FX.windAt(this.pos), FX.gust.value);
    this.rig.root.position.copy(this.pos);
    this.rig.root.rotation.y = this.facing;
  }
}
