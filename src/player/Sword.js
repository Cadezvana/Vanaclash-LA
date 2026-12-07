import * as THREE from 'three';
import { CFG } from '../config.js';
import { clamp, damp, easeOutCubic, easeInCubic, smoothstep } from '../core/math.js';

/** Timeline (seconds). */
const T_WINDUP = 0.075;
const T_HIT = 0.17;
const T_SLASH = 0.2;
const T_FOLLOW = 0.31;
const T_TOTAL = 0.56;
const TRAIL_LIFE = 0.17;
const TRAIL_MAX = 30;

const POSES = {
  rest: { p: [0.30, -0.33, -0.72], r: [-0.08, 0.30, -0.36] },
  windup: { p: [0.44, -0.24, -0.80], r: [0.25, 0.75, -0.30] },
  slash: { p: [0.06, -0.34, -0.86], r: [-0.40, -0.55, 0.95] },
  follow: { p: [-0.16, -0.44, -0.80], r: [-0.65, -0.95, 1.30] },
};

function lerpPose(a, b, t, outP, outE) {
  outP.set(
    a.p[0] + (b.p[0] - a.p[0]) * t,
    a.p[1] + (b.p[1] - a.p[1]) * t,
    a.p[2] + (b.p[2] - a.p[2]) * t
  );
  outE.set(
    a.r[0] + (b.r[0] - a.r[0]) * t,
    a.r[1] + (b.r[1] - a.r[1]) * t,
    a.r[2] + (b.r[2] - a.r[2]) * t
  );
}

export class Sword {
  constructor(viewScene) {
    this.viewScene = viewScene;
    this.group = new THREE.Group();
    this.group.scale.setScalar(0.74);
    viewScene.add(this.group);

    this.swinging = false;
    this.t = 0;
    this.cooldown = 0;
    this.slashFired = false;
    this.onSlash = null;

    this.sway = new THREE.Vector2();
    this.bob = 0;
    this.punch = 0;

    this._p = new THREE.Vector3();
    this._e = new THREE.Euler();
    this._tip = new THREE.Vector3();
    this._base = new THREE.Vector3();

    this.buildModel();
    this.buildTrail();
  }

  buildModel() {
    const steel = new THREE.MeshStandardMaterial({
      color: 0xdde6ee,
      metalness: 0.92,
      roughness: 0.24,
      envMapIntensity: 1.35,
    });
    const dark = new THREE.MeshStandardMaterial({
      color: 0x22282e,
      metalness: 0.7,
      roughness: 0.42,
      envMapIntensity: 1.0,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x1a1e22,
      metalness: 0.25,
      roughness: 0.85,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x2b3138,
      metalness: 0.95,
      roughness: 0.28,
      emissive: 0x1a0f04,
      emissiveIntensity: 1,
    });
    const edgeMat = new THREE.MeshBasicMaterial({
      color: 0xffb648,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    // ---- blade (extruded silhouette, tapered tip)
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(0.058, 0.05);
    shape.lineTo(0.05, 0.8);
    shape.lineTo(0.0, 0.98);
    shape.lineTo(-0.05, 0.8);
    shape.lineTo(-0.058, 0.05);
    shape.lineTo(0, 0);

    const bladeGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.016,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.005,
      bevelSegments: 1,
      steps: 1,
    });
    bladeGeo.translate(0, 0, -0.008);
    const blade = new THREE.Mesh(bladeGeo, steel);
    this.group.add(blade);

    // fuller / back line
    const fuller = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.72, 0.022), dark);
    fuller.position.set(0, 0.42, 0);
    this.group.add(fuller);

    // glowing edge
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.78, 0.012), edgeMat);
    edge.position.set(-0.046, 0.42, 0);
    edge.rotation.z = 0.012;
    this.group.add(edge);

    // ---- guard
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.036, 0.07), trimMat);
    guard.position.set(0, 0.005, 0);
    this.group.add(guard);

    const guardTipL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.07, 0.06), dark);
    guardTipL.position.set(-0.15, -0.005, 0);
    this.group.add(guardTipL);
    const guardTipR = guardTipL.clone();
    guardTipR.position.x = 0.15;
    this.group.add(guardTipR);

    // amber inset on the guard
    const guardGlow = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.012, 0.075),
      new THREE.MeshBasicMaterial({ color: 0xff9a3c, toneMapped: false })
    );
    guardGlow.position.set(0, 0.012, 0);
    this.group.add(guardGlow);

    // ---- grip + pommel
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.21, 8), gripMat);
    grip.position.set(0, -0.1, 0);
    this.group.add(grip);

    for (let i = 0; i < 5; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.031, 0.006, 5, 10), dark);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, -0.035 - i * 0.036, 0);
      this.group.add(ring);
    }

    const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.045, 0), trimMat);
    pommel.position.set(0, -0.225, 0);
    this.group.add(pommel);

    // ---- gauntlet
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.19, 0.15), dark);
    hand.position.set(0, -0.1, 0.005);
    this.group.add(hand);

    const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.05, 0.16), trimMat);
    knuckle.position.set(0, -0.02, 0.006);
    this.group.add(knuckle);

    const cuff = new THREE.Mesh(
      new THREE.BoxGeometry(0.17, 0.07, 0.17),
      new THREE.MeshStandardMaterial({
        color: 0x2a2f35,
        metalness: 0.9,
        roughness: 0.3,
        emissive: 0xff7a2b,
        emissiveIntensity: 0.35,
      })
    );
    cuff.position.set(0, -0.26, 0.004);
    this.group.add(cuff);

    const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.26, 0.15), gripMat);
    forearm.position.set(0, -0.42, 0.02);
    this.group.add(forearm);

    this.group.traverse((o) => {
      if (o.isMesh) o.renderOrder = 5;
    });
  }

  buildTrail() {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(TRAIL_MAX * 2 * 3);
    const alphas = new Float32Array(TRAIL_MAX * 2);

    const posAttr = new THREE.BufferAttribute(positions, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    const alphaAttr = new THREE.BufferAttribute(alphas, 1);
    alphaAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('position', posAttr);
    geo.setAttribute('aAlpha', alphaAttr);

    const idx = [];
    for (let i = 0; i < TRAIL_MAX - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);

    const mat = new THREE.ShaderMaterial({
      uniforms: {},
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying float vA;
        void main() {
          vA = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          vec3 hot = vec3(1.0, 0.66, 0.30) * (0.6 + vA * 1.5);
          gl_FragColor = vec4(hot * vA, vA);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    });

    this.trailMesh = new THREE.Mesh(geo, mat);
    this.trailMesh.frustumCulled = false;
    this.trailMesh.renderOrder = 6;
    this.viewScene.add(this.trailMesh);

    this.trailSamples = [];
    this.trailGeo = geo;
    this.trailPositions = positions;
    this.trailAlphas = alphas;
  }

  swing() {
    if (this.cooldown > 0) return false;
    this.swinging = true;
    this.t = 0;
    this.slashFired = false;
    this.cooldown = CFG.sword.cooldown;
    return true;
  }

  addTrailSample() {
    this.trailSamples.push({
      tip: this._tip.clone(),
      base: this._base.clone(),
      age: 0,
    });
    if (this.trailSamples.length > TRAIL_MAX) this.trailSamples.shift();
  }

  update(dt, player, look, active) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.punch = damp(this.punch, 0, 9, dt);

    if (this.swinging) {
      this.t += dt;
      if (!this.slashFired && this.t >= T_HIT) {
        this.slashFired = true;
        this.onSlash?.();
      }
      if (this.t >= T_TOTAL) {
        this.swinging = false;
        this.t = 0;
      }
    }

    // ---- pose timeline
    const rest = POSES.rest;

    if (!this.swinging) {
      this._p.set(rest.p[0], rest.p[1], rest.p[2]);
      this._e.set(rest.r[0], rest.r[1], rest.r[2]);
    } else {
      const t = this.t;
      if (t < T_WINDUP) {
        lerpPose(rest, POSES.windup, easeOutCubic(t / T_WINDUP), this._p, this._e);
      } else if (t < T_SLASH) {
        const k = (t - T_WINDUP) / (T_SLASH - T_WINDUP);
        lerpPose(POSES.windup, POSES.slash, easeInCubic(k), this._p, this._e);
      } else if (t < T_FOLLOW) {
        const k = (t - T_SLASH) / (T_FOLLOW - T_SLASH);
        lerpPose(POSES.slash, POSES.follow, smoothstep(k), this._p, this._e);
      } else {
        const k = clamp((t - T_FOLLOW) / (T_TOTAL - T_FOLLOW), 0, 1);
        lerpPose(POSES.follow, rest, easeOutCubic(k), this._p, this._e);
      }
    }

    // ---- sway from look input + speed
    const targetSwayX = clamp(-look.x * 0.00055, -0.06, 0.06);
    const targetSwayY = clamp(-look.y * 0.00045, -0.05, 0.05);
    this.sway.x = damp(this.sway.x, targetSwayX, 9, dt);
    this.sway.y = damp(this.sway.y, targetSwayY, 9, dt);

    const speed = player.speed;
    const moving = player.grounded && speed > 4;
    this.bob += dt * (moving ? 4 + speed * 0.16 : 1.5);
    const bobAmt = clamp(speed / 110, 0, 1) * 0.022;
    const bobX = Math.sin(this.bob * 0.5) * bobAmt * 1.6;
    const bobY = Math.abs(Math.cos(this.bob)) * bobAmt;

    // pull the sword back and down at speed
    const speedLean = clamp((speed - 35) / 120, 0, 1);
    const landDrop = player.landImpulse * 0.09;

    this.group.position.set(
      this._p.x + this.sway.x + bobX,
      this._p.y + this.sway.y - bobY - landDrop - speedLean * 0.03,
      this._p.z + this.punch * 0.12 + speedLean * 0.06
    );
    this.group.rotation.set(
      this._e.x + this.sway.y * 0.9 + landDrop * 1.4,
      this._e.y + this.sway.x * 1.4,
      this._e.z + this.sway.x * 0.8
    );

    // grappling pulls the sword off to one side
    if (player.isGrappling) {
      this.group.position.x -= 0.16;
      this.group.rotation.z -= 0.2;
    }

    this.group.updateMatrixWorld(true);

    // ---- trail
    this._tip.set(0, 1.0, 0).applyMatrix4(this.group.matrixWorld);
    this._base.set(0, 0.08, 0).applyMatrix4(this.group.matrixWorld);

    for (const s of this.trailSamples) s.age += dt;
    while (this.trailSamples.length && this.trailSamples[0].age > TRAIL_LIFE) {
      this.trailSamples.shift();
    }

    const emitting = this.swinging && this.t > T_WINDUP * 0.6 && this.t < T_FOLLOW;
    if (emitting && active) this.addTrailSample();

    this.updateTrailGeometry();
  }

  updateTrailGeometry() {
    const n = this.trailSamples.length;
    const pos = this.trailPositions;
    const alp = this.trailAlphas;

    for (let i = 0; i < n; i++) {
      const s = this.trailSamples[i];
      const life = clamp(1 - s.age / TRAIL_LIFE, 0, 1);
      const a = i * 2;
      pos[a * 3] = s.tip.x;
      pos[a * 3 + 1] = s.tip.y;
      pos[a * 3 + 2] = s.tip.z;
      pos[(a + 1) * 3] = s.base.x;
      pos[(a + 1) * 3 + 1] = s.base.y;
      pos[(a + 1) * 3 + 2] = s.base.z;

      const fade = life * life;
      const age = clamp(i / Math.max(1, TRAIL_MAX - 1), 0, 1);
      alp[a] = fade * (0.35 + age * 0.65);
      alp[(a + 1)] = fade * 0.18;
    }

    this.trailGeo.attributes.position.needsUpdate = true;
    this.trailGeo.attributes.aAlpha.needsUpdate = true;
    this.trailGeo.setDrawRange(0, Math.max(0, (n - 1) * 6));
  }

  reset() {
    this.swinging = false;
    this.t = 0;
    this.cooldown = 0;
    this.trailSamples.length = 0;
    this.trailGeo.setDrawRange(0, 0);
  }
}
