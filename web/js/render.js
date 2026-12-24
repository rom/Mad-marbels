// Isometric renderer.
//
// The terrain is static, so it is painted once into cached chunks (512×512
// device pixels) and only the visible chunks are blitted every frame. Moving
// things (marble, enemies, gems, flags) are drawn into a small scratch
// canvas first; the silhouettes of terrain columns standing in front of them
// are then cut out of that sprite (destination-out) before it is composited,
// so walls correctly hide the marble without re-sorting the whole scene.

import { K } from './level.js';
import { clamp, lerp, rgb, shade, mix, hex, rng, TAU } from './util.js';
import { t as tr } from './i18n.js';

export const HW = 32; // half tile width (world-screen px)
export const HH = 16; // half tile height
export const ZH = 20; // px per height unit
const CHUNK = 512;
const MAX_CHUNKS = 72;

// Light coming from the upper left of the screen (world −x) and above.
const LIGHT = (() => {
  const v = [-0.55, -0.2, 1];
  const l = Math.hypot(...v);
  return v.map((c) => c / l);
})();

// Camera basis for shading spheres: right, up, towards-camera.
const CAM_R = [Math.SQRT1_2, -Math.SQRT1_2, 0];
const E = Math.PI / 6;
const CAM_U = [-Math.sin(E) * Math.SQRT1_2, -Math.sin(E) * Math.SQRT1_2, Math.cos(E)];
const CAM_F = [Math.cos(E) * Math.SQRT1_2, Math.cos(E) * Math.SQRT1_2, Math.sin(E)];

export const project = (x, y, z) => [(x - y) * HW, (x + y) * HH - z * ZH];

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.scratch = makeCanvas(256, 256);
    this.sctx = this.scratch.getContext('2d');
    this.chunks = new Map();
    this.quality = 'high';
    this.userZoom = 1;
    this.cam = { x: 0, y: 0, shake: 0, sx: 0, sy: 0 };
    this.particles = [];
    this.time = 0;
    this.T = null;
    this.theme = null;
    this.deco = null;
    this.resize();
  }

  setQuality(q) {
    if (q !== this.quality) {
      this.quality = q;
      this.resize();
    }
  }

  resize() {
    const dprCap = this.quality === 'low' ? 1 : this.quality === 'medium' ? 1.5 : 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.canvas.width = Math.round(this.vw * this.dpr);
    this.canvas.height = Math.round(this.vh * this.dpr);
    this.updateScale();
  }

  updateScale() {
    const base = clamp(Math.sqrt(this.vw * this.vh) / (HW * 2 * 12.5), 0.55, 4);
    const s = base * this.userZoom * this.dpr;
    if (Math.abs(s - (this.S || 0)) > 1e-6) {
      this.S = s;
      this.chunks.clear();
    }
  }

  setZoom(z) {
    this.userZoom = clamp(z, 0.5, 2.2);
    this.updateScale();
  }

  // ------------------------------------------------------------------ level

  setLevel(T, theme) {
    this.T = T;
    this.theme = theme;
    this.chunks.clear();
    this.particles.length = 0;
    // cells in painter's order with their world-screen bounding boxes
    const cells = [];
    for (let iy = 0; iy < T.h; iy++) {
      for (let ix = 0; ix < T.w; ix++) {
        if (T.kind(ix, iy) === K.VOID) continue;
        const [a, b, c, d] = T.corners(ix, iy);
        const top = Math.max(a, b, c, d);
        const x0 = (ix - iy - 1) * HW, x1 = (ix - iy + 1) * HW;
        const y0 = (ix + iy) * HH - top * ZH;
        const y1 = (ix + iy + 2) * HH - T.base * ZH;
        cells.push({ ix, iy, depth: ix + iy, x0, x1, y0, y1 });
      }
    }
    cells.sort((p, q) => p.depth - q.depth || p.ix - q.ix);
    this.cells = cells;
    // world-screen bounds of the level
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (const c of cells) {
      bx0 = Math.min(bx0, c.x0); bx1 = Math.max(bx1, c.x1);
      by0 = Math.min(by0, c.y0); by1 = Math.max(by1, c.y1);
    }
    this.bounds = { x0: bx0, x1: bx1, y0: by0, y1: by1 };
    this.makeDeco(theme);
  }

  // --------------------------------------------------------------- chunks

  chunk(cx, cy) {
    const key = cx + ',' + cy;
    let c = this.chunks.get(key);
    if (c) {
      // LRU: re-insert
      this.chunks.delete(key);
      this.chunks.set(key, c);
      return c;
    }
    c = makeCanvas(CHUNK, CHUNK);
    const g = c.getContext('2d');
    const S = this.S;
    g.setTransform(S, 0, 0, S, -cx * CHUNK, -cy * CHUNK);
    const wx0 = (cx * CHUNK) / S, wy0 = (cy * CHUNK) / S;
    const wx1 = ((cx + 1) * CHUNK) / S, wy1 = ((cy + 1) * CHUNK) / S;
    let any = false;
    for (const cell of this.cells) {
      if (cell.x1 < wx0 || cell.x0 > wx1 || cell.y1 < wy0 || cell.y0 > wy1) continue;
      this.drawCell(g, cell.ix, cell.iy);
      any = true;
    }
    if (!any) c = null;
    this.chunks.set(key, c);
    while (this.chunks.size > MAX_CHUNKS) this.chunks.delete(this.chunks.keys().next().value);
    return c;
  }

  /** Paints one terrain column: visible side walls, then the top face. */
  drawCell(g, ix, iy) {
    const T = this.T, th = this.theme;
    const k = T.kind(ix, iy);
    const [a, b, c, d] = T.corners(ix, iy);
    const P = (x, y, z) => project(x, y, z);
    const pTL = P(ix, iy, a), pTR = P(ix + 1, iy, b), pBR = P(ix + 1, iy + 1, c), pBL = P(ix, iy + 1, d);
    const hi = this.quality !== 'low';

    // neighbour edges for walls
    const east = T.kind(ix + 1, iy) !== K.VOID ? T.corners(ix + 1, iy) : null;
    const south = T.kind(ix, iy + 1) !== K.VOID ? T.corners(ix, iy + 1) : null;
    const eTop = east ? east[0] : T.base, eBot = east ? east[3] : T.base;
    const sL = south ? south[0] : T.base, sR = south ? south[1] : T.base;

    let wallCol = th.side;
    if (k === K.RAIL) wallCol = shade(th.rail, 0.7);
    else if (k === K.PILLAR) wallCol = th.pillar;
    else if (k === K.ICE) wallCol = mix(th.side, th.ice, 0.35);
    const fog = th.sky[2];

    const wall = (p1, p2, z1t, z2t, z1b, z2b, x1, y1, x2, y2, bright) => {
      if (z1t - z1b < 0.005 && z2t - z2b < 0.005) return;
      const q1 = P(x1, y1, z1b), q2 = P(x2, y2, z2b);
      g.beginPath();
      g.moveTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); g.lineTo(q2[0], q2[1]); g.lineTo(q1[0], q1[1]);
      g.closePath();
      const top = Math.min(p1[1], p2[1]);
      const depth = Math.max(z1t - z1b, z2t - z2b);
      const col = shade(wallCol, bright);
      if (hi) {
        const gr = g.createLinearGradient(0, top, 0, top + Math.min(depth, 8) * ZH + HH);
        gr.addColorStop(0, rgb(col));
        gr.addColorStop(1, rgb(mix(shade(col, 0.55), shade(fog, 0.35), 0.5)));
        g.fillStyle = gr;
      } else g.fillStyle = rgb(col);
      g.fill();
      if (hi && depth > 0.6) {
        // brick courses every unit of height
        g.save();
        g.clip();
        g.strokeStyle = 'rgba(0,0,0,0.16)';
        g.lineWidth = 1 / (this.S / this.dpr) * 1.2;
        const zTop = Math.max(z1t, z2t);
        for (let z = Math.floor(zTop - 0.001); z > Math.min(z1b, z2b) && z > zTop - 10; z--) {
          const r1 = P(x1, y1, z), r2 = P(x2, y2, z);
          g.beginPath(); g.moveTo(r1[0], r1[1]); g.lineTo(r2[0], r2[1]); g.stroke();
        }
        g.restore();
      }
    };
    // east wall (x = ix+1, faces +x, right side of the screen)
    wall(pTR, pBR, b, c, Math.min(b, eTop), Math.min(c, eBot), ix + 1, iy, ix + 1, iy + 1, 0.5);
    // south wall (y = iy+1, faces +y, left side of the screen)
    wall(pBL, pBR, d, c, Math.min(d, sL), Math.min(c, sR), ix, iy + 1, ix + 1, iy + 1, 0.72);

    // top face: two triangles split along tr–bl, each lit by its normal
    const tri = (p1, p2, p3, w1, w2, w3, col) => {
      const ux = w2[0] - w1[0], uy = w2[1] - w1[1], uz = w2[2] - w1[2];
      const vx = w3[0] - w1[0], vy = w3[1] - w1[1], vz = w3[2] - w1[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const ndl = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2];
      const f = 0.42 + 0.58 * (ndl / LIGHT[2]);
      g.beginPath();
      g.moveTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); g.lineTo(p3[0], p3[1]);
      g.closePath();
      g.fillStyle = rgb(shade(col, clamp(f, 0.35, 1.35)));
      g.fill();
      // hairline seam fix
      g.strokeStyle = g.fillStyle;
      g.lineWidth = 0.6 / (this.S / this.dpr);
      g.stroke();
    };
    const chk = (ix + iy) & 1;
    let col = chk ? th.a : th.b;
    switch (k) {
      case K.ICE: col = chk ? th.ice : mix(th.ice, th.b, 0.3); break;
      case K.STICKY: col = chk ? th.sticky : shade(th.sticky, 0.85); break;
      case K.ACID: col = chk ? th.acid : shade(th.acid, 0.8); break;
      case K.RAIL: col = th.rail; break;
      case K.PILLAR: col = shade(th.pillar, 1.15); break;
      case K.CONV_PX: case K.CONV_MX: case K.CONV_PY: case K.CONV_MY: col = th.conv; break;
      case K.GOAL: col = chk ? [30, 30, 36] : [245, 245, 250]; break;
      case K.CHECK: col = mix(col, th.check, 0.55); break;
      default: break;
    }
    tri(pTL, pTR, pBL, [ix, iy, a], [ix + 1, iy, b], [ix, iy + 1, d], col);
    tri(pTR, pBR, pBL, [ix + 1, iy, b], [ix + 1, iy + 1, c], [ix, iy + 1, d], col);

    // texture details in cell space: map the unit square onto the cell
    if (hi) this.cellDetail(g, k, ix, iy, pTL, pTR, pBL, pBR, a, b, c, d);

    // outline: grid lines + bright edges at drops
    const gl = th.grid;
    const lw = 1 / (this.S / this.dpr);
    g.lineWidth = lw;
    g.strokeStyle = th.gridColor ? `rgba(${hex(th.gridColor).join(',')},${gl * 0.5})` : `rgba(0,0,0,${gl * 0.5})`;
    g.beginPath();
    g.moveTo(pTL[0], pTL[1]); g.lineTo(pTR[0], pTR[1]); g.lineTo(pBR[0], pBR[1]); g.lineTo(pBL[0], pBL[1]); g.closePath();
    g.stroke();
    if (hi) {
      const edgeCol = rgb(th.edge, 0.75);
      const isDrop = (nk, nh1, nh2, h1, h2) => nk === K.VOID || nh1 < h1 - 0.05 || nh2 < h2 - 0.05;
      g.strokeStyle = edgeCol;
      g.lineWidth = lw * 1.6;
      // front edges (visible walls below)
      if (!east || isDrop(1, east[0], east[3], b, c)) { g.beginPath(); g.moveTo(pTR[0], pTR[1]); g.lineTo(pBR[0], pBR[1]); g.stroke(); }
      if (!south || isDrop(1, south[0], south[1], d, c)) { g.beginPath(); g.moveTo(pBL[0], pBL[1]); g.lineTo(pBR[0], pBR[1]); g.stroke(); }
      // back edges over a drop
      const west = T.kind(ix - 1, iy) !== K.VOID ? T.corners(ix - 1, iy) : null;
      const north = T.kind(ix, iy - 1) !== K.VOID ? T.corners(ix, iy - 1) : null;
      if (!west || isDrop(1, west[1], west[2], a, d)) { g.beginPath(); g.moveTo(pTL[0], pTL[1]); g.lineTo(pBL[0], pBL[1]); g.stroke(); }
      if (!north || isDrop(1, north[3], north[2], a, b)) { g.beginPath(); g.moveTo(pTL[0], pTL[1]); g.lineTo(pTR[0], pTR[1]); g.stroke(); }
      // ambient occlusion where a higher neighbour stands behind
      const ao = (nh1, nh2, h1, h2, pa, pb, pin) => {
        if (Math.max(nh1 - h1, nh2 - h2) < 0.3) return;
        const gr = g.createLinearGradient((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, pin[0], pin[1]);
        gr.addColorStop(0, 'rgba(0,0,0,0.32)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr;
        g.beginPath(); g.moveTo(pTL[0], pTL[1]); g.lineTo(pTR[0], pTR[1]); g.lineTo(pBR[0], pBR[1]); g.lineTo(pBL[0], pBL[1]); g.closePath();
        g.fill();
      };
      if (west) ao(west[1], west[2], a, d, pTL, pBL, [(pTR[0] + pBR[0]) / 2 * 0.6 + (pTL[0] + pBL[0]) / 2 * 0.4, (pTR[1] + pBR[1]) / 2 * 0.6 + (pTL[1] + pBL[1]) / 2 * 0.4]);
      if (north) ao(north[3], north[2], a, b, pTL, pTR, [(pBL[0] + pBR[0]) / 2 * 0.6 + (pTL[0] + pTR[0]) / 2 * 0.4, (pBL[1] + pBR[1]) / 2 * 0.6 + (pTL[1] + pTR[1]) / 2 * 0.4]);
    }
  }

  cellDetail(g, k, ix, iy, pTL, pTR, pBL, pBR) {
    const th = this.theme;
    g.save();
    g.beginPath();
    g.moveTo(pTL[0], pTL[1]); g.lineTo(pTR[0], pTR[1]); g.lineTo(pBR[0], pBR[1]); g.lineTo(pBL[0], pBL[1]); g.closePath();
    g.clip();
    // affine map: (u, v) ∈ [0,1]² → screen
    g.transform(pTR[0] - pTL[0], pTR[1] - pTL[1], pBL[0] - pTL[0], pBL[1] - pTL[1], pTL[0], pTL[1]);
    const r = rng(ix * 7919 + iy * 104729);
    switch (k) {
      case K.GOAL: {
        for (let u = 0; u < 2; u++) for (let v = 0; v < 2; v++) {
          g.fillStyle = (u + v) & 1 ? 'rgba(20,20,26,0.92)' : 'rgba(255,255,255,0.92)';
          g.fillRect(u / 2, v / 2, 0.5, 0.5);
        }
        break;
      }
      case K.ICE: {
        g.strokeStyle = 'rgba(255,255,255,0.55)';
        g.lineWidth = 0.035;
        for (let i = 0; i < 3; i++) {
          const u = r(), v = r();
          g.beginPath(); g.moveTo(u, v); g.lineTo(u + 0.25, v - 0.18); g.stroke();
        }
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.fillRect(0, 0, 1, 0.12);
        break;
      }
      case K.STICKY: {
        for (let i = 0; i < 7; i++) {
          g.fillStyle = `rgba(${r() < 0.5 ? '40,25,10' : '150,110,60'},0.5)`;
          g.beginPath(); g.arc(r(), r(), 0.04 + r() * 0.06, 0, TAU); g.fill();
        }
        break;
      }
      case K.ACID: {
        for (let i = 0; i < 4; i++) {
          g.fillStyle = 'rgba(255,255,200,0.35)';
          g.beginPath(); g.arc(r(), r(), 0.03 + r() * 0.07, 0, TAU); g.fill();
        }
        break;
      }
      case K.SPRING: {
        for (let i = 3; i > 0; i--) {
          g.fillStyle = i & 1 ? rgb(th.spring) : 'rgba(255,255,255,0.9)';
          g.beginPath(); g.arc(0.5, 0.5, i * 0.13, 0, TAU); g.fill();
        }
        break;
      }
      case K.CHECK: {
        g.fillStyle = 'rgba(20,20,20,0.35)';
        for (let i = -1; i < 3; i++) {
          g.beginPath(); g.moveTo(i * 0.5, 0); g.lineTo(i * 0.5 + 0.25, 0); g.lineTo(i * 0.5 + 0.75, 1); g.lineTo(i * 0.5 + 0.5, 1); g.closePath(); g.fill();
        }
        break;
      }
      case K.CONV_PX: case K.CONV_MX: case K.CONV_PY: case K.CONV_MY: {
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(0, 0, 1, 0.08); g.fillRect(0, 0.92, 1, 0.08);
        g.fillRect(0, 0, 0.08, 1); g.fillRect(0.92, 0, 0.08, 1);
        break;
      }
      case K.PILLAR: {
        g.strokeStyle = 'rgba(255,255,255,0.25)';
        g.lineWidth = 0.05;
        g.strokeRect(0.12, 0.12, 0.76, 0.76);
        break;
      }
      case K.RAIL: {
        g.fillStyle = 'rgba(255,255,255,0.35)';
        g.fillRect(0, 0.35, 1, 0.1);
        g.fillRect(0.35, 0, 0.1, 1);
        break;
      }
      default: {
        if (th.deco === 'synthgrid' || th.name === 'Neon') {
          g.strokeStyle = rgb(hex(th.gridColor || '#2de2ff'), 0.55);
          g.lineWidth = 0.04;
          g.strokeRect(0.02, 0.02, 0.96, 0.96);
        } else if (r() < 0.35) {
          // subtle speckles for texture
          g.fillStyle = 'rgba(255,255,255,0.07)';
          for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(r(), r(), 0.03, 0, TAU); g.fill(); }
        }
      }
    }
    g.restore();
  }

  // ------------------------------------------------------------- occlusion

  /** Cuts the silhouettes of columns in front of a thing at (x,y,z) out of g. */
  maskOccluders(g, x, y, z, bbox) {
    const T = this.T;
    const ox = Math.floor(x), oy = Math.floor(y);
    const depth = ox + oy;
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = '#000';
    for (let j = oy - 2; j <= oy + 9; j++) {
      for (let i = ox - 2; i <= ox + 9; i++) {
        if (i + j <= depth) continue;
        const k = T.kind(i, j);
        if (k === K.VOID) continue;
        // only columns rising above the thing hide it
        if (T.cornerMin(i, j) <= z + 0.1) continue;
        const sx0 = (i - j - 1) * HW, sx1 = (i - j + 1) * HW;
        if (sx1 < bbox.x0 || sx0 > bbox.x1) continue;
        const [a, b, c, d] = T.corners(i, j);
        const tl = project(i, j, a), tr = project(i + 1, j, b), br = project(i + 1, j + 1, c), bl = project(i, j + 1, d);
        if (Math.min(tl[1], tr[1], bl[1], br[1]) > bbox.y1) continue;
        const btr = project(i + 1, j, T.base), bbr = project(i + 1, j + 1, T.base), bbl = project(i, j + 1, T.base);
        g.beginPath();
        g.moveTo(tl[0], tl[1]); g.lineTo(tr[0], tr[1]); g.lineTo(btr[0], btr[1]); g.lineTo(bbr[0], bbr[1]);
        g.lineTo(bbl[0], bbl[1]); g.lineTo(bl[0], bl[1]); g.closePath();
        g.fill();
        g.beginPath();
        g.moveTo(tl[0], tl[1]); g.lineTo(tr[0], tr[1]); g.lineTo(br[0], br[1]); g.lineTo(bl[0], bl[1]); g.closePath();
        g.fill();
      }
    }
    g.globalCompositeOperation = 'source-over';
  }

  /**
   * Draws a thing at world (x, y, z) with radius rPx (world-screen px) through
   * the occlusion mask. draw(g) paints it in world-screen coordinates.
   */
  sprite(x, y, z, extentUp, extentSide, extentDown, draw) {
    const [sx, sy] = project(x, y, z);
    const bbox = { x0: sx - extentSide, x1: sx + extentSide, y0: sy - extentUp, y1: sy + extentDown };
    const S = this.S;
    const w = Math.ceil((bbox.x1 - bbox.x0) * S) + 4, h = Math.ceil((bbox.y1 - bbox.y0) * S) + 4;
    if (w > 2048 || h > 2048) return;
    if (this.scratch.width < w || this.scratch.height < h) {
      this.scratch.width = Math.max(this.scratch.width, w);
      this.scratch.height = Math.max(this.scratch.height, h);
    }
    const g = this.sctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    g.setTransform(S, 0, 0, S, -bbox.x0 * S + 2, -bbox.y0 * S + 2);
    draw(g);
    this.maskOccluders(g, x, y, z, bbox);
    const [dx, dy] = this.toScreen(bbox.x0, bbox.y0);
    this.ctx.drawImage(this.scratch, 0, 0, w, h, dx - 2, dy - 2, w, h);
  }

  toScreen(wx, wy) {
    return [Math.round((wx - this.cam.x) * this.S + this.canvas.width / 2 + this.cam.sx), Math.round((wy - this.cam.y) * this.S + this.canvas.height / 2 + this.cam.sy)];
  }

  // --------------------------------------------------------------- camera

  follow(x, y, z, vx, vy, dt, snap) {
    const [px, py] = project(x + vx * 0.35, y + vy * 0.35, z);
    const k = snap ? 1 : 1 - Math.exp(-dt * 4.5);
    this.cam.x = lerp(this.cam.x, px, k);
    this.cam.y = lerp(this.cam.y, py - 20, k);
  }

  lookAt(px, py) {
    this.cam.x = px;
    this.cam.y = py;
  }

  shake(amount) {
    this.cam.shake = Math.max(this.cam.shake, amount);
  }

  // ------------------------------------------------------------ background

  makeDeco(theme) {
    const r = rng(theme.name.length * 977 + 13);
    const n = this.quality === 'low' ? 30 : 90;
    this.deco = Array.from({ length: n }, () => ({ x: r(), y: r(), s: r(), p: r() * TAU, d: 0.2 + r() * 0.8 }));
    this.bgGrad = null;
  }

  drawBackground(g, t) {
    const th = this.theme;
    const W = this.canvas.width, H = this.canvas.height;
    if (!this.bgGrad || this.bgH !== H) {
      const gr = g.createLinearGradient(0, 0, 0, H);
      gr.addColorStop(0, rgb(th.sky[0]));
      gr.addColorStop(0.6, rgb(th.sky[1]));
      gr.addColorStop(1, rgb(th.sky[2]));
      this.bgGrad = gr;
      this.bgH = H;
    }
    g.fillStyle = this.bgGrad;
    g.fillRect(0, 0, W, H);
    const px = -this.cam.x * this.S * 0.05, py = -this.cam.y * this.S * 0.05;
    const m = Math.min(W, H);
    const wrap = (v, size) => ((v % size) + size) % size;
    switch (th.deco) {
      case 'stars':
      case 'nebula': {
        if (th.deco === 'nebula') {
          for (let i = 0; i < 3; i++) {
            const d = this.deco[i];
            const cx = wrap(d.x * W + px * 0.5, W), cy = wrap(d.y * H + py * 0.5, H);
            const gr = g.createRadialGradient(cx, cy, 0, cx, cy, m * 0.6);
            gr.addColorStop(0, i === 1 ? 'rgba(45,226,255,0.16)' : 'rgba(255,63,164,0.16)');
            gr.addColorStop(1, 'rgba(0,0,0,0)');
            g.fillStyle = gr;
            g.fillRect(0, 0, W, H);
          }
        }
        for (const d of this.deco) {
          const tw = 0.5 + 0.5 * Math.sin(t * (1 + d.s * 3) + d.p);
          g.fillStyle = `rgba(255,255,255,${0.25 + 0.6 * tw * d.d})`;
          const x = wrap(d.x * W + px * d.d, W), y = wrap(d.y * H + py * d.d, H);
          const s = (0.6 + d.s * 1.6) * this.dpr;
          g.fillRect(x, y, s, s);
        }
        break;
      }
      case 'bokeh':
      case 'fireflies':
      case 'bubbles':
      case 'snow':
      case 'embers':
      case 'sparks': {
        for (const d of this.deco) {
          let x = d.x * W + px * d.d, y = d.y * H + py * d.d;
          let size, col;
          if (th.deco === 'bokeh') { size = (8 + d.s * 30) * this.dpr; col = `rgba(255,255,255,${0.04 + d.d * 0.07})`; }
          else if (th.deco === 'fireflies') { x += Math.sin(t * 0.7 + d.p) * 30; y += Math.cos(t * 0.5 + d.p) * 20; size = 2.5 * this.dpr; col = `rgba(220,255,120,${0.3 + 0.7 * Math.max(0, Math.sin(t * 2 + d.p))})`; }
          else if (th.deco === 'bubbles') { y -= t * 40 * d.d * this.dpr; x += Math.sin(t + d.p) * 8; size = (2 + d.s * 6) * this.dpr; col = `rgba(200,255,255,${0.12 + 0.15 * d.d})`; }
          else if (th.deco === 'snow') { y += t * 30 * d.d * this.dpr; x += Math.sin(t * 0.8 + d.p) * 15; size = (1 + d.s * 2.5) * this.dpr; col = `rgba(255,255,255,${0.4 + 0.5 * d.d})`; }
          else if (th.deco === 'embers') { y -= t * 50 * d.d * this.dpr; x += Math.sin(t * 1.3 + d.p) * 10; size = (1 + d.s * 2.5) * this.dpr; col = `rgba(255,${120 + (d.s * 100) | 0},40,${0.4 + 0.5 * Math.sin(t * 3 + d.p) ** 2})`; }
          else { y += t * 80 * d.d * this.dpr; size = 1.5 * this.dpr; col = `rgba(255,200,80,${0.25 * d.d})`; }
          x = wrap(x, W + 60) - 30; y = wrap(y, H + 60) - 30;
          g.fillStyle = col;
          g.beginPath(); g.arc(x, y, size, 0, TAU); g.fill();
        }
        break;
      }
      case 'clouds': {
        for (let i = 0; i < 10; i++) {
          const d = this.deco[i];
          const x = wrap(d.x * W + t * 8 * d.d * this.dpr + px * d.d, W + m) - m * 0.4;
          const y = d.y * H * 0.8 + py * d.d * 0.5;
          const s = m * (0.08 + d.s * 0.12);
          g.fillStyle = `rgba(255,255,255,${0.18 + 0.2 * d.d})`;
          for (let j = 0; j < 4; j++) {
            g.beginPath(); g.ellipse(x + j * s * 0.6, y + Math.sin(j * 2) * s * 0.15, s * 0.7, s * 0.42, 0, 0, TAU); g.fill();
          }
        }
        break;
      }
      case 'sun':
      case 'synthgrid': {
        const cx = W * 0.5 + px * 0.3, cy = H * 0.42 + py * 0.2, R = m * 0.22;
        const gr = g.createLinearGradient(0, cy - R, 0, cy + R);
        gr.addColorStop(0, 'rgba(255,240,120,0.95)');
        gr.addColorStop(1, 'rgba(255,60,140,0.9)');
        g.save();
        g.globalAlpha = th.deco === 'sun' ? 0.55 : 0.8;
        g.fillStyle = gr;
        g.beginPath(); g.arc(cx, cy, R, 0, TAU); g.fill();
        g.globalCompositeOperation = 'destination-out';
        for (let i = 0; i < 7; i++) {
          const yy = cy + R * (0.1 + i * 0.14);
          g.fillRect(cx - R, yy, R * 2, R * (0.02 + i * 0.012));
        }
        g.restore();
        if (th.deco === 'synthgrid') {
          g.strokeStyle = 'rgba(45,226,255,0.25)';
          g.lineWidth = this.dpr;
          const hy = H * 0.62;
          for (let i = 0; i < 14; i++) {
            const f = ((i + (t * 0.6) % 1) / 14) ** 2;
            const y = hy + (H - hy) * f;
            g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
          }
          for (let i = -12; i <= 12; i++) {
            g.beginPath(); g.moveTo(W / 2 + i * W * 0.02, hy); g.lineTo(W / 2 + i * W * 0.18, H); g.stroke();
          }
        }
        break;
      }
      default: break;
    }
  }

  // ---------------------------------------------------------------- frame

  /**
   * Draws a frame. world = {marble, enemies, gems, checkpoints, goal, effects,
   * marbleStyle, lost} as kept by the game.
   */
  frame(world, dt) {
    const g = this.ctx;
    this.time += dt;
    const t = this.time;
    // camera shake
    if (this.cam.shake > 0.01 && world.shake !== false) {
      const s = this.cam.shake * this.dpr;
      this.cam.sx = (Math.random() - 0.5) * s;
      this.cam.sy = (Math.random() - 0.5) * s;
      this.cam.shake *= Math.exp(-dt * 9);
    } else {
      this.cam.sx = this.cam.sy = 0;
      this.cam.shake = 0;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    this.drawBackground(g, t);
    if (!this.T) return;

    // terrain chunks
    const S = this.S, W = this.canvas.width, H = this.canvas.height;
    const gx0 = this.cam.x * S - W / 2 - this.cam.sx, gy0 = this.cam.y * S - H / 2 - this.cam.sy;
    const ox = Math.round(gx0), oy = Math.round(gy0);
    const c0 = Math.floor(ox / CHUNK), c1 = Math.floor((ox + W) / CHUNK);
    const r0 = Math.floor(oy / CHUNK), r1 = Math.floor((oy + H) / CHUNK);
    const b = this.bounds;
    for (let cy = r0; cy <= r1; cy++) {
      if ((cy + 1) * CHUNK < b.y0 * S || cy * CHUNK > b.y1 * S) continue;
      for (let cx = c0; cx <= c1; cx++) {
        if ((cx + 1) * CHUNK < b.x0 * S || cx * CHUNK > b.x1 * S) continue;
        const c = this.chunk(cx, cy);
        if (c) g.drawImage(c, cx * CHUNK - ox, cy * CHUNK - oy);
      }
    }

    // world-space drawing from here on
    const tx = -ox, ty = -oy;
    g.setTransform(S, 0, 0, S, tx, ty);
    this.view = { x0: ox / S, y0: oy / S, x1: (ox + W) / S, y1: (oy + H) / S };
    this.drawOverlays(g, world, t);

    // things, back to front
    const things = [];
    for (const gem of world.gems) if (!gem.taken) things.push({ d: gem.x + gem.y, f: () => this.drawGem(gem, t) });
    for (const cp of world.checkpoints) things.push({ d: cp.x + cp.y - 0.3, f: () => this.drawFlag(cp, t) });
    for (const e of world.enemies) {
      if (e.type === 'steelie') { if (e.alive) things.push({ d: e.marble.x + e.marble.y, f: () => this.drawMarbleSprite(e.marble, { color: '#3a3d48', skin: 'chrome', steel: true }, t) }); }
      else if (e.type === 'muncher') things.push({ d: e.x + e.y, f: () => this.drawMuncher(e, t) });
      else if (e.type === 'bird') things.push({ d: e.x + e.y + 0.01, f: () => this.drawBird(e, t) });
    }
    const m = world.marble;
    if (m && world.marbleVisible) things.push({ d: m.x + m.y, f: () => this.drawMarbleSprite(m, world.marbleStyle, t, world.marbleAlpha ?? 1, world.marbleScale ?? 1) });
    things.sort((p, q) => p.d - q.d);
    g.setTransform(1, 0, 0, 1, 0, 0);
    for (const th of things) th.f();

    // particles on top
    g.setTransform(S, 0, 0, S, tx, ty);
    this.drawParticles(g, dt);
    g.setTransform(1, 0, 0, 1, 0, 0);

    // vignette
    if (this.quality !== 'low') {
      if (!this.vig || this.vigW !== W || this.vigH !== H) {
        const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, 'rgba(0,0,0,0.45)');
        this.vig = vg; this.vigW = W; this.vigH = H;
      }
      g.fillStyle = this.vig;
      g.fillRect(0, 0, W, H);
    }
    if (world.flash > 0) {
      g.fillStyle = `rgba(255,255,255,${world.flash})`;
      g.fillRect(0, 0, W, H);
    }
  }

  inView(px, py, margin = 80) {
    const v = this.view;
    return px > v.x0 - margin && px < v.x1 + margin && py > v.y0 - margin && py < v.y1 + margin;
  }

  /** Animated decorations on the terrain: goal beacon, conveyors, acid, vortices. */
  drawOverlays(g, world, t) {
    const T = this.T, th = this.theme;
    const hi = this.quality !== 'low';
    // animated cell overlays for visible cells
    if (hi) {
      for (const cell of this.cells) {
        if (cell.x1 < this.view.x0 || cell.x0 > this.view.x1 || cell.y1 < this.view.y0 || cell.y0 > this.view.y1) continue;
        const k = T.kind(cell.ix, cell.iy);
        if (k === K.CONV_PX || k === K.CONV_MX || k === K.CONV_PY || k === K.CONV_MY || k === K.ACID) {
          const [a, b, c, d] = T.corners(cell.ix, cell.iy);
          const pTL = project(cell.ix, cell.iy, a), pTR = project(cell.ix + 1, cell.iy, b), pBR = project(cell.ix + 1, cell.iy + 1, c), pBL = project(cell.ix, cell.iy + 1, d);
          g.save();
          g.beginPath(); g.moveTo(pTL[0], pTL[1]); g.lineTo(pTR[0], pTR[1]); g.lineTo(pBR[0], pBR[1]); g.lineTo(pBL[0], pBL[1]); g.closePath();
          g.clip();
          g.transform(pTR[0] - pTL[0], pTR[1] - pTL[1], pBL[0] - pTL[0], pBL[1] - pTL[1], pTL[0], pTL[1]);
          if (k === K.ACID) {
            const r = rng(cell.ix * 31 + cell.iy * 17);
            for (let i = 0; i < 3; i++) {
              const ph = (t * (0.6 + r()) + r()) % 1;
              g.fillStyle = `rgba(255,255,220,${0.5 * (1 - ph)})`;
              g.beginPath(); g.arc(r(), r(), 0.05 + ph * 0.18, 0, TAU); g.fill();
            }
          } else {
            // chevrons moving in the conveyor direction (unit square: u = +x, v = +y)
            g.translate(0.5, 0.5);
            g.rotate({ '>': 0, v: Math.PI / 2, '<': Math.PI, '^': -Math.PI / 2 }[k]);
            const off = (t * 1.6) % 0.5;
            g.strokeStyle = rgb(th.check, 0.85);
            g.lineWidth = 0.09;
            g.lineCap = 'round';
            for (let i = -2; i < 2; i++) {
              const x = i * 0.5 + off;
              g.beginPath(); g.moveTo(x - 0.12, -0.22); g.lineTo(x + 0.08, 0); g.lineTo(x - 0.12, 0.22); g.stroke();
            }
          }
          g.restore();
        }
      }
    }
    // vortices
    for (const e of world.enemies) {
      if (e.type !== 'vacuum') continue;
      const [cx, cy] = project(e.x, e.y, e.z);
      if (!this.inView(cx, cy, 150)) continue;
      g.save();
      g.translate(cx, cy);
      g.scale(1, 0.5);
      for (let i = 0; i < 4; i++) {
        g.rotate(e.spin * 0.9 + i * 0.6);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, HW * 2.4);
        gr.addColorStop(0, 'rgba(10,0,30,0.95)');
        gr.addColorStop(0.3, 'rgba(120,60,255,0.35)');
        gr.addColorStop(1, 'rgba(120,60,255,0)');
        g.fillStyle = gr;
        g.beginPath();
        for (let a = 0; a < TAU * 1.5; a += 0.2) {
          const rr = (a / (TAU * 1.5)) * HW * 2.4;
          g.lineTo(Math.cos(a + i * 1.57) * rr, Math.sin(a + i * 1.57) * rr);
        }
        g.lineWidth = 3;
        g.strokeStyle = `rgba(190,150,255,${0.35 - i * 0.06})`;
        g.stroke();
      }
      g.fillStyle = 'rgba(5,0,15,0.9)';
      g.beginPath(); g.arc(0, 0, HW * 0.35, 0, TAU); g.fill();
      g.restore();
    }
    // goal beacon
    if (world.goal) {
      const [gx, gy] = project(world.goal.x, world.goal.y, world.goal.z);
      if (this.inView(gx, gy, 400)) {
        const pulse = 0.6 + 0.4 * Math.sin(t * 3);
        const gr = g.createLinearGradient(0, gy - 260, 0, gy);
        gr.addColorStop(0, 'rgba(255,255,255,0)');
        gr.addColorStop(1, `rgba(255,255,255,${0.28 * pulse})`);
        g.fillStyle = gr;
        g.beginPath();
        g.moveTo(gx - HW * 1.3, gy); g.lineTo(gx - HW * 0.6, gy - 260); g.lineTo(gx + HW * 0.6, gy - 260); g.lineTo(gx + HW * 1.3, gy);
        g.closePath();
        g.fill();
        g.font = `900 ${18}px Orbitron, sans-serif`;
        g.textAlign = 'center';
        g.fillStyle = `rgba(255,255,255,${0.7 + 0.3 * pulse})`;
        g.strokeStyle = 'rgba(0,0,0,0.6)';
        g.lineWidth = 4;
        const yy = gy - 70 - Math.sin(t * 2) * 6;
        g.strokeText(tr('GOAL'), gx, yy);
        g.fillText(tr('GOAL'), gx, yy);
      }
    }
  }

  // ----------------------------------------------------------- the marble

  drawMarbleSprite(m, style, t, alpha = 1, scale = 1) {
    const R = m.r * HW * 1.7 * scale; // radius in world-screen px
    const ground = this.T.height(m.x, m.y);
    const above = ground === -Infinity ? 99 : Math.max(0, m.z - ground);
    this.sprite(m.x, m.y, m.z, R * 2.6 + 4, R * 1.8 + 6, R * 0.8 + 6 + (ground === -Infinity ? 0 : above * ZH), (g) => {
      const [bx, by] = project(m.x, m.y, m.z);
      // shadow on the ground
      if (ground !== -Infinity && above < 6) {
        const [shx, shy] = project(m.x, m.y, ground);
        const k = 1 / (1 + above * 0.5);
        g.fillStyle = `rgba(0,0,0,${0.38 * k * alpha})`;
        g.beginPath(); g.ellipse(shx + 2, shy, R * 1.05 * (0.6 + 0.4 * k), R * 0.5 * (0.6 + 0.4 * k), 0, 0, TAU); g.fill();
      }
      g.globalAlpha = alpha;
      drawBall(g, bx, by - R * 0.9, R, style, m.rot, m.squash || 0, t, this.theme);
      g.globalAlpha = 1;
    });
  }

  drawGem(gem, t) {
    const z = gem.z + 0.45 + Math.sin(t * 2.4 + gem.x) * 0.12;
    const [px, py] = project(gem.x, gem.y, z);
    if (!this.inView(px, py)) return;
    const col = this.theme.gem;
    this.sprite(gem.x, gem.y, gem.z, 40, 22, 10, (g) => {
      const [shx, shy] = project(gem.x, gem.y, gem.z);
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.beginPath(); g.ellipse(shx, shy, 8, 4, 0, 0, TAU); g.fill();
      // rotating octahedron
      const a = t * 2 + gem.x * 3;
      const r = 9, hgt = 13;
      const pts = [];
      for (let i = 0; i < 4; i++) {
        const ang = a + (i * Math.PI) / 2;
        pts.push([px + Math.cos(ang) * r, py + Math.sin(ang) * r * 0.35, Math.sin(ang)]);
      }
      const top = [px, py - hgt], bot = [px, py + hgt * 0.9];
      const order = [0, 1, 2, 3].sort((i, j) => pts[i][2] - pts[j][2]);
      for (const i of order) {
        const p1 = pts[i], p2 = pts[(i + 1) % 4];
        const lit = 0.75 + 0.45 * Math.cos(a + i * 1.57 + 0.8);
        g.fillStyle = rgb(shade(col, lit + 0.25));
        g.beginPath(); g.moveTo(top[0], top[1]); g.lineTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); g.closePath(); g.fill();
        g.fillStyle = rgb(shade(col, lit * 0.7));
        g.beginPath(); g.moveTo(bot[0], bot[1]); g.lineTo(p1[0], p1[1]); g.lineTo(p2[0], p2[1]); g.closePath(); g.fill();
      }
      // glint
      const tw = Math.max(0, Math.sin(t * 3 + gem.y * 5));
      if (tw > 0.7) {
        const s = (tw - 0.7) * 30;
        g.strokeStyle = 'rgba(255,255,255,0.9)';
        g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(px - 4 - s, py - 5); g.lineTo(px - 4 + s, py - 5); g.moveTo(px - 4, py - 5 - s); g.lineTo(px - 4, py - 5 + s); g.stroke();
      }
    });
  }

  drawFlag(cp, t) {
    const [px, py] = project(cp.x, cp.y, cp.z);
    if (!this.inView(px, py)) return;
    const col = cp.active ? '#4dffa6' : rgb(this.theme.check);
    this.sprite(cp.x, cp.y, cp.z, 60, 30, 6, (g) => {
      g.strokeStyle = '#ddd';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(px, py); g.lineTo(px, py - 48); g.stroke();
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(px, py - 48);
      for (let i = 0; i <= 6; i++) {
        const x = px + i * 4;
        g.lineTo(x, py - 48 + Math.sin(t * 6 - i * 0.8) * 2.5 * (i / 6));
      }
      for (let i = 6; i >= 0; i--) {
        const x = px + i * 4;
        g.lineTo(x, py - 34 + Math.sin(t * 6 - i * 0.8) * 2.5 * (i / 6));
      }
      g.closePath();
      g.fill();
      if (cp.active) {
        g.fillStyle = 'rgba(77,255,166,0.25)';
        g.beginPath(); g.ellipse(px, py, 16, 8, 0, 0, TAU); g.fill();
      }
    });
  }

  drawMuncher(e, t) {
    const [px, py] = project(e.x, e.y, e.z);
    if (!this.inView(px, py)) return;
    this.sprite(e.x, e.y, e.z, 50, 40, 10, (g) => {
      const dir = e.dir;
      const dx = (e.b[0] - e.a[0]) * dir, dy = (e.b[1] - e.a[1]) * dir;
      const [vx, vy] = [(dx - dy) * HW, (dx + dy) * HH];
      const vl = Math.hypot(vx, vy) || 1;
      const ux = vx / vl, uy = vy / vl;
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.beginPath(); g.ellipse(px, py, 22, 9, 0, 0, TAU); g.fill();
      // body segments from tail to head
      for (let i = 4; i >= 0; i--) {
        const off = (i - 1.5) * 7;
        const bob = Math.abs(Math.sin(e.phase - i * 0.7)) * 5;
        const sx = px - ux * off, sy = py - uy * off * 0.8 - 9 - bob;
        const r = i === 0 ? 11 : 9 - i * 0.6;
        const gr = g.createRadialGradient(sx - r * 0.3, sy - r * 0.4, 1, sx, sy, r);
        gr.addColorStop(0, '#d9ff8a');
        gr.addColorStop(0.6, i === 0 ? '#57d13a' : '#3fae2a');
        gr.addColorStop(1, '#1c5a14');
        g.fillStyle = gr;
        g.beginPath(); g.arc(sx, sy, r, 0, TAU); g.fill();
        if (i === 0) {
          const open = 0.2 + 0.8 * Math.abs(Math.sin(e.phase * 1.5));
          // mouth
          g.fillStyle = '#300';
          g.beginPath(); g.ellipse(sx + ux * 6, sy + 3, 6, 4 * open, 0, 0, TAU); g.fill();
          g.fillStyle = '#fff';
          for (let k = -1; k <= 1; k++) { g.beginPath(); g.moveTo(sx + ux * 6 + k * 3 - 1.5, sy + 3 - 4 * open); g.lineTo(sx + ux * 6 + k * 3 + 1.5, sy + 3 - 4 * open); g.lineTo(sx + ux * 6 + k * 3, sy + 3 - 4 * open + 2.5); g.fill(); }
          // eyes
          for (const s of [-1, 1]) {
            g.fillStyle = '#fff';
            g.beginPath(); g.arc(sx + s * 5, sy - 7, 4, 0, TAU); g.fill();
            g.fillStyle = '#111';
            g.beginPath(); g.arc(sx + s * 5 + ux * 1.5, sy - 7 + uy, 2, 0, TAU); g.fill();
          }
        }
      }
    });
  }

  drawBird(e, t) {
    const [px, py] = project(e.x, e.y, e.z);
    if (!this.inView(px, py)) return;
    const gz = e.z - e.alt;
    // shadow first, unmasked so it reads well
    this.sprite(e.x, e.y, gz, 30 + e.alt * ZH + 20, 40, 10, (g) => {
      const [sx, sy] = project(e.x, e.y, gz);
      g.fillStyle = `rgba(0,0,0,${0.3 / (1 + e.alt * 0.3)})`;
      g.beginPath(); g.ellipse(sx, sy, 16, 6, 0, 0, TAU); g.fill();
      const flap = Math.sin(e.flap);
      const face = Math.sign((e.vx - e.vy) || 1);
      g.save();
      g.translate(px, py);
      g.scale(face, 1);
      // wings
      g.fillStyle = '#c0392b';
      for (const s of [1, -1]) {
        g.beginPath();
        g.moveTo(-2, -2);
        g.quadraticCurveTo(-8, -14 * flap * s - 6, -22, -18 * flap * s - 2);
        g.quadraticCurveTo(-12, -2, -2, 2);
        g.fill();
      }
      // body
      const gr = g.createRadialGradient(-2, -4, 1, 0, 0, 12);
      gr.addColorStop(0, '#ff9a7a');
      gr.addColorStop(1, '#a3261a');
      g.fillStyle = gr;
      g.beginPath(); g.ellipse(0, 0, 13, 8, -0.15, 0, TAU); g.fill();
      g.fillStyle = '#ffc531';
      g.beginPath(); g.moveTo(11, -3); g.lineTo(19, 0); g.lineTo(11, 2); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(7, -3, 3, 0, TAU); g.fill();
      g.fillStyle = '#000';
      g.beginPath(); g.arc(8, -3, 1.5, 0, TAU); g.fill();
      g.restore();
    });
  }

  // ------------------------------------------------------------ particles

  burst(x, y, z, n, opts) {
    if (this.quality === 'low') n = Math.ceil(n / 3);
    const [px, py] = project(x, y, z);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const sp = (opts.speed || 80) * (0.3 + Math.random() * 0.7);
      this.particles.push({
        x: px + (opts.spread || 0) * (Math.random() - 0.5), y: py + (opts.spread || 0) * (Math.random() - 0.5) * 0.5,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.6 - (opts.up || 0) * Math.random(),
        g: opts.gravity ?? 200, life: 0, max: (opts.life || 0.8) * (0.6 + Math.random() * 0.4),
        size: (opts.size || 3) * (0.5 + Math.random()), color: opts.colors ? opts.colors[i % opts.colors.length] : opts.color || '#fff',
        type: opts.type || 'dot', rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 12, add: !!opts.additive,
      });
    }
    if (this.particles.length > 1500) this.particles.splice(0, this.particles.length - 1500);
  }

  floatText(x, y, z, text, color) {
    const [px, py] = project(x, y, z);
    this.particles.push({ x: px, y: py - 30, vx: 0, vy: -40, g: 0, life: 0, max: 1.1, size: 16, color: color || '#fff', type: 'text', text });
  }

  ring(x, y, z, color) {
    const [px, py] = project(x, y, z);
    this.particles.push({ x: px, y: py, vx: 0, vy: 0, g: 0, life: 0, max: 0.6, size: 10, color, type: 'ring' });
  }

  drawParticles(g, dt) {
    const ps = this.particles;
    let j = 0;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      p.life += dt;
      if (p.life >= p.max) continue;
      ps[j++] = p;
      p.vy += p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += (p.vr || 0) * dt;
      const k = 1 - p.life / p.max;
      if (!this.inView(p.x, p.y, 40)) continue;
      g.globalAlpha = Math.min(1, k * 1.5);
      if (p.add) g.globalCompositeOperation = 'lighter';
      switch (p.type) {
        case 'shard':
          g.save();
          g.translate(p.x, p.y);
          g.rotate(p.rot);
          g.fillStyle = p.color;
          g.beginPath(); g.moveTo(0, -p.size); g.lineTo(p.size * 0.7, p.size * 0.6); g.lineTo(-p.size * 0.6, p.size * 0.4); g.closePath(); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.5)';
          g.beginPath(); g.moveTo(0, -p.size); g.lineTo(p.size * 0.2, 0); g.lineTo(-p.size * 0.3, p.size * 0.2); g.closePath(); g.fill();
          g.restore();
          break;
        case 'text':
          g.font = `900 ${p.size}px Orbitron, sans-serif`;
          g.textAlign = 'center';
          g.lineWidth = 4;
          g.strokeStyle = 'rgba(0,0,0,0.6)';
          g.strokeText(tr(p.text), p.x, p.y);
          g.fillStyle = p.color;
          g.fillText(tr(p.text), p.x, p.y);
          break;
        case 'ring':
          g.strokeStyle = p.color;
          g.lineWidth = 3 * k;
          g.beginPath(); g.ellipse(p.x, p.y, p.size + (1 - k) * 50, (p.size + (1 - k) * 50) * 0.5, 0, 0, TAU); g.stroke();
          break;
        case 'spark':
          g.strokeStyle = p.color;
          g.lineWidth = p.size * 0.6;
          g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04); g.stroke();
          break;
        default:
          g.fillStyle = p.color;
          g.beginPath(); g.arc(p.x, p.y, p.size * (0.4 + 0.6 * k), 0, TAU); g.fill();
      }
      g.globalCompositeOperation = 'source-over';
    }
    ps.length = j;
    g.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------------------
// Ball drawing, shared by the game and the menus (marble preview).

const spotDirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const beachColors = ['#ff3b5c', '#ffd23f', '#2de2ff', '#2ee07a', '#a86bff', '#ffffff'];

function toCam(R, v) {
  // rotate a body-space vector into world space, then into camera space
  const wx = R[0] * v[0] + R[1] * v[1] + R[2] * v[2];
  const wy = R[3] * v[0] + R[4] * v[1] + R[5] * v[2];
  const wz = R[6] * v[0] + R[7] * v[1] + R[8] * v[2];
  return [
    wx * CAM_R[0] + wy * CAM_R[1] + wz * CAM_R[2],
    -(wx * CAM_U[0] + wy * CAM_U[1] + wz * CAM_U[2]),
    wx * CAM_F[0] + wy * CAM_F[1] + wz * CAM_F[2],
  ];
}

/** Draws a shaded, rolling marble centred at (cx, cy) with radius R. */
export function drawBall(g, cx, cy, R, style, rot, squash, t, theme) {
  const base = hex(style.color || '#2de2ff');
  const skin = style.skin || 'glass';
  g.save();
  g.translate(cx, cy + R);
  g.scale(1 + squash * 0.18, 1 - squash * 0.22);
  g.translate(0, -R);
  // body
  const gr = g.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.05, 0, 0, R);
  if (skin === 'chrome' || style.steel) {
    const sky = theme ? theme.sky : [[40, 40, 60], [90, 90, 120], [200, 200, 220]];
    const b0 = style.steel ? [90, 95, 110] : base;
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.2, rgb(mix(b0, sky[2], 0.5)));
    gr.addColorStop(0.55, rgb(shade(b0, 0.6)));
    gr.addColorStop(0.7, rgb(mix(shade(b0, 0.3), sky[0], 0.4)));
    gr.addColorStop(1, rgb(shade(b0, 0.85)));
  } else {
    gr.addColorStop(0, rgb(shade(base, 1.7)));
    gr.addColorStop(0.3, rgb(base));
    gr.addColorStop(0.82, rgb(shade(base, 0.42)));
    gr.addColorStop(1, rgb(shade(base, 0.62)));
  }
  g.fillStyle = gr;
  g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill();

  // surface pattern, rotating with the marble
  g.save();
  g.beginPath(); g.arc(0, 0, R * 0.985, 0, TAU); g.clip();
  if (rot) {
    if (skin === 'glass' || skin === 'cat') {
      // ribbons along great circles
      const bands = skin === 'cat' ? [[0, 0, 1]] : [[0, 0, 1], [0.7, 0.7, 0]];
      bands.forEach((ax, bi) => {
        const n = Math.hypot(...ax);
        const a = ax.map((c) => c / n);
        // two vectors perpendicular to a
        const p = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        let u = [a[1] * p[2] - a[2] * p[1], a[2] * p[0] - a[0] * p[2], a[0] * p[1] - a[1] * p[0]];
        const ul = Math.hypot(...u); u = u.map((c) => c / ul);
        const v = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];
        const pts = [];
        for (let i = 0; i <= 48; i++) {
          const th = (i / 48) * TAU;
          const w = [u[0] * Math.cos(th) + v[0] * Math.sin(th), u[1] * Math.cos(th) + v[1] * Math.sin(th), u[2] * Math.cos(th) + v[2] * Math.sin(th)];
          pts.push(toCam(rot, w));
        }
        g.lineCap = 'round';
        for (let i = 0; i < 48; i++) {
          const p1 = pts[i], p2 = pts[i + 1];
          if (p1[2] < -0.05 && p2[2] < -0.05) continue;
          const f = Math.max(0, (p1[2] + p2[2]) / 2);
          g.strokeStyle = skin === 'cat'
            ? rgb(bi === 0 ? shade(base, 1.5) : [255, 255, 255], 0.35 + 0.55 * f)
            : `rgba(255,255,255,${0.12 + 0.5 * f})`;
          g.lineWidth = R * (skin === 'cat' ? 0.42 : 0.16) * (0.5 + 0.5 * f);
          g.beginPath(); g.moveTo(p1[0] * R, p1[1] * R); g.lineTo(p2[0] * R, p2[1] * R); g.stroke();
        }
      });
    } else {
      spotDirs.forEach((d, i) => {
        const c = toCam(rot, d);
        if (c[2] < -0.3) return;
        const f = Math.max(0, c[2]);
        const rr = R * (skin === 'striped' ? 0.62 : 0.2);
        g.fillStyle = skin === 'striped' ? beachColors[i] : skin === 'chrome' ? `rgba(255,255,255,${0.25 * f})` : rgb(shade(base, 1.45), 0.65);
        g.globalAlpha = skin === 'striped' ? 0.35 + 0.6 * f : 0.4 + 0.6 * f;
        g.beginPath();
        // a spot on a sphere looks like an ellipse squashed towards the rim
        const ang = Math.atan2(c[1], c[0]);
        g.ellipse(c[0] * R, c[1] * R, rr * Math.max(0.15, f), rr, ang, 0, TAU);
        g.fill();
      });
      g.globalAlpha = 1;
    }
  }
  g.restore();

  // inner shading again for depth over the pattern
  const sh = g.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.3, 0, 0, R * 1.02);
  sh.addColorStop(0, 'rgba(0,0,0,0)');
  sh.addColorStop(0.85, 'rgba(0,0,0,0.22)');
  sh.addColorStop(1, 'rgba(0,0,0,0.45)');
  g.fillStyle = sh;
  g.beginPath(); g.arc(0, 0, R, 0, TAU); g.fill();
  // rim light
  g.strokeStyle = theme ? rgb(theme.edge, 0.35) : 'rgba(255,255,255,0.3)';
  g.lineWidth = Math.max(1, R * 0.07);
  g.beginPath(); g.arc(0, 0, R * 0.95, Math.PI * 0.1, Math.PI * 0.8); g.stroke();
  // speculars
  const sp = g.createRadialGradient(-R * 0.38, -R * 0.45, 0, -R * 0.38, -R * 0.45, R * 0.5);
  sp.addColorStop(0, 'rgba(255,255,255,0.95)');
  sp.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  sp.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sp;
  g.beginPath(); g.arc(-R * 0.38, -R * 0.45, R * 0.5, 0, TAU); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.95)';
  g.beginPath(); g.ellipse(-R * 0.42, -R * 0.5, R * 0.14, R * 0.09, -0.6, 0, TAU); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.beginPath(); g.ellipse(R * 0.35, R * 0.45, R * 0.18, R * 0.08, -0.6, 0, TAU); g.fill();
  g.restore();
}
