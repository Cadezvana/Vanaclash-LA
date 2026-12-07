/**
 * Headless checks for the movement law. Run with `npm test`.
 * The Player only needs `world.spawn` and `world.query`, so the world is faked.
 */
import * as THREE from 'three';
import { Player } from '../src/player/Player.js';
import { CFG } from '../src/config.js';

let failures = 0;
let checks = 0;

function ok(cond, label, extra = '') {
  checks++;
  if (cond) {
    console.log(`  \x1b[32m✓\x1b[0m ${label}`);
  } else {
    failures++;
    console.log(`  \x1b[31m✗\x1b[0m ${label} ${extra}`);
  }
}

function near(a, b, tol, label) {
  ok(Math.abs(a - b) <= tol, `${label} (${a.toFixed(2)} ≈ ${b})`, `got ${a}`);
}

class FakeInput {
  constructor() {
    this.keys = new Set();
    this.pressedKeys = new Set();
  }
  down(code) {
    return this.keys.has(code);
  }
  pressed(code) {
    return this.pressedKeys.has(code);
  }
  mouseDown() {
    return false;
  }
  mousePressed() {
    return false;
  }
  press(code) {
    this.keys.add(code);
    this.pressedKeys.add(code);
  }
  release(code) {
    this.keys.delete(code);
  }
  endFrame() {
    this.pressedKeys.clear();
  }
}

function makeWorld() {
  return {
    spawn: new THREE.Vector3(0, 0.02, 0),
    spawnYaw: 0,
    boxes: [{ minX: -600, minY: -2, minZ: -600, maxX: 600, maxY: 0, maxZ: 600 }],
    query(minX, minZ, maxX, maxZ, out = []) {
      out.length = 0;
      for (const b of this.boxes) {
        if (maxX <= b.minX || minX >= b.maxX || maxZ <= b.minZ || minZ >= b.maxZ) continue;
        out.push(b);
      }
      return out;
    },
  };
}

function makePlayer(events = {}) {
  const world = makeWorld();
  const p = new Player(world, events);
  p.yaw = 0;
  return { p, world };
}

/** Advance the sim in fixed 120Hz steps. */
function sim(p, input, seconds) {
  const dt = 1 / 120;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    // the whole frame shares one set of press edges
    p.update(dt, input, true);
    input.endFrame();
  }
}

console.log('\nVANACLASH movement checks\n');

/* ---------------------------------------------------------------- walking */
{
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('KeyW');
  sim(p, input, 1.2);
  near(p.speed, CFG.player.base, 0.5, 'walk settles at 35 u/s');
  ok(p.grounded, 'player is grounded');
  ok(p.pos.y < 0.05 && p.pos.y > -0.05, 'player rests on the floor');

  // stop moving → speed bleeds off
  input.release('KeyW');
  sim(p, input, 1.2);
  near(p.speed, 0, 0.2, 'standing still settles at 0 u/s');
}

/* ------------------------------------------------------------------ dash */
{
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('KeyW');
  sim(p, input, 0.8);
  input.press('ShiftLeft');
  p.update(1 / 120, input, true);
  near(p.speed, CFG.dash.speed, 0.01, 'dash instantly hits 105 u/s');
  input.endFrame();
  sim(p, input, 0.12);
  near(p.speed, CFG.dash.speed, 0.01, 'dash holds 105 through its window');
}

/* ------------------------------------------------------------- dash jump */
{
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('KeyW');
  sim(p, input, 0.6);
  input.press('ShiftLeft');
  sim(p, input, 0.1);
  input.press('Space');
  sim(p, input, 1 / 120);
  near(p.speed, CFG.dash.jumpSpeed, 0.01, 'jumping out of a dash drops you to 81 u/s');
  ok(!p.grounded, 'dash jump leaves the ground');
}

/* ----------------------------------------------------------------- slide */
{
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('KeyW');
  sim(p, input, 0.8);
  input.press('ControlLeft');
  sim(p, input, 0.4);
  near(p.speed, CFG.slide.speed, 0.5, 'slide holds 91 u/s');
  ok(p.sliding, 'slide state is active');
  ok(p.height < CFG.player.height, 'slide lowers the collider');
  input.press('Space');
  sim(p, input, 1 / 120);
  near(p.speed, CFG.slide.jumpSpeed, 0.01, 'jumping out of a slide keeps 91 u/s');
}

/* ------------------------------------------------------- bunny hop +2s */
{
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('KeyW');
  input.press('Space');
  sim(p, input, 0.6);

  const samples = [];
  for (let i = 0; i < 6; i++) {
    sim(p, input, 1.3);
    samples.push(p.speed);
  }
  const first = samples[1];
  const last = samples[samples.length - 1];
  ok(last > first + 6, `hop chain keeps gaining speed (${first.toFixed(1)} → ${last.toFixed(1)})`);
  ok(p.stats.hops >= 6, `held space auto-hops (${p.stats.hops} hops)`);
  ok(p.chain >= 3, `hop chain counter climbs (${p.chain})`);

  const gainPerHop = (p.speed - CFG.player.base) / p.stats.hops;
  near(gainPerHop, CFG.hop.gain, 0.35, 'each hop adds +2 u/s');
}

/* --------------------------------------------------------- perfect timing */
{
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('KeyW');
  sim(p, input, 0.5);

  // jump once to get airborne, then tap space just before landing
  input.press('Space');
  sim(p, input, 0.05);
  input.release('Space');
  const speedAtApex = p.speed;
  // wait until just above the floor, then buffer a jump
  let guard = 0;
  while (!(p.vel.y < 0 && p.pos.y < 0.35) && guard++ < 300) {
    sim(p, input, 1 / 120);
  }
  input.press('Space');
  sim(p, input, 0.06);
  ok(p.speed >= speedAtApex + 1.5, 'buffered jump keeps speed and adds +2');
  ok(p.stats.perfect >= 1, 'perfect timing registered');
}

/* --------------------------------------------------------- ground friction */
{
  const { p } = makePlayer();
  const input = new FakeInput();
  p.grounded = true;
  p.pos.y = 0.002;
  p.speed = 100;
  sim(p, input, 0.5);
  ok(p.speed < 70, `touching the ground without hopping bleeds speed (${p.speed.toFixed(1)})`);
}

/* ------------------------------------------- displayed vs. actual motion */
{
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('KeyW');
  sim(p, input, 1.6);
  near(p.speed, CFG.player.base, 0.5, 'speedo still reads 35 after the slowdown');

  const z0 = p.pos.z;
  sim(p, input, 1.0);
  const travelled = Math.abs(p.pos.z - z0);
  near(
    travelled,
    CFG.player.base * CFG.motion.scale,
    0.9,
    `one second of walking only moves ${(CFG.player.base * CFG.motion.scale).toFixed(1)}u`
  );

  // raising the scale speeds the world up without changing the readout
  const prev = CFG.motion.scale;
  const z1 = p.pos.z;
  CFG.motion.scale = 1;
  sim(p, input, 1.0);
  const fast = Math.abs(p.pos.z - z1);
  CFG.motion.scale = prev;
  ok(fast > travelled * 2.6, 'motion scale changes real distance only');
  near(p.speed, CFG.player.base, 0.5, 'readout is independent of the motion scale');
}

/* -------------------------------------------------- dash in all four ways */
{
  const cases = [
    ['KeyW', 0, -1, 'up / forward'],
    ['KeyS', 0, 1, 'down / back'],
    ['KeyA', -1, 0, 'left'],
    ['KeyD', 1, 0, 'right'],
  ];
  for (const [key, dx, dz, name] of cases) {
    const { p } = makePlayer();
    const input = new FakeInput();
    input.press(key);
    sim(p, input, 0.5);
    const from = { x: p.pos.x, z: p.pos.z };
    input.press('ShiftLeft');
    sim(p, input, 0.2);
    near(p.dashDir.x, dx, 0.01, `dash ${name} aims along x`);
    near(p.dashDir.y, dz, 0.01, `dash ${name} aims along z`);
    const mx = p.pos.x - from.x;
    const mz = p.pos.z - from.z;
    ok(mx * dx + mz * dz > 2, `dash ${name} actually travels that way (${mx.toFixed(1)}, ${mz.toFixed(1)})`);
    near(p.speed, CFG.dash.speed, 0.01, `dash ${name} still pins 105 u/s`);
  }

  // opposite direction straight out of a stopped walk
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('KeyW');
  sim(p, input, 0.5);
  input.release('KeyW');
  input.press('KeyS');
  input.press('ShiftLeft');
  sim(p, input, 0.1);
  near(p.dashDir.y, 1, 0.01, 'back dash flips the launch direction');
}

/* ---------------------------------------- dash aim window (key order safe) */
{
  // SHIFT first, direction a couple of frames later — still dashes left
  const { p } = makePlayer();
  const input = new FakeInput();
  input.press('ShiftLeft');
  sim(p, input, 1 / 120);
  ok(p.dashTimer > 0, 'dash starts before any direction is held');
  input.press('KeyA');
  sim(p, input, 4 / 120);
  near(p.dashDir.x, -1, 0.01, 'SHIFT then A still dashes left');
  const x0 = p.pos.x;
  sim(p, input, 0.15);
  ok(p.pos.x < x0 - 2, `late direction change moves the dash (${(p.pos.x - x0).toFixed(1)})`);

  // once the aim window closes the line is locked
  const p2 = makePlayer().p;
  const i2 = new FakeInput();
  i2.press('KeyA');
  sim(p2, i2, 0.4);
  i2.press('ShiftLeft');
  sim(p2, i2, CFG.dash.aim + 0.05);
  i2.release('KeyA');
  i2.press('KeyD');
  sim(p2, i2, 0.05);
  near(p2.dashDir.x, -1, 0.01, 'a dash keeps its line after the aim window');
}

/* -------------------------------------------------------------- collision */
{
  const { p, world } = makePlayer();
  const input = new FakeInput();
  // wall ahead at z = -6
  world.boxes.push({ minX: -20, minY: 0, minZ: -8, maxX: 20, maxY: 12, maxZ: -6 });
  input.press('KeyW');
  p.speed = 180;
  p.moveDir.set(0, -1);
  sim(p, input, 0.4);
  ok(p.pos.z > -6.5, `no tunnelling through walls at speed (z=${p.pos.z.toFixed(2)})`);
  ok(p.speed > 100, 'wall contact does not destroy momentum');
}

/* ------------------------------------------------------------- step up */
{
  const { p, world } = makePlayer();
  const input = new FakeInput();
  world.boxes.push({ minX: -10, minY: 0, minZ: -44, maxX: 10, maxY: 0.55, maxZ: -8 });
  p.pos.set(0, 0.02, -5);
  input.press('KeyW');
  sim(p, input, 0.9);
  ok(p.pos.y > 0.4, `step-up climbs a 0.55 kerb (y=${p.pos.y.toFixed(2)})`);
}

console.log(`\n${checks - failures}/${checks} checks passed\n`);
if (failures > 0) process.exit(1);
