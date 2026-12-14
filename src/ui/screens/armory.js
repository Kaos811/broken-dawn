import { PALETTE, REDUCED_MOTION, GACHA, RARITY, RARITIES, LEADERS, LEADER_IDS, GEAR, GEAR_IDS, TROOP_CLASSES, SQUADS, TROOPS, CORES, UPGRADES } from '../../config.js';
import { store } from '../../state/store.js';
import { text, button, fmt, TITLE_FONT } from '../widgets.js';
import { audio } from '../../audio/audio.js';
import { gearTexture, leaderBig } from '../../art/portraits.js';
import { header, tabRow, card, tapZone, fmtBuff, fmtGearBuff, itemName, sectionHeader, tile } from './common.js';
import { SKIN, drawFrame, drawBar, diamond, lerpC, glyph } from '../skin.js';

// Tab order for the slide direction: Leaders, Gear, Beacon Call, Armory Forge ("Not yet found" sits
// just after the collection it was opened from).
function tabIndex(st) {
  if (st.armoryTab === 'recruit') return st.gachaBanner === 'gear' ? 3 : 2;
  if (st.armoryTab === 'missing') return (st.missingFrom === 'gear' ? 1 : 0) + 0.5;
  return st.armoryTab === 'gear' ? 1 : 0;
}
const VIEW_W = 720;
// Three switch styles, picked with ?transition=1|2|3 (no parameter = 1). All three work on the same two faces:
// the old face is lifted into a ghost, the new face is built in place, and the ghost is destroyed at the end.
//   1  Push: both screens slide together, ease-out, ~320 ms.
//   2  Cube: a face-turn with depth: the far face shrinks and darkens as it turns away, the cube pulls back a little.
//   3  Fade-through: the old screen fades and settles back (to 0.96) while the new one fades in from 1.04.
const TRANSITIONS = { 1: { ms: 320, ease: 'Cubic.easeOut' }, 2: { ms: 480, ease: 'Sine.easeInOut' }, 3: { ms: 380, ease: 'Sine.easeInOut' } };
export function transitionStyle(ui) {
  const q = ui.transitionStyle ?? (typeof window !== 'undefined' ? new URLSearchParams(window.location?.search ?? '').get('transition') : null);
  return TRANSITIONS[q] ? Number(q) : 1;
}
const smooth = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };

// Switch what the Armory shows, as a turn of a cube from one face to the next. The old view turns
// away while the new one turns in, in one motion (direction follows the tab order). Both faces are
// plain containers scaled in x around a shared corner (an orthographic cube turn: no render
// textures, no snapshots), so the old face is the real old content, and it is destroyed at the end.
export function navTo(ui, api, st, apply) {
  endTurn(ui); // a turn still running is finished on the spot: never two ghosts at once
  const before = tabIndex(st);
  apply();
  const after = tabIndex(st);
  if (after === before) { api.rerender(); return; }
  const dir = after > before ? 1 : -1;
  const style = transitionStyle(ui);
  const turn = startTurn(ui, dir, style);
  api.rerender(); // builds the new face (renderArmory adopts the turn and sets its start pose)
  if (turn) {
    // the rebuild is the heavy frame: start the clock on the next one so the turn is not eaten by it
    turn.timer = ui.time.delayedCall(0, () => {
      if (ui.armoryTurn !== turn) return;
      turn.tween = ui.tweens.add({
        targets: turn, p: 1, duration: TRANSITIONS[style].ms, ease: TRANSITIONS[style].ease,
        onUpdate: () => {
          // the screen was closed or swapped under us, or the new face is gone: drop the old face now
          if (ui.armoryTurn !== turn || ui.screen?.id !== 'armory' || !ui.armoryGrp?.active) { endTurn(ui); return; }
          poseTurn(ui);
        },
        onComplete: () => { if (ui.armoryTurn === turn) endTurn(ui); },
      });
      ui.gachaSlideAt = Date.now();
    });
  }
}

// lift the current face out of the screen into a ghost container that holds only that face
function startTurn(ui, dir, style = 1) {
  const g = ui.armoryGrp;
  if (!g || !g.active || !g.parentContainer || REDUCED_MOTION) return null;
  const par = g.parentContainer, ty = par.getWorldTransformMatrix().ty;
  par.remove(g);
  const gh = ui.add.container(0, ty).setDepth(51);
  gh.add(g);
  // the face is clipped to the area under the tab row (content scrolled out of view stays hidden)
  const top = ui.armoryTop ?? ui.area.y, ar = ui.area;
  const mg = ui.make.graphics({}, false).fillRect(0, top, VIEW_W, ar.y + ar.h - top);
  gh.setMask(mg.createGeometryMask());
  const off = (o) => { o.disableInteractive?.(); o.list?.forEach(off); };
  off(gh); gh.setActive(false);
  ui.armoryGrp = null;
  const turn = { dir, style, p: 0, gh, mg, out: g, tween: null, timer: null };
  ui.armoryTurn = turn;
  return turn;
}

// a darkening veil on a face, stronger the further it has turned away (the one cheap depth cue)
function veil(face, top, a) {
  if (!face.veil || !face.veil.scene) {
    face.veil = face.scene.add.rectangle(0, top - 8, VIEW_W, 2400, 0x05070a, 0).setOrigin(0, 0);
    face.veil.noScrollMeasure = true;
    face.add(face.veil);
  }
  face.veil.setAlpha(a);
}

// pose both faces for progress p (0 = old face front-on, 1 = new face front-on)
function poseTurn(ui, shade = true) {
  const t = ui.armoryTurn, nw = ui.armoryGrp;
  if (!t || !nw?.active) return;
  const top = ui.armoryTop ?? ui.area.y, ar = ui.area, cy = top + (ar.y + ar.h - top) / 2;
  // a face centred at screen x = cx, scaled (sx, sy) about the middle of the view area (the container's origin is its corner)
  const put = (f, cx, sx, sy, a = 1) => f.setPosition(cx - (VIEW_W / 2) * sx, cy * (1 - sy)).setScale(sx, sy).setAlpha(a);
  if (t.style === 1) { // push: the new face is exactly one screen behind the old one, both ease together
    const oc = VIEW_W / 2 - t.dir * VIEW_W * t.p;
    put(t.out, oc, 1, 1); put(nw, oc + t.dir * VIEW_W, 1, 1);
    ui.armoryOnPose?.(t, nw);
    return;
  }
  if (t.style === 3) { // fade-through with scale: old fades out and settles back, new fades in from slightly big
    const so = 1 - 0.04 * t.p, sn = 1.04 - 0.04 * t.p;
    put(t.out, VIEW_W / 2, so, so, 1 - smooth(t.p / 0.6));
    put(nw, VIEW_W / 2, sn, sn, smooth((t.p - 0.35) / 0.65));
    ui.armoryOnPose?.(t, nw);
    return;
  }
  // cube: the old face turns away around the shared corner while the new one turns in. The face turning away
  // shrinks (far side), the whole cube pulls back a little, and the far face darkens.
  const th = t.p * Math.PI / 2, co = Math.max(0.001, Math.cos(th)), si = Math.max(0.001, Math.sin(th));
  const half = VIEW_W / 2, corner = half + half * (Math.cos(th) - Math.sin(th));
  let oldX, newX;
  if (t.dir > 0) { oldX = half - half * (Math.sin(th) + Math.cos(th)); newX = corner; }
  else { oldX = VIEW_W - corner; newX = half - half * (Math.cos(th) + Math.sin(th)); }
  const back = 1 - 0.06 * Math.sin(2 * th), syO = back * (1 - 0.16 * si), syN = back * (1 - 0.16 * co);
  t.out.setPosition(oldX, cy * (1 - syO)).setScale(co, syO).setAlpha(1);
  nw.setPosition(newX, cy * (1 - syN)).setScale(si, syN).setAlpha(1);
  ui.armoryOnPose?.(t, nw); // (test hook: sees every posed frame)
  if (!shade) return; // (during a rebuild the veil is left out: it must not count as scrollable content)
  veil(t.out, top, 0.7 * si); veil(nw, top, 0.7 * co);
}

// finish a turn: the old face is destroyed, the new one is reset to rest. Nothing is left behind.
function endTurn(ui) {
  const t = ui.armoryTurn;
  if (!t) return;
  ui.armoryTurn = null;
  t.timer?.remove(false);
  if (t.tween) { t.tween.stop(); t.tween.destroy?.(); }
  ui.tweens.killTweensOf(t);
  if (t.gh?.scene) { t.gh.clearMask(false); t.gh.destroy(); }
  t.mg?.destroy();
  const g = ui.armoryGrp;
  if (g?.active) { g.setPosition(0, 0).setScale(1, 1).setAlpha(1).setAngle(0); g.veil?.destroy(); g.veil = null; }
}

function helpButton(ui, c, a, api, st) {
  const cx = 668, cy = a.y + 39;
  const g = ui.add.graphics(); c.add(g);
  g.fillStyle(0x000000, 0.5).fillCircle(cx + 1, cy + 3, 27);
  g.fillGradientStyle(SKIN.goldHi, SKIN.goldHi, SKIN.goldMid, SKIN.goldMid, 1, 1, 1, 1).fillCircle(cx, cy, 27);
  g.fillStyle(SKIN.goldDk, 1).fillCircle(cx, cy, 22);
  g.fillGradientStyle(0x14343a, 0x14343a, 0x071518, 0x071518, 1, 1, 1, 1).fillCircle(cx, cy, 20);
  g.lineStyle(2, SKIN.teal, 0.85).strokeCircle(cx, cy, 20);
  c.add(text(ui, cx, cy + 1, '?', 32, '#ffe2a6', { fontFamily: TITLE_FONT, fontStyle: 'bold', stroke: '#2e1e06', strokeThickness: 4 }).setOrigin(0.5));
  const z = tapZone(ui, c, cx - 38, cy - 36, 76, 72, () => openHelp(ui, api, st), 'help-armory');
  z.helpFor = st.armoryTab;
}

export function renderArmory(ui, c, a, api, st) {
  const sub = header(ui, c, a, 'ARMORY', '', PALETTE.gold, { art: 'art-armory' });
  api.dyn(() => sub.setText(`Cores ${fmt(store.state.resources.cores)}  ·  Shards ${fmt(store.state.resources.shards)}`));
  sub.setX(620);
  helpButton(ui, c, a, api, st);
  const nLeaders = Object.keys(store.state.leaders).length;
  const nGear = Object.values(store.state.gear).reduce((n, v) => n + v, 0);
  // one row: the two collections, then the two gachas (Recruitment = Beacon Call / Armory Forge)
  const bannerNow = BANNER_IDS.includes(st.gachaBanner) ? st.gachaBanner : 'leader';
  const activeTab = st.armoryTab === 'recruit' ? `bn-${bannerNow}` : st.armoryTab === 'missing' ? (st.missingFrom === 'gear' ? 'gear' : 'leaders') : st.armoryTab;
  tabRow(ui, c, 16, a.y + 78, 688, 70, [
    { id: 'leaders', label: 'Leaders', sub: `${nLeaders}/${LEADER_IDS.length} owned` },
    { id: 'gear', label: 'Gear', sub: `${nGear} item${nGear === 1 ? '' : 's'}` },
    { id: 'bn-leader', label: 'Beacon Call', sub: 'Recruit leaders' },
    { id: 'bn-gear', label: 'Armory Forge', sub: 'Forge gear' },
  ], activeTab, (id) => navTo(ui, api, st, () => {
    if (id.startsWith('bn-')) { st.armoryTab = 'recruit'; st.gachaBanner = id.slice(3); audio.play('open'); }
    else st.armoryTab = id;
  }));
  const y0 = a.y + 162;
  // everything under the tab row lives in one group so it can slide as a whole
  const grp = ui.add.container(0, 0);
  c.add(grp);
  ui.armoryGrp = grp; ui.armoryTop = y0 - 6;
  grp.once('destroy', () => ui.tweens.killTweensOf(grp));
  ({ leaders: renderLeaders, gear: renderGear, recruit: renderRecruit, missing: renderMissing })[st.armoryTab ?? 'recruit'](ui, grp, a, api, st, y0);
  // a turn is under way (navTo, or a refresh that landed in the middle of one): the new face joins it
  if (ui.armoryTurn) poseTurn(ui, false);
}

// "?" popup: all the how-to text for the screen you are on
function openHelp(ui, api, st) {
  const tab = st.armoryTab ?? 'recruit';
  const bid = BANNER_IDS.includes(st.gachaBanner) ? st.gachaBanner : 'leader';
  const D = CORES.daily, msTotal = CORES.milestones.reduce((n, m) => n + m.cores, 0);
  const SB = Math.round(GACHA.starBonus * 100);
  const SEC = {
    leaders: [['LEADERS', [
      'Every squad takes one leader. Tap a leader you own to open it and assign it to a squad.',
      `A leader's buff grows with stars: each ★ adds +${SB}% of the base buff, up to ${GACHA.maxStars}★. Duplicates add a star for free, and you can also buy a star with Shards.`,
      `Past ${GACHA.maxStars}★ a duplicate turns into Shards.`,
      'Leaders you have not found yet are listed under "Not yet found".']]],
    gear: [['GEAR', [
      'Each squad equips one armor and one weapon. Tap an item you own to equip or upgrade it.',
      'Duplicate gear stacks as an extra copy, so more squads can wear it at once.',
      'Upgrade an item with Shards from its page.',
      'Gear you have not found yet is listed under "Not yet found".']]],
    missing: st.missingFrom === 'gear'
      ? [['NOT YET FOUND · GEAR', [
        'These are the gear pieces you have not found yet, shown as silhouettes.',
        'Tap one to jump to Armory Forge, the banner that drops gear.']]]
      : [['NOT YET FOUND · LEADERS', [
        'These are the leaders you have not found yet, shown as silhouettes.',
        'Tap one to jump to Beacon Call, the banner that drops leaders.']]],
    recruit: [
      [bid === 'leader' ? 'BEACON CALL' : 'ARMORY FORGE', [
        bid === 'leader' ? 'Every pull is a leader. Duplicates add a ★ star (up to 5★), then turn into Shards.' : 'Every pull is armor or a weapon. Duplicates stack as an extra copy to equip on more squads.',
        `Pity (this banner only): an Epic or better is guaranteed within ${GACHA.pityEpic} pulls and a Legendary within ${GACHA.pityLegendary}. The bars under the buttons show your progress.`,
        'The featured item is a spotlight only. It does not raise its odds.',
        'Swipe left or right, or tap the tabs, to switch between Beacon Call and Armory Forge. Tap "Odds & pity" for the full rates.']],
      ['HOW TO EARN BEACON CORES', [
        `Daily login: ${D.base} a day, and every ${D.streakEvery}th day in a row +${D.streakBonus} bonus.`,
        `Each Beacon level reached: +${CORES.beaconLevel} (once per level).`,
        `${CORES.milestones.length} first-time milestones: ${msTotal} Cores in total.`,
        'First kills on the World Map pay Cores (24 in all).',
        'Cores are never bought. One wallet pays for both banners.']],
    ],
  }[tab] ?? [];
  api.overlay({
    title: 'How it works', h: { leaders: 640, gear: 600, missing: 470, recruit: 900 }[tab] ?? 800,
    build: (c, r) => {
      let y = r.y + 84;
      for (const [head, lines] of SEC) {
        c.add(text(ui, r.x + 30, y, head, 20, head.startsWith('HOW TO EARN') ? CORES.hex : PALETTE.textGold, { fontStyle: 'bold', letterSpacing: 3 })); y += 38;
        const t = text(ui, r.x + 30, y, lines.map((l) => `•  ${l}`).join('\n'), 20, PALETTE.text, { lineSpacing: 9, wordWrap: { width: r.w - 60 } });
        c.add(t); y += t.height + 34;
      }
    },
  });
}

// ------------------------------------------------------------ recruitment --
// preview/armory-gacha: two separate gachas. Beacon Call (leaders) and Armory Forge (gear), one
// full banner at a time; the tabs on top or a horizontal swipe on the banner switch between them.
export const BANNER_IDS = ['leader', 'gear'];
const SWIPE_MIN = 80; // game px of horizontal travel before a drag counts as a swipe

// Painted art fitted whole inside a tile frame (no cropping), with padding.
// silhouette: an unfound item as a tinted shape with a teal rim light (readable, not near-black).
function fitTile(ui, c, key, x, y, w, h, { rim, dim = false, silhouette = false, tag = null, tagColor, pad = 8, bg = null } = {}) {
  const t = tile(ui, c, null, x, y, w, h, { rim, dim, tag, tagColor, bg: silhouette ? 0x0f1c24 : bg });
  if (!key || !ui.textures.exists(key)) return t;
  const sc = (im) => im.setScale(Math.min((w - pad * 2) / im.width, (h - pad * 2) / im.height));
  // painted portraits are full rectangles (a fill would just be a box), so they get a cold teal
  // wash that keeps the figure readable; cut-out art (transparent corners) gets a true silhouette.
  const cut = silhouette && (ui.textures.getPixelAlpha(2, 2, key) ?? 255) < 40;
  if (cut) {
    for (const [dx, dy, a] of [[-2, 0, 0.6], [2, 0, 0.6], [0, -2, 0.75], [0, 2, 0.4]]) {
      c.addAt(sc(ui.add.image(x + w / 2 + dx, y + h / 2 + dy, key)).setTintFill(0x5fe8e6).setAlpha(a), c.getIndex(t.fg));
    }
  }
  const img = sc(ui.add.image(x + w / 2, y + h / 2, key));
  if (cut) img.setTintFill(0x2a4652);
  else if (silhouette) img.setTint(0x3e8a96, 0x3e8a96, 0x1d4650, 0x1d4650).setAlpha(0.95);
  else if (dim) img.setTint(0x323a46).setAlpha(0.8);
  c.addAt(img, c.getIndex(t.fg));
  t.img = img;
  if (silhouette) {
    img.silhouette = true;
    // rim light along the frame + a small unknown mark in the corner (the figure stays visible)
    const rl = ui.add.graphics(); c.add(rl);
    rl.lineStyle(2, 0x5fe8e6, 0.85).strokeRect(x + 2, y + 2, w - 4, h - 4);
    rl.lineStyle(6, 0x5fe8e6, 0.12).strokeRect(x + 5, y + 5, w - 10, h - 10);
    const glow = ui.add.image(x + w / 2, y + h * 0.15, 'glow-white').setTint(0x5fe8e6).setBlendMode('ADD').setAlpha(0.22);
    glow.setScale(w / Math.max(glow.width, 1) * 1.1, h * 0.5 / Math.max(glow.height, 1)); c.add(glow);
    const q = text(ui, x + w - 8, y + h - 6, '?', 22, '#9ffaf4', { fontStyle: 'bold', stroke: '#05070a', strokeThickness: 4 }).setOrigin(1, 1);
    c.add(q);
  }
  return t;
}

// the armor + weapon on display in the forge: the best of each slot that is not the featured item
function forgeDisplay() {
  const f = GACHA.featured.gear;
  const best = (slot) => GEAR_IDS.filter((id) => GEAR[id].slot === slot && id !== f)
    .sort((x, y) => RARITIES.indexOf(GEAR[y].rarity) - RARITIES.indexOf(GEAR[x].rarity))[0];
  return { weapon: best('weapon'), armor: best('armor') };
}

function sceneLeader(ui, c, x, y, w, h) {
  const bg = ui.add.graphics(); c.add(bg);
  bg.fillStyle(0x05070a, 1).fillRect(x, y, w, h);
  // cover-fit: the painted banner fills the whole scene (a taller scene crops the sides a little, never leaves bars)
  const ban = ui.add.image(x + w / 2, y + h / 2, 'banner-beacon-call');
  const bsc = Math.max(w / ban.width, h / ban.height);
  ban.setScale(bsc);
  const vw = Math.min(ban.width, w / bsc), vh = Math.min(ban.height, h / bsc);
  ban.setCrop((ban.width - vw) / 2, (ban.height - vh) / 2, vw, vh); c.add(ban);
  const fx = ui.add.graphics(); c.add(fx);
  // holo-terminal wash + scanlines + panel seams (the in-world terminal feel)
  fx.fillGradientStyle(0x1fb5b0, 0x1fb5b0, 0x05070a, 0x05070a, 0.16, 0.16, 0.3, 0.3).fillRect(x, y, w, h);
  for (let yy = y + 2; yy < y + h; yy += 4) fx.lineStyle(1, 0x000000, 0.16).lineBetween(x, yy, x + w, yy);
  for (let xx = x + 76; xx < x + w; xx += 116) fx.lineStyle(2, 0xffffff, 0.035).lineBetween(xx, y, xx, y + h);
  fx.fillGradientStyle(0x05070a, 0x05070a, 0x05070a, 0x05070a, 0.7, 0.7, 0, 0).fillRect(x, y, w, 96);
  const glow = ui.add.image(x + w * 0.5, y + h * 0.5, 'glow').setBlendMode('ADD').setScale(1.0).setAlpha(0.45); c.add(glow);
  glow.once('destroy', () => ui.tweens.killTweensOf(glow));
  ui.tweens.add({ targets: glow, scale: 1.25, alpha: 0.7, duration: 1500, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
  liveChip(ui, c, x + 12, y + 12, 'LIVE');
}

function sceneGear(ui, c, x, y, w, h) {
  const bg = ui.add.graphics(); c.add(bg);
  bg.fillStyle(0x05070a, 1).fillRect(x, y, w, h);
  if (ui.textures.exists('art-ground')) {
    const floor = ui.add.tileSprite(x, y, w, h, 'art-ground').setOrigin(0, 0).setTileScale(0.55).setTint(0x5d6c78);
    c.add(floor);
  }
  const fx = ui.add.graphics(); c.add(fx);
  fx.fillGradientStyle(0x05070a, 0x05070a, 0x05070a, 0x05070a, 0.85, 0.85, 0.25, 0.25).fillRect(x, y, w, h * 0.55);
  fx.fillGradientStyle(0x05070a, 0x05070a, 0x05070a, 0x05070a, 0.25, 0.25, 0.8, 0.8).fillRect(x, y + h * 0.55, w, h * 0.45);
  fx.fillGradientStyle(0x05070a, 0x05070a, 0x05070a, 0x05070a, 0.7, 0, 0.7, 0).fillRect(x, y, 90, h);
  fx.fillGradientStyle(0x05070a, 0x05070a, 0x05070a, 0x05070a, 0, 0.7, 0, 0.7).fillRect(x + w - 90, y, 90, h);
  const cx = x + w / 2;
  const pad = ui.add.image(cx, y + h - 40, 'glow-white').setTint(0x38d8ff).setBlendMode('ADD').setScale(2.3, 0.62).setAlpha(0.7); c.add(pad);
  const beam = ui.add.image(cx, y + h * 0.55, 'glow-white').setTint(0x38d8ff).setBlendMode('ADD').setScale(1.4).setAlpha(0.22); c.add(beam);
  beam.once('destroy', () => ui.tweens.killTweensOf(beam));
  ui.tweens.add({ targets: beam, alpha: 0.38, scale: 1.6, duration: 1600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
  const { weapon, armor } = forgeDisplay();
  const show = (id, px, py, tw, ang) => {
    const key = ui.textures.exists(`gearart-${id}`) ? `gearart-${id}` : gearTexture(id);
    const halo = ui.add.image(px, py, 'glow-white').setTint(0x3ff0ff).setBlendMode('ADD').setScale(0.75).setAlpha(0.35); c.add(halo);
    const im = ui.add.image(px, py, key); im.setScale(tw / Math.max(im.width, im.height)).setAngle(ang); c.add(im);
  };
  if (weapon) show(weapon, x + 118, y + h * 0.6, 170, -18);
  if (armor) show(armor, x + w - 118, y + h * 0.58, 150, 0);
  if (ui.textures.exists('ob-chest-open')) {
    const ch = ui.add.image(cx, y + h - 22, 'ob-chest-open').setOrigin(0.5, 1);
    ch.setScale((h - 110) / ch.height); c.add(ch);
  }
  liveChip(ui, c, x + 12, y + 12, 'ONLINE');
}

function liveChip(ui, c, x, y, label) {
  const g = ui.add.graphics(); c.add(g);
  const t = text(ui, x + 30, y + 15, label, 15, '#8ff8f2', { fontStyle: 'bold', letterSpacing: 2 }).setOrigin(0, 0.5);
  g.fillStyle(0x000000, 0.5).fillRoundedRect(x, y, t.width + 44, 30, 15).lineStyle(1.5, SKIN.teal, 0.6).strokeRoundedRect(x, y, t.width + 44, 30, 15);
  g.fillStyle(0x4dff9a, 0.35).fillCircle(x + 16, y + 15, 9).fillStyle(0x4dff9a, 1).fillCircle(x + 16, y + 15, 5);
  c.add(t);
}

export function openOdds(ui, api, bid) {
  const B = GACHA.banners[bid], left = store.pityLeft(bid);
  const ids = bid === 'leader' ? LEADER_IDS : GEAR_IDS, DEF = bid === 'leader' ? LEADERS : GEAR;
  api.overlay({
    title: `${B.name} · Odds`, h: 660,
    build: (c, r) => {
      let y = r.y + 80;
      c.add(text(ui, r.x + 30, y, bid === 'leader' ? 'Every pull is a leader.' : 'Every pull is armor or a weapon.', 20, PALETTE.text, { fontStyle: 'bold' })); y += 40;
      RARITIES.forEach((rar) => {
        const R = RARITY[rar], pool = ids.filter((id) => DEF[id].rarity === rar);
        const g = ui.add.graphics(); c.add(g); diamond(g, r.x + 40, y + 13, 9, R.color, 0xffffff);
        c.add(text(ui, r.x + 60, y, `${R.name}  ${Math.round(GACHA.rates[rar] * 100)}%`, 21, R.hex, { fontStyle: 'bold' }));
        c.add(text(ui, r.x + 260, y + 2, pool.map((id) => DEF[id].name).join(', ') || '-', 17, PALETTE.textDim, { wordWrap: { width: r.w - 290 } }));
        y += pool.length > 3 ? 62 : 44;
      });
      y += 10;
      c.add(text(ui, r.x + 30, y, 'PITY (this banner only)', 18, PALETTE.textGold, { fontStyle: 'bold', letterSpacing: 2 })); y += 34;
      c.add(text(ui, r.x + 30, y, [
        `• An Epic or better is guaranteed within ${GACHA.pityEpic} pulls. Next in ${left.epic}.`,
        `• A Legendary is guaranteed within ${GACHA.pityLegendary} pulls. Next in ${left.legendary}.`,
        `• Beacon Call and Armory Forge count pity separately.`,
        bid === 'leader' ? `• Duplicate leaders add a ★ star (max ${GACHA.maxStars}★), then give Shards.` : '• Duplicate gear stacks as an extra copy, so more squads can equip it.',
        `• Featured is a spotlight only. It does not raise its odds.`,
      ].join('\n'), 18, PALETTE.text, { lineSpacing: 8, wordWrap: { width: r.w - 60 } }));
    },
  });
}

function renderRecruit(ui, c, a, api, st, y0) {
  const g = store.state.gacha;
  const bid = BANNER_IDS.includes(st.gachaBanner) ? st.gachaBanner : 'leader';
  st.gachaBanner = bid;
  const isL = bid === 'leader', B = GACHA.banners[bid];
  const other = isL ? 'gear' : 'leader';
  const go = (id) => { if (!BANNER_IDS.includes(id) || id === st.gachaBanner) return; audio.play('open'); navTo(ui, api, st, () => { st.gachaBanner = id; }); };

  // --- layout (pull buttons sit right under the featured item; pity lines and odds go below them)
  const fid = GACHA.featured[bid], FD = isL ? LEADERS[fid] : GEAR[fid], FR = RARITY[FD.rarity];
  const hw = 640, hx = isL ? 16 : 64, hy = y0 + 4;
  const sx = hx + 14, sw = hw - 28, sy = hy + 14;
  // v4: the pool grid is gone from both banners. The card keeps its old footprint (1004 tall, both
  // banners alike) and the freed room goes to a taller banner scene and a bigger featured spotlight.
  const sh = 360;
  const hh = 1004;
  const FW = 290, FH = 320;                    // featured portrait frame
  const fy = sy + sh + 10 + 36;
  const yb = fy + FH + 44;                     // pull buttons
  const oddsLinkY = yb + 150;
  const oy = oddsLinkY + 36;                   // odds strip

  // --- banner card (the other banner peeks in at the side)
  const px = isL ? hx + hw + 12 : 16, pw = 36;
  const pg = ui.add.graphics(); c.add(pg);
  drawFrame(pg, px, hy + 24, pw + 14, hh - 48, { cut: 8, studs: false, top: 0x10151c, bot: 0x07090d });
  const pimg = ui.add.image(px + 25, hy + hh / 2, isL ? 'ob-chest-open' : 'banner-beacon-call');
  if (pimg.width > 1) pimg.setScale(Math.min(150 / pimg.width, 220 / pimg.height)).setAlpha(0.28).setCrop(pimg.width / 2 - 34 / pimg.scaleX, 0, 68 / pimg.scaleX, pimg.height);
  c.add(pimg);
  c.add(text(ui, px + 25, hy + hh / 2, GACHA.banners[other].name.toUpperCase(), 22, '#ffd27f', { fontFamily: TITLE_FONT, fontStyle: 'bold', letterSpacing: 4, stroke: '#05070a', strokeThickness: 4 }).setOrigin(0.5).setAngle(isL ? -90 : 90).setAlpha(0.85));
  tapZone(ui, c, px, hy + 24, pw + 14, hh - 48, () => go(other), `banner-peek-${other}`);

  const fr = ui.add.graphics(); c.add(fr);
  drawFrame(fr, hx, hy, hw, hh, { cut: 14, studs: true });
  (isL ? sceneLeader : sceneGear)(ui, c, sx, sy, sw, sh);
  c.add(text(ui, sx + sw / 2, sy + 14, B.name.toUpperCase(), 44, '#ffd27f', { fontFamily: TITLE_FONT, fontStyle: 'bold', letterSpacing: 4, stroke: '#2e1e06', strokeThickness: 6 }).setOrigin(0.5, 0).setShadow(0, 4, '#000000', 8, true, true));
  c.add(text(ui, sx + sw / 2, sy + 70, isL ? `${B.sub} · ${LEADER_IDS.length} leaders` : `${B.sub}`, 18, '#e8d6b0', { stroke: '#05070a', strokeThickness: 4 }).setOrigin(0.5, 0));
  const lip = ui.add.graphics(); c.add(lip);
  lip.fillGradientStyle(SKIN.goldHi, SKIN.goldHi, SKIN.goldDk, SKIN.goldDk, 1, 1, 1, 1).fillRect(sx, sy + sh, sw, 10);
  for (let k = 0; k < 6; k++) { const xx = sx + 30 + k * ((sw - 60) / 5); lip.fillStyle(SKIN.goldDeep, 1).fillCircle(xx, sy + sh + 5, 4.5); lip.fillStyle(SKIN.goldHi, 1).fillCircle(xx, sy + sh + 5, 2.5); }

  // --- featured spotlight (one config entry per banner: GACHA.featured)
  const ownL = isL ? store.state.leaders[fid] : null, ownG = isL ? 0 : (store.state.gear[fid] ?? 0);
  const owned = isL ? !!ownL : ownG > 0;
  fitTile(ui, c, isL ? leaderBig(ui, fid) : gearTexture(fid), sx, fy, FW, FH, { rim: FR.color, pad: 10, tag: owned ? (isL ? `★${ownL.stars}` : `x${ownG}`) : null, bg: lerpC(FR.color, 0x10141b, 0.7) });
  // featured text sits to the right of the big portrait, centred vertically against it
  const tx = sx + FW + 28;
  const tg = ui.add.graphics(); c.add(tg);
  const obt = text(ui, sx + sw - 14, fy + 16, owned ? (isL ? 'OWNED · ' + ownL.stars + '★' : 'OWNED · x' + ownG) : (isL ? 'NOT RECRUITED' : 'NOT FOUND'), 15, owned ? '#dffcff' : PALETTE.textDim, { fontStyle: 'bold', letterSpacing: 1.5 }).setOrigin(1, 0);
  const ob = ui.add.graphics(); c.add(ob);
  ob.fillStyle(owned ? 0x0b3a3f : 0x11151b, 0.95).fillRoundedRect(obt.x - obt.width - 12, fy + 10, obt.width + 24, 30, 15).lineStyle(1.5, owned ? SKIN.teal : 0x3b4452, 1).strokeRoundedRect(obt.x - obt.width - 12, fy + 10, obt.width + 24, 30, 15);
  c.add(obt);
  const ty0 = fy + 62;
  const ftag = text(ui, tx + 18, ty0 + 4, 'FEATURED', 16, '#2a1703', { fontStyle: 'bold', letterSpacing: 3 });
  tg.fillGradientStyle(SKIN.goldHi, SKIN.goldHi, SKIN.goldMid, SKIN.goldMid, 1, 1, 1, 1).fillPoints([{ x: tx + 8, y: ty0 }, { x: tx + 18 + ftag.width + 16, y: ty0 }, { x: tx + 18 + ftag.width + 8, y: ty0 + 28 }, { x: tx, y: ty0 + 28 }], true);
  c.add(ftag);
  c.add(text(ui, tx, ty0 + 40, FD.name, 38, FR.hex, { fontStyle: 'bold' }));
  c.add(text(ui, tx, ty0 + 92, isL ? FR.name + ' · ' + FD.title : FR.name + ' ' + FD.slot, 20, '#e8c27a'));
  c.add(text(ui, tx, ty0 + 124, isL ? fmtBuff(FD.buff, ownL ? store.leaderMultiplier(fid) : 1) : fmtGearBuff(FD), 22, PALETTE.textCyan, { fontStyle: 'bold' }));
  // thin gold rule under the featured text, to tie the block together
  const rl = ui.add.graphics(); c.add(rl);
  rl.fillGradientStyle(SKIN.goldDk, SKIN.goldDk, SKIN.goldDk, SKIN.goldDk, 0.9, 0, 0.9, 0).fillRect(tx, ty0 + 168, sx + sw - tx - 10, 2);

  // --- pull buttons, each with its pity line
  const doPull = (n) => {
    const r = store.pull(n, bid);
    if (!r.ok) { api.toast(r.reason); return; }
    api.reveal(r.results);
  };
  const bw = (sw - 16) / 2;
  const b1 = button(ui, sx + bw / 2, yb + 40, bw, 80, `Pull x1  ·  ${GACHA.costX1} Core`, () => doPull(1), { style: 'cyan', size: 26 });
  const b10 = button(ui, sx + sw - bw / 2, yb + 40, bw, 80, `Pull x10  ·  ${GACHA.costX10} Cores`, () => doPull(10), { style: 'gold', size: 26 });
  b1.banner = bid; b10.banner = bid;
  c.add([b1, b10]);
  api.dyn(() => { b1.setEnabled(store.state.resources.cores >= GACHA.costX1); b10.setEnabled(store.state.resources.cores >= GACHA.costX10); });
  const left = store.pityLeft(bid), bs = store.bannerState(bid);
  const pl = (n) => `${n} pull${n === 1 ? '' : 's'}`;
  const pb = ui.add.graphics(); c.add(pb);
  const p1 = text(ui, sx + bw / 2, yb + 92, `Epic+ guaranteed in ${pl(left.epic)}`, 18, '#dffcff', { fontStyle: 'bold' }).setOrigin(0.5, 0);
  const p2 = text(ui, sx + sw - bw / 2, yb + 92, `Legendary guaranteed in ${pl(left.legendary)}`, 18, '#ffe2a6', { fontStyle: 'bold' }).setOrigin(0.5, 0);
  p1.pityLine = `${bid}:epic`; p2.pityLine = `${bid}:legendary`;
  c.add([p1, p2]);
  drawBar(pb, sx + 20, yb + 122, bw - 40, 10, bs.sinceEpic / GACHA.pityEpic, { color: SKIN.teal });
  drawBar(pb, sx + sw - bw + 20, yb + 122, bw - 40, 10, bs.sinceLegendary / GACHA.pityLegendary, { color: SKIN.gold });

  // --- "Odds & pity" link (the pool grid that used to sit here is gone; unfound items live on the Not yet found screen)
  const odT = text(ui, sx + sw, oddsLinkY, 'Odds & pity ›', 19, PALETTE.textCyan, { fontStyle: 'bold' }).setOrigin(1, 0); c.add(odT);
  const oz = tapZone(ui, c, odT.x - odT.width - 14, oddsLinkY - 16, odT.width + 24, 58, () => openOdds(ui, api, bid), 'odds-' + bid);
  oz.oddsFor = bid;

  // --- odds strip
  const og = ui.add.graphics(); c.add(og);
  og.fillStyle(0x05070a, 0.82).fillRoundedRect(sx, oy, sw, 38, 19).lineStyle(1.5, SKIN.goldDk, 1).strokeRoundedRect(sx, oy, sw, 38, 19);
  const ow = (sw - 20) / RARITIES.length;
  RARITIES.forEach((r, i) => {
    const ox = sx + 14 + i * ow;
    diamond(og, ox + 12, oy + 19, 8, RARITY[r].color, 0xffffff);
    c.add(text(ui, ox + 26, oy + 19, `${RARITY[r].name} ${Math.round(GACHA.rates[r] * 100)}%`, 17, PALETTE.text, { fontStyle: 'bold' }).setOrigin(0, 0.5));
  });

  // --- page dots
  const dy = hy + hh + 18;
  const dg = ui.add.graphics(); c.add(dg);
  BANNER_IDS.forEach((id, i) => { const on = id === bid; dg.fillStyle(on ? SKIN.gold : 0x2e3540, 1).fillRoundedRect(360 - 50 + i * 56, dy, 44, 9, 4); });

  // --- swipe left/right on the banner (touch + mouse). Ignored on taps, button presses and vertical scrolls.
  const hz = ui.add.rectangle(hx + hw / 2, hy + hh / 2, hw, hh, 0, 0); c.add(hz);
  let sw0 = null;
  const isControl = (o) => !!(o && (o.parentContainer?.isButton || o.tabLabel || o.zoneName));
  const down = (p, over) => {
    sw0 = null;
    if (!hz.active || c !== ui.armoryGrp || ui.modal || ui.reveal || ui.screen?.id !== 'armory') return;
    if (!hz.getBounds().contains(p.x, p.y)) return;
    if ((over ?? []).some(isControl)) return; // started on a button / link / tab: never a swipe
    sw0 = { x: p.x, y: p.y };
  };
  const up = (p) => {
    if (!sw0) return;
    const dx = p.x - sw0.x, ddy = p.y - sw0.y; sw0 = null;
    if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(ddy) * 1.5) return;
    const to = dx < 0 ? 'gear' : 'leader';
    if (to !== bid) ui.time.delayedCall(0, () => go(to));
  };
  ui.input.on('pointerdown', down); ui.input.on('pointerup', up); ui.input.on('pointerupoutside', up);
  hz.once('destroy', () => { ui.input.off('pointerdown', down); ui.input.off('pointerup', up); ui.input.off('pointerupoutside', up); });
  ui.gachaSwipe = { bounds: () => hz.getBounds(), banner: bid };

  // --- Beacon Cores + Rewards (the how-to-earn text lives behind the ? button)
  const ye = dy + 30, eh = 96;
  card(ui, c, 16, ye, 688, eh, { stroke: lerpC(CORES.color, 0x000000, 0.25), accent: CORES.color });
  const ci = ui.add.image(60, ye + eh / 2, 'hud-core'); ci.setScale(46 / Math.max(ci.width, ci.height)); c.add(ci);
  c.add(text(ui, 100, ye + 18, 'BEACON CORES', 17, CORES.hex, { fontStyle: 'bold', letterSpacing: 2 }));
  const coreT = text(ui, 100, ye + 42, '', 30, '#ffffff', { fontStyle: 'bold' }); c.add(coreT);
  api.dyn(() => coreT.setText(fmt(store.state.resources.cores)));
  const rb = button(ui, 560, ye + eh / 2, 250, 64, 'Rewards', () => ui.openRewards(), { style: 'gold', size: 22 });
  c.add(rb);
  api.dyn(() => { const n = store.rewardsReady(); rb.setLabel(n ? `Rewards (${n})` : 'Rewards'); });

  // --- recruit history: portrait tiles of the latest results (both banners)
  const yh = ye + eh + 12, hh2 = 300;
  card(ui, c, 16, yh, 688, hh2, { stroke: 0x8a6a3a });
  sectionHeader(ui, c, 32, yh + 12, 'RECRUIT HISTORY', { w: 656, right: `${g.total} pulls total` });
  if (!g.history.length) c.add(text(ui, 36, yh + 56, 'No recruits yet.', 19, PALETTE.textDim, { wordWrap: { width: 640 } }));
  const HW = 84, HH = 104, cols = 7, hgap = (656 - cols * HW) / (cols - 1);
  g.history.slice(0, 14).forEach((h, i) => {
    const x = 32 + (i % cols) * (HW + hgap), y = yh + 46 + Math.floor(i / cols) * (HH + 26);
    const R = RARITY[h.rarity];
    fitTile(ui, c, h.kind === 'leader' ? `leader-${h.id}` : gearTexture(h.id), x, y, HW, HH, { rim: R.color, pad: 4, tag: resultTag(h), tagColor: h.result === 'new' ? PALETTE.textGold : PALETTE.textCyan });
    c.add(text(ui, x + HW / 2, y + HH + 4, itemName(h.id), 13, R.hex, { fontStyle: 'bold' }).setOrigin(0.5, 0));
  });
}

// Pull-result note: NEW, or what the duplicate turned into
export function dupNote(h) {
  if (h.result === 'new') return 'NEW';
  if (h.result === 'star') return `Dupe → ★${h.stars}`;
  if (h.result === 'shards') return `Dupe → +${h.refund} Shards`;
  return `Dupe · ${h.count} owned`;
}

export function resultTag(h) {
  if (h.result === 'new') return 'NEW';
  if (h.result === 'star') return `★${h.stars}`;
  if (h.result === 'shards') return `+${h.refund} Shards`;
  return `x${h.count}`;
}

// ---------------------------------------------------------------- leaders --
// Row at the top of Leaders / Gear: how many you own, and the button to the "Not yet found" screen.
function collectionBar(ui, c, api, st, y0, from, nOwned, nTotal) {
  const nMissing = nTotal - nOwned;
  c.add(text(ui, 28, y0 + 32, `${nOwned} of ${nTotal} found`, 22, PALETTE.textGold, { fontStyle: 'bold', letterSpacing: 1 }).setOrigin(0, 0.5));
  const b = button(ui, 704 - 160, y0 + 32, 320, 64, nMissing ? `Not yet found · ${nMissing}  ›` : 'All found!', () => navTo(ui, api, st, () => { st.armoryTab = 'missing'; st.missingFrom = from; }), { style: nMissing ? 'cyan' : 'ghost', size: 22 });
  b.setEnabled(nMissing > 0); b.chip = `missing-${from}`;
  c.add(b);
}

// ---------------------------------------------------------------- leaders --
function renderLeaders(ui, c, a, api, st, y0) {
  const order = LEADER_IDS.filter((id) => store.state.leaders[id]).sort((x, y) => RARITIES.indexOf(LEADERS[y].rarity) - RARITIES.indexOf(LEADERS[x].rarity));
  collectionBar(ui, c, api, st, y0, 'leaders', order.length, LEADER_IDS.length);
  y0 += 84;
  if (!order.length) c.add(text(ui, 36, y0 + 20, 'No leaders yet. Recruit some in Beacon Call.', 20, PALETTE.textDim));
  const CW = 166, CH = 236, GAP = 8;
  order.forEach((lid, k) => {
    const L = LEADERS[lid], R = RARITY[L.rarity];
    const own = store.state.leaders[lid];
    const col = k % 4, row = Math.floor(k / 4);
    const x = 16 + col * (CW + GAP) + 1, y = y0 + row * (CH + GAP);
    card(ui, c, x, y, CW, CH, { state: 'normal', stroke: lerpC(R.color, 0x000000, 0.3), cut: 8 });
    tile(ui, c, `leader-${lid}`, x + 8, y + 8, CW - 16, 150, { rim: R.color, imgH: 150, fit: 'contain', stars: own.stars, maxStars: GACHA.maxStars });
    const tc = TROOP_CLASSES[L.affinity];
    const g = ui.add.graphics();
    g.fillStyle(0x07090d, 0.9).fillCircle(x + 24, y + 24, 11).fillStyle(tc.color, 1).fillCircle(x + 24, y + 24, 7);
    c.add(g);
    c.add(text(ui, x + CW / 2, y + 162, L.name, 21, R.hex, { fontStyle: 'bold' }).setOrigin(0.5, 0));
    c.add(text(ui, x + CW / 2, y + 188, R.name, 14, '#e8c27a', { letterSpacing: 1 }).setOrigin(0.5, 0));
    c.add(text(ui, x + CW / 2, y + 207, fmtBuff(L.buff, store.leaderMultiplier(lid)), 13, PALETTE.textCyan, { align: 'center' }).setOrigin(0.5, 0));
    const sq = store.leaderSquad(lid);
    if (sq) {
      const bg = ui.add.graphics(); bg.fillGradientStyle(SKIN.goldHi, SKIN.goldHi, SKIN.goldMid, SKIN.goldMid, 1, 1, 1, 1).fillRect(x + CW - 66, y + 12, 58, 24); bg.lineStyle(1, SKIN.goldDk, 1).strokeRect(x + CW - 66, y + 12, 58, 24); c.add(bg);
      c.add(text(ui, x + CW - 37, y + 15, SQUADS[sq].name, 14, '#2a1703', { fontStyle: 'bold' }).setOrigin(0.5, 0));
    }
    tapZone(ui, c, x, y, CW, CH, () => leaderDetail(ui, api, lid), `leader-${lid}`);
  });
}

export function leaderDetail(ui, api, lid) {
  const L = LEADERS[lid], R = RARITY[L.rarity], own = store.state.leaders[lid];
  const mult = store.leaderMultiplier(lid);
  api.overlay({
    title: `${L.name} · ${L.title}`, h: 900,
    build: (c, r, close) => {
      tile(ui, c, leaderBig(ui, lid), r.x + 28, r.y + 86, 220, 264, { rim: R.color, imgH: 264, stars: own.stars, maxStars: GACHA.maxStars });
      const tc = TROOP_CLASSES[L.affinity];
      const nextBuff = own.stars < GACHA.maxStars ? `\nNext ★: ${fmtBuff(L.buff, 1 + GACHA.starBonus * own.stars)}` : '\nMax stars';
      c.add(text(ui, r.x + 272, r.y + 88, R.name.toUpperCase(), 22, R.hex, { fontStyle: 'bold', letterSpacing: 2 }));
      if (ui.textures.exists('ic-star')) for (let k = 0; k < GACHA.maxStars; k++) c.add(ui.add.image(r.x + 288 + k * 34, r.y + 137, k < own.stars ? 'ic-star' : 'ic-star-empty').setDisplaySize(32, 32));
      else c.add(text(ui, r.x + 272, r.y + 120, `${'★'.repeat(own.stars)}${'☆'.repeat(GACHA.maxStars - own.stars)}`, 28, PALETTE.textGold));
      c.add(text(ui, r.x + 272, r.y + 162, `Affinity: ${tc.plural}`, 22, tc.colorHex, { fontStyle: 'bold' }));
      c.add(text(ui, r.x + 272, r.y + 200, `Buff: ${fmtBuff(L.buff, mult)}${nextBuff}`, 20, PALETTE.textCyan, { wordWrap: { width: r.w - 300 }, lineSpacing: 4 }));
      c.add(text(ui, r.x + 272, r.y + 268, L.debuff ? `Debuff: ${fmtBuff(L.debuff)}` : 'No debuff', 20, L.debuff ? '#ff8a95' : PALETTE.textDim));
      const where = store.leaderSquad(lid);
      c.add(text(ui, r.x + 272, r.y + 304, where ? `Leading ${SQUADS[where].name} Squad` : 'Not assigned', 20, where ? PALETTE.textGold : PALETTE.textDim, { fontStyle: 'bold' }));
      c.add(text(ui, r.x + 28, r.y + 366, `Each star adds +${GACHA.starBonus * 100}% of the base buff. Get stars from duplicates or buy them with Shards. Past ${GACHA.maxStars}★, duplicates give ${R.dupShards} Shards.`, 17, PALETTE.textDim, { wordWrap: { width: r.w - 300 } }));
      const su = store.starUpInfo(lid);
      const sb = button(ui, r.x + r.w - 140, r.y + 400, 230, 60, su.maxed ? 'Max stars' : `★ Up · ${fmt(su.cost)} Shards`, () => {
        const res = store.starUpLeader(lid);
        if (!res.ok) { api.toast(res.reason); return; }
        close(); api.toast(`${L.name} is now ${res.stars}★ (−${fmt(res.cost)} Shards)`); leaderDetail(ui, api, lid);
      }, { style: 'gold', size: 18 });
      sb.setEnabled(su.can); sb.starUp = lid;
      c.add(sb);
      sectionHeader(ui, c, r.x + 28, r.y + 440, 'ASSIGN TO SQUAD', { w: r.w - 56 });
      TROOPS.squadIds.forEach((sid, i) => {
        const unlocked = store.squadUnlocked(sid);
        const cur = store.state.squads[sid].leader;
        const b = button(ui, r.x + 28 + 100 + i * 214, r.y + 506, 200, 72, unlocked ? SQUADS[sid].name : `${SQUADS[sid].name} (CC ${SQUADS[sid].unlockCC})`, () => {
          const res = store.assignLeader(lid, sid);
          if (!res.ok) { api.toast(res.reason); return; }
          close(); api.toast(`${L.name} now leads ${SQUADS[sid].name} Squad`);
        }, { style: where === sid ? 'gold' : 'cyan', size: unlocked ? 24 : 18 });
        b.setEnabled(unlocked && !where); // no stealing: unassign first to move a leader
        c.add(b);
        if (unlocked) c.add(text(ui, r.x + 128 + i * 214, r.y + 550, cur ? `now: ${LEADERS[cur].name}` : 'no leader', 15, PALETTE.textDim).setOrigin(0.5, 0));
      });
      if (where) {
        c.add(text(ui, r.x + r.w / 2, r.y + 596, `Unassign from ${SQUADS[where].name} to move ${L.name} to another squad`, 16, PALETTE.textDim).setOrigin(0.5, 0));
        c.add(button(ui, r.x + r.w / 2, r.y + 640, 300, 64, 'Unassign', () => { store.assignLeader(null, where); close(); api.toast(`${L.name} unassigned`); }, { style: 'danger', size: 22 }));
      }
    },
  });
}

// ------------------------------------------------------------------- gear --
function renderGear(ui, c, a, api, st, y0) {
  const order = GEAR_IDS.filter((id) => (store.state.gear[id] ?? 0) > 0).sort((x, y) => RARITIES.indexOf(GEAR[y].rarity) - RARITIES.indexOf(GEAR[x].rarity) || GEAR[x].slot.localeCompare(GEAR[y].slot));
  collectionBar(ui, c, api, st, y0, 'gear', order.length, GEAR_IDS.length);
  y0 += 84;
  if (!order.length) c.add(text(ui, 36, y0 + 20, 'No gear yet. Forge some in Armory Forge.', 20, PALETTE.textDim));
  const CW = 340, CH = 116, GAP = 8;
  order.forEach((gid, k) => {
    const G = GEAR[gid], R = RARITY[G.rarity];
    const n = store.state.gear[gid];
    const col = k % 2, row = Math.floor(k / 2);
    const x = 16 + col * (CW + GAP), y = y0 + row * (CH + GAP);
    card(ui, c, x, y, CW, CH, { state: 'normal', stroke: lerpC(R.color, 0x000000, 0.3), cut: 8 });
    tile(ui, c, gearTexture(gid), x + 8, y + 8, 100, 100, { fit: 'contain', rim: R.color });
    c.add(text(ui, x + 116, y + 10, G.name, 20, R.hex, { fontStyle: 'bold' }));
    c.add(text(ui, x + 116, y + 38, `${R.name} ${G.slot}`, 15, PALETTE.textDim));
    c.add(text(ui, x + 116, y + 60, fmtGearBuff(G), 16, PALETTE.textCyan));
    const used = n - store.gearFree(gid);
    c.add(text(ui, x + 116, y + 86, `Owned ${n}  ·  Equipped ${used}`, 15, PALETTE.text));
    tapZone(ui, c, x, y, CW, CH, () => gearDetail(ui, api, gid), `gearcard-${gid}`);
  });
}

// ------------------------------------------------------- not yet found --
// Everything you do not own yet, as readable silhouettes. Tap one to jump to the banner that drops it.
function renderMissing(ui, c, a, api, st, y0) {
  const from = st.missingFrom === 'gear' ? 'gear' : 'leaders';
  const back = button(ui, 16 + 130, y0 + 32, 260, 64, `‹  Back to ${from === 'gear' ? 'Gear' : 'Leaders'}`, () => navTo(ui, api, st, () => { st.armoryTab = from; }), { style: 'ghost', size: 22 });
  back.chip = 'missing-back';
  c.add(back);
  c.add(text(ui, 704, y0 + 32, 'NOT YET FOUND · ' + (from === 'gear' ? 'GEAR' : 'LEADERS'), 22, '#ffd27f', { fontFamily: TITLE_FONT, fontStyle: 'bold', letterSpacing: 1, stroke: '#2e1e06', strokeThickness: 4 }).setOrigin(1, 0.5));
  let y = y0 + 90;
  const jump = (kind) => navTo(ui, api, st, () => { st.armoryTab = 'recruit'; st.gachaBanner = kind; });
  // only the collection you came from: Leaders shows unfound leaders, Gear shows unfound gear
  const sections = from === 'gear'
    ? [['gear', 'GEAR', GEAR_IDS.filter((id) => !(store.state.gear[id] > 0)), GEAR, (id) => gearTexture(id), 150]]
    : [['leader', 'LEADERS', LEADER_IDS.filter((id) => !store.state.leaders[id]), LEADERS, (id) => `leader-${id}`, 196]];
  let any = false;
  for (const [kind, label, list, DEF, keyOf, TH] of sections) {
    if (!list.length) continue;
    any = true;
    list.sort((x, y) => RARITIES.indexOf(DEF[y].rarity) - RARITIES.indexOf(DEF[x].rarity));
    sectionHeader(ui, c, 20, y, `${label} · ${list.length} TO FIND`, { w: 680, size: 16 });
    y += 38;
    const TW = 166, GAP = 8;
    list.forEach((id, k) => {
      const R = RARITY[DEF[id].rarity];
      const x = 16 + (k % 4) * (TW + GAP) + 1, ty = y + Math.floor(k / 4) * (TH + 72);
      const t = fitTile(ui, c, keyOf(id), x, ty, TW, TH, { rim: lerpC(R.color, 0x1a2230, 0.4), silhouette: true, pad: 10 });
      const tag = t.img ?? t.fg ?? t; if (tag) tag.poolTile = { id, own: false };
      c.add(text(ui, x + TW / 2, ty + TH + 6, DEF[id].name, 19, R.hex, { fontStyle: 'bold' }).setOrigin(0.5, 0));
      c.add(text(ui, x + TW / 2, ty + TH + 32, `${R.name} · ${kind === 'leader' ? 'Beacon Call' : 'Armory Forge'}`, 13, '#8fb7c0').setOrigin(0.5, 0));
      tapZone(ui, c, x, ty, TW, TH + 56, () => jump(kind), `missing-${id}`);
    });
    y += Math.ceil(list.length / 4) * (TH + 72) + 14;
  }
  if (!any) c.add(text(ui, 36, y + 20, (from === 'gear' ? 'You have found all the gear. Nice work!' : 'You have found every leader. Nice work!'), 22, PALETTE.textGold, { fontStyle: 'bold' }));
}

export function gearDetail(ui, api, gid) {
  const G = GEAR[gid], R = RARITY[G.rarity];
  api.overlay({
    title: G.name, h: 760,
    build: (c, r, close) => {
      tile(ui, c, gearTexture(gid), r.x + 28, r.y + 86, 180, 180, { fit: 'contain', rim: R.color });
      c.add(text(ui, r.x + 230, r.y + 92, `${R.name.toUpperCase()} ${G.slot.toUpperCase()}`, 22, R.hex, { fontStyle: 'bold', letterSpacing: 2 }));
      c.add(text(ui, r.x + 230, r.y + 132, fmtGearBuff(G), 24, PALETTE.textCyan));
      c.add(text(ui, r.x + 230, r.y + 172, `Owned ${store.state.gear[gid]}  ·  Free ${store.gearFree(gid)}`, 21, PALETTE.text));
      const gu = store.gearUpgradeInfo(gid), lv = store.gearLevel(gid);
      c.add(text(ui, r.x + 230, r.y + 208, `Level ${lv} / ${UPGRADES.gearMaxLevel}${gu.maxed ? '' : `  ·  next: +${store.gearBuffPct(gid, lv + 1)}%`}`, 19, PALETTE.textGold));
      const ub = button(ui, r.x + 345, r.y + 258, 230, 54, gu.maxed ? 'Max level' : `Upgrade · ${fmt(gu.cost)} Shards`, () => {
        const res = store.upgradeGear(gid);
        if (!res.ok) { api.toast(res.reason); return; }
        close(); api.toast(`${G.name} is now Lv ${res.level} (−${fmt(res.cost)} Shards)`); gearDetail(ui, api, gid);
      }, { style: 'gold', size: 18 });
      ub.setEnabled(gu.can); ub.gearUp = gid;
      c.add(ub);
      sectionHeader(ui, c, r.x + 28, r.y + 300, `EQUIP ON SQUAD (${G.slot} slot)`, { w: r.w - 56 });
      TROOPS.squadIds.forEach((sid, i) => {
        const unlocked = store.squadUnlocked(sid);
        const cur = store.state.squads[sid][G.slot];
        const b = button(ui, r.x + 128 + i * 214, r.y + 370, 200, 72, unlocked ? SQUADS[sid].name : `${SQUADS[sid].name} (CC ${SQUADS[sid].unlockCC})`, () => {
          const res = store.equipGear(sid, G.slot, cur === gid ? null : gid);
          if (!res.ok) { api.toast(res.reason); return; }
          close(); api.toast(cur === gid ? `Unequipped from ${SQUADS[sid].name}` : `${G.name} equipped on ${SQUADS[sid].name}`);
        }, { style: cur === gid ? 'gold' : 'cyan', size: unlocked ? 24 : 18 });
        b.setEnabled(unlocked && (cur === gid || store.gearFree(gid, sid) > 0));
        c.add(b);
        if (unlocked) c.add(text(ui, r.x + 128 + i * 214, r.y + 414, cur === gid ? 'equipped (tap to remove)' : cur ? `now: ${GEAR[cur].name}` : 'empty', 14, PALETTE.textDim).setOrigin(0.5, 0));
      });
    },
  });
}

// Beacon Core icon: a hot-pink hexagonal core with a white-hot centre (distinct from purple Shards).
export function drawCoreIcon(g, x, y, r) {
  const pts = Array.from({ length: 6 }, (_, k) => ({ x: x + r * Math.cos(Math.PI / 6 + (k * Math.PI) / 3), y: y + r * Math.sin(Math.PI / 6 + (k * Math.PI) / 3) }));
  g.fillStyle(CORES.color, 0.35).fillCircle(x, y, r * 1.35);
  g.fillStyle(CORES.color, 1).fillPoints(pts, true);
  g.lineStyle(2, 0xffd0dc, 1).strokePoints(pts, true);
  g.fillStyle(0xffffff, 1).fillCircle(x, y, r * 0.38);
}
