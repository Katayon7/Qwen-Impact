// ============================================================
// FX — particle director, wind system, hit-stop, screen shake.
// Research applied (Overwatch VFX GDC: "readable in <100ms"):
//  - additive tiny QUADS from one pooled InstancedMesh per layer
//    (no spheres, no per-particle objects => zero GC churn)
//  - every emitter also writes to a shared uniform block so world
//    shaders (grass/water/terrain sparkle) stay coherent with it
//  - hit-stop 60-80ms on strong hits (UE fighting-game practice):
//    freezes gameplay sim but keeps camera/VFX running at reduced
//    speed, which is what sells impact without feeling laggy.
// Layers: spark, dust, smoke, ember, petal, splash, magic, wisps.
// ============================================================

let hitStop = 0; // global sim freeze timer (player/enemies check this)

class ParticleLayer {
  constructor(scene, opts) {
    this.max = opts.max;
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false, side: THREE.DoubleSide, opacity: 1,
    });
    if (opts.softTexture) {
      // radial falloff generated procedurally -> no external asset
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const g = c.getContext('2d');
      const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.4, 'rgba(255,255,255,0.55)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
      mat.map = new THREE.CanvasTexture(c);
    }
    this.mesh = new THREE.InstancedMesh(geo, mat, opts.max);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color(0xffffff)); // init instanceColor buffer
    scene.add(this.mesh);
    // SoA pools for cache-friendly stepping
    this.px = new Float32Array(this.max); this.py = new Float32Array(this.max); this.pz = new Float32Array(this.max);
    this.vx = new Float32Array(this.max); this.vy = new Float32Array(this.max); this.vz = new Float32Array(this.max);
    this.life = new Float32Array(this.max); this.maxLife = new Float32Array(this.max);
    this.size0 = new Float32Array(this.max); this.size1 = new Float32Array(this.max);
    this.r = new Float32Array(this.max); this.g = new Float32Array(this.max); this.b = new Float32Array(this.max);
    this.drag = new Float32Array(this.max); this.grav = new Float32Array(this.max);
    this.spin = new Float32Array(this.max); this.rot = new Float32Array(this.max);
    this.count = 0;
    this._dummy = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._col = new THREE.Color();
    this.billboard = opts.billboard !== false;
    this.fadeIn = opts.fadeIn || 0.12;
  }

  spawn(o) {
    let i = this.count;
    if (i >= this.max) { i = (this._rr = ((this._rr || 0) + 1) % this.max); } // recycle round-robin
    else this.count++;
    this.px[i] = o.x; this.py[i] = o.y; this.pz[i] = o.z;
    this.vx[i] = o.vx || 0; this.vy[i] = o.vy || 0; this.vz[i] = o.vz || 0;
    this.maxLife[i] = this.life[i] = o.life;
    this.size0[i] = o.s0; this.size1[i] = o.s1 ?? o.s0 * 0.2;
    this.r[i] = o.c.r; this.g[i] = o.c.g; this.b[i] = o.c.b;
    this.drag[i] = o.drag ?? 1.2; this.grav[i] = o.grav ?? 0;
    this.spin[i] = o.spin ?? 0; this.rot[i] = Math.random() * 6.28;
    return i;
  }

  update(dt, camQuat, wind) {
    let n = this.count;
    const m = this.mesh, d = this._dummy, q = this._q, e = this._e, v = this._v, col = this._col;
    for (let i = 0; i < n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        // swap-remove (hide by scaling to 0)
        const last = --n;
        if (i !== last) {
          this.px[i] = this.px[last]; this.py[i] = this.py[last]; this.pz[i] = this.pz[last];
          this.vx[i] = this.vx[last]; this.vy[i] = this.vy[last]; this.vz[i] = this.vz[last];
          this.life[i] = this.life[last]; this.maxLife[i] = this.maxLife[last];
          this.size0[i] = this.size0[last]; this.size1[i] = this.size1[last];
          this.r[i] = this.r[last]; this.g[i] = this.g[last]; this.b[i] = this.b[last];
          this.drag[i] = this.drag[last]; this.grav[i] = this.grav[last];
          this.spin[i] = this.spin[last]; this.rot[i] = this.rot[last];
        }
        i--; continue;
      }
      const t = 1 - this.life[i] / this.maxLife[i]; // 0..1 age
      // integrate
      this.vy[i] += this.grav[i] * dt;
      this.vx[i] += wind.x * this.drag[i] * 0.35 * dt;
      this.vz[i] += wind.z * this.drag[i] * 0.35 * dt;
      const dg = Math.exp(-this.drag[i] * dt);
      this.vx[i] *= dg; this.vz[i] *= dg;
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      this.rot[i] += this.spin[i] * dt;
      const s = MATH.lerp(this.size0[i], this.size1[i], t);
      v.set(this.px[i], this.py[i], this.pz[i]);
      if (this.billboard) q.copy(camQuat);
      else { e.set(0, this.rot[i], this.rot[i] * 0.3); q.setFromEuler(e); }
      // alpha via color premultiply-ish (basic mat has no per-instance alpha; fade by darkening toward black w/ additive, or shrink w/ normal blend)
      let a = t < this.fadeIn ? t / this.fadeIn : 1 - (t - this.fadeIn) / (1 - this.fadeIn);
      a = MATH.clamp(a, 0, 1);
      d.compose(v, q, _s.set(s, s, s));
      m.setMatrixAt(i, d);
      col.setRGB(this.r[i] * a, this.g[i] * a, this.b[i] * a);
      m.setColorAt(i, col);
    }
    // hide leftovers
    for (let i = n; i < this._shown || 0; i++) { m.setMatrixAt(i, _zeroM); }
    this._shown = Math.max(n, this._shown || 0);
    m.count = Math.max(m.count, n); // keep draw range stable-ish
    if (n < m.count) { for (let i = n; i < m.count; i++) m.setMatrixAt(i, _zeroM); }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    this.count = n;
  }
}
const _s = new THREE.Vector3(1, 1, 1);
const _zeroM = new THREE.Matrix4().makeScale(0, 0, 0);

class FXSystem {
  constructor(scene, terrain) {
    this.scene = scene; this.terrain = terrain;
    this.time = 0;
    // expose singleton for classic-script helpers (Post, Weather use bare FX)
    window.FX = this;
    // shared uniforms consumed by terrain/water/scenery shaders
    this.sharedUniforms = { uTime: { value: 0 } };
    this.windUniforms = {
      uTime: this.sharedUniforms.uTime,
      uWind: { value: new THREE.Vector2(1, 0.3) },
      uGust: { value: 0 },
    };
    this.gust = new Spring(6, 4); // slow gust envelope driving uGust
    this._gustTarget = 0; this._gustTimer = 0;
    this.windDir = new THREE.Vector2(1, 0.3);
    this.windSpeed = 1.4;

    this.layers = {
      spark: new ParticleLayer(scene, { max: 220, additive: true }),
      ember: new ParticleLayer(scene, { max: 260, additive: true, softTexture: true }),
      smoke: new ParticleLayer(scene, { max: 200, additive: false, softTexture: true, fadeIn: 0.25 }),
      dust: new ParticleLayer(scene, { max: 160, additive: false, softTexture: true }),
      splash: new ParticleLayer(scene, { max: 180, additive: false, softTexture: true }),
      magic: new ParticleLayer(scene, { max: 300, additive: true, softTexture: true }),
      petal: new ParticleLayer(scene, { max: 240, additive: false, billboard: true }),
      firefly: new ParticleLayer(scene, { max: 120, additive: true, softTexture: true }),
    };
    this.shake = { amp: 0, freq: 22, decay: 6, seed: Math.random() * 100 };
    this._wisprTimer = 0;
    this._firefliesOn = 0;
  }

  windAt(p) {
    // spatially-varying wind: base dir + slow curl-ish noise
    const t = this.time;
    const wob = Math.sin(p.x * 0.02 + t * 0.6) * Math.cos(p.z * 0.023 - t * 0.5);
    const s = this.windSpeed * (0.7 + 0.5 * wob) + this.gust.value * 3;
    return { x: this.windDir.x * s, z: this.windDir.y * s, y: wob * 0.4 };
  }

  kick(amp, dur = 0.35) { this.shake.amp = Math.min(1.4, this.shake.amp + amp); this.shake.dur = dur; }

  stop(ms) { hitStop = Math.max(hitStop, ms / 1000); }

  // ---- event-driven emitters (wired in main.js) ----
  burstSparks(pos, dir, colHex, n = 14, power = 1) {
    const c = new THREE.Color(colHex);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, el = Math.random() * 1.2;
      const sp = (2 + Math.random() * 7) * power;
      this.layers.spark.spawn({
        x: pos.x, y: pos.y, z: pos.z,
        vx: Math.cos(a) * sp * 0.7 + dir.x * sp * 0.6, vy: Math.sin(el) * sp * 0.8, vz: Math.sin(a) * sp * 0.7 + dir.z * sp * 0.6,
        life: 0.25 + Math.random() * 0.3, s0: 0.09 + Math.random() * 0.07, s1: 0.01,
        c, grav: -9, drag: 3,
      });
    }
  }
  puffDust(pos, n = 6, spread = 1, colHex = 0xb9a988) {
    const c = new THREE.Color(colHex);
    for (let i = 0; i < n; i++) {
      this.layers.dust.spawn({
        x: pos.x + (Math.random() - 0.5) * spread, y: pos.y + 0.05, z: pos.z + (Math.random() - 0.5) * spread,
        vx: (Math.random() - 0.5) * 1.4, vy: 0.5 + Math.random() * 1.1, vz: (Math.random() - 0.5) * 1.4,
        life: 0.5 + Math.random() * 0.5, s0: 0.25, s1: 1.1, c, grav: 0.4, drag: 2.2,
      });
    }
  }
  ringMagic(pos, colHex, n = 26, up = 2.2, r = 1.6) {
    const c = new THREE.Color(colHex);
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      this.layers.magic.spawn({
        x: pos.x + Math.cos(a) * r, y: pos.y + 0.1, z: pos.z + Math.sin(a) * r,
        vx: Math.cos(a) * 0.6, vy: up * (0.6 + Math.random() * 0.8), vz: Math.sin(a) * 0.6,
        life: 0.8 + Math.random() * 0.7, s0: 0.16, s1: 0.02, c, grav: 1.2, drag: 1.6,
      });
    }
  }
  splash(pos, big) {
    const c = new THREE.Color(PAL.bank.waterFoam);
    const n = big ? 26 : 10;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = (big ? 3 : 1.6) * (0.4 + Math.random());
      this.layers.splash.spawn({
        x: pos.x, y: this.terrain.seaLevel + 0.05, z: pos.z,
        vx: Math.cos(a) * sp, vy: 2.5 + Math.random() * (big ? 4 : 2), vz: Math.sin(a) * sp,
        life: 0.4 + Math.random() * 0.35, s0: 0.14, s1: 0.03, c, grav: -12, drag: 0.6,
      });
    }
  }

  step(dt, weather) {
    this.time += dt;
    this.sharedUniforms.uTime.value = this.time;
    // wind evolution: slowly rotating direction + gust envelopes
    this._gustTimer -= dt;
    if (this._gustTimer <= 0) {
      this._gustTimer = 2.5 + Math.random() * 4;
      this._gustTarget = Math.random() < 0.5 ? 0 : 0.5 + Math.random() * 0.8;
    }
    const stormBoost = weather ? weather.storm * 1.4 : 0;
    const gv = this.gust.update(this._gustTarget + stormBoost, dt);
    this.windUniforms.uGust.value = MATH.clamp(gv, 0, 2);
    const ang = Math.sin(this.time * 0.03) * 0.9 + (weather && weather.windBias || 0);
    this.windDir.set(Math.cos(ang), Math.sin(ang));
    this.windSpeed = 1.2 + (weather ? weather.storm * 5 : 0) + Math.abs(gv) * 1.5;
    this.windUniforms.uWind.value.set(this.windDir.x, this.windDir.y);
    // shake decay
    this.shake.amp = Math.max(0, this.shake.amp - dt * (this.shake.amp > 0.5 ? 3.2 : 5));
  }

  shakeOffset(out) {
    if (this.shake.amp <= 0.001) return out.set(0, 0, 0);
    const t = this.time * this.shake.freq + this.shake.seed;
    const a = this.shake.amp * this.shake.amp; // quadratic feels snappier
    out.set(
      Math.sin(t * 1.7) * a * 0.22,
      Math.sin(t * 2.3 + 1.7) * a * 0.18,
      Math.cos(t * 1.3) * a * 0.22);
    return out;
  }

  update(dt, camQuat, playerPos, nightMix) {
    const w = this.windAt(playerPos);
    const windV = { x: w.x, z: w.z };
    for (const k in this.layers) this.layers[k].update(dt, camQuat, windV);
    // ambient petals drifting near player (meadow/autumn trees)
    const pl = this.layers.petal;
    if (pl.count < 90 && Math.random() < dt * 14) {
      const a = Math.random() * Math.PI * 2, r = 14 + Math.random() * 22;
      const biome = this.terrain.biome(playerPos.x + Math.cos(a) * r, playerPos.z + Math.sin(a) * r);
      const c = new THREE.Color(biome === 'forest' ? 0xdfe9c9 : 0xe8c9a0);
      pl.spawn({
        x: playerPos.x + Math.cos(a) * r, y: playerPos.y + 5 + Math.random() * 6, z: playerPos.z + Math.sin(a) * r,
        vx: 0, vy: -0.7, vz: 0, life: 7 + Math.random() * 4, s0: 0.09, s1: 0.09, c, drag: 2.5, spin: 2,
      });
    }
    // fireflies at night near meadow/forest
    const ff = this.layers.firefly;
    this._ffTimer = (this._ffTimer || 0) - dt;
    if (nightMix > 0.5 && this._ffTimer <= 0 && ff.count < 70) {
      this._ffTimer = 0.15;
      const a = Math.random() * Math.PI * 2, r = 6 + Math.random() * 26;
      ff.spawn({
        x: playerPos.x + Math.cos(a) * r, y: playerPos.y + 0.6 + Math.random() * 1.8, z: playerPos.z + Math.sin(a) * r,
        vx: (Math.random() - 0.5) * 0.4, vy: 0.1, vz: (Math.random() - 0.5) * 0.4,
        life: 2.5 + Math.random() * 3, s0: 0.07, s1: 0.07, c: new THREE.Color(PAL.bank.runeGold), drag: 4,
      });
    }
  }
}
