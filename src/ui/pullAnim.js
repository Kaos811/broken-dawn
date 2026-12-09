// Armory pull animations (preview/armory-gacha).
//   Beacon Call (leaders): "Option A: Beacon Beam". The Beacon spire charges (motes spiral in, rings
//   tighten, it shakes), fires a beam, and the cards drop face-down.
//   Armory Forge (gear): "Option B: Forge Burst". The gold chest rattles and heats up, light leaks from
//   the seam, the lid cracks and then lifts off in a burst of light and sparks, and the cards fly out.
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
// Forge chest geometry (game px): the closed chest art is 128x92, cut into lid (top 43 rows) and body
const CHEST_S = 2.7, CHEST_SPLIT = 43, CHEST_BOT = 500, SEAM_Y = CHEST_BOT - (92 - CHEST_SPLIT) * CHEST_S;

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
    // the gold chest in two halves (body + lid) so the lid can really lift: frames cut from one texture
    const tex = ui.textures.get('chest-gold');
    if (!tex.has('bd-lid')) { tex.add('bd-lid', 0, 0, 0, 128, CHEST_SPLIT); tex.add('bd-body', 0, 0, CHEST_SPLIT, 128, 92 - CHEST_SPLIT); }
    const bodyIm = ui.add.image(0, 0, 'chest-gold', 'bd-body').setOrigin(0.5, 1).setScale(CHEST_S);
    const bodyHot = ui.add.image(0, 0, 'chest-gold', 'bd-body').setOrigin(0.5, 1).setScale(CHEST_S).setBlendMode('ADD').setTint(EMBER).setAlpha(0);
    const chestC = ui.add.container(SX, CHEST_BOT).add([bodyIm, bodyHot]);
    const lidIm = ui.add.image(0, 0, 'chest-gold', 'bd-lid').setOrigin(0.5, 1).setScale(CHEST_S);
    const lidHot = ui.add.image(0, 0, 'chest-gold', 'bd-lid').setOrigin(0.5, 1).setScale(CHEST_S).setBlendMode('ADD').setTint(EMBER).setAlpha(0);
    const lidC = ui.add.container(SX, SEAM_Y).add([lidIm, lidHot]);
    // the open chest (crystals and coins) waits underneath and takes over as the lid lifts
    const openC = ui.add.image(SX, CHEST_BOT, 'chest-gold-open').setOrigin(0.5, 1).setScale(CHEST_S).setAlpha(0);
    // light that leaks out of the seam before the lid goes
    const seamGlow = ui.add.image(SX, SEAM_Y - 2, 'glow-white').setTint(0xffd27f).setBlendMode('ADD').setScale(0.3, 0.12).setAlpha(0);
    const seamLine = ui.add.rectangle(SX, SEAM_Y - 3, 10, 3, 0xffd98a, 1).setBlendMode('ADD').setAlpha(0);
    c.add([halo, openC, chestC, seamGlow, seamLine, lidC, rings]);
    forge = { bodyIm, bodyHot, chestC, lidIm, lidHot, lidC, openC, seamGlow, seamLine };
    spire = chestC; spireHot = bodyHot;
  } else {
    spire = ui.add.image(SX, SY, 'art-beacon');
    spire.setScale(400 / spire.width);
    spireHot = ui.add.image(SX, SY, 'art-beacon').setScale(spire.scale).setBlendMode('ADD').setTint(0x8ff8f2).setAlpha(0);
    c.add([halo, spire, spireHot, rings]);
  }
  ui.revealForge = forge; // (tests look at the chest parts)
  const fxObjs = isGear ? [halo, forge.chestC, forge.lidC, forge.openC, forge.seamGlow, forge.seamLine, rings, bgGlow] : [halo, spire, spireHot, rings, bgGlow];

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
          // the chest rattles harder and glows hotter; light leaks from the seam and the lid starts to crack
          const f = forge, tt = (ui.time.now - antStart) / 1000, amp = v * v * 7;
          const jx = Math.sin(tt * 70) * amp * 0.5, jy = -Math.abs(Math.sin(tt * 22)) * v * 6;
          f.chestC.setPosition(SX + jx, CHEST_BOT + jy * 0.4);
          const crack = Math.max(0, v - 0.45) / 0.55; // the lid only starts to lift in the last half
          f.lidC.setPosition(SX + jx, SEAM_Y + jy - crack * crack * 11).setAngle(Math.sin(tt * 18) * v * v * 1.6);
          f.bodyHot.setAlpha(v * 0.6); f.lidHot.setAlpha(v * 0.6);
          f.seamGlow.setAlpha(Math.min(1, v * 1.3)).setScale(0.3 + v * 1.7, 0.12 + v * 0.35).setY(SEAM_Y - 2 + jy - crack * crack * 5);
          f.seamLine.setAlpha(Math.min(0.9, v * 1.1)).setSize(40 + 250 * v, 2 + crack * crack * 7).setY(SEAM_Y - 3 + jy - crack * crack * 5);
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
    const spit = isGear ? ui.add.particles(SX, SEAM_Y - 6, 'spark', { speed: { min: 110, max: 340 }, angle: { min: -112, max: -68 }, gravityY: 760, lifespan: 700, scale: { start: 1.1, end: 0 }, tint: [0xffd27f, EMBER, 0xffffff], blendMode: 'ADD', emitting: false }) : null;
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
    const flash = ui.add.rectangle(W / 2, H / 2, W, H, best === 3 ? 0xfff0c8 : 0xffffff, isGear ? 0.4 : 0.55); c.add(flash);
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
    const step = single ? 0 : 70, t0 = 150;
    cards.forEach((cd, k) => later(t0 + k * step, () => dropCard(cd, fast)));
    const dropEnd = t0 + (cards.length - 1) * step + 700;
    later(dropEnd + 250, startFlips);
  }

  // Forge Burst: the lid is blown off the chest by a column of light. The lid lifts and tips back (it
  // squashes as it turns away), fades as the open chest (crystals and coins) takes over, and sparks fountain up.
  function forgeBurst() {
    const f = forge, hot = best === 3 ? 0xffd27f : best === 2 ? 0xe0b0ff : 0xffe2a6;
    audio.play('beam', { gap: 0 });
    f.seamGlow.setAlpha(1); f.seamLine.setAlpha(1);
    tw({ targets: f.seamLine, alpha: 0, duration: 140 });
    tw({ targets: f.seamGlow, alpha: 0, duration: 420, delay: 80 });
    // the lid: from the cracked pose up and back, then gone
    tw({ targets: f.lidC, y: SEAM_Y - 120, scaleY: 0.38, scaleX: 1.04, angle: -4, duration: 460, ease: 'Cubic.easeOut' });
    tw({ targets: [f.lidC, f.lidHot], alpha: 0, duration: 240, delay: 230, onComplete: () => f.lidC.setVisible(false) });
    // the open chest takes over from the body while the light is brightest
    tw({ targets: f.openC, alpha: 1, duration: 150, delay: 90 });
    tw({ targets: f.openC, scaleX: CHEST_S * 1.07, scaleY: CHEST_S * 1.07, duration: 330, delay: 90, ease: 'Back.easeOut' });
    tw({ targets: f.chestC, alpha: 0, duration: 140, delay: 120, onComplete: () => f.chestC.setVisible(false) });
    f.bodyHot.setAlpha(0.9); tw({ targets: f.bodyHot, alpha: 0, duration: 400 });
    // light column + bloom out of the opening
    const col = ui.add.image(SX, SEAM_Y - 150, 'glow-white').setTint(hot).setBlendMode('ADD').setScale(1.5, 4.2).setAlpha(0.95);
    const core = ui.add.rectangle(SX, SEAM_Y - 140, 26, 340, 0xffffff, 1).setBlendMode('ADD');
    const bloom = ui.add.image(SX, SEAM_Y - 20, 'glow-white').setTint(hot).setBlendMode('ADD').setScale(4).setAlpha(0.9);
    c.add([col, core, bloom]);
    tw({ targets: core, scaleX: 2.8, alpha: 0, duration: 650, ease: 'Cubic.easeOut', onComplete: () => core.destroy() });
    tw({ targets: col, scaleX: 3.2, alpha: 0, duration: 900, ease: 'Cubic.easeOut', onComplete: () => col.destroy() });
    tw({ targets: bloom, scale: 9, alpha: 0, duration: 800, ease: 'Cubic.easeOut', onComplete: () => bloom.destroy() });
    // sparks fountain: gold, ember and teal (crystal glints), thrown up then falling back
    const fount = ui.add.particles(SX, SEAM_Y - 10, 'spark', { speed: { min: 260, max: 800 }, angle: { min: -128, max: -52 }, gravityY: 980, lifespan: 1500, scale: { start: 1.7, end: 0 }, tint: [0xffd27f, EMBER, TEAL, 0xffffff], blendMode: 'ADD', emitting: false });
    c.add(fount); fount.explode(70);
    later(260, () => fount.explode(34)); later(520, () => fount.explode(20));
    tw({ targets: f.openC, alpha: 0.3, duration: 800, delay: 1000 });
    tw({ targets: halo, alpha: 0.18, duration: 800, delay: 200 });
    tw({ targets: bgGlow, alpha: 0.12, duration: 800 });
  }

  function dropCard(cd, fast = false) {
    if (cd.landed) return;
    cd.landed = true;
    const h = cd.holder;
    if (isGear) {
      // cards are thrown out of the open chest: up and out in an arc, then they settle in the grid
      h.setPosition(SX, SEAM_Y - 20).setAlpha(0).setScale(0.35).setAngle(cd.i % 2 ? -50 : 50);
      ui.tweens.killTweensOf(h);
      tw({ targets: h, alpha: 1, duration: 120 });
      const peak = Math.min(cd.cy, SEAM_Y - 150) - 40;
      tw({ targets: h, y: peak, duration: fast ? 110 : 260, ease: 'Quad.easeOut', onComplete: () => tw({ targets: h, y: cd.cy, duration: fast ? 140 : 420, ease: 'Bounce.easeOut', onComplete: () => audio.play('land', { gap: 40 }) }) });
      tw({ targets: h, x: cd.cx, scale: 1, angle: 0, duration: fast ? 250 : 680, ease: 'Sine.easeOut' });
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
        ui.tweens.killTweensOf([forge.chestC, forge.lidC, forge.openC, forge.seamGlow, forge.seamLine]);
        forge.chestC.setVisible(false); forge.lidC.setVisible(false); forge.seamGlow.setAlpha(0); forge.seamLine.setAlpha(0); forge.openC.setAlpha(1);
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
