// Input: keyboard (remappable), gamepads (analog), touch (virtual stick,
// drag "trackball" or device tilt) and mouse. Produces one analog vector in
// screen space (x right, y down) plus actions.

import { clamp } from './util.js';
import * as settings from './settings.js';

const down = new Set(); // pressed KeyboardEvent.codes
const listeners = new Set();
let capture = null;
let touchVec = { x: 0, y: 0, active: false };
let tiltVec = { x: 0, y: 0, base: null };
let brakeTouch = false;
let mouseVec = { x: 0, y: 0, t: 0 };
let padPrev = {};
let lastDevice = 'keyboard';

export function emit(action, src) {
  for (const f of listeners) f(action, src);
}
export function onAction(f) { listeners.add(f); return () => listeners.delete(f); }
export function device() { return lastDevice; }

/** The next key press is handed to f (used by the key binder). */
export function captureKey(f) { capture = f; }

function actionsFor(code) {
  const keys = settings.get().keys;
  const out = [];
  for (const [a, codes] of Object.entries(keys)) if (codes.includes(code)) out.push(a);
  return out;
}

function isDown(action) {
  const codes = settings.get().keys[action] || [];
  return codes.some((c) => c && down.has(c));
}

export function init() {
  addEventListener('keydown', (e) => {
    lastDevice = 'keyboard';
    if (capture) {
      e.preventDefault();
      const f = capture;
      capture = null;
      f(e.code);
      return;
    }
    const target = e.target;
    const typing = target && (target.tagName === 'INPUT' && target.type === 'text');
    if (typing) {
      if (e.code === 'Enter') emit('confirm', 'key');
      if (e.code === 'Escape') emit('back', 'key');
      return;
    }
    if (down.has(e.code)) return; // auto-repeat
    down.add(e.code);
    const acts = actionsFor(e.code);
    for (const a of acts) emit(a, 'key');
    // menu navigation: arrows always work, plus the mapped movement keys
    if (e.code === 'ArrowUp' || acts.includes('up')) emit('navUp', 'key');
    if (e.code === 'ArrowDown' || acts.includes('down')) emit('navDown', 'key');
    if (e.code === 'ArrowLeft' || acts.includes('left')) emit('navLeft', 'key');
    if (e.code === 'ArrowRight' || acts.includes('right')) emit('navRight', 'key');
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') emit('confirm', 'key');
    if ((e.code === 'Escape' || e.code === 'Backspace') && !acts.includes('pause')) emit('back', 'key');
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'NumpadEnter'].includes(e.code) || acts.length) e.preventDefault();
  });
  addEventListener('keyup', (e) => { down.delete(e.code); });
  addEventListener('blur', () => { down.clear(); touchVec.active = false; brakeTouch = false; });

  // virtual stick (left half of the screen) and drag trackball
  const stick = document.getElementById('stick');
  const knob = document.getElementById('stick-knob');
  let pid = null, ox = 0, oy = 0, lx = 0, ly = 0;
  const game = document.getElementById('game');
  game.addEventListener('pointerdown', (e) => {
    lastDevice = e.pointerType === 'mouse' ? 'mouse' : 'touch';
    if (pid !== null) return;
    pid = e.pointerId;
    ox = lx = e.clientX; oy = ly = e.clientY;
    touchVec = { x: 0, y: 0, active: true };
    if (e.pointerType !== 'mouse' && settings.get().touchMode === 'stick') {
      stick.style.left = `${e.clientX - stick.offsetWidth / 2}px`;
      stick.style.top = `${e.clientY - stick.offsetHeight / 2}px`;
      stick.style.bottom = 'auto';
      stick.classList.add('active');
    }
    game.setPointerCapture(e.pointerId);
  });
  game.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pid) return;
    const s = settings.get();
    if (e.pointerType === 'mouse' || s.touchMode === 'drag') {
      // trackball: velocity of the drag
      const dx = e.clientX - lx, dy = e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      const k = 0.06 * s.sensitivity;
      mouseVec.x = clamp(mouseVec.x * 0.5 + dx * k, -1, 1);
      mouseVec.y = clamp(mouseVec.y * 0.5 + dy * k, -1, 1);
      mouseVec.t = performance.now();
      return;
    }
    const R = stick.offsetWidth / 2 || 60;
    let dx = (e.clientX - ox) / R, dy = (e.clientY - oy) / R;
    const l = Math.hypot(dx, dy);
    if (l > 1) { dx /= l; dy /= l; }
    touchVec.x = dx; touchVec.y = dy;
    knob.style.transform = `translate(${dx * R * 0.7}px, ${dy * R * 0.7}px)`;
  });
  const end = (e) => {
    if (e.pointerId !== pid) return;
    pid = null;
    touchVec = { x: 0, y: 0, active: false };
    stick.classList.remove('active');
    knob.style.transform = '';
  };
  game.addEventListener('pointerup', end);
  game.addEventListener('pointercancel', end);

  const brake = document.getElementById('touch-brake');
  brake.addEventListener('pointerdown', (e) => { e.preventDefault(); brakeTouch = true; brake.classList.add('down'); });
  const bEnd = () => { brakeTouch = false; brake.classList.remove('down'); };
  brake.addEventListener('pointerup', bEnd);
  brake.addEventListener('pointercancel', bEnd);
  brake.addEventListener('pointerleave', bEnd);

  addEventListener('deviceorientation', (e) => {
    if (settings.get().touchMode !== 'tilt' || e.beta === null) return;
    // portrait vs landscape
    const angle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    let x = e.gamma, y = e.beta;
    if (angle === 90) { x = e.beta; y = -e.gamma; }
    else if (angle === -90 || angle === 270) { x = -e.beta; y = e.gamma; }
    if (!tiltVec.base) tiltVec.base = { x, y };
    tiltVec.x = clamp((x - tiltVec.base.x) / 18, -1, 1);
    tiltVec.y = clamp((y - tiltVec.base.y) / 18, -1, 1);
  });
}

/** Asks for motion permission (iOS) and recalibrates the neutral tilt. */
export async function enableTilt() {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') return false;
    }
  } catch (e) { return false; }
  tiltVec.base = null;
  return true;
}
export function recalibrateTilt() { tiltVec.base = null; }

/** Polls gamepads; emits actions on button presses. Call once per frame. */
export function pollPads() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const s = settings.get();
  let ax = 0, ay = 0, brake = false;
  for (const p of pads) {
    if (!p) continue;
    const prev = padPrev[p.index] || {};
    const now = {};
    const b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
    const map = { confirm: 0, back: 1, brake2: 2, brake: 7, pause: 9, select: 8, navUp: 12, navDown: 13, navLeft: 14, navRight: 15, zoomOut: 4, zoomIn: 5 };
    for (const [k, i] of Object.entries(map)) {
      now[k] = b(i);
      if (now[k] && !prev[k]) {
        lastDevice = 'gamepad';
        if (k === 'brake2' || k === 'brake') continue;
        emit(k === 'select' ? 'pause' : k, 'pad');
      }
    }
    // left stick as navigation too (edge triggered)
    const lx = p.axes[0] || 0, ly = p.axes[1] || 0;
    now.sUp = ly < -0.6; now.sDown = ly > 0.6; now.sLeft = lx < -0.6; now.sRight = lx > 0.6;
    if (now.sUp && !prev.sUp) emit('navUp', 'pad');
    if (now.sDown && !prev.sDown) emit('navDown', 'pad');
    if (now.sLeft && !prev.sLeft) emit('navLeft', 'pad');
    if (now.sRight && !prev.sRight) emit('navRight', 'pad');
    padPrev[p.index] = now;
    const l = Math.hypot(lx, ly);
    if (l > s.deadzone) {
      const k = (Math.min(1, l) - s.deadzone) / (1 - s.deadzone) / l;
      ax += lx * k; ay += ly * k;
      lastDevice = 'gamepad';
    }
    if (b(12)) ay -= 1;
    if (b(13)) ay += 1;
    if (b(14)) ax -= 1;
    if (b(15)) ax += 1;
    if (b(2) || b(7) || (p.buttons[6] && p.buttons[6].value > 0.3)) brake = true;
  }
  return { x: ax, y: ay, brake };
}

/**
 * The control vector in world space for the marble, {x, y, brake}.
 * Screen "up" maps to the world direction that goes up the screen.
 */
export function control(pad) {
  const s = settings.get();
  let x = 0, y = 0;
  if (isDown('left')) x -= 1;
  if (isDown('right')) x += 1;
  if (isDown('up')) y -= 1;
  if (isDown('down')) y += 1;
  let iso = s.controlMode === 'iso';
  if (pad) { x += pad.x; y += pad.y; }
  if (touchVec.active && s.touchMode === 'stick') { x += touchVec.x; y += touchVec.y; iso = false; }
  if (s.touchMode === 'tilt' && tiltVec.base) { x += tiltVec.x; y += tiltVec.y; iso = false; }
  if (performance.now() - mouseVec.t < 120) { x += mouseVec.x; y += mouseVec.y; iso = false; }
  else { mouseVec.x *= 0.8; mouseVec.y *= 0.8; }
  x *= s.sensitivity; y *= s.sensitivity;
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  let wx, wy;
  if (iso) {
    // keys follow the grid: up = −y (up-right on screen), right = +x
    wx = x; wy = y;
    if (Math.abs(x) > 0 && Math.abs(y) > 0) { wx *= Math.SQRT1_2; wy *= Math.SQRT1_2; }
  } else {
    // screen right = (+x, −y)/√2, screen down = (+x, +y)/√2
    wx = (x + y) * Math.SQRT1_2;
    wy = (y - x) * Math.SQRT1_2;
  }
  return { x: wx, y: wy, brake: isDown('brake') || brakeTouch || !!(pad && pad.brake) };
}

export function anyHeld() {
  return down.size > 0 || touchVec.active;
}
