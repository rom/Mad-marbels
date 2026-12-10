// Marble physics on the height map, and the moving hazards.
//
// Units: one cell = 1 length unit, seconds. z is the height of the marble's
// bottom (contact point). The simulation runs at a fixed 240 Hz.

import { K, CONVEYOR_DIR } from './level.js';

export const PHYS = {
  DT: 1 / 240,
  G: 30, // gravity
  R: 0.3, // marble radius
  ACCEL: 13, // input acceleration on normal floor
  AIR_ACCEL: 3,
  DAMP: 0.55, // rolling resistance on floor (1/s)
  DAMP_ICE: 0.06,
  DAMP_STICKY: 5,
  GRIP_ICE: 0.22,
  GRIP_STICKY: 0.75,
  BRAKE: 4.5,
  MAX_SPEED: 14,
  CONVEYOR: 8,
  SPRING: 9,
  WALL_BOUNCE: 0.45,
  STEP: 0.2, // a discontinuity higher than this is a wall
};

const tmp = { h: 0, gx: 0, gy: 0, kind: K.VOID };
const tmp2 = { h: 0, gx: 0, gy: 0, kind: K.VOID };

/** 3×3 rotation matrices (row major), used to render the rolling marble. */
export function rotIdentity() { return new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]); }

function rotApply(R, ax, ay, az, ang) {
  const c = Math.cos(ang), s = Math.sin(ang), t = 1 - c;
  const m = [
    t * ax * ax + c, t * ax * ay - s * az, t * ax * az + s * ay,
    t * ax * ay + s * az, t * ay * ay + c, t * ay * az - s * ax,
    t * ax * az - s * ay, t * ay * az + s * ax, t * az * az + c,
  ];
  const r = new Float64Array(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = m[i * 3] * R[j] + m[i * 3 + 1] * R[3 + j] + m[i * 3 + 2] * R[6 + j];
    }
  }
  R.set(r);
}

export class Marble {
  constructor(x, y, z, opts = {}) {
    this.r = opts.r || PHYS.R;
    this.mass = opts.mass || 1;
    this.reset(x, y, z);
  }

  reset(x, y, z) {
    this.x = x; this.y = y; this.z = z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.grounded = true;
    this.peak = z;
    this.kind = K.FLOOR;
    this.rot = rotIdentity();
    this.springCooldown = 0;
    this.squash = 0;
    this.airTime = 0;
  }

  speed() { return Math.hypot(this.vx, this.vy); }

  /**
   * Is the leading edge at (px, py) a wall for a marble at the current height?
   * Smooth continuations of the current surface are not walls; steps are.
   */
  wallAt(T, px, py, opts, dx = 0, dy = 0) {
    T.sample(px, py, tmp2);
    if (tmp2.h === -Infinity) return opts.guardRails && this.grounded && !this.landingAhead(T, px, py, dx, dy);
    if (opts.guardRails && tmp2.kind === K.ACID && this.grounded) return true;
    if (tmp2.h <= this.z + 0.1) return false;
    if (!this.grounded) return true;
    T.sample(this.x, this.y, tmp);
    const extrap = this.z + tmp.gx * (px - this.x) + tmp.gy * (py - this.y);
    return tmp2.h - extrap > PHYS.STEP;
  }

  /** Guard rails let the marble jump gaps: is there ground to land on ahead? */
  landingAhead(T, px, py, dx, dy) {
    if (!dx && !dy) return false;
    for (let d = 1; d <= 4; d++) {
      const h = T.height(px + dx * d, py + dy * d);
      if (h !== -Infinity) return h <= this.z + 0.1 && this.speed() > 3;
    }
    return false;
  }

  /**
   * Advances the marble by dt. input = {x, y, brake} in world space (|x,y| ≤ 1).
   * opts = {control, guardRails, maxFall}. ev(type, value) receives events.
   * Returns null or the reason the marble was lost: 'shatter', 'fall', 'acid'.
   */
  step(T, dt, input, opts, ev) {
    const s = T.sample(this.x, this.y, tmp);
    let ax = 0, ay = 0;
    this.kind = s.kind;
    if (this.springCooldown > 0) this.springCooldown -= dt;
    this.squash *= Math.exp(-dt * 10);

    if (this.grounded) {
      const n2 = 1 + s.gx * s.gx + s.gy * s.gy;
      ax = (-PHYS.G * s.gx) / n2;
      ay = (-PHYS.G * s.gy) / n2;
      let grip = 1, damp = PHYS.DAMP;
      if (s.kind === K.ICE) { grip = PHYS.GRIP_ICE; damp = PHYS.DAMP_ICE; }
      else if (s.kind === K.STICKY) { grip = PHYS.GRIP_STICKY; damp = PHYS.DAMP_STICKY; }
      const acc = PHYS.ACCEL * (opts.control || 1) * grip;
      ax += input.x * acc;
      ay += input.y * acc;
      if (input.brake) damp += s.kind === K.ICE ? 0.5 : PHYS.BRAKE;
      ax -= this.vx * damp;
      ay -= this.vy * damp;
      const cd = CONVEYOR_DIR[s.kind];
      if (cd) { ax += cd[0] * PHYS.CONVEYOR; ay += cd[1] * PHYS.CONVEYOR; }
    } else {
      ax = input.x * PHYS.AIR_ACCEL * (opts.control || 1);
      ay = input.y * PHYS.AIR_ACCEL * (opts.control || 1);
    }
    if (opts.extraForce) {
      ax += opts.extraForce[0];
      ay += opts.extraForce[1];
    }
    this.vx += ax * dt;
    this.vy += ay * dt;
    const sp = Math.hypot(this.vx, this.vy);
    if (sp > PHYS.MAX_SPEED) {
      this.vx *= PHYS.MAX_SPEED / sp;
      this.vy *= PHYS.MAX_SPEED / sp;
    }

    // horizontal motion, one axis at a time so walls are axis aligned
    const r = this.r;
    let nx = this.x + this.vx * dt;
    if (this.vx !== 0) {
      const sx = Math.sign(this.vx);
      if (this.wallAt(T, nx + sx * r, this.y, opts, sx, 0) || this.wallAt(T, nx + sx * r, this.y + r * 0.7, opts, sx, 0) || this.wallAt(T, nx + sx * r, this.y - r * 0.7, opts, sx, 0)) {
        const imp = Math.abs(this.vx);
        this.vx = -this.vx * PHYS.WALL_BOUNCE;
        nx = this.x;
        if (imp > 0.8) ev && ev('bump', imp);
      }
    }
    this.x = nx;
    let ny = this.y + this.vy * dt;
    if (this.vy !== 0) {
      const sy = Math.sign(this.vy);
      if (this.wallAt(T, this.x, ny + sy * r, opts, 0, sy) || this.wallAt(T, this.x + r * 0.7, ny + sy * r, opts, 0, sy) || this.wallAt(T, this.x - r * 0.7, ny + sy * r, opts, 0, sy)) {
        const imp = Math.abs(this.vy);
        this.vy = -this.vy * PHYS.WALL_BOUNCE;
        ny = this.y;
        if (imp > 0.8) ev && ev('bump', imp);
      }
    }
    this.y = ny;

    // rolling rotation (for rendering)
    const v = Math.hypot(this.vx, this.vy);
    if (v > 1e-4) rotApply(this.rot, -this.vy / v, this.vx / v, 0, (v * dt) / r);

    // vertical motion
    const g = T.sample(this.x, this.y, tmp);
    if (this.grounded) {
      const ballistic = this.z + this.vz * dt - 0.5 * PHYS.G * dt * dt;
      if (g.h === -Infinity || g.h < ballistic - 0.015) {
        this.grounded = false;
        this.peak = this.z;
        this.airTime = 0;
        this.vz = Math.min(this.vz, 4);
      } else {
        this.z = g.h;
        this.vz = g.gx * this.vx + g.gy * this.vy;
        this.kind = g.kind;
        if (g.kind === K.SPRING && this.springCooldown <= 0) {
          this.grounded = false;
          this.vz = PHYS.SPRING;
          this.peak = this.z;
          this.airTime = 0;
          this.springCooldown = 0.4;
          ev && ev('spring', 1);
        }
        if (g.kind === K.ACID) return 'acid';
      }
    } else {
      this.airTime += dt;
      this.vz -= PHYS.G * dt;
      this.z += this.vz * dt;
      if (this.z > this.peak) this.peak = this.z;
      if (g.h !== -Infinity && this.z <= g.h) {
        const surfVz = g.gx * this.vx + g.gy * this.vy;
        const impact = this.vz - surfVz; // negative: towards the surface
        const fall = this.peak - g.h;
        this.z = g.h;
        if (fall > opts.maxFall) return 'shatter';
        if (g.kind === K.ACID) return 'acid';
        if (impact < -6) {
          this.vz = surfVz - impact * 0.3;
          this.peak = this.z;
          this.squash = Math.min(1, -impact / 14);
          ev && ev('land', -impact);
        } else {
          if (this.airTime > 0.12) {
            this.squash = Math.min(1, -impact / 12);
            ev && ev('land', -impact);
          }
          this.grounded = true;
          this.vz = surfVz;
        }
      }
      if (this.z < T.base - 6) return 'fall';
    }
    return null;
  }
}

/** Elastic collision between two marbles; returns the impulse or 0. */
export function collideMarbles(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const dz = (b.z + b.r) - (a.z + a.r);
  const rr = a.r + b.r;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rr * rr || Math.abs(dz) > rr || d2 < 1e-9) return 0;
  const d = Math.sqrt(d2);
  const nx = dx / d, ny = dy / d;
  const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  // separate
  const overlap = rr - d;
  const ta = b.mass / (a.mass + b.mass), tb = a.mass / (a.mass + b.mass);
  a.x -= nx * overlap * ta; a.y -= ny * overlap * ta;
  b.x += nx * overlap * tb; b.y += ny * overlap * tb;
  if (rel <= 0) return 0;
  const j = (1.9 * rel) / (1 / a.mass + 1 / b.mass);
  a.vx -= (j / a.mass) * nx; a.vy -= (j / a.mass) * ny;
  b.vx += (j / b.mass) * nx; b.vy += (j / b.mass) * ny;
  return rel;
}

// ---------------------------------------------------------------------------
// Enemies

export class Steelie {
  constructor(def, T, speedMul) {
    this.type = 'steelie';
    this.home = def.path[0];
    this.accel = def.speed * speedMul * 1.4;
    this.marble = new Marble(this.home[0], this.home[1], T.heightOr(this.home[0], this.home[1], 0), { mass: 1.6, r: 0.32 });
    this.respawn = 0;
    this.alive = true;
    this.awake = false;
  }

  update(T, dt, player, opts, ev) {
    const m = this.marble;
    if (!this.alive) {
      this.respawn -= dt;
      if (this.respawn <= 0) {
        m.reset(this.home[0], this.home[1], T.heightOr(this.home[0], this.home[1], 0) + 2);
        m.grounded = false;
        this.alive = true;
        ev && ev('steelieSpawn', this);
      }
      return;
    }
    const dx = player.x - m.x, dy = player.y - m.y;
    const d = Math.hypot(dx, dy);
    if (!this.awake && d < 9) this.awake = true;
    let ix = 0, iy = 0;
    if (this.awake && d > 0.01 && d < 18) {
      // aim a little ahead of the player
      const tx = dx + player.vx * 0.3, ty = dy + player.vy * 0.3;
      const td = Math.hypot(tx, ty) || 1;
      ix = tx / td; iy = ty / td;
    }
    const lost = m.step(T, dt, { x: ix * this.accel / PHYS.ACCEL, y: iy * this.accel / PHYS.ACCEL }, { control: 1, maxFall: 1e9 }, null);
    if (lost) {
      this.alive = false;
      this.respawn = 2.5;
      ev && ev('steelieLost', this);
    }
  }
}

/** A muncher patrols between two points; touching it is fatal. */
export class Muncher {
  constructor(def, T, speedMul) {
    this.type = 'muncher';
    this.a = def.path[0];
    this.b = def.path[1] || def.path[0];
    this.len = Math.hypot(this.b[0] - this.a[0], this.b[1] - this.a[1]) || 1;
    this.speed = def.speed * speedMul;
    this.t = 0;
    this.dir = 1;
    this.x = this.a[0]; this.y = this.a[1];
    this.z = T.heightOr(this.x, this.y, 0);
    this.phase = Math.random() * 6;
    this.eating = 0;
  }

  update(T, dt) {
    this.phase += dt * (4 + this.speed);
    if (this.eating > 0) { this.eating -= dt; return; }
    this.t += (this.dir * this.speed * dt) / this.len;
    if (this.t > 1) { this.t = 1; this.dir = -1; }
    if (this.t < 0) { this.t = 0; this.dir = 1; }
    this.x = this.a[0] + (this.b[0] - this.a[0]) * this.t;
    this.y = this.a[1] + (this.b[1] - this.a[1]) * this.t;
    this.z = T.heightOr(this.x, this.y, this.z);
  }

  hits(m) {
    const dx = m.x - this.x, dy = m.y - this.y;
    return dx * dx + dy * dy < 0.5 * 0.5 && Math.abs(m.z - this.z) < 0.7;
  }
}

/** A bird flies an oval between two points, swooping low; it knocks the marble. */
export class Bird {
  constructor(def, T, speedMul) {
    this.type = 'bird';
    this.a = def.path[0];
    this.b = def.path[1] || def.path[0];
    this.speed = def.speed * speedMul;
    this.len = Math.hypot(this.b[0] - this.a[0], this.b[1] - this.a[1]) || 1;
    this.t = Math.random() * Math.PI * 2;
    this.flap = 0;
    this.cooldown = 0;
    this.T = T;
    this.update(T, 0);
  }

  update(T, dt) {
    this.t += (dt * this.speed) / this.len * 1.6;
    this.flap += dt * 14;
    if (this.cooldown > 0) this.cooldown -= dt;
    const c = Math.cos(this.t), s = Math.sin(this.t);
    const mx = (this.a[0] + this.b[0]) / 2, my = (this.a[1] + this.b[1]) / 2;
    const hx = (this.b[0] - this.a[0]) / 2, hy = (this.b[1] - this.a[1]) / 2;
    // oval: along the a→b axis and a little sideways
    this.x = mx + hx * c - hy * 0.35 * s;
    this.y = my + hy * c + hx * 0.35 * s;
    const ground = T.heightOr(this.x, this.y, T.heightOr(mx, my, 0));
    // swoop: low on one side of the loop
    this.alt = 0.45 + 1.8 * (0.5 + 0.5 * Math.sin(this.t * 2 + 1));
    this.z = ground + this.alt;
    this.vx = -hx * s - hy * 0.35 * c;
    this.vy = -hy * s + hx * 0.35 * c;
  }

  hits(m) {
    if (this.cooldown > 0) return false;
    const dx = m.x - this.x, dy = m.y - this.y;
    return dx * dx + dy * dy < 0.55 * 0.55 && Math.abs(m.z + m.r - this.z) < 0.6;
  }
}

/** A vortex pulls the marble towards its centre; the centre swallows it. */
export class Vacuum {
  constructor(def, T, speedMul) {
    this.type = 'vacuum';
    this.x = def.path[0][0];
    this.y = def.path[0][1];
    this.z = T.heightOr(this.x, this.y, 0);
    this.strength = def.speed * Math.sqrt(speedMul);
    this.radius = 3;
    this.spin = 0;
  }

  update(T, dt) { this.spin += dt * 3; }

  force(m) {
    const dx = this.x - m.x, dy = this.y - m.y;
    const d = Math.hypot(dx, dy);
    if (d > this.radius || d < 1e-4 || Math.abs(m.z - this.z) > 1.5) return null;
    const f = this.strength * (1 - d / this.radius) * 2.2;
    return [(dx / d) * f, (dy / d) * f, d];
  }
}

export function makeEnemy(def, T, speedMul) {
  switch (def.type) {
    case 'steelie': return new Steelie(def, T, speedMul);
    case 'muncher': return new Muncher(def, T, speedMul);
    case 'bird': return new Bird(def, T, speedMul);
    case 'vacuum': return new Vacuum(def, T, speedMul);
    default: return null;
  }
}
