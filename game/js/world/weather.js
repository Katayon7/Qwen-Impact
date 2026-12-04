// ============================================================
// WEATHER — slow state machine (clear -> overcast -> rain ->
// storm -> clearing) driven by a seeded RNG with mean durations.
// Exposes: storm 0..1 (consumed by sky/water/fx), windBias,
// wetness (post-process sheen + audio bed in main), lightning.
// Research: BotW weather reads from the SKY first — big soft
// cloud-darkening before drops land; we ramp `storm` slowly
// (~40s in, ~30s out) and only then enable rain particles.
// ============================================================
class Weather {
  constructor(scene, rng) {
    this.scene = scene;
    this.rng = rng;
    this.storm = 0;         // 0 clear .. 1 full storm
    this.target = 0;
    this.state = 'clear';
    this.stateT = 0;
    this.stateDur = 60 + rng.range(0, 120);
    this.windBias = 0;
    this.wetness = 0;
    this._lightningT = 0;
    this._rainGroup = new THREE.Group();
    this._rainGroup.frustumCulled = false;
    scene.add(this._rainGroup);
    // rain: one instanced streak mesh re-parented around camera
    const rg = new THREE.PlaneGeometry(0.02, 0.55);
    const rm = new THREE.MeshBasicMaterial({ color: 0xbfd4e8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.rain = new THREE.InstancedMesh(rg, rm, 900);
    this.rain.frustumCulled = false;
    this._rp = []; // per-drop local offsets & speeds
    for (let i = 0; i < 900; i++) this._rp.push({ x: Math.random() - 0.5, y: Math.random(), z: Math.random() - 0.5, s: 0.7 + Math.random() * 0.6 });
    this._rm4 = new THREE.Matrix4();
    this._rv = new THREE.Vector3();
    this._rq = new THREE.Quaternion();
    this._rs = new THREE.Vector3(1, 1, 1);
    this._rainGroup.add(this.rain);
    this.onLightning = null;
  }

  update(dt, t, camPos, fx) {
    this.stateT += dt;
    if (this.stateT > this.stateDur) {
      this.stateT = 0;
      const R = this.rng;
      const next = {
        clear: R.chance(0.55) ? 'overcast' : 'clear',
        overcast: R.chance(0.5) ? 'rain' : 'clear',
        rain: R.chance(0.45) ? 'storm' : 'overcast',
        storm: 'clearing',
        clearing: 'clear',
      }[this.state];
      this.state = next;
      this.stateDur = { clear: 70 + R.range(0, 140), overcast: 50 + R.range(0, 80), rain: 40 + R.range(0, 60), storm: 25 + R.range(0, 30), clearing: 20 + R.range(0, 15) }[next];
      emitterGlobal && emitterGlobal.emit('weatherChanged', { state: next });
    }
    const target = { clear: 0, overcast: 0.25, rain: 0.6, storm: 1, clearing: 0.15 }[this.state];
    const rate = this.state === 'storm' ? 1 / 40 : this.state === 'clearing' ? 1 / 22 : 1 / 30;
    this.storm = MATH.clamp(this.storm + Math.sign(target - this.storm) * rate * dt * 3, Math.min(target, this.storm), Math.max(target, this.storm));
    this.storm = MATH.damp(this.storm, target, rate * 3, dt);
    this.windBias = Math.sin(t * 0.7) * 0.4 + this.storm * 0.8;
    this.wetness = MATH.damp(this.wetness, this.storm > 0.5 ? 1 : this.storm > 0.3 ? 0.5 : 0, 0.15, dt);

    // ---- rain particles follow camera box ----
    const active = this.storm > 0.42;
    this.rain.material.opacity = MATH.clamp((this.storm - 0.42) * 2.2, 0, 0.5);
    this.rain.visible = active;
    if (active) {
      const w = fx.windAt(camPos);
      const slantX = MATH.clamp(w.x * 0.06, -0.35, 0.35), slantZ = MATH.clamp(w.z * 0.06, -0.35, 0.35);
      this._rp.forEach((d, i) => {
        d.y -= dt * (14 + this.storm * 10) * d.s / 12;
        if (d.y < 0) d.y += 1;
        const px = camPos.x + d.x * 46 + slantX * (1 - d.y) * 12;
        const py = camPos.y + 8 - (1 - d.y) * 16;
        const pz = camPos.z + d.z * 46 + slantZ * (1 - d.y) * 12;
        this._rv.set(px, py, pz);
        this._rq.setFromEuler(new THREE.Euler(0, Math.atan2(slantX, slantZ), 0));
        this._rs.set(1, 1 + this.storm, 1);
        this._rm4.compose(this._rv, this._rq, this._rs);
        this.rain.setMatrixAt(i, this._rm4);
      });
      this.rain.instanceMatrix.needsUpdate = true;
      // splash pips on ground near player handled by FX via rainTick
      if (Math.random() < dt * this.storm * 20 && fx) fx.puffDust(camPos.clone().setY(fx.terrain.height(camPos.x, camPos.z)), 1, 6, 0x9fb4c8);
    }

    // ---- lightning ----
    this._lightningT -= dt;
    if (this.storm > 0.75 && this._lightningT <= 0) {
      this._lightningT = 4 + Math.random() * 12;
      if (this.onLightning) this.onLightning();
      fx && fx.kick(0.15);
    }
  }
}
