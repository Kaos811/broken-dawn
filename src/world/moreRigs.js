// World-map rigs built from each creature's original painting (main 407be7b).
// Parts are sliced from cr-*.webp — no invented limbs, no Scuttler-style plates.
// Motion is type-specific; every creature (Scuttler included) is a sliced original painting.
import droneBody from '../art/world/creatures/drone/body.webp';
import droneWingL from '../art/world/creatures/drone/wingL.webp';
import droneWingRU from '../art/world/creatures/drone/wingRU.webp';
import droneWingRL from '../art/world/creatures/drone/wingRL.webp';
import droneAbdomen from '../art/world/creatures/drone/abdomen.webp';
import houndBody from '../art/world/creatures/hound/body.webp';
import houndLegFL from '../art/world/creatures/hound/legFL.webp';
import houndLegFR from '../art/world/creatures/hound/legFR.webp';
import houndLegBL from '../art/world/creatures/hound/legBL.webp';
import houndLegBR from '../art/world/creatures/hound/legBR.webp';
import golemBody from '../art/world/creatures/golem/body.webp';
import golemLegFL from '../art/world/creatures/golem/legFL.webp';
import golemLegFR from '../art/world/creatures/golem/legFR.webp';
import golemLegBL from '../art/world/creatures/golem/legBL.webp';
import golemLegBR from '../art/world/creatures/golem/legBR.webp';
import wyrmHead from '../art/world/creatures/wyrm/head.webp';
import wyrmSeg0 from '../art/world/creatures/wyrm/seg0.webp';
import wyrmSeg1 from '../art/world/creatures/wyrm/seg1.webp';
import wyrmSeg2 from '../art/world/creatures/wyrm/seg2.webp';
import wyrmSeg3 from '../art/world/creatures/wyrm/seg3.webp';
import wyrmTail from '../art/world/creatures/wyrm/tail.webp';
import behBody from '../art/world/creatures/behemoth/body.webp';
import behLeg0 from '../art/world/creatures/behemoth/leg0.webp';
import behLeg1 from '../art/world/creatures/behemoth/leg1.webp';
import behLeg2 from '../art/world/creatures/behemoth/leg2.webp';
import behLeg3 from '../art/world/creatures/behemoth/leg3.webp';
import behLeg4 from '../art/world/creatures/behemoth/leg4.webp';
import behLeg5 from '../art/world/creatures/behemoth/leg5.webp';
import scBody from '../art/world/creatures/scuttler/body.webp';
import scLegLA from '../art/world/creatures/scuttler/legLA.webp';
import scLegLB from '../art/world/creatures/scuttler/legLB.webp';
import scLegC from '../art/world/creatures/scuttler/legC.webp';
import scLegR1 from '../art/world/creatures/scuttler/legR1.webp';
import scLegR2 from '../art/world/creatures/scuttler/legR2.webp';

export const MORE_PART_URLS = {
  'rig-drone-body': droneBody, 'rig-drone-wingL': droneWingL, 'rig-drone-wingRU': droneWingRU,
  'rig-drone-wingRL': droneWingRL, 'rig-drone-abdomen': droneAbdomen,
  'rig-hound-body': houndBody, 'rig-hound-legFL': houndLegFL, 'rig-hound-legFR': houndLegFR,
  'rig-hound-legBL': houndLegBL, 'rig-hound-legBR': houndLegBR,
  'rig-golem-body': golemBody, 'rig-golem-legFL': golemLegFL, 'rig-golem-legFR': golemLegFR,
  'rig-golem-legBL': golemLegBL, 'rig-golem-legBR': golemLegBR,
  'rig-wyrm-head': wyrmHead, 'rig-wyrm-seg0': wyrmSeg0, 'rig-wyrm-seg1': wyrmSeg1,
  'rig-wyrm-seg2': wyrmSeg2, 'rig-wyrm-seg3': wyrmSeg3, 'rig-wyrm-tail': wyrmTail,
  'rig-behemoth-body': behBody, 'rig-behemoth-leg0': behLeg0, 'rig-behemoth-leg1': behLeg1,
  'rig-behemoth-leg2': behLeg2, 'rig-behemoth-leg3': behLeg3, 'rig-behemoth-leg4': behLeg4,
  'rig-behemoth-leg5': behLeg5,
  'rig-scuttler-body': scBody, 'rig-scuttler-legLA': scLegLA, 'rig-scuttler-legLB': scLegLB,
  'rig-scuttler-legC': scLegC, 'rig-scuttler-legR1': scLegR1, 'rig-scuttler-legR2': scLegR2,
};

export const TYPED = new Set(['drone', 'hound', 'golem', 'wyrm', 'behemoth', 'scuttler']);

const TAU = Math.PI * 2;
const TEX = 256;
const FOOT = { x: 128, y: 248 }; // matches the cr-* billboard origin (~0.5, 0.97)
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => t * t * (3 - 2 * t);
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= TAU; while (d < -Math.PI) d += TAU; return d; }

// Display widths follow WorldScene CR_W (Behemoth stays at 190). Paintings face left.
const CFG = {
  drone: { crW: 100, maxV: 18, turnRate: 3.4, faceRate: 5.5, hover: 6 },
  hound: { crW: 115, maxV: 30, turnRate: 2.6, faceRate: 5.2, stride: 32, duty: 0.5, lift: 11, period: [0.26, 0.42], bob: 3.2 },
  golem: { crW: 130, maxV: 14, turnRate: 1.5, faceRate: 3.2, stride: 24, duty: 0.68, lift: 7, period: [0.48, 0.72], bob: 6.5, dust: 1, heavy: true },
  // k 1.36 is kept as a motion scale for the heavier stomp; on-map size is crW 190.
  behemoth: { crW: 190, k: 1.36, maxV: 11, turnRate: 1.25, faceRate: 2.6, stride: 22, duty: 0.72, lift: 8, period: [0.62, 0.92], bob: 8, dust: 1.5, heavy: true },
  wyrm: { crW: 160, maxV: 18, turnRate: 2.1, faceRate: 3.6 },
  // Scuttler: the original painted 3/4 creature (same art, light and scale as the others), sliced into body + 5 legs.
  scuttler: { crW: 90, maxV: 28, turnRate: 2.8, faceRate: 5.5, stride: 20, duty: 0.5, lift: 8, period: [0.2, 0.34], bob: 2.2 },
};

const PARTS = {
  drone: {
    body: { key: 'rig-drone-body', box: [40, 9, 223, 250], pivot: [128, 160] },
    abdomen: { key: 'rig-drone-abdomen', box: [110, 103, 174, 251], pivot: [148, 118] },
    // Each wing is ONE whole painted piece (tip included), pinned at its root where the body hides the joint.
    wings: [
      { key: 'rig-drone-wingL', box: [33, 11, 91, 86], pivot: [84.5, 79.5], flap: 1, behind: true },
      { key: 'rig-drone-wingRU', box: [105, 8, 223, 94], pivot: [107.9, 89.5], flap: -1, behind: true },
      { key: 'rig-drone-wingRL', box: [129, 75, 195, 100], pivot: [131.7, 92.1], flap: -0.7, behind: true },
    ],
  },
  hound: {
    body: { key: 'rig-hound-body', box: [16, 6, 241, 254] },
    legs: [
      { key: 'rig-hound-legFL', box: [32, 149, 99, 230], hip: [80, 154], foot: [52, 214], pair: 0, behind: true },
      { key: 'rig-hound-legBL', box: [196, 118, 237, 201], hip: [214, 130], foot: [228, 190], pair: 1, behind: true },
      { key: 'rig-hound-legFR', box: [98, 151, 161, 252], hip: [126, 154], foot: [136, 244], pair: 1, behind: false },
      { key: 'rig-hound-legBR', box: [148, 132, 219, 201], hip: [180, 140], foot: [200, 218], pair: 0, behind: false },
    ],
  },
  golem: {
    body: { key: 'rig-golem-body', box: [38, 6, 218, 254] },
    legs: [
      { key: 'rig-golem-legFL', box: [40, 164, 97, 232], hip: [66, 172], foot: [52, 214], pair: 0, behind: true },
      { key: 'rig-golem-legBL', box: [86, 174, 127, 207], hip: [106, 180], foot: [108, 212], pair: 1, behind: true },
      { key: 'rig-golem-legFR', box: [106, 166, 172, 252], hip: [128, 172], foot: [138, 248], pair: 1, behind: false },
      { key: 'rig-golem-legBR', box: [150, 150, 216, 228], hip: [186, 158], foot: [200, 216], pair: 0, behind: false },
    ],
  },
  behemoth: {
    body: { key: 'rig-behemoth-body', box: [41, 6, 213, 254] },
    legs: [
      { key: 'rig-behemoth-leg0', box: [43, 170, 93, 230], hip: [58, 178], foot: [52, 222], group: 0, behind: true },
      { key: 'rig-behemoth-leg5', box: [167, 154, 213, 224], hip: [202, 164], foot: [208, 208], group: 2, behind: true },
      { key: 'rig-behemoth-leg1', box: [62, 172, 107, 225], hip: [84, 180], foot: [82, 222], group: 1, behind: false },
      { key: 'rig-behemoth-leg2', box: [94, 172, 139, 231], hip: [114, 180], foot: [114, 224], group: 2, behind: false },
      { key: 'rig-behemoth-leg3', box: [119, 172, 170, 252], hip: [142, 180], foot: [144, 240], group: 0, behind: false },
      { key: 'rig-behemoth-leg4', box: [136, 166, 199, 243], hip: [172, 174], foot: [176, 224], group: 1, behind: false },
    ],
  },
  scuttler: {
    body: { key: 'rig-scuttler-body', box: [9, 8, 224, 226] },
    legs: [
      { key: 'rig-scuttler-legLA', box: [8, 96, 60, 177], hip: [48, 106], foot: [10, 165], pair: 0, behind: true },
      { key: 'rig-scuttler-legLB', box: [10, 137, 61, 221], hip: [50, 146], foot: [12, 220], pair: 1, behind: true },
      { key: 'rig-scuttler-legR2', box: [200, 91, 246, 197], hip: [210, 100], foot: [243, 196], pair: 0, behind: true },
      { key: 'rig-scuttler-legC', box: [111, 119, 164, 252], hip: [150, 132], foot: [113, 247], pair: 1, behind: false },
      { key: 'rig-scuttler-legR1', box: [166, 106, 213, 232], hip: [178, 118], foot: [199, 232], pair: 0, behind: false },
    ],
  },
  wyrm: {
    segs: [
      { key: 'rig-wyrm-head', box: [33, 20, 143, 161], pivot: [80.0, 100.5], t: 0.07, n: [-0.914, -0.406] },
      { key: 'rig-wyrm-seg0', box: [61, 7, 187, 119], pivot: [123.5, 50.9], t: 0.22, n: [-0.100, -0.995] },
      { key: 'rig-wyrm-seg1', box: [129, 7, 222, 122], pivot: [172.2, 70.6], t: 0.38, n: [0.521, -0.853] },
      { key: 'rig-wyrm-seg2', box: [133, 64, 223, 188], pivot: [190.6, 121.3], t: 0.54, n: [0.998, -0.055] },
      { key: 'rig-wyrm-seg3', box: [113, 116, 221, 252], pivot: [166.3, 176.9], t: 0.71, n: [0.707, 0.707] },
      { key: 'rig-wyrm-tail', box: [33, 142, 170, 253], pivot: [97.4, 199.2], t: 0.90, n: [0.000, 1.000] },
    ],
  },
};

function addPart(scene, spec, depth) {
  const [l, t, r, b] = spec.box;
  const pv = spec.pivot || spec.hip || [FOOT.x, FOOT.y];
  const im = scene.add.image(pv[0] - FOOT.x, pv[1] - FOOT.y, spec.key)
    .setOrigin((pv[0] - l) / (r - l), (pv[1] - t) / (b - t))
    .setVisible(true)
    .setDepth(depth);
  return im;
}

function tickHeading(rig, o) {
  const dt = o.dt;
  const idle = !o.walking && Math.hypot(o.vx, o.vy) < 2;
  rig.t += dt;
  rig.x = o.x; rig.y = o.y;
  rig.vx = o.vx; rig.vy = o.vy; rig.v = Math.hypot(o.vx, o.vy);
  // Option A: fixed per-lair facing. Never lerp scaleX through 0.
  if (o.fixedFace != null) {
    if (!rig.inited) {
      rig.face = o.fixedFace;
      rig.wantFace = o.fixedFace;
      rig.th = o.wantTh ?? (o.fixedFace < 0 ? 0 : Math.PI);
      rig.prevTh = rig.th;
      rig.inited = true;
    }
    rig.face = o.fixedFace;
    rig.wantFace = o.fixedFace;
    rig.angVel = 0;
    return idle;
  }
  if (!rig.inited) {
    const th = o.wantTh ?? (rig.v > 2 ? Math.atan2(o.vy, o.vx) : Math.PI);
    rig.th = th;
    rig.face = Math.cos(th) >= 0 ? -1 : 1;
    rig.wantFace = rig.face;
    rig.inited = true;
  }
  let wantTh = o.wantTh;
  if (wantTh == null && rig.v > 4) wantTh = Math.atan2(o.vy, o.vx);
  if (wantTh != null) {
    const dth = angDiff(rig.th, wantTh);
    const turn = rig.C.turnRate * dt * (idle ? 1 : 0.4 + 0.6 * clamp(rig.v / rig.C.maxV, 0, 1));
    rig.th += clamp(dth, -turn, turn);
    if (Math.abs(Math.cos(rig.th)) > 0.22) rig.wantFace = Math.cos(rig.th) >= 0 ? -1 : 1;
  }
  rig.angVel = (rig.th - (rig.prevTh ?? rig.th)) / Math.max(dt, 1e-4);
  rig.prevTh = rig.th;
  const rate = (rig.C.faceRate ?? 4.5) * dt;
  rig.face += clamp(rig.wantFace - rig.face, -rate, rate);
  return idle;
}

function placeRoot(rig, o, bobY = 0, bank = 0, breathSy = 1) {
  const s = rig.C.crW / TEX;
  // face is always exactly +1 or -1 on Option A, so width never collapses.
  rig.root.setPosition(rig.x, rig.y - bobY)
    .setScale(s * rig.face, s * breathSy)
    .setRotation(bank)
    .setDepth(o.depth)
    .setVisible(true);
}

function tintAll(rig, tint) {
  if (tint == null) return;
  for (const p of rig.images) if (p?.active && p.setTint) p.setTint(tint);
}

function placeLeg(L, footX, footY) {
  // One-bone aim: rotate/stretch the painted limb so its foot reaches the target (texture space).
  const hx = L.hip[0], hy = L.hip[1];
  const rx = L.foot[0] - hx, ry = L.foot[1] - hy;
  const dx = footX - hx, dy = footY - hy;
  const restLen = Math.hypot(rx, ry) || 1;
  const len = Math.hypot(dx, dy) || 1;
  const restAng = Math.atan2(ry, rx);
  const ang = Math.atan2(dy, dx);
  L.im.setPosition(hx - FOOT.x, hy - FOOT.y)
    .setRotation(ang - restAng)
    .setScale(1, clamp(len / restLen, 0.86, 1.16));
}

function gaitPeriod(C, speedTex) {
  const [pMin, pMax] = C.period;
  if (speedTex < 4) return pMax;
  const natural = C.stride / Math.max(speedTex, 8);
  return clamp(natural, pMin, pMax);
}

function tickWalkLegs(rig, idle, dt) {
  const C = rig.C;
  const scale = C.crW / TEX;
  const speedTex = rig.v / Math.max(scale, 1e-4);
  if (!idle) {
    rig.gaitOn = 1;
    const per = gaitPeriod(C, speedTex);
    rig.phase += dt / per;
  } else {
    rig.gaitOn = lerp(rig.gaitOn ?? 0, 0, clamp(dt * 6, 0, 1));
    if (rig.gaitOn < 0.04) { rig.gaitOn = 0; rig.phase = 0; }
  }
  const on = rig.gaitOn, duty = C.duty, stride = C.stride, liftH = C.lift;
  let plant = 0;
  for (const L of rig.legs) {
    const off = L.group != null ? L.group / 3 : (L.pair === 1 ? 0.5 : 0);
    let ph = (rig.phase + off) % 1;
    if (ph < 0) ph += 1;
    let fx = L.foot[0], fy = L.foot[1], swinging = 0;
    if (on > 0.01) {
      if (ph < duty) {
        const u = ph / duty;
        const back = (u - 0.5) * stride * on;
        fx = L.foot[0] + back;
        fy = L.foot[1];
      } else {
        const u = (ph - duty) / (1 - duty);
        const back = (0.5 - smooth(u)) * stride * on;
        fx = L.foot[0] + back;
        fy = L.foot[1] - Math.sin(u * Math.PI) * liftH * on;
        swinging = 1;
      }
    }
    placeLeg(L, fx, fy);
    // plant impulse: swing just ended
    if (L._swinging && !swinging && on > 0.5) plant = Math.max(plant, 1);
    L._swinging = swinging;
  }
  // body bob: walkers bounce at step rate; heavy types drop on plant
  const bobWave = Math.abs(Math.sin(rig.phase * TAU * (C.heavy ? 1 : 2)));
  const bob = C.heavy ? (plant ? C.bob : C.bob * 0.35 * bobWave * on) : C.bob * bobWave * on;
  rig.bodyBob = lerp(rig.bodyBob ?? 0, bob, clamp(dt * 10, 0, 1));
  if (C.dust && plant && rig.dust) {
    const s = scale;
    rig.dust.push({ x: rig.x, y: rig.y, t: 0, life: 0.35, r: 10 * (C.dust || 1) * s });
  }
  return rig.bodyBob * scale;
}

function drawDust(rig, depth) {
  const g = rig.g0;
  g.clear();
  if (!rig.dust?.length) { g.setVisible(false); return; }
  g.setVisible(true).setDepth(depth);
  const dt = 1 / 60;
  rig.dust = rig.dust.filter((d) => (d.t += dt) < d.life);
  for (const d of rig.dust) {
    const k = d.t / d.life;
    g.fillStyle(0x000000, 0.18 * (1 - k));
    g.fillCircle(d.x + 2, d.y + 2, d.r * (0.6 + k));
  }
}

function buildWalker(scene, type, seed) {
  const C = CFG[type], P = PARTS[type];
  const root = scene.add.container(0, 0).setVisible(false);
  const legs = [];
  const behind = P.legs.filter((s) => s.behind);
  const front = P.legs.filter((s) => !s.behind);
  const addLeg = (spec, depth) => {
    const im = addPart(scene, spec, depth);
    root.add(im);
    legs.push({ ...spec, im, _swinging: 0 });
  };
  for (const s of behind) addLeg(s, 1);
  const body = addPart(scene, P.body, 2);
  root.add(body);
  for (const s of front) addLeg(s, 3);
  const g0 = scene.add.graphics().setVisible(false);
  const rig = {
    type, C, k: C.k ?? 1, scene, seed, x: 0, y: 0, th: 0, v: 0, vx: 0, vy: 0,
    inited: false, t: 0, face: 1, wantFace: 1, phase: 0, gaitOn: 0, bodyBob: 0,
    root, body, legs, dust: C.dust ? [] : null, g0, gGlow: scene.add.graphics().setVisible(false),
    images: [body, ...legs.map((L) => L.im)],
    shown: false,
  };
  rig.parts = [root, g0, rig.gGlow];
  return rig;
}

function buildDrone(scene, seed) {
  const C = CFG.drone, P = PARTS.drone;
  const root = scene.add.container(0, 0).setVisible(false);
  const wings = P.wings.map((s) => {
    const im = addPart(scene, s, 1);
    root.add(im);
    return { ...s, im };
  });
  const abdomen = addPart(scene, P.abdomen, 2);
  root.add(abdomen);
  const body = addPart(scene, P.body, 3);
  root.add(body);
  const g0 = scene.add.graphics().setVisible(false);
  const rig = {
    type: 'drone', C, k: 1, scene, seed, x: 0, y: 0, th: 0, v: 0, vx: 0, vy: 0,
    inited: false, t: 0, face: 1, wantFace: 1, bank: 0,
    root, body, abdomen, wings, g0, gGlow: scene.add.graphics().setVisible(false),
    images: [body, abdomen, ...wings.map((w) => w.im)],
    shown: false,
  };
  rig.parts = [root, g0, rig.gGlow];
  return rig;
}

function buildWyrm(scene, seed) {
  const C = CFG.wyrm, P = PARTS.wyrm;
  const root = scene.add.container(0, 0).setVisible(false);
  // Painter's order: right-hand (far) bend first, heads last.
  const order = [2, 1, 3, 0, 4, 5]; // seg1, seg0, seg2, head, seg3, tail
  const segs = P.segs.map((s) => ({ ...s }));
  for (const i of order) {
    const im = addPart(scene, P.segs[i], 1 + i * 0.01);
    root.add(im);
    segs[i].im = im;
  }
  const g0 = scene.add.graphics().setVisible(false);
  const rig = {
    type: 'wyrm', C, k: 1, scene, seed, x: 0, y: 0, th: 0, v: 0, vx: 0, vy: 0,
    inited: false, t: 0, face: 1, wantFace: 1,
    root, segs, g0, gGlow: scene.add.graphics().setVisible(false),
    images: segs.map((s) => s.im),
    shown: false,
  };
  rig.parts = [root, g0, rig.gGlow];
  return rig;
}

export function buildTypedRig(scene, type, seed = 1) {
  const need = {
    drone: 'rig-drone-body', hound: 'rig-hound-body', golem: 'rig-golem-body',
    wyrm: 'rig-wyrm-head', behemoth: 'rig-behemoth-body', scuttler: 'rig-scuttler-body',
  }[type];
  if (!need || !scene.textures.exists(need)) return null;
  if (type === 'drone') return buildDrone(scene, seed);
  if (type === 'wyrm') return buildWyrm(scene, seed);
  return buildWalker(scene, type, seed);
}

// ---- Idle (stationary World map): eased sine loops only, per-creature phase and period. ----
// Amplitudes are in texture px / radians and sized to read at the default World zoom (0.55).
const IDLE = {
  hound: { breath: [2.5, 0.045, -0.015], shift: [3.9, 9, 0.04, 1.5], look: [7.4, 0.07], rear: [214, 196] },
  golem: { breath: [3.7, 0.035, -0.012], shift: [5.2, 10, 0.055, 5], lift: 5 },
  behemoth: { breath: [4.6, 0.062, -0.02], shift: [6.6, 8, 0.035, 3] },
  // Scuttler: shell breathes, body rocks over planted feet, each leg taps/lifts on its own slow beat.
  scuttler: { breath: [3.1, 0.065, -0.02], shift: [4.6, 8, 0.05, 2.4], tap: [2.6, 8] },
};
const wave = (rig, per, off = 0) => Math.sin(TAU * rig.t / (per * rig.pv) + rig.ph + off);
const bump = (s) => (s > 0 ? s * s * s : 0); // smooth one-sided pulse (zero slope at both ends)
function seedPhase(rig) {
  if (rig.ph != null) return;
  const s = rig.seed >>> 0;
  rig.ph = ((s % 10007) / 10007) * TAU;
  rig.pv = 0.88 + ((s >>> 14) % 97) / 400; // 0.88 .. 1.12 period scale, so neighbours never sync
}
function rotAbout(px, py, cx, cy, r) {
  const c = Math.cos(r), s = Math.sin(r), dx = px - cx, dy = py - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}
// Seam rule: a leg never turns more than REL_ROT from the body, so the painted overlap (thigh band + leg top)
// always covers the cut: REL_ROT x the longest seam reach (~26 tex px) stays under 3 px against ~10 px of overlap.
const REL_ROT = 0.1, REL_STRETCH = 0.05;
function aimLeg(L, hx, hy, fx, fy, bodyRot) {
  // texture coords in, container coords out: hip follows the body; the foot tries to stay planted within the limit
  const rx = L.foot[0] - L.hip[0], ry = L.foot[1] - L.hip[1];
  const dx = fx - hx, dy = fy - hy;
  const rest = Math.hypot(rx, ry) || 1, len = Math.hypot(dx, dy) || 1;
  const want = Math.atan2(dy, dx) - Math.atan2(ry, rx);
  L.im.setPosition(hx - FOOT.x, hy - FOOT.y)
    .setRotation(bodyRot + clamp(want - bodyRot, -REL_ROT, REL_ROT))
    .setScale(1, clamp(len / rest, 1 - REL_STRETCH, 1 + REL_STRETCH));
}
function tickWalkerIdle(rig, o) {
  seedPhase(rig);
  const I = IDLE[rig.type] ?? IDLE.golem;
  const b = wave(rig, I.breath[0]);
  const sx = 1 + I.breath[2] * b, sy = 1 + I.breath[1] * b;
  const w = wave(rig, I.shift[0], 1.3);
  const bx = I.shift[1] * w, by = I.shift[3] * Math.abs(w), rs = -I.shift[2] * w;
  const look = I.look ? I.look[1] * bump(wave(rig, I.look[0], 2.1)) : 0;
  // body: breathe about the feet, shift/lean about the feet, then lift the head about the rear feet
  const map = (x, y) => {
    let px = FOOT.x + (x - FOOT.x) * sx, py = FOOT.y + (y - FOOT.y) * sy;
    [px, py] = rotAbout(px, py, FOOT.x, FOOT.y, rs);
    px += bx; py += by;
    if (look) [px, py] = rotAbout(px, py, I.rear[0], I.rear[1], look);
    return [px, py];
  };
  const [ox, oy] = map(FOOT.x, FOOT.y);
  rig.body.setPosition(ox - FOOT.x, oy - FOOT.y).setRotation(rs + look).setScale(sx, sy);
  for (const [li, L] of rig.legs.entries()) {
    const [hx, hy] = map(L.hip[0], L.hip[1]);
    let fx = L.foot[0], fy = L.foot[1];
    if (I.lift) { // weight transfer: the unloaded pair eases a foot off the ground at the end of the sway
      const front = L.hip[0] < FOOT.x;
      const un = front ? Math.max(0, w) : Math.max(0, -w);
      fy -= I.lift * smooth(clamp((un - 0.55) / 0.45, 0, 1));
    }
    if (I.tap) fy -= I.tap[1] * bump(wave(rig, I.tap[0] + li * 0.41, li * 2.3 + 1.1));
    aimLeg(L, hx, hy, fx, fy, rs + look);
  }
  placeRoot(rig, o, 0, 0);
  rig.g0.setVisible(false);
  tintAll(rig, o.tint);
}

function tickDrone(rig, o, idle) {
  seedPhase(rig);
  // clear hover bob (two blended sines), slow bank sway, fast wing flutter with a slow beat
  const hover = rig.C.hover + 7.5 * wave(rig, 1.9) + 1.6 * wave(rig, 0.83, 0.7);
  rig.bank = 0.075 * wave(rig, 3.3, 0.4);
  placeRoot(rig, o, hover, rig.bank);
  const beat = 0.75 + 0.25 * wave(rig, 1.1, 1.9);
  rig.wings.forEach((w, i) => {
    w.im.setRotation(Math.sin(rig.t * TAU * 4.2 + i * 0.85 + rig.ph) * 0.2 * beat * w.flap);
  });
  rig.abdomen.setRotation(-rig.bank * 0.6 + 0.05 * wave(rig, 2.3, 2.6));
  tintAll(rig, o.tint);
  rig.g0.setVisible(false);
}

function tickWalker(rig, o, idle) {
  if (idle) return tickWalkerIdle(rig, o);
  const bob = tickWalkLegs(rig, idle, o.dt);
  const bank = rig.C.heavy ? Math.sin((rig.phase || 0) * TAU) * 0.03 * (rig.gaitOn || 0) : 0;
  placeRoot(rig, o, bob, bank);
  if (rig.dust) drawDust(rig, o.depth);
  else rig.g0.setVisible(false);
  tintAll(rig, o.tint);
}

function tickWyrm(rig, o, idle) {
  seedPhase(rig);
  // coil ripple travelling head -> tail; segments overlap ~5 px so neighbours never open a gap
  const amp = 10, per = 2.6;
  const breath = 1 + 0.022 * wave(rig, 3.4, 0.9);
  placeRoot(rig, o, 0, 0.02 * wave(rig, 5.1, 0.3), breath);
  for (const s of rig.segs) {
    const ph = TAU * rig.t / (per * rig.pv) + rig.ph - s.t * Math.PI;
    const d = Math.sin(ph) * amp;
    s.im.setPosition(s.pivot[0] - FOOT.x + s.n[0] * d, s.pivot[1] - FOOT.y + s.n[1] * d)
      .setRotation(Math.cos(ph) * 0.055);
  }
  tintAll(rig, o.tint);
  rig.g0.setVisible(false);
}

export function tickTypedRig(rig, o) {
  const idle = tickHeading(rig, o);
  if (rig.type === 'drone') tickDrone(rig, o, idle);
  else if (rig.type === 'wyrm') tickWyrm(rig, o, idle);
  else tickWalker(rig, o, idle);
  rig.shown = true;
}
