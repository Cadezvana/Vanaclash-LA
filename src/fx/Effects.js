import * as THREE from 'three';
import { randRange } from '../core/math.js';
import { sparkTexture } from '../world/textures.js';

const MAX = 420;
const DUST = 900;
const DUST_BOX = 70;

const vertexShader = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (320.0 / max(0.001, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    float a = t.a * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.tex = sparkTexture();
    this.time = 0;

    // ---------------- particle pool
    this.particles = [];
    for (let i = 0; i < MAX; i++) {
      this.particles.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        size: 1,
        color: new THREE.Color(),
        gravity: 0,
        drag: 0,
      });
    }

    const geo = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX * 3);
    this.pCol = new Float32Array(MAX * 3);
    this.pAlpha = new Float32Array(MAX);
    this.pSize = new Float32Array(MAX);
    geo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.pAlpha, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1));
    geo.setDrawRange(0, MAX);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: this.tex } },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    scene.add(this.points);
    this.geo = geo;

    // ---------------- ambient dust
    const dustGeo = new THREE.BufferGeometry();
    const dustPos = new Float32Array(DUST * 3);
    this.dustVel = new Float32Array(DUST * 3);
    for (let i = 0; i < DUST; i++) {
      dustPos[i * 3] = randRange(Math.random, -DUST_BOX, DUST_BOX);
      dustPos[i * 3 + 1] = randRange(Math.random, 0.4, 26);
      dustPos[i * 3 + 2] = randRange(Math.random, -DUST_BOX, DUST_BOX);
      this.dustVel[i * 3] = randRange(Math.random, -0.35, 0.35);
      this.dustVel[i * 3 + 1] = randRange(Math.random, -0.12, 0.22);
      this.dustVel[i * 3 + 2] = randRange(Math.random, -0.35, 0.35);
    }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const dustMat = new THREE.PointsMaterial({
      map: this.tex,
      color: 0x9fc6d6,
      size: 0.3,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
    });

    this.dust = new THREE.Points(dustGeo, dustMat);
    this.dust.frustumCulled = false;
    scene.add(this.dust);
    this.dustPos = dustPos;
    this.dustGeo = dustGeo;
  }

  spawn(pos, opts = {}) {
    const p = this.particles.find((x) => x.life <= 0);
    if (!p) return;
    p.pos.copy(pos);
    const spread = opts.spread ?? 1;
    p.vel.set(
      (Math.random() - 0.5) * spread * 8 + (opts.vel?.x ?? 0),
      (Math.random() - 0.5) * spread * 8 + (opts.vel?.y ?? 0),
      (Math.random() - 0.5) * spread * 8 + (opts.vel?.z ?? 0)
    );
    p.maxLife = opts.life ?? 0.6;
    p.life = p.maxLife;
    p.size = opts.size ?? 2.2;
    p.color.set(opts.color ?? 0xffb648);
    p.gravity = opts.gravity ?? 14;
    p.drag = opts.drag ?? 1.6;
  }

  burst(pos, count, opts = {}) {
    for (let i = 0; i < count; i++) this.spawn(pos, opts);
  }

  sparks(pos, normal) {
    this.burst(pos, 16, {
      color: 0xffc46b,
      life: 0.45,
      size: 1.9,
      spread: 1.2,
      gravity: 22,
      vel: normal
        ? { x: normal.x * 5, y: normal.y * 5 + 2, z: normal.z * 5 }
        : undefined,
    });
    this.burst(pos, 6, {
      color: 0xffffff,
      life: 0.2,
      size: 3.4,
      spread: 0.4,
      gravity: 0,
    });
  }

  enemyDeath(pos) {
    this.burst(pos, 34, {
      color: 0xff9a3c,
      life: 0.9,
      size: 3.1,
      spread: 1.6,
      gravity: 9,
    });
    this.burst(pos, 18, {
      color: 0x5ef2ff,
      life: 1.1,
      size: 2.2,
      spread: 2.2,
      gravity: 4,
    });
  }

  update(dt, playerPos) {
    this.time += dt;

    for (let i = 0; i < MAX; i++) {
      const p = this.particles[i];
      const a = i * 3;
      if (p.life > 0) {
        p.life -= dt;
        p.vel.y -= p.gravity * dt;
        p.vel.multiplyScalar(1 - Math.min(0.9, p.drag * dt));
        p.pos.addScaledVector(p.vel, dt);
        const k = Math.max(0, p.life / p.maxLife);
        this.pPos[a] = p.pos.x;
        this.pPos[a + 1] = p.pos.y;
        this.pPos[a + 2] = p.pos.z;
        this.pCol[a] = p.color.r;
        this.pCol[a + 1] = p.color.g;
        this.pCol[a + 2] = p.color.b;
        this.pAlpha[i] = k * k;
        this.pSize[i] = p.size * (0.4 + k * 0.9);
      } else {
        this.pAlpha[i] = 0;
        this.pSize[i] = 0;
      }
    }

    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;

    // dust wrap-around box
    const dp = this.dustPos;
    for (let i = 0; i < DUST; i++) {
      const a = i * 3;
      dp[a] += this.dustVel[a] * dt;
      dp[a + 1] += this.dustVel[a + 1] * dt;
      dp[a + 2] += this.dustVel[a + 2] * dt;

      const dx = dp[a] - playerPos.x;
      const dy = dp[a + 1] - playerPos.y;
      const dz = dp[a + 2] - playerPos.z;

      if (dx > DUST_BOX) dp[a] -= DUST_BOX * 2;
      else if (dx < -DUST_BOX) dp[a] += DUST_BOX * 2;
      if (dz > DUST_BOX) dp[a + 2] -= DUST_BOX * 2;
      else if (dz < -DUST_BOX) dp[a + 2] += DUST_BOX * 2;
      if (dy > 30) dp[a + 1] -= 28;
      else if (dy < -2) dp[a + 1] += 28;
    }
    this.dustGeo.attributes.position.needsUpdate = true;
    this.dust.material.opacity = 0.42;
  }
}
