// ============================================================
// PALETTE — the single source of truth for all color in the game.
// Every material, light, fog, sky, UI element MUST pull from here.
// See docs/research/02-color-bank.md for rationale & distribution.
// ============================================================
const PAL = (() => {
  const C = (hex) => new THREE.Color(hex);
  const bank = {
    // --- Terrain / nature (muted, earthy, low-mid saturation) ---
    grassMid:    0x6f8f5a, // dominant mid-green
    grassDry:    0xa89b6a, // sun-bleached patch
    grassDeep:   0x4c6b4f, // shadowed valleys
    dirtWarm:    0x8a6a4b, // paths, cliffs base
    rockCool:    0x6d7382, // plateau rock (blue-grey contrast to warm dirt)
    rockDark:    0x474c58,
    sandPale:    0xd9c9a3, // beach
    stoneSlate:  0x59606e, // shrine architecture
    stoneCarve:  0x7c8798,
    woodDark:    0x5d4630, // structures
    woodLight:   0x8a6a45,
    trunkBrown:  0x614a38,
    leafTemperate: 0x5f8352,
    leafAutumn:  0xb07a3c, // accent trees (rare, ~8% of forest)
    leafPine:    0x41624d,
    // --- Water ---
    waterShallow: 0x4e9aa0,
    waterDeep:    0x1f4a5e,
    waterFoam:    0xe8f2ef,
    // --- Sky / atmosphere key hues ---
    dawnHorizon:  0xe8a06a, dawnZenith:  0x4a6a9a,
    dayHorizon:   0xbfd8e8, dayZenith:   0x4f7fb5,
    duskHorizon:  0xd97a4e, duskZenith:  0x3d4a7a,
    nightHorizon: 0x1c2740, nightZenith: 0x0a1024,
    stormGrey:    0x5a6068,
    // --- Magic / interactive accents (the "verbs" colors) ---
    sheikahRed:   0xc0453a, // ancient tech accent, hearts, danger
    shrineCyan:   0x4fd8cf, // interactables, beacons, runic glow
    runeGold:     0xe0b357, // rewards, collectibles, quest glow
    windWhite:    0xdfe9ee,
    fireOrange:   0xff8a3d, fireCore: 0xffd76a,
    poisonViolet: 0x8a5fc0, // enemy/malice tint
    bloodRed:     0x9c2f2f,
    // --- Character ---
    heroTunic:    0x3f7d6a, // teal tunic (reads against green AND brown)
    heroTunicDark:0x2c5a4c,
    heroSkin:     0xd9a679,
    heroCloth:    0xe4ddc9,  // wraps/pants off-white
    heroLeather:  0x6b4a2f,
    heroMetal:    0xb8bcc4,
    horseCoat:    0x8f6b4d, horseMane: 0x3a2d22,
    enemyRust:    0x7a4a3a, enemyBone: 0xd8cdb8,
    guardianStone:0x535a68, guardianGlow: 0x4fd8cf,
    // --- UI ---
    uiInk:        0x14161c, uiParchment: 0xe9e2d0,
    uiGold:       0xd4af6a, uiRed: 0xc0453a, uiCyan: 0x4fd8cf,
  };
  const col = {};
  for (const k in bank) col[k] = C(bank[k]);
  // sRGB -> linear conversion handled by renderer outputColorSpace;
  // we author in sRGB hex and let THREE convert via setColorHex on materials.
  return {
    bank, col,
    mix(a, b, t) { return a.clone().lerp(b, t); },
    lerpHex(h1, h2, t) { return C(h1).lerp(C(h2), t).getHex(); },
  };
})();
