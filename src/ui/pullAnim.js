// Armory pull animations (preview/armory-gacha).
//   Beacon Call (leaders): "Option A: Beacon Beam". The Beacon spire charges (motes spiral in, rings
//   tighten, it shakes), fires a beam, and the cards drop face-down.
//   Armory Forge (gear): "Option B: Forge Burst". The gold chest rattles and heats up, light leaks from
//   under the lid, then the lid swings open around the chest's real, slanted BACK edge (the painted lid is its own
//   piece, drawn through the chest's perspective: foreshortened, then its painted underside shows) while soft
//   light and rays pour out of the opening; the cards rise out of the chest.
// After that both play the same way: the cards flip one at a time. Epic and Legendary build a colour
// flare first, then pop up big so the card is easy to read on a phone. Beacon Call uses the
// Beacon-sigil card back, Armory Forge the forge-crest back. All sounds are synthesized in audio.js ($0).
import Phaser from 'phaser';
import { GAME_WIDTH as W, GAME_HEIGHT as H, REDUCED_MOTION, PALETTE, RARITY, LEADERS, GEAR, GACHA } from '../config.js';
import { text, button, TITLE_FONT } from './widgets.js';
import { audio } from '../audio/audio.js';
import { gearTexture, leaderBig } from '../art/portraits.js';
import { SKIN, diamond, lerpC, oct } from './skin.js';
import { NAV_H } from './layout.js';
import { dupNote } from './screens/armory.js';

const ORDER = ['common', 'rare', 'epic', 'legendary'];
const TEAL = 0x5fe8e6;
// Forge chest geometry (game px). The closed chest art is 128x92 and drawn in three-quarter view: its lid seam and its back edge
// both run slanted (about 8 degrees, down to the right). tools/process_chest_lid.py cuts the art along that seam and paints the rest.
const SX0 = W / 2;
const CHEST_S = 2.7, CHEST_BOT = 500, CHEST_TOP = CHEST_BOT - 92 * CHEST_S, CHEST_L = -64 * CHEST_S;
// the hinge: the lid's back edge, from (HX0,HY0) to (HX1,HY1) in chest-art pixels; HT is its slope
const HX0 = 10, HY0 = 3, HX1 = 122, HY1 = 14, HT = (HY1 - HY0) / (HX1 - HX0);
// how fast the lifted edge climbs on screen compared to how fast it foreshortens (cot of the camera elevation, about 45 degrees)
const LID_K = 1, LID_OPEN = 1.885; // 108 degrees: the painted open lid leans back about that far
// the lid seam (top edge of the gold strap) as chest-art points, for clipping what rises out of the chest
const SEAM_PTS = [[-2, 29.7], [100, 43.6], [130, 36.5]];
const SEAM_Y = CHEST_TOP + 37 * CHEST_S;       // (the middle of the front lip)
const OPEN_Y = CHEST_TOP + 24 * CHEST_S;       // (the middle of the opening)
const SEAM_MASK = (() => { // everything above the slanted front lip (4px up), so cards rise out from behind the chest's front wall
  const at = ([ax, ay]) => ({ x: SX0 + (ax - 64) * CHEST_S, y: CHEST_TOP + ay * CHEST_S - 4 });
  const r = at(SEAM_PTS[2]), l = at(SEAM_PTS[0]);
  return [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: r.y }, r, at(SEAM_PTS[1]), l, { x: 0, y: l.y }];
})();
const GLOW_PAD = 40;                           // (the glow art has 40 art px of feathering around the chest)

export function playPull(ui, results) {
  ui.closeModal(true);
  const isGear = results[0]?.banner === 'gear';
  const single = results.length === 1;
  const best = results.reduce((b, r) => Math.max(b, ORDER.indexOf(r.rarity)), 0);
  const tellColor = best === 3 ? 0xffc46b : best === 2 ? 0xc58aff : TEAL;
  const c = ui.add.container(0, 0).setDepth(300);
  ui.reveal = c;
  const timers = [];
  const alive = () => ui.reveal === c && c.active;
  const later = (ms, fn) => { const e = ui.time.delayedCall(ms, () => { if (alive()) fn(); }); timers.push(e); return e; };
  const tw = (cfg) => ui.tweens.add(cfg);
  const ANT = REDUCED_MOTION ? 150 : single ? 1500 : 2400; // anticipation, ms

  // --- stage: dim, banner title, the Beacon spire
  const dim = ui.add.rectangle(W / 2, H / 2, W, H, 0x020305, 0.985).setInteractive();
  c.add(dim);
  const bgGlow = ui.add.image(W / 2, H / 2 - 40, 'glow').setBlendMode('ADD').setScale(4).setAlpha(0.25);
  c.add(bgGlow);
  const bname = (GACHA.banners[results[0]?.banner] ?? GACHA.banners.leader).name.toUpperCase();
  const rg = ui.add.graphics(); c.add(rg);
  for (let k = 0; k < 5; k++) rg.lineStyle(2, SKIN.gold, 0.8 - k * 0.15).lineBetween(W / 2 - 200 - (k + 1) * 30, 186, W / 2 - 200 - k * 30, 186).lineBetween(W / 2 + 200 + k * 30, 186, W / 2 + 200 + (k + 1) * 30, 186);
  diamond(rg, W / 2 - 200, 186, 6); diamond(rg, W / 2 + 200, 186, 6);
  c.add(text(ui, W / 2, 148, results.length > 1 ? `${bname}  ·  x10` : bname, 34, '#ffd27f', { fontStyle: 'bold', letterSpacing: 4, stroke: '#2e1e06', strokeThickness: 6 }).setOrigin(0.5));

  const SX = W / 2, SY = 420, tipY = 250;
  const EMBER = 0xff9a3c;
  const halo = ui.add.image(SX, isGear ? 380 : SY + 40, 'glow-white').setTint(isGear && best < 2 ? EMBER : tellColor).setBlendMode('ADD').setScale(3).setAlpha(0.1);
  const rings = ui.add.graphics().setBlendMode('ADD');
  let spire, spireHot, forge = null;
  if (isGear) {
    // the gold chest as body + lid: two painted pieces cut along the chest's real slanted seam
    const bodyIm = ui.add.image(0, 0, 'chest-gold-body').setOrigin(0.5, 1).setScale(CHEST_S);
    const bodyHot = ui.add.image(0, 0, 'chest-gold-body').setOrigin(0.5, 1).setScale(CHEST_S).setBlendMode('ADD').setTint(EMBER).setAlpha(0);
    const chestC = ui.add.container(SX, CHEST_BOT).add([bodyIm, bodyHot]);
    // the lid turns around the slanted back edge. Seen through the chest's perspective that turn is a plain 2x2 map (a vertical
    // squash about the slanted hinge line), which three nested containers can carry (rotate, scale, rotate: see poseLid)
    const lidU = ui.add.container(SX + CHEST_L + HX0 * CHEST_S, CHEST_TOP + HY0 * CHEST_S), lidS = ui.add.container(0, 0), lidV = ui.add.container(0, 0);
    const onHinge = (im, k = CHEST_S) => im.setOrigin(0, 0).setPosition(-HX0 * CHEST_S, -HY0 * CHEST_S).setScale(k);
    const lidIm = onHinge(ui.add.image(0, 0, 'chest-gold-lid'));
    const lidHot = onHinge(ui.add.image(0, 0, 'chest-gold-lid').setBlendMode('ADD').setTint(EMBER).setAlpha(0));
    const inIm = onHinge(ui.add.image(0, 0, 'chest-lid-inner'), CHEST_S / 2).setVisible(false);   // the lid's painted underside
    const inHot = onHinge(ui.add.image(0, 0, 'chest-lid-inner').setBlendMode('ADD').setTint(EMBER).setAlpha(0), CHEST_S / 2).setVisible(false);
    lidV.add([lidIm, lidHot, inIm, inHot]); lidS.add(lidV); lidU.add(lidS);
    // the open chest (open lid, crystals and coins) waits underneath and takes over once the lid has swung back
    const openC = ui.add.image(SX, CHEST_BOT, 'chest-gold-open').setOrigin(0.5, 1).setScale(CHEST_S).setAlpha(0);
    // light: a soft glow shaped like the chest opening (it shows through the crack under the lid and bleeds over the lip),
    // and feathered rays fanning up out of it
    const GX = SX + CHEST_L - GLOW_PAD * CHEST_S, GY = CHEST_TOP - GLOW_PAD * CHEST_S;
    const glowIm = ui.add.image(GX, GY, 'chest-glow').setOrigin(0, 0).setScale(CHEST_S / 2).setBlendMode('ADD').setAlpha(0);
    const glowTop = ui.add.image(GX, GY, 'chest-glow').setOrigin(0, 0).setScale(CHEST_S / 2).setBlendMode('ADD').setAlpha(0);
    const rays = ui.add.image(SX, OPEN_Y + 6, 'chest-rays').setOrigin(0.5, 1).setBlendMode('ADD').setTint(0xffe2a6).setScale(1.7).setAlpha(0);
    c.add([halo, openC, chestC, glowIm, lidU, glowTop, rays, rings]);
    forge = { bodyIm, bodyHot, chestC, lidIm, lidHot, lidC: lidU, lidS, lidV, inIm, inHot, openC, seamGlow: glowIm, glowTop, rays, GX, GY, lid: { th: 0, m: 1, under: false, mMin: 1, tiltMax: 0, underSeen: false, innerSeen: false } };
    spire = chestC; spireHot = bodyHot;
  } else {
    spire = ui.add.image(SX, SY, 'art-beacon');
    spire.setScale(400 / spire.width);
    spireHot = ui.add.image(SX, SY, 'art-beacon').setScale(spire.scale).setBlendMode('ADD').setTint(0x8ff8f2).setAlpha(0);
    c.add([halo, spire, spireHot, rings]);
  }
  ui.revealForge = forge; // (tests look at the chest parts)
  const fxObjs = isGear ? [halo, forge.chestC, forge.lidC, forge.openC, forge.seamGlow, forge.glowTop, forge.rays, rings, bgGlow] : [halo, spire, spireHot, rings, bgGlow];

  // --- cards
  const CW = single ? 300 : 156, CH = Math.round(CW * 1.4);
  const cols = single ? 1 : 4, rowsN = Math.ceil(results.length / cols);
  const gapX = 14, pitch = CH + (single ? 70 : 58), gridTop = single ? 300 : 236;
  const backKey = isGear ? 'cardback-gear' : 'cardback-leader';
  const dark = ui.add.rectangle(W / 2, H / 2, W, H, 0x000000, 0); c.add(dark);
  const signal = text(ui, W / 2, 210, '✦  LEGENDARY SIGNAL  ✦', 22, '#ffc46b', { fontStyle: 'bold', letterSpacing: 4, stroke: '#2e1e06', strokeThickness: 5 }).setOrigin(0.5).setAlpha(0);
  c.add(signal);
  const cards = results.map((r, i) => {
    const row = Math.floor(i / cols), inRow = Math.min(cols, results.length - row * cols), col = i % cols;
    const cx = W / 2 + (col - (inRow - 1) / 2) * (CW + gapX), cy = gridTop + CH / 2 + row * pitch;
    const R = RARITY[r.rarity];
    const holder = ui.add.container(-1000, -1000);
    const glow = ui.add.image(0, 0, 'glow-white').setTint(R.color).setBlendMode('ADD').setScale((CW / 128) * (r.rarity === 'legendary' ? 3.4 : r.rarity === 'epic' ? 2.8 : 1.8)).setAlpha(0);
    const back = ui.add.image(0, 0, backKey).setDisplaySize(CW, CH);
    const front = buildFront(ui, r, CW, CH, single).setVisible(false);
    const tag = text(ui, 0, CH / 2 + 12, `${dupNote(r)}${r.kind === 'gear' && r.result === 'new' ? `  ${GEAR[r.id].slot}` : ''}`, single ? 26 : 17, r.result === 'new' ? PALETTE.textGold : PALETTE.textCyan, { fontStyle: 'bold' }).setOrigin(0.5, 0).setAlpha(0);
    const pityTag = r.pity ? text(ui, 0, CH / 2 + (single ? 46 : 34), 'PITY', single ? 18 : 12, '#c58aff', { letterSpacing: 2 }).setOrigin(0.5, 0).setAlpha(0) : null;
    holder.add([glow, back, front]);
    c.add(holder); c.add(tag); if (pityTag) c.add(pityTag);
    tag.setPosition(cx, cy + CH / 2 + 12); if (pityTag) pityTag.setPosition(cx, cy + CH / 2 + (single ? 46 : 34));
    holder.setAlpha(0);
    return { r, holder, back, front, glow, tag, pityTag, cx, cy, shown: false, landed: false, i };
  });
  ui.revealCards = cards;

  // --- summary + button
  const gridBottom = gridTop + (rowsN - 1) * pitch + CH + 60;
  const by = Math.min(H - NAV_H - 70, gridBottom + 120);
  const counts = results.reduce((m, r) => ((m[r.rarity] = (m[r.rarity] ?? 0) + 1), m), {});
  const summary = text(ui, W / 2, by - 74, ['legendary', 'epic', 'rare', 'common'].filter((k) => counts[k]).map((k) => `${counts[k]} ${RARITY[k].name}`).join('  ·  '), 22, PALETTE.textDim, { align: 'center' }).setOrigin(0.5, 0).setAlpha(0);
  c.add(summary);
  let done = false, settled = false, phase = 'ant';
  const btn = button(ui, W / 2, by, 320, 76, 'Reveal All', () => {
    if (!done) { skip(); return; }
    if (!settled) return; // Reveal All is still flipping the cards; Continue only counts once they have landed
    ui.closeReveal();
  }, { style: 'gold', size: 26 });
  c.add(btn);

  // Pose the lid for a turn of th radians around the slanted back edge. A point at distance v from the hinge line (measured
  // straight down the art) lands at v * m(th) from it, m = cos(th) - K sin(th): the front edge comes up and foreshortens, is edge-on
  // at m = 0 and then swings past, so the lid's painted underside shows. In art pixels that is the map
  // [[1, 0], [HT (1 - m), m]] about the hinge anchor, split here into rotate * scale * rotate (SVD) for the nested containers.
  function poseLid(th, jx = 0, by = 0, shake = 0) {
    const f = forge, m = Math.cos(th) - LID_K * Math.sin(th);
    let a = 1, b = 0, cc = HT * (1 - m), d = m;
    if (shake) { const co = Math.cos(shake), si = Math.sin(shake); [a, b, cc, d] = [co * a - si * cc, co * b - si * d, si * a + co * cc, si * b + co * d]; }
    const E = (a + d) / 2, F = (a - d) / 2, G = (cc + b) / 2, Hh = (cc - b) / 2;
    const Q = Math.hypot(E, Hh), R = Math.hypot(F, G), a1 = Math.atan2(G, F), a2 = Math.atan2(Hh, E);
    f.lidC.setPosition(SX + CHEST_L + HX0 * CHEST_S + jx, CHEST_TOP + HY0 * CHEST_S + by).setRotation((a2 + a1) / 2);
    f.lidS.setScale(Q + R, Q - R); f.lidV.setRotation((a2 - a1) / 2);
    f.lid.th = th; f.lid.m = m;
    const under = m < 0; f.lid.under = under;
    f.lidIm.setVisible(!under); f.lidHot.setVisible(!under); f.inIm.setVisible(under); f.inHot.setVisible(under);
    f.lid.mMin = Math.min(f.lid.mMin, m); f.lid.tiltMax = Math.max(f.lid.tiltMax, Math.abs(f.lidC.rotation)); // (the tests read these)
    if (under) { f.lid.underSeen = true; f.lid.innerSeen = f.lid.innerSeen || (f.inIm.visible && !f.lidIm.visible); }
  }
  // the chest and its light move together (rattle)
  function moveChest(jx, by) {
    const f = forge;
    f.chestC.setPosition(SX + jx, CHEST_BOT + by);
    f.seamGlow.setPosition(f.GX + jx, f.GY + by); f.glowTop.setPosition(f.GX + jx, f.GY + by);
  }

  // ---------------------------------------------------------------- anticipation
  const sparks = [];
  const ch = { v: 0 };
  let antTw = null, chargeNoise = null;
  const antStart = ui.time.now;
  const drawRings = (v) => {
    rings.clear();
    const t = (ui.time.now - antStart) / 1000;
    for (let i = 0; i < 3; i++) {
      const rr = (1 - ((t * 0.9 + i / 3) % 1)) * 230 * (1 - v * 0.45);
      rings.lineStyle(3, i === 1 ? 0xffc46b : tellColor, 0.55 * v + 0.05).strokeEllipse(SX, SY + 130, rr * 2, rr * 0.64);
    }
  };
  if (REDUCED_MOTION) { later(ANT, fire); }
  else {
    audio.play('charge', { dur: ANT / 1000, gap: 0 });
    antTw = tw({
      targets: ch, v: 1, duration: ANT, ease: 'Sine.easeIn',
      onUpdate: () => {
        if (!alive() || phase !== 'ant') return;
        const v = ch.v;
        halo.setAlpha(0.1 + v * 0.8).setScale(3 + v * 3.2);
        if (isGear) {
          // the chest rattles harder and glows hotter; the lid starts to lift at the FRONT (the slanted back edge stays put)
          // and soft light leaks out of the widening crack
          const f = forge, tt = (ui.time.now - antStart) / 1000, amp = v * v * 7;
          const jx = Math.sin(tt * 70) * amp * 0.5, jy = -Math.abs(Math.sin(tt * 22)) * v * 6;
          const crack = Math.max(0, v - 0.4) / 0.6; // the lid only starts to lift in the last part
          const by = jy * 0.4;
          moveChest(jx, by);
          poseLid(crack * crack * 0.19, jx, by, Math.sin(tt * 18) * v * v * 0.012);
          f.bodyHot.setAlpha(v * 0.6); f.lidHot.setAlpha(v * 0.6);
          f.seamGlow.setAlpha(Math.min(0.6, 0.05 + v * 0.55) * (0.3 + 0.7 * crack));
          f.glowTop.setAlpha(crack * 0.16 * (0.8 + 0.2 * Math.sin(tt * 30)));
          f.rays.setAlpha(crack * crack * 0.25).setScale(1.0 + crack * 0.3);
          return;
        }
        spireHot.setAlpha(v * 0.7);
        const amp = v > 0.55 ? (v - 0.55) * 14 : 0;
        spire.setPosition(SX + (Math.random() - 0.5) * amp, SY + (Math.random() - 0.5) * amp);
        spireHot.setPosition(spire.x, spire.y);
        drawRings(v);
      },
      onComplete: () => { if (alive() && phase === 'ant') fire(); },
    });
    const N = single ? 14 : 26;
    const spit = isGear ? ui.add.particles(SX, CHEST_TOP + 30 * CHEST_S, 'spark', { speed: { min: 110, max: 340 }, angle: { min: -112, max: -68 }, gravityY: 760, lifespan: 700, scale: { start: 1.1, end: 0 }, tint: [0xffd27f, EMBER, 0xffffff], blendMode: 'ADD', emitting: false }) : null;
    if (spit) c.add(spit);
    for (let k = 0; k < N; k++) {
      later((ANT - 700) * (k / N) + Math.random() * 120, () => {
        if (phase !== 'ant') return;
        if (isGear) { spit.explode(1 + Math.floor((k / N) * 4)); return; } // sparks spit out of the seam, more and more often
        const a = Math.random() * Math.PI * 2, rad = 280 + Math.random() * 160;
        const s = ui.add.image(SX + Math.cos(a) * rad, tipY + 110 + Math.sin(a) * rad * 0.55, 'spark').setBlendMode('ADD').setTint(k % 4 === 0 ? 0xffd27f : tellColor).setScale(0.8 + Math.random() * 0.8).setAlpha(0);
        c.add(s); sparks.push(s);
        tw({ targets: s, x: SX, y: tipY + 60, alpha: { from: 0, to: 1 }, duration: 640, ease: 'Quad.easeIn', onComplete: () => s.destroy() });
      });
    }
  }

  // ---------------------------------------------------------------- beam + drop
  function fire(fast = false) {
    if (phase !== 'ant') return;
    phase = 'drop';
    antTw?.stop();
    rings.clear();
    audio.play('beam', { gap: 0 }); audio.haptic([20, 30, 60]);
    const beamCol = best === 3 ? 0xffd27f : 0x8ff8f2;
    const flash = ui.add.rectangle(W / 2, H / 2, W, H, best === 3 ? 0xfff0c8 : 0xffffff, isGear ? 0.12 : 0.55); c.add(flash);
    tw({ targets: flash, alpha: 0, duration: 340, ease: 'Quad.easeOut', onComplete: () => flash.destroy() });
    if (isGear) forgeBurst(); else {
      const outer = ui.add.image(SX, tipY / 2, 'glow-white').setTint(beamCol).setBlendMode('ADD').setScale(1.9, (tipY / 128) * 1.5).setAlpha(0.95);
      const core = ui.add.rectangle(SX, tipY / 2, 34, tipY + 20, 0xffffff, 1).setBlendMode('ADD');
      const bloom = ui.add.image(SX, tipY, 'glow-white').setTint(beamCol).setBlendMode('ADD').setScale(5).setAlpha(0.9);
      c.add([outer, core, bloom]);
      tw({ targets: core, scaleX: 2.6, alpha: 0, duration: 700, ease: 'Cubic.easeOut', onComplete: () => core.destroy() });
      tw({ targets: outer, scaleX: 3.4, alpha: 0, duration: 900, ease: 'Cubic.easeOut', onComplete: () => outer.destroy() });
      tw({ targets: bloom, scale: 9, alpha: 0, duration: 800, ease: 'Cubic.easeOut', onComplete: () => bloom.destroy() });
      const burst = ui.add.particles(SX, tipY, 'spark', { speed: { min: 120, max: 520 }, angle: { min: 180, max: 360 }, lifespan: 900, scale: { start: 1.5, end: 0 }, tint: [beamCol, 0xffffff], blendMode: 'ADD', emitting: false });
      c.add(burst); burst.explode(46);
      tw({ targets: spire, scale: spire.scale * 0.86, duration: 260, yoyo: true, ease: 'Quad.easeOut' });
      tw({ targets: [spire, spireHot], alpha: 0.28, duration: 800, delay: 200 });
      tw({ targets: halo, alpha: 0.18, duration: 800, delay: 200 });
      tw({ targets: bgGlow, alpha: 0.12, duration: 800 });
      spireHot.setAlpha(0.8); tw({ targets: spireHot, alpha: 0, duration: 500 });
    }
    // cards drop out of the beam, one after another
    // Forge: the cards wait for the lid to swing open, then rise out one after another
    const step = isGear ? (single ? 0 : 120) : single ? 0 : 70, t0 = isGear ? 500 : 150;
    cards.forEach((cd, k) => later(t0 + k * step, () => dropCard(cd, fast)));
    const dropEnd = t0 + (cards.length - 1) * step + (isGear ? (single ? 1750 : 1150) : 700);
    later(dropEnd + 250, startFlips);
  }

  // Forge Burst: the lid swings up and back around the chest's slanted back edge. Seen from the front it foreshortens (the front
  // edge climbs toward the hinge line, the lid darkens as it turns from the light), passes edge-on, and then its painted
  // underside shows. Soft light and rays pour out of the opening. Once the lid is standing open the painted open chest
  // (crystals and coins) takes over, and motes drift up.
  function forgeBurst() {
    const f = forge, hot = best === 3 ? 0xffd27f : best === 2 ? 0xe0b0ff : 0xffe2a6;
    audio.play('beam', { gap: 0 });
    const th0 = f.lid.th, swing = { p: 0 }, sm = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };
    tw({
      targets: swing, p: 1, duration: 560, ease: 'Sine.easeInOut',
      onUpdate: () => {
        if (!alive() || !f.lidC.active) return;
        const p = swing.p, th = th0 + (LID_OPEN - th0) * p;
        poseLid(th);
        f.lidIm.setTint(lerpC(0xffffff, 0x7d6a4c, Math.min(1, th / 0.8)));   // it turns away from the light
        f.lidHot.setAlpha(Math.max(0, 0.6 - p * 1.4));
        f.inHot.setAlpha(0.28 + 0.2 * sm((p - 0.4) / 0.4));                   // its inside is lit by the chest
        f.seamGlow.setAlpha(0.7 + 0.15 * p); f.glowTop.setAlpha(0.12 * (1 - p * 0.6));
        f.rays.setAlpha(0.42 * sm((p - 0.15) / 0.5)).setScale(1.25 + 0.4 * p);
      },
    });
    // the painted open chest takes the lid's place (its lid is already standing open behind the body)
    later(470, () => {
      f.openC.setScale(CHEST_S * 0.97, CHEST_S * 0.9);
      tw({ targets: f.openC, alpha: 1, duration: 150 });
      tw({ targets: f.openC, scaleX: CHEST_S, scaleY: CHEST_S, duration: 300, ease: 'Back.easeOut' });
      tw({ targets: [f.chestC, f.lidC], alpha: 0, duration: 150, onComplete: () => { f.chestC.setVisible(false); f.lidC.setVisible(false); } });
      tw({ targets: [f.seamGlow, f.glowTop], alpha: 0, duration: 450 });
    });
    tw({ targets: f.rays, alpha: 0, scaleY: 1.9, duration: 1100, delay: 520, ease: 'Sine.easeOut' });
    f.bodyHot.setAlpha(0.9); tw({ targets: f.bodyHot, alpha: 0, duration: 400 });
    // light spilling up out of the opening: a soft column that grows from it, plus a bloom
    const col = ui.add.image(SX, OPEN_Y - 10, 'glow-white').setTint(hot).setBlendMode('ADD').setScale(1.5, 0.5).setAlpha(0.8);
    const core = ui.add.image(SX, OPEN_Y - 10, 'glow-white').setTint(0xffffff).setBlendMode('ADD').setScale(0.55, 0.9).setAlpha(0.7);
    const bloom = ui.add.image(SX, OPEN_Y - 4, 'glow-white').setTint(hot).setBlendMode('ADD').setScale(2).setAlpha(0.4);
    c.add([col, core, bloom]);
    tw({ targets: col, y: OPEN_Y - 140, scaleY: 4, scaleX: 2.6, alpha: 0, duration: 1000, ease: 'Cubic.easeOut', onComplete: () => col.destroy() });
    tw({ targets: core, y: OPEN_Y - 120, scaleY: 3.6, scaleX: 0.9, alpha: 0, duration: 700, ease: 'Cubic.easeOut', onComplete: () => core.destroy() });
    tw({ targets: bloom, scale: 8, alpha: 0, duration: 900, ease: 'Cubic.easeOut', onComplete: () => bloom.destroy() });
    // sparks fountain: gold, ember and teal (crystal glints), thrown up then falling back; then slow motes drifting up in the light
    const fount = ui.add.particles(SX, OPEN_Y, 'spark', { speed: { min: 260, max: 760 }, angle: { min: -122, max: -58 }, gravityY: 980, lifespan: 1400, scale: { start: 1.6, end: 0 }, tint: [0xffd27f, EMBER, TEAL, 0xffffff], blendMode: 'ADD', emitting: false });
    const motes = ui.add.particles(SX, OPEN_Y + 8, 'spark', { x: { min: -120, max: 120 }, speed: { min: 14, max: 60 }, angle: { min: -110, max: -70 }, gravityY: -26, lifespan: { min: 1500, max: 2600 }, scale: { start: 0.3, end: 0 }, alpha: { start: 0.85, end: 0 }, tint: [0xffe2a6, 0xfff3d0, TEAL], blendMode: 'ADD', emitting: false });
    c.add([fount, motes]); fount.explode(40);
    later(200, () => fount.explode(26)); later(420, () => fount.explode(14));
    for (let k = 0; k < 10; k++) later(250 + k * 130, () => motes.explode(1));
    tw({ targets: f.openC, alpha: 0.35, duration: 800, delay: 1900 });
    tw({ targets: halo, alpha: 0.18, duration: 800, delay: 200 });
    tw({ targets: bgGlow, alpha: 0.12, duration: 800 });
  }

  function dropCard(cd, fast = false) {
    if (cd.landed) return;
    cd.landed = true;
    const h = cd.holder;
    if (isGear) {
      // the card RISES out of the chest: it starts inside, hidden behind the front wall (clipped at the chest's front rim),
      // slides up out of the opening, hovers (single pull), then flies to its place in the grid, ready to flip
      const n = results.length, riseY = single ? 262 : SEAM_Y - 110 - (cd.i % 2) * 16, riseS = single ? 0.52 : 0.4;
      const rx = single ? SX : SX + (cd.i - (n - 1) / 2) * 15;
      const fly = () => {
        if (!alive() || !h.active) return;
        if (cd.mg) { h.clearMask(); cd.mg.destroy(); cd.mg = null; }
        c.bringToTop(h);
        tw({ targets: cd.glow, alpha: 0, duration: 300 });
        tw({ targets: h, x: cd.cx, y: cd.cy, scale: 1, duration: fast ? 230 : 640, ease: 'Sine.easeInOut', onComplete: () => audio.play('land', { gap: 40 }) });
      };
      ui.tweens.killTweensOf(h);
      if (fast) { h.setPosition(rx, riseY).setAlpha(1).setScale(riseS); fly(); return; }
      h.setPosition(rx, SEAM_Y + 80).setAlpha(1).setScale(0.28).setAngle(0);
      cd.mg = ui.make.graphics({}, false).fillPoints(SEAM_MASK, true);
      h.setMask(cd.mg.createGeometryMask());
      c.moveTo(h, c.getIndex(forge.openC) + 1);        // in front of the open chest's inside, but clipped behind its front wall
      audio.play('land', { gap: 40 });
      tw({ targets: cd.glow, alpha: 0.7, duration: 300 });
      tw({ targets: h, y: riseY, scale: riseS, duration: single ? 560 : 380, ease: 'Cubic.easeOut', onComplete: () => { if (alive() && h.active) tw({ targets: h, alpha: 1, duration: single ? 460 : 1, onComplete: fly }); } });
      return;
    }
    h.setPosition(SX, -CH).setAlpha(0).setScale(0.55).setAngle(cd.i % 2 ? -38 : 38);
    ui.tweens.killTweensOf(h);
    tw({ targets: h, alpha: 1, duration: 140 });
    tw({ targets: h, x: cd.cx, y: cd.cy, scale: 1, angle: 0, duration: fast ? 220 : 600, ease: 'Back.easeOut', onComplete: () => audio.play('land', { gap: 40 }) });
  }

  // ---------------------------------------------------------------- flips
  function startFlips() {
    if (phase !== 'drop') return;
    phase = 'flip';
    let t = 80;
    cards.forEach((cd) => {
      const rar = cd.r.rarity;
      const pre = rar === 'legendary' ? 900 : rar === 'epic' ? 500 : 0;
      if (pre) later(t, () => buildUp(cd, pre));
      later(t + pre, () => flip(cd));
      t += pre + (rar === 'legendary' ? 1100 : rar === 'epic' ? 700 : 480);
    });
    later(t + 500, finish);
  }

  function buildUp(cd, ms) {
    if (cd.shown) return;
    const leg = cd.r.rarity === 'legendary', col = RARITY[cd.r.rarity].color;
    c.bringToTop(dark); c.bringToTop(cd.holder);
    tw({ targets: dark, alpha: leg ? 0.62 : 0.35, duration: 260 });
    if (leg) tw({ targets: signal, alpha: 1, duration: 240 });
    audio.play('charge', { dur: ms / 1000, gap: 0 });
    tw({ targets: cd.glow, alpha: leg ? 0.9 : 0.7, duration: ms });
    const cnt = { v: 0 };
    tw({
      targets: cnt, v: 1, duration: ms, ease: 'Sine.easeIn',
      onUpdate: () => { if (!alive() || cd.shown) return; const j = cnt.v * (leg ? 4.5 : 2.6); cd.holder.setPosition(cd.cx + (Math.random() - 0.5) * 2 * j, cd.cy + (Math.random() - 0.5) * 2 * j).setScale(1 + cnt.v * (leg ? 0.14 : 0.07)); },
    });
    for (let k = 0; k < (leg ? 14 : 7); k++) {
      later(k * (ms / (leg ? 14 : 7)), () => {
        if (cd.shown) return;
        const a = Math.random() * Math.PI * 2, rad = CW * 0.9 + 40;
        const s = ui.add.image(cd.cx + Math.cos(a) * rad, cd.cy + Math.sin(a) * rad, 'spark').setBlendMode('ADD').setTint(col).setScale(0.9);
        c.add(s); tw({ targets: s, x: cd.cx, y: cd.cy, alpha: 0, duration: 380, ease: 'Quad.easeIn', onComplete: () => s.destroy() });
      });
    }
  }

  function flip(cd, fast = false) {
    if (cd.shown || !cd.holder.active) return;
    cd.shown = true;
    if (cd.mg) { cd.holder.clearMask(); cd.mg.destroy(); cd.mg = null; } // (still clipped inside the chest: let it out)
    const rar = cd.r.rarity, big = rar === 'legendary' || rar === 'epic', leg = rar === 'legendary';
    const S = single ? 1.08 : leg ? 1.85 : rar === 'epic' ? 1.6 : 1.42;
    const tx = Phaser.Math.Clamp(cd.cx, (CW * S) / 2 + 14, W - (CW * S) / 2 - 14);
    const tyy = single ? cd.cy : Phaser.Math.Clamp(cd.cy, gridTop + (CH * S) / 2 - 20, H - NAV_H - (CH * S) / 2);
    ui.tweens.killTweensOf(cd.holder);
    c.bringToTop(cd.holder);
    audio.play('flip', { gap: 30 });
    const out = fast ? 90 : 220, inn = fast ? 110 : 240;
    tw({
      targets: cd.holder, scaleX: 0, scaleY: S, x: tx, y: tyy, duration: out, ease: 'Quad.easeIn',
      onComplete: () => {
        if (!alive() || !cd.holder.active) return;
        cd.back.setVisible(false); cd.front.setVisible(true);
        tw({ targets: cd.holder, scaleX: S, duration: inn, ease: 'Back.easeOut' });
        tw({ targets: [cd.tag, cd.pityTag].filter(Boolean), alpha: 1, duration: 260, delay: fast ? 0 : 200 });
        tw({ targets: cd.glow, alpha: big ? 0.95 : 0.4, duration: 260 });
        audio.play('reveal', { rarity: rar, gap: 30 });
        if (big) audio.haptic(leg ? [30, 50, 60] : 25);
        if (!fast) flare(cd, S, tx, tyy);
        // settle back into the grid
        const hold = fast ? 0 : leg ? 950 : rar === 'epic' ? 450 : single ? 0 : 140;
        if (single) return;
        later(inn + hold, () => {
          if (!cd.holder.active) return;
          tw({ targets: cd.holder, scale: 1, x: cd.cx, y: cd.cy, duration: fast ? 160 : 340, ease: 'Sine.easeInOut' });
          if (leg || rar === 'epic') tw({ targets: dark, alpha: 0, duration: 400 });
          if (leg) tw({ targets: signal, alpha: 0, duration: 300 });
        });
      },
    });
  }

  // colour flare when a card turns over: expanding ring, rotating rays and a spark burst (Epic and up)
  function flare(cd, S, x, y) {
    const rar = cd.r.rarity, leg = rar === 'legendary', col = RARITY[rar].color;
    const ring = ui.add.image(x, y, 'glow-white').setTint(col).setBlendMode('ADD').setScale(0.6).setAlpha(rar === 'common' ? 0.35 : 0.9);
    c.addAt(ring, c.getIndex(cd.holder));
    tw({ targets: ring, scale: leg ? 9 : rar === 'epic' ? 6 : rar === 'rare' ? 4 : 3, alpha: 0, duration: leg ? 1300 : 800, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
    if (rar === 'common') return;
    if (rar === 'epic' || leg) {
      const rays = ui.add.graphics({ x, y }).setBlendMode('ADD'); c.addAt(rays, c.getIndex(cd.holder));
      const n = leg ? 16 : 10, len = leg ? 620 : 380;
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; rays.fillStyle(col, 0.5).fillTriangle(Math.cos(a - 0.05) * 40, Math.sin(a - 0.05) * 40, Math.cos(a + 0.05) * 40, Math.sin(a + 0.05) * 40, Math.cos(a) * len, Math.sin(a) * len); }
      rays.setAlpha(0.9).setScale(0.4);
      tw({ targets: rays, scale: 1, angle: leg ? 50 : 30, alpha: 0, duration: leg ? 1500 : 950, ease: 'Cubic.easeOut', onComplete: () => rays.destroy() });
      const burst = ui.add.particles(x, y, 'spark', { speed: { min: 90, max: leg ? 420 : 240 }, lifespan: 850, scale: { start: 1.5, end: 0 }, tint: [col, 0xffffff], blendMode: 'ADD', emitting: false });
      c.add(burst); burst.explode(leg ? 64 : 30);
    }
    if (leg) {
      const fl = ui.add.rectangle(W / 2, H / 2, W, H, 0xffb347, 0.4); c.addAt(fl, c.getIndex(cd.holder));
      tw({ targets: fl, alpha: 0, duration: 520, onComplete: () => fl.destroy() });
      bgGlow.setTint(0xffd27f); tw({ targets: bgGlow, alpha: 0.7, duration: 240, yoyo: true });
    }
  }

  function finish() {
    if (settled) return;
    done = true; settled = true; phase = 'done';
    btn.setLabel('Continue');
    tw({ targets: summary, alpha: 1, duration: 300 });
    tw({ targets: [dark, signal], alpha: 0, duration: 250 });
  }

  // Reveal All: skip whatever is left (anticipation, drop, slow flips) and show every card
  function skip() {
    if (done) return;
    timers.forEach((e) => e.remove(false)); timers.length = 0;
    antTw?.stop();
    if (phase === 'ant') {
      phase = 'drop';
      if (isGear) { // the chest has not opened yet: open it at once
        ui.tweens.killTweensOf([forge.chestC, forge.lidC, forge.openC, forge.seamGlow, forge.glowTop, forge.rays]);
        forge.chestC.setVisible(false); forge.lidC.setVisible(false); forge.seamGlow.setAlpha(0); forge.glowTop.setAlpha(0); forge.rays.setAlpha(0); forge.openC.setAlpha(1);
      }
      sparks.forEach((s) => s.destroy());
      tw({ targets: fxObjs, alpha: 0.2, duration: 200 });
      rings.clear();
    }
    phase = 'flip';
    cards.forEach((cd) => dropCard(cd, true));
    later(260, () => { cards.forEach((cd) => flip(cd, true)); later(420, finish); });
    btn.setLabel('Continue');
    done = true; // the next tap closes; summary shows once the flips land
    later(700, () => tw({ targets: summary, alpha: 1, duration: 250 }));
    tw({ targets: [dark, signal], alpha: 0, duration: 200 });
  }

  c.alpha = 0;
  tw({ targets: c, alpha: 1, duration: 260, ease: 'Sine.easeOut' });
  return c;
}

// card front: dark rarity-tinted field, painted art, the gold frame, name and rarity
function buildFront(ui, r, CW, CH, single) {
  const R = RARITY[r.rarity];
  const f = ui.add.container(0, 0);
  const g = ui.add.graphics(); f.add(g);
  const ins = CW * 0.062;
  const pts = oct(-CW / 2 + ins, -CH / 2 + ins, CW - ins * 2, CH - ins * 2, CW * 0.07);
  g.fillGradientStyle(lerpC(R.color, 0x10141b, 0.72), lerpC(R.color, 0x10141b, 0.72), 0x07090d, 0x07090d, 1, 1, 1, 1).fillPoints(pts, true);
  g.fillGradientStyle(R.color, R.color, R.color, R.color, 0, 0, 0.4, 0.4).fillRect(-CW / 2 + ins, CH * 0.12, CW - ins * 2, CH * 0.38 - ins);
  const key = r.kind === 'leader' ? (single ? leaderBig(ui, r.id) : `leader-${r.id}`) : gearTexture(r.id);
  const art = ui.add.image(0, -CH * 0.1, key);
  art.setScale(Math.min((CW * (r.kind === 'leader' ? 0.8 : 0.74)) / art.width, (CH * 0.52) / art.height));
  f.add(art);
  const frame = ui.add.image(0, 0, 'cardfront-frame').setDisplaySize(CW, CH);
  f.add(frame);
  g.lineStyle(single ? 4 : 2.5, R.color, 0.95).strokePoints(oct(-CW / 2 + ins + 2, -CH / 2 + ins + 2, CW - ins * 2 - 4, CH - ins * 2 - 4, CW * 0.06), true);
  const nm = (LEADERS[r.id] ?? GEAR[r.id]).name;
  f.add(text(ui, 0, CH * 0.235, nm, single ? 32 : 18, R.hex, { fontStyle: 'bold', align: 'center', stroke: '#05070a', strokeThickness: single ? 5 : 3, wordWrap: { width: CW - ins * 3 } }).setOrigin(0.5, 0));
  f.add(text(ui, 0, CH * 0.345, R.name.toUpperCase(), single ? 21 : 13, R.hex, { letterSpacing: 2, stroke: '#05070a', strokeThickness: single ? 4 : 2 }).setOrigin(0.5, 0));
  return f;
}
