# Color Bank & Composition Rules

Authoring space: sRGB hex. Renderer uses ACES tone mapping (exposure ~1.05) so authored mids land slightly filmic; nothing above L*≈88 except sun/bloom sources, nothing below L*≈8 except pupil-black UI ink.

## Value distribution target (per frame)
- 60–70% of pixels: muted nature mids (grassMid `#6f8f5a`, grassDeep `#4c6b4f`, dirtWarm `#8a6a4b`, rockCool `#6d7382`)
- 15–20%: sky/fog gradient (hue-matched to fog so horizon dissolves — Firewatch rule)
- 8–10%: shadow masses (cool, never pure black: `#2a3040` min in daylight)
- ≤3%: saturated accents — these are the "verbs": shrineCyan `#4fd8cf` = interactable/safe magic, runeGold `#e0b357` = reward, sheikahRed/fireOrange = danger/heat, poisonViolet `#8a5fc0` = malice. **Rule: a pixel is only bright-saturated if it means something.**

## Zone color scripts (Journey-derived)
| Zone | Dominant | Accent | Fog tint (day) |
|---|---|---|---|
| Beach/cove | sandPale, waterShallow | foam white | warm haze `#cfd8d0` |
| Meadow+village | grassMid, woodLight | autumn trees 8% | pale green-gold |
| Forest | leafPine, trunkBrown | fireflies gold at night | deep teal-green |
| Plateau/cliffs | rockCool, grassDry | lichen speck | cool blue-grey |
| Shrine interiors/runes | stoneSlate | shrineCyan glow | none (interior) |
| Night everywhere | value drops, hue shifts blue `#1c2740→#0a1024`; fire/torch become dominant warm accents | | |

## Time-of-day light keys (hex, linear-space multipliers applied in code)
- Dawn: sun `#ffb27a` @0.9, ambient `#5a6a92` @0.35, fog horizon dawnHorizon
- Day: sun `#fff2dc` @1.25, ambient `#8fa7c9` @0.5
- Dusk: sun `#ff8a4e` @0.85, ambient `#4a4a78` @0.35
- Night: moon `#7a8fc0` @0.28, ambient `#202a4a` @0.22
Storm override: desaturate toward stormGrey, sun dims to 0.4, fog closes in.

## Character contrast rule
Hero tunic teal `#3f7d6a` chosen because it separates from both green forest AND brown ruins (complementary-ish against autumn/dirt), while skin/hair stay warm → silhouette reads at 200m. Enemies read via bone-white + rust on dark bodies; malice violet glow only when hostile (disturbance system communicates state through color).
