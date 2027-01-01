// ============================================================
// MAIN — boot, world assembly, game loop, and the "director" that
// couples systems together (combat resolution, shrine progression,
// weather↔fire chemistry, unrest reaction, death/respawn).
// Loop order matters (research: Celeste's update pipeline):
//   input -> hitStop sim gate -> player -> entities -> effects ->
//   camera -> sky/weather/post -> ui. Render always runs so hit-stop
//   freezes SIM not FRAME (impact feel without stutter).
// ============================================================

(function boot() {
  'use strict';

  // ---------- renderer / scene ----------
  const canvas = document.getElementById('game');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
  else renderer.outputEncoding = THREE.sRGBEncoding;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(PAL.bank.dayHorizon, 0.0021);

  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 900);

  // ---------- core singletons ----------
  const SEED = 20261230;
  const rng = makeRNG(SEED);
  const emitter = new Emitter();
  window.emitterGlobal = emitter; // entities/horse/weather use this bridge

  const terrain = new Terrain(SEED);
  const fx = new FXSystem(scene, terrain);
  const terrainMesh = terrain.buildMesh();
  scene.add(terrainMesh);
  const scenery = new Scenery(scene, terrain, rng);
  const pois = new POIs(scene, terrain, rng, emitter);
  const water = new Water(terrain);
  water.addTo(scene);
  const sky = new Sky(scene);
  const weather = new Weather(scene, rng);
  terrain.weather = weather;

  const input = new Input(canvas);
  const cameraRig = new CameraRig(camera, terrain, input, fx);
  const post = new Post(renderer, scene, camera);
  post.syncWorldUniforms(sky, water, scenery);

  // ---------- player & entities ----------
  const start = new THREE.Vector3(-40, 0, 95);
  start.y = Math.max(terrain.height(start.x, start.z), terrain.seaLevel) + 0.2;
  const player = new Player(scene, terrain, cameraRig, input, emitter, fx);
  window.WORLD = { colliders: scenery.colliders.concat(pois.colliders), enemies: [], lastShrinePos: start.clone(), pois };

  const horse = new Horse(scene, terrain, new THREE.Vector3(-18, 0, 30), rng);

  // enemy spawns: road camps + colossus-arena pickets (never at village)
  const spawnPts = [[10, -20], [46, 8], [-8, 78], [66, 58], [-70, -40], [120, -60], [-120, 40], [30, -110]];
  spawnPts.forEach(([x, z], i) => {
    let sx = x, sz = z;
    for (let k = 0; k < 20 && terrain.isWater(sx, sz); k++) { sx *= 0.9; sz *= 0.9; }
    WORLD.enemies.push(new Husk(scene, terrain, { pos: new THREE.Vector3(sx, 0, sz), archer: i % 3 === 2 }));
  });
  const arena = pois.built.colossusArena || { x: 110, z: -120 };
  const colossus = new Colossus(scene, terrain, new THREE.Vector3(arena.x, terrain.height(arena.x, arena.z), arena.z));
  WORLD.colossus = colossus;

  // ---------- subsystems ----------
  const effects = new Effects(scene, terrain, scenery, emitter, fx);
  const sound = new Sound(emitter);
  const ui = new GameUI(emitter, null); // game ref patched below

  // ============================================================
  // GAME OBJECT — state container read by UI each frame
  // ============================================================
  const game = {
    cameraRig, weather,
    player, horse, world: { pois, enemies: WORLD.enemies, scenery, terrain },
    disturbance: 0, distK: 0,
    time: 0.28, dayLen: 300, paused: false, started: false, deadT: 0,
    discovered: {}, shrinesDone: 0, bossSpawned: false, bossSlain: false,
    objectiveText() {
      if (player.state === 'dead') return 'The isle keeps your story…';
      if (!this.started) return 'Emberhollow awaits';
      if (!this.discovered.village) return 'Follow the river toward smoke';
      if (colossus.dead || this.bossSlain) return 'The isle is quiet — explore freely';
      if (this.bossSpawned) return 'Strike the glowing core!';
      if (this.shrinesDone < 1) return 'Seek Kohrag, the High Watch';
      if (this.shrinesDone < 3) return 'Hidden shrines whisper of trials (' + this.shrinesDone + '/3)';
      return 'Ash stirs in the eastern ruins';
    },
  };
  ui.game = game;

  // ---------- lightning wiring (visual flash + audio + fire) ----------
  weather.onLightning = () => {
    const u = post.uniforms;
    u.uFlash.value = 1;
    setTimeout(() => { u.uFlash.value = 0.4; }, 70);
    setTimeout(() => { u.uFlash.value = 0.7; }, 160);
    setTimeout(() => { u.uFlash.value = 0; }, 260);
    const near = Math.random() < 0.3;
    emitter.emit('lightning', { near, pos: near ? randomNearPoint(player.pos) : null });
  };
  function randomNearPoint(p) {
    const a = Math.random() * 6.28, r = 30 + Math.random() * 90;
    return new THREE.Vector3(p.x + Math.cos(a) * r, 40, p.z + Math.sin(a) * r);
  }

  // ---------- title / pause flow ----------
  ui.el.startBtn.addEventListener('click', () => {
    sound.init(); sound.resume(); sound.uiClick();
    ui.hideTitle();
    game.started = true;
    input.requestLock();
  });
  input.onLockChange = (locked) => {
    if (!game.started) return;
    game.paused = !locked;
    ui.showPause(!locked);
    if (locked) sound.resume();
  };
  ui.el.pause.addEventListener('click', () => input.requestLock());
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F3') { e.preventDefault(); ui.el.fps.classList.toggle('show'); }
    if (e.code === 'KeyM' && game.started) { /* minimap zoom toggle later */ }
  });

  // ============================================================
  // COMBAT RESOLUTION — swing timing windows vs enemy bodies
  // ============================================================
  let _fwd = new THREE.Vector3(), _to = new THREE.Vector3();

  function resolveSwing() {
    const p = player;
    if (p.attackTimer <= 0 || p.hasHitThisSwing) return;
    const dur = [0.42, 0.4, 0.6][(p.attackChain === 0 ? 3 : p.attackChain) - 1];
    const elapsed = dur - p.attackTimer;
    if (elapsed < p._swingActiveFrom || elapsed > p._swingActiveTo) return;
    p.hasHitThisSwing = true; // one target per swing (Sekiro cleaves to nearest line)
    _fwd.set(Math.sin(p.facing), 0, Math.cos(p.facing));
    let best = null, bestD = 3.4;
    const candidates = WORLD.enemies.filter(e => !e.dead);
    if (colossus.awake && !colossus.dead) candidates.push(colossus);
    for (const e of candidates) {
      const ep = e.pos;
      _to.set(ep.x - p.pos.x, 0, ep.z - p.pos.z);
      const d = _to.length();
      const reach = e === colossus ? 4.6 : bestD;
      if (d > reach) continue;
      _to.normalize();
      if (_to.dot(_fwd) < 0.45) continue;
      // height gate: can't hack a tower torso; wrists are the target
      if (e === colossus) { hitColossusArms(); return; }
      if (!best || d < bestD) best = e;
    }
    if (!best) { // whoosh on air still feels good
      return;
    }
    const dir = _to.copy(best.pos).sub(p.pos).setY(0).normalize();
    // staggered enemy = execute window (Sekiro deathblow analog)
    if (best.staggered) {
      best.hp = 0; best.die(fx);
      fx.stop(140); fx.kick(0.9);
      fx.ringMagic(best.pos.clone(), PAL.bank.sheikahRed, 30, 3.5, 1.2);
      addDisturbance(1, best.pos);
      return;
    }
    const pd = p.attackChain === 0 ? 2 : 1.5; // finisher posture damage
    best.takeHit(1, pd, dir, p, fx);
    fx.stop(best.posture <= 0 ? 80 : 55);
    fx.kick(0.25);
    emitter.emit('hitConfirm', {});
    addDisturbance(1, best.pos);
  }

  function hitColossusArms() {
    const p = player;
    let any = false;
    for (let i = 0; i < 2; i++) {
      const wp = colossus.getArmWorld(i);
      if (wp.distanceTo(p.pos.clone().setY(p.pos.y + 1)) < 2.6) {
        if (colossus.coreVulnerable > 0) {
          // arms down & core open: aim bonus handled in front check; strike core instead
        }
        if (colossus.hitArm(i, p)) any = true;
      }
    }
    if (!any && colossus.coreVulnerable > 0) {
      const cp = colossus.rig.core.getWorldPosition(new THREE.Vector3());
      if (cp.distanceTo(p.pos.clone().setY(p.pos.y + 1.2)) < 3.4) {
        colossus.hitCore(2);
        addDisturbance(1, colossus.pos);
      }
    }
    emitter.emit('hitConfirm', {});
  }

  // enemy attacks -> parry or damage
  emitter.on('enemyAttackLanded', ({ enemy, dir }) => {
    const p = player;
    if (p.parryWindow > 0) {
      enemy.posture -= 2; enemy.state = 'recover'; enemy.stateT = 0; enemy.cooldown = 1.4;
      if (enemy.posture <= 0) { enemy.staggered = true; enemy.state = 'stagger'; enemy.stateT = 0; fx.stop(100); }
      fx.stop(90); fx.kick(0.4);
      fx.burstSparks(p.pos.clone().setY(p.pos.y + 1.3), dir, PAL.bank.runeGold, 16, 1.3);
      emitter.emit('perfectParry', { pos: p.pos.clone() });
      addDisturbance(0.5, enemy.pos);
      return;
    }
    if (p.invuln <= 0 && p.rollT <= 0) {
      p.damage(1, 'melee', enemy.pos.clone());
      fx.kick(0.5);
    }
  });

  emitter.on('colossusSweep', ({ dir }) => {
    const p = player;
    if (p.rollT > 0 || p.invuln > 0) return;
    if (p.parryWindow > 0) { emitter.emit('perfectParry', { pos: p.pos.clone() }); fx.stop(110); return; }
    p.damage(2, 'sweep', p.pos.clone().sub(dir));
    p.vel.addScaledVector(dir, -6); p.vel.y = Math.max(p.vel.y, 4);
    fx.kick(0.8); fx.stop(70);
  });

  emitter.on('shockwave', (d) => { /* Effects.spawnWave handles via listener there too; keep single owner */ });

  // ============================================================
  // INTERACTION — shrines, puzzles, village, discovery
  // ============================================================
  const puzzleState = {
    s1: { boulderOnPad: false },
    s2: { next: 0 },
    s3: { spawned: false },
  };

  function nearestInteractable() {
    const p = player.pos;
    let best = null, bd = 1e9;
    for (const s of pois.shrines) {
      const d = Math.hypot(s.pos.x - p.x, s.pos.z - p.z);
      const rad = s.id === 'tower' ? 10 : 6;
      if (d < rad && d < bd) { bd = d; best = { kind: 'shrine', obj: s, d }; }
    }
    const v = pois.built.village;
    if (v) { const d = Math.hypot(v.x - p.x, v.z - p.z); if (d < 26 && d < bd) { bd = d; best = { kind: 'village', obj: v, d }; } }
    const c = pois.built.cave;
    if (c) { const d = Math.hypot(c.x - p.x, c.z - p.z); if (d < 10 && d < bd) { bd = d; best = { kind: 'cave', obj: c, d }; } }
    const lh = pois.built.lighthouse;
    if (lh) { const d = Math.hypot(lh.x - p.x, lh.z - p.z); if (d < 12 && d < bd) { bd = d; best = { kind: 'lighthouse', obj: lh, d }; } }
    if (!colossus.dead) { const d = Math.hypot(colossus.pos.x - p.x, colossus.pos.z - p.z); if (d < 26 && !colossus.awake && game.shrinesDone >= 3 && d < bd) best = { kind: 'arena', obj: colossus, d }; }
    return best;
  }

  emitter.on('interactAttempt', () => {
    const it = nearestInteractable();
    if (!it) return;
    if (it.kind === 'shrine') tryActivateShrine(it.obj);
    else if (it.kind === 'arena') { colossus.wake(); }
    else if (it.kind === 'village' && !game.discovered.village) discover('village', 'Ashfen Village');
    else if (it.kind === 'cave' && !game.discovered.cave) discover('cave', pois.built.cave.name || 'Whispering Cut');
    else if (it.kind === 'lighthouse' && !game.discovered.lighthouse) discover('lighthouse', 'The Pale Lantern');
  });

  function discover(key, name) {
    if (game.discovered[key]) return;
    game.discovered[key] = true;
    emitter.emit('discovered', { name });
  }

  function tryActivateShrine(s) {
    if (s.activated) return;
    if (!s.puzzle || s.puzzle === null) { completeShrine(s); return; }
    if (s.puzzle === 'kill') {
      if (s.kills >= (s.spawnCount || 3)) completeShrine(s);
      else if (!puzzleState.s3.spawned) {
        puzzleState.s3.spawned = true;
        for (let i = 0; i < (s.spawnCount || 3); i++) {
          const a = (i / 3) * Math.PI * 2;
          const e = new Husk(scene, terrain, { pos: new THREE.Vector3(s.pos.x + Math.cos(a) * 3.4, 0, s.pos.z + Math.sin(a) * 3.4), archer: false });
          e.aggro = true;
          s.guardians = s.guardians || []; s.guardians.push(e);
          WORLD.enemies.push(e);
        }
        emitter.emit('puzzleSolved', { name: s.name + ' — guardians stir' });
      }
      return;
    }
    // push/rune puzzles complete via their own update checks; E just nudges hint
    if (s.puzzle === 'push') emitter.emit('interactHint', { html: hintHtml('Push the boulder onto the lit plate') });
    if (s.puzzle === 'rune') emitter.emit('interactHint', { html: hintHtml('Strike the runes in the order they glow') });
  }

  function hintHtml(txt) { return '<span class="label">' + txt + '</span>'; }

  function completeShrine(s) {
    s.activated = true;
    game.shrinesDone++;
    WORLD.lastShrinePos.copy(s.pos);
    effects.pulse(s.pos, PAL.bank.shrineCyan);
    fx.ringMagic(s.pos.clone(), PAL.bank.shrineCyan, 34, 4, 2.4);
    emitter.emit('shrineActivated', { name: s.name });
    if (s.grant === 'heart' && !s.rewardGiven) { s.rewardGiven = true; player.addHeart(); emitter.emit('heartGained', {}); }
    if (s.grant === 'updraft' && !s.rewardGiven) { s.rewardGiven = true; player.abilities.updraft = true; emitter.emit('abilityGained', { name: 'Updraft' }); }
    if (game.shrinesDone >= 3 && !game.bossSpawned) {
      game.bossSpawned = true;
      // sentinel rises where the three seals point — the arena
      colossus.wake();
    }
  }

  // shrine puzzle per-frame logic
  function updatePuzzles(dt) {
    const p = player;
    // s1: push boulder (player.pushTarget set by rig? we approximate with proximity+force)
    const s1 = pois.shrines.find(s => s.id === 's1');
    if (s1 && !s1.activated && s1.boulder) {
      const b = s1.boulder, pad = s1.switchPos;
      const bp = new THREE.Vector3(); b.getWorldPosition(bp);
      // push: standing behind boulder inside room and walking forward shoves it
      const dpb = Math.hypot(p.pos.x - bp.x, p.pos.z - bp.z);
      if (dpb < 1.6 && p.grounded) {
        const dirx = bp.x - p.pos.x, dirz = bp.z - p.pos.z;
        const l = Math.hypot(dirx, dirz) || 1;
        b.position.x += (dirx / l) * dt * 1.1;
        b.position.z += (dirz / l) * dt * 1.1;
        b.rotation.z -= (dirx / l) * dt * 1.1;
        b.rotation.x += (dirz / l) * dt * 1.1;
        fx.puffDust(bp, 2, 0.6, PAL.bank.rockCool);
        p.mixer.play('push', { blendRate: 10 });
      }
      // local-space compare (meshes live in shrine group space)
      const dx = b.position.x - pad.x, dz = b.position.z - pad.z;
      if (dx * dx + dz * dz < 0.8 * 0.8 && !puzzleState.s1.boulderOnPad) {
        puzzleState.s1.boulderOnPad = true;
        b.position.set(pad.x, pad.y + 0.75, pad.z);
        s1.switchPad.material.emissiveIntensity = 2.4;
        completeShrine(s1);
      }
    }
    // s2: rune sequence — attack near runes lights them in order
    const s2 = pois.shrines.find(s => s.id === 's2');
    if (s2 && !s2.activated && s2.runes) {
      for (let i = 0; i < s2.runes.length; i++) {
        const r = s2.runes[i];
        if (r.lit) continue;
        const rp = new THREE.Vector3(); r.mesh.getWorldPosition(rp);
        const d = rp.distanceTo(p.eyePos || p.pos);
        const attacking = p.attackTimer > 0 && d < 2.2;
        if (attacking) {
          if (i === puzzleState.s2.next) {
            r.lit = true; puzzleState.s2.next++;
            r.mesh.material.emissiveIntensity = 2.6;
            fx.burstSparks(rp, new THREE.Vector3(0, 1, 0), PAL.bank.shrineCyan, 14, 1);
            emitter.emit('puzzleSolved', { name: s2.name + ' rune ' + puzzleState.s2.next + '/3' });
            if (puzzleState.s2.next >= 3) setTimeout(() => completeShrine(s2), 500);
          } else {
            // wrong order: reset (teaches attention, low punishment)
            puzzleState.s2.next = 0;
            s2.runes.forEach(rr => { rr.lit = false; rr.mesh.material.emissiveIntensity = 0.5; });
            fx.kick(0.3);
          }
          break;
        }
      }
      // idle shimmer hints the order
      const t = performance.now() * 0.001;
      s2.runes.forEach((r, i) => { if (!r.lit) r.mesh.material.emissiveIntensity = 0.4 + Math.max(0, Math.sin(t * 2 - i * 1.1)) * (i === puzzleState.s2.next ? 1.4 : 0.25); });
    }
    // s3: kill quest — count guardians deaths
    const s3 = pois.shrines.find(s => s.id === 's3');
    if (s3 && !s3.activated && s3.guardians) {
      if (s3.guardians.every(g => g.dead)) completeShrine(s3);
    }
  }

  // mount handling
  emitter.on('mountAttempt', () => {
    const p = player;
    if (p.mountedHorse) { p.mountedHorse.dismount(p); return; }
    if (horse.pos.distanceTo(p.pos) < 3.2 && horse.tamed) horse.tryMount(p);
  });

  // footsteps disturb wildlife/npcs subtly (GTA reactivity lite)
  function addDisturbance(amount, pos) {
    game.disturbance = MATH.clamp(game.disturbance + amount, 0, 4);
    if (amount >= 1 && pos) {
      // nearby unaggroed enemies hear violence
      for (const e of WORLD.enemies) {
        if (e.dead || e.aggro) continue;
        if (e.pos.distanceTo(pos) < 18) e.breakAggro && (e.aggro = true);
      }
    }
  }

  // ============================================================
  // DEATH / RESPAWN
  // ============================================================
  emitter.on('playerDied', () => { game.deadT = 0; ui.showDeath(true); });
  emitter.on('respawn', () => {
    game.disturbance = 0;
    for (const e of WORLD.enemies) if (!e.dead && !pois.shrines.some(s => s.id === 's3' && s.guardians && s.guardians.includes(e))) e.breakAggro();
  });

  // ============================================================
  // LOOP
  // ============================================================
  let last = performance.now();
  let acc = 0;
  const FIXED = 1 / 120; // physics substep cap for stability
  let frames = 0, fpsT = 0;

  function hasLineOfSight(a, b) {
    // cheap analytic LOS vs heightfield: sample along segment
    const steps = 10;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const y = MATH.lerp(a.y + 1, b.y + 1, t);
      if (terrain.height(x, z) > y + 0.3) return false;
    }
    return true;
  }
  WORLD.hasLineOfSight = hasLineOfSight;

  function stepSim(dt) {
    // hit-stop gate (global timers in entities already check `hitStop`)
    if (hitStop > 0) { hitStop -= dt; return; }
    player.update(dt);
    resolveSwing();
    for (const e of WORLD.enemies) e.update(dt, player, WORLD);
    colossus.update(dt, player, WORLD);
    horse.update(dt, player, WORLD);
    updatePuzzles(dt);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    let dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    game.time = (game.time + dt / game.dayLen) % 1;

    input.readMove();
    input.pollGamepad(dt);

    if (game.started && !game.paused) {
      acc += dt;
      let guard = 0;
      while (acc >= FIXED && guard++ < 8) { stepSim(FIXED); acc -= FIXED; }
      if (player.state === 'dead') {
        game.deadT += dt;
        if (game.deadT > 2.6) player.respawn();
      }
    }

    effects.setPlayerPos(player.pos.x, player.pos.z);
    effects.update(dt, player, weather, (p) => fx.windAt(p));

    // ambient life layers
    fx.step(dt, weather);
    fx.update(dt, camera.quaternion, player.pos, sky.uniforms.uNightMix.value);

    cameraRig.update(dt, player, WORLD);
    sky.update(dt, game.time, weather, player.pos, renderer);
    weather.update(dt, game.time, camera.position, fx);
    water.update(camera, sky, weather, scene);

    // post uniforms
    const pu = post.uniforms;
    pu.uSunDir.value.copy(sky.uniforms.uSunDir.value);
    pu.uHorizon.value.copy(sky.uniforms.uHorizon.value);
    pu.uStorm.value = weather.storm;
    pu.uNight.value = sky.uniforms.uNightMix.value;
    pu.uLowHp.value = player.hearts <= 1 ? 0.6 + Math.sin(performance.now() * 0.004) * 0.2 : 0;
    pu.uVignette.value = MATH.damp(pu.uVignette.value, player.invuln > 0.8 ? 0.7 : 0, 6, dt);
    pu.uWind.value.set(fx.windDir.x, fx.windDir.y);
    pu.uRes.value.set(window.innerWidth, window.innerHeight);

    // disturbance decay
    game.disturbance = Math.max(0, game.disturbance - dt * 0.15);

    // contextual prompt (cheap distance scan every ~6 frames)
    if ((frame._pc = (frame._pc || 0) + 1) % 6 === 0) {
      const it = nearestInteractable();
      if (it) {
        let html = null;
        if (it.kind === 'shrine' && !it.obj.activated) html = '<span class="keycap">E</span> ' + (it.obj.puzzle === 'kill' ? 'Break the seal' : 'Approach the shrine');
        else if (it.kind === 'arena' && game.shrinesDone >= 3) html = '<span class="keycap">E</span> Wake the Hollow Sentinel';
        else if (it.kind === 'arena') html = '<span class="label">Three seals must fall first</span>';
        if (html) emitter.emit('interactHint', { html });
      } else if (horse.pos.distanceTo(player.pos) < 3.2) {
        emitter.emit('interactHint', { html: horse.tamed ? '<span class="keycap">F</span> Mount the roan' : '<span class="label">Stay still… it watches you</span>' });
      } else emitter.emit('interactHint', { html: null });
    }

    sound.update(dt, player, weather, sky.uniforms.uNightMix.value, 0);
    ui.update(dt, game.time, game);

    renderer.render(scene, camera);
    input.endFrame();

    // fps readout
    frames++; fpsT += dt;
    if (fpsT >= 0.5) { ui.el.fps.textContent = Math.round(frames / fpsT) + ' fps · ' + renderer.info.render.calls + ' calls'; frames = 0; fpsT = 0; }
  }

  // ---------- resize ----------
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // ---------- go ----------
  ui.buildBaseMap(terrain);
  requestAnimationFrame(frame);
})();
