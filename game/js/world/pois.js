// ============================================================
// POIS — authored landmarks (NMS lesson: proc base + hand-placed
// interest). Village, shrine tower (primary landmark), 3 hidden
// shrines, lighthouse, bridge, colossus arena ruins.
// All geometry built from primitives; glow via emissive + FX later.
// ============================================================
class POIs {
  constructor(scene, terrain, rng, emitter) {
    this.scene = scene; this.terrain = terrain; this.rng = rng; this.emitter = emitter;
    this.points = [];        // {pos, type, radius} for compass & wisps
    this.colliders = [];     // boxes approximated as cylinders
    this.shrines = [];       // gameplay objects
    this.built = {};
    this._village();
    this._shrineTower();
    this._hiddenShrines();
    this._lighthouse();
    this._bridge();
    this._colossusArena();
    this._caveMouth();
  }

  _mat(hex, opts = {}) {
    return new THREE.MeshStandardMaterial({
      color: hex, roughness: opts.rough ?? 0.85, metalness: opts.metal ?? 0,
      emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.ei ?? 1, flatShading: !!opts.flat,
    });
  }

  _place(g, x, z, yOff = 0, ry = 0) {
    g.position.set(x, this.terrain.height(x, z) + yOff, z);
    g.rotation.y = ry;
    this.scene.add(g);
    return g;
  }

  // ---------------- VILLAGE (meadow, west-central) ----------------
  _village() {
    const vx = -40, vz = 60;
    const grp = new THREE.Group();
    const woodD = this._mat(PAL.bank.woodDark), woodL = this._mat(PAL.bank.woodLight);
    const thatch = this._mat(0x9a8458);
    const R = this.rng;
    const spots = [[-8, -6], [6, -2], [-2, 8], [12, 10], [-14, 4], [2, -14]];
    spots.forEach(([ox, oz], i) => {
      const x = vx + ox * 2.2, z = vz + oz * 2.2;
      if (this.terrain.slopeAt(x, z) > 0.18) return;
      const h = 3 + (i % 3);
      const body = new THREE.Mesh(new THREE.BoxGeometry(3.4, h, 3.4), i % 2 ? woodL : woodD);
      body.position.y = h / 2; body.castShadow = true; body.receiveShadow = true;
      const roof = new THREE.Mesh(new THREE.ConeGeometry(3.0, 2.4, 4), thatch);
      roof.position.y = h + 1.2; roof.rotation.y = Math.PI / 4; roof.castShadow = true;
      const door = new THREE.Mesh(new THREE.PlaneGeometry(1, 1.7), this._mat(0x2e2118));
      door.position.set(0, 0.85, 1.71);
      // chimney smoke anchor
      const hut = new THREE.Group(); hut.add(body, roof, door);
      hut.position.set(x, this.terrain.height(x, z), z);
      hut.rotation.y = R.range(0, 6.28);
      grp.add(hut);
      this.colliders.push({ x, z, r: 2.6, y0: 0, y1: 999 });
      if (i === 0) this.built.villageCenter = new THREE.Vector3(x, 0, z);
      this.smokeSources ||= [];
      this.smokeSources.push(new THREE.Vector3(x, this.terrain.height(x, z) + h + 2.2, z));
    });
    // market stalls + crates
    for (let i = 0; i < 7; i++) {
      const x = vx + R.range(-16, 16), z = vz + R.range(-16, 16);
      const c = new THREE.Mesh(new THREE.BoxGeometry(R.range(0.7, 1.2), 0.8, 0.9), woodD);
      c.position.set(x, this.terrain.height(x, z) + 0.4, z); c.rotation.y = R.range(0, 3);
      c.castShadow = true; grp.add(c);
      this.colliders.push({ x, z, r: 0.9, y0: 0, y1: 999 });
    }
    // well at center
    const well = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.4, 1.2, 10), this._mat(PAL.bank.stoneSlate, { flat: true }));
    well.position.set(vx, this.terrain.height(vx, vz) + 0.6, vz); well.castShadow = true;
    grp.add(well);
    this.colliders.push({ x: vx, z: vz, r: 1.6, y0: 0, y1: 999 });
    this.scene.add(grp);
    this.points.push({ pos: new THREE.Vector3(vx, 0, vz), type: 'village', radius: 30, name: 'Emberhollow' });
    this.built.village = new THREE.Vector3(vx, 0, vz);
  }

  // ---------------- SHRINE TOWER (primary landmark on ridge) ----------------
  _shrineTower() {
    const x = 30, z = -140;
    const grp = new THREE.Group();
    const stone = this._mat(PAL.bank.stoneSlate, { flat: true });
    const carve = this._mat(PAL.bank.stoneCarve, { flat: true });
    const rune = this._mat(PAL.bank.stoneSlate, { emissive: PAL.bank.shrineCyan, ei: 2.2, flat: true });
    const H = 34;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(6, 8, 4, 8), stone); base.position.y = 2;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.4, H, 8), stone); shaft.position.y = 4 + H / 2;
    const ring1 = new THREE.Mesh(new THREE.TorusGeometry(4.6, 0.5, 6, 8), carve); ring1.rotation.x = Math.PI / 2; ring1.position.y = 14;
    const ring2 = ring1.clone(); ring2.position.y = 26;
    const crown = new THREE.Mesh(new THREE.OctahedronGeometry(4.2, 0), rune); crown.position.y = 4 + H + 3;
    const spire = new THREE.Mesh(new THREE.ConeGeometry(0.6, 8, 6), carve); spire.position.y = 4 + H + 9;
    [base, shaft, ring1, ring2, crown, spire].forEach(m => { m.castShadow = true; grp.add(m); });
    grp.userData.crown = crown;
    this._place(grp, x, z, -1, 0.4);
    this.colliders.push({ x, z, r: 6, y0: 0, y1: 999 });
    // beacon light (cheap additive cone of light like BotW shrine beam)
    const beamGeo = new THREE.CylinderGeometry(1.2, 3.2, 120, 8, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({ color: PAL.bank.shrineCyan, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(x, this.terrain.height(x, z) + 44, z);
    this.scene.add(beam);
    this.built.towerBeam = beam;
    const shrine = {
      id: 'tower', pos: new THREE.Vector3(x, this.terrain.height(x, z), z), activated: false,
      grant: 'heart', name: 'Kohrag, the High Watch', puzzle: null, mesh: grp, crown, rewardGiven: false,
    };
    this.shrines.push(shrine);
    this.points.push({ pos: shrine.pos, type: 'shrine-major', radius: 8, name: shrine.name });
  }

  // ---------------- 3 HIDDEN SHRINES (each a small puzzle room) ----------------
  _hiddenShrines() {
    const defs = [
      { id: 's1', x: -118, z: 8, puzzle: 'push', grant: 'heart', name: 'Osewan of the Root' },   // forest valley: push boulder onto switch
      { id: 's2', x: 132, z: -18, puzzle: 'rune', grant: 'updraft', name: 'Mizu-sen of the Wind' }, // plateau mesa: strike 3 runes in order -> Updraft glide ability
      { id: 's3', x: -150, z: -120, puzzle: 'kill', grant: 'heart', name: "Usha's Hollow" },      // north shore: defeat 3 guardians inside
    ];
    for (const d of defs) {
      // snap to land
      let x = d.x, z = d.z;
      for (let i = 0; i < 40 && this.terrain.isWater(x, z); i++) { x *= 0.92; z *= 0.92; }
      const grp = new THREE.Group();
      const stone = this._mat(PAL.bank.stoneSlate, { flat: true });
      const glow = this._mat(PAL.bank.stoneSlate, { emissive: PAL.bank.shrineCyan, ei: 1.6, flat: true });
      const w = 7, h = 5.5;
      const floor = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, w), stone); floor.position.y = 0.25;
      const wallG = new THREE.BoxGeometry(w, h, 0.6);
      const back = new THREE.Mesh(wallG, stone); back.position.set(0, h / 2, -w / 2);
      const left = new THREE.Mesh(new THREE.BoxGeometry(0.6, h, w), stone); left.position.set(-w / 2, h / 2, 0);
      const right = left.clone(); right.position.x = w / 2;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.8, w + 1.2), stone); roof.position.y = h;
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 1.2, 0.8), glow); lintel.position.set(0, h - 0.6, w / 2);
      const pediment = new THREE.Mesh(new THREE.ConeGeometry(2.2, 1.6, 4), glow); pediment.position.set(0, h + 0.9, 0); pediment.rotation.y = Math.PI / 4;
      [floor, back, left, right, roof, lintel, pediment].forEach(m => { m.castShadow = true; m.receiveShadow = true; grp.add(m); });
      // entrance collider walls leave front open
      this._place(grp, x, z, -0.2, Math.atan2(this.built.village.x - x, this.built.village.z - z) + Math.PI);
      const shrine = {
        id: d.id, pos: new THREE.Vector3(x, this.terrain.height(x, z), z), activated: false,
        grant: d.grant, name: d.name, puzzle: d.puzzle, mesh: grp, rewardGiven: false, interior: grp,
      };
      this.shrines.push(shrine);
      this.points.push({ pos: shrine.pos, type: 'shrine', radius: 6, name: d.name });
      this._addBoxColliders(grp, x, z, shrine);
    }
    // puzzle contents
    const s1 = this.shrines.find(s => s.id === 's1');
    const boulder = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 1), this._mat(PAL.bank.rockCool, { flat: true }));
    boulder.castShadow = true;
    const switchPad = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.18, 12), this._mat(PAL.bank.stoneSlate, { emissive: PAL.bank.runeGold, ei: 0.7 }));
    s1.boulder = boulder; s1.switchPad = switchPad;
    s1.mesh.add(boulder, switchPad);
    boulder.position.set(-1.6, 1.35, 1.2); switchPad.position.set(1.8, 0.6, -1.6);
    s1.boulderHome = boulder.position.clone(); s1.switchPos = switchPad.position.clone();
    const s2 = this.shrines.find(s => s.id === 's2');
    s2.runes = [];
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.14, 6, 3), this._mat(PAL.bank.stoneSlate, { emissive: PAL.bank.shrineCyan, ei: 0.5 }));
      r.position.set(-2 + i * 2, 2.6, -2.8); r.rotation.y = 0;
      s2.mesh.add(r); s2.runes.push({ mesh: r, lit: false, order: i });
    }
    const s3 = this.shrines.find(s => s.id === 's3');
    s3.spawnCount = 3; s3.kills = 0;
  }

  _addBoxColliders(grp, x, z, shrine) {
    const y = this.terrain.height(x, z);
    const ry = grp.rotation.y;
    const add = (ox, oz, r) => {
      const cx = x + ox * Math.cos(ry) + oz * Math.sin(ry);
      const cz = z - ox * Math.sin(ry) + oz * Math.cos(ry);
      this.colliders.push({ x: cx, z: cz, r, y0: 0, y1: 999 });
    };
    add(-3.8, 0, 1.2); add(3.8, 0, 1.2); add(0, -3.8, 1.2); // walls except front
    shrine.entry = { x: x + Math.sin(ry) * 4.2, z: z + Math.cos(ry) * 4.2 };
  }

  // ---------------- LIGHTHOUSE (south cape secondary landmark) ----------------
  _lighthouse() {
    const x = 95, z = 150;
    let xx = x, zz = z;
    for (let i = 0; i < 30 && this.terrain.isWater(xx, zz); i++) { xx *= 0.9; zz *= 0.9; }
    const grp = new THREE.Group();
    const white = this._mat(0xdad3c2), band = this._mat(PAL.bank.sheikahRed);
    for (let i = 0; i < 5; i++) {
      const seg = new THREE.Mesh(new THREE.CylinderGeometry(2.2 - i * 0.22, 2.4 - i * 0.22, 3, 10), i % 2 ? band : white);
      seg.position.y = i * 3 + 1.5; seg.castShadow = true; grp.add(seg);
    }
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.9, 2, 8), this._mat(0x2b2f38, { emissive: PAL.bank.runeGold, ei: 2.5 }));
    lamp.position.y = 16; grp.add(lamp);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2, 1.6, 8), band); cap.position.y = 17.8; grp.add(cap);
    grp.userData.lamp = lamp;
    this._place(grp, xx, zz, -0.3, 0);
    this.colliders.push({ x: xx, z: zz, r: 2.6, y0: 0, y1: 999 });
    this.built.lighthouse = grp;
    this.points.push({ pos: new THREE.Vector3(xx, 0, zz), type: 'landmark', radius: 8, name: 'The Guiding Flame' });
    // rotating beam handled by FX director using lamp world pos
    const beamGeo = new THREE.ConeGeometry(9, 110, 8, 1, true);
    beamGeo.rotateZ(Math.PI / 2);
    const beamMat = new THREE.MeshBasicMaterial({ color: PAL.bank.runeGold, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(xx, this.terrain.height(xx, zz) + 16, zz);
    this.scene.add(beam); this.built.lighthouseBeam = beam;
  }

  // ---------------- BRIDGE over river ----------------
  _bridge() {
    const bz = 95;
    const rx = 20 + Math.sin(bz * 0.018) * 46 + this.terrain.perlin.noise2(0, bz * 0.01) * 22;
    const grp = new THREE.Group();
    const wood = this._mat(PAL.bank.woodLight, { rough: 0.9 });
    const deckY = this.terrain.height(rx, bz) + 1.6;
    for (let i = -5; i <= 5; i++) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.22, 1.1), wood);
      plank.position.set(rx + i * 1.05, deckY, bz); plank.castShadow = true; grp.add(plank);
    }
    const railG = new THREE.BoxGeometry(11.5, 0.18, 0.18);
    const r1 = new THREE.Mesh(railG, wood); r1.position.set(rx, deckY + 1, bz - 1.15);
    const r2 = r1.clone(); r2.position.z = bz + 1.15; grp.add(r1, r2);
    for (const sx of [-5.4, 0, 5.4]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.2, 0.25), wood);
      post.position.set(rx + sx, deckY + 0.5, bz - 1.15); grp.add(post);
      const p2 = post.clone(); p2.position.z = bz + 1.15; grp.add(p2);
    }
    this.scene.add(grp);
    this.built.bridge = { x: rx, z: bz, y: deckY };
    // bridge is a walkable platform: physics uses deckY within span
  }

  // ---------------- COLOSSUS ARENA (ruined ring, north-west hollow) ----------------
  _colossusArena() {
    const x = -60, z = -150;
    let xx = x, zz = z;
    for (let i = 0; i < 30 && this.terrain.isWater(xx, zz); i++) { xx *= 0.92; zz *= 0.92; }
    const grp = new THREE.Group();
    const stone = this._mat(PAL.bank.stoneCarve, { flat: true });
    for (let i = 0; i < 10; i++) {
      const a = i / 10 * Math.PI * 2;
      const px = xx + Math.cos(a) * 26, pz = zz + Math.sin(a) * 26;
      const h = 4 + ((i * 7919) % 5);
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(2.4, h, 2.4), stone);
      pillar.position.set(px, this.terrain.height(px, pz) + h / 2 - 0.6, pz);
      pillar.rotation.set(((i * 3571) % 7 - 3) * 0.03, a, ((i * 1117) % 9 - 4) * 0.035);
      pillar.castShadow = true; grp.add(pillar);
      this.colliders.push({ x: px, z: pz, r: 1.6, y0: 0, y1: 999 });
    }
    // central dais with dormant malice seam (glows when colossus wakes)
    const dais = new THREE.Mesh(new THREE.CylinderGeometry(7, 8, 1.2, 12), this._mat(PAL.bank.guardianStone, { flat: true }));
    dais.position.set(xx, this.terrain.height(xx, zz) + 0.4, zz); dais.receiveShadow = true; grp.add(dais);
    const seam = new THREE.Mesh(new THREE.TorusGeometry(7.2, 0.22, 5, 24), this._mat(0x2b2f38, { emissive: PAL.bank.poisonViolet, ei: 0.4 }));
    seam.rotation.x = Math.PI / 2; seam.position.copy(dais.position); seam.position.y += 0.65;
    grp.add(seam);
    this.scene.add(grp);
    this.built.colossusArena = { pos: new THREE.Vector3(xx, this.terrain.height(xx, zz), zz), seam };
    this.points.push({ pos: this.built.colossusArena.pos, type: 'arena', radius: 26, name: 'The Sunken Ring' });
  }

  // ---------------- CAVE MOUTH (shortcut beach->plateau, Elden Ring lesson) ----------------
  _caveMouth() {
    const x = 168, z = 60;
    let xx = x, zz = z;
    // find a cliff spot on mesa south face
    for (let i = 0; i < 60; i++) {
      const txx = 130 + Math.cos(i * 0.5) * 70, tzz = -10 + Math.sin(i * 0.5) * 70;
      if (this.terrain.slopeAt(txx, tzz) > 0.45 && tzz > 20) { xx = txx; zz = tzz; break; }
    }
    const rock = this._mat(PAL.bank.dirtWarm, { flat: true });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(3.2, 1.1, 6, 10, Math.PI), rock);
    arch.position.set(xx, this.terrain.height(xx, zz) + 1.6, zz);
    const facing = Math.atan2(xx - 130, zz + 10);
    arch.rotation.y = facing + Math.PI / 2;
    arch.rotation.z = Math.PI; // opening downward? torus arc up
    arch.rotation.z = 0;
    arch.castShadow = true;
    this.scene.add(arch);
    // dark plug behind so you can't see through hill
    const plug = new THREE.Mesh(new THREE.CircleGeometry(3.1, 10), new THREE.MeshBasicMaterial({ color: 0x0d0f14 }));
    plug.position.set(xx - Math.sin(facing) * 1.2, this.terrain.height(xx, zz) + 1.6, zz - Math.cos(facing) * 1.2);
    plug.rotation.y = facing;
    this.scene.add(plug);
    this.built.cave = { x: xx, z: zz, facing, name: 'Whispering Cut' };
    this.points.push({ pos: new THREE.Vector3(xx, 0, zz), type: 'cave', radius: 5, name: 'Whispering Cut' });
  }
}
