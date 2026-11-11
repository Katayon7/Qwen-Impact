// ============================================================
// TERRAIN — analytic heightfield: one function answers every query
// (mesh, physics raycast, normals, biome color, slope for climbing).
// Island shape: radial falloff into ocean, ridge to the north,
// plateau mesa east, forest valley west, beach south, river carve.
// ============================================================
class Terrain {
  constructor(seed) {
    this.perlin = new Perlin(seed);
    this.p2 = new Perlin(seed ^ 0x9e3779b9);
    this.size = 480;           // world spans -240..240
    this.seaLevel = 0.0;
    this.meshRes = 192;        // vertices per side for render mesh
    this.heightCache = new Map(); // small LRU-ish cache for hot queries
    this._cacheKeys = [];
  }

  // ---- island mask: 1 inland, 0 ocean ----
  mask(x, z) {
    const r = Math.sqrt(x * x + z * z) / 210;
    // wobble the coastline with low-freq noise so it isn't a disc
    const coast = this.perlin.noise2(x * 0.006 + 11, z * 0.006 - 7) * 0.18;
    const m = 1 - MATH.smoothstep(0.62, 1.05, r + coast);
    return MATH.clamp(m, 0, 1);
  }

  rawHeight(x, z) {
    const p = this.perlin, q = this.p2;
    // base rolling hills
    let h = p.fbm(x * 0.0045, z * 0.0045, 5) * 26 + 6;
    // northern ridge line (primary landmark spine)
    const ridge = Math.exp(-Math.pow((z + 150) / 55, 2)) * Math.exp(-Math.pow((x - 30) / 190, 2));
    h += ridge * (58 + p.fbm(x * 0.02, z * 0.02, 3) * 16);
    // eastern plateau mesa (flat-topped, climbable cliffs)
    const mesaD = Math.hypot(x - 130, z + 10);
    if (mesaD < 85) {
      const top = 40 + q.fbm(x * 0.01, z * 0.01, 2) * 6;
      const edge = MATH.smoothstep(85, 62, mesaD);
      h = MATH.lerp(h, top, edge);
    }
    // western forest valley (dips down, sheltered)
    const val = Math.exp(-Math.pow((x + 120) / 70, 2)) * Math.exp(-Math.pow((z - 20) / 110, 2));
    h -= val * 14;
    // southern gentle beach shelf
    const shelf = Math.exp(-Math.pow((z - 175) / 60, 2));
    h = MATH.lerp(h, 3 + p.noise2(x * 0.02, z * 0.02) * 1.5, shelf * 0.75);
    // river carve from ridge to south bay (spline via field)
    const rx = 20 + Math.sin(z * 0.018) * 46 + p.noise2(0, z * 0.01) * 22;
    const rd = Math.abs(x - rx);
    const riverW = 10 + Math.max(0, (z + 150)) * 0.012;
    if (rd < riverW * 2.4 && z > -150) {
      const carve = (1 - MATH.smoothstep(riverW * 0.4, riverW * 2.4, rd)) * MATH.smoothstep(-160, -110, z);
      h -= carve * (h + 3.2);
    }
    return h;
  }

  height(x, z) {
    const key = ((x * 4 | 0) << 16) ^ ((z * 4 | 0)); // ~0.25m quantized cache
    const c = this.heightCache.get(key);
    if (c !== undefined) return c;
    let h = this.rawHeight(x, z);
    // pull under water smoothly below sea for clean shoreline
    const m = this.mask(x, z);
    h = h * m - (1 - m) * 24; // ocean floor drops away
    if (this._cacheKeys.length > 40000) { this.heightCache.clear(); this._cacheKeys = []; }
    this.heightCache.set(key, h);
    return h;
  }

  normal(x, z, out = new THREE.Vector3()) {
    const e = 1.2;
    const hL = this.height(x - e, z), hR = this.height(x + e, z);
    const hD = this.height(x, z - e), hU = this.height(x, z + e);
    out.set(hL - hR, 2 * e, hD - hU).normalize();
    return out;
  }

  slopeAt(x, z) { return 1 - this.normal(x, z).y; } // 0 flat, ~1 vertical

  isWater(x, z) { return this.height(x, z) < this.seaLevel - 0.02; }

  waterDepth(x, z) { const h = this.height(x, z); return h < this.seaLevel ? this.seaLevel - h : 0; }

  // point-in-river test for bridge placement / wading FX
  inRiver(x, z) {
    if (z < -150 || z > 190) return false;
    const rx = 20 + Math.sin(z * 0.018) * 46 + this.perlin.noise2(0, z * 0.01) * 22;
    return Math.abs(x - rx) < 9 && this.height(x, z) < this.seaLevel + 1.5;
  }

  // ---- biome weights for coloring & scattering ----
  biome(x, z) {
    const h = this.height(x, z), s = this.slopeAt(x, z);
    if (h < this.seaLevel + 0.4 && h > -2) return 'beach';
    if (s > 0.55) return 'cliff';
    if (h > 34) return 'highland';
    const wet = this.p2.fbm(x * 0.006 + 50, z * 0.006, 3);
    if (x < -50 && wet > -0.15) return 'forest';
    if (wet > 0.35) return 'forest';
    if (wet < -0.3) return 'drymeadow';
    return 'meadow';
  }

  vertexColor(x, z, out /*THREE.Color*/) {
    const b = this.biome(x, z);
    const n = this.perlin.noise2(x * 0.05, z * 0.05);      // patchiness
    const n2 = this.p2.noise2(x * 0.012, z * 0.012);       // macro variation
    const C = PAL.col;
    switch (b) {
      case 'beach': out.copy(C.sandPale).lerp(C.grassMid, MATH.smoothstep(2, 6, this.height(x, z)) * 0.25); break;
      case 'cliff': {
        const h = this.height(x, z);
        out.copy(C.dirtWarm).lerp(C.rockCool, MATH.smoothstep(14, 34, h) * 0.8 + n * 0.08);
        break;
      }
      case 'highland': out.copy(C.rockCool).lerp(C.grassDry, 0.35 + n2 * 0.2); break;
      case 'forest': out.copy(C.grassDeep).lerp(C.leafPine, 0.25 + n * 0.15); break;
      case 'drymeadow': out.copy(C.grassMid).lerp(C.grassDry, 0.55 + n * 0.2); break;
      default: out.copy(C.grassMid).lerp(C.grassDeep, n2 * 0.5 + 0.25);
    }
    // subtle darkening in valleys (ambient occlusion feel, free)
    out.multiplyScalar(0.9 + 0.1 * MATH.clamp(this.height(x, z) / 30, 0, 1));
    return out;
  }

  // ---- build render mesh ----
  buildMesh() {
    const res = this.meshRes, S = this.size;
    const geo = new THREE.PlaneGeometry(S, S, res, res);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const tmpC = new THREE.Color(), uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) + (uv.getX(i) - 0.5) * 0; // plane already in world XZ centered
      const z = pos.getZ(i);
      const y = this.height(x, z);
      pos.setY(i, y);
      this.vertexColor(x, z, tmpC);
      colors[i * 3] = tmpC.r; colors[i * 3 + 1] = tmpC.g; colors[i * 3 + 2] = tmpC.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    // secondary UV for detail noise in shader
    const uv2 = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) { uv2[i * 2] = pos.getX(i) * 0.05; uv2[i * 2 + 1] = pos.getZ(i) * 0.05; }
    geo.setAttribute('uv2', new THREE.BufferAttribute(uv2, 2));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0, dithering: true });
    // inject micro-detail noise into shading without textures (new technique note #T1)
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = FX.sharedUniforms.uTime;
      sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', `
        #include <dithering_fragment>
        float spk = fract(sin(dot(vUv2 * vec2(127.1,311.7), vec2(43758.5453,1234.345))));
        gl_FragColor.rgb *= 0.96 + 0.06*spk;
      `);
      sh.fragmentShader = 'varying vec2 vUv2;' + sh.fragmentShader;
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vUv2 = uv2;');
      sh.vertexShader = 'attribute vec2 uv2; varying vec2 vUv2;' + sh.vertexShader;
    };
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    return mesh;
  }
}
