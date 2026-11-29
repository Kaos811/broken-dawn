// Top-down rigs for Drone, Hound, Golem, Dusk Wyrm and Behemoth.
// Scuttler gait stays in creatureRig.js and is not altered here.
import droneBody from '../art/world/creatures/drone/body.webp';
import droneHead from '../art/world/creatures/drone/head.webp';
import droneWing from '../art/world/creatures/drone/wing.webp';
import droneNub from '../art/world/creatures/drone/nub.webp';
import houndBody from '../art/world/creatures/hound/body.webp';
import houndHead from '../art/world/creatures/hound/head.webp';
import houndLegU from '../art/world/creatures/hound/legU.webp';
import houndLegL from '../art/world/creatures/hound/legL.webp';
import houndTail from '../art/world/creatures/hound/tail.webp';
import golemBody from '../art/world/creatures/golem/body.webp';
import golemHead from '../art/world/creatures/golem/head.webp';
import golemLegU from '../art/world/creatures/golem/legU.webp';
import golemLegL from '../art/world/creatures/golem/legL.webp';
import golemCrystal from '../art/world/creatures/golem/crystal.webp';
import wyrmHead from '../art/world/creatures/wyrm/head.webp';
import wyrmSeg from '../art/world/creatures/wyrm/seg.webp';
import wyrmTail from '../art/world/creatures/wyrm/tail.webp';
import wyrmLeg from '../art/world/creatures/wyrm/leg.webp';
import behBody from '../art/world/creatures/behemoth/body.webp';
import behHead from '../art/world/creatures/behemoth/head.webp';
import behHorn from '../art/world/creatures/behemoth/horn.webp';
import behLegU from '../art/world/creatures/behemoth/legU.webp';
import behLegL from '../art/world/creatures/behemoth/legL.webp';
import behCrystal from '../art/world/creatures/behemoth/crystal.webp';

export const MORE_PART_URLS = {
  'rig-drone-body': droneBody, 'rig-drone-head': droneHead, 'rig-drone-wing': droneWing, 'rig-drone-nub': droneNub,
  'rig-hound-body': houndBody, 'rig-hound-head': houndHead, 'rig-hound-legU': houndLegU, 'rig-hound-legL': houndLegL, 'rig-hound-tail': houndTail,
  'rig-golem-body': golemBody, 'rig-golem-head': golemHead, 'rig-golem-legU': golemLegU, 'rig-golem-legL': golemLegL, 'rig-golem-crystal': golemCrystal,
  'rig-wyrm-head': wyrmHead, 'rig-wyrm-seg': wyrmSeg, 'rig-wyrm-tail': wyrmTail, 'rig-wyrm-leg': wyrmLeg,
  'rig-behemoth-body': behBody, 'rig-behemoth-head': behHead, 'rig-behemoth-horn': behHorn,
  'rig-behemoth-legU': behLegU, 'rig-behemoth-legL': behLegL, 'rig-behemoth-crystal': behCrystal,
};

export const TYPED = new Set(['drone', 'hound', 'golem', 'wyrm', 'behemoth']);

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; }

// Local units at k=1: x = right, y = forward. Footprints stay near WorldScene CR_W.
const CFG = {
  drone: { k: 0.95, maxV: 16, turnRate: 3.2, bodyW: 38, bodyL: 78, headW: 32, hover: 15, wingW: 54, wingL: 20 },
  hound: {
    k: 1.0, maxV: 30, turnRate: 2.6, bodyW: 40, bodyL: 84, headW: 42, tailL: 44, hipX: 15,
    hipsY: [20, -22], legAng: [0.65, 2.45], reach: [38, 40], L1: 20, L2: 24, femW: 8, tibW: 6.4,
  },
  golem: {
    k: 1.08, maxV: 14, turnRate: 1.55, bodyW: 62, bodyL: 60, headW: 38, hipX: 22,
    hipsY: [16, -16], legAng: [0.85, 2.28], reach: [36, 36], L1: 22, L2: 26, femW: 12, tibW: 11,
    heavy: true, dust: 1,
  },
  behemoth: {
    k: 2.15, maxV: 11, turnRate: 1.3, bodyW: 70, bodyL: 68, headW: 44, hipX: 26,
    hipsY: [20, -20], legAng: [0.9, 2.25], reach: [40, 40], L1: 28, L2: 32, femW: 14, tibW: 13,
    heavy: true, dust: 1.4, horns: true,
  },
  wyrm: { k: 0.82, maxV: 18, turnRate: 2.2, headW: 38, segW: 30, segLen: 20, tailLen: 34, nSeg: 5, legL: 15 },
};

function img(scene, key, ox, oy) {
  return scene.add.image(0, 0, key).setOrigin(ox, oy).setVisible(false);
}
function lw(th, lx, ly, ox, oy) {
  const c = Math.cos(th), s = Math.sin(th);
  return { x: ox + c * ly - s * lx, y: oy + s * ly + c * lx };
}
function seg(im, a, b, w, depth) {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  im.setPosition(a.x, a.y).setRotation(Math.atan2(dy, dx) - Math.PI / 2)
    .setScale(w / im.width, (len * 1.08) / im.height).setDepth(depth).setVisible(true);
}
function ellipseRot(g, cx, cy, rx, ry, ang) {
  const n = 16, pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU, x = Math.cos(t) * ry, y = Math.sin(t) * rx;
    pts.push({ x: cx + Math.cos(ang) * y - Math.sin(ang) * x, y: cy + Math.sin(ang) * y + Math.cos(ang) * x });
  }
  g.fillPoints(pts, true);
}
function tintAll(parts, tint) {
  if (tint == null) return;
  for (const p of parts) if (p?.active && p.setTint) p.setTint(tint);
}

function tickHeading(rig, o) {
  const dt = o.dt, idle = !o.walking && Math.hypot(o.vx, o.vy) < 2;
  rig.t += dt;
  rig.x = o.x; rig.y = o.y;
  const vx = o.vx, vy = o.vy;
  rig.vx = vx; rig.vy = vy; rig.v = Math.hypot(vx, vy);
  if (!rig.inited) { rig.th = o.wantTh ?? (rig.v > 2 ? Math.atan2(vy, vx) : 0); rig.inited = true; }
  let wantTh = o.wantTh;
  if (wantTh == null && rig.v > 4) wantTh = Math.atan2(vy, vx);
  if (wantTh != null) {
    const dth = angDiff(rig.th, wantTh);
    const turn = rig.C.turnRate * dt * (idle ? 1 : 0.4 + 0.6 * clamp(rig.v / rig.C.maxV, 0, 1));
    rig.th += clamp(dth, -turn, turn);
  }
  rig.angVel = (rig.th - (rig.prevTh ?? rig.th)) / Math.max(dt, 1e-4);
  rig.prevTh = rig.th;
  return idle;
}

// ---------- shared quadruped planted IK (hound trot / heavy walk) ----------
function hipLocal(C, K, L) { return { x: L.side * C.hipX * K, y: C.hipsY[L.i] * K }; }
function restLocal(C, K, L) {
  const a = C.legAng[L.i], R = C.reach[L.i] * K, h = hipLocal(C, K, L);
  return { x: h.x + L.side * Math.sin(a) * R * 0.92, y: h.y + Math.cos(a) * R * 0.92 };
}
function restWorld(rig, L, lead = 0) {
  const p = restLocal(rig.C, rig.k, L), w = lw(rig.th, p.x, p.y, rig.x, rig.y);
  return { x: w.x + rig.vx * lead, y: w.y + rig.vy * lead };
}
function startStep(L, dur, jitter = 0) {
  L.stepping = true; L.st = 0; L.dur = dur; L.from = { x: L.foot.x, y: L.foot.y }; L.jit = jitter;
}
function placeFeet(rig) { for (const L of rig.legs) L.foot = restWorld(rig, L, 0); }

function updateQuadLegs(rig, dt, heavy) {
  const K = rig.k, C = rig.C, speedF = clamp(rig.v / C.maxV, 0, 1), turning = Math.abs(rig.angVel || 0);
  const dur = heavy ? lerp(0.42, 0.28, speedF) : lerp(0.2, 0.13, speedF);
  const lead = dur * 0.85;
  const moving = rig.v > (heavy ? 2.2 : 3) * K || turning > 0.12;
  const thresh = moving ? lerp(heavy ? 9 : 6, heavy ? 16 : 11, speedF) * K : 99 * K;
  const steppingGroup = rig.legs.filter((l) => l.stepping).map((l) => l.group);
  for (const L of rig.legs) {
    if (L.stepping) continue;
    const des = restWorld(rig, L, lead), err = Math.hypot(des.x - L.foot.x, des.y - L.foot.y);
    if (err > thresh && !steppingGroup.includes(1 - L.group)) {
      for (const M of rig.legs) if (M.group === L.group && !M.stepping) {
        const d2 = restWorld(rig, M, lead);
        if (Math.hypot(d2.x - M.foot.x, d2.y - M.foot.y) > thresh * 0.4) startStep(M, dur * (0.92 + Math.random() * 0.16));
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
      L.z = Math.sin(Math.PI * p) * (heavy ? 3 + 2 * speedF : 5 + 4 * speedF) * K;
      if (p >= 1) {
        L.stepping = false; L.z = 0;
        if (heavy && rig.dust) spawnDust(rig, L.foot.x, L.foot.y, (C.dust ?? 1) * K);
      }
    } else L.z = Math.max(0, L.z - dt * 60);
  }
}

function spawnDust(rig, x, y, s) {
  rig.dust.push({ x, y, t: 0, life: 0.32 + Math.random() * 0.12, r: 4 * s, a: 0.28 });
  if (rig.dust.length > 10) rig.dust.shift();
}
function drawDust(rig, g, depth) {
  if (!rig.dust?.length) return;
  g.setDepth(depth);
  const left = [];
  for (const d of rig.dust) {
    d.t += 1 / 60;
    const u = d.t / d.life;
    if (u >= 1) continue;
    left.push(d);
    const a = d.a * (1 - u) * (1 - u);
    g.fillStyle(0x000000, a);
    g.fillCircle(d.x, d.y, d.r * (1 + u * 1.6));
  }
  rig.dust = left;
}

function drawIkLegs(rig, depth, tint, bodyX, bodyY) {
  const C = rig.C, K = rig.k, th = rig.th, up = 0.32;
  const g0 = rig.g0;
  for (const L of rig.legs) {
    const hl = hipLocal(C, K, L), H = lw(th, hl.x, hl.y, bodyX, bodyY);
    const F = L.foot;
    let dx = F.x - H.x, dy = F.y - H.y, d = Math.hypot(dx, dy) || 1;
    const L1 = C.L1 * K, L2 = C.L2 * K, dd = clamp(d, Math.abs(L1 - L2) + 1, L1 + L2 - 0.5);
    const ux = dx / d, uy = dy / d, outer = th + L.side * Math.PI / 2;
    const a1 = clamp((L1 * L1 - L2 * L2 + dd * dd) / (2 * dd), 0, L1), hK = Math.sqrt(Math.max(0, L1 * L1 - a1 * a1));
    const Kn = { x: H.x + ux * a1 + Math.cos(outer) * hK * 0.35, y: H.y + uy * a1 + Math.sin(outer) * hK * 0.35 };
    const Fe = d > dd ? { x: H.x + ux * dd, y: H.y + uy * dd } : F;
    const Hs = { x: H.x, y: H.y - 2 * up }, Ks = { x: Kn.x, y: Kn.y - (hK * 0.25 + L.z) * up }, Fs = { x: Fe.x, y: Fe.y - L.z * up };
    g0.lineStyle(2.4 * K, 0x000000, 0.18);
    g0.beginPath(); g0.moveTo(H.x, H.y); g0.lineTo(Kn.x, Kn.y); g0.lineTo(Fe.x, Fe.y); g0.strokePath();
    seg(L.fem, Hs, Ks, C.femW * K, depth + 0.1);
    seg(L.tib, Ks, Fs, C.tibW * K, depth + 0.11);
    if (tint != null) { L.fem.setTint(tint); L.tib.setTint(tint); }
  }
}

function makeQuadLegs(scene, type, keyU, keyL) {
  const legs = [];
  for (const side of [-1, 1]) for (let i = 0; i < 2; i++) {
    // trot: FL+HR together (group 0), FR+HL together (group 1)
    const group = (side < 0 ? 0 : 1) ^ i;
    legs.push({
      side, i, group,
      fem: img(scene, keyU, 0.5, 0.06).setFlipX(side < 0),
      tib: img(scene, keyL, 0.5, 0.04).setFlipX(side < 0),
      stepping: false, st: 0, dur: 0.2, from: null, foot: { x: 0, y: 0 }, z: 0, jit: 0,
    });
  }
  return legs;
}

// ---------- builders ----------
function buildDrone(scene, seed) {
  const C = CFG.drone, K = C.k;
  const body = img(scene, 'rig-drone-body', 0.5, 0.55);
  const head = img(scene, 'rig-drone-head', 0.5, 0.82);
  const nubs = [-1, 1].map((s) => img(scene, 'rig-drone-nub', 0.5, 0.5));
  const wings = [0, 1, 2, 3].map((i) => img(scene, 'rig-drone-wing', 0.08, 0.5).setFlipY(i % 2 === 1));
  const rig = {
    type: 'drone', C, k: K, scene, x: 0, y: 0, th: 0, v: 0, vx: 0, vy: 0, inited: false, t: 0, seed,
    body, head, nubs, wings,
    g0: scene.add.graphics().setVisible(false),
    gGlow: scene.add.graphics().setVisible(false),
    shown: false, hover: C.hover * K, roll: 0, pitch: 0,
  };
  rig.parts = [body, head, ...nubs, ...wings];
  return rig;
}

function buildQuad(scene, type, seed) {
  const C = CFG[type], K = C.k;
  const legs = makeQuadLegs(scene, type, `rig-${type}-legU`, `rig-${type}-legL`);
  const body = img(scene, `rig-${type}-body`, 0.5, 0.5);
  const head = img(scene, `rig-${type}-head`, 0.5, 0.88);
  const tail = type === 'hound' ? img(scene, 'rig-hound-tail', 0.5, 0.02) : null;
  const horns = C.horns ? [-1, 1].map((s) => img(scene, 'rig-behemoth-horn', 0.45, 0.95).setFlipX(s < 0)) : [];
  const crystals = [];
  if (type === 'golem') crystals.push(img(scene, 'rig-golem-crystal', 0.5, 0.9));
  if (type === 'behemoth') {
    crystals.push(img(scene, 'rig-behemoth-crystal', 0.5, 0.9));
    crystals.push(img(scene, 'rig-behemoth-crystal', 0.5, 0.9).setScale(0.7));
  }
  const rig = {
    type, C, k: K, scene, x: 0, y: 0, th: 0, v: 0, vx: 0, vy: 0, inited: false, t: 0, seed,
    body, head, tail, horns, crystals, legs,
    sway: 0, roll: 0, yaw: 0, lookAt: 0, bodyZ: 4 * K, nextShuffle: 1 + Math.random(), nextLook: 1 + Math.random(),
    dust: C.dust ? [] : null,
    g0: scene.add.graphics().setVisible(false),
    gGlow: scene.add.graphics().setVisible(false),
    shown: false,
  };
  rig.parts = [body, head, tail, ...horns, ...crystals, ...legs.flatMap((L) => [L.fem, L.tib])].filter(Boolean);
  return rig;
}

function buildWyrm(scene, seed) {
  const C = CFG.wyrm, K = C.k;
  const head = img(scene, 'rig-wyrm-head', 0.5, 0.8);
  const segs = [];
  for (let i = 0; i < C.nSeg; i++) segs.push(img(scene, 'rig-wyrm-seg', 0.5, 0.5));
  const tail = img(scene, 'rig-wyrm-tail', 0.5, 0.08);
  const legs = [];
  for (let i = 0; i < C.nSeg; i++) {
    legs.push({ i, side: -1, im: img(scene, 'rig-wyrm-leg', 0.5, 0.06) });
    legs.push({ i, side: 1, im: img(scene, 'rig-wyrm-leg', 0.5, 0.06).setFlipX(true) });
  }
  const chain = [];
  for (let i = 0; i < C.nSeg + 2; i++) chain.push({ x: 0, y: 0, th: 0, wx: 0, wy: 0 });
  const rig = {
    type: 'wyrm', C, k: K, scene, x: 0, y: 0, th: 0, v: 0, vx: 0, vy: 0, inited: false, t: 0, seed,
    head, segs, tail, legs, chain,
    g0: scene.add.graphics().setVisible(false),
    gGlow: scene.add.graphics().setVisible(false),
    shown: false,
  };
  rig.parts = [head, tail, ...segs, ...legs.map((L) => L.im)];
  return rig;
}

export function buildTypedRig(scene, type, seed = 1) {
  if (!TYPED.has(type) || !scene.textures.exists(`rig-${type === 'wyrm' ? 'wyrm-head' : type + (type === 'drone' || type === 'hound' || type === 'golem' || type === 'behemoth' ? '-body' : '')}`)) {
    // explicit texture checks below
  }
  const need = {
    drone: 'rig-drone-body', hound: 'rig-hound-body', golem: 'rig-golem-body',
    wyrm: 'rig-wyrm-head', behemoth: 'rig-behemoth-body',
  }[type];
  if (!need || !scene.textures.exists(need)) return null;
  if (type === 'drone') return buildDrone(scene, seed);
  if (type === 'wyrm') return buildWyrm(scene, seed);
  return buildQuad(scene, type, seed);
}

// ---------- ticks / draws ----------
function drawShadow(g, x, y, rx, ry, ang, depth, a = 0.22) {
  g.clear(); g.setVisible(true).setDepth(depth);
  g.fillStyle(0x000000, a);
  ellipseRot(g, x, y, rx, ry, ang);
}

function tickDrone(rig, o, idle) {
  const C = rig.C, K = rig.k, dt = o.dt, depth = o.depth, tint = o.tint;
  const speedF = clamp(rig.v / C.maxV, 0, 1);
  rig.hover = (C.hover + Math.sin(rig.t * 3.2 + rig.seed) * 3.5 + speedF * 2) * K;
  const wantPitch = speedF * 0.28;
  const wantRoll = clamp((rig.angVel || 0) * 0.12, -0.28, 0.28);
  rig.pitch = lerp(rig.pitch ?? 0, wantPitch, clamp(dt * 6, 0, 1));
  rig.roll = lerp(rig.roll ?? 0, wantRoll, clamp(dt * 5, 0, 1));
  const th = rig.th;
  const lift = rig.hover;
  const bx = rig.x + Math.cos(th) * rig.pitch * 4 * K;
  const by = rig.y + Math.sin(th) * rig.pitch * 4 * K - lift * 0.28;
  // shadow on the ground (not lifted)
  const shX = rig.x + 3 * K, shY = rig.y + 2 * K;
  const shA = 0.18 + 0.1 * (1 - clamp(lift / (22 * K), 0, 1));
  drawShadow(rig.g0, shX, shY, 22 * K * (1 + 0.15 * (lift / (16 * K))), 12 * K, th, depth, shA);
  const rot = th + Math.PI / 2 + rig.roll;
  rig.body.setPosition(bx, by).setRotation(rot)
    .setScale((C.bodyW * K) / rig.body.width, (C.bodyL * K * (1 - rig.pitch * 0.25)) / rig.body.height)
    .setDepth(depth + 0.3).setVisible(true);
  const neck = lw(th, 0, C.bodyL * 0.38 * K * (1 - rig.pitch * 0.2), bx, by);
  rig.head.setPosition(neck.x, neck.y).setRotation(rot + Math.sin(rig.t * 1.6) * 0.05)
    .setScale((C.headW * K) / rig.head.width).setDepth(depth + 0.35).setVisible(true);
  // wings flutter
  rig.wings.forEach((w, i) => {
    const side = i < 2 ? -1 : 1;
    const hind = i % 2;
    const base = lw(th, side * 14 * K, (8 - hind * 10) * K, bx, by);
    const flap = Math.sin(rig.t * (idle ? 16 : 26) + i * 0.9 + rig.seed) * (idle ? 0.28 : 0.55);
    const spread = side * (0.85 + hind * 0.25) + flap;
    w.setPosition(base.x, base.y)
      .setRotation(th + spread)
      .setScale((C.wingL * K * 1.1) / w.height, (C.wingW * K * (0.85 + 0.2 * Math.sin(rig.t * 30 + i))) / w.width * side)
      .setFlipY(false)
      .setDepth(depth + 0.22 + hind * 0.01)
      .setAlpha(0.92)
      .setVisible(true);
  });
  rig.nubs.forEach((n, i) => {
    const side = i === 0 ? -1 : 1;
    const p = lw(th, side * 14 * K, 8 * K, bx, by);
    n.setPosition(p.x, p.y).setRotation(rot).setScale((7 * K) / n.width).setDepth(depth + 0.28).setVisible(true);
  });
  // eye glow
  const g = rig.gGlow; g.clear(); g.setVisible(true).setDepth(depth + 0.36);
  const eL = lw(th, -8 * K, C.bodyL * 0.42 * K, bx, by);
  const eR = lw(th, 8 * K, C.bodyL * 0.42 * K, bx, by);
  for (const e of [eL, eR]) {
    g.fillStyle(0x7af3e4, 0.35).fillCircle(e.x, e.y, 2.4 * K);
    g.fillStyle(0xe8fffc, 0.7).fillCircle(e.x, e.y, 1.1 * K);
  }
  tintAll(rig.parts, tint);
}

function tickQuad(rig, o, idle) {
  const C = rig.C, K = rig.k, dt = o.dt, depth = o.depth, tint = o.tint, heavy = !!C.heavy;
  if (!rig.feetReady) { placeFeet(rig); rig.feetReady = true; }
  updateQuadLegs(rig, dt, heavy);
  const swingA = rig.legs.filter((l) => l.group === 0 && l.stepping).reduce((s, l) => s + Math.sin(Math.PI * clamp(l.st / l.dur, 0, 1)), 0) / 2;
  const swingB = rig.legs.filter((l) => l.group === 1 && l.stepping).reduce((s, l) => s + Math.sin(Math.PI * clamp(l.st / l.dur, 0, 1)), 0) / 2;
  rig.sway = lerp(rig.sway, (swingA - swingB) * (heavy ? 2.4 : 1.5) * K, clamp(dt * 10, 0, 1));
  rig.roll = (rig.sway / K) * (heavy ? 0.05 : 0.04);
  const bob = (swingA + swingB) * (heavy ? 1.1 : 1.4) * K;
  const bp = { x: rig.x - Math.sin(rig.th) * rig.sway, y: rig.y + Math.cos(rig.th) * rig.sway - bob * 0.25 };
  if (idle && rig.t > rig.nextLook) {
    rig.lookAt = (Math.random() - 0.5) * 0.6;
    rig.nextLook = rig.t + 0.7 + Math.random() * 1.3;
  }
  rig.yaw = lerp(rig.yaw, rig.lookAt, clamp(dt * 4, 0, 1));
  if (idle && rig.t > rig.nextShuffle) {
    const L = rig.legs[Math.floor(Math.random() * 4)];
    if (!L.stepping) startStep(L, heavy ? 0.34 : 0.22, (Math.random() - 0.5) * 6 * K);
    rig.nextShuffle = rig.t + (heavy ? 1.1 : 0.55) + Math.random() * (heavy ? 1.2 : 0.9);
  }
  const g0 = rig.g0; g0.clear(); g0.setVisible(true).setDepth(depth);
  drawShadow(g0, bp.x + 4 * K, bp.y + 3 * K, C.bodyL * 0.42 * K, C.bodyW * 0.38 * K, rig.th, depth, 0.22);
  if (rig.dust) drawDust(rig, g0, depth + 0.02);
  drawIkLegs(rig, depth, tint, bp.x, bp.y);
  const rot = rig.th + Math.PI / 2 + rig.roll;
  rig.body.setPosition(bp.x, bp.y).setRotation(rot)
    .setScale((C.bodyW * K) / rig.body.width, (C.bodyL * K) / rig.body.height)
    .setDepth(depth + 0.3).setVisible(true);
  const neck = lw(rig.th + rig.yaw * 0.8, 0, C.bodyL * 0.42 * K, bp.x, bp.y);
  rig.head.setPosition(neck.x, neck.y).setRotation(rig.th + rig.yaw + Math.PI / 2 + rig.roll * 0.4)
    .setScale((C.headW * K) / rig.head.width).setDepth(depth + 0.34).setVisible(true);
  if (rig.tail) {
    const hip = lw(rig.th, 0, -C.bodyL * 0.42 * K, bp.x, bp.y);
    const wag = Math.sin(rig.t * (idle ? 2.2 : 7) + rig.seed) * (idle ? 0.18 : 0.35);
    const tAng = rig.th + Math.PI + wag - rig.yaw * 0.3;
    const tip = { x: hip.x + Math.cos(tAng) * C.tailL * K, y: hip.y + Math.sin(tAng) * C.tailL * K };
    seg(rig.tail, hip, tip, 7 * K, depth + 0.28);
  }
  if (rig.horns?.length) {
    rig.horns.forEach((h, i) => {
      const side = i === 0 ? -1 : 1;
      const p = lw(rig.th + rig.yaw, side * 10 * K, C.headW * 0.15 * K, neck.x, neck.y);
      h.setPosition(p.x, p.y).setRotation(rig.th + rig.yaw + Math.PI / 2 + side * 0.18)
        .setScale((11 * K) / h.width, (28 * K) / h.height).setDepth(depth + 0.36).setVisible(true);
    });
  }
  if (rig.crystals?.length) {
    rig.crystals.forEach((c, i) => {
      const p = lw(rig.th, (i ? 8 : 0) * K * (i === 2 ? -1 : 1), (i ? -4 : 6) * K, bp.x, bp.y);
      const bobC = 1 + 0.04 * Math.sin(rig.t * 2.4 + i);
      c.setPosition(p.x, p.y).setRotation(rot)
        .setScale((14 * K * (i ? 0.75 : 1) * bobC) / c.width, (22 * K * (i ? 0.75 : 1) * bobC) / c.height)
        .setDepth(depth + 0.32).setVisible(true);
    });
    const g = rig.gGlow; g.clear(); g.setVisible(true).setDepth(depth + 0.33);
    const pulse = 0.2 + 0.12 * Math.sin(rig.t * 2.1);
    g.fillStyle(0x4fe0d0, pulse);
    const c0 = lw(rig.th, 0, 4 * K, bp.x, bp.y);
    g.fillCircle(c0.x, c0.y, 10 * K);
  } else {
    rig.gGlow.clear(); rig.gGlow.setVisible(false);
  }
  tintAll(rig.parts, tint);
}

function tickWyrm(rig, o, idle) {
  const C = rig.C, K = rig.k, dt = o.dt, depth = o.depth, tint = o.tint;
  const n = rig.chain.length;
  if (!rig.chainReady) {
    for (let i = 0; i < n; i++) {
      const p = lw(rig.th, 0, -i * C.segLen * K, rig.x, rig.y);
      rig.chain[i].x = p.x; rig.chain[i].y = p.y; rig.chain[i].th = rig.th;
    }
    rig.chainReady = true;
  }
  const head = rig.chain[0];
  head.x = rig.x; head.y = rig.y; head.th = rig.th;
  const speedF = clamp(rig.v / C.maxV, 0, 1);
  const amp = (idle ? 2.2 : 5.5 + 4 * speedF) * K;
  const freq = idle ? 1.8 : 3.4 + 1.8 * speedF;
  for (let i = 1; i < n; i++) {
    const p = rig.chain[i - 1], s = rig.chain[i];
    const want = (i === n - 1 ? C.tailLen : C.segLen) * K;
    let dx = s.x - p.x, dy = s.y - p.y, d = Math.hypot(dx, dy) || 1;
    // keep spacing
    s.x = p.x + dx / d * want;
    s.y = p.y + dy / d * want;
    s.th = Math.atan2(p.y - s.y, p.x - s.x);
    const wave = Math.sin(rig.t * freq - i * 0.65) * amp;
    const px = -Math.sin(s.th), py = Math.cos(s.th);
    s.wx = px * wave; s.wy = py * wave;
  }
  const pos = (i) => ({ x: rig.chain[i].x + (rig.chain[i].wx || 0), y: rig.chain[i].y + (rig.chain[i].wy || 0), th: rig.chain[i].th });
  const g0 = rig.g0; g0.clear(); g0.setVisible(true).setDepth(depth);
  // long soft shadow under the body
  for (let i = 0; i < n; i++) {
    const p = pos(i);
    g0.fillStyle(0x000000, 0.1);
    g0.fillCircle(p.x + 3, p.y + 3, (i === 0 ? 14 : i === n - 1 ? 8 : 12) * K);
  }
  // tail then segs then head (head on top)
  const t = pos(n - 1), prevT = pos(n - 2);
  const tailFrom = { x: (t.x + prevT.x) / 2, y: (t.y + prevT.y) / 2 };
  const tailAng = Math.atan2(t.y - prevT.y, t.x - prevT.x);
  const tailTip = { x: t.x + Math.cos(tailAng) * C.tailLen * 0.55 * K, y: t.y + Math.sin(tailAng) * C.tailLen * 0.55 * K };
  rig.tail.setPosition(tailFrom.x, tailFrom.y).setRotation(tailAng + Math.PI / 2)
    .setScale((C.segW * 0.7 * K) / rig.tail.width, (C.tailLen * K) / rig.tail.height)
    .setDepth(depth + 0.2).setVisible(true);
  for (let i = 0; i < C.nSeg; i++) {
    const p = pos(i + 1);
    const ang = p.th + Math.PI / 2;
    rig.segs[i].setPosition(p.x, p.y).setRotation(ang)
      .setScale((C.segW * K) / rig.segs[i].width, (C.segLen * 1.15 * K) / rig.segs[i].height)
      .setDepth(depth + 0.22 + i * 0.002).setVisible(true);
  }
  // metachronal legs
  const g = rig.gGlow; g.clear(); g.setVisible(true).setDepth(depth + 0.31);
  for (const L of rig.legs) {
    const p = pos(L.i + 1);
    const swing = Math.sin(rig.t * freq * 1.6 - L.i * 0.7) * (idle ? 0.25 : 0.55);
    const ang = p.th + L.side * (1.05 + swing);
    const root = lw(p.th, L.side * C.segW * 0.42 * K, 0, p.x, p.y);
    const tip = { x: root.x + Math.cos(ang) * C.legL * K, y: root.y + Math.sin(ang) * C.legL * K };
    seg(L.im, root, tip, 3.2 * K, depth + 0.21);
  }
  const h = pos(0);
  rig.head.setPosition(h.x, h.y).setRotation(rig.th + Math.PI / 2)
    .setScale((C.headW * K) / rig.head.width).setDepth(depth + 0.4).setVisible(true);
  // pincer-tip glow
  const tipL = lw(rig.th, -8 * K, 22 * K, h.x, h.y);
  const tipR = lw(rig.th, 8 * K, 22 * K, h.x, h.y);
  for (const e of [tipL, tipR]) {
    g.fillStyle(0xff9a4a, 0.35).fillCircle(e.x, e.y, 2.2 * K);
    g.fillStyle(0xffe0b0, 0.7).fillCircle(e.x, e.y, 1.0 * K);
  }
  tintAll(rig.parts, tint);
}

export function tickTypedRig(rig, o) {
  const idle = tickHeading(rig, o);
  if (rig.type === 'drone') tickDrone(rig, o, idle);
  else if (rig.type === 'wyrm') tickWyrm(rig, o, idle);
  else tickQuad(rig, o, idle);
  rig.shown = true;
}
