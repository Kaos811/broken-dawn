// Armory pull animation (preview/armory-gacha, "Option A: Beacon Beam", used by BOTH banners).
// The Beacon spire charges (motes spiral in, rings tighten, it shakes), fires a beam, and the cards
// drop face-down. They flip one at a time: Epic and Legendary build a colour flare first, then pop
// up big so the card is easy to read on a phone. Beacon Call uses the Beacon-sigil card back, Armory
// Forge the forge-crest back. All sounds are synthesized in audio.js ($0).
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
  const halo = ui.add.image(SX, SY + 40, 'glow-white').setTint(tellColor).setBlendMode('ADD').setScale(3).setAlpha(0.1);
  const spire = ui.add.image(SX, SY, 'art-beacon');
  spire.setScale(400 / spire.width);
  const spireHot = ui.add.image(SX, SY, 'art-beacon').setScale(spire.scale).setBlendMode('ADD').setTint(0x8ff8f2).setAlpha(0);
  const rings = ui.add.graphics().setBlendMode('ADD');
  c.add([halo, spire, spireHot, rings]);
  const fxObjs = [halo, spire, spireHot, rings, bgGlow];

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
        spireHot.setAlpha(v * 0.7);
        const amp = v > 0.55 ? (v - 0.55) * 14 : 0;
        spire.setPosition(SX + (Math.random() - 0.5) * amp, SY + (Math.random() - 0.5) * amp);
        spireHot.setPosition(spire.x, spire.y);
        drawRings(v);
      },
      onComplete: () => { if (alive() && phase === 'ant') fire(); },
    });
    const N = single ? 14 : 26;
    for (let k = 0; k < N; k++) {
      later((ANT - 700) * (k / N) + Math.random() * 120, () => {
        if (phase !== 'ant') return;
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
    const flash = ui.add.rectangle(W / 2, H / 2, W, H, best === 3 ? 0xfff0c8 : 0xffffff, 0.55); c.add(flash);
    tw({ targets: flash, alpha: 0, duration: 340, ease: 'Quad.easeOut', onComplete: () => flash.destroy() });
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
    // cards drop out of the beam, one after another
    const step = single ? 0 : 70, t0 = 150;
    cards.forEach((cd, k) => later(t0 + k * step, () => dropCard(cd, fast)));
    const dropEnd = t0 + (cards.length - 1) * step + 700;
    later(dropEnd + 250, startFlips);
  }

  function dropCard(cd, fast = false) {
    if (cd.landed) return;
    cd.landed = true;
    const h = cd.holder;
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
