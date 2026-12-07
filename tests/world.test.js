/**
 * Headless layout checks. A tiny canvas shim keeps the procedural textures
 * happy so the whole world can be built without a browser.
 */
import * as THREE from 'three';

function makeCanvas() {
  return {
    width: 0,
    height: 0,
    getContext() {
      return {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        fillRect() {},
        strokeRect() {},
        clearRect() {},
        beginPath() {},
        closePath() {},
        moveTo() {},
        lineTo() {},
        arc() {},
        stroke() {},
        fill() {},
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        scale() {},
        createRadialGradient() {
          return { addColorStop() {} };
        },
        createLinearGradient() {
          return { addColorStop() {} };
        },
        getImageData(x, y, w, h) {
          return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h };
        },
        putImageData() {},
        drawImage() {},
      };
    },
  };
}

globalThis.document = { createElement: () => makeCanvas() };

const { World } = await import('../src/world/World.js');
const { Player } = await import('../src/player/Player.js');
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
  }
  down(c) {
    return this.keys.has(c);
  }
  pressed(c) {
    return this.pressedKeys.has(c);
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
  }
}

console.log('\nVANACLASH world checks\n');

const scene = new THREE.Scene();
const world = new World(scene).build();

ok(world.colliders.length > 50, `world built (${world.colliders.length} colliders)`);
ok(!!world.concreteMesh && !!world.floorMesh, 'merged meshes created');
ok(world.sentinels.length >= 8, `${world.sentinels.length} sentinel spawn points`);

/* ------------------------------------------------------------- overlaps */
const ov = world.overlaps(3);
ok(ov.length === 0, `no intersecting solids (${ov.length})`);
if (ov.length) {
  for (const o of ov.slice(0, 12)) {
    console.log(
      '     overlap vol=' + o.vol.toFixed(1),
      JSON.stringify(o.a).slice(0, 90),
      JSON.stringify(o.b).slice(0, 90)
    );
  }
}

/* ---------------------------------------------------------------- spawn */
const spawn = world.spawn;
ok(!world.isSolid(new THREE.Vector3(spawn.x, 1.0, spawn.z), 0.4), 'spawn point is inside free space');

let spawnBlocked = false;
for (let a = 0; a < 16; a++) {
  const x = spawn.x + Math.cos((a / 16) * Math.PI * 2) * 1.6;
  const z = spawn.z + Math.sin((a / 16) * Math.PI * 2) * 1.6;
  if (world.isSolid(new THREE.Vector3(x, spawn.y + 0.9, z))) spawnBlocked = true;
}
ok(!spawnBlocked, 'spawn has 1.6u of clearance all around');

/* -------------------------------------------------------------- raycast */
const down = world.raycast(new THREE.Vector3(spawn.x, 6, spawn.z), new THREE.Vector3(0, -1, 0), 20);
ok(!!down && Math.abs(down.point.y) < 0.05, 'floor raycast lands at y≈0');
ok(!!down && down.normal.y > 0.9, 'floor normal points up');

const pillarRay = world.raycast(
  new THREE.Vector3(0, 1.7, 0),
  new THREE.Vector3(-0.6, 0, -0.8).normalize(),
  60
);
ok(!!pillarRay, 'something solid is visible from spawn');

/* --------------------------------------------------------------- player */
const player = new Player(world, {});
const input = new FakeInput();
const dt = 1 / 120;

function run(seconds) {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) {
    player.update(dt, input, true);
    input.endFrame();
  }
}

// settle
run(0.5);
ok(player.grounded, 'player lands on the arena floor');
ok(Math.abs(player.pos.y) < 0.05, `player rests at y=${player.pos.y.toFixed(3)}`);

// walk into each direction from spawn: nothing should trap the player
input.press('KeyW');
run(1.4);
ok(player.pos.z < -4, `walking forward covers ground (z=${player.pos.z.toFixed(1)})`);
input.release('KeyW');

player.reset();
input.press('KeyD');
run(1.4);
ok(player.pos.x > 4, `strafing covers ground (x=${player.pos.x.toFixed(1)})`);
input.release('KeyD');

/* ----------------------------------------------------------- stair climb */
{
  player.reset();
  // south stair of the north-west mesa, walking north into it
  player.pos.set(world.tx(6.2), 0.05, world.tx(14.5));
  player.yaw = 0; // face -Z, up the stairs
  player.speed = 0;
  input.press('KeyW');
  run(1.6);
  ok(player.pos.y > 3.2, `stairs climb onto a mesa (y=${player.pos.y.toFixed(2)})`);
  input.release('KeyW');
}

/* ------------------------------------------------------- graffiti report */
const ascii = world.ascii();
console.log('\n  arena map (# tall, = mid, o low, . open)\n');
console.log(
  ascii
    .split('\n')
    .map((r) => '  ' + r)
    .join('\n')
);

// openness sanity: the arena should not be a maze of solid blocks
const open = ascii.replace(/[^.]/g, '').length;
const total = ascii.replace(/\s/g, '').length;
ok(open / total > 0.45, `arena is reasonably open (${Math.round((open / total) * 100)}%)`);

console.log(`\n${checks - failures}/${checks} checks passed\n`);
if (failures > 0) process.exit(1);
