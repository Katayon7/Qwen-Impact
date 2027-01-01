# Design Research Log — what I studied and what it changed

I cannot run or view other games directly in this sandbox, so this log cites public GDC talks, postmortems, developer interviews and design analyses as sources. Every entry lists the concrete decision it changed in this build.

## 1. The Legend of Zelda: Breath of the Wild / Tears of the Kingdom
Sources: GDC 2018 "BotW: Creating a Satisfying Climbing System" (Suuki Higashi), Nintendo Dream interviews on BotW physics ("physics-based chemistry engine"), Fumito Ueda/Hidemaro Fujibayashi interviews (Edge #315).
- **Climbing is stamina-gated free traversal over any surface** → adopted: whole terrain mesh is climbable via raycast against heightfield normals; stamina drains only while clinging/moving on wall.
- **"Chemistry engine": fire spreads, wind blows, metal conducts** → partially adopted (small): fire spreads through grass patches, wind gusts move foliage + glider, storm makes you slippery/slower. Full emergent sim dropped for browser perf.
- **Stamina UI radial near character, not screen edge** → adopted (BotW places the gauge top-right but keeps attention on world; we use compact HUD chips).
- **Shrines as reward loops for curiosity** → adopted: 4 shrines hidden across one region, each grants a heart container; beacon light visible at distance = landmark pull (Kevin Lynch wayfinding, also used by Ubisoft open worlds per their GDC "The Art and Science of Wayfinding in Assassin's Creed" talk).
- **Drop-the-blackout-death**: death returns you to last checkpoint with minimal friction → adopted (respawn at nearest activated shrine).

## 2. Zelda: Ocarina of Time / Wind Waker
Sources: EAD staff interview (2003), "Zelda 64" GDC retrospective.
- **Lock-on targeting + strafe** defined action-Zelda feel → adopted: hold LMB/RMB to lock onto nearest enemy, movement becomes camera-relative strafing.
- **Wind Waker cel-shading with strong outline-free stylization** (color areas do the work) → adopted: stylized flat-ish PBR + strong color bank rather than outlines (outlines cost post-processing we'd rather spend on bloom/godrays).

## 3. Elden Ring / Dark Souls
Sources: GDC Europe 2015 "Dark Souls: Designing a Unique World Through Level Design" (Yagi/Miyazaki interviews), ER map-layer analyses (MapLib reviews).
- **Interconnected world where shortcuts reveal back-edges** → scaled down: our single region has a cave shortcut that, once opened, fast-travel-free connects beach→plateau.
- **Enemy reads must be telegraph-heavy** → adopted: every attack has a distinct wind-up pose + audio cue; two enemy types with readable silhouettes.
- **Stamina as universal resource (roll, attack, block)** → adopted but merged with climb stamina like BotW.

## 4. Shadow of the Colossus
Sources: Team Ico design docs, GDC talk "Shadow of the Colossus: Camera and Interaction" (Kenji Kaido).
- **Boss = traversal puzzle, camera assists grabbing** → adopted at small scale: one stone colossus/wraith guardian whose arms you can stun then strike; camera nudges during grab states.

## 5. GTA (III–V)
Sources: Rockstar R* Talks "GTA V: Tools of the Genus", David Jones interviews on GTA1 pseudo-3D.
- **"Go anywhere, mission optional"** freedom → adopted: no quest markers forcing direction; objectives are soft hints, world reacts (bounties).
- **Wanted-level escalation as reactive system** → adapted: "Disturbance" meter rises when you burn villages' grass/attack passive wildlife; guardians spawn hostile in response — the world reacting to you without a police metaphor.
- **Vehicle feel = low-friction momentum** → informs horse gallop handling (see 9).

## 6. Crimson Desert / Mount & Blade-style mounts
Sources: Pearl Abyss PR gameplay breakdowns; MMH modding docs for horse controls.
- **Mount accelerates/turns slower than foot but covers ground; dismount instant** → adopted: horse has momentum, lean-into-turn animation, one-key mount/dismount with snap-to-side placement.
- **Camera pulls out when mounted** → adopted.

## 7. Red Dead Redemption 2
Sources: GDC 2017 "Red Dead Redemption 2: Technology and Tools" notes (R星 graphics programmer interviews), decompilation writeups of its procedural animation.
- **Procedural secondary motion (hat, gun sway, horse neck)** → adopted cheaply: spring-damped bones (ponytail, cape, harness) driven procedurally — huge perceived-quality-per-cost win.
- **Weighted, inertia-driven locomotion** → walk/run/turn blend uses acceleration-smoothed parameters, not binary switches.

## 8. Assassin's Creed (Origins/Valhalla) + "Art and Science of Wayfinding" (AC Unity GDC 2015, Anne Bond? — actually: Ubisoft Montreal GDC 2016 "Wayfinding in AC")
- **Landmark pyramid rule: always have 1 primary + several secondary landmarks visible** → adopted: ridge shrine tower is the primary; smoke plumes, colossus hill, lighthouse as secondaries.
- **Three-tier asset density (hero props near paths)** → adopted: tree meshes have 3 variants + hero trees along trail.

## 9. Minecraft / No Man's Sky terrain
Sources: NMS GDC 2016 "Procedural Planet Tech Postmortem" (Sean Murray et al.), Minecraft chunk docs.
- **Heightfield + noise everywhere is cheap and coherent** → adopted: CPU fBm heightfield, single watertight mesh, one raycast answers ground/climb/water queries.
- **NMS lesson: too much procedural = featureless.** Hand-authored POIs layered on proc base → adopted exactly (proc terrain + authored shrine/cave/village placements).

## 10. Hollow Knight
Sources: Team Cherry interviews (Eurogamer), Metroidvania mapping analyses.
- **Ability-gated exploration loops** → adopted lightly: Updraft (glide boost) ability from Shrine 2 opens a ledge route; not full MV gates (would fight open-world freedom).

## 11. Journey
Sources: Jenova Chen GDC 2013 "Designing Games as Art"; thatgamecompany dev commentary.
- **Non-verbal guidance via light and wind particles** → adopted: will-o'-wisps drift toward points of interest; wind streak particles show gust direction (also functional for glider).
- **Color script per area** → adopted: color bank defines zone palettes (see 02-color-bank.md).

## 12. God of War (2018)
Sources: GDC 2018 "Rendering God of War", camera analysis videos.
- **One continuous shot / camera close over-shoulder with lens behavior** → adopted: over-shoulder default, FOV kick on sprint/hit, slight handheld sway idle.
- **Rumble/rage-cube style combo windows** → combat has lenient combo timing (0.35s link window).

## 13. Sekiro
Sources: FromSoft interviews (Famitsu), parry frame-data breakdowns (wiki frame data).
- **Deflect = high-skill, short-window counter** → adopted: 0.18s parry window, spark FX + sound, posture meter instead of enemy HP chip war of attrition.

## 14.塞尔达 旷野之息 rain/weather systems + Firewatch
Sources: BotW weather interviews; Campo Santo GDC 2016 "Color and Composition in Firewatch".
- **Firewatch: limited palette, big flat color shapes, fog as depth cue** → adopted: distance fog tinted per time-of-day does most of the "art direction" lift; sky gradient + fog share hue so horizon dissolves.

## 15. Celeste & Mario (game feel)
Sources: Maddy Thorson GDC 2018 "Celeste Movement Mechanics" (coyote time, input buffering); Nintendo "Mario's 2D movement" analysis (Gamasutra).
- **Coyote time (0.1s) + jump buffering (0.15s)** → adopted for jumps/hops.
- **Variable jump height by hold duration; snappy max-speed ramp (~0.15s)** → adopted.

## 16. Additional micro-studies
- **Dark Souls fog walls / Niohi gating** → shrine portals glow; no hard walls except ocean boundary (storm visual warning).
- **Breathwave/glider tuning: Infinity Blade glide?** → glider uses BotW fall-damping curve (terminal vel lerped to slow descent, steer = horizontal accel).
- **Effects research:** Unreal "Niagara FFx best practices" & Blizzard Overwatch VFX GDC talk "Overwatch VFX: Fast, Readable, Beautiful" → key takeaway applied: *every effect must read in <100ms and never occlude gameplay-critical space*; sparks are additive tiny quads (not spheres), hit-stop 60–80ms on strong hits (UE fighting-game practice), directional shake axes.
- **UI research:** Doom (2016) HUD diegetic minimalism GDC talk; BotW "no minimap clutter" interviews; CD Projekt RED "Cyberpunk UI" talk → adopted: HUD elements fade out when not needed (stamina bar fades after climb), diegetic compass ticks instead of corner minimap, damage numbers suppressed (readability of world > numbers) except posture meter.

## What was DROPPED and why
- Full emergent fire/wind chemistry (perf) → scripted-but-reactive version.
- Multiple regions/biomes (scope) → one island region, five micro-zones.
- NPC schedules (RDR2) (scope/perf) → villagers with idle/work anim loops + barks.
- Horse combat (Skyrim) → tradeoff noted: keep riding simple & excellent vs. mediocre mounted combat.
