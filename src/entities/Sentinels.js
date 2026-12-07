import * as THREE from 'three';
import { CFG } from '../config.js';
import { clamp } from '../core/math.js';
import { glowTexture } from '../world/textures.js';

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();

class Sentinel {
  constructor(scene, spawn, index) {
    this.spawn = spawn.clone();
    this.position = spawn.clone();
    this.velocity = new THREE.Vector3();
    this.index = index;
    this.hp = 2;
    this.alive = true;
    this.respawn = 0;
    this.flash = 0;
    this.phase = Math.random() * Math.PI * 2;

    this.group = new THREE.Group();
    this.group.position.copy(this.position);
    scene.add(this.group);

    this.coreMat = new THREE.MeshStandardMaterial({
      color: 0x2a2018,
      emissive: 0xff8a2b,
      emissiveIntensity: 1.7,
      metalness: 0.5,
      roughness: 0.35,
    });
    this.core = new THREE.Mesh(new THREE.OctahedronGeometry(0.52, 0), this.coreMat);
    this.group.add(this.core);

    this.ringMat = new THREE.MeshStandardMaterial({
      color: 0x123037,
      emissive: 0x5ef2ff,
      emissiveIntensity: 0.9,
      metalness: 0.8,
      roughness: 0.3,
      transparent: true,
      opacity: 0.9,
    });
    this.ringA = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.035, 6, 22), this.ringMat);
    this.ringB = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.028, 6, 20), this.ringMat);
    this.ringB.rotation.x = Math.PI / 2;
    this.group.add(this.ringA, this.ringB);

    this.glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xff8a2b,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    this.glow.scale.set(3.4, 3.4, 1);
    this.group.add(this.glow);

    this.group.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
  }

  setAlive(alive) {
    this.alive = alive;
    this.group.visible = alive;
  }

  update(dt, playerPos, time) {
    if (!this.alive) {
      this.respawn -= dt;
      if (this.respawn <= 0) {
        this.hp = 2;
        this.position.copy(this.spawn);
        this.velocity.set(0, 0, 0);
        this.setAlive(true);
        this.flash = 0.6;
      }
      return;
    }

    this.flash = Math.max(0, this.flash - dt * 3.2);

    // hover
    const bob = Math.sin(time * 1.6 + this.phase) * 0.34;
    this.group.position.set(
      this.position.x,
      this.position.y + bob,
      this.position.z
    );

    this.core.rotation.y += dt * 0.8;
    this.core.rotation.x += dt * 0.35;
    this.ringA.rotation.z += dt * 1.1;
    this.ringB.rotation.y += dt * 1.5;
    this.ringB.rotation.z -= dt * 0.7;

    // drift toward the player when they are close, otherwise patrol home
    _v.copy(playerPos).sub(this.position);
    const dist = _v.length();
    if (dist < 52 && this.velocity.length() < 22) {
      _v.multiplyScalar(1 / Math.max(dist, 0.001));
      const speed = clamp((52 - dist) * 0.16, 0, 7);
      this.velocity.addScaledVector(_v, speed * dt * 2);
    } else {
      _d.copy(this.spawn).sub(this.position);
      this.velocity.addScaledVector(_d, dt * 1.2);
    }

    this.velocity.multiplyScalar(1 - Math.min(0.9, dt * 1.6));
    this.position.addScaledVector(this.velocity, dt);
    if (this.position.y < 2.4) this.position.y = 2.4;
    if (this.position.y > 46) this.position.y = 46;

    // clamp to the arena
    const limit = (CFG.world.grid * CFG.world.tile) / 2 - 6;
    this.position.x = clamp(this.position.x, -limit, limit);
    this.position.z = clamp(this.position.z, -limit, limit);

    const hit = this.flash;
    this.coreMat.emissiveIntensity = 1.7 + hit * 5;
    this.coreMat.emissive.setRGB(1, 0.54 + hit * 0.4, 0.17 + hit * 0.7);
    const s = 1 + hit * 0.35;
    this.core.scale.setScalar(s);
    this.glow.material.opacity = 0.55 + hit * 0.5;
    this.glow.scale.setScalar(3.4 + hit * 2.5);
  }

  kill() {
    this.setAlive(false);
    this.respawn = 6;
  }
}

export class Sentinels {
  constructor(scene, world) {
    this.scene = scene;
    this.list = [];
    this.events = {};
    this.total = 0;
    this.killed = 0;

    const spawns = world.sentinels.slice(0, 14);
    spawns.forEach((spawn, i) => this.list.push(new Sentinel(scene, spawn, i)));
    this.total = this.list.length;
  }

  get aliveCount() {
    let n = 0;
    for (const s of this.list) if (s.alive) n++;
    return n;
  }

  update(dt, playerPos, time) {
    for (const s of this.list) s.update(dt, playerPos, time);
  }

  /** Closest sentinel inside the sword's cone and line of sight. */
  pick(origin, forward, range, coneDot, world) {
    let best = null;
    let bestDist = Infinity;

    for (const s of this.list) {
      if (!s.alive) continue;
      _v.copy(s.group.position).sub(origin);
      const dist = _v.length();
      if (dist > range + 0.75 || dist < 0.0001) continue;
      _v.multiplyScalar(1 / dist);
      if (_v.dot(forward) < coneDot) continue;

      if (world) {
        const blocked = world.raycast(origin, _v, dist - 0.8);
        if (blocked) continue;
      }

      if (dist < bestDist) {
        bestDist = dist;
        best = s;
      }
    }

    if (!best) return null;
    return {
      sentinel: best,
      point: best.group.position.clone(),
      distance: bestDist,
    };
  }

  damage(sentinel, amount, dir) {
    if (!sentinel.alive) return false;
    sentinel.hp -= amount;
    sentinel.flash = 1;
    sentinel.velocity.addScaledVector(dir, 7);

    if (sentinel.hp <= 0) {
      sentinel.kill();
      this.killed++;
      this.events.onKill?.(sentinel.group.position.clone());
      return true;
    }
    this.events.onHit?.(sentinel.group.position.clone());
    return false;
  }

  reset() {
    for (const s of this.list) {
      s.hp = 2;
      s.position.copy(s.spawn);
      s.velocity.set(0, 0, 0);
      s.respawn = 0;
      s.setAlive(true);
    }
    this.killed = 0;
  }
}
