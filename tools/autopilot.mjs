// Headless play test: drives the marble through every course with the real
// physics (web/js/physics.js) along a breadth-first path, and reports whether
// it reaches the goal within the time limit.
//
//   go run ./cmd/mad-marbles -port 18080 &   (or any running server)
//   node tools/autopilot.mjs [http://127.0.0.1:18080] [difficulty]

import { Terrain, K } from '../web/js/level.js';
import { Marble, PHYS, makeEnemy, collideMarbles } from '../web/js/physics.js';

const base = process.argv[2] || 'http://127.0.0.1:18080';
const diffId = process.argv[3] || 'normal';
const cfg = await (await fetch(base + '/api/config')).json();
const diff = cfg.difficulties.find((d) => d.id === diffId);
const { levels } = await (await fetch(base + '/api/levels')).json();

const walk = (k) => k !== K.VOID && k !== K.ACID && k !== K.RAIL && k !== K.PILLAR;

function path(T, L) {
  const sx = Math.floor(L.start[0]), sy = Math.floor(L.start[1]);
  const key = (x, y) => y * T.w + x;
  const prev = new Map([[key(sx, sy), -1]]);
  const dist = new Map([[key(sx, sy), 0]]);
  const q = [[sx, sy, 0]];
  let goal = null;
  // cells next to void or hazards cost more, so the path keeps to the middle
  const risk = (x, y) => {
    let r = 0;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) if (!walk(T.kind(x + ox, y + oy))) r += (ox && oy) ? 1 : 2.5;
    return r;
  };
  const edge = (x, y, d) => {
    const h = T.corners(x, y);
    return [[h[1], h[2]], [h[3], h[2]], [h[0], h[3]], [h[0], h[1]]][d];
  };
  while (q.length) {
    q.sort((a, b) => a[2] - b[2]);
    const [x, y, cd] = q.shift();
    if (cd > dist.get(key(x, y))) continue;
    if (T.kind(x, y) === K.GOAL) { goal = [x, y]; break; }
    for (let d = 0; d < 4; d++) {
      const dx = [1, 0, -1, 0][d], dy = [0, 1, 0, -1][d];
      const [a0, a1] = edge(x, y, d);
      for (let j = 1; j <= 4; j++) {
        const nx = x + dx * j, ny = y + dy * j;
        const k = T.kind(nx, ny);
        if (!walk(k)) { if (j === 1 && k !== K.VOID) break; continue; }
        const [b0, b1] = edge(nx, ny, (d + 2) % 4);
        const rise = Math.max(b0 - a0, b1 - a1) + (j > 1 ? 0.3 : 0);
        const fall = Math.max(a0 - b0, a1 - b1);
        const nd = cd + j + risk(nx, ny);
        if (rise <= 0.2 && fall <= diff.maxFall && nd < (dist.get(key(nx, ny)) ?? Infinity)) { dist.set(key(nx, ny), nd); prev.set(key(nx, ny), key(x, y)); q.push([nx, ny, nd]); }
        break;
      }
    }
  }
  if (!goal) return null;
  const out = [];
  let k = key(goal[0], goal[1]);
  while (k !== -1) { out.push([(k % T.w) + 0.5, Math.floor(k / T.w) + 0.5]); k = prev.get(k); }
  return out.reverse();
}

let fails = 0;
const only = process.env.LEVEL ? Number(process.env.LEVEL) : 0;
for (const s of levels) {
  if (only && s.id !== only) continue;
  const L = await (await fetch(`${base}/api/levels/${s.id}`)).json();
  const T = new Terrain(L);
  const p = path(T, L);
  const m = new Marble(L.start[0], L.start[1], T.height(L.start[0], L.start[1]));
  const enemies = L.enemies.filter((e) => e.minDifficulty <= diff.index).map((e) => makeEnemy(e, T, diff.enemySpeed));
  const limit = L.timeLimit * diff.timeScale;
  let t = 0, i = 0, lost = 0, result = 'timeout';
  let resp = [L.start[0], L.start[1]];
  while (t < limit * 3) {
    t += PHYS.DT;
    // aim at a point a few cells ahead on the path
    // progress: the closest path point in a window ahead
    let bi = i, bd = Infinity;
    for (let j = i; j < Math.min(p.length, i + 6); j++) {
      const d = Math.hypot(p[j][0] - m.x, p[j][1] - m.y);
      if (d < bd) { bd = d; bi = j; }
    }
    i = bi;
    if (process.env.TRACE && Math.round(t * 240) % 240 === 0) console.log(t.toFixed(1), i, p.length, m.x.toFixed(2), m.y.toFixed(2), m.z.toFixed(2), m.vx.toFixed(2), m.vy.toFixed(2), m.grounded, p[i + 1]);
    const tgt = p[Math.min(p.length - 1, i + 1)];
    let dx = tgt[0] - m.x, dy = tgt[1] - m.y;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    // velocity tracking: aim for a cruise speed along the path; faster
    // before jumps (gap ahead) so the marble clears them
    // a jump (gap in the path) or a spring within the next cells: take a run-up
    let jump = false;
    for (let j = i; j < Math.min(p.length - 1, i + 8); j++) {
      if (Math.hypot(p[j + 1][0] - p[j][0], p[j + 1][1] - p[j][1]) > 1.5 || T.kind(Math.floor(p[j][0]), Math.floor(p[j][1])) === K.SPRING) jump = true;
    }
    const hz = (q) => { let r = 0; for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) { const k = T.kind(Math.floor(q[0]) + ox, Math.floor(q[1]) + oy); if (k === K.ACID || k === K.VOID) r++; } return r; };
    // slow down before a turn in the path
    let turn = false;
    for (let j = i; j < Math.min(p.length - 2, i + 3); j++) {
      const ax = p[j + 1][0] - p[j][0], ay = p[j + 1][1] - p[j][1], bx = p[j + 2][0] - p[j + 1][0], by = p[j + 2][1] - p[j + 1][1];
      if (ax * by - ay * bx !== 0) turn = true;
    }
    const cruise = jump ? 7 : turn ? 2 : hz(tgt) > 2 ? 2.4 : 3.6;
    let ix = (dx * cruise - m.vx) * 0.8, iy = (dy * cruise - m.vy) * 0.8;
    const il = Math.hypot(ix, iy);
    if (il > 1) { ix /= il; iy /= il; }
    const along = m.vx * dx + m.vy * dy;
    const brake = along > cruise + 2.5 && T.kind(Math.floor(m.x), Math.floor(m.y)) !== K.SPRING;
    let fx = 0, fy = 0;
    for (const e of enemies) {
      e.update(T, PHYS.DT, m);
      if (e.type === 'vacuum') { const f = e.force(m); if (f) { fx += f[0]; fy += f[1]; } }
      if (e.type === 'steelie' && e.alive) collideMarbles(m, e.marble);
    }
    const r = m.step(T, PHYS.DT, { x: ix, y: iy, brake }, { control: diff.control, guardRails: diff.guardRails, maxFall: diff.maxFall, extraForce: [fx, fy] }, null);
    if (r) {
      if (process.env.TRACE) console.log('LOST', r, m.x.toFixed(2), m.y.toFixed(2), m.z.toFixed(2), 'peak', m.peak.toFixed(2), 'cell', T.kind(Math.floor(m.x), Math.floor(m.y)), 'path', p[i], p[i + 1], p[i + 2]);
      lost++;
      if (lost > 15) { result = 'lost:' + r; break; }
      // respawn at last passed checkpoint
      for (const c of L.checkpoints) if (p.findIndex((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 0.8) <= i && p.findIndex((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 0.8) >= 0) resp = c;
      m.reset(resp[0], resp[1], T.height(resp[0], resp[1]));
      i = p.findIndex((q) => Math.hypot(q[0] - resp[0], q[1] - resp[1]) < 0.8);
      if (i < 0) i = 0;
      t += diff.respawnPenalty;
      continue;
    }
    if (m.grounded && m.kind === K.GOAL) { result = 'goal'; break; }
  }
  const ok = result === 'goal' && t <= limit;
  if (!ok) fails++;
  console.log(`${String(s.id).padStart(2)} ${s.name.padEnd(18)} ${result.padEnd(14)} t=${t.toFixed(1).padStart(5)}s limit=${limit.toFixed(0).padStart(3)}s lost=${lost} ${ok ? 'OK' : 'FAIL'}`);
}
process.exit(fails ? 1 : 0);
