import * as THREE from 'three';
import { CFG } from '../config.js';
import { clamp, moveToward, angleDelta, damp } from '../core/math.js';

const _qMove = [];
const _qStand = [];

/**
 * First person movement controller.
 *
 * The whole game hangs off `speed` — a scalar momentum value in u/s.
 *   • ground, no dash/slide → it eases to 35 (walk) or 0 (standing still)
 *   • dash                  → pinned to 105 for the dash window
 *   • slide                 → pinned to 91
 *   • air                   → untouched: that is how you keep momentum
 *   • every jump            → the jump rules in `doJump()` (81 / 91 / +2)
 */
export class Player {
  constructor(world, events = {}) {
    this.world = world;
    this.events = events;

    this.pos = world.spawn.clone();
    this.vel = new THREE.Vector3();
    this.moveDir = new THREE.Vector2(0, -1);
    this.speed = 0;

    this.yaw = world.spawnYaw || 0;
    this.pitch = 0;

    this.grounded = false;
    this.wasGrounded = false;
    this.coyote = 0;
    this.hopBuffer = 0;
    this.jumpHeld = false;
    this.justJumped = false;

    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.dashGrace = 0;
    this.dashAim = 0;
    this.dashDir = new THREE.Vector2(0, -1);

    this.sliding = false;
    this.slideTime = 0;
    this.slideCooldown = 0;

    this.height = CFG.player.height;
    this.eye = CFG.player.eye;
    this.eyeTarget = CFG.player.eye;
    this.bobPhase = 0;
    this.landImpulse = 0;
    this.landSpeed = 0;
    this.stumble = 0;
    this.chain = 0;
    this.airTime = 0;
    this.timeSinceGround = 0;

    this.grapple = null;

    this.stats = { hops: 0, perfect: 0, top: 0, dashes: 0, slides: 0, kills: 0 };
    this.lastJump = { kind: 'none', speed: 0 };
    this.time = 0;
  }

  reset() {
    this.pos.copy(this.world.spawn);
    this.vel.set(0, 0, 0);
    this.moveDir.set(0, -1);
    this.speed = 0;
    this.yaw = this.world.spawnYaw || 0;
    this.pitch = 0;
    this.grounded = false;
    this.wasGrounded = false;
    this.coyote = 0;
    this.hopBuffer = 0;
    this.dashTimer = 0;
    this.dashCooldown = 0;
    this.dashGrace = 0;
    this.dashAim = 0;
    this.sliding = false;
    this.slideTime = 0;
    this.slideCooldown = 0;
    this.height = CFG.player.height;
    this.eye = CFG.player.eye;
    this.chain = 0;
    this.landImpulse = 0;
    this.stumble = 0;
    this.grapple?.release();
  }

  /* ------------------------------------------------------------ helpers */

  get isGrappling() {
    return !!(this.grapple && this.grapple.attached);
  }

  get speedRatio() {
    return clamp((this.speed - CFG.player.base) / (170 - CFG.player.base), 0, 1);
  }

  forwardX() {
    return -Math.sin(this.yaw);
  }

  forwardZ() {
    return -Math.cos(this.yaw);
  }

  getEyePosition(out = new THREE.Vector3()) {
    return out.set(this.pos.x, this.pos.y + this.eye, this.pos.z);
  }

  getForward(out = new THREE.Vector3()) {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  computeWish(input) {
    let f = 0;
    let s = 0;
    if (input.down('KeyW') || input.down('ArrowUp')) f += 1;
    if (input.down('KeyS') || input.down('ArrowDown')) f -= 1;
    if (input.down('KeyD') || input.down('ArrowRight')) s += 1;
    if (input.down('KeyA') || input.down('ArrowLeft')) s -= 1;
    const out = new THREE.Vector2();
    if (f === 0 && s === 0) return out;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    out.x = -sin * f + cos * s;
    out.y = -cos * f - sin * s;
    return out.normalize();
  }

  /* ------------------------------------------------------------ actions */

  doJump() {
    const P = CFG.player;
    let kind = 'hop';
    let target;

    if (this.dashGrace > 0) {
      target = CFG.dash.jumpSpeed; // 105 → 81
      kind = 'dash';
    } else if (this.sliding) {
      target = CFG.slide.jumpSpeed; // 91 → 91
      kind = 'slide';
    } else {
      // Standing still keeps you still; with any momentum or steering you
      // always leave the ground at least at walking speed. Every hop: +2.
      const cruise = this.hasWish || this.speed > 4 ? P.base : 0;
      target = Math.max(this.speed, cruise) + CFG.hop.gain;
      kind = 'hop';
      if (this.speed < 0.5) this.moveDir.set(this.forwardX(), this.forwardZ());
    }

    this.speed = Math.min(P.maxSpeed, target);
    this.vel.y = P.jumpVelocity;
    this.grounded = false;
    this.coyote = 0;
    this.hopBuffer = 0;
    this.justJumped = true;
    this.dashTimer = 0;
    this.dashGrace = 0;
    this.airTime = 0;

    if (this.sliding) this.endSlide(true);

    this.chain = kind === 'hop' ? this.chain + 1 : 1;
    this.stats.hops++;
    this.lastJump = { kind, speed: this.speed };
    this.events.onJump?.({ kind, speed: this.speed, chain: this.chain });
  }

  tryDash(wish, hasWish) {
    if (this.dashCooldown > 0) return false;

    if (hasWish && wish.lengthSq() > 0) {
      this.dashDir.copy(wish).normalize();
    } else {
      this.dashDir.set(this.forwardX(), this.forwardZ());
    }

    if (this.sliding) this.endSlide();
    this.moveDir.copy(this.dashDir);
    this.speed = CFG.dash.speed;
    this.dashTimer = CFG.dash.duration;
    this.dashCooldown = CFG.dash.cooldown;
    this.dashGrace = CFG.dash.duration + CFG.dash.grace;
    this.dashAim = CFG.dash.aim;
    this.stats.dashes++;
    this.events.onDash?.({ dir: this.dashDir });
    return true;
  }

  trySlide() {
    if (!this.grounded || this.sliding || this.slideCooldown > 0) return false;
    if (this.speed < 10) return false;

    this.sliding = true;
    this.slideTime = 0;
    this.dashTimer = 0;
    this.dashGrace = 0;
    this.height = CFG.player.slideHeight;
    this.stats.slides++;
    this.events.onSlide?.({ speed: this.speed });
    return true;
  }

  endSlide(fromJump = false) {
    if (!this.sliding) return;
    this.sliding = false;
    this.slideTime = 0;
    this.slideCooldown = CFG.slide.cooldown;
    this.height = CFG.player.height;
    // launching out of a slide keeps the 91 u/s
    if (fromJump) this.speed = Math.max(this.speed, CFG.slide.jumpSpeed);
    this.events.onSlideEnd?.({ fromJump });
  }

  /* --------------------------------------------------------------- step */

  update(dt, input, canAct = true) {
    const P = CFG.player;
    this.time += dt;
    this.justJumped = false;

    // ---- timers -----------------------------------------------------
    this.dashTimer = Math.max(0, this.dashTimer - dt);
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    this.dashGrace = Math.max(0, this.dashGrace - dt);
    this.dashAim = Math.max(0, this.dashAim - dt);
    this.hopBuffer = Math.max(0, this.hopBuffer - dt);
    this.stumble = Math.max(0, this.stumble - dt);
    this.landSpeed = Math.max(0, this.landSpeed - 60 * dt);
    this.landImpulse = Math.max(0, this.landImpulse - dt * 3.2);

    if (!this.grounded) this.airTime += dt;
    if (this.grounded) this.timeSinceGround = 0;
    else this.timeSinceGround += dt;

    const wish = this.computeWish(input);
    const hasWish = wish.lengthSq() > 1e-6;
    this.wish = wish;
    this.hasWish = hasWish;
    const grappling = this.isGrappling;

    // ---- discrete actions -------------------------------------------
    if (canAct) {
      const wantsSlide =
        input.down('ControlLeft') || input.down('ControlRight') || input.down('KeyC');
      if (input.down('Space')) this.jumpHeld = true;
      if (!input.down('Space')) this.jumpHeld = false;
      if (input.pressed('Space')) this.hopBuffer = P.buffer;

      if (input.pressed('ShiftLeft') || input.pressed('ShiftRight')) {
        this.tryDash(wish, hasWish);
      }

      if (wantsSlide && !this.sliding) this.trySlide();
      else if (!wantsSlide && this.sliding && this.slideTime > CFG.slide.min) {
        this.endSlide();
      }
    }

    // keep the slide alive only while it has momentum
    if (this.sliding) {
      this.slideTime += dt;
      const stillHeld =
        input.down('ControlLeft') || input.down('ControlRight') || input.down('KeyC');
      if (this.slideTime > CFG.slide.min && !stillHeld) this.endSlide();
      if (this.speed < 22) this.endSlide();
    }

    // ---- jump --------------------------------------------------------
    if (this.grounded || this.coyote > 0) {
      if (this.hopBuffer > 0 || (this.jumpHeld && this.grounded)) {
        this.doJump();
      }
    }

    // ---- momentum law -----------------------------------------------
    if (!this.justJumped && !grappling) {
      if (this.dashTimer > 0) {
        this.speed = CFG.dash.speed;
      } else if (this.sliding) {
        const target = CFG.slide.speed;
        const rate = this.speed < target ? CFG.slide.accel : CFG.slide.decel;
        this.speed = moveToward(this.speed, target, rate * dt);
      } else if (this.grounded) {
        const target = hasWish ? P.base : 0;
        const rate = this.speed > target ? P.friction : P.accel;
        this.speed = moveToward(this.speed, target, rate * dt);
        if (this.speed <= 0.05) {
          this.speed = 0;
          this.chain = 0;
        }
      }
      // airborne: nothing touches it — momentum is preserved
    }

    // ---- steering ----------------------------------------------------
    if (grappling) {
      // free 3D flight, velocity drives direction (reported in display units)
      const hs = Math.hypot(this.vel.x, this.vel.z);
      this.speed = hs / CFG.motion.scale;
      if (hs > 0.2) this.moveDir.set(this.vel.x / hs, this.vel.z / hs);
    } else if (this.dashTimer > 0) {
      // A dash goes wherever you are steering — up, down, left, right or a
      // diagonal — and keeps re-reading the keys for the short aim window so
      // hitting SHIFT a frame before (or after) the direction still works.
      if (this.dashAim > 0 && hasWish) this.dashDir.copy(wish);
      this.moveDir.copy(this.dashDir);
    } else if (hasWish) {
      if (this.grounded || this.sliding) {
        this.moveDir.copy(wish);
      } else {
        const cur = Math.atan2(this.moveDir.y, this.moveDir.x);
        const target = Math.atan2(wish.y, wish.x);
        const turn = clamp(angleDelta(cur, target), -P.airSteer * dt, P.airSteer * dt);
        const na = cur + turn;
        this.moveDir.set(Math.cos(na), Math.sin(na));
      }
    }

    // ---- vertical ----------------------------------------------------
    if (this.grounded && !this.justJumped) {
      this.vel.y = -4; // stay glued to the floor so ground contact is stable
    } else {
      this.vel.y = Math.max(this.vel.y - P.gravity * dt, -140);
    }

    // ---- grapple pull ------------------------------------------------
    if (grappling) this.grapple.pull(this, dt);

    // ---- horizontal velocity ----------------------------------------
    // `speed` is in display units; only `motion.scale` of it becomes motion.
    const scale = CFG.motion.scale;
    if (!grappling) {
      this.vel.x = this.moveDir.x * this.speed * scale;
      this.vel.z = this.moveDir.y * this.speed * scale;
    } else {
      let hs = Math.hypot(this.vel.x, this.vel.z);
      const max = CFG.grapple.maxSpeed * scale;
      if (hs > max) {
        this.vel.x *= max / hs;
        this.vel.z *= max / hs;
        hs = max;
      }
      this.speed = hs / scale;
      if (hs > 0.2) this.moveDir.set(this.vel.x / hs, this.vel.z / hs);
    }

    // ---- move --------------------------------------------------------
    this.wasGrounded = this.grounded;
    this.move(dt);

    // coyote time
    if (this.grounded) this.coyote = P.coyote;

    // ---- landing -----------------------------------------------------
    if (this.grounded && !this.wasGrounded) {
      this.handleLanding();
    }

    // ---- camera height / bob ----------------------------------------
    this.eyeTarget = this.sliding ? CFG.slide.eye : P.eye;
    if (this.sliding) this.eyeTarget -= 0.05;
    this.eye = damp(this.eye, this.eyeTarget, this.grounded ? 16 : 7, dt);

    const groundSpeed = Math.min(this.speed, 140);
    if (this.grounded && groundSpeed > 2) {
      this.bobPhase += dt * (5 + groundSpeed * 0.11);
    } else {
      this.bobPhase += dt * 1.2;
    }

    if (this.speed > this.stats.top) this.stats.top = this.speed;

    // ---- autos: hop chain decays when you bleed back to a walk ------
    if (this.grounded && !this.sliding && this.speed <= P.base + 0.4) {
      this.chain = 0;
    }
  }

  handleLanding() {
    const P = CFG.player;
    const impact = this.landSpeed;
    this.landImpulse = clamp(impact / 26, 0, 1);

    const timed = this.hopBuffer > 0;
    const perfect = timed || this.jumpHeld;
    if (perfect) {
      this.stats.perfect++;
      this.events.onPerfectLand?.({ timed });
      this.doJump();
      return;
    }

    this.events.onLand?.({ impact, speed: this.speed });

    if (this.speed > P.base + 2) {
      // The ground eats momentum unless you keep the chain alive. A soft
      // touchdown (a step, a kerb) is almost free; a full jump landing costs.
      const hardness = clamp(impact / 14, 0, 1);
      const keep = 1 - hardness * 0.68;
      const lost = this.speed * (1 - keep);
      this.speed = P.base + (this.speed - P.base) * keep;
      this.stumble = 0.4;
      this.chain = 0;
      if (lost > 8) this.events.onStumble?.({ speed: this.speed, lost });
    }
  }

  /* ---------------------------------------------------------- collision */

  canStandAt(x, y, z) {
    const r = CFG.player.radius;
    const h = this.height;
    const list = this.world.query(x - r, z - r, x + r, z + r, _qStand);
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (x + r <= b.minX || x - r >= b.maxX) continue;
      if (z + r <= b.minZ || z - r >= b.maxZ) continue;
      if (y + h <= b.minY || y >= b.maxY) continue;
      return false;
    }
    return true;
  }

  moveAxis(axis, amount) {
    if (amount === 0) return;
    this.pos[axis] += amount;

    const r = CFG.player.radius;
    const h = this.height;
    const list = this.world.query(this.pos.x - r, this.pos.z - r, this.pos.x + r, this.pos.z + r, _qMove);

    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      const minX = this.pos.x - r;
      const maxX = this.pos.x + r;
      const minY = this.pos.y;
      const maxY = this.pos.y + h;
      const minZ = this.pos.z - r;
      const maxZ = this.pos.z + r;

      if (maxX <= b.minX || minX >= b.maxX) continue;
      if (maxY <= b.minY || minY >= b.maxY) continue;
      if (maxZ <= b.minZ || minZ >= b.maxZ) continue;

      if (axis === 'y') {
        if (amount > 0) {
          this.pos.y = b.minY - h - 0.002;
          this.vel.y = Math.min(0, this.vel.y);
        } else {
          const hit = -this.vel.y;
          this.pos.y = b.maxY + 0.002;
          this.vel.y = 0;
          this.grounded = true;
          this.landSpeed = Math.max(this.landSpeed, hit);
        }
        continue;
      }

      // step-up: walk over kerbs and stair treads without jumping
      const rise = b.maxY - this.pos.y;
      if (rise > 0.02 && rise <= CFG.player.stepUp) {
        const probeY = b.maxY + 0.02;
        if (this.canStandAt(this.pos.x, probeY, this.pos.z)) {
          this.pos.y = probeY;
          this.grounded = true;
          continue;
        }
      }

      if (axis === 'x') {
        this.pos.x = amount > 0 ? b.minX - r - 0.002 : b.maxX + r + 0.002;
      } else {
        this.pos.z = amount > 0 ? b.minZ - r - 0.002 : b.maxZ + r + 0.002;
      }
    }
  }

  move(dt) {
    let dx = this.vel.x * dt;
    let dy = this.vel.y * dt;
    let dz = this.vel.z * dt;

    const len = Math.hypot(dx, dy, dz);
    const steps = Math.max(1, Math.ceil(len / 0.32));
    const sx = dx / steps;
    const sy = dy / steps;
    const sz = dz / steps;

    this.grounded = false;
    for (let i = 0; i < steps; i++) {
      this.moveAxis('x', sx);
      this.moveAxis('z', sz);
      this.moveAxis('y', sy);
    }

    // safety net: never fall out of the world
    if (this.pos.y < -30) {
      this.pos.copy(this.world.spawn);
      this.vel.set(0, 0, 0);
      this.speed = 0;
    }
  }
}
