// ============================================================
// ANIM — procedural animation system for the hero rig.
// Why procedural (research: BotW climbing IK, RDR2 spring bones,
// Celeste state machines): zero asset pipeline, infinite blend
// freedom, reacts to physics params every frame. Poses are
// functions of phase/speed inputs; states cross-fade via a pose
// mixer that lerps Euler angles toward the active pose target.
// ============================================================

// ---- geometry cache shared by all rigs ----
const GEO = {
  capsule(r, len, cap = 4, seg = 6) { return new THREE.CapsuleGeometry(r, len, cap, seg); },
  box(w, h, d) { return new THREE.BoxGeometry(w, h, d); },
  sphere(r, s = 7) { return new THREE.SphereGeometry(r, s, Math.max(4, s - 2)); },
  cone(r, h, s = 7) { return new THREE.ConeGeometry(r, h, s); },
  cyl(rt, rb, h, s = 8) { return new THREE.CylinderGeometry(rt, rb, h, s); },
  plane(w, h) { return new THREE.PlaneGeometry(w, h); },
};

// Build the hero stickman-with-cloth rig. ~1.8m tall.
function buildHeroRig(custom = {}) {
  const rig = new Rig();
  const skin = custom.skin ?? PAL.bank.heroSkin;
  const tunic = custom.tunic ?? PAL.bank.heroTunic;
  const tunicD = custom.tunicDark ?? PAL.bank.heroTunicDark;
  const cloth = custom.cloth ?? PAL.bank.heroCloth;
  const hair = custom.hair ?? 0x3a2d22;
  const B = rig.bones;
  // hips at ~0.95m
  rig.bone('hips', null, 0, 0.95, 0);
  rig.bone('spine', 'hips', 0, 0.16, 0);
  rig.bone('chest', 'spine', 0, 0.22, 0);
  rig.bone('neck', 'chest', 0, 0.16, 0);
  rig.bone('head', 'neck', 0, 0.1, 0);
  // legs
  for (const side of ['L', 'R']) {
    const sx = side === 'L' ? 0.11 : -0.11;
    rig.bone('hip' + side, 'hips', sx, -0.05, 0);
    rig.bone('knee' + side, 'hip' + side, 0, -0.42, 0);
    rig.bone('ankle' + side, 'knee' + side, 0, -0.4, 0);
    rig.bone('toe' + side, 'ankle' + side, 0, -0.05, 0.09);
  }
  // arms
  for (const side of ['L', 'R']) {
    const sx = side === 'L' ? 0.21 : -0.21;
    rig.bone('shoulder' + side, 'chest', sx, 0.08, 0);
    rig.bone('elbow' + side, 'shoulder' + side, 0, -0.3, 0);
    rig.bone('wrist' + side, 'elbow' + side, 0, -0.27, 0);
  }
  // torso mesh (tunic), head, hair
  rig.mesh(GEO.capsule(0.17, 0.34), tunic, 'chest', [0, -0.02, 0]);
  rig.mesh(GEO.box(0.34, 0.12, 0.2), tunicD, 'hips', [0, 0.02, 0]); // belt block
  rig.mesh(GEO.sphere(0.135), skin, 'head', [0, 0.06, 0]);
  // stylised hair: top cap + ponytail spring bone
  const hairCap = rig.mesh(GEO.sphere(0.145, 8), hair, 'head', [0, 0.1, -0.015]);
  hairCap.scale.set(1, 0.72, 1);
  rig.springBone('ponytailA', 'head', 'x', 55, 8);
  rig.bones.ponytailA.position.set(0, 0.06, -0.13);
  rig.mesh(GEO.capsule(0.045, 0.2), hair, 'ponytailA', [0, -0.12, -0.02], [0.3, 0, 0]);
  rig.springBone('ponytailB', 'ponytailA', 'x', 45, 7);
  rig.bones.ponytailB.position.set(0, -0.24, 0.02);
  rig.mesh(GEO.capsule(0.032, 0.16), hair, 'ponytailB', [0, -0.1, 0], [0.2, 0, 0]);
  // scarf/cloth collar + cape on back (spring chain, 2 segments)
  rig.mesh(GEO.torus ? GEO.torus(0.13, 0.035, 5, 8) : new THREE.TorusGeometry(0.13, 0.035, 5, 8), cloth, 'neck', [0, 0.02, 0], [Math.PI / 2, 0, 0]);
  rig.springBone('capeA', 'chest', 'x', 40, 7.5);
  rig.bones.capeA.position.set(0, 0.02, -0.14);
  const capeMat = new THREE.MeshLambertMaterial({ color: tunicD, side: THREE.DoubleSide });
  const capeSeg1 = new THREE.Mesh(GEO.plane(0.34, 0.34), capeMat);
  capeSeg1.position.set(0, -0.17, -0.02); capeSeg1.rotation.x = 0.12;
  capeSeg1.castShadow = true; rig.bones.capeA.add(capeSeg1);
  rig.springBone('capeB', 'capeA', 'x', 30, 7);
  rig.bones.capeB.position.set(0, -0.33, -0.055);
  const capeSeg2 = new THREE.Mesh(GEO.plane(0.36, 0.36), capeMat);
  capeSeg2.position.set(0, -0.17, -0.015); capeSeg2.rotation.x = 0.05;
  capeSeg2.castShadow = true; rig.bones.capeB.add(capeSeg2);
  // limb capsules
  for (const side of ['L', 'R']) {
    rig.mesh(GEO.capsule(0.055, 0.3), cloth, 'hip' + side, [0, -0.2, 0]);
    rig.mesh(GEO.capsule(0.05, 0.28), skin, 'knee' + side, [0, -0.19, 0]);
    rig.mesh(GEO.box(0.1, 0.05, 0.2), tunicD, 'ankle' + side, [0, -0.03, 0.03]); // boot
    rig.mesh(GEO.capsule(0.05, 0.22), skin, 'shoulder' + side, [0, -0.14, 0]);
    rig.mesh(GEO.capsule(0.045, 0.2), skin, 'elbow' + side, [0, -0.13, 0]);
    rig.mesh(GEO.sphere(0.055), skin, 'wrist' + side, [0, -0.03, 0]);
  }
  // shoulder pads (metal accent)
  rig.mesh(GEO.sphere(0.09), PAL.bank.heroMetal, 'shoulderL', [0.02, 0.02, 0]).scale.set(1, 0.6, 1);
  rig.mesh(GEO.sphere(0.09), PAL.bank.heroMetal, 'shoulderR', [-0.02, 0.02, 0]).scale.set(1, 0.6, 1);
  // sword in right hand (scales up during attacks = anime trick, cheap & readable)
  rig.bone('swordPivot', 'wristR', 0, -0.05, 0.02);
  const sword = new THREE.Group();
  const blade = new THREE.Mesh(GEO.box(0.045, 0.85, 0.11), new THREE.MeshStandardMaterial({ color: PAL.bank.heroMetal, metalness: 0.7, roughness: 0.3 }));
  blade.position.y = 0.5; blade.castShadow = true;
  const guard = new THREE.Mesh(GEO.box(0.2, 0.05, 0.06), new THREE.MeshLambertMaterial({ color: PAL.bank.heroLeather }));
  guard.position.y = 0.06;
  const grip = new THREE.Mesh(GEO.cyl(0.028, 0.028, 0.16, 6), new THREE.MeshLambertMaterial({ color: PAL.bank.heroLeather }));
  grip.position.y = -0.04;
  sword.add(blade, guard, grip);
  sword.rotation.x = -Math.PI / 2 + 0.35; // blade angled forward-down at rest
  rig.bones.swordPivot.add(sword);
  rig.sword = sword; rig.blade = blade;
  // shield on left forearm
  const shield = new THREE.Mesh(new THREE.CircleGeometry(0.2, 9), new THREE.MeshLambertMaterial({ color: PAL.bank.enemyRust, side: THREE.DoubleSide }));
  shield.position.set(0.06, -0.12, 0.06); shield.rotation.set(0, 0.5, 0);
  rig.bones.elbowL.add(shield);
  rig.shield = shield;
  // glider fabric on back (shown when gliding)
  const glider = new THREE.Group();
  const wing = new THREE.Mesh(GEO.plane(1.5, 0.7), new THREE.MeshLambertMaterial({ color: PAL.bank.heroCloth, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
  wing.rotation.x = -Math.PI / 2 + 0.35; wing.position.y = 0.1;
  const spar = new THREE.Mesh(GEO.cyl(0.03, 0.03, 1.6, 5), new THREE.MeshLambertMaterial({ color: PAL.bank.woodLight }));
  spar.rotation.z = Math.PI / 2; spar.position.y = 0.02;
  glider.add(wing, spar); glider.position.set(0, 0.12, -0.2);
  rig.bones.chest.add(glider);
  glider.visible = false; rig.glider = glider;
  rig.root.traverse(o => { if (o.isMesh) o.receiveShadow = false; });
  return rig;
}

// ---------------- pose library ----------------
// A pose = function(phase, p) returning map of bone->euler targets.
// p carries speed/params. Mixer applies with per-bone smoothing.
const POSES = {
  idle(t, p) {
    const b = {};
    const br = Math.sin(t * 1.6) * 0.02;
    b.chest = [0.04 + br * 0.5, Math.sin(t * 0.5) * 0.03, 0];
    b.head = [br, Math.sin(t * 0.4 + 1) * 0.08, 0];
    b.shoulderL = [0.05, 0, -0.12 - br]; b.shoulderR = [0.05, 0, 0.12 + br];
    b.elbowL = [-0.25, 0, 0]; b.elbowR = [-0.25, 0, 0];
    b.hipL = [0, 0, -0.03]; b.hipR = [-0.05, 0, 0.03];
    b.kneeL = [0.05, 0, 0]; b.kneeR = [0.1, 0, 0];
    b.hips = [0, 0, Math.sin(t * 0.8) * 0.01];
    return b;
  },
  walk(t, p) {
    const sp = MATH.clamp(p.speed / 1.8, 0, 1);
    const w = t * (4 + sp * 3);
    const amp = 0.5 * sp;
    const b = {};
    b.hipL = [Math.sin(w) * amp, 0, -0.04]; b.hipR = [Math.sin(w + Math.PI) * amp, 0, 0.04];
    b.kneeL = [Math.max(0, -Math.sin(w)) * amp * 1.4 + 0.05, 0, 0];
    b.kneeR = [Math.max(0, -Math.sin(w + Math.PI)) * amp * 1.4 + 0.05, 0, 0];
    b.ankleL = [-Math.sin(w) * amp * 0.4, 0, 0]; b.ankleR = [-Math.sin(w + Math.PI) * amp * 0.4, 0, 0];
    b.shoulderL = [Math.sin(w + Math.PI) * amp * 0.8, 0, -0.1];
    b.shoulderR = [Math.sin(w) * amp * 0.8, 0, 0.1];
    b.elbowL = [-0.35 - Math.max(0, Math.sin(w + Math.PI)) * 0.25 * sp, 0, 0];
    b.elbowR = [-0.35 - Math.max(0, Math.sin(w)) * 0.25 * sp, 0, 0];
    b.chest = [0.08 + sp * 0.06, Math.sin(w) * 0.05 * sp, 0];
    b.hips = [0, 0, Math.sin(w * 2) * 0.02 * sp];
    return b;
  },
  run(t, p) {
    const w = t * 9;
    const b = POSES.walk(t, { speed: 2.4 });
    b.chest = [0.22, Math.sin(w) * 0.06, 0];
    b.hipL[0] = Math.sin(w) * 0.85; b.hipR[0] = Math.sin(w + Math.PI) * 0.85;
    b.kneeL[0] = Math.max(0, -Math.sin(w)) * 1.2 + 0.15; b.kneeR[0] = Math.max(0, -Math.sin(w + Math.PI)) * 1.2 + 0.15;
    b.shoulderL[0] = Math.sin(w + Math.PI) * 0.8; b.shoulderR[0] = Math.sin(w) * 0.8;
    b.elbowL[0] = -0.9; b.elbowR[0] = -0.9;
    return b;
  },
  sprint(t, p) {
    const w = t * 11.5;
    const b = POSES.run(t, p);
    b.chest = [0.38, Math.sin(w) * 0.08, 0];
    b.head = [-0.25, 0, 0];
    b.hipL[0] = Math.sin(w) * 1.05; b.hipR[0] = Math.sin(w + Math.PI) * 1.05;
    b.kneeL[0] = Math.max(0, -Math.sin(w)) * 1.6 + 0.2; b.kneeR[0] = Math.max(0, -Math.sin(w + Math.PI)) * 1.6 + 0.2;
    b.elbowL[0] = -1.4; b.elbowR[0] = -1.4;
    return b;
  },
  jumpApex(t, p) {
    return {
      hipL: [-0.5, 0, -0.1], hipR: [0.3, 0, 0.1], kneeL: [1.1, 0, 0], kneeR: [0.5, 0, 0],
      shoulderL: [-2.4, 0, -0.3], shoulderR: [-2.4, 0, 0.3], elbowL: [-0.4, 0, 0], elbowR: [-0.4, 0, 0],
      chest: [-0.1, 0, 0], head: [0.15, 0, 0], ankleL: [0.4, 0, 0], ankleR: [0.3, 0, 0],
    };
  },
  fall(t, p) {
    const f = Math.sin(t * 6) * 0.06;
    return {
      hipL: [-0.25 + f, 0, -0.12], hipR: [0.15 - f, 0, 0.12], kneeL: [0.6, 0, 0], kneeR: [0.35, 0, 0],
      shoulderL: [-1.9, 0, -0.5], shoulderR: [-1.9, 0, 0.5], elbowL: [-0.6, 0, 0], elbowR: [-0.6, 0, 0],
      chest: [0.15, 0, 0], head: [-0.1, 0, 0],
    };
  },
  glide(t, p) {
    const sway = Math.sin(t * 2.2) * 0.08;
    return {
      shoulderL: [-1.35 + sway, 0, -0.55], shoulderR: [-1.35 - sway, 0, 0.55],
      elbowL: [-0.15, 0, 0.1], elbowR: [-0.15, 0, -0.1],
      hipL: [0.25, 0, -0.06], hipR: [0.25, 0, 0.06], kneeL: [0.5, 0, 0], kneeR: [0.5, 0, 0],
      chest: [0.1, sway * 0.6, 0], head: [-0.2, 0, 0], ankleL: [0.3, 0, 0], ankleR: [0.3, 0, 0],
    };
  },
  landCrouch(t, p) {
    return { hipL: [-0.5, 0, -0.1], hipR: [-0.5, 0, 0.1], kneeL: [1.2, 0, 0], kneeR: [1.2, 0, 0], shoulderL: [-0.6, 0, -0.2], shoulderR: [-0.6, 0, 0.2], chest: [0.4, 0, 0], head: [-0.2, 0, 0], ankleL: [0.5, 0, 0], ankleR: [0.5, 0, 0] };
  },
  climb(t, p) {
    const c = t * (2.2 + p.climbSpeed * 3);
    const reach = Math.sin(c);
    return {
      shoulderL: [-2.2 + reach * 0.5, 0, -0.35], shoulderR: [-2.2 - reach * 0.5, 0, 0.35],
      elbowL: [-0.5 - Math.max(0, reach) * 0.4, 0, 0], elbowR: [-0.5 + Math.min(0, reach) * 0.4, 0, 0],
      hipL: [-0.3 + Math.min(0, reach) * 0.4, 0, -0.25], hipR: [-0.3 - Math.max(0, reach) * 0.4, 0, 0.25],
      kneeL: [0.9 - Math.min(0, reach) * 0.5, 0, 0], kneeR: [0.9 + Math.max(0, reach) * 0.5, 0, 0],
      ankleL: [0.5, 0, 0], ankleR: [0.5, 0, 0],
      chest: [0.25, 0, 0], head: [-0.35, 0, 0],
    };
  },
  swim(t, p) {
    const s = t * 5;
    return {
      shoulderL: [-2.6 + Math.sin(s) * 0.8, 0, -0.3], shoulderR: [-2.6 + Math.sin(s + Math.PI) * 0.8, 0, 0.3],
      elbowL: [-0.3, 0, 0], elbowR: [-0.3, 0, 0],
      hipL: [Math.sin(s * 1.3) * 0.4, 0, -0.1], hipR: [Math.sin(s * 1.3 + Math.PI) * 0.4, 0, 0.1],
      kneeL: [0.4, 0, 0], kneeR: [0.4, 0, 0],
      chest: [-1.15, 0, 0], head: [0.5, 0, 0],
    };
  },
  attack1(t01, p) { // horizontal slash right->left, sword scales for anime extension
    const e = t01 < 0.3 ? MATH.smoothstep(0, 0.3, t01) : 1;
    const sw = MATH.smoothstep(0.25, 0.6, t01);
    return {
      _swordScale: 1 + e * 0.6,
      shoulderR: [-1.2 + sw * 1.9, 0.4 - sw * 1.2, 0.9 - sw * 1.8],
      elbowR: [-0.9 + sw * 0.5, 0, 0],
      chest: [0.1, -0.5 + sw * 1.1, 0], head: [0, -0.2 + sw * 0.5, 0],
      shoulderL: [0.3, 0, -0.4], elbowL: [-0.8, 0, 0],
      hipL: [-0.15, 0, -0.05], hipR: [0.25, 0, 0.05], kneeR: [0.4, 0, 0],
    };
  },
  attack2(t01, p) { // diagonal up-left -> down-right followthrough
    const sw = MATH.smoothstep(0.2, 0.55, t01);
    return {
      _swordScale: 1.4 + sw * 0.5,
      shoulderR: [0.6 - sw * 2.6, -0.6 + sw * 1.4, 1.2 - sw * 2.2],
      elbowR: [-1.2 + sw * 0.8, 0, 0],
      chest: [0.05, 0.6 - sw * 1.4, 0], head: [0, 0.25 - sw * 0.6, 0],
      shoulderL: [-0.4, 0, -0.3], elbowL: [-1.0, 0, 0],
      hipR: [-0.3, 0, 0.1], kneeR: [0.7, 0, 0], hipL: [0.3, 0, -0.05],
    };
  },
  attack3(t01, p) { // overhead slam with hop
    const wind = MATH.smoothstep(0, 0.35, t01);
    const slam = MATH.smoothstep(0.35, 0.62, t01);
    return {
      _swordScale: 1.2 + wind * 0.8,
      shoulderR: [-2.6 + slam * 2.9, 0, 0.15], shoulderL: [-2.4 + slam * 2.6, 0, -0.15],
      elbowR: [-0.4 + slam * 0.3, 0, 0], elbowL: [-0.4, 0, 0],
      chest: [-0.35 + slam * 0.85, 0, 0], head: [0.3 - slam * 0.5, 0, 0],
      hipL: [-0.4 - slam * 0.2, 0, -0.08], hipR: [0.3 - slam * 0.4, 0, 0.08],
      kneeL: [0.8, 0, 0], kneeR: [0.5 + slam * 0.4, 0, 0],
    };
  },
  perfect(t01, p) { // deflect flourish: short upward parry with shield
    const s = MATH.smoothstep(0.1, 0.4, t01);
    return {
      shoulderL: [-0.4 - s * 1.6, 0.3, -0.6], elbowL: [-1.4 + s * 0.6, 0, 0],
      chest: [0, 0.35 - s * 0.7, 0], head: [0, 0.15 - s * 0.3, 0],
      shoulderR: [-0.8, 0, 0.3], elbowR: [-1.2, 0, 0],
    };
  },
  hurt(t01, p) {
    const s = Math.exp(-t01 * 8) * Math.sin(t01 * 30);
    return {
      chest: [-0.3 + s * 0.2, s * 0.2, 0], head: [0.4, 0, 0],
      shoulderL: [0.5, 0, -0.5], shoulderR: [0.5, 0, 0.5], elbowL: [-0.6, 0, 0], elbowR: [-0.6, 0, 0],
      hipL: [0.2, 0, -0.1], hipR: [0.2, 0, 0.1], kneeL: [0.5, 0, 0], kneeR: [0.5, 0, 0],
    };
  },
  death(t01, p) {
    const s = MATH.smoothstep(0, 0.7, t01);
    return {
      hips: [0, 0, s * 0.4], chest: [-0.2 * s, 0, s * 0.3], head: [0.4 * s, 0, 0],
      shoulderL: [0.6 * s, 0, -0.8 * s], shoulderR: [0.6 * s, 0, 0.8 * s],
      elbowL: [-0.3, 0, 0], elbowR: [-0.3, 0, 0],
      hipL: [-0.4 * s, 0, -0.2], hipR: [0.3 * s, 0, 0.2], kneeL: [0.9 * s, 0, 0], kneeR: [0.4 * s, 0, 0],
    };
  },
  mount(t01, p) {
    return {
      hipL: [-1.0, 0, -0.15], hipR: [-1.0, 0, 0.15], kneeL: [1.3, 0, 0], kneeR: [1.3, 0, 0],
      ankleL: [0.5, 0, 0], ankleR: [0.5, 0, 0],
      chest: [0.18, 0, 0], head: [-0.1, 0, 0],
      shoulderL: [-0.15, 0, -0.25], shoulderR: [-0.15, 0, 0.25], elbowL: [-0.7, 0, 0], elbowR: [-0.7, 0, 0],
    };
  },
  push(t01, p) {
    const w = Math.sin(t01 * 10) * 0.05;
    return {
      chest: [0.5, 0, 0], head: [-0.4, 0, 0],
      shoulderL: [-1.3 + w, 0, -0.2], shoulderR: [-1.3 - w, 0, 0.2], elbowL: [-0.1, 0, 0], elbowR: [-0.1, 0, 0],
      hipL: [-0.55, 0, -0.1], hipR: [-0.55, 0, 0.1], kneeL: [0.9, 0, 0], kneeR: [0.9, 0, 0], ankleL: [0.4, 0, 0], ankleR: [0.4, 0, 0],
    };
  },
};

// ---------------- mixer ----------------
class AnimMixer {
  constructor(rig) {
    this.rig = rig;
    this.state = 'idle';
    this.time = 0;
    this.blend = 1;           // 0..1 weight of current state over previous
    this.prev = 'idle';
    this.prevTime = 0;
    this.params = { speed: 0, climbSpeed: 0 };
    this.oneShot = null;      // {name, dur, t, next}
    this._cur = {};           // accumulated euler per bone
  }

  play(name, opts = {}) {
    if (name === this.state && !opts.force) return;
    if (opts.oneShot) {
      this.oneShot = { name, dur: opts.dur || 0.5, t: 0, speed: opts.speed || 1, next: opts.next || null };
      return;
    }
    this.prev = this.state; this.prevTime = this.time;
    this.state = name; this.blend = 0;
    this.blendRate = opts.blendRate || 12;
  }

  trigger(name, dur, next) { this.play(name, { oneShot: true, dur, next }); }

  update(dt, params) {
    Object.assign(this.params, params);
    this.time += dt;
    this.blend = Math.min(1, this.blend + dt * this.blendRate);
    const poseNow = (POSES[this.state] || POSES.idle)(this.time, this.params);
    let target = poseNow;
    if (this.oneShot) {
      const os = this.oneShot;
      os.t += dt * os.speed;
      const t01 = MATH.clamp(os.t / os.dur, 0, 1);
      const shotPose = (POSES[os.name] || (() => ({})))(t01, this.params);
      // one-shots override fully but ease back at tail
      target = shotPose;
      if (t01 >= 1) {
        this.oneShot = null;
        if (os.next) this.play(os.next, { blendRate: 10 });
      }
    } else if (this.blend < 1) {
      const prevPose = (POSES[this.prev] || POSES.idle)(this.prevTime + dt, this.params);
      target = {};
      const keys = new Set([...Object.keys(prevPose), ...Object.keys(poseNow)]);
      for (const k of keys) {
        const a = prevPose[k] || poseNow.idle?.[k] || [0, 0, 0];
        const b = poseNow[k] || prevPose[k];
        target[k] = [MATH.lerp(a[0], b[0], this.blend), MATH.lerp(a[1], b[1], this.blend), MATH.lerp(a[2], b[2], this.blend)];
      }
    }
    // apply with light smoothing to kill pops
    const B = this.rig.bones;
    for (const k in target) {
      if (k === '_swordScale') { this.rig.sword.scale.setScalar(MATH.damp(this.rig.sword.scale.x, target[k], 30, dt)); continue; }
      const bone = B[k]; if (!bone) continue;
      const v = target[k];
      bone.rotation.x = MATH.damp(bone.rotation.x, v[0], 34, dt);
      bone.rotation.y = MATH.damp(bone.rotation.y, v[1], 34, dt);
      bone.rotation.z = MATH.damp(bone.rotation.z, v[2], 34, dt);
    }
    // root bob from pose (hips y handled by controller mostly; small here)
  }
}
