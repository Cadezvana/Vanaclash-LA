# VANACLASH // LA

A 3D first-person movement arena built with **Three.js** — a grid of concrete
tiles, high walls, colonnades and catwalks. You get a sword, a grapple line, a
dash, a slide, and a momentum rule that rewards never touching the ground.

```
npm install
npm run dev        # http://localhost:5173
npm run build      # production bundle in dist/
npm test           # headless movement + layout checks
```

## Controls

| Input | Action |
| --- | --- |
| `W A S D` | move |
| mouse | look (pointer lock; falls back to click-drag) |
| `LMB` | sword swing |
| `RMB` | grapple — hold to stay attached, release to fly |
| `SHIFT` | dash — any of the four directions, or a diagonal |
| `CTRL` / `C` | slide |
| `SPACE` | jump — hold to auto-hop the instant you land |
| `R` | respawn · `F` fullscreen · `M` mute · `ESC` pause |
| `[` `]` | real world speed ×0.12 … ×1.00 (readout never changes) |

`C` is an alternate slide key because `CTRL` + `W` is a reserved browser
shortcut (it can close the tab).

## The movement law

All speeds are in **u/s** (units per second). Every number below is a single
constant in [`src/config.js`](src/config.js).

| State | Speed |
| --- | --- |
| walk | **35** |
| dash | **105** |
| jumping out of a dash | **81** |
| slide | **91** |
| jumping out of a slide | **91** |
| every chained hop | **+2** |

How it works:

* **35** is the default ground speed. On the ground with no dash or slide
  running, momentum is pulled toward 35 (or 0 when you are not steering).
* **Dash** pins you at 105 for 0.22 s and there is a 0.95 s cooldown. Works on
  the ground or in the air.
* **Dash direction is your input**, not your camera — hold `A` and hit `SHIFT`
  and you dash left, hold `S` and you dash back, `W`/`D` give forward/right, and
  two keys together give a diagonal. The pressed direction keeps steering the
  launch for `CFG.dash.aim` (0.12 s), so `SHIFT` a frame before or after `A`
  still dashes left. After that the line is locked for the rest of the dash.
* **Jumping out of a dash** inside the dash window (or the 0.3 s grace after it)
  resets you to **81** — a real cost, paid for height.
* **Slide** pulls you to **91** and holds it while you are low and grounded.
  Releasing the key (or jumping) ends it. Jumping out of a slide keeps **91**.
* **Chained hops** add **+2** each. Hold `SPACE` to auto-hop on landing, or tap
  it within 0.18 s of touching down for a *perfect* buffer — both keep your
  speed. If you land without a hop, the ground eats a chunk of it (scaled by how
  hard you hit), so keeping the chain alive is the whole skill.
* In the air, nothing decays: momentum is preserved, and you can only steer it
  slowly (3.1 rad/s), which is what makes air control feel weighty.
* The chain is capped at 210 u/s.

A concrete example: `slide (91) → hop (93) → hop (95) → dash (105) → jump (81)
→ hop (83) …` — the dash resets the chain but gives you the burst.

## Displayed speed vs. world motion

The speedometer always prints the design numbers — **35 / 105 / 81 / 91** — but
the arena actually moves at `CFG.motion.scale` of them (**0.32×** by default).
Walking reads 35 while only covering **11.2 u per second of real travel**; the
dash reads 105 while moving 33.6 u/s. That keeps the authored numbers on screen
and the world playable.

* every number in `config.js` stays in *display units*
* `Player.update()` converts exactly once, where speed becomes velocity:
  `vel.xz = moveDir * speed * motion.scale`
* grapple swing speed is normalised the same way, so it still reports in
  display units
* `[` and `]` change the scale live between 0.12× and 1.00× — the readout is
  untouched, only the distance you actually cover changes

The HUD deliberately carries no speed table — no chips, no toast, no cooldown
caption repeating 105 / 81 / 91. The gauge is the only place a number appears.

## The speedometer

The HUD prints one decimal (`35.0`, `105.0`, `81.0`). The readout is *eased*
(`src/ui/Speedometer.js`) so the digits count through a speed change:

* **continuous acceleration** — walking up to 35, easing into a slide, friction
  — is followed frame-for-frame, so the readout still reaches each speed at the
  exact moment the controller does;
* **instantaneous changes** — a dash pinning you at 105, a dash jump resetting to
  81, a hard landing — are swept across in **0.24 s**, so the digits count up or
  down instead of teleporting.

It is a display-only layer: the simulation's numbers and timings are untouched,
and `npm test` asserts both halves (exact ramp tracking + sweep duration).

## Grapple

`RMB` raycasts up to 145 u. The hook flies out at 320 u/s, then reels you toward
the anchor at 132 u/s² (falloff inside 5.5 u) while gravity keeps working, so
you get a real pendulum. `W A S D` adds a little steering, and your horizontal
speed on release becomes whatever the swing gave you — chain a hop off the
landing for +2.

## The arena

The world is a 30 × 30 grid of 8-unit tiles, generated deterministically from
seed `8417`:

* 28 u perimeter walls with corner towers and amber strip lighting
* four 27 u hero pillars framing the central plaza
* a colonnade of shorter pillars, eight tower clusters
* a catwalk cross at 13.2 u with a hole over the spawn
* four raised mesas (3.6 u) with walkable stair runs
* glow-trimmed cover blocks to hop over

Geometry is merged into a handful of draw calls, and collision uses AABBs in a
spatial hash. Sword / grapple / sentinel placement all come from the same
generated list, so the level is stable across reloads.

## Project layout

```
index.html
src/
  main.js              entry
  Game.js              renderer, loop, camera, input wiring
  config.js            ALL tuning numbers
  core/Input.js        keyboard + mouse (pointer lock & drag fallback)
  core/math.js         small math helpers, seeded rng
  world/World.js       procedural arena, merged meshes, AABB queries + raycast
  world/textures.js    canvas-generated concrete / tile / glow textures
  player/Player.js     movement law, collisions, step-up, hop chaining
  player/Grapple.js    hook, rope visual, pull physics
  player/Sword.js      viewmodel, swing timeline, trail, hit window
  entities/Sentinels.js floating targets
  fx/Effects.js        particles + ambient dust (custom point shader)
  audio/AudioKit.js    procedural WebAudio sfx (no assets)
  ui/HUD.js            speedometer, ability cooldowns, toasts
tests/                 headless checks (no WebGL required)
```

## Tests

```
npm test                       # movement law: 35 / 105 / 81 / 91 / +2
node tests/world.test.js       # layout: overlaps, spawn clearance, stairs
node tests/sim.test.js         # full sim smoke test + HUD wiring
```

The movement test asserts the exact spec numbers: dash = 105, dash-jump = 81,
slide = 91, slide-jump = 91, and that each chained hop adds exactly +2.
