/**
 * VANACLASH — central tuning table.
 *
 * Units are "u" (roughly metres) and seconds. All movement numbers live here so
 * the design rules are readable in one place:
 *
 *   walk ............ 35 u/s
 *   dash ............ 105 u/s
 *   jumping out of a dash ... 81 u/s
 *   slide ........... 91 u/s
 *   jumping out of a slide .. 91 u/s
 *   every chained hop ....... +2 u/s
 */
export const CFG = {
  /**
   * The speed numbers the HUD reports (35 / 105 / 81 / 91 / +2) are authored
   * "u/s" values. `motion.scale` is how much of that actually happens in the
   * world, so the arena plays at a readable pace while the speedometer still
   * prints the exact design numbers. Lower = slower world, same readout.
   */
  motion: {
    scale: 0.32,
    min: 0.12,
    max: 1.0,
    step: 0.04,
  },

  world: {
    tile: 8, // one grid tile, in units
    grid: 30, // arena is grid x grid tiles
    seed: 8417,
    wallTop: 28,
  },

  player: {
    radius: 0.42,
    height: 1.82,
    slideHeight: 1.16,
    eye: 1.7,
    slideEye: 0.78,

    gravity: 58,
    jumpVelocity: 17,

    base: 35, // default ground speed
    maxSpeed: 210, // hard ceiling for the momentum chain
    accel: 150, // accelerating up to walk speed
    friction: 105, // losing speed on the ground
    airSteer: 3.1, // how fast you can rotate momentum in the air (rad/s)
    stepUp: 0.62,

    coyote: 0.1, // grace after walking off a ledge
    buffer: 0.18, // jump buffered before landing = perfect timing

    fov: 74,
    fovMax: 96,
    sensitivity: 0.0021,
    sprintRoll: 0.055,
  },

  dash: {
    speed: 105,
    jumpSpeed: 81, // the speed you drop to when you jump out of a dash
    duration: 0.22,
    cooldown: 0.95,
    grace: 0.3, // window after the dash where a jump still counts as a dash jump
    aim: 0.12, // the launch direction still follows your keys for this long,
    // so SHIFT then A still dashes left instead of forward
  },

  slide: {
    speed: 91,
    jumpSpeed: 91, // sliding keeps the same speed on the way out
    min: 0.26,
    cooldown: 0.3,
    accel: 340, // pulling up to slide speed
    decel: 120, // bleeding down to slide speed when arriving faster
    eye: 0.78,
  },

  grapple: {
    range: 145,
    pull: 132, // acceleration toward the anchor
    maxSpeed: 205,
    minDist: 5.5, // stop reeling once this close
    hookSpeed: 320,
    steer: 30,
    release: 3.5,
  },

  sword: {
    cooldown: 0.36,
    range: 4.1,
    arc: 0.72, // cos threshold (~44 degrees)
    damage: 1,
  },

  hop: { gain: 2 },
};

export const PALETTE = {
  fog: 0x0a0f13,
  sky: 0x18222b,
  concrete: '#3a4148',
  concreteDark: '#232930',
  concreteLight: '#4a525a',
  accent: 0xffb648,
  accentHot: 0xff7a2b,
  cyan: 0x5ef2ff,
  green: 0x7dffb0,
};
