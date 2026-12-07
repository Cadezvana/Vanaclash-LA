import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import { CFG } from './config.js';
import { clamp, damp } from './core/math.js';
import { Input } from './core/Input.js';
import { World } from './world/World.js';
import { Player } from './player/Player.js';
import { Grapple } from './player/Grapple.js';
import { Sword } from './player/Sword.js';
import { Sentinels } from './entities/Sentinels.js';
import { Effects } from './fx/Effects.js';
import { AudioKit } from './audio/AudioKit.js';
import { HUD } from './ui/HUD.js';

const FIXED = 1 / 120;
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _fwd = new THREE.Vector3();

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = 'menu'; // menu | playing | paused
    this.acc = 0;
    this.last = performance.now();
    this.time = 0;
    this.shake = 0;
    this.dashPunch = 0;
    this.dashTilt = 0;
    this.lookSmooth = new THREE.Vector2();

    this.initRenderer();
    this.initScene();
    this.initViewScene();
    this.initWorld();
    this.initEntities();
    this.initInput();
    this.initUI();

    this.hud.setPlaying(false);
    this.hud.showStart(true);
    this.hud.showPause(false);
    this.onResize();

    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  /* --------------------------------------------------------------- setup */

  initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(Math.max(1, window.innerWidth), Math.max(1, window.innerHeight));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = true;
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0f13);
    this.scene.fog = new THREE.FogExp2(0x0b1218, 0.0043);

    const aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(
      CFG.player.fov,
      aspect,
      0.08,
      1200
    );
    this.camera.rotation.order = 'YXZ';

    this.scene.add(new THREE.HemisphereLight(0x9dc4dd, 0x1a2126, 0.85));
    this.scene.add(new THREE.AmbientLight(0x2a3a46, 0.55));

    const sun = new THREE.DirectionalLight(0xffd9a8, 2.9);
    sun.position.set(-70, 105, 55);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const cam = sun.shadow.camera;
    cam.left = -150;
    cam.right = 150;
    cam.top = 150;
    cam.bottom = -150;
    cam.near = 1;
    cam.far = 340;
    sun.shadow.bias = -0.0007;
    sun.shadow.normalBias = 0.06;
    this.scene.add(sun);
    this.sun = sun;

    const rim = new THREE.DirectionalLight(0x5ef2ff, 0.55);
    rim.position.set(60, 40, -80);
    this.scene.add(rim);

    this.buildSky();

    // neutral environment for the metal on the sword / grapple
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.envMap = envRT.texture;
      this.scene.environment = this.envMap;
      this.scene.environmentIntensity = 0.3;
      pmrem.dispose();
    } catch (err) {
      console.warn('[vanaclash] environment map unavailable', err);
    }
  }

  buildSky() {
    const srgb = (hex) => new THREE.Color().setHex(hex, THREE.NoColorSpace);
    const uniforms = {
      topColor: { value: srgb(0x16283a) },
      midColor: { value: srgb(0x3a5f78) },
      horizonColor: { value: srgb(0xb0723c) },
      sunDir: { value: new THREE.Vector3(-0.55, 0.32, 0.42).normalize() },
    };

    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vWorld = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        varying vec3 vWorld;
        void main() {
          vec3 d = normalize(vWorld);
          float h = d.y;
          vec3 c = mix(horizonColor, midColor, smoothstep(-0.05, 0.3, h));
          c = mix(c, topColor, smoothstep(0.25, 0.95, h));
          float sun = pow(max(dot(d, sunDir), 0.0), 10.0);
          c += vec3(1.0, 0.6, 0.28) * sun * 0.5;
          float haze = pow(1.0 - clamp(abs(h), 0.0, 1.0), 6.0);
          c += vec3(0.12, 0.09, 0.05) * haze;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 20), mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);
  }

  initViewScene() {
    this.viewScene = new THREE.Scene();
    this.viewScene.environment = this.envMap;
    this.viewScene.environmentIntensity = 1.0;
    const aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
    this.viewCamera = new THREE.PerspectiveCamera(
      58,
      aspect,
      0.01,
      14
    );

    this.viewScene.add(new THREE.AmbientLight(0xcfe4ef, 1.15));
    const key = new THREE.DirectionalLight(0xfff0dd, 2.4);
    key.position.set(1.6, 2.2, 2.4);
    this.viewScene.add(key);
    const fill = new THREE.DirectionalLight(0x5ef2ff, 1.35);
    fill.position.set(-2.4, 0.4, -1.8);
    this.viewScene.add(fill);
    const rim = new THREE.DirectionalLight(0xff9a3c, 1.1);
    rim.position.set(-0.6, -1.2, 1.6);
    this.viewScene.add(rim);
  }

  initWorld() {
    this.world = new World(this.scene).build();

    this.audio = new AudioKit();
    this.effects = new Effects(this.scene);
    this.sentinels = new Sentinels(this.scene, this.world);

    this.player = new Player(this.world, {});
    this.player.yaw = this.world.spawnYaw;

    this.grapple = new Grapple(this.scene, this.world);
    this.player.grapple = this.grapple;

    this.sword = new Sword(this.viewScene);
    this.sword.onSlash = () => this.resolveSlash();

    this.wireEvents();
  }

  initEntities() {
    // nothing extra — kept for clarity / future systems
  }

  wireEvents() {
    const p = this.player;
    const audio = this.audio;
    const hud = () => this.hud;

    p.events.onJump = ({ kind, speed, chain }) => {
      audio.jump(0.75 + speed / 260);
      if (kind === 'dash') hud().toast('DASH JUMP', 'dash');
      else if (kind === 'slide') hud().toast('SLIDE JUMP', '');
      if (chain === 5) hud().toast('HOP CHAIN ×5', 'perfect');
    };

    p.events.onPerfectLand = ({ timed }) => {
      audio.perfect();
      if (timed) hud().toast('PERFECT', 'perfect');
    };

    p.events.onLand = ({ impact }) => {
      audio.land(impact);
      this.shake = Math.max(this.shake, impact * 0.22);
      if (impact > 6) {
        this.effects.burst(
          new THREE.Vector3(p.pos.x, p.pos.y + 0.08, p.pos.z),
          7,
          { color: 0x93a6b0, size: 1.7, life: 0.45, spread: 0.55, gravity: 3 }
        );
      }
    };

    p.events.onStumble = () => {
      hud().toast('MOMENTUM LOST', '');
    };

    p.events.onDash = ({ dir }) => {
      audio.dash();
      this.dashPunch = 1;
      this.shake = Math.max(this.shake, 0.5);

      // Kick the camera to the side you launched toward, so a left or right
      // dash reads instantly instead of feeling like another forward one.
      const rightX = Math.cos(p.yaw);
      const rightZ = -Math.sin(p.yaw);
      this.dashTilt = -(dir.x * rightX + dir.y * rightZ) * 0.08;

      // A short wake trails out behind you along the dash line.
      const bx = -dir.x;
      const bz = -dir.y;
      _v.set(p.pos.x + bx * 0.7, p.pos.y + p.eye * 0.55, p.pos.z + bz * 0.7);
      this.effects.burst(_v, 9, {
        color: 0x9ad8f0,
        size: 1.6,
        life: 0.28,
        spread: 0.3,
        gravity: 2.5,
        vel: { x: bx * 4.5, y: 0.5, z: bz * 4.5 },
      });

      hud().toast('DASH', 'dash');
    };

    p.events.onSlide = () => {
      audio.slideStart();
      audio.slideLoop(true);
      hud().toast('SLIDE', '');
    };

    p.events.onSlideEnd = () => {
      audio.slideLoop(false);
    };

    this.grapple.events.onFire = () => {
      audio.grappleFire();
    };
    this.grapple.events.onAttach = () => {
      audio.grappleAttach();
      this.shake = Math.max(this.shake, 0.25);
    };
    this.grapple.events.onRelease = () => {
      audio.grappleRelease();
    };
    this.grapple.events.onMiss = () => {
      audio.grappleRelease();
    };

    this.sentinels.events.onKill = (pos) => {
      this.effects.enemyDeath(pos);
      audio.kill();
      hud().toast('SENTINEL DOWN', 'kill');
      this.shake = Math.max(this.shake, 0.45);
    };

    this.sentinels.events.onHit = (pos) => {
      this.effects.sparks(pos, null);
    };
  }

  initInput() {
    this.input = new Input(this.canvas);
    this.input.onLockChange = (locked) => {
      if (locked) {
        if (this.state !== 'playing') this.resume();
      } else if (this.state === 'playing' && !this.input.fallback) {
        this.pause();
      }
    };

    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyR' && this.state !== 'menu') {
        this.respawn();
      }
      if (e.code === 'KeyM') {
        this.audio.setVolume(this.audio.volume > 0 ? 0 : 0.55);
      }
      if (e.code === 'KeyF') {
        this.toggleFullscreen();
      }
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        this.adjustMotion(e.code === 'BracketRight' ? 1 : -1);
      }
      if (e.code === 'Escape' && this.state === 'playing') {
        this.pause();
      }
    });

    window.addEventListener('blur', () => {
      if (this.state === 'playing') this.pause();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });
  }

  initUI() {
    this.hud = new HUD();

    const start = document.getElementById('startScreen');
    const pause = document.getElementById('pauseScreen');
    const enterBtn = document.getElementById('enterBtn');
    const resumeBtn = document.getElementById('resumeBtn');

    const startGame = (e) => {
      e?.stopPropagation?.();
      this.enter();
    };

    start?.addEventListener('click', startGame);
    enterBtn?.addEventListener('click', startGame);
    pause?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.enter();
    });
    resumeBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.enter();
    });

    window.addEventListener('resize', () => this.onResize());
  }

  /* --------------------------------------------------------------- state */

  enter() {
    this.audio.init();
    this.audio.resume();
    this.state = 'playing';
    this.hud.showStart(false);
    this.hud.showPause(false);
    this.hud.setPlaying(true);
    this.input.fallback = false;
    this.input.endFrame();
    this.input.requestLock();
    this.last = performance.now();
    this.acc = 0;

    setTimeout(() => {
      if (this.state === 'playing' && !this.input.locked) {
        this.hud.toast('POINTER LOCK OFF · DRAG TO LOOK', '');
      }
    }, 1400);

    if (!this.introShown) {
      this.introShown = true;
      const hints = [
        ['HOLD SPACE TO AUTO-HOP', 'perfect'],
        ['SHIFT · DASH', 'dash'],
        ['CTRL / C · SLIDE', ''],
        ['RMB · GRAPPLE', 'dash'],
        ['LMB · SWORD', ''],
      ];
      hints.forEach(([text, cls], i) => {
        setTimeout(() => this.hud.toast(text, cls), 900 + i * 1500);
      });
    }
  }

  resume() {
    this.state = 'playing';
    this.hud.showPause(false);
    this.hud.showStart(false);
    this.hud.setPlaying(true);
    this.input.endFrame();
    this.input.requestLock();
    this.last = performance.now();
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.hud.showPause(true);
    this.hud.updateStats(this.player, this.sentinels);
    this.audio.slideLoop(false);
    this.input.exitLock();
    this.input.dragLook = false;
  }

  respawn() {
    this.player.reset();
    this.hud.snapSpeed(0);
    this.dashTilt = 0;
    this.dashPunch = 0;
    this.sentinels.reset();
    this.grapple.release();
    this.sword.reset();
    this.audio.slideLoop(false);
    this.hud.toast('RESPAWN', 'dash');
  }

  adjustMotion(dir) {
    const m = CFG.motion;
    const next = Math.round((m.scale + dir * m.step) * 100) / 100;
    m.scale = Math.min(m.max, Math.max(m.min, next));
  }

  toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewCamera.aspect = w / h;
    this.viewCamera.updateProjectionMatrix();
  }

  /* ------------------------------------------------------------------ loop */

  frame() {
    requestAnimationFrame(this.frame);

    const now = performance.now();
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (!Number.isFinite(dt) || dt <= 0) dt = 0.016;
    if (dt > 0.1) dt = 0.1;
    this.time += dt;

    // adaptive resolution: if we are consistently slow, drop the pixel ratio
    this.perfAcc = (this.perfAcc || 0) + dt;
    this.perfFrames = (this.perfFrames || 0) + 1;
    if (this.perfAcc > 2.5) {
      const fps = this.perfFrames / this.perfAcc;
      if (fps < 42 && this.pixelRatio > 1.0 && this.state === 'playing') {
        this.pixelRatio = Math.max(1, this.pixelRatio - 0.5);
        this.renderer.setPixelRatio(this.pixelRatio);
        this.onResize();
      }
      this.perfAcc = 0;
      this.perfFrames = 0;
    }

    if (this.state === 'playing') {
      this.applyLook(dt);

      this.acc += dt;
      let steps = 0;
      while (this.acc >= FIXED && steps < 10) {
        this.player.update(FIXED, this.input, steps === 0);
        this.acc -= FIXED;
        steps++;
      }
      if (steps > 0) this.input.endFrame();
      else this.input.takeLook();

      this.updateLive(dt);
    } else if (this.state === 'menu') {
      this.updateIdle(dt);
      this.input.endFrame();
    } else {
      // paused: hold the frame, keep the render loop alive for resizing
      this.input.endFrame();
    }

    this.renderFrame();
  }

  applyLook(dt) {
    const look = this.input.takeLook();
    if (look.x === 0 && look.y === 0) return;

    const sens = CFG.player.sensitivity;
    const p = this.player;
    p.yaw -= look.x * sens;
    p.pitch -= look.y * sens;
    p.pitch = clamp(p.pitch, -1.52, 1.52);
    if (p.yaw > Math.PI) p.yaw -= Math.PI * 2;
    if (p.yaw < -Math.PI) p.yaw += Math.PI * 2;

    // keep a copy for the sword sway
    this.lookSmooth.set(
      damp(this.lookSmooth.x, look.x, 14, dt),
      damp(this.lookSmooth.y, look.y, 14, dt)
    );
  }

  updateLive(dt) {
    const p = this.player;
    const input = this.input;

    // ---- grapple targeting + input
    const eye = p.getEyePosition(_v);
    const fwd = p.getForward(_fwd);
    if (!this.grapple.active) this.grapple.probe(eye, fwd);

    // is the sword pointed at something it could cut?
    this.aiming = !!this.sentinels.pick(eye, fwd, 26, 0.9, this.world);

    if (input.mousePressed(2)) {
      const hand = p.getEyePosition(_v2);
      hand.x += Math.cos(p.yaw) * -0.3;
      hand.z += Math.sin(p.yaw) * 0.3;
      hand.y -= 0.3;
      this.grapple.fire(eye, fwd, hand);
    }
    if (input.mouseReleased(2) && this.grapple.active) {
      this.grapple.release();
    }

    // ---- sword
    if (input.mousePressed(0)) {
      if (this.sword.swing()) {
        this.audio.swing();
        this.shake = Math.max(this.shake, 0.18);
        this.dashPunch = Math.max(this.dashPunch, 0.35);
      }
    }

    this.grapple.update(dt, p);
    this.sword.update(dt, p, this.lookSmooth, true);

    // ---- world
    this.sentinels.update(dt, p.pos, this.time);
    this.world.update(dt, this.time);
    this.effects.update(dt, p.pos);

    this.updateCamera(dt);
    this.hud.update(dt, {
      player: p,
      sword: this.sword,
      grapple: this.grapple,
      sentinels: this.sentinels,
      aiming: this.aiming,
    });
  }

  updateCamera(dt) {
    const p = this.player;
    const cam = this.camera;

    const speed01 = clamp((p.speed - CFG.player.base) / 145, 0, 1);
    this.dashPunch = damp(this.dashPunch, 0, 5, dt);
    this.dashTilt = damp(this.dashTilt, 0, 6, dt);
    this.shake = damp(this.shake, 0, 7, dt);

    const fovTarget =
      CFG.player.fov + speed01 * 19 + (p.dashTimer > 0 ? 7 : 0) + this.dashPunch * 4;
    cam.fov = damp(cam.fov, fovTarget, 9, dt);
    cam.updateProjectionMatrix();

    const viewFov = 58 + speed01 * 7 + this.dashPunch * 3;
    this.viewCamera.fov = damp(this.viewCamera.fov, viewFov, 9, dt);
    this.viewCamera.updateProjectionMatrix();

    const eye = p.getEyePosition(_v);

    // head bob
    const grounded = p.grounded && !p.sliding;
    const speedFactor = clamp(p.speed / 90, 0, 1);
    const bobY = grounded ? Math.sin(p.bobPhase * 2) * 0.036 * speedFactor : 0;
    const bobX = grounded ? Math.cos(p.bobPhase) * 0.026 * speedFactor : 0;

    // lateral roll from strafing
    const rightX = Math.cos(p.yaw);
    const rightZ = -Math.sin(p.yaw);
    const lateral = p.vel.x * rightX + p.vel.z * rightZ;
    const rollTarget = clamp(-lateral * 0.0009, -0.06, 0.06) + (p.sliding ? -0.055 : 0);
    this.roll = damp(this.roll || 0, rollTarget, 7, dt);

    // strafe offset in view space
    const strafeX = bobX * 0.5;

    const shakeAmt = this.shake * 0.05;
    const shakeX = (Math.random() - 0.5) * shakeAmt;
    const shakeY = (Math.random() - 0.5) * shakeAmt;

    cam.position.set(
      eye.x + rightX * strafeX + shakeX,
      eye.y + bobY - p.landImpulse * 0.18 + shakeY,
      eye.z + rightZ * strafeX + shakeX
    );
    cam.rotation.set(
      p.pitch + shakeY * 0.5,
      p.yaw,
      this.roll + this.dashTilt + shakeX * 0.4,
      'YXZ'
    );

    // viewmodel sway feels better with a touch of counter-rotation
    this.sword.group.rotation.y += this.roll * 0.35;

    this.sky.position.copy(cam.position);
  }

  updateIdle(dt) {
    // slow orbit of the plaza behind the title screen
    const t = this.time * 0.055;
    const radius = 52;
    const cam = this.camera;
    cam.position.set(
      Math.cos(t) * radius,
      17 + Math.sin(t * 0.7) * 3.5,
      Math.sin(t) * radius
    );
    cam.lookAt(0, 12, 0);
    cam.fov = 78;
    cam.updateProjectionMatrix();

    this.sentinels.update(dt, cam.position, this.time);
    this.world.update(dt, this.time);
    this.effects.update(dt, cam.position);
    this.sky.position.copy(cam.position);
    this.grapple.update(dt, this.player);
  }

  resolveSlash() {
    const p = this.player;
    const eye = p.getEyePosition(_v);
    const fwd = p.getForward(_fwd);

    const hit = this.sentinels.pick(
      eye,
      fwd,
      CFG.sword.range + 1.1,
      Math.cos(CFG.sword.arc),
      this.world
    );

    if (hit) {
      const killed = this.sentinels.damage(hit.sentinel, CFG.sword.damage, fwd);
      this.effects.sparks(hit.point, {
        x: -fwd.x * 0.4,
        y: -fwd.y * 0.4 + 0.3,
        z: -fwd.z * 0.4,
      });
      this.audio.hit();
      this.hud.hitMarker();
      this.shake = Math.max(this.shake, killed ? 0.8 : 0.5);
      return;
    }

    // clang off the architecture
    const wall = this.world.raycast(eye, fwd, CFG.sword.range);
    if (wall) {
      this.effects.sparks(wall.point, wall.normal);
      this.audio.hit();
      this.shake = Math.max(this.shake, 0.22);
    }
  }

  renderFrame() {
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);

    if (this.state !== 'menu') {
      this.renderer.clearDepth();
      this.renderer.render(this.viewScene, this.viewCamera);
    }
  }
}
