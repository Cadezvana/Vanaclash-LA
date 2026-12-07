import './style.css';
import { Game } from './Game.js';

function boot() {
  const canvas = document.getElementById('scene');
  if (!canvas) return;

  try {
    const game = new Game(canvas);
    window.__vanaclash = game;
  } catch (err) {
    console.error('[vanaclash] failed to start', err);
    const hint = document.getElementById('startHint');
    if (hint) {
      hint.textContent = 'webgl unavailable — try a different browser';
      hint.style.color = '#ff5f5f';
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
