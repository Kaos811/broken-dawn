import { PALETTE, REDUCED_MOTION, GACHA, RARITY, RARITIES, LEADERS, LEADER_IDS, GEAR, GEAR_IDS, TROOP_CLASSES, SQUADS, TROOPS, CORES, UPGRADES } from '../../config.js';
import { store } from '../../state/store.js';
import { text, button, fmt, TITLE_FONT } from '../widgets.js';
import { audio } from '../../audio/audio.js';
import { gearTexture, leaderBig } from '../../art/portraits.js';
import { header, tabRow, card, tapZone, fmtBuff, fmtGearBuff, itemName, sectionHeader, tile } from './common.js';
import { SKIN, drawFrame, drawBar, diamond, lerpC, glyph } from '../skin.js';

export function renderArmory(ui, c, a, api, st) {
  const sub = header(ui, c, a, 'ARMORY', '', PALETTE.gold, { art: 'art-armory' });
  api.dyn(() => sub.setText(`Cores ${fmt(store.state.resources.cores)}  ·  Shards ${fmt(store.state.resources.shards)}`));
  const nLeaders = Object.keys(store.state.leaders).length;
  const nGear = Object.values(store.state.gear).reduce((n, v) => n + v, 0);
  // one row: the two collections, then the two gachas (Recruitment = Beacon Call / Armory Forge)
  const bannerNow = BANNER_IDS.includes(st.gachaBanner) ? st.gachaBanner : 'leader';
  const activeTab = st.armoryTab === 'recruit' ? `bn-${bannerNow}` : st.armoryTab;
  tabRow(ui, c, 16, a.y + 78, 688, 70, [
    { id: 'leaders', label: 'Leaders', sub: `${nLeaders}/${LEADER_IDS.length} owned` },
    { id: 'gear', label: 'Gear', sub: `${nGear} items` },
    { id: 'bn-leader', label: 'Beacon Call', sub: 'Recruit leaders' },
    { id: 'bn-gear', label: 'Armory Forge', sub: 'Forge gear' },
  ], activeTab, (id) => {
    if (id.startsWith('bn-')) { const b = id.slice(3); if (st.armoryTab === 'recruit' && b !== st.gachaBanner) st.gachaSlide = b === 'gear' ? 1 : -1; st.armoryTab = 'recruit'; st.gachaBanner = b; audio.play('open'); }
    else st.armoryTab = id;
    api.rerender();
  });
  const y0 = a.y + 162;
  ({ leaders: renderLeaders, gear: renderGear, recruit: renderRecruit })[st.armoryTab](ui, c, a, api, st, y0);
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
  const ban = ui.add.image(x + w / 2, y + h / 2, 'banner-beacon-call');
  ban.setScale(Math.min(w / ban.width, h / ban.height)); c.add(ban);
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
  const go = (id) => { if (!BANNER_IDS.includes(id) || id === st.gachaBanner) return; st.gachaSlide = id === 'gear' ? 1 : -1; st.gachaBanner = id; audio.play('open'); api.rerender(); };
  const slide = st.gachaSlide ?? 0; st.gachaSlide = 0;
  const nL = Object.keys(store.state.leaders).length, nG = GEAR_IDS.filter((id) => store.state.gear[id]).length;

  // --- banner card (the other banner peeks in at the side)
  const hw = 640, hx = isL ? 16 : 64, hy = y0 + 4, hh = 1060;
  const px = isL ? hx + hw + 12 : 16, pw = 36;
  const pg = ui.add.graphics(); c.add(pg);
  drawFrame(pg, px, hy + 24, pw + 14, hh - 48, { cut: 8, studs: false, top: 0x10151c, bot: 0x07090d });
  const pimg = ui.add.image(px + 25, hy + hh / 2, isL ? 'ob-chest-open' : 'banner-beacon-call');
  if (pimg.width > 1) pimg.setScale(Math.min(150 / pimg.width, 220 / pimg.height)).setAlpha(0.28).setCrop(pimg.width / 2 - 34 / pimg.scaleX, 0, 68 / pimg.scaleX, pimg.height);
  c.add(pimg);
  c.add(text(ui, px + 25, hy + hh / 2, GACHA.banners[other].name.toUpperCase(), 22, '#ffd27f', { fontFamily: TITLE_FONT, fontStyle: 'bold', letterSpacing: 4, stroke: '#05070a', strokeThickness: 4 }).setOrigin(0.5).setAngle(isL ? -90 : 90).setAlpha(0.85));
  tapZone(ui, c, px, hy + 24, pw + 14, hh - 48, () => go(other), `banner-peek-${other}`);

  const slideFrom = c.list.length;
  const fr = ui.add.graphics(); c.add(fr);
  drawFrame(fr, hx, hy, hw, hh, { cut: 14, studs: true });
  const sx = hx + 14, sw = hw - 28, sy = hy + 14, sh = 272;
  (isL ? sceneLeader : sceneGear)(ui, c, sx, sy, sw, sh);
  c.add(text(ui, sx + sw / 2, sy + 16, B.name.toUpperCase(), 44, '#ffd27f', { fontFamily: TITLE_FONT, fontStyle: 'bold', letterSpacing: 4, stroke: '#2e1e06', strokeThickness: 6 }).setOrigin(0.5, 0).setShadow(0, 4, '#000000', 8, true, true));
  c.add(text(ui, sx + sw / 2, sy + 72, isL ? `${B.sub} · ${LEADER_IDS.length} leaders` : `${B.sub}`, 18, '#e8d6b0', { stroke: '#05070a', strokeThickness: 4 }).setOrigin(0.5, 0));
  const lip = ui.add.graphics(); c.add(lip);
  lip.fillGradientStyle(SKIN.goldHi, SKIN.goldHi, SKIN.goldDk, SKIN.goldDk, 1, 1, 1, 1).fillRect(sx, sy + sh, sw, 10);
  for (let k = 0; k < 6; k++) { const xx = sx + 30 + k * ((sw - 60) / 5); lip.fillStyle(SKIN.goldDeep, 1).fillCircle(xx, sy + sh + 5, 4.5); lip.fillStyle(SKIN.goldHi, 1).fillCircle(xx, sy + sh + 5, 2.5); }

  // --- featured spotlight (one config entry per banner: GACHA.featured)
  const fid = GACHA.featured[bid], FD = isL ? LEADERS[fid] : GEAR[fid], FR = RARITY[FD.rarity];
  const fy = sy + sh + 24;
  const ownL = isL ? store.state.leaders[fid] : null, ownG = isL ? 0 : (store.state.gear[fid] ?? 0);
  const owned = isL ? !!ownL : ownG > 0;
  fitTile(ui, c, isL ? leaderBig(ui, fid) : gearTexture(fid), sx, fy, 124, 146, { rim: FR.color, pad: 8, tag: owned ? (isL ? `★${ownL.stars}` : `x${ownG}`) : null, bg: lerpC(FR.color, 0x10141b, 0.7) });
  const tg = ui.add.graphics(); c.add(tg);
  const ftag = text(ui, sx + 150, fy + 8, 'FEATURED', 15, '#2a1703', { fontStyle: 'bold', letterSpacing: 3 });
  tg.fillGradientStyle(SKIN.goldHi, SKIN.goldHi, SKIN.goldMid, SKIN.goldMid, 1, 1, 1, 1).fillPoints([{ x: sx + 140, y: fy + 4 }, { x: sx + 150 + ftag.width + 16, y: fy + 4 }, { x: sx + 150 + ftag.width + 8, y: fy + 30 }, { x: sx + 132, y: fy + 30 }], true);
  c.add(ftag);
  c.add(text(ui, sx + 140, fy + 38, FD.name, 32, FR.hex, { fontStyle: 'bold' }));
  c.add(text(ui, sx + 140, fy + 78, isL ? `${FR.name} · ${FD.title}` : `${FR.name} ${FD.slot}`, 18, '#e8c27a'));
  c.add(text(ui, sx + 140, fy + 102, isL ? fmtBuff(FD.buff, ownL ? store.leaderMultiplier(fid) : 1) : fmtGearBuff(FD), 19, PALETTE.textCyan, { fontStyle: 'bold' }));
  // owned badge
  const ob = ui.add.graphics(); c.add(ob);
  const obt = text(ui, sx + sw - 14, fy + 12, owned ? (isL ? `OWNED · ${ownL.stars}★` : `OWNED · x${ownG}`) : (isL ? 'NOT RECRUITED' : 'NOT FOUND'), 15, owned ? '#dffcff' : PALETTE.textDim, { fontStyle: 'bold', letterSpacing: 1.5 }).setOrigin(1, 0);
  ob.fillStyle(owned ? 0x0b3a3f : 0x11151b, 0.95).fillRoundedRect(obt.x - obt.width - 12, fy + 6, obt.width + 24, 30, 15).lineStyle(1.5, owned ? SKIN.teal : 0x3b4452, 1).strokeRoundedRect(obt.x - obt.width - 12, fy + 6, obt.width + 24, 30, 15);
  c.add(obt);

  // --- pool strip (featured shown above, not repeated)
  const ly = fy + 162;
  const ids = (isL ? LEADER_IDS : GEAR_IDS).filter((id) => id !== fid)
    .sort((x, y) => RARITIES.indexOf((isL ? LEADERS : GEAR)[y].rarity) - RARITIES.indexOf((isL ? LEADERS : GEAR)[x].rarity));
  sectionHeader(ui, c, sx, ly, isL ? `POOL · ${nL}/${LEADER_IDS.length} RECRUITED` : `POOL · ${nG}/${GEAR_IDS.length} FOUND`, { w: sw - 150, size: 16 });
  const odT = text(ui, sx + sw, ly - 2, 'Odds & pity ›', 19, PALETTE.textCyan, { fontStyle: 'bold' }).setOrigin(1, 0); c.add(odT);
  const oz = tapZone(ui, c, odT.x - odT.width - 14, ly - 18, odT.width + 24, 58, () => openOdds(ui, api, bid), `odds-${bid}`);
  oz.oddsFor = bid;
  const perRow = isL ? 5 : 4, GAPX = 14, GAPY = 30;
  const TW = (sw - GAPX * (perRow - 1)) / perRow, TH = isL ? 118 : 100;
  ids.forEach((id, k) => {
    const D = isL ? LEADERS[id] : GEAR[id], R = RARITY[D.rarity];
    const own = isL ? store.state.leaders[id] : store.state.gear[id];
    const tx = sx + (k % perRow) * (TW + GAPX), ty = ly + 32 + Math.floor(k / perRow) * (TH + GAPY);
    const t = fitTile(ui, c, isL ? `leader-${id}` : gearTexture(id), tx, ty, TW, TH, {
      rim: own ? R.color : lerpC(R.color, 0x1a2230, 0.55), silhouette: !own, pad: isL ? 6 : 8, tag: own ? (isL ? `★${own.stars}` : `x${own}`) : null, tagColor: PALETTE.textGold,
    });
    const tag = t.img ?? t.fg ?? t; if (tag) tag.poolTile = { id, own: !!own };
    const nm = text(ui, tx + TW / 2, ty + TH + 4, own ? D.name : `${D.name} · ?`, 14, own ? R.hex : '#8fb7c0', { fontStyle: 'bold' }).setOrigin(0.5, 0);
    nm.poolName = id; c.add(nm);
  });
  const poolH = Math.ceil(ids.length / perRow) * (TH + GAPY) - GAPY + 24;

  // --- odds strip
  const oy = ly + 32 + poolH + 10;
  const og = ui.add.graphics(); c.add(og);
  og.fillStyle(0x05070a, 0.82).fillRoundedRect(sx, oy, sw, 38, 19).lineStyle(1.5, SKIN.goldDk, 1).strokeRoundedRect(sx, oy, sw, 38, 19);
  const ow = (sw - 20) / RARITIES.length;
  RARITIES.forEach((r, i) => {
    const ox = sx + 14 + i * ow;
    diamond(og, ox + 12, oy + 19, 8, RARITY[r].color, 0xffffff);
    c.add(text(ui, ox + 26, oy + 19, `${RARITY[r].name} ${Math.round(GACHA.rates[r] * 100)}%`, 17, PALETTE.text, { fontStyle: 'bold' }).setOrigin(0, 0.5));
  });

  // --- pull buttons, each with its pity line
  const yb = oy + 60;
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
  drawBar(pb, sx + 20, yb + 120, bw - 40, 10, bs.sinceEpic / GACHA.pityEpic, { color: SKIN.teal });
  drawBar(pb, sx + sw - bw + 20, yb + 120, bw - 40, 10, bs.sinceLegendary / GACHA.pityLegendary, { color: SKIN.gold });
  c.add(text(ui, sx + sw / 2, yb + 146, isL ? `Duplicates add a ★ star (up to ${GACHA.maxStars}★), then convert to Shards` : 'Duplicate gear stacks as an extra copy to equip on more squads', 16, PALETTE.textDim).setOrigin(0.5, 0));

  // --- slide the new banner in from the side it came from (swipe, tab or peek tap)
  if (slide && !REDUCED_MOTION) {
    const moved = c.list.slice(slideFrom);
    const off = slide * 260;
    for (const o of moved) { o.x += off; if (o.alpha !== undefined) o.slideA = o.alpha; }
    for (const o of moved) o.setAlpha?.(0);
    ui.tweens.add({ targets: moved, x: `-=${off}`, duration: 280, ease: 'Cubic.easeOut' });
    moved.forEach((o) => { if (o.slideA !== undefined) ui.tweens.add({ targets: o, alpha: o.slideA, duration: 220, ease: 'Quad.easeOut' }); });
    ui.gachaSlideAt = Date.now();
  }

  // --- page dots + swipe hint
  const dy = hy + hh + 18;
  const dg = ui.add.graphics(); c.add(dg);
  BANNER_IDS.forEach((id, i) => { const on = id === bid; dg.fillStyle(on ? SKIN.gold : 0x2e3540, 1).fillRoundedRect(360 - 50 + i * 56, dy, 44, 9, 4); });
  c.add(text(ui, isL ? 360 + 80 : 360 - 80, dy + 4, isL ? 'SWIPE FOR GEAR ›' : '‹ SWIPE FOR LEADERS', 15, PALETTE.textDim, { fontStyle: 'bold', letterSpacing: 2 }).setOrigin(isL ? 0 : 1, 0.5));

  // --- swipe left/right on the banner (touch + mouse). Ignored on taps, button presses and vertical scrolls.
  const hz = ui.add.rectangle(hx + hw / 2, hy + hh / 2, hw, hh, 0, 0); c.add(hz);
  let sw0 = null;
  const isControl = (o) => !!(o && (o.parentContainer?.isButton || o.tabLabel || o.zoneName));
  const down = (p, over) => {
    sw0 = null;
    if (!hz.active || ui.modal || ui.reveal || ui.screen?.id !== 'armory') return;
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

  // --- How to earn Cores (they're never bought and never trickle in over time)
  const ye = dy + 32, eh = 178;
  card(ui, c, 16, ye, 688, eh, { stroke: lerpC(CORES.color, 0x000000, 0.25), accent: CORES.color });
  const ci = ui.add.image(44, ye + 24, 'hud-core'); ci.setScale(30 / Math.max(ci.width, ci.height)); c.add(ci);
  c.add(text(ui, 66, ye + 12, 'HOW TO EARN BEACON CORES', 19, CORES.hex, { fontStyle: 'bold', letterSpacing: 2 }));
  const D = CORES.daily, msTotal = CORES.milestones.reduce((n, m) => n + m.cores, 0);
  c.add(text(ui, 36, ye + 50, [
    `• Daily login: ${D.base}/day, every ${D.streakEvery}th day in a row +${D.streakBonus} bonus`,
    `• Each Beacon level reached: +${CORES.beaconLevel} (once per level)`,
    `• ${CORES.milestones.length} first-time milestones: ${msTotal} Cores total`,
    '• First kills on the World Map pay Cores (24 in all). One wallet for both banners.',
  ].join('\n'), 16, PALETTE.text, { lineSpacing: 7 }));
  const rb = button(ui, 588, ye + 28, 210, 50, 'Rewards', () => ui.openRewards(), { style: 'gold', size: 20 });
  c.add(rb);
  api.dyn(() => { const n = store.rewardsReady(); rb.setLabel(n ? `Rewards (${n})` : 'Rewards'); });

  // --- recruit history: portrait tiles of the latest results (both banners)
  const yh = ye + eh + 12, hh2 = 300;
  card(ui, c, 16, yh, 688, hh2, { stroke: 0x8a6a3a });
  sectionHeader(ui, c, 32, yh + 12, 'RECRUIT HISTORY', { w: 656, right: `${g.total} pulls total` });
  if (!g.history.length) c.add(text(ui, 36, yh + 56, `No recruits yet. Your ${CORES.start} starter Cores are enough for one x10 pull.`, 19, PALETTE.textDim, { wordWrap: { width: 640 } }));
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
function renderLeaders(ui, c, a, api, st, y0) {
  const order = [...LEADER_IDS].sort((x, y) => RARITIES.indexOf(LEADERS[y].rarity) - RARITIES.indexOf(LEADERS[x].rarity));
  const CW = 166, CH = 236, GAP = 8;
  order.forEach((lid, k) => {
    const L = LEADERS[lid], R = RARITY[L.rarity];
    const own = store.state.leaders[lid];
    const col = k % 4, row = Math.floor(k / 4);
    const x = 16 + col * (CW + GAP) + 1, y = y0 + row * (CH + GAP);
    card(ui, c, x, y, CW, CH, { state: own ? 'normal' : 'locked', stroke: own ? lerpC(R.color, 0x000000, 0.3) : null, cut: 8 });
    tile(ui, c, `leader-${lid}`, x + 8, y + 8, CW - 16, 150, { rim: own ? R.color : 0x3b4452, dim: !own, imgH: 150, fit: 'contain', stars: own ? own.stars : null, maxStars: GACHA.maxStars });
    const tc = TROOP_CLASSES[L.affinity];
    const g = ui.add.graphics();
    g.fillStyle(0x07090d, 0.9).fillCircle(x + 24, y + 24, 11).fillStyle(tc.color, own ? 1 : 0.35).fillCircle(x + 24, y + 24, 7);
    c.add(g);
    c.add(text(ui, x + CW / 2, y + 162, L.name, 21, own ? R.hex : '#5d6878', { fontStyle: 'bold' }).setOrigin(0.5, 0));
    c.add(text(ui, x + CW / 2, y + 188, own ? R.name : R.name, 14, own ? '#e8c27a' : '#5d6878', { letterSpacing: 1 }).setOrigin(0.5, 0));
    c.add(text(ui, x + CW / 2, y + 207, own ? fmtBuff(L.buff, store.leaderMultiplier(lid)) : 'Not recruited', 13, own ? PALETTE.textCyan : '#4a5260', { align: 'center' }).setOrigin(0.5, 0));
    const sq = store.leaderSquad(lid);
    if (sq) {
      const bg = ui.add.graphics(); bg.fillGradientStyle(SKIN.goldHi, SKIN.goldHi, SKIN.goldMid, SKIN.goldMid, 1, 1, 1, 1).fillRect(x + CW - 66, y + 12, 58, 24); bg.lineStyle(1, SKIN.goldDk, 1).strokeRect(x + CW - 66, y + 12, 58, 24); c.add(bg);
      c.add(text(ui, x + CW - 37, y + 15, SQUADS[sq].name, 14, '#2a1703', { fontStyle: 'bold' }).setOrigin(0.5, 0));
    }
    tapZone(ui, c, x, y, CW, CH, () => (own ? leaderDetail(ui, api, lid) : api.toast(`${L.name} hasn't been recruited yet. Try Recruitment.`)), `leader-${lid}`);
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
  const order = [...GEAR_IDS].sort((x, y) => RARITIES.indexOf(GEAR[y].rarity) - RARITIES.indexOf(GEAR[x].rarity) || GEAR[x].slot.localeCompare(GEAR[y].slot));
  const CW = 340, CH = 116, GAP = 8;
  c.add(text(ui, 24, y0, 'Each squad equips one armor and one weapon. Tap an item to equip it.', 18, PALETTE.textDim));
  order.forEach((gid, k) => {
    const G = GEAR[gid], R = RARITY[G.rarity];
    const n = store.state.gear[gid] ?? 0;
    const col = k % 2, row = Math.floor(k / 2);
    const x = 16 + col * (CW + GAP), y = y0 + 34 + row * (CH + GAP);
    card(ui, c, x, y, CW, CH, { state: n ? 'normal' : 'locked', stroke: n ? lerpC(R.color, 0x000000, 0.3) : null, cut: 8 });
    tile(ui, c, gearTexture(gid), x + 8, y + 8, 100, 100, { fit: 'contain', rim: n ? R.color : 0x3b4452, dim: !n });
    c.add(text(ui, x + 116, y + 10, G.name, 20, n ? R.hex : '#5d6878', { fontStyle: 'bold' }));
    c.add(text(ui, x + 116, y + 38, `${R.name} ${G.slot}`, 15, n ? PALETTE.textDim : '#4a5260'));
    c.add(text(ui, x + 116, y + 60, fmtGearBuff(G), 16, n ? PALETTE.textCyan : '#4a5260'));
    const used = n - store.gearFree(gid);
    c.add(text(ui, x + 116, y + 86, n ? `Owned ${n}  ·  Equipped ${used}` : 'Not found yet', 15, n ? PALETTE.text : '#4a5260'));
    tapZone(ui, c, x, y, CW, CH, () => (n ? gearDetail(ui, api, gid) : api.toast('Find gear through Recruitment.')), `gearcard-${gid}`);
  });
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
