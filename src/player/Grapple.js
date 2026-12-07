import * as THREE from 'three';
import { CFG } from '../config.js';
import { clamp } from '../core/math.js';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();

export class Grapple {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;

    this.state = 'idle'; // idle | flying | attached
    this.attached = false;
    this.cooldown = 0;

    this.anchor = new THREE.Vector3();
    this.hookPos = new THREE.Vector3();
    this.travel = 0;
    this.probeHit = null;
    this.lastProbe = 0;

    this.root = new THREE.Group();
    this.root.visible = false;
    scene.add(this.root);

    const ropeMat = new THREE.MeshBasicMaterial({
      color: 0x5ef2ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x2ac8e0,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });

    this.rope = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), ropeMat);
    this.ropeGlow = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), glowMat);
    this.rope.frustumCulled = false;
    this.ropeGlow.frustumCulled = false;
    this.root.add(this.rope, this.ropeGlow);

    this.hook = new THREE.Mesh(
      new THREE.ConeGeometry(0.14, 0.42, 6),
      new THREE.MeshStandardMaterial({
        color: 0x203038,
        metalness: 0.85,
        roughness: 0.3,
        emissive: 0x2ad8f0,
        emissiveIntensity: 1.2,
      })
    );
    this.hook.visible = false;
    this.root.add(this.hook);

    this.anchorGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x9df4ff, toneMapped: false, transparent: true })
    );
    this.anchorGlow.visible = false;
    this.root.add(this.anchorGlow);

    this.events = {};
  }

  get active() {
    return this.state !== 'idle';
  }

  /** Raycast straight ahead; cached so the HUD and the fire command agree. */
  probe(origin, dir) {
    const hit = this.world.raycast(origin, dir, CFG.grapple.range);
    this.probeHit = hit;
    return hit;
  }

  fire(origin, dir, handPos) {
    if (this.state !== 'idle') return false;
    const hit = this.world.raycast(origin, dir, CFG.grapple.range);
    if (!hit) {
      this.events.onMiss?.();
      return false;
    }

    this.anchor.copy(hit.point);
    this.hookPos.copy(handPos);
    this.travel = hit.distance;
    this.state = 'flying';
    this.attached = false;
    this.root.visible = true;
    this.hook.visible = true;
    this.anchorGlow.visible = false;
    this.events.onFire?.(hit);
    return true;
  }

  release() {
    if (this.state === 'idle') return;
    const wasAttached = this.attached;
    this.state = 'idle';
    this.attached = false;
    this.root.visible = false;
    this.hook.visible = false;
    this.anchorGlow.visible = false;
    this.events.onRelease?.({ attached: wasAttached });
  }

  update(dt, player) {
    if (this.state === 'idle') return;

    const hand = _a.copy(player.getEyePosition(_b));
    // offset to the left hand, roughly in view space
    hand.x += Math.cos(player.yaw) * -0.32;
    hand.z += Math.sin(player.yaw) * 0.32;
    hand.y -= 0.28;

    if (this.state === 'flying') {
      const dist = this.hookPos.distanceTo(this.anchor);
      const step = CFG.grapple.hookSpeed * dt;
      if (dist <= step + 0.4) {
        this.hookPos.copy(this.anchor);
        this.state = 'attached';
        this.attached = true;
        this.anchorGlow.visible = true;
        this.events.onAttach?.(this.anchor);
      } else {
        _c.copy(this.anchor).sub(this.hookPos).normalize();
        this.hookPos.addScaledVector(_c, step);
      }
    }

    // rope visuals
    const end = this.hookPos;
    const len = Math.max(0.02, hand.distanceTo(end));
    _c.copy(hand).add(end).multiplyScalar(0.5);
    _d.copy(end).sub(hand).normalize();

    for (const mesh of [this.rope, this.ropeGlow]) {
      mesh.position.copy(_c);
      mesh.quaternion.setFromUnitVectors(UP, _d);
      const thickness = mesh === this.rope ? 0.022 : 0.085;
      mesh.scale.set(thickness, len, thickness);
    }

    this.hook.position.copy(end);
    this.hook.quaternion.setFromUnitVectors(UP, _d);

    if (this.anchorGlow.visible) {
      this.anchorGlow.position.copy(this.anchor);
      const s = 1 + Math.sin(performance.now() * 0.008) * 0.18;
      this.anchorGlow.scale.setScalar(s);
    }
  }

  /** Called from Player.update while attached. */
  pull(player, dt) {
    if (!this.attached) return;

    const eye = player.getEyePosition(_a);
    _b.copy(this.anchor).sub(eye);
    const dist = _b.length();
    if (dist < 0.001) return;
    _b.multiplyScalar(1 / dist);

    if (dist > CFG.grapple.minDist) {
      // the closer you get, the harder it yanks — a snappy reel-in
      const falloff = clamp((dist - CFG.grapple.minDist) / 12, 0.35, 1);
      const accel = CFG.grapple.pull * falloff;
      player.vel.x += _b.x * accel * dt;
      player.vel.y += _b.y * accel * dt;
      player.vel.z += _b.z * accel * dt;
    }

    // a little air steering so you can shape the arc
    if (player.wish && player.wish.lengthSq() > 0.001) {
      player.vel.x += player.wish.x * CFG.grapple.steer * dt;
      player.vel.z += player.wish.y * CFG.grapple.steer * dt;
    }

    // cap total velocity
    const speed = player.vel.length();
    const cap = CFG.grapple.maxSpeed * CFG.motion.scale * 1.15;
    if (speed > cap) player.vel.multiplyScalar(cap / speed);
  }
}
