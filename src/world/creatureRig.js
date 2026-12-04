// World-map creature rig, ported from the v3 Husk Scuttler mockup (mockup/creature-anim 6df1ece):
// painted parts, planted-foot tetrapod gait, two-bone IK. No flipX snap — the body turns.
// Only types with top-down parts are rigged; others stay on the flat sprite.
import bodyUrl from '../art/world/creatures/scuttler/body.webp';
import femurUrl from '../art/world/creatures/scuttler/femur.webp';
import mandLUrl from '../art/world/creatures/scuttler/mandL.webp';
import headUrl from '../art/world/creatures/scuttler/head.webp';
import tibiaUrl from '../art/world/creatures/scuttler/tibia.webp';
import antAUrl from '../art/world/creatures/scuttler/antA.webp';
import antBUrl from '../art/world/creatures/scuttler/antB.webp';
import { MORE_PART_URLS, TYPED, buildTypedRig, tickTypedRig } from './moreRigs.js';

export const RIG_PART_URLS = {
  'rig-scuttler-body': bodyUrl,
  'rig-scuttler-femur': femurUrl,
  'rig-scuttler-mandL': mandLUrl,
  'rig-scuttler-head': headUrl,
  'rig-scuttler-tibia': tibiaUrl,
  'rig-scuttler-antA': antAUrl,
  'rig-scuttler-antB': antBUrl,
  ...MORE_PART_URLS,
};

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; }
function noise(t, s) { return Math.sin(t * 1.31 + s) * 0.5 + Math.sin(t * 2.73 + s * 1.7) * 0.3 + Math.sin(t * 5.17 + s * 0.37) * 0.2; }
const GROUP = (side, i) => ((i + (side > 0 ? 1 : 0)) % 2);

// Local units at k=1: x = right, y = forward. Tuned in the v3 mockup.
const SCUTTLER = {
  type: 'scuttler',
  k: 0.88,
  maxV: 28,
  turnRate: 2.8,
  shellW: 56, shellLen: 85, shellCY: -12, shellPivotY: 22,
  headW: 58, headY: 22, headTopY: 56, headTexW: 280, headTexH: 196,
  mandY: 54, mandX: 9, mandLen: 26, mandSplay: 0.28,
  antY: 42, antX: 11, antSeg: [15, 14],
  hipsY: [14, 5, -5, -15], hipX: 15,
  legAng: [0.62, 1.2, 1.85, 2.45],
  reach: [70, 68, 68, 74],
  L1: 32, L2: 62, femW: 7.2, tibW: 5.8,
};

const RIGS = { scuttler: SCUTTLER };
export const hasCreatureRig = (type) => !!RIGS[type] || TYPED.has(type);
export const RIG_CAP = 8;          // full IK ticks per frame (on-screen + close)
export const RIG_MIN_ZOOM = 0.48;  // below this, fall back to the flat cr-<type> billboard

function tex(scene, key) { return scene.textures.exists(key); }

export function buildCreatureRig(scene, type, seed = 1) {
  let rs = (seed >>> 0) || 1;
  const rnd = () => { rs = (Math.imul(rs ^ (rs >>> 15), 2246822519) + 0x6d2b79f5) >>> 0; return (rs >>> 8) / 16777216; };
  if (type !== 'scuttler') return buildTypedRig(scene, type, seed);
  const C = RIGS[type];
  if (!C || !tex(scene, 'rig-scuttler-body')) return null;
  const K = C.k;
  const img = (key, ox, oy) => scene.add.image(0, 0, key).setOrigin(ox, oy).setVisible(false);
  const legs = [];
  for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
    legs.push({
      side, i, group: GROUP(side, i),
      fem: img('rig-scuttler-femur', 0.5, 0.06).setFlipX(side < 0),
      tib: img('rig-scuttler-tibia', 0.5, 0.04).setFlipX(side < 0),
      stepping: false, st: 0, dur: 0.18, from: null, foot: { x: 0, y: 0 }, z: 0, jit: 0,
    });
  }
  const headH = C.headW * C.headTexH / C.headTexW;
  const rig = {
    type, C, k: K, scene,
    x: 0, y: 0, th: 0, v: 0, vx: 0, vy: 0, prevX: 0, prevY: 0, inited: false,
    t: 0, seed: seed * 7.3, rngT: 0, rnd, ph: rnd() * TAU,
    shellAng: 0, yaw: 0, lookAt: 0, breath: rnd() * TAU,
    mand: 0.1, mandT: 0.1, chewAt: 1, sway: 0, roll: 0, bodyZ: 9 * K, br: 0,
    ant: [-1, 1].map((side) => ({ side, tw: 0, tv: 0, next: 0.5 + rnd() * 1.5 })),
    nextShuffle: 1 + rnd() * 2, nextLook: 1,
    g0: scene.add.graphics().setVisible(false),
    gGlow: scene.add.graphics().setVisible(false),
    legs,
    mandL: img('rig-scuttler-mandL', 0.62, 0.96),
    mandR: img('rig-scuttler-mandL', 0.38, 0.96).setFlipX(true),
    head: img('rig-scuttler-head', 0.5, (C.headTopY - C.headY) / headH),
    shell: img('rig-scuttler-body', 0.5, (C.shellCY + C.shellLen / 2 - C.shellPivotY) / C.shellLen),
    antImg: [-1, 1].map(() => [img('rig-scuttler-antA', 0.5, 0.02), img('rig-scuttler-antB', 0.5, 0.02)]),
    shellBase: (C.shellW * K) / 256,
    headBase: (C.headW * K) / C.headTexW,
    shown: false,
  };
  rig.shell.setScale(rig.shellBase);
  rig.head.setScale(rig.headBase);
  const ms = (C.mandLen * K) / 120;
  rig.mandL.setScale(ms); rig.mandR.setScale(ms);
  rig.parts = [rig.shell, rig.head, rig.mandL, rig.mandR, ...rig.legs.flatMap((L) => [L.fem, L.tib]), ...rig.antImg.flat()];
  return rig;
}

function lw(rig, lx, ly, th = rig.th, ox = rig.x, oy = rig.y) {
  const c = Math.cos(th), s = Math.sin(th);
  return { x: ox + c * ly - s * lx, y: oy + s * ly + c * lx };
}
function hipLocal(rig, L) { const C = rig.C, K = rig.k; return { x: L.side * C.hipX * K, y: C.hipsY[L.i] * K }; }
function restLocal(rig, L) {
  const C = rig.C, K = rig.k, a = C.legAng[L.i], R = C.reach[L.i] * K, h = hipLocal(rig, L);
  return { x: h.x + L.side * Math.sin(a) * R * 0.92, y: h.y + Math.cos(a) * R * 0.92 };
}
function restWorld(rig, L, lead = 0) {
  const p = restLocal(rig, L), w = lw(rig, p.x, p.y);
  return { x: w.x + rig.vx * lead, y: w.y + rig.vy * lead };
}
function startStep(L, dur, jitter = 0) {
  L.stepping = true; L.st = 0; L.dur = dur; L.from = { x: L.foot.x, y: L.foot.y }; L.jit = jitter;
}

function placeFeet(rig) {
  for (const L of rig.legs) L.foot = restWorld(rig, L, 0);
}

function updateLegs(rig, dt) {
  const K = rig.k, speedF = clamp(rig.v / rig.C.maxV, 0, 1), turning = Math.abs(rig.angVel || 0);
  const dur = lerp(0.2, 0.13, speedF);
  const lead = dur * 0.9;
  const moving = rig.v > 3 * K || turning > 0.15;
  const thresh = moving ? lerp(7, 13, speedF) * K : 99 * K;
  const steppingGroup = rig.legs.filter((l) => l.stepping).map((l) => l.group);
  for (const L of rig.legs) {
    if (L.stepping) continue;
    const des = restWorld(rig, L, lead), err = Math.hypot(des.x - L.foot.x, des.y - L.foot.y);
    if (err > thresh && !steppingGroup.includes(1 - L.group)) {
      for (const M of rig.legs) if (M.group === L.group && !M.stepping) {
        const d2 = restWorld(rig, M, lead);
        if (Math.hypot(d2.x - M.foot.x, d2.y - M.foot.y) > thresh * 0.45) startStep(M, dur * (0.9 + Math.random() * 0.2));
      }
      steppingGroup.push(L.group);
    }
  }
  for (const L of rig.legs) {
    if (L.stepping) {
      L.st += dt; const p = clamp(L.st / L.dur, 0, 1);
      const des = restWorld(rig, L, lead);
      if (L.jit) { des.x += L.jit; des.y += L.jit * 0.6; }
      const e = smooth(p);
      L.foot.x = lerp(L.from.x, des.x, e);
      L.foot.y = lerp(L.from.y, des.y, e);
      L.z = Math.sin(Math.PI * p) * (5 + 4 * speedF) * K;
      if (p >= 1) { L.stepping = false; L.z = 0; }
    } else L.z = Math.max(0, L.z - dt * 60);
  }
}

function updateBody(rig, dt, idle) {
  const K = rig.k;
  const swingA = rig.legs.filter((l) => l.group === 0 && l.stepping).reduce((s, l) => s + Math.sin(Math.PI * clamp(l.st / l.dur, 0, 1)), 0) / 4;
  const swingB = rig.legs.filter((l) => l.group === 1 && l.stepping).reduce((s, l) => s + Math.sin(Math.PI * clamp(l.st / l.dur, 0, 1)), 0) / 4;
  rig.sway = lerp(rig.sway, (swingA - swingB) * 1.6 * K, clamp(dt * 14, 0, 1));
  rig.roll = (rig.sway / K) * 0.035;
  const bob = (swingA + swingB) * 1.4 * K;
  rig.breath += dt * TAU * (rig.v > 5 ? 0.9 : 0.42);
  rig.br = Math.sin(rig.breath);
  rig.bodyZ = (9 + bob) * K;
  rig.shellAng += angDiff(rig.shellAng, rig.th) * clamp(dt * 5.5, 0, 1);
  const lag = clamp(angDiff(rig.th, rig.shellAng), -0.35, 0.35);
  rig.shellAng = rig.th + lag;
  // Smooth head look: two slow sines with a per-rig phase (no random snaps).
  if (idle) rig.lookAt = 0.34 * Math.sin(TAU * rig.t / 5.3 + rig.ph) + 0.1 * Math.sin(TAU * rig.t / 2.1 + rig.ph * 1.7);
  rig.yaw += (rig.lookAt - rig.yaw) * clamp(dt * 5, 0, 1);
  if (rig.t > rig.chewAt) {
    rig.mandT = rig.mandT > 0.15 ? 0.05 : 0.18 + rig.rnd() * 0.12;
    rig.chewAt = rig.t + (rig.v > 5 ? 0.6 : 0.25 + rig.rnd() * 0.9);
  }
  rig.mand += (rig.mandT - rig.mand) * clamp(dt * 9, 0, 1);
  for (const A of rig.ant) {
    if (rig.t > A.next) { A.tv += (rig.rnd() - 0.35) * (rig.v > 5 ? 6 : 14); A.next = rig.t + (rig.v > 5 ? 0.4 + rig.rnd() * 0.8 : 0.3 + rig.rnd() * 1.6); }
    A.tv += (-90 * A.tw - 9 * A.tv) * dt; A.tw += A.tv * dt;
  }
  if (idle && rig.t > rig.nextShuffle) {
    const L = rig.legs[Math.floor(rig.rnd() * 8)];
    if (!L.stepping) startStep(L, 0.22, (rig.rnd() - 0.5) * 7 * K);
    rig.nextShuffle = rig.t + 1.2 + rig.rnd() * 1.4;
  }
}

function seg(img, a, b, w, depth) {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  img.setPosition(a.x, a.y).setRotation(Math.atan2(dy, dx) - Math.PI / 2)
    .setScale(w / img.width, (len * 1.08) / img.height).setDepth(depth).setVisible(true);
}
function ellipseRot(g, cx, cy, rx, ry, ang) {
  const n = 16, pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU, x = Math.cos(t) * ry, y = Math.sin(t) * rx;
    pts.push({ x: cx + Math.cos(ang) * y - Math.sin(ang) * x, y: cy + Math.sin(ang) * y + Math.cos(ang) * x });
  }
  g.fillPoints(pts, true);
}

function drawRig(rig, depthBase, tint) {
  const C = rig.C, K = rig.k, th = rig.th, z = rig.bodyZ;
  const sway = rig.sway || 0;
  const bp = { x: rig.x - Math.sin(th) * sway, y: rig.y + Math.cos(th) * sway };
  const LX = 0.55, LY = 0.75;
  const depth = depthBase;
  const g0 = rig.g0; g0.clear(); g0.setVisible(true).setDepth(depth);
  const c = Math.cos(rig.shellAng), sn = Math.sin(rig.shellAng);
  const shp = { x: bp.x + LX * z, y: bp.y + LY * z };
  for (let i = 5; i >= 1; i--) {
    const f = 0.6 + i * 0.12; g0.fillStyle(0x000000, 0.075);
    ellipseRot(g0, shp.x + c * (C.shellCY * K), shp.y + sn * (C.shellCY * K), 44 * K * f, 29 * K * f * 0.85, rig.shellAng);
  }
  const hipZ = z * 0.85, up = 0.35;
  for (const L of rig.legs) {
    const hl = hipLocal(rig, L), H = lw(rig, hl.x, hl.y, th, bp.x, bp.y);
    const F = L.foot;
    let dx = F.x - H.x, dy = F.y - H.y, d = Math.hypot(dx, dy) || 1;
    const L1 = C.L1 * K, L2 = C.L2 * K, dd = clamp(d, Math.abs(L1 - L2) + 1, L1 + L2 - 0.5);
    const ux = dx / d, uy = dy / d, outer = th + L.side * Math.PI / 2;
    const a1 = clamp((L1 * L1 - L2 * L2 + dd * dd) / (2 * dd), 0, L1), hK = Math.sqrt(Math.max(0, L1 * L1 - a1 * a1));
    const Kn = { x: H.x + ux * a1 + Math.cos(outer) * hK * 0.3, y: H.y + uy * a1 + Math.sin(outer) * hK * 0.3 };
    const Fe = d > dd ? { x: H.x + ux * dd, y: H.y + uy * dd } : F;
    const kneeZ = hipZ + hK * 0.7 + L.z * 0.6;
    const Hs = { x: H.x, y: H.y - hipZ * up }, Ks = { x: Kn.x, y: Kn.y - kneeZ * up }, Fs = { x: Fe.x, y: Fe.y - L.z * up };
    g0.lineStyle(3.2 * K, 0x000000, 0.22);
    g0.beginPath(); g0.moveTo(H.x + LX * hipZ, H.y + LY * hipZ); g0.lineTo(Kn.x + LX * kneeZ, Kn.y + LY * kneeZ); g0.lineTo(Fe.x + LX * L.z, Fe.y + LY * L.z); g0.strokePath();
    g0.fillStyle(0x000000, 0.18); g0.fillCircle(Fe.x + LX * L.z, Fe.y + LY * L.z, 1.6 * K);
    seg(L.fem, Hs, Ks, C.femW * K, depth + 0.1);
    seg(L.tib, Ks, Fs, C.tibW * K, depth + 0.11);
    if (tint != null) { L.fem.setTint(tint); L.tib.setTint(tint); }
  }
  const hy = th + rig.yaw * 0.8;
  const neck = lw(rig, 0, C.headY * K, th, bp.x, bp.y - z * 0.35);
  rig.head.setPosition(neck.x, neck.y).setRotation(hy + Math.PI / 2).setDepth(depth + 0.2)
    .setScale(rig.headBase).setVisible(true);
  const mL = lw(rig, -C.mandX * K, C.mandY * K - C.headY * K, hy, neck.x, neck.y);
  const mR = lw(rig, C.mandX * K, C.mandY * K - C.headY * K, hy, neck.x, neck.y);
  rig.mandL.setPosition(mL.x, mL.y).setRotation(hy + Math.PI / 2 - rig.mand - C.mandSplay).setDepth(depth + 0.32).setVisible(true);
  rig.mandR.setPosition(mR.x, mR.y).setRotation(hy + Math.PI / 2 + rig.mand + C.mandSplay).setDepth(depth + 0.32).setVisible(true);
  const waist = lw(rig, 0, C.shellPivotY * K, th, bp.x, bp.y - z * 0.4);
  const br = rig.br, bs = rig.v > 5 ? 0.008 : 0.04;
  rig.shell.setPosition(waist.x, waist.y).setRotation(rig.shellAng + Math.PI / 2 + rig.roll).setDepth(depth + 0.3)
    .setScale(rig.shellBase * (1 + br * bs) * (1 - Math.abs(rig.roll) * 0.6), rig.shellBase * (1 + br * bs * 0.5))
    .setVisible(true);
  const gGlow = rig.gGlow; gGlow.clear(); gGlow.setVisible(true).setDepth(depth + 0.25);
  const speedF = clamp(rig.v / rig.C.maxV, 0, 1);
  rig.ant.forEach((A, ai) => {
    let p = lw(rig, A.side * C.antX * K, C.antY * K - C.headY * K, hy, neck.x, neck.y);
    let ang = hy + A.side * (0.42 + 0.12 * noise(rig.t * 0.9, rig.seed + A.side * 3)) + A.tw * A.side
      + Math.sin(rig.t * 7 + (A.side > 0 ? Math.PI : 0)) * 0.22 * speedF;
    const pts = [p];
    C.antSeg.forEach((len, j) => {
      ang += A.side * (0.22 + 0.12 * noise(rig.t * (1.6 + j), rig.seed + j + A.side)) * (j ? 1 : 0.3);
      p = { x: p.x + Math.cos(ang) * len * K, y: p.y + Math.sin(ang) * len * K }; pts.push(p);
    });
    const [ia, ib] = rig.antImg[ai];
    seg(ia, pts[0], pts[1], 4.4 * K, depth + 0.22);
    seg(ib, pts[1], pts[2], 4.0 * K, depth + 0.22);
    const tip = pts[2];
    gGlow.fillStyle(0x7af3e4, 0.45).fillCircle(tip.x, tip.y, 2.2 * K);
    gGlow.fillStyle(0xe8fffc, 0.9).fillCircle(tip.x, tip.y, 1.05 * K);
  });
  if (tint != null) {
    rig.head.setTint(tint); rig.shell.setTint(tint); rig.mandL.setTint(tint); rig.mandR.setTint(tint);
    for (const a of rig.antImg.flat()) a.setTint(tint);
  }
}

export function hideCreatureRig(rig) {
  if (!rig || !rig.shown && !rig.g0.visible) return;
  rig.shown = false;
  for (const p of rig.parts) if (p.active) p.setVisible(false);
  if (rig.g0.active) { rig.g0.clear(); rig.g0.setVisible(false); }
  if (rig.gGlow.active) { rig.gGlow.clear(); rig.gGlow.setVisible(false); }
}

export function tickCreatureRig(rig, o) {
  if (rig.type !== 'scuttler') return tickTypedRig(rig, o);
  const dt = o.dt, idle = !o.walking && Math.hypot(o.vx, o.vy) < 2;
  rig.t += dt;
  rig.x = o.x; rig.y = o.y;
  if (!rig.inited) { rig.th = o.wantTh ?? 0; rig.shellAng = rig.th; placeFeet(rig); rig.inited = true; rig.prevX = o.x; rig.prevY = o.y; }
  const vx = o.vx, vy = o.vy;
  rig.vx = vx; rig.vy = vy; rig.v = Math.hypot(vx, vy);
  let wantTh = o.wantTh;
  if (wantTh == null && rig.v > 4) wantTh = Math.atan2(vy, vx);
  if (wantTh != null) {
    const dth = angDiff(rig.th, wantTh);
    const turn = rig.C.turnRate * dt * (idle ? 1 : 0.4 + 0.6 * clamp(rig.v / rig.C.maxV, 0, 1));
    rig.th += clamp(dth, -turn, turn);
    rig.lookAt = clamp(dth * 0.9, -0.4, 0.4);
  }
  rig.angVel = (rig.th - (rig.prevTh ?? rig.th)) / Math.max(dt, 1e-4);
  rig.prevTh = rig.th;
  updateLegs(rig, dt);
  updateBody(rig, dt, idle);
  drawRig(rig, o.depth, o.tint);
  rig.shown = true;
}

export function destroyCreatureRig(rig) {
  if (!rig) return;
  for (const p of rig.parts) if (p?.active) p.destroy();
  if (rig.g0?.active) rig.g0.destroy();
  if (rig.gGlow?.active) rig.gGlow.destroy();
}
