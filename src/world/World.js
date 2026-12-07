import * as THREE from 'three';
import { CFG, PALETTE } from '../config.js';
import { mulberry32, randRange } from '../core/math.js';
import { concreteTexture, floorTileTexture, glowTexture } from './textures.js';

const CONCRETE_GAIN = 5.2; // authored colours are multipliers for the detail texture
const TILE = CFG.world.tile;
const N = CFG.world.grid;
const HALF = (N * TILE) / 2;

/* ------------------------------------------------------------------------ */
/*  Merged geometry builder                                                  */
/* ------------------------------------------------------------------------ */

const FACE_DEFS = [
  { n: [1, 0, 0], v: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
  { n: [-1, 0, 0], v: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { n: [0, 1, 0], v: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], v: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], v: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
];

class MeshBuilder {
  constructor() {
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
    this.count = 0;
  }

  get empty() {
    return this.count === 0;
  }

  box(minX, minY, minZ, maxX, maxY, maxZ, color, uvScale = 8) {
    const c = new THREE.Color(color);
    const min = [minX, minY, minZ];
    const max = [maxX, maxY, maxZ];

    for (const face of FACE_DEFS) {
      const base = this.count;
      for (const corner of face.v) {
        const x = corner[0] ? max[0] : min[0];
        const y = corner[1] ? max[1] : min[1];
        const z = corner[2] ? max[2] : min[2];
        this.pos.push(x, y, z);
        this.nrm.push(face.n[0], face.n[1], face.n[2]);
        if (face.n[0] !== 0) this.uv.push(z / uvScale, y / uvScale);
        else if (face.n[1] !== 0) this.uv.push(x / uvScale, z / uvScale);
        else this.uv.push(x / uvScale, y / uvScale);
        // cheap contact darkening near the floor
        const ao = 0.74 + 0.26 * Math.min(1, Math.max(0, y) / 2.6);
        this.col.push(c.r * ao, c.g * ao, c.b * ao);
      }
      this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      this.count += 4;
    }
  }

  /** Single floor tile quad with 0..1 UVs. */
  tile(x0, z0, x1, z1, y, color) {
    const c = new THREE.Color(color);
    const base = this.count;
    const verts = [
      [x0, y, z1],
      [x1, y, z1],
      [x1, y, z0],
      [x0, y, z0],
    ];
    const uvs = [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ];
    for (let i = 0; i < 4; i++) {
      this.pos.push(verts[i][0], verts[i][1], verts[i][2]);
      this.nrm.push(0, 1, 0);
      this.uv.push(uvs[i][0], uvs[i][1]);
      this.col.push(c.r, c.g, c.b);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.count += 4;
  }

  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    return geo;
  }
}

/* ------------------------------------------------------------------------ */
/*  World                                                                    */
/* ------------------------------------------------------------------------ */

export class World {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);

    this.colliders = [];
    this.spatial = new Map();
    this.cellSize = 10;
    this.sentinels = [];
    this.lampSprites = [];
    this.lampPhase = 0;

    this.spawn = new THREE.Vector3(0, 0.02, 0);
    this.spawnYaw = 0;

    this.concrete = new MeshBuilder();
    this.glow = new MeshBuilder();
    this.floor = new MeshBuilder();

    this.rng = mulberry32(CFG.world.seed);
  }

  /* ---------------------------------------------------------------- build */

  build() {
    this.buildFloor();
    this.buildShell();
    this.buildTowers();
    this.buildWalls();
    this.buildPlaza();
    this.buildObelisks();
    this.buildCatwalks();
    this.buildMesas();
    this.buildCover();
    this.buildSpawnPad();
    this.buildLightsAndProps();

    this.finalizeMeshes();
    this.buildSpatialHash();
    return this;
  }

  tx(i) {
    return -HALF + i * TILE;
  }

  addBox(minX, minY, minZ, maxX, maxY, maxZ, opts = {}) {
    const {
      color = PALETTE.concrete,
      glow = false,
      collide = true,
      uv = 8,
      gain = CONCRETE_GAIN,
    } = opts;
    if (maxX - minX <= 0 || maxY - minY <= 0 || maxZ - minZ <= 0) return;

    if (glow) {
      this.glow.box(minX, minY, minZ, maxX, maxY, maxZ, color, uv);
    } else {
      // nudge each slab's tint so neighbouring concrete never looks cloned
      const c = new THREE.Color(color);
      c.offsetHSL(0, 0, (this.rng() - 0.5) * 0.035);
      c.multiplyScalar(gain);
      this.concrete.box(minX, minY, minZ, maxX, maxY, maxZ, c.getHex(), uv);
    }

    if (collide) {
      this.colliders.push({ minX, minY, minZ, maxX, maxY, maxZ });
    }
  }

  /** Box in tile coordinates (i0..i1 across, j0..j1 deep). */
  addTiledBox(i0, j0, i1, j1, y0, y1, opts) {
    this.addBox(this.tx(i0), y0, this.tx(j0), this.tx(i1), y1, this.tx(j1), opts);
  }

  shade(base, amount) {
    const c = new THREE.Color(base);
    c.offsetHSL(0, 0, amount);
    return c.getHex();
  }

  buildFloor() {
    const rng = mulberry32(2211);
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const x0 = this.tx(i) + 0.1;
        const z0 = this.tx(j) + 0.1;
        const x1 = this.tx(i + 1) - 0.1;
        const z1 = this.tx(j + 1) - 0.1;
        const v = randRange(rng, -0.035, 0.035);
        const c = new THREE.Color('#3a4147').offsetHSL(0, 0, v);
        c.multiplyScalar(CONCRETE_GAIN);
        this.floor.tile(x0, z0, x1, z1, 0, c.getHex());
      }
    }

    // shadow-gap underlay so the tile seams read as depth
    this.addBox(-HALF - 40, -2.2, -HALF - 40, HALF + 40, -0.35, HALF + 40, {
      color: '#10151a',
      collide: false,
      uv: 40,
      gain: 2.2,
    });
    // apron beyond the arena walls
    this.addBox(-HALF - 90, -1.5, -HALF - 90, HALF + 90, -0.34, HALF + 90, {
      color: '#0a0e12',
      collide: false,
      uv: 60,
      gain: 2.2,
    });

    // invisible ground collider
    this.colliders.push({
      minX: -HALF - 40,
      minY: -2,
      minZ: -HALF - 40,
      maxX: HALF + 40,
      maxY: 0,
      maxZ: HALF + 40,
    });
  }

  buildShell() {
    const top = CFG.world.wallTop;
    const t = 1.6; // wall thickness in tiles
    const color = '#343b42';

    // four perimeter walls (slightly extended past the corners)
    this.addTiledBox(-t, -t, N + t, 0, 0, top, { color });
    this.addTiledBox(-t, N, N + t, N + t, 0, top, { color });
    this.addTiledBox(-t, 0, 0, N, 0, top, { color });
    this.addTiledBox(N, 0, N + t, N, 0, top, { color });

    // wall cap
    for (const [a, b, c, d] of [
      [-t, -t, N + t, 0],
      [-t, N, N + t, N + t],
      [-t, 0, 0, N],
      [N, 0, N + t, N],
    ]) {
      this.addTiledBox(a, b, c, d, top, top + 1.2, {
        color: '#454d55',
        collide: false,
      });
    }

    // amber strip light along the inner base of the perimeter
    const y0 = 1.1;
    const y1 = 1.32;
    const x0 = this.tx(0);
    const x1 = this.tx(N);
    const z0 = this.tx(0);
    const z1 = this.tx(N);
    const w = 0.22;
    const opts = { color: '#ffb648', glow: true, collide: false };
    this.addBox(x0, y0, z0, x1, y1, z0 + w, opts);
    this.addBox(x0, y0, z1 - w, x1, y1, z1, opts);
    this.addBox(x0, y0, z0 + w, x0 + w, y1, z1 - w, opts);
    this.addBox(x1 - w, y0, z0 + w, x1, y1, z1 - w, opts);
  }

  buildTowers() {
    const corners = [
      [1, 1],
      [N - 4, 1],
      [1, N - 4],
      [N - 4, N - 4],
    ];
    for (const [i, j] of corners) {
      this.addTiledBox(i, j, i + 3.2, j + 3.2, 0, 34, { color: '#3f474e' });
      this.addTiledBox(i - 0.35, j - 0.35, i + 3.55, j + 3.55, 34, 35.6, {
        color: '#4c555d',
        collide: false,
      });
      // glow band near the top
      this.addTiledBox(i - 0.05, j - 0.05, i + 3.25, j + 0.18, 30.4, 31.1, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
      this.addTiledBox(i - 0.05, j - 0.05, i + 0.18, j + 3.25, 30.4, 31.1, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
      this.sentinels.push(new THREE.Vector3(this.tx(i + 1.6), 38.5, this.tx(j + 1.6)));
    }

    // quadrant support towers
    for (const [i, j] of [
      [6.4, 6.4],
      [21.4, 6.4],
      [6.4, 21.4],
      [21.4, 21.4],
    ]) {
      this.addTiledBox(i, j, i + 2.2, j + 2.2, 0, 25, { color: '#394148' });
      this.addTiledBox(i - 0.2, j - 0.2, i + 2.4, j + 2.4, 25, 26.1, {
        color: '#4a5259',
        collide: false,
      });
      this.addTiledBox(i - 0.06, j - 0.06, i + 2.26, j + 0.16, 21.6, 22.2, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
      this.sentinels.push(new THREE.Vector3(this.tx(i + 1.1), 28.6, this.tx(j + 1.1)));
    }
  }

  buildWalls() {
    // long corridor walls in each quadrant, with passages cut through the middle
    const spans = [
      [9, 13],
      [17, 21],
    ];
    for (const [j0, j1] of spans) {
      this.addTiledBox(3.2, j0, 4.4, j1, 0, 18, { color: '#384047' });
      this.addTiledBox(N - 4.4, j0, N - 3.2, j1, 0, 18, { color: '#384047' });
      this.addTiledBox(N - 4.4, j0, N - 3.2, j1, 17.2, 17.8, {
        color: '#5ef2ff',
        glow: true,
        collide: false,
      });
      this.addTiledBox(3.2, j0, 4.4, j1, 17.2, 17.8, {
        color: '#5ef2ff',
        glow: true,
        collide: false,
      });
    }
    for (const [i0, i1] of spans) {
      this.addTiledBox(i0, 3.2, i1, 4.4, 0, 18, { color: '#384047' });
      this.addTiledBox(i0, N - 4.4, i1, N - 3.2, 0, 18, { color: '#384047' });
      this.addTiledBox(i0, 3.2, i1, 4.4, 17.2, 17.8, {
        color: '#5ef2ff',
        glow: true,
        collide: false,
      });
      this.addTiledBox(i0, N - 4.4, i1, N - 3.2, 17.2, 17.8, {
        color: '#5ef2ff',
        glow: true,
        collide: false,
      });
    }
  }

  buildPlaza() {
    // four hero pillars framing the central plaza
    for (const [i, j] of [
      [10.8, 10.8],
      [17.6, 10.8],
      [10.8, 17.6],
      [17.6, 17.6],
    ]) {
      this.addTiledBox(i, j, i + 1.6, j + 1.6, 0, 27, { color: '#414a51' });
      this.addTiledBox(i - 0.28, j - 0.28, i + 1.88, j + 1.88, 27, 28.2, {
        color: '#4e575f',
        collide: false,
      });
      // vertical light slot on the inner face
      this.addTiledBox(i + 0.66, j + 0.55, i + 0.94, j + 0.72, 2.2, 23.5, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
      this.sentinels.push(new THREE.Vector3(this.tx(i + 0.8), 30.6, this.tx(j + 0.8)));
    }

    // lower colonnade pillars
    for (const [i, j] of [
      [9.4, 9.4],
      [19.6, 9.4],
      [9.4, 19.6],
      [19.6, 19.6],
    ]) {
      this.addTiledBox(i, j, i + 1.1, j + 1.1, 0, 15, { color: '#3d454c' });
      this.addTiledBox(i - 0.18, j - 0.18, i + 1.28, j + 1.28, 15, 15.8, {
        color: '#4a535b',
        collide: false,
      });
      this.addTiledBox(i + 0.42, j + 0.42, i + 0.68, j + 0.68, 0, 15, {
        color: '#2b3238',
        collide: false,
      });
    }
  }

  buildObelisks() {
    // a rhythm of slim towers along the outer ring — more grapple anchors,
    // more alleys to cut through
    const spots = [
      [1.7, 10.6, 18],
      [1.7, 18.6, 15],
      [27.5, 10.6, 15],
      [27.5, 18.6, 18],
      [10.6, 1.7, 16],
      [18.6, 1.7, 20],
      [10.6, 27.5, 17],
      [18.6, 27.5, 14],
    ];

    for (const [i, j, h] of spots) {
      this.addTiledBox(i, j, i + 0.8, j + 0.8, 0, h, { color: '#3d454d' });
      this.addTiledBox(i - 0.14, j - 0.14, i + 0.94, j + 0.94, h, h + 0.7, {
        color: '#4a535b',
        collide: false,
      });
      this.addTiledBox(i - 0.04, j - 0.04, i + 0.84, j + 0.12, h - 3.2, h - 2.7, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
    }
  }

  buildCatwalks() {
    const y = 13.2;
    const thick = 0.8;
    const color = '#454e56';

    // X-axis walkway across the middle, with a hole over the spawn plaza
    const segs = [
      [4, 13.9],
      [16.1, 26],
    ];
    for (const [i0, i1] of segs) {
      this.addTiledBox(i0, 14, i1, 16, y, y + thick, { color });
      this.addTiledBox(i0, 13.92, i1, 14.06, y - 0.1, y + 0.16, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
      this.addTiledBox(i0, 15.94, i1, 16.08, y - 0.1, y + 0.16, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
    }

    // Z-axis walkway
    for (const [j0, j1] of segs) {
      this.addTiledBox(14, j0, 16, j1, y, y + thick, { color });
      this.addTiledBox(13.92, j0, 14.06, j1, y - 0.1, y + 0.16, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
      this.addTiledBox(15.94, j0, 16.08, j1, y - 0.1, y + 0.16, {
        color: '#ffb648',
        glow: true,
        collide: false,
      });
    }

    // support columns (kept clear of the stair runs and the mesas)
    for (const x of [4, 8, 21, 26]) {
      this.addTiledBox(x, 15.15, x + 0.7, 15.85, 0, y, { color: '#394148' });
    }
    for (const z of [4, 9, 20, 27]) {
      this.addTiledBox(15.15, z, 15.85, z + 0.7, 0, y, { color: '#394148' });
    }
  }

  buildMesas() {
    // i0, j0, i1, j1, stairSide
    const spots = [
      [4.8, 10.0, 7.6, 12.8, 'south'],
      [22.4, 10.0, 25.2, 12.8, 'south'],
      [10.6, 4.6, 13.4, 7.4, 'south'],
      [16.6, 21.6, 19.4, 24.4, 'west'],
    ];
    const top = 3.6;

    for (const [i0, j0, i1, j1, side] of spots) {
      this.addTiledBox(i0, j0, i1, j1, 0, top, { color: '#3b434a' });
      this.addTiledBox(i0 - 0.22, j0 - 0.22, i1 + 0.22, j1 + 0.22, top, top + 0.16, {
        color: '#4b535b',
        collide: false,
      });
      this.addTiledBox(i0 - 0.03, j0 - 0.03, i1 + 0.03, j0 + 0.2, top - 0.48, top - 0.18, {
        color: '#5ef2ff',
        glow: true,
        collide: false,
      });
      this.sentinels.push(
        new THREE.Vector3(this.tx((i0 + i1) / 2), 7.6, this.tx((j0 + j1) / 2))
      );

      // stair run, reachable because of the step-up allowance
      const steps = 7;
      const stepH = top / steps;
      const stepD = 0.46;
      for (let s = 0; s < steps; s++) {
        const h = stepH * (steps - s);
        let a0 = i0 + 0.35;
        let a1 = i1 - 0.35;
        let b0 = j0 + 0.35;
        let b1 = j1 - 0.35;

        if (side === 'north') {
          b0 = j0 - (s + 1) * stepD;
          b1 = j0 - s * stepD;
        } else if (side === 'south') {
          b0 = j1 + s * stepD;
          b1 = j1 + (s + 1) * stepD;
        } else if (side === 'west') {
          a0 = i0 - (s + 1) * stepD;
          a1 = i0 - s * stepD;
        } else if (side === 'east') {
          a0 = i1 + s * stepD;
          a1 = i1 + (s + 1) * stepD;
        }

        this.addTiledBox(a0, b0, a1, b1, 0, h, { color: '#394148' });
      }
    }
  }

  buildCover() {
    const rng = mulberry32(5566);
    const spots = [
      [17.4, 9.2],
      [12.0, 20.4],
      [17.4, 19.4],
      [14.6, 2.2],
      [2.3, 6.6],
      [26.4, 14.2],
    ];
    for (const [i, j] of spots) {
      const w = randRange(rng, 0.9, 1.2);
      const h = randRange(rng, 1.6, 2.6);
      this.addTiledBox(i, j, i + w, j + w, 0, h, { color: '#3c444b' });
      this.addTiledBox(i - 0.06, j - 0.06, i + w + 0.06, j + w + 0.06, h, h + 0.22, {
        color: '#4a535b',
        collide: false,
      });
      if (rng() > 0.55) {
        this.addTiledBox(i - 0.04, j - 0.04, i + w + 0.04, j + 0.12, h + 0.22, h + 0.34, {
          color: '#ffb648',
          glow: true,
          collide: false,
        });
      }
    }
  }

  buildSpawnPad() {
    // glowing landing ring at the spawn, plus a centre mark
    const y = 0.045;
    const r = 5.2;
    const w = 0.16;
    const opts = { color: '#5ef2ff', glow: true, collide: false };
    const c = this.spawn;
    this.addBox(c.x - r, y, c.z - r, c.x + r, y + 0.02, c.z - r + w, opts);
    this.addBox(c.x - r, y, c.z + r - w, c.x + r, y + 0.02, c.z + r, opts);
    this.addBox(c.x - r, y, c.z - r + w, c.x - r + w, y + 0.02, c.z + r - w, opts);
    this.addBox(c.x + r - w, y, c.z - r + w, c.x + r, y + 0.02, c.z + r - w, opts);

    const amber = { color: '#ffb648', glow: true, collide: false };
    this.addBox(c.x - 0.09, y, c.z - 1.4, c.x + 0.09, y + 0.02, c.z + 1.4, amber);
    this.addBox(c.x - 1.4, y, c.z - 0.09, c.x + 1.4, y + 0.02, c.z + 0.09, amber);
  }

  buildLightsAndProps() {
    const tex = glowTexture();

    const addLamp = (x, y, z, color, size) => {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        color,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(x, y, z);
      sprite.scale.set(size, size, 1);
      this.root.add(sprite);
      this.lampSprites.push({ sprite, base: size, phase: Math.random() * Math.PI * 2 });
    };

    addLamp(0, 30.5, 0, 0xff9d3c, 17);
    addLamp(0, 14.5, 0, 0x5ef2ff, 10);
    for (const [i, j] of [
      [11.6, 11.6],
      [18.4, 11.6],
      [11.6, 18.4],
      [18.4, 18.4],
    ]) {
      addLamp(this.tx(i), 28.6, this.tx(j), 0xffb648, 7);
    }
    for (const [i, j] of [
      [2.6, 2.6],
      [27.4, 2.6],
      [2.6, 27.4],
      [27.4, 27.4],
    ]) {
      addLamp(this.tx(i), 37, this.tx(j), 0xff7a2b, 10);
    }
    addLamp(this.tx(15), 15.4, this.tx(4), 0x5ef2ff, 6);
    addLamp(this.tx(15), 15.4, this.tx(26), 0x5ef2ff, 6);
    addLamp(this.tx(4), 15.4, this.tx(15), 0x5ef2ff, 6);
    addLamp(this.tx(26), 15.4, this.tx(15), 0x5ef2ff, 6);
  }

  /* --------------------------------------------------------------- meshes */

  finalizeMeshes() {
    const concreteTex = concreteTexture();

    const concreteMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.06,
    });

    const concreteMesh = new THREE.Mesh(this.concrete.build(), concreteMat);
    concreteMesh.castShadow = true;
    concreteMesh.receiveShadow = true;
    concreteMesh.matrixAutoUpdate = false;
    this.root.add(concreteMesh);

    const glowMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      toneMapped: false,
      fog: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowMesh = new THREE.Mesh(this.glow.build(), glowMat);
    glowMesh.matrixAutoUpdate = false;
    this.root.add(glowMesh);

    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTileTexture(),
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.18,
    });
    const floorMesh = new THREE.Mesh(this.floor.build(), floorMat);
    floorMesh.receiveShadow = true;
    floorMesh.matrixAutoUpdate = false;
    this.root.add(floorMesh);

    this.concreteMesh = concreteMesh;
    this.glowMesh = glowMesh;
    this.floorMesh = floorMesh;
  }

  buildSpatialHash() {
    const cs = this.cellSize;
    for (const box of this.colliders) {
      const x0 = Math.floor(box.minX / cs);
      const x1 = Math.floor(box.maxX / cs);
      const z0 = Math.floor(box.minZ / cs);
      const z1 = Math.floor(box.maxZ / cs);
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          const key = x * 10007 + z;
          let arr = this.spatial.get(key);
          if (!arr) {
            arr = [];
            this.spatial.set(key, arr);
          }
          arr.push(box);
        }
      }
    }
  }

  /* --------------------------------------------------------------- queries */

  query(minX, minZ, maxX, maxZ, out = []) {
    out.length = 0;
    const cs = this.cellSize;
    const x0 = Math.floor(minX / cs);
    const x1 = Math.floor(maxX / cs);
    const z0 = Math.floor(minZ / cs);
    const z1 = Math.floor(maxZ / cs);
    for (let x = x0; x <= x1; x++) {
      for (let z = z0; z <= z1; z++) {
        const arr = this.spatial.get(x * 10007 + z);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (out.indexOf(b) === -1) out.push(b);
        }
      }
    }
    return out;
  }

  /** Analytic ray vs. every AABB. Returns the closest hit with a face normal. */
  raycast(origin, dir, maxDist = 200) {
    let bestT = maxDist;
    let bestBox = null;
    let bestNormal = null;
    let bestAxis = -1;

    const ox = origin.x;
    const oy = origin.y;
    const oz = origin.z;
    const dx = dir.x;
    const dy = dir.y;
    const dz = dir.z;

    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];

      // cheap reject: distance from ray origin to the box's centre
      const cx = (b.minX + b.maxX) * 0.5 - ox;
      const cy = (b.minY + b.maxY) * 0.5 - oy;
      const cz = (b.minZ + b.maxZ) * 0.5 - oz;
      const proj = cx * dx + cy * dy + cz * dz;
      const half = Math.max(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ) * 0.87 + 1;
      if (proj < -half || proj - half > bestT) continue;

      let tmin = 0;
      let tmax = bestT;
      let normalAxis = -1;
      let normalSign = 1;
      let missed = false;

      for (let a = 0; a < 3; a++) {
        const o = a === 0 ? ox : a === 1 ? oy : oz;
        const d = a === 0 ? dx : a === 1 ? dy : dz;
        const mn = a === 0 ? b.minX : a === 1 ? b.minY : b.minZ;
        const mx = a === 0 ? b.maxX : a === 1 ? b.maxY : b.maxZ;

        if (Math.abs(d) < 1e-7) {
          if (o < mn || o > mx) {
            missed = true;
            break;
          }
          continue;
        }

        let near = (mn - o) / d;
        let far = (mx - o) / d;
        let sign = -1;
        if (near > far) {
          const tmp = near;
          near = far;
          far = tmp;
          sign = 1;
        }
        if (near > tmin) {
          tmin = near;
          normalAxis = a;
          normalSign = sign;
        }
        if (far < tmax) tmax = far;
        if (tmin > tmax) {
          missed = true;
          break;
        }
      }

      if (missed) continue;
      if (tmin < 0 || tmin >= bestT || normalAxis < 0) continue;

      bestT = tmin;
      bestBox = b;
      bestAxis = normalAxis;
      bestNormal = new THREE.Vector3(
        normalAxis === 0 ? normalSign : 0,
        normalAxis === 1 ? normalSign : 0,
        normalAxis === 2 ? normalSign : 0
      );
    }

    if (!bestBox) return null;
    return {
      distance: bestT,
      point: new THREE.Vector3(ox + dx * bestT, oy + dy * bestT, oz + dz * bestT),
      normal: bestNormal,
      box: bestBox,
      axis: bestAxis,
    };
  }

  /** True when a point is inside any collider. */
  isSolid(point, pad = 0) {
    for (let i = 0; i < this.colliders.length; i++) {
      const b = this.colliders[i];
      if (
        point.x > b.minX - pad &&
        point.x < b.maxX + pad &&
        point.y > b.minY - pad &&
        point.y < b.maxY + pad &&
        point.z > b.minZ - pad &&
        point.z < b.maxZ + pad
      ) {
        return true;
      }
    }
    return false;
  }

  /* ----------------------------------------------------------------- misc */

  update(dt, elapsed) {
    this.lampPhase += dt;
    for (let i = 0; i < this.lampSprites.length; i++) {
      const l = this.lampSprites[i];
      const pulse = 1 + Math.sin(elapsed * 1.7 + l.phase) * 0.055;
      l.sprite.scale.set(l.base * pulse, l.base * pulse, 1);
    }
  }

  /** Collider pairs that intersect by more than `minVolume` — layout sanity. */
  overlaps(minVolume = 2) {
    const out = [];
    for (let i = 0; i < this.colliders.length; i++) {
      const a = this.colliders[i];
      for (let j = i + 1; j < this.colliders.length; j++) {
        const b = this.colliders[j];
        const dx = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
        const dy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
        const dz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
        if (dx > 0.02 && dy > 0.02 && dz > 0.02) {
          const vol = dx * dy * dz;
          if (vol > minVolume) out.push({ a, b, vol });
        }
      }
    }
    return out;
  }

  /** Simple ASCII map, used by the layout sanity test. */
  ascii() {
    const rows = [];
    for (let j = 0; j < N; j++) {
      let row = '';
      for (let i = 0; i < N; i++) {
        const x = this.tx(i + 0.5);
        const z = this.tx(j + 0.5);
        let solid = false;
        let high = 0;
        for (const b of this.colliders) {
          if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ && b.minY < 2 && b.maxY > 0.5) {
            solid = true;
            high = Math.max(high, b.maxY);
          }
        }
        row += solid ? (high > 10 ? '#' : high > 4 ? '=' : 'o') : '.';
      }
      rows.push(row);
    }
    return rows.join('\n');
  }
}

export { TILE, N, HALF };
