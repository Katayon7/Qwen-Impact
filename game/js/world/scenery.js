// ============================================================
// SCENERY — instanced vegetation & rocks with wind vertex-shader
// animation, plus authored POIs (village, shrines, colossus arena,
// lighthouse, bridge). Everything scattered respects terrain biome.
// GPU budget: 1 draw call per mesh-type via InstancedMesh.
// ============================================================
class Scenery {
  constructor(scene, terrain, rng) {
    this.scene = scene; this.terrain = terrain; this.rng = rng;
    this.windUniforms = FX.windUniforms; // {uTime, uWind(vec2), uGust}
    this.burnables = [];   // grass patch instances that fire can spread to
    this.torches = [];     // point-light props (pooled lights)
    this.colliders = [];   // {x,z,r,y0,y1} cylinders for trees/rocks
    this.interactives = []; // shrine/rubble/etc markers added by director
    this._buildVegetation();
    this._buildRocks();
  }

  // ---- shared wind material factory (technique T2: bend in VS by instance-space height & world pos phase) ----
  _windMaterial(baseColor, opts = {}) {
    const mat = new THREE.MeshLambertMaterial({ color: baseColor, side: opts.double ? THREE.DoubleSide : THREE.FrontSide });
    if (!opts.noWind) {
      mat.onBeforeCompile = (sh) => {
        // per-instance phase attribute is optional: meshes that provide it
        // define USE_PHASEATTR (see _ensurePhaseDefines); others derive phase
        // from instance world position only.
        sh.vertexShader = `\n          uniform float uTime; uniform vec2 uWind; uniform float uGust;\n          #ifdef USE_PHASEATTR\n          attribute vec3 aPhaseScale; // per-instance: phase, stiffness, unused\n          #endif\n          varying float vShade;\n        ` + sh.vertexShader.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          // instance world position for phase variety
          vec4 iw = instanceMatrix * vec4(0.0,0.0,0.0,1.0);
          #ifdef USE_PHASEATTR
          float ph = aPhaseScale.x + iw.x*0.25 + iw.z*0.18;
          float stiff = aPhaseScale.y;
          #else
          float ph = iw.x*0.25 + iw.z*0.18;
          float stiff = 1.0;
          #endif
          float bendAmt = transformed.y * stiff * 0.16;
          float sway = sin(uTime*1.7 + ph) * 0.55 + sin(uTime*4.3 + ph*1.7) * 0.25;
          float gust = uGust * (sin(uTime*0.7 + ph*0.3)*0.5+0.5);
          vec2 wdir = normalize(uWind);
          transformed.x += (wdir.x*(sway*0.35 + gust*1.4)) * bendAmt;
          transformed.z += (wdir.y*(sway*0.35 + gust*1.4)) * bendAmt;
          vShade = 0.9 + 0.1*cos(sway);
        `); // NOTE: do NOT also inject into <common> — that block precedes begin_vertex, so the declaration above already covers it (double-declaring broke compilation).
        sh.fragmentShader = 'varying float vShade;' + sh.fragmentShader.replace(
          '#include <dithering_fragment>',
          '#include <dithering_fragment>\n gl_FragColor.rgb *= vShade;');
        Object.assign(sh.uniforms, {
          uTime: this.windUniforms.uTime, uWind: this.windUniforms.uWind, uGust: this.windUniforms.uGust
        });
        // the wind vertex block REQUIRES per-instance aPhaseScale; only attach
        // it to meshes that actually provide the attribute (grass/flowers/leaves)
        mat.userData.needsPhase = true;
      };
      mat.customProgramCacheKey = () => 'windy';
    }
    (this._windMats ||= []).push(mat);
    return mat;
  }

  // Three.js caches ONE program per material. The wind shader has two
  // variants (with / without the per-instance aPhaseScale attribute), so we
  // give every wind material a dedicated twin carrying the other variant and
  // re-point meshes accordingly. Called once after all scenery is built.
  bindPhaseVariants(scene) {
    for (const mat of this._windMats) {
      if (!mat.userData.needsPhase) continue;
      const twin = mat.clone();
      twin.onBeforeCompile = mat.onBeforeCompile;
      twin.userData = Object.assign({}, mat.userData, { isTwin: true });
      mat.userData.variant = '0'; twin.userData.variant = '1';
      mat.customProgramCacheKey = () => 'windy|0';
      twin.customProgramCacheKey = () => 'windy|1';
      mat.userData.twin = twin;
      scene.add(new THREE.Object3D()); // no-op keeps traverse simple
      scene.__twins = scene.__twins || [];
      scene.__twins.push(twin);
    }
    scene.traverse(o => {
      if (!o.isMesh || !o.material || !o.material.userData || !o.material.userData.needsPhase) return;
      const hasAttr = !!(o.geometry && o.geometry.attributes && o.geometry.attributes.aPhaseScale);
      const want = hasAttr ? '1' : '0';
      let m = o.material;
      if (m.userData.variant !== want) {
        o.material = want === '1' ? m.userData.twin : (m.userData.originMat || m);
        // if current is twin but want base: find origin
        if (want === '0' && m.userData.isTwin) {
          o.material = m.userData.originMat || null;
          if (!o.material) { // locate origin by scanning wind mats
            o.material = this._windMats.find(x => x.userData.twin === m) || m;
          }
        }
      }
    });
    // link origin pointers on twins (needed above) — second pass for safety
    for (const mat of this._windMats) {
      if (mat.userData.twin) { mat.userData.twin.userData.originMat = mat; }
    }
  }

  _addAttr(instCount) {
    const arr = new Float32Array(instCount * 3);
    return new THREE.InstancedBufferAttribute(arr, 3);
  }

  _placeOnTerrain(obj, x, z, yOff = 0) {
    obj.position.set(x, this.terrain.height(x, z) + yOff, z);
  }

  // ---- GRASS: crossed billboards, instanced, burnable ----
  _grassBladeGeo() {
    const g = new THREE.PlaneGeometry(0.9, 1.15, 1, 3);
    g.translate(0, 0.575, 0);
    const g2 = g.clone(); g2.rotateY(Math.PI / 2.3);
    const merged = THREE.BufferGeometryUtils ? THREE.BufferGeometryUtils.mergeGeometries([g, g2]) : this._manualMerge([g, g2]);
    return merged;
  }
  _manualMerge(geos) {
    // three r160+ primitive geometries are non-indexed — normalize by giving
    // each geometry an explicit sequential index before merging.
    geos = geos.map(g => {
      if (g.index) return g;
      const h = g.clone();
      const c = h.attributes.position.count, a = new Uint32Array(c);
      for (let i = 0; i < c; i++) a[i] = i;
      h.setIndex(new THREE.BufferAttribute(a, 1));
      return h;
    });
    let vCount = 0, iCount = 0;
    geos.forEach(g => { vCount += g.attributes.position.count; iCount += g.index ? g.index.count : 0; });
    const pos = new Float32Array(vCount * 3), nor = new Float32Array(vCount * 3), uv = new Float32Array(vCount * 2);
    const idx = new Uint32Array(iCount);
    let vo = 0, io = 0;
    geos.forEach(g => {
      const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
      pos.set(p.array, vo * 3); if (n) nor.set(n.array, vo * 3); if (u) uv.set(u.array, vo * 2);
      const ix = g.index;
      for (let i = 0; i < ix.count; i++) idx[io + i] = ix.getX(i) + vo;
      io += ix.count; vo += p.count;
    });
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    return out;
  }

  _buildVegetation() {
    const T = this.terrain, R = this.rng, S = this.scene;
    // ---------- grass ----------
    const GRASS_N = 9000;
    const gg = this._grassBladeGeo();
    const gmats = [
      this._windMaterial(PAL.bank.grassMid),
      this._windMaterial(PAL.bank.grassDry),
      this._windMaterial(PAL.bank.grassDeep),
    ];
    this.grassInst = [];
    const buckets = [[], [], []];
    for (let i = 0; i < GRASS_N; i++) {
      const x = R.range(-200, 200), z = R.range(-200, 200);
      if (T.isWater(x, z)) continue;
      const b = T.biome(x, z);
      if (b === 'cliff' || b === 'beach') continue;
      const dryness = T.p2.noise2(x * 0.02, z * 0.02);
      const bucket = dryness > 0.25 ? 1 : (b === 'forest' ? 2 : 0);
      buckets[bucket].push([x, z, R.range(0, Math.PI * 2), R.range(0.7, 1.5)]);
    }
    buckets.forEach((list, bi) => {
      const im = new THREE.InstancedMesh(gg, gmats[bi], list.length);
      const ps = this._addAttr(list.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3();
      list.forEach(([x, z, rot, sc], i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot);
        pv.set(x, T.height(x, z) - 0.05, z); sv.set(sc, sc * R.range(0.8, 1.3), sc);
        m.compose(pv, q, sv); im.setMatrixAt(i, m);
        ps.array[i * 3] = R.range(0, 10); ps.array[i * 3 + 1] = 1.0;
        if (bi !== 2 && i % 7 === 0) this.burnables.push({ x, z, alive: true, im, idx: i });
      });
      im.instanceMatrix.needsUpdate = true;
      im.geometry.setAttribute('aPhaseScale', ps);
      im.castShadow = false; im.receiveShadow = false; // perf: grass unshadowed, reads via AO tint
      im.frustumCulled = false;
      S.add(im); this.grassInst.push(im);
    });

    // ---------- flowers (accent specks: gold/red/white only, palette rule) ----------
    const FL_N = 900;
    const fg = new THREE.CircleGeometry(0.16, 6);
    fg.rotateX(-Math.PI / 2);
    const stem = new THREE.CylinderGeometry(0.02, 0.03, 0.55, 4); stem.translate(0, 0.27, 0);
    // two instanced meshes — stems + heads (avoids mixed-attribute merge)
    const stemMat = this._windMaterial(0x4c6b4f);
    const headMat = this._windMaterial(PAL.bank.runeGold);
    const stems = new THREE.InstancedMesh(stem, stemMat, FL_N);
    const heads = new THREE.InstancedMesh(fg, headMat, FL_N);
    const fps = this._addAttr(FL_N), hps = this._addAttr(FL_N);
    let fi = 0;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
    for (let i = 0; i < FL_N * 3 && fi < FL_N; i++) {
      const x = R.range(-190, 190), z = R.range(-190, 190);
      const b = T.biome(x, z);
      if (b !== 'meadow' && b !== 'drymeadow') continue;
      const y = T.height(x, z);
      pv.set(x, y, z); q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R.range(0, 6.28)); sv.setScalar(R.range(0.8, 1.4));
      m.compose(pv, q, sv);
      stems.setMatrixAt(fi, m);
      pv.y = y + 0.52; m.compose(pv, q, sv); heads.setMatrixAt(fi, m);
      fps.array[fi * 3] = R.range(0, 10); fps.array[fi * 3 + 1] = 1.6;
      hps.array[fi * 3] = fps.array[fi * 3]; hps.array[fi * 3 + 1] = 1.6;
      fi++;
    }
    stems.count = fi; heads.count = fi;
    stems.geometry.setAttribute('aPhaseScale', fps); heads.geometry.setAttribute('aPhaseScale', hps);
    stems.frustumCulled = heads.frustumCulled = false;
    S.add(stems); S.add(heads);

    // ---------- TREES: 3 LOD-ish variants, hero trees near paths ----------
    this._buildTrees();
  }

  _buildTrees() {
    const T = this.terrain, R = this.rng, S = this.scene;
    const kinds = [
      { name: 'oak', count: 520, leaf: PAL.bank.leafTemperate },
      { name: 'pine', count: 420, leaf: PAL.bank.leafPine },
      { name: 'autumn', count: 70, leaf: PAL.bank.leafAutumn }, // the 8% accent rule
      { name: 'hero', count: 26, leaf: PAL.bank.leafTemperate },
    ];
    for (const k of kinds) {
      const tg = new THREE.CylinderGeometry(k.name === 'hero' ? 0.4 : 0.22, k.name === 'hero' ? 0.6 : 0.36, k.name === 'pine' ? 5.5 : 4.4, 7);
      tg.translate(0, (k.name === 'pine' ? 5.5 : 4.4) / 2, 0);
      const leafGeos = [];
      if (k.name === 'pine') {
        for (let i = 0; i < 3; i++) { const c = new THREE.ConeGeometry(2.6 - i * 0.7, 2.8, 7); c.translate(0, 4.4 - 0.6 + i * 1.7, 0); leafGeos.push(c); }
      } else {
        const blob = new THREE.IcosahedronGeometry(k.name === 'hero' ? 3.4 : 2.3, 1);
        blob.scale(1.15, 0.9, 1.15); blob.translate(0, 5.6, 0); leafGeos.push(blob);
        if (k.name !== 'autumn') { const b2 = new THREE.IcosahedronGeometry(1.6, 1); b2.translate(1.5, 4.8, 0.5); leafGeos.push(b2); }
      }
      const leafGeo = this._manualMerge(leafGeos);
      const trunkMat = new THREE.MeshLambertMaterial({ color: PAL.bank.trunkBrown });
      const leafMat = this._windMaterial(k.leaf, {}); // leaves sway subtly
      const trunks = new THREE.InstancedMesh(tg, trunkMat, k.count);
      const leaves = new THREE.InstancedMesh(leafGeo, leafMat, k.count);
      const lp = this._addAttr(k.count);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
      let n = 0, tries = 0;
      while (n < k.count && tries < k.count * 30) {
        tries++;
        let x, z, y;
        if (k.name === 'hero') { // along river & village path
          const t = R.range(-1, 1);
          x = 20 + Math.sin(t * 3) * 46 + t * 60 + R.range(-14, 14);
          z = t * 150 + R.range(-16, 16);
        } else {
          x = R.range(-205, 205); z = R.range(-205, 205);
        }
        if (T.isWater(x, z)) continue;
        const b = T.biome(x, z);
        if (b === 'cliff' || b === 'beach' || b === 'highland') continue;
        if (k.name === 'pine' && !(b === 'forest' || x < -40)) continue;
        if (k.name === 'oak' && b === 'forest' && R() < 0.5) continue;
        if (k.name === 'autumn' && !(b === 'meadow' || b === 'forest')) continue;
        y = T.height(x, z);
        const scl = k.name === 'hero' ? R.range(1.3, 1.7) : R.range(0.75, 1.25);
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), R.range(0, 6.28));
        pv.set(x, y, z); sv.set(scl, scl * R.range(0.9, 1.3), scl);
        m.compose(pv, q, sv);
        trunks.setMatrixAt(n, m); leaves.setMatrixAt(n, m);
        lp.array[n * 3] = R.range(0, 10); lp.array[n * 3 + 1] = k.name === 'hero' ? 0.5 : 0.8;
        this.colliders.push({ x, z, r: 0.9 * scl, y0: y, y1: y + 5 * scl });
        n++;
      }
      trunks.count = leaves.count = n;
      leaves.geometry.setAttribute('aPhaseScale', lp);
      trunks.castShadow = leaves.castShadow = true;
      trunks.receiveShadow = leaves.receiveShadow = true;
      trunks.frustumCulled = leaves.frustumCulled = false;
      S.add(trunks); S.add(leaves);
    }
  }

  _buildRocks() {
    const T = this.terrain, R = this.rng, S = this.scene;
    const rockGeo = new THREE.IcosahedronGeometry(1, 1);
    // randomize verts for craggy silhouette (seeded)
    const pa = rockGeo.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const f = 0.75 + makeRNG(i * 7919 + 13)() * 0.5;
      pa.setXYZ(i, pa.getX(i) * f, pa.getY(i) * f * 0.7, pa.getZ(i) * f);
    }
    rockGeo.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ color: PAL.bank.rockCool });
    const N = 260;
    const im = new THREE.InstancedMesh(rockGeo, mat, N);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < N * 8 && n < N; i++) {
      const x = R.range(-210, 210), z = R.range(-210, 210);
      const b = T.biome(x, z);
      if (T.isWater(x, z) && R() < 0.85) continue;
      if (!(b === 'cliff' || b === 'highland' || b === 'beach' || T.isWater(x, z))) continue;
      const s = b === 'beach' ? R.range(0.6, 1.6) : R.range(1, 4.5);
      const y = T.height(x, z) - s * 0.3;
      q.setFromEuler(new THREE.Euler(R.range(0, 3), R.range(0, 6.28), R.range(0, 3)));
      pv.set(x, y, z); sv.set(s * R.range(0.8, 1.4), s * R.range(0.6, 1), s * R.range(0.8, 1.4));
      m.compose(pv, q, sv); im.setMatrixAt(n, m);
      if (s > 2) this.colliders.push({ x, z, r: s * 0.8, y0: y, y1: y + s });
      n++;
    }
    im.count = n; im.castShadow = im.receiveShadow = true; im.frustumCulled = false;
    S.add(im);
  }

  // burn a grass instance (fire spread hook)
  killGrass(entry) {
    if (!entry.alive) return;
    entry.alive = false;
    const m = new THREE.Matrix4(); m.makeScale(0.0001, 0.0001, 0.0001);
    entry.im.setMatrixAt(entry.idx, m);
    entry.im.instanceMatrix.needsUpdate = true;
  }
}
