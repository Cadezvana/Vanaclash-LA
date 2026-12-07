/**
 * Keyboard / mouse state with per-frame press edges.
 * Works with pointer lock, and gracefully falls back to drag-to-look when
 * pointer lock is unavailable (e.g. inside a sandboxed iframe).
 */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.pressedKeys = new Set();
    this.releasedKeys = new Set();

    this.buttons = new Set();
    this.pressedButtons = new Set();
    this.releasedButtons = new Set();

    this.mouseDX = 0;
    this.mouseDY = 0;
    this.locked = false;
    this.dragLook = false;
    this.fallback = false;
    this.onLockChange = null;

    this._lastX = 0;
    this._lastY = 0;
    this._lockTimer = 0;

    this._bind();
  }

  _bind() {
    const prevent = new Set([
      'Space',
      'Tab',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ControlLeft',
      'ControlRight',
      'ShiftLeft',
      'ShiftRight',
    ]);

    window.addEventListener(
      'keydown',
      (e) => {
        if (prevent.has(e.code)) e.preventDefault();
        if (e.repeat) {
          this.keys.add(e.code);
          return;
        }
        this.keys.add(e.code);
        this.pressedKeys.add(e.code);
      },
      { passive: false }
    );

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      this.releasedKeys.add(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.buttons.clear();
    });

    window.addEventListener('mousedown', (e) => {
      this.buttons.add(e.button);
      this.pressedButtons.add(e.button);
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      if (!this.locked) this.dragLook = true;
    });

    window.addEventListener('mouseup', (e) => {
      this.buttons.delete(e.button);
      this.releasedButtons.add(e.button);
      if (this.buttons.size === 0) this.dragLook = false;
    });

    window.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (this.locked) {
        this.mouseDX += e.movementX || 0;
        this.mouseDY += e.movementY || 0;
        return;
      }
      if (this.dragLook || (this.buttons.size > 0 && !this.fallback)) {
        const dx = e.movementX !== undefined ? e.movementX : e.clientX - this._lastX;
        const dy = e.movementY !== undefined ? e.movementY : e.clientY - this._lastY;
        this.mouseDX += dx;
        this.mouseDY += dy;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
      }
    });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.locked) this.fallback = false;
      this.onLockChange?.(this.locked);
    });

    document.addEventListener('pointerlockerror', () => {
      this.fallback = true;
      this.locked = false;
      this.onLockChange?.(false);
    });

    // wheel should not scroll the page
    window.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  }

  requestLock() {
    if (this.locked) return;
    this.fallback = false;
    try {
      const p = this.canvas.requestPointerLock?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      this.fallback = true;
    }
    clearTimeout(this._lockTimer);
    this._lockTimer = setTimeout(() => {
      if (!this.locked) this.fallback = true;
    }, 500);
  }

  exitLock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  down(code) {
    return this.keys.has(code);
  }

  pressed(code) {
    return this.pressedKeys.has(code);
  }

  released(code) {
    return this.releasedKeys.has(code);
  }

  mouseDown(button = 0) {
    return this.buttons.has(button);
  }

  mousePressed(button = 0) {
    return this.pressedButtons.has(button);
  }

  mouseReleased(button = 0) {
    return this.releasedButtons.has(button);
  }

  /** Consume look deltas (radians handled by the caller). */
  takeLook() {
    const look = { x: this.mouseDX, y: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return look;
  }

  endFrame() {
    this.pressedKeys.clear();
    this.releasedKeys.clear();
    this.pressedButtons.clear();
    this.releasedButtons.clear();
  }
}
