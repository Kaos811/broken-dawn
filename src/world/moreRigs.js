// World-map rigs built from each creature's original painting (main 407be7b).
// Parts are sliced from cr-*.webp — no invented limbs, no Scuttler-style plates.
// Motion is type-specific. Scuttler gait stays in creatureRig.js and is not altered here.
// Option B: facing changes crossfade a normal copy and a mirrored copy (~0.2 s).
// Width never collapses through scaleX 0. The Scuttler already turns by heading, not scaleX.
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
};

export const TYPED = new Set(['drone', 'hound', 'golem', 'wyrm', 'behemoth']);

const TAU = Math.PI * 2;
const TEX = 256;
const FACE_FADE = 0.2; // seconds to crossfade a turn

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
};

const PARTS = {
  drone: {
    body: { key: 'rig-drone-body', box: [35, 6, 225, 253], pivot: [128, 160] },
    abdomen: { key: 'rig-drone-abdomen', box: [114, 101, 176, 239], pivot: [148, 118] },
    wings: [
      { key: 'rig-drone-wingL', box: [31, 9, 113, 82], pivot: [88, 76], rest: -0.55, flap: 1, behind: true },
      { key: 'rig-drone-wingRU', box: [124, 14, 216, 95], pivot: [136, 78], rest: 0.35, flap: -1, behind: true },
      { key: 'rig-drone-wingRL', box: [129, 70, 197, 123], pivot: [144, 96], rest: 0.55, flap: -0.7, behind: true },
    ],
  },
  hound: {
    body: { key: 'rig-hound-body', box: [16, 6, 241, 254] },
    legs: [
      { key: 'rig-hound-legFL', box: [35, 146, 101, 220], hip: [80, 154], foot: [52, 214], pair: 0, behind: true },
      { key: 'rig-hound-legBL', box: [194, 115, 239, 201], hip: [214, 130], foot: [228, 190], pair: 1, behind: true },
      { key: 'rig-hound-legFR', box: [109, 148, 157, 252], hip: [126, 154], foot: [136, 244], pair: 1, behind: false },
      { key: 'rig-hound-legBR', box: [156, 129, 221, 203], hip: [180, 140], foot: [200, 218], pair: 0, behind: false },
    ],
  },
  golem: {
    body: { key: 'rig-golem-body', box: [38, 6, 218, 254] },
    legs: [
      { key: 'rig-golem-legFL', box: [39, 161, 91, 221], hip: [66, 172], foot: [52, 214], pair: 0, behind: true },
      { key: 'rig-golem-legBL', box: [84, 171, 129, 209], hip: [106, 180], foot: [108, 212], pair: 1, behind: true },
      { key: 'rig-golem-legFR', box: [105, 163, 163, 254], hip: [128, 172], foot: [138, 248], pair: 1, behind: false },
      { key: 'rig-golem-legBR', box: [162, 147, 218, 224], hip: [186, 158], foot: [200, 216], pair: 0, behind: false },
    ],
  },
  behemoth: {
    body: { key: 'rig-behemoth-body', box: [41, 6, 213, 254] },
    legs: [
      { key: 'rig-behemoth-leg0', box: [41, 167, 82, 230], hip: [58, 178], foot: [52, 222], group: 0, behind: true },
      { key: 'rig-behemoth-leg5', box: [178, 151, 215, 218], hip: [202, 164], foot: [208, 208], group: 2, behind: true },
      { key: 'rig-behemoth-leg1', box: [60, 169, 107, 225], hip: [84, 180], foot: [82, 222], group: 1, behind: false },
      { key: 'rig-behemoth-leg2', box: [92, 169, 141, 232], hip: [114, 180], foot: [114, 224], group: 2, behind: false },
      { key: 'rig-behemoth-leg3', box: [118, 169, 171, 243], hip: [142, 180], foot: [144, 240], group: 0, behind: false },
      { key: 'rig-behemoth-leg4', box: [148, 163, 200, 233], hip: [172, 174], foot: [176, 224], group: 1, behind: false },
    ],
  },
  wyrm: {
    segs: [
      { key: 'rig-wyrm-head', box: [32, 22, 140, 157], pivot: [80.0, 100.5], t: 0.07, n: [-0.914, -0.406] },
      { key: 'rig-wyrm-seg0', box: [63, 6, 182, 114], pivot: [123.5, 50.9], t: 0.22, n: [-0.100, -0.995] },
      { key: 'rig-wyrm-seg1', box: [135, 7, 223, 120], pivot: [172.2, 70.6], t: 0.38, n: [0.521, -0.853] },
      { key: 'rig-wyrm-seg2', box: [135, 68, 224, 182], pivot: [190.6, 121.3], t: 0.54, n: [0.998, -0.055] },
      { key: 'rig-wyrm-seg3', box: [119, 122, 222, 251], pivot: [166.3, 176.9], t: 0.71, n: [0.707, 0.707] },
      { key: 'rig-wyrm-tail', box: [32, 144, 164, 254], pivot: [97.4, 199.2], t: 0.90, n: [0.000, 1.000] },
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
  if (!rig.inited) {
    const th = o.wantTh ?? (rig.v > 2 ? Math.atan2(o.vy, o.vx) : Math.PI);
    rig.th = th;
    rig.wantFace = Math.cos(th) >= 0 ? -1 : 1;
    rig.shownFace = rig.wantFace;
    rig.face = rig.shownFace;
    rig.fading = false;
    rig.fadeT = 0;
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
  // Crossfade between the +1 and -1 copies. Never lerp scaleX through 0.
  if (rig.wantFace !== rig.shownFace) {
    if (!rig.fading) { rig.fading = true; rig.fadeT = 0; }
    rig.fadeT = Math.min(FACE_FADE, rig.fadeT + dt);
    if (rig.fadeT >= FACE_FADE) {
      rig.shownFace = rig.wantFace;
      rig.fading = false;
      rig.fadeT = 0;
    }
  } else if (rig.fading) {
    // Heading flipped back mid-fade: reverse to the current shown face.
    rig.fadeT = Math.max(0, rig.fadeT - dt);
    if (rig.fadeT <= 0) { rig.fading = false; rig.fadeT = 0; }
  }
  rig.face = rig.shownFace;
  return idle;
}

function fadeAlphas(rig) {
  const k = rig.fading ? easeFade(rig.fadeT / FACE_FADE) : 0;
  // k=0: shownFace fully on. k=1: the other face fully on (end of fade, then shownFace flips).
  const aShown = 1 - k, aOther = k;
  const aA = (rig.shownFace === 1 ? aShown : aOther);
  const aB = (rig.shownFace === -1 ? aShown : aOther);
  return { aA, aB, k };
}

function easeFade(u) {
  const x = u < 0 ? 0 : u > 1 ? 1 : u;
  return x * x * (3 - 2 * x);
}

function placeRoots(rig, o, bobY = 0, bank = 0) {
  const s = rig.C.crW / TEX;
  const { aA, aB } = fadeAlphas(rig);
  const kits = [
    [rig.kitA, s, aA],
    [rig.kitB, -s, aB],
  ];
  for (const [kit, sx, a] of kits) {
    kit.root.setPosition(rig.x, rig.y - bobY)
      .setScale(sx, s)
      .setRotation(bank)
      .setDepth(o.depth)
      .setAlpha(a)
      .setVisible(a > 0.02);
  }
  const log = (typeof window !== 'undefined') && window.__BD_TURNLOG;
  if (log && rig.fading) {
    log.push({ t: rig.t, type: rig.type, aA, aB, sum: aA + aB, vis: aA + aB, w: Math.abs(s) * (aA + aB) });
  }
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
    // settle: ease phase toward a rest (both pairs down) and freeze
    rig.gaitOn = lerp(rig.gaitOn ?? 0, 0, clamp(dt * 6, 0, 1));
    if (rig.gaitOn < 0.04) { rig.gaitOn = 0; rig.phase = 0; }
    else rig.phase += dt * 0.15;
  }
  const on = rig.gaitOn, duty = C.duty, stride = C.stride, liftH = C.lift;
  let plant = 0;
  for (let i = 0; i < rig.legs.length; i++) {
    const L = rig.legs[i];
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
    const L2 = rig.kitB?.legs?.[i];
    if (L2) placeLeg(L2, fx, fy);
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


function attachMirror(scene, rig, buildKit) {
  // Second copy, used only during a facing crossfade. Same pose, opposite scaleX.
  const kitB = buildKit();
  rig.kitA = { root: rig.root, body: rig.body, legs: rig.legs, wings: rig.wings, abdomen: rig.abdomen, segs: rig.segs, images: rig.images.slice() };
  rig.kitB = kitB;
  rig.images = [...rig.kitA.images, ...kitB.images];
  rig.parts = [rig.kitA.root, kitB.root, rig.g0, rig.gGlow];
  kitB.root.setVisible(false).setAlpha(0);
  return rig;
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
  return attachMirror(scene, rig, () => {
    const kroot = scene.add.container(0, 0).setVisible(false);
    const klegs = [];
    const addLeg = (spec, depth) => {
      const im = addPart(scene, spec, depth);
      kroot.add(im);
      klegs.push({ ...spec, im, _swinging: 0 });
    };
    for (const s of behind) addLeg(s, 1);
    const kbody = addPart(scene, P.body, 2);
    kroot.add(kbody);
    for (const s of front) addLeg(s, 3);
    return { root: kroot, body: kbody, legs: klegs, images: [kbody, ...klegs.map((L) => L.im)] };
  });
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
  return attachMirror(scene, rig, () => {
    const kroot = scene.add.container(0, 0).setVisible(false);
    const kwings = P.wings.map((s) => {
      const im = addPart(scene, s, 1);
      kroot.add(im);
      return { ...s, im };
    });
    const kabdomen = addPart(scene, P.abdomen, 2);
    kroot.add(kabdomen);
    const kbody = addPart(scene, P.body, 3);
    kroot.add(kbody);
    return { root: kroot, body: kbody, abdomen: kabdomen, wings: kwings, images: [kbody, kabdomen, ...kwings.map((w) => w.im)] };
  });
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
  return attachMirror(scene, rig, () => {
    const kroot = scene.add.container(0, 0).setVisible(false);
    const ksegs = P.segs.map((s) => ({ ...s }));
    for (const i of order) {
      const im = addPart(scene, P.segs[i], 1 + i * 0.01);
      kroot.add(im);
      ksegs[i].im = im;
    }
    return { root: kroot, segs: ksegs, images: ksegs.map((s) => s.im) };
  });
}

export function buildTypedRig(scene, type, seed = 1) {
  const need = {
    drone: 'rig-drone-body', hound: 'rig-hound-body', golem: 'rig-golem-body',
    wyrm: 'rig-wyrm-head', behemoth: 'rig-behemoth-body',
  }[type];
  if (!need || !scene.textures.exists(need)) return null;
  if (type === 'drone') return buildDrone(scene, seed);
  if (type === 'wyrm') return buildWyrm(scene, seed);
  return buildWalker(scene, type, seed);
}

function tickDrone(rig, o, idle) {
  const C = rig.C, dt = o.dt;
  const speedF = clamp(rig.v / C.maxV, 0, 1);
  const hover = (C.hover + Math.sin(rig.t * 3.15 + rig.seed) * 3.4 + speedF * 2);
  const wantBank = clamp((rig.angVel || 0) * 0.14, -0.22, 0.22) + Math.sin(rig.t * 1.2) * 0.02;
  rig.bank = lerp(rig.bank ?? 0, wantBank, clamp(dt * 5, 0, 1));
  placeRoots(rig, o, hover, rig.bank);
  // Wings flutter around the painted root; faster while moving.
  const flapHz = idle ? 15 : 24;
  const flapOf = (w, i) => Math.sin(rig.t * flapHz + i * 0.85 + rig.seed) * (idle ? 0.16 : 0.28) * w.flap;
  rig.wings.forEach((w, i) => w.im.setRotation(flapOf(w, i)));
  rig.kitB?.wings?.forEach((w, i) => w.im.setRotation(flapOf(w, i)));
  // Abdomen trails the bank and sways slightly.
  const trail = -rig.bank * 0.5 + Math.sin(rig.t * 2.4 + rig.seed) * (idle ? 0.03 : 0.06);
  rig.abdomen.setRotation(trail);
  rig.kitB?.abdomen?.setRotation(trail);
  tintAll(rig, o.tint);
  rig.g0.setVisible(false);
}

function tickWalker(rig, o, idle) {
  const bob = tickWalkLegs(rig, idle, o.dt);
  // Heavy types lean a little with the stride.
  const bank = rig.C.heavy ? Math.sin((rig.phase || 0) * TAU) * 0.03 * (rig.gaitOn || 0) : 0;
  placeRoots(rig, o, bob, bank);
  // Body stays put in the container (identity of the painting); bob is on the root.
  if (rig.dust) drawDust(rig, o.depth);
  else rig.g0.setVisible(false);
  tintAll(rig, o.tint);
}

function tickWyrm(rig, o, idle) {
  const speedF = clamp(rig.v / rig.C.maxV, 0, 1);
  const amp = (idle ? 2.4 : 6.2 + 3.5 * speedF);
  const freq = idle ? 1.7 : 3.1 + 1.4 * speedF;
  const bank = clamp((rig.angVel || 0) * 0.08, -0.12, 0.12);
  placeRoots(rig, o, 0, bank);
  const poseSeg = (s) => {
    const wave = Math.sin(rig.t * freq - s.t * TAU) * amp;
    const tw = Math.cos(rig.t * freq - s.t * TAU) * (idle ? 0.035 : 0.09);
    s.im.setPosition(s.pivot[0] - FOOT.x + s.n[0] * wave, s.pivot[1] - FOOT.y + s.n[1] * wave)
      .setRotation(tw);
  };
  for (const s of rig.segs) poseSeg(s);
  if (rig.kitB?.segs) for (const s of rig.kitB.segs) poseSeg(s);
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
