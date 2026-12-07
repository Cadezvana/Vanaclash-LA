import { CFG } from '../config.js';
import { clamp } from '../core/math.js';
import { Speedometer } from './Speedometer.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.el = {
      speedNum: $('speedNum'),
      speedBar: $('speedBar'),
      speedState: $('speedState'),
      speedTag: $('speedTag'),
      hopChain: $('hopChain'),
      kpiSentinels: $('kpiSentinels'),
      kpiTop: $('kpiTop'),
      crosshair: $('crosshair'),
      chGrapple: $('chGrapple'),
      chHit: $('chHit'),
      abDash: $('abDash'),
      abSlide: $('abSlide'),
      abGrapple: $('abGrapple'),
      abSword: $('abSword'),
      grappleVal: $('grappleVal'),
      toasts: $('toasts'),
      lines: $('fx-lines'),
      flash: $('fx-flash'),
      start: $('startScreen'),
      pause: $('pauseScreen'),
      statTop: $('statTop'),
      statHops: $('statHops'),
      statPerfect: $('statPerfect'),
      statKills: $('statKills'),
      ui: $('ui'),
      hint: $('startHint'),
    };

    this.acc = 0;
    this.speedometer = new Speedometer();
    this.hitTimer = 0;
    this.lastState = '';
    this.flashTimer = 0;
    this.chainNode = this.el.hopChain.querySelector('b');
  }

  /* --------------------------------------------------------------- toasts */

  toast(text, kind = '') {
    const div = document.createElement('div');
    div.className = `toast ${kind}`;
    div.textContent = text;
    this.el.toasts.appendChild(div);
    setTimeout(() => div.remove(), 1000);
    if (this.el.toasts.childElementCount > 4) {
      this.el.toasts.firstElementChild?.remove();
    }
  }

  /** Snap the readout (respawn) so it does not glide down from the old value. */
  snapSpeed(value) {
    this.speedometer.snap(value);
  }

  hitMarker() {
    this.hitTimer = 0.16;
    this.el.chHit.classList.add('on');
  }

  damageFlash() {
    this.flashTimer = 0.35;
  }

  /* ---------------------------------------------------------------- state */

  setPlaying(playing) {
    this.el.ui.classList.toggle('hidden', !playing);
  }

  showStart(show) {
    this.el.start.classList.toggle('hidden', !show);
  }

  showPause(show) {
    this.el.pause.classList.toggle('hidden', !show);
  }

  updateStats(player, sentinels) {
    this.el.statTop.textContent = player.stats.top.toFixed(1);
    this.el.statHops.textContent = player.stats.hops;
    this.el.statPerfect.textContent = player.stats.perfect;
    this.el.statKills.textContent = sentinels.killed;
  }

  /* ---------------------------------------------------------------- frame */

  update(dt, ctx) {
    const { player, sword, grapple, sentinels, aiming } = ctx;

    this.hitTimer = Math.max(0, this.hitTimer - dt);
    if (this.hitTimer <= 0) this.el.chHit.classList.remove('on');

    this.flashTimer = Math.max(0, this.flashTimer - dt);
    this.el.flash.style.opacity = String(this.flashTimer * 1.6);

    // ---- speedometer -------------------------------------------------
    // Continuous acceleration (walking up to 35, easing into a slide) is
    // followed exactly, so the readout still reaches each speed at the same
    // moment the controller does. Only genuine teleports — a dash pinning you
    // to 105 in one tick, a dash jump resetting to 81, a hard landing — get
    // swept across, so the digits count through them instead of snapping.
    const speed = this.speedometer.update(dt, player.speed);

    this.el.speedNum.textContent = speed.toFixed(1);
    this.el.speedNum.classList.toggle('fast', speed > 58);
    this.el.speedNum.classList.toggle('insane', speed > 112);
    this.el.speedBar.style.width = `${clamp((speed / 170) * 100, 0, 100)}%`;

    // speed lines ramp with real velocity
    const ratio = player.speedRatio;
    this.el.lines.style.opacity = String(clamp((ratio - 0.15) * 0.9, 0, 0.75));

    // crosshair is cheap and wants every frame of responsiveness
    const hasTarget = !!grapple.probeHit;
    this.el.crosshair.classList.toggle('targeting', !!aiming);
    this.el.chGrapple.classList.toggle('valid', hasTarget && !grapple.attached && !grapple.active);
    this.el.chGrapple.classList.toggle('attached', grapple.attached);

    this.acc += dt;
    if (this.acc < 0.045) return;
    this.acc = 0;

    let state = 'IDLE';
    let tag = 'GROUNDED';
    if (grapple.attached) {
      state = 'GRAPPLE';
      tag = 'TETHERED';
    } else if (player.sliding) {
      state = 'SLIDE';
      tag = `SLIDE · ${Math.round(player.slideTime * 10) / 10}s`;
    } else if (player.dashTimer > 0) {
      state = 'DASH';
      tag = 'BURST';
    } else if (!player.grounded) {
      state = 'AIR';
      tag = player.chain > 1 ? 'CHAINING' : 'AIRBORNE';
    } else if (speed > 60) {
      state = 'MOMENTUM';
      tag = 'CARRYING';
    } else if (speed > 38) {
      state = 'MOMENTUM';
      tag = 'GROUNDED';
    } else if (speed > 2) {
      state = 'RUN';
      tag = 'GROUNDED';
    }

    if (state !== this.lastState) {
      this.el.speedState.textContent = state;
      this.el.speedState.className =
        state === 'DASH' ? 'hot' : state === 'SLIDE' ? 'slide' : '';
      this.lastState = state;
    }
    this.el.speedTag.textContent = tag;

    this.el.chainNode.textContent = String(player.chain);
    this.el.hopChain.classList.toggle('on', player.chain > 1);

    this.el.kpiTop.textContent = player.stats.top.toFixed(1);
    this.el.kpiSentinels.textContent = `${sentinels.aliveCount}/${sentinels.total}`;

    // ---- abilities
    const dashCd = player.dashCooldown / CFG.dash.cooldown;
    this.el.abDash.classList.toggle('active', player.dashTimer > 0);
    this.el.abDash.classList.toggle('cooling', dashCd > 0.02);
    this.el.abDash.querySelector('i').style.transform = `scaleX(${clamp(1 - dashCd, 0, 1)})`;
    this.el.abDash.querySelector('.ab-val').textContent =
      dashCd > 0.02 ? `${player.dashCooldown.toFixed(1)}s` : CFG.dash.speed.toFixed(1);

    const slideCd = player.slideCooldown / CFG.slide.cooldown;
    this.el.abSlide.classList.toggle('active', player.sliding);
    this.el.abSlide.classList.toggle('cooling', slideCd > 0.02);
    this.el.abSlide.querySelector('i').style.transform = `scaleX(${clamp(1 - slideCd, 0, 1)})`;
    this.el.abSlide.querySelector('.ab-val').textContent = player.sliding
      ? player.speed.toFixed(1)
      : CFG.slide.speed.toFixed(1);

    const swordCd = sword.cooldown / CFG.sword.cooldown;
    this.el.abSword.classList.toggle('active', sword.swinging);
    this.el.abSword.classList.toggle('cooling', swordCd > 0.02);
    this.el.abSword.querySelector('i').style.transform = `scaleX(${clamp(1 - swordCd, 0, 1)})`;
    this.el.abSword.querySelector('.ab-val').textContent = sword.swinging ? 'SWING' : 'READY';

    this.el.abGrapple.classList.toggle('grappling', grapple.attached);
    this.el.abGrapple.classList.toggle('active', hasTarget && !grapple.active);
    const gfill = this.el.abGrapple.querySelector('i');
    gfill.style.transform = `scaleX(${grapple.attached ? 1 : grapple.active ? 0.5 : 1})`;

    let gval = 'READY';
    if (grapple.attached) gval = 'GRIP';
    else if (grapple.state === 'flying') gval = 'HOOK';
    else if (hasTarget) gval = `${Math.round(grapple.probeHit.distance)}u`;
    else gval = 'NO LINE';
    this.el.grappleVal.textContent = gval;
  }
}
