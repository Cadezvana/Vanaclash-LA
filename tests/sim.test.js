/**
 * End-to-end simulation smoke test (no WebGL):
 * runs the world, player, grapple, sword and sentinels for a while with
 * scripted input and checks that nothing explodes.
 */
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';

function makeCanvas() {
  return {
    width: 0,
    height: 0,
    getContext() {
      return new Proxy(
        {},
        {
          get(_t, key) {
            if (key === 'createRadialGradient' || key === 'createLinearGradient') {
              return () => ({ addColorStop() {} });
            }
            if (key === 'getImageData') {
              return (x, y, w, h) => ({
                data: new Uint8ClampedArray(w * h * 4),
                width: w,
                height: h,
              });
            }
            if (key === 'measureText') return () => ({ width: 10 });
            return () => {};
          },
        }
      );
    },
  };
}

globalThis.document = { createElement: () => makeCanvas() };
globalThis.performance = globalThis.performance || { now: () => Date.now() };

const { World } = await import('../src/world/World.js');
const { Player } = await import('../src/player/Player.js');
const { Grapple } = await import('../src/player/Grapple.js');
const { Sword } = await import('../src/player/Sword.js');
const { Sentinels } = await import('../src/entities/Sentinels.js');
const { Effects } = await import('../src/fx/Effects.js');
const { CFG } = await import('../src/config.js');

let failures = 0;
let checks = 0;
const ok = (cond, label, extra = '') => {
  checks++;
  if (cond) console.log(`  \x1b[32m✓\x1b[0m ${label}`);
  else {
    failures++;
    console.log(`  \x1b[31m✗\x1b[0m ${label} ${extra}`);
  }
};

class FakeInput {
  constructor() {
    this.keys = new Set();
    this.pressedKeys = new Set();
    this.pressedButtons = new Set();
    this.releasedButtons = new Set();
  }
  down(c) {
    return this.keys.has(c);
  }
  pressed(c) {
    return this.pressedKeys.has(c);
  }
  mouseDown() {
    return false;
  }
  mousePressed(b) {
    return this.pressedButtons.has(b);
  }
  mouseReleased(b) {
    return this.releasedButtons.has(b);
  }
  press(c) {
    this.keys.add(c);
    this.pressedKeys.add(c);
  }
  release(c) {
    this.keys.delete(c);
  }
  endFrame() {
    this.pressedKeys.clear();
    this.pressedButtons.clear();
    this.releasedButtons.clear();
  }
}

console.log('\nVANACLASH simulation smoke test\n');

const scene = new THREE.Scene();
const viewScene = new THREE.Scene();
const world = new World(scene).build();
const effects = new Effects(scene);
const sentinels = new Sentinels(scene, world);
const player = new Player(world, {});
const grapple = new Grapple(scene, world);
player.grapple = grapple;
const sword = new Sword(viewScene);

const input = new FakeInput();
const dt = 1 / 120;
let slashCount = 0;
sword.onSlash = () => {
  slashCount++;
  effects.sparks(new THREE.Vector3(0, 1, -2), new THREE.Vector3(0, 0, 1));
};

const events = [];
player.events = {
  onJump: (e) => events.push(['jump', e.kind]),
  onPerfectLand: () => events.push(['perfect']),
  onLand: () => events.push(['land']),
  onStumble: () => events.push(['stumble']),
  onDash: () => events.push(['dash']),
  onSlide: () => events.push(['slide']),
  onSlideEnd: () => events.push(['slideEnd']),
};

let error = null;
try {
  // ---- phase 1: sprint, dash, jump, slide around the arena
  input.press('KeyW');
  input.press('Space');
  for (let i = 0; i < 720; i++) {
    if (i === 60) input.press('ShiftLeft');
    if (i === 120) input.release('Space');
    if (i === 150) input.press('ControlLeft');
    if (i === 230) input.release('ControlLeft');
    if (i === 300) input.press('Space');
    player.update(dt, input, true);
    grapple.update(dt, player);
    sword.update(dt, player, { x: 0, y: 0 }, true);
    sentinels.update(dt, player.pos, i * dt);
    effects.update(dt, player.pos);
    world.update(dt, i * dt);
    input.endFrame();
  }

  // ---- phase 2: swing the sword
  for (let i = 0; i < 60; i++) {
    if (i === 0) sword.swing();
    sword.update(dt, player, { x: 4, y: -2 }, true);
    input.endFrame();
  }
} catch (e) {
  error = e;
}

ok(!error, 'simulation ran without throwing', error ? String(error.stack) : '');
ok(slashCount >= 1, `sword slash fired its hit window (${slashCount})`);
ok(events.some((e) => e[0] === 'dash'), 'dash event fired');
ok(events.some((e) => e[0] === 'slide'), 'slide event fired');
ok(events.filter((e) => e[0] === 'jump').length > 2, 'multiple jumps recorded');
ok(player.pos.length() < 400, `player stayed in the world (${player.pos.toArray().map((v) => v.toFixed(1))})`);
ok(Number.isFinite(player.speed), 'speed stays finite');

// ---- grapple: fire at the nearest pillar and swing
{
  let hit = null;
  const probes = [
    new THREE.Vector3(0, 1.6, 0),
    new THREE.Vector3(2, 1.6, 2),
    new THREE.Vector3(-10, 4, 10),
  ];
  for (const origin of probes) {
    for (let a = 0; a < 32 && !hit; a++) {
      const dir = new THREE.Vector3(Math.cos(a * 0.2), 0.15, Math.sin(a * 0.2)).normalize();
      const h = world.raycast(origin, dir, CFG.grapple.range);
      if (h) hit = { origin, dir };
    }
    if (hit) break;
  }
  ok(!!hit, 'grapple finds a surface to hook');

  if (hit) {
    player.pos.set(hit.origin.x, 0.1, hit.origin.z);
    const fired = grapple.fire(hit.origin, hit.dir, hit.origin.clone());
    ok(fired, 'grapple fires');
    for (let i = 0; i < 200; i++) {
      player.update(dt, input, true);
      grapple.update(dt, player);
      input.endFrame();
    }
    ok(grapple.attached, 'grapple latches onto geometry');
    grapple.release();
    ok(!grapple.attached, 'grapple releases');
  }

  // deterministic pull: anchor straight up, player on the floor
  player.pos.set(0, 0.05, 0);
  player.vel.set(0, 0, 0);
  player.speed = 0;
  grapple.anchor.set(17, 22, 0);
  grapple.hookPos.copy(grapple.anchor);
  grapple.state = 'attached';
  grapple.attached = true;
  for (let i = 0; i < 110; i++) {
    player.update(dt, input, true);
    grapple.update(dt, player);
    input.endFrame();
  }
  ok(player.pos.y > 4, `grapple reels the player upward (y=${player.pos.y.toFixed(2)})`);
  ok(player.speed > 20, `grapple builds speed (${player.speed.toFixed(1)} u/s)`);
  grapple.release();
}

// ---- sentinels take damage and die
{
  const s = sentinels.list[0];
  const dir = new THREE.Vector3(1, 0, 0);
  sentinels.damage(s, 1, dir);
  ok(s.alive && s.hp === 1, 'sentinel survives one hit');
  sentinels.damage(s, 1, dir);
  ok(!s.alive, 'sentinel dies on the second hit');
  ok(sentinels.killed === 1, 'kill counter increments');
}

// ---- effects allocate and fade
{
  for (let i = 0; i < 200; i++) effects.update(dt, player.pos);
  ok(true, 'particle system sweeps without error');
}

/* ------------------------------------------------------- HUD wiring check */
{
  const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const hudSrc = fs.readFileSync(path.resolve('src/ui/HUD.js'), 'utf8');
  const ownIds = [...hudSrc.matchAll(/\$\('([A-Za-z0-9_-]+)'\)/g)].map((m) => m[1]);
  const exported = ownIds.filter((id) => html.includes(`id="${id}"`));
  const missing = ownIds.filter((id) => !html.includes(`id="${id}"`));
  ok(ownIds.length > 10, `HUD references ${ownIds.length} elements`);
  ok(missing.length === 0, 'every HUD element id exists in index.html', missing.join(', '));
  console.log(`     ids: ${exported.join(' ')}`);

  const gameSrc = fs.readFileSync(path.resolve('src/Game.js'), 'utf8');
  const gameIds = [...gameSrc.matchAll(/getElementById\('([A-Za-z0-9_-]+)'\)/g)].map((m) => m[1]);
  const missingGame = gameIds.filter((id) => !html.includes(`id="${id}"`));
  ok(missingGame.length === 0, 'every Game.js element id exists', missingGame.join(', '));
}

console.log(`\n${checks - failures}/${checks} checks passed\n`);
if (failures > 0) process.exit(1);
