// ============================================================
// FX2 — world-space effect actors that need lifecycle management
// (pooled meshes, not per-particle objects): arrows, shockwave
// rings, fire & burnable-grass chemistry, torch flames.
// Research: BotW "chemistry engine" mini-adoption — fire spreads
// through grass patches, wind steers the front; extinguished by
// rain (weather coupling). Pooled like ParticleLayer to stay GC-free.
// Depends on: THREE, PAL, MATH, FX (particles), Terrain.biome,
// Scenery.burnables/killGrass. Emitter events consumed: arrowLoosed,
// shockwave, lightning; player attacks ignite via game.tick calls.
// ============================================================

class Effects {
  constructor(scene, terrain, scenery, emitter, fx) {
    this.scene = scene; this.terrain = terrain; this.scenery = scenery;
    this.emitter = emitter; this.fx = fx;

    // ---- arrows pool ----
    this.arrows = [];
    const arrowGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.8, 4);
    arrowGeo.rotateX(Math.PI / 2); // +z forward
    this._arrowMat = new THREE.MeshLambertMaterial({ color: PAL.bank.woodDark });
    this._fletchMat = new THREE.MeshBasicMaterial({ color: PAL.bank.enemyBone });

    // ---- shockwave ring pool (colossus slam / boss landings) ----
    this.waves = [];
    this._waveMatBase = new THREE.MeshBasicMaterial({
      color: PAL.bank.runeGold, transparent: true, opacity: 0.8,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });

    // ---- fires: each fire = small pooled additive cone + emitters ----
    this.fires = [];
    this._fireMat = new THREE.MeshBasicMaterial({
      color: PAL.bank.fireOrange, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this._burnGrid = new Map(); // 'ix,iz' -> time of last ignition attempt

    // ---- interact beacon pulses (activated shrines) ----
    this.pulses = [];

    // wire events
    emitter.on('arrowLoosed', (d) => this.spawnArrow(d.from, d.target, d.shooter));
    emitter.on('shockwave', (d) => this.spawnWave(d.pos, d.radius || 8, d.dmg || 1, d.playerSource || null));
    emitter.on('lightning', (d) => this._lightningFire(d));
  }

  // ---------------- ARROWS ----------------
  spawnArrow(from, target, shooter) {
    let a = this.arrows.find(x => !x.live);
    if (!a) {
      if (this.arrows.length > 40) return;
      const g = new THREE.Group();
      const shaft = new THREE.Mesh(arrowGeoCache(), this._arrowMat);
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.12, 4), new THREE.MeshBasicMaterial({ color: 0x9aa0aa }));
      head.position.z = 0.45; head.rotation.x = Math.PI / 2;
      const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.16), this._fletchMat);
      fl.position.z = -0.36; fl.rotation.y = Math.PI / 2;
      g.add(shaft, head, fl);
      g.visible = false;
      this.scene.add(g);
      a = { live: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), mesh: g, stuck: 0 };
      this.arrows.push(a);
    }
    a.live = true; a.stuck = 0; a.mesh.visible = true;
    a.pos.copy(from);
    const dir = target.clone().sub(from);
    const dist = dir.length();
    dir.normalize();
    // ballistic lead: speed scales with range, add loft so it arcs
    const speed = MATH.clamp(28 + dist * 0.5, 30, 60);
    a.vel.copy(dir).multiplyScalar(speed);
    a.vel.y += dist * 0.012; // compensate drop roughly
    a.owner = shooter;
  }

  updateArrows(dt, player) {
    for (const a of this.arrows) {
      if (!a.live) continue;
      if (a.stuck > 0) {
        a.stuck -= dt;
        if (a.stuck <= 0) { a.live = false; a.mesh.visible = false; }
        continue;
      }
      a.vel.y -= 18 * dt;
      a.pos.addScaledVector(a.vel, dt);
      a.mesh.position.copy(a.pos);
      a.mesh.lookAt(a.pos.x + a.vel.x, a.pos.y + a.vel.y, a.pos.z + a.vel.z);
      // hit player? (capsule-ish sphere test)
      const dp = a.pos.distanceTo(player.pos.clone().setY(player.pos.y + 0.9));
      if (dp < 0.55 && player.state !== 'dead') {
        // parry deflection: deflect back if parry window open
        if (player.parryWindow > 0) {
          a.vel.copy(a.pos).sub(player.pos).setY(0.2).normalize().multiplyScalar(30);
          a.owner = 'deflected';
          this.emitter.emit('perfectParry', { pos: a.pos.clone(), kind: 'arrow' });
          continue;
        }
        this.emitter.emit('arrowHitPlayer', {});
        player.damage(1, 'arrow', a.pos.clone());
        a.live = false; a.mesh.visible = false;
        continue;
      }
      // ground stick
      const g = this.terrain.height(a.pos.x, a.pos.z);
      if (a.pos.y <= g + 0.05) {
        a.pos.y = g + 0.02; a.mesh.position.copy(a.pos);
        a.stuck = 8; a.vel.set(0, 0, 0);
        this.fx.puffDust(a.pos, 2, 0.2, 0xa89b6a);
      }
      if (Math.hypot(a.pos.x, a.pos.z) > 250) { a.live = false; a.mesh.visible = false; }
    }
  }

  // ---------------- SHOCKWAVES ----------------
  spawnWave(pos, radius, dmg, source) {
    let w = this.waves.find(x => !x.live);
    if (!w) {
      if (this.waves.length > 8) return;
      const geo = new THREE.RingGeometry(0.86, 1, 36);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, this._waveMatBase.clone());
      mesh.visible = false;
      this.scene.add(mesh);
      w = { live: false, mesh };
      this.waves.push(w);
    }
    w.live = true; w.t = 0; w.dur = 0.55; w.radius = radius; w.dmg = dmg; w.source = source;
    w.hitDone = false;
    w.baseY = Math.max(this.terrain.height(pos.x, pos.z), this.terrain.seaLevel) + 0.12;
    w.x = pos.x; w.z = pos.z;
    w.mesh.visible = true;
    w.mesh.position.set(pos.x, w.baseY, pos.z);
    w.mesh.material.color.setHex(source ? PAL.bank.shrineCyan : PAL.bank.runeGold);
  }

  updateWaves(dt, player) {
    for (const w of this.waves) {
      if (!w.live) continue;
      w.t += dt;
      const p = w.t / w.dur;
      if (p >= 1) { w.live = false; w.mesh.visible = false; continue; }
      const r = easeOutQuad(p) * w.radius;
      w.mesh.scale.set(r, 1, r);
      w.mesh.material.opacity = (1 - p) * 0.75;
      // damage check at mid expansion (once)
      if (!w.hitDone && p > 0.3) {
        w.hitDone = true;
        if (!w.source) { // enemy wave hurts player
          const dx = player.pos.x - w.x, dz = player.pos.z - w.z;
          const d = Math.hypot(dx, dz);
          if (d < w.radius && player.pos.y < w.baseY + 2.2) {
            const dir = new THREE.Vector3(dx, 0, dz).normalize();
            player.damage(w.dmg, 'shockwave', player.pos.clone().sub(dir.multiplyScalar(2)));
            this.fx.kick(0.5);
          }
        } else { // player wave damages enemies
          for (const e of (window.WORLD ? WORLD.enemies : [])) {
            if (e.dead) continue;
            if (e.pos.distanceTo(new THREE.Vector3(w.x, e.pos.y, w.z)) < w.radius) {
              e.takeHit(1, 2, e.pos.clone().sub(new THREE.Vector3(w.x, e.pos.y, w.z)).setY(0).normalize(), player, this.fx);
            }
          }
        }
      }
    }
  }

  // ---------------- FIRE & GRASS CHEMISTRY ----------------
  ignite(x, z, power = 1) {
    // find nearest alive burnable within 2.2m and light it
    let best = null, bd = 2.2 * 2.2;
    for (const b of this.scenery.burnables) {
      if (!b.alive) continue;
      const d = (b.x - x) * (b.x - x) + (b.z - z) * (b.z - z);
      if (d < bd) { bd = d; best = b; }
    }
    if (!best) return false;
    this._addFire(best.x, this.terrain.height(best.x, best.z), best.z, best);
    return true;
  }

  _addFire(x, y, z, entry) {
    if (this.fires.length > 26) return;
    const g = new THREE.Group();
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.3, 6, 1, true), this._fireMat.clone());
    flame.position.y = 0.6;
    const core = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.8, 5), new THREE.MeshBasicMaterial({
      color: PAL.bank.fireCore, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    core.position.y = 0.35;
    g.add(flame, core);
    g.position.set(x, y, z);
    this.scene.add(g);
    this.fires.push({ t: 0, dur: 3.2 + Math.random() * 2, mesh: g, flame, core, entry, spreadT: 0.6 + Math.random() * 1.2, x, z });
    if (entry) this.scenery.killGrass(entry);
    this.disturb && this.disturb(1); // hook set by main (village unrest)
  }

  updateFires(dt, weather, windAt) {
    const rainDouse = weather && weather.storm > 0.55;
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      f.t += dt;
      const p = f.t / f.dur;
      if (rainDouse) f.t += dt * 3; // rain kills fire fast
      if (p >= 1 || f.t >= f.dur) {
        this.scene.remove(f.mesh);
        f.flame.material.dispose(); f.core.material.dispose();
        this.fires.splice(i, 1);
        continue;
      }
      const flick = 1 + Math.sin(f.t * 21 + f.x) * 0.16 + Math.sin(f.t * 37) * 0.08;
      f.flame.scale.set(flick, flick * (1 - p * 0.35), flick);
      f.core.scale.setScalar(flick * 0.9);
      f.flame.material.opacity = 0.75 * (1 - p * p);
      f.core.material.opacity = 0.9 * (1 - p);
      // wind lean
      const w = windAt ? windAt(f.mesh.position) : { x: 0, z: 0 };
      f.flame.rotation.z = MATH.clamp(-w.x * 0.06, -0.4, 0.4);
      f.flame.rotation.x = MATH.clamp(w.z * 0.06, -0.4, 0.4);
      // embers + smoke
      if (Math.random() < dt * 18 * (1 - p)) {
        this.fx.layers.ember.spawn({
          x: f.x + (Math.random() - 0.5) * 0.5, y: f.mesh.position.y + 0.5, z: f.z + (Math.random() - 0.5) * 0.5,
          vx: w.x * 0.5 + (Math.random() - 0.5), vy: 2.2 + Math.random() * 2, vz: w.z * 0.5 + (Math.random() - 0.5),
          life: 0.7 + Math.random() * 0.9, s0: 0.09, s1: 0.01, c: emberCol(), grav: 1.5, drag: 1.2,
        });
      }
      if (Math.random() < dt * 6) {
        this.fx.layers.smoke.spawn({
          x: f.x, y: f.mesh.position.y + 1, z: f.z,
          vx: w.x * 0.35, vy: 1.4, vz: w.z * 0.35,
          life: 1.6 + Math.random(), s0: 0.4, s1: 2.2, c: smokeCol(rainDouse), grav: 0.3, drag: 0.8,
        });
      }
      // spread along wind direction after spreadT
      f.spreadT -= dt;
      if (f.spreadT <= 0 && !rainDouse) {
        f.spreadT = 1.1 + Math.random() * 1.6;
        const ang = Math.atan2(w.z, w.x) + (Math.random() - 0.5) * 1.6;
        const r = 1.6 + Math.random() * 1.8;
        this.ignite(f.x + Math.cos(ang) * r, f.z + Math.sin(ang) * r);
      }
      // hurt player standing in it
      const pd = Math.hypot(this.px - f.x, this.pz - f.z); // set each frame by main via setPlayerPos
    }
  }

  setPlayerPos(x, z) { this.px = x; this.pz = z; }

  // lightning may start a fire near strike point
  _lightningFire(d) {
    if (!d || !d.pos || Math.random() > 0.5) return;
    const x = d.pos.x, z = d.pos.z;
    if (this.terrain.height(x, z) < this.terrain.seaLevel) return;
    this.ignite(x, z);
  }

  // ---------------- shrine beacon pulse ----------------
  pulse(pos, colHex) {
    const geo = new THREE.RingGeometry(0.9, 1, 28);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: colHex || PAL.bank.shrineCyan, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    mesh.position.set(pos.x, Math.max(this.terrain.height(pos.x, pos.z), this.terrain.seaLevel) + 0.2, pos.z);
    this.scene.add(mesh);
    this.pulses.push({ mesh, t: 0 });
  }

  updatePulses(dt) {
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const pu = this.pulses[i];
      pu.t += dt;
      const p = pu.t / 1.6;
      if (p >= 1) { this.scene.remove(pu.mesh); pu.mesh.geometry.dispose(); pu.mesh.material.dispose(); this.pulses.splice(i, 1); continue; }
      const r = easeOutQuad(p) * 14;
      pu.mesh.scale.set(r, 1, r);
      pu.mesh.material.opacity = (1 - p) * 0.8;
    }
  }

  update(dt, player, weather, windAt) {
    this.updateArrows(dt, player);
    this.updateWaves(dt, player);
    this.updateFires(dt, weather, windAt);
    this.updatePulses(dt);
  }
}

// tiny helpers (module-scope cached geoms)
let _arrowGeo = null;
function arrowGeoCache() { if (!_arrowGeo) arrowGeoCache_(); return _arrowGeo; }
function arrowGeoCache_() { _arrowGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.8, 4); _arrowGeo.rotateX(Math.PI / 2); }
function easeOutQuad(x) { return 1 - (1 - x) * (1 - x); }
let _emberCol = null, _smokeCol = null;
function emberCol() { if (!_emberCol) _emberCol = new THREE.Color(PAL.bank.fireCore); return _emberCol; }
function smokeCol(dark) { if (!_smokeCol) _smokeCol = new THREE.Color(0x8a8f96); _smokeCol.setHex(dark ? 0x5a6068 : 0x8a8f96); return _smokeCol; }
