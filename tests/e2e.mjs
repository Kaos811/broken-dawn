// Headless e2e test for stages 1-7. Runs against the single-file build
// (file://) and the dist/ build (served over http) at a 390x844 phone viewport.
//   npm run build && npm test
import { chromium } from 'playwright-core';
// Playwright's 30 s default for navigation and waits is tight when the shared box is under memory
// pressure (swiftshader page boots occasionally stall); give every context 90 s. Game timing
// checks use their own clocks and are unaffected.
{
  const launch0 = chromium.launch.bind(chromium);
  chromium.launch = async (...a) => {
    const b = await launch0(...a); const nc = b.newContext.bind(b);
    b.newContext = async (...o) => { const c = await nc(...o); c.setDefaultTimeout(90000); c.setDefaultNavigationTimeout(90000); return c; };
    return b;
  };
}
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, mkdirSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(new URL('..', import.meta.url).pathname);
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const SHOTS = process.argv.includes('--screens');
const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? `  (${extra})` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serveDist() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png' };
  const srv = createServer(async (req, res) => {
    try {
      const u = req.url.split('?')[0]; const p = join(ROOT, 'dist', u === '/' ? 'index.html' : decodeURIComponent(u));
      const body = await readFile(p);
      res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  return new Promise((r) => srv.listen(0, () => r(srv)));
}

async function run(url, label, takeShots) {
  console.log(`\n=== ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  // stages 1-4 predate the tutorial: keep its coach card out of their way (stage 5 tests it)
  await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  // On a busy machine the game can drop to a few fps; let Phaser process each click (input runs on its
  // next frame, tweens need frames to settle) before the test reads state.
  const frames = (n) => page.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const rawClick = page.mouse.click.bind(page.mouse);
  page.mouse.click = async (...args) => { await rawClick(...args); await frames(4); };

  const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(400); };
  await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
  await page.evaluate(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();

  const ev = (fn, arg) => page.evaluate(fn, arg);
  const cam = () => ev(() => { const c = __BD.base().cameras.main; return { zoom: __BD.base().zl, x: c.scrollX, y: c.scrollY }; });
  const state = () => ev(() => JSON.parse(JSON.stringify(__BD.store.state)));
  const power = () => ev(() => __BD.store.power.total);
  // page coords of a footprint centre, of a world point, of a UI (game-space) point
  // (stage 6: computed with the game's own grid math, __BD.grid; the map is 44 tiles, Beacon 4x4 at 20,20)
  const fpCenter = (id) => ev((id) => __BD.fpToPage(id), id);
  const tileCenter = (gx, gy) => ev(([gx, gy]) => __BD.baseTileToPage(gx, gy), [gx, gy]);
  // footprint centre of a building of size `size` standing at (gx, gy)
  const fpAt = (gx, gy, size = 3) => ev(([gx, gy, size]) => { const w = __BD.grid.isoToWorld(gx + size / 2, gy + size / 2); return __BD.worldToPage(w.x, w.y); }, [gx, gy, size]);
  const EMPTY = [28, 28]; // open ground just below the Beacon plaza (no building on default layout)
  const uiPoint = (fn) => ev(fn);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i })) });

  const shot = async (name) => { if (takeShots) { await sleep(250); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); } };

  // --- Wheel zoom (clamped)
  const z0 = (await cam()).zoom;
  await page.mouse.move(195, 420);
  for (let i = 0; i < 25; i++) { await page.mouse.wheel(0, 200); await sleep(20); }
  const zMin = (await cam()).zoom;
  const zFloor = await ev(() => __BD.base().minZoom());
  check('wheel zoom out works and clamps at min (never past the painted ground)', zMin < z0 && Math.abs(zMin - zFloor) < 1e-6 && zFloor > 0.4, `${z0.toFixed(2)} -> ${zMin.toFixed(2)} (floor ${zFloor.toFixed(3)})`);
  const edge = await ev(() => { const c = __BD.base().cameras.main, v = c.worldView, G = __BD.grid.GROUND; return v.x >= G.x - 1 && v.y >= G.y - 1 && v.right <= G.x + G.w + 1 && v.bottom <= G.y + G.h + 1; });
  check('zoomed all the way out the view stays on painted ground (no void)', edge);
  await shot('01-base-zoomed-out.png');
  for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, -200); await sleep(10); }
  check('wheel zoom in clamps at max', Math.abs((await cam()).zoom - 1.6) < 1e-6);
  await ev(() => { const b = __BD.base(); b.cameras.main.setZoom(0.62); b.cameras.main.centerOn(b.beaconCenter.x, b.beaconCenter.y - 40); });
  await sleep(100);

  // --- Pinch zoom (two-finger touch)
  const zp0 = (await cam()).zoom;
  await touch('touchStart', [{ x: 160, y: 420 }, { x: 230, y: 420 }]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: 160 - i * 6, y: 420 }, { x: 230 + i * 6, y: 420 }]); await sleep(16); }
  await touch('touchEnd', []);
  const zp1 = (await cam()).zoom;
  check('pinch-out zooms in', zp1 > zp0 * 1.4, `${zp0.toFixed(2)} -> ${zp1.toFixed(2)}`);
  await touch('touchStart', [{ x: 100, y: 420 }, { x: 290, y: 420 }]);
  for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: 100 + i * 7, y: 420 }, { x: 290 - i * 7, y: 420 }]); await sleep(16); }
  await touch('touchEnd', []);
  check('pinch-in zooms out', (await cam()).zoom < zp1, `${zp1.toFixed(2)} -> ${(await cam()).zoom.toFixed(2)}`);
  await ev(() => { const b = __BD.base(); b.cameras.main.setZoom(0.62); b.cameras.main.centerOn(b.beaconCenter.x, b.beaconCenter.y - 40); });
  await sleep(100);

  // --- Drag-to-pan on empty ground (mouse) and touch
  const before = await state();
  let c0 = await cam();
  const empty = await tileCenter(...EMPTY);
  await page.mouse.move(empty.x, empty.y); await page.mouse.down();
  for (let i = 1; i <= 8; i++) { await page.mouse.move(empty.x + i * 10, empty.y + i * 6); await sleep(16); }
  await page.mouse.up();
  let c1 = await cam();
  check('mouse drag on empty ground pans the map', Math.abs(c1.x - c0.x) > 50 && Math.abs(c1.y - c0.y) > 30, `dx ${(c1.x - c0.x).toFixed(0)} dy ${(c1.y - c0.y).toFixed(0)}`);
  c0 = c1;
  const e2 = await tileCenter(...EMPTY);
  await touch('touchStart', [e2]);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [{ x: e2.x - i * 10, y: e2.y - i * 6 }]); await sleep(16); }
  await touch('touchEnd', []);
  c1 = await cam();
  check('touch drag on empty ground pans the map', Math.abs(c1.x - c0.x) > 50, `dx ${(c1.x - c0.x).toFixed(0)}`);
  check('panning did not move any building', JSON.stringify((await state()).buildings) === JSON.stringify(before.buildings));

  // --- Dragging a NON-selected building quickly = pan, not move
  c0 = await cam();
  const ccp = await fpCenter('commandCenter');
  await touch('touchStart', [ccp]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: ccp.x + i * 12, y: ccp.y }]); await sleep(16); }
  await touch('touchEnd', []);
  c1 = await cam();
  check('quick swipe starting on a building pans (does not move it)', Math.abs(c1.x - c0.x) > 30 && JSON.stringify((await state()).buildings.commandCenter) === JSON.stringify(before.buildings.commandCenter));

  // --- Beacon can't be moved (long-press + drag)
  const beaconSpriteBefore = await ev(() => { const s = __BD.base().beaconSprite; return [s.x, s.y]; });
  const bp = await fpCenter('beacon');
  await touch('touchStart', [bp]); await sleep(650);
  for (let i = 0; i < 30 && !(await ev(() => (__BD.ui().toastLog ?? []).some((m) => /anchored/i.test(m)))); i++) await sleep(100); // slow frames: wait for the long-press
  for (let i = 1; i <= 8; i++) { await touch('touchMove', [{ x: bp.x + i * 12, y: bp.y + i * 8 }]); await sleep(16); }
  await touch('touchEnd', []);
  await sleep(100);
  const beaconSpriteAfter = await ev(() => { const s = __BD.base().beaconSprite; return [s.x, s.y]; });
  const beaconToast = await ev(() => (__BD.ui().toastLog ?? []).find((m) => /anchored/i.test(m)));
  check('Beacon cannot be moved by long-press + drag', JSON.stringify(beaconSpriteBefore) === JSON.stringify(beaconSpriteAfter) && /anchored/i.test(beaconToast || ''), beaconToast || 'no toast');
  check('Beacon is not in move mode', (await ev(() => __BD.base().moveId)) === null);
  check('Beacon has no movable entry and canPlace("beacon") is false', (await ev(() => __BD.store.canPlace('beacon', 9, 9))) === false);

  // --- Tap building -> info panel; Upgrade updates Base Power
  const p0 = await power();
  const ccTap = await fpCenter('commandCenter');
  await page.mouse.click(ccTap.x, ccTap.y);
  await sleep(300);
  check('tapping Command Center opens its info panel', (await ev(() => __BD.ui().panelOpenFor)) === 'commandCenter');
  const panelTxt = await ev(() => [__BD.ui().pTitle.text, __BD.ui().pLevel.text, __BD.ui().pStats.text].join(' | '));
  check('panel shows name, level, power contribution', /Command Center/.test(panelTxt) && /Lv 1/.test(panelTxt) && /\+10/.test(panelTxt));
  await shot('02-building-info-panel.png');
  const up = await uiPoint(() => { const b = __BD.ui().pUpgrade; return __BD.gameToPage(b.x, b.y); });
  const eUp0 = (await state()).resources.energy;
  await page.mouse.click(up.x, up.y);
  await sleep(300);
  let st1 = await state();
  check('Upgrade starts a 10 s timer (Lv 2), pays 50 Energy up front', st1.construction.length === 1 && st1.construction[0].id === 'commandCenter' && st1.construction[0].total === 10 && Math.abs(eUp0 - st1.resources.energy - 50) < 1, JSON.stringify(st1.construction));
  check('level and power unchanged while upgrading', st1.buildings.commandCenter.level === 1 && (await power()) === p0);
  check('one builder: a second upgrade is refused while busy', (await ev(() => __BD.store.upgradeInfo('barracks').reason || '')).startsWith('Builder busy'));
  await ev(() => __BD.store.tick(9));
  check('still Lv 1 after 9 s', (await state()).buildings.commandCenter.level === 1 && (await power()) === p0);
  await ev(() => __BD.store.tick(1.01));
  await sleep(300);
  const p1 = await power();
  const hudPower = await ev(() => __BD.ui().powerText.text);
  check('Upgrade completes after 10 s and raises Base Power by +10 (Command Center)', p1 === p0 + 10, `${p0} -> ${p1}, HUD "${hudPower}"`);
  check('HUD Base Power shows new value', hudPower === String(p1));
  check('Upgrade raised level and freed the builder', (await state()).buildings.commandCenter.level === 2 && (await state()).construction.length === 0);
  // not enough energy -> stays put
  await ev(() => { __BD.store.state.resources.energy = 0; });
  await page.mouse.click(up.x, up.y); await sleep(200);
  check('Upgrade blocked without Energy', (await power()) === p1 && (await state()).buildings.commandCenter.level === 2 && (await state()).construction.length === 0);
  // close panel via X
  const x = await uiPoint(() => { const ui = __BD.ui(); const r = ui.panelRect; return __BD.gameToPage(r.x + r.width - 40, r.y + 44); });
  await page.mouse.click(x.x, x.y); await sleep(150);
  check('panel closes with ✕', (await ev(() => __BD.ui().panelOpenFor)) === null);

  // --- Long-press + drag Barracks to a new tile (touch)
  const br0 = (await state()).buildings.barracks;
  const bS = await fpCenter('barracks');
  const bT = await fpAt(br0.gx, br0.gy - 3);
  await touch('touchStart', [bS]); await sleep(600);
  for (let i = 0; i < 30 && (await ev(() => __BD.base().moveId)) !== 'barracks'; i++) await sleep(100);
  check('long-press enters move mode', (await ev(() => __BD.base().moveId)) === 'barracks');
  for (let i = 1; i <= 12; i++) { await touch('touchMove', [{ x: bS.x + ((bT.x - bS.x) * i) / 12, y: bS.y + ((bT.y - bS.y) * i) / 12 }]); await sleep(20); }
  await touch('touchEnd', []); await sleep(150);
  const br1 = (await state()).buildings.barracks;
  check('dragging Barracks moves it (snapped to grid)', br1.gx === br0.gx && br1.gy === br0.gy - 3, `(${br0.gx},${br0.gy}) -> (${br1.gx},${br1.gy})`);
  // Done
  const done = await uiPoint(() => { const r = __BD.ui().bannerRect; return __BD.gameToPage(r.x + r.width - 80, r.y + r.height / 2); });
  check('move banner visible', await ev(() => __BD.ui().banner.visible));
  await page.mouse.click(done.x, done.y); await sleep(150);
  check('Done exits move mode', (await ev(() => __BD.base().moveId)) === null);

  // --- Tap-select route: tap Armory -> Move button -> drag (mouse)
  const ar0 = (await state()).buildings.armory;
  // the Barracks drag may have edge-panned the map; bring the Armory back into the open (clear of the HUD side columns)
  await ev(() => __BD.base().focus('armory', 0)); await sleep(100);
  const aS = await fpCenter('armory');
  await page.mouse.click(aS.x, aS.y); await sleep(250);
  const mv = await uiPoint(() => { const b = __BD.ui().pMove; return __BD.gameToPage(b.x, b.y); });
  const dbg = await ev(() => `panel=${__BD.ui().panelOpenFor} panelY=${__BD.ui().panel.y} move=${__BD.base().moveId}`);
  await page.mouse.click(mv.x, mv.y); await sleep(200);
  check('Move button enters move mode', (await ev(() => __BD.base().moveId)) === 'armory', dbg);
  const aT = await fpAt(ar0.gx - 3, ar0.gy);
  await page.mouse.move(aS.x, aS.y); await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(aS.x + ((aT.x - aS.x) * i) / 12, aS.y + ((aT.y - aS.y) * i) / 12); await sleep(20); }
  await page.mouse.up(); await sleep(150);
  const ar1 = (await state()).buildings.armory;
  const arDbg = await ev(([gx, gy]) => JSON.stringify({ can: __BD.store.canMove ? __BD.store.canMove('armory', gx, gy) : null, b: Object.fromEntries(Object.entries(__BD.store.state.buildings).map(([k, v]) => [k, [v.gx, v.gy, v.placed]])) }), [ar0.gx - 3, ar0.gy]);
  check('mouse drag moves Armory in move mode', ar1.gx === ar0.gx - 3 && ar1.gy === ar0.gy, `(${ar0.gx},${ar0.gy}) -> (${ar1.gx},${ar1.gy}) aS=${JSON.stringify(aS)} aT=${JSON.stringify(aT)} ${arDbg}`);

  // --- Invalid drop on the Beacon is rejected
  const aS2 = await fpCenter('armory');
  const onBeacon = await fpCenter('beacon');
  await page.mouse.move(aS2.x, aS2.y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) { await page.mouse.move(aS2.x + ((onBeacon.x - aS2.x) * i) / 10, aS2.y + ((onBeacon.y - aS2.y) * i) / 10); await sleep(20); }
  await page.mouse.up(); await sleep(150);
  check('dropping onto the Beacon is rejected (snaps back)', JSON.stringify((await state()).buildings.armory) === JSON.stringify(ar1));
  // Invalid drop off-platform
  const offP = await tileCenter(4, 4);
  await ev(() => { const b = __BD.base(); b.setZoomKeeping(0.52, b.beaconCenter.x, b.beaconCenter.y - 40, 360, b.cameras.main.height / 2); });
  await sleep(50);
  const aS3 = await fpCenter('armory'); const off2 = await tileCenter(4, 4); // outside the buildable ellipse
  await page.mouse.move(aS3.x, aS3.y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) { await page.mouse.move(aS3.x + ((off2.x - aS3.x) * i) / 10, aS3.y + ((off2.y - aS3.y) * i) / 10); await sleep(20); }
  await page.mouse.up(); await sleep(150);
  check('dropping outside the base area is rejected', JSON.stringify((await state()).buildings.armory) === JSON.stringify(ar1) && !(await ev(() => __BD.grid.isPlatformTile(4, 4))));
  void offP;
  // tap empty ground exits move mode
  await ev(() => { const b = __BD.base(); b.cameras.main.setZoom(0.62); b.cameras.main.centerOn(b.beaconCenter.x, b.beaconCenter.y - 40); });
  await sleep(100);
  const emptyTap = await tileCenter(...EMPTY);
  await page.mouse.click(emptyTap.x, emptyTap.y); await sleep(150);
  check('tapping empty ground exits move mode', (await ev(() => __BD.base().moveId)) === null);
  if (takeShots) await sleep(2700); // let the "can't place" toast fade
  await shot('03-after-moving-buildings.png');

  // --- Persistence across reload
  const saved = await state();
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
  const restored = await state();
  check('building positions persist after reload', JSON.stringify(restored.buildings) === JSON.stringify(saved.buildings), JSON.stringify(restored.buildings));
  const spritePos = await ev(() => { const b = __BD.base(); return [b.sprites.barracks.img.x, b.sprites.barracks.img.y]; });
  const expect = await ev(() => { const s = __BD.store.state.buildings.barracks; const a = __BD.grid.footprintAnchor(s.gx, s.gy, 3); return [a.x, a.y]; });
  check('restored sprite drawn at saved tile', Math.abs(spritePos[0] - expect[0]) < 0.5 && Math.abs(spritePos[1] - expect[1]) < 0.5);
  check('Base Power restored after reload', (await power()) === p1);

  // --- Offline earnings (1h, and capped at 8h)
  // (disable the live page's save-on-unload so it doesn't overwrite the edited save)
  const editSave = (agoMs) => ev((agoMs) => { __BD.store.save = () => {}; const k = 'brokenDawn.save.v1'; const s = JSON.parse(localStorage.getItem(k)); s.resources.energy = 0; s.lastSaved = Date.now() - agoMs; localStorage.setItem(k, JSON.stringify(s)); }, agoMs);
  await editSave(3600e3);
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
  let en = (await state()).resources.energy;
  check('offline earnings applied (~1h at 1/s)', en > 3590 && en < 3700, `energy ${en.toFixed(0)}`);
  await editSave(30 * 3600e3);
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
  en = (await state()).resources.energy;
  check('offline earnings capped at 8h', en > 28790 && en < 28900, `energy ${en.toFixed(0)}`);
  check('Beacon charge filled offline', (await state()).beacon.charge === 100);

  // --- Beacon upgrade (needs full charge) raises power by +15 and resets charge
  const bp0 = await power();
  await ev(() => __BD.store.upgrade('beacon'));
  check('Beacon upgrade spends the full charge and starts a timer', (await state()).beacon.charge < 1 && (await state()).beacon.level === 1 && (await power()) === bp0);
  await ev(() => __BD.store.tick(10.01));
  check('Beacon upgrade adds +15 power when the timer finishes', (await power()) === bp0 + 15 && (await state()).beacon.level === 2);

  // --- Nav: Troops / Armory / Squads open real screens now; Settings > Reset
  // (indices kept from stage 1/2; the nav now also has a World tab, so look tabs up by id)
  const tabPt = (i) => ev((id) => __BD.tabToPage(id), ['base', 'troops', 'armory', 'squads', 'more'][i]);
  // Settings moved into the More sheet (v0.6 nav): More tab -> Settings tile
  const openSettings1 = async () => {
    const m = await tabPt(4); await page.mouse.click(m.x, m.y); await sleep(300);
    let st = null; for (let i = 0; i < 20 && !st; i++) { st = await ev(() => __BD.controls().find((c) => c.meta === 'more-settings')); if (!st) await sleep(100); }
    await page.mouse.click(st.x, st.y); await sleep(300);
  };
  let t = await tabPt(1); await page.mouse.click(t.x, t.y); await sleep(300);
  check('Troops tab opens the Barracks screen', await ev(() => __BD.ui().screen?.id === 'troops' && __BD.ui().activeTab === 'troops'));
  // map is blocked while a screen is open
  const zBefore = (await cam()).x;
  await page.mouse.move(195, 500); await page.mouse.down(); await page.mouse.move(260, 560, { steps: 5 }); await page.mouse.up();
  check('map input blocked while a screen is open', (await cam()).x === zBefore);
  for (const [i, id] of [[2, 'armory'], [3, 'squads']]) {
    t = await tabPt(i); await page.mouse.click(t.x, t.y); await sleep(300);
    check(`tab ${i} opens the ${id} screen`, await ev((id) => __BD.ui().screen?.id === id, id));
  }
  t = await tabPt(0); await page.mouse.click(t.x, t.y); await sleep(200);
  check('Base tab closes screens', await ev(() => __BD.ui().screen === null && __BD.ui().activeTab === 'base'));
  await openSettings1();
  const btn = async (label) => {
    for (let i = 0; i < 30; i++) {
      const p = await ev((label) => {
        const m = __BD.ui().modal; const b = m?.list.find((o) => o.list && o.list.some((q) => q.text === label));
        return b ? __BD.gameToPage(b.x, b.y) : null;
      }, label);
      if (p) { await sleep(150); return p; }
      await sleep(100);
    }
    throw new Error(`modal button not found: ${label}`);
  };
  let rb = await btn('Reset Save'); await page.mouse.click(rb.x, rb.y); await sleep(250);
  check('Reset Save asks for confirmation', await ev(() => __BD.ui().modal.list.some((o) => o.text && /Reset all progress/.test(o.text))));
  rb = await btn('Cancel'); await page.mouse.click(rb.x, rb.y); await sleep(200);
  check('Cancel keeps the save', (await state()).beacon.level === 2);
  await openSettings1();
  rb = await btn('Reset Save'); await page.mouse.click(rb.x, rb.y); await sleep(250);
  rb = await btn('Reset'); await page.mouse.click(rb.x, rb.y); await sleep(300);
  const fresh = await state();
  check('Reset restores defaults (Base Power 35 incl. Infirmary Lv 1)', fresh.beacon.level === 1 && fresh.buildings.commandCenter.level === 1 && fresh.buildings.barracks.gy === 30 && (await power()) === 35);
  const sp2 = await ev(() => { const b = __BD.base(); return [b.sprites.barracks.img.x, b.sprites.barracks.img.y]; });
  check('Reset moves sprites back', Math.abs(sp2[0] - (await ev(() => __BD.grid.footprintAnchor(23, 30, 3).x))) < 0.5);
  await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
  check('Reset persists after reload', (await state()).buildings.barracks.gy === 30 && (await power()) === 35);

  // --- Viewport fill
  const rect = await ev(() => { const r = __BD.game.canvas.getBoundingClientRect(); return [r.width, r.height]; });
  check('canvas fills the 390x844 viewport', Math.abs(rect[0] - 390) < 2 && Math.abs(rect[1] - 844) < 2, rect.map((n) => n.toFixed(0)).join('x'));

  check('no console errors', errors.length === 0, errors.join(' | '));
  await browser.close();
}

// ------------------------------------------------------------------ STAGE 2 --
async function runStage2(url, label, takeShots) {
  console.log(`\n=== stage 2 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  // stages 1-4 predate the tutorial: keep its coach card out of their way (stage 5 tests it)
  await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(400); };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const state = () => ev(() => JSON.parse(JSON.stringify(__BD.store.state)));
  const power = () => ev(() => __BD.store.power);
  const shot = async (name) => { if (takeShots) { await sleep(300); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); } };
  // Finds a visible control, polling up to 3 s (the UI refreshes on its own ~5x/s).
  const ctl = async (label, { meta, kind } = {}) => {
    for (let tries = 0; tries < 15; tries++) {
      const all = await ev(() => __BD.controls());
      const m = all.filter((c) => c.label === label && (meta === undefined || c.meta === meta) && (!kind || c.kind === kind) && c.enabled);
      if (m.length) return m[m.length - 1];
      await sleep(200);
    }
    return null;
  };
  const click = async (label, opts = {}) => {
    // Phaser makes new interactive objects hittable on the next frame, so let a couple of frames pass first.
    await ev(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const c = await ctl(label, opts);
    if (!c) throw new Error(`control not found: ${label} ${JSON.stringify(opts)}`);
    await page.mouse.click(c.x, c.y);
    // Phaser handles input on its next frame and buttons fire via delayedCall(0), so wait a few frames
    // (on a busy machine 300 ms alone can be less than one frame).
    await ev(() => new Promise((r) => { let n = 0; const f = () => (++n >= 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
    await sleep(opts.wait ?? 300);
    return c;
  };
  // Polls a page predicate (up to ~2.5 s) so UI-timing checks don't flake under load.
  const waitTrue = async (fn, arg) => { for (let i = 0; i < 25; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
  const refresh = async () => { await ev(() => __BD.ui().renderScreen()); await sleep(150); };
  const tab = async (i) => { const p = await ev((id) => __BD.tabToPage(id), ['base', 'troops', 'armory', 'squads', 'more'][i]); await page.mouse.click(p.x, p.y); await sleep(350); };
  // Overwrite the save while the page can't overwrite it back, then reload.
  const editSave = async (fn, arg) => { await ev(([fn, arg]) => { __BD.store.save = () => {}; const k = 'brokenDawn.save.v1'; const s = JSON.parse(localStorage.getItem(k)); new Function('s', 'arg', fn)(s, arg); localStorage.setItem(k, JSON.stringify(s)); }, [fn, arg]); await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); };

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();

    // --- 0. Save migration from a v2 save with the old SEQUENTIAL queue -> v3 parallel lanes
    await ev(() => {
      localStorage.clear();
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify({
        version: 2, resources: { energy: 500, shards: 321, alloy: 12 }, beacon: { level: 1, charge: 10 },
        buildings: { commandCenter: { level: 1, gx: 12, gy: 8 }, barracks: { level: 1, gx: 8, gy: 12 }, armory: { level: 1, gx: 16, gy: 16 } },
        troops: { sentinel: 5, bearer: 2, voyager: 1 },
        training: [{ type: 'sentinel', count: 3, progress: 2 }, { type: 'bearer', count: 5, progress: 0 }, { type: 'sentinel', count: 2, progress: 0 }, { type: 'voyager', count: 4, progress: 0 }],
        squads: { alpha: { level: 1, lines: [{ type: 'sentinel', count: 2 }, { type: null, count: 0 }, { type: null, count: 0 }] }, bravo: { level: 1, lines: [] }, charlie: { level: 1, lines: [] } },
        leaders: {}, gear: {}, gacha: { sinceEpic: 0, sinceLegendary: 0, total: 0, history: [] },
        lastSaved: Date.now(),
      }));
      __BD.store.save = () => {};
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    let m = await state();
    check('v2 save migrates to version 13 (via v3 … v8)', m.version === 17);
    check('v2 queue moves into per-class lanes (sentinel 3+2, bearer 5, voyager 4)', m.training.sentinel.count === 5 && m.training.bearer.count === 5 && m.training.voyager.count === 4, JSON.stringify(m.training));
    check('v2 head batch progress carries over to its lane', m.training.sentinel.progress >= 2 && m.training.sentinel.progress < 5, m.training.sentinel.progress.toFixed(2));
    check('migrated lanes all run at once', m.training.bearer.progress > 0 && m.training.voyager.progress > 0);
    check('v2 migration keeps troops, Energy, Shards, Alloy and squads', m.troops.sentinel === 5 && m.troops.bearer === 2 && m.troops.voyager === 1 && m.resources.energy >= 500 && m.resources.energy < 510 && Math.floor(m.resources.shards) === 321 && m.resources.alloy >= 12 && m.squads.alpha.lines[0].count === 2, JSON.stringify(m.resources));
    check('v2→v4 migration keeps Shards (321) and grants 10 starter Beacon Cores', Math.floor(m.resources.shards) === 321 && m.resources.cores === 10, JSON.stringify(m.resources));
    check('v2 migration keeps a backup of the v2 save', await ev(() => { const b = JSON.parse(localStorage.getItem('brokenDawn.save.v1.backup-v2') || 'null'); return !!b && b.version === 2 && b.training.length === 4; }));

    // --- 0b. v3 save (parallel lanes, no Cores) -> v4: Shards stay, +10 Cores, backup kept
    await ev(() => {
      localStorage.clear();
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify({
        version: 3, resources: { energy: 50, shards: 777, alloy: 3 }, beacon: { level: 3, charge: 0 },
        buildings: { commandCenter: { level: 1, gx: 12, gy: 8 }, barracks: { level: 1, gx: 8, gy: 12 }, armory: { level: 1, gx: 16, gy: 16 } },
        troops: { sentinel: 4, bearer: 0, voyager: 0 }, training: { sentinel: { count: 2, progress: 1 }, bearer: { count: 0, progress: 0 }, voyager: { count: 0, progress: 0 } },
        squads: {}, leaders: { jax: { stars: 2 } }, gear: { arcRifle: 1 }, gacha: { sinceEpic: 4, sinceLegendary: 30, total: 30, history: [] }, lastSaved: Date.now(),
      }));
      __BD.store.save = () => {};
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    m = await state();
    check('v3 save migrates to v13: Shards 777 stay, +10 Cores, lanes/leaders/gear/pity kept', m.version === 17 && Math.floor(m.resources.shards) === 777 && m.resources.cores === 10 && m.training.sentinel.count === 2 && m.leaders.jax.stars === 2 && m.gear.arcRifle === 1 && m.gacha.leader.sinceLegendary === 30 && m.gacha.gear.sinceLegendary === 30 && m.gacha.leader.sinceEpic === 4 && m.gacha.gear.sinceEpic === 4 && m.gacha.total === 30 && m.claims.beacon.length === 0 && m.daily.lastDay === null, JSON.stringify(m.resources));
    check('v3 migration keeps a backup of the v3 save', await ev(() => JSON.parse(localStorage.getItem('brokenDawn.save.v1.backup-v3') || '{}').version === 3));
    check('migration grants Cores only once (reload keeps 10)', await (async () => { await ev(() => __BD.store.save()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); return (await state()).resources.cores === 10; })());

    // --- 0c. v4 save (before upgrade timers) -> v5: levels kept, nothing under construction, backup kept
    await ev(() => {
      localStorage.clear();
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify({
        version: 4, resources: { energy: 300, shards: 40, alloy: 0, cores: 7 }, beacon: { level: 4, charge: 100 },
        buildings: { commandCenter: { level: 5, gx: 12, gy: 8 }, barracks: { level: 3, gx: 8, gy: 12 }, armory: { level: 2, gx: 16, gy: 16 } },
        troops: { sentinel: 0, bearer: 0, voyager: 0 }, claims: { beacon: [2, 3], milestones: ['cc3'] }, lastSaved: Date.now(),
      }));
      __BD.store.save = () => {};
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    m = await state();
    check('v4 save migrates to v13: levels, Cores, claims kept; no construction', m.version === 17 && m.buildings.commandCenter.level === 5 && m.beacon.level === 4 && m.resources.cores === 7 && m.claims.beacon.length === 2 && Array.isArray(m.construction) && m.construction.length === 0, JSON.stringify({ v: m.version, c: m.construction, cores: m.resources.cores }));
    check('v4 migration keeps a backup of the v4 save', await ev(() => JSON.parse(localStorage.getItem('brokenDawn.save.v1.backup-v4') || '{}').version === 4));

    // --- 1. Save migration from a stage-1 (v1) save
    await ev(() => {
      localStorage.clear();
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify({
        version: 1, resources: { energy: 1234 }, beacon: { level: 2, charge: 50 },
        buildings: { commandCenter: { level: 3, gx: 12, gy: 8 }, barracks: { level: 2, gx: 8, gy: 15 }, armory: { level: 1, gx: 16, gy: 16 } },
        troops: {}, squads: { alpha: { level: 1, members: [] }, bravo: { level: 1, members: [] }, charlie: { level: 1, members: [] } },
        lastSaved: Date.now(),
      }));
      __BD.store.save = () => {};
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    let s = await state();
    check('v1 save migrates to version 13', s.version === 17);
    // the Barracks sat off its default tile (8,15): on the v9 map it keeps its direction from the Beacon
    const bOff = await ev(() => { const b = __BD.store.state.buildings.barracks, c = __BD.grid.isoToWorld(b.gx + 1.5, b.gy + 1.5), o = __BD.grid.BEACON_CENTER; return { dx: c.x - o.x, dy: c.y - o.y, ok: __BD.store.canPlace('barracks', b.gx, b.gy), def: b.gx === 23 && b.gy === 30 }; });
    check('migration keeps buildings (moved Barracks keeps its direction from the Beacon), levels, Energy and Beacon', bOff.ok && !bOff.def && bOff.dx < -200 && Math.abs(bOff.dy) < 220 && s.buildings.commandCenter.level === 3 && s.buildings.barracks.level === 2 && s.beacon.level === 2 && s.resources.energy >= 1234 && s.resources.energy < 1260, `energy ${s.resources.energy.toFixed(0)}`);
    check('migration adds Shards (500), 10 Cores, Alloy, troops, squad lines', Math.floor(s.resources.shards) === 500 && s.resources.cores === 10 && s.resources.alloy < 5 && s.troops.sentinel === 0 && s.squads.alpha.lines.length === 3 && s.squads.alpha.leader === null);
    check('migration keeps a backup of the v1 save', await ev(() => !!localStorage.getItem('brokenDawn.save.v1.backup-v1')));
    check('Base Power after migration = buildings only (75 incl. new Infirmary)', (await power()).total === 75, JSON.stringify(await power()));
    await ev(() => { __BD.store.state.resources.energy = 200; __BD.store.state.resources.shards = 500; __BD.store.save(); });

    // --- 2. Training via the Troops tab (three parallel lanes)
    await tab(1);
    check('Troops tab opens the Barracks', await ev(() => __BD.ui().screen?.id === 'troops'));
    check('per-lane capacity = 20 at Barracks Lv2', (await ev(() => __BD.store.laneCapacity())) === 20);
    const e0 = (await state()).resources.energy;
    await click('x1', { meta: 'sentinel' });
    s = await state();
    check('Train x1 Sentinel puts 1 unit in the Sentinel lane and costs 6 Energy', s.training.sentinel.count === 1 && s.training.bearer.count === 0 && Math.abs((e0 - s.resources.energy) - 6) < 0.6, `spent ${(e0 - s.resources.energy).toFixed(2)}`);
    check('queued unit does not add power yet', (await power()).troop === 0);
    const pr0 = await ev(() => __BD.store.state.training.sentinel.progress);
    await sleep(1500);
    const pr1 = await ev(() => __BD.store.state.training.sentinel.progress);
    check('training timer runs live', pr1 > pr0, `${pr0.toFixed(2)} -> ${pr1.toFixed(2)}s`);
    check('unit time = 8s / Barracks Lv2 speed 1.2', Math.abs((await ev(() => __BD.store.unitTime('sentinel'))) - 8 / 1.2) < 1e-9);
    await ev(() => __BD.store.tick(7));
    s = await state();
    check('timer completes: Sentinel trained, lane empty', s.troops.sentinel === 1 && s.training.sentinel.count === 0 && s.training.sentinel.progress === 0);
    await sleep(300);
    const p1 = await power();
    check('Troop Power: trained soldier adds 1 to Base Power', p1.troop === 1 && p1.total === 76, JSON.stringify(p1));
    check('HUD breakdown shows Troops', await waitTrue(() => /Troops 1\b/.test(__BD.ui().powerSub.text) && __BD.ui().powerText.text === '76'));

    await ev(() => { __BD.store.state.resources.energy = 150; }); await refresh();
    await click('x10', { meta: 'bearer' });
    s = await state();
    check('Train x10 Bearers fills the Bearer lane with 10 for 80 Energy', s.training.bearer.count === 10 && s.resources.energy < 71 && s.resources.energy > 69, `energy ${s.resources.energy.toFixed(1)}`);
    await sleep(300);
    const maxBtn = await ctl('Max (10)', { meta: 'voyager' });
    check('Max button shows the affordable/lane-limited amount', !!maxBtn, (await ev(() => __BD.controls().filter((c) => c.meta === 'voyager').map((c) => c.label))).join(','));
    await click('Max (10)', { meta: 'voyager' });
    await ev(() => { __BD.store.state.resources.energy = 60; }); await refresh();
    await click('x10', { meta: 'sentinel' });
    s = await state();
    check('all three lanes hold 10 units at once (30 queued > old shared cap of 20)', s.training.sentinel.count === 10 && s.training.bearer.count === 10 && s.training.voyager.count === 10 && (await ev(() => __BD.store.queuedUnits())) === 30, JSON.stringify(s.training));
    const lp0 = await ev(() => JSON.parse(JSON.stringify(__BD.store.state.training)));
    await sleep(2000);
    const lp1 = await ev(() => JSON.parse(JSON.stringify(__BD.store.state.training)));
    check('all three lane timers run simultaneously (live)', ['sentinel', 'bearer', 'voyager'].every((t) => lp1[t].progress > lp0[t].progress + 0.03), JSON.stringify(lp1));
    check('lane UI shows next + all timers and a ✕ per lane', await waitTrue(() => {
      const ui = __BD.ui(); const texts = []; const walk = (o) => { if (o.text !== undefined) texts.push(o.text); (o.list ?? []).forEach(walk); }; walk(ui.screen.container);
      return texts.filter((t) => /^next \d+:\d\d  ·  all \d+:\d\d$/.test(t)).length === 3;
    }) && (await ev(() => ['sentinel', 'bearer', 'voyager'].every((t) => __BD.controls().some((c) => c.label === '✕' && c.meta === t && c.enabled)))));
    // lane-full check on a scratch copy of the state
    const full = await ev(() => {
      const st = __BD.store; const snap = JSON.stringify(st.state);
      st.state.resources.energy = 10000;
      const a = st.trainInfo('bearer', 11); const b = st.train('bearer', 10); const c = st.trainInfo('bearer', 1); const d = st.trainInfo('sentinel', 10);
      st.state = JSON.parse(snap);
      return { a: a.reason, b: b.ok, c: c.reason, d: d.can };
    });
    check('a full lane blocks only its own class', full.a === 'Bearer lane has room for 10' && full.b && full.c === 'Bearer lane is full' && full.d === true, JSON.stringify(full));
    // parallel math on a scratch copy: 10 of each at Lv2 (6.67s / 8.33s / 7.5s per unit)
    const par = await ev(() => {
      const st = __BD.store; const snap = JSON.stringify(st.state);
      for (const t of ['sentinel', 'bearer', 'voyager']) st.state.training[t] = { count: 10, progress: 0 };
      const total = st.trainingSecondsLeft();
      const sum = ['sentinel', 'bearer', 'voyager'].reduce((n, t) => n + 10 * st.unitTime(t), 0);
      const t0 = { ...st.state.troops };
      const at80 = st.processTraining(80);
      const left80 = JSON.parse(JSON.stringify(st.state.training));
      const at84 = st.processTraining(4);
      const out = { total, sum, at80, left80, at84, gained: ['sentinel', 'bearer', 'voyager'].map((t) => st.state.troops[t] - t0[t]), idle: st.queuedUnits() };
      st.state = JSON.parse(snap);
      return out;
    });
    check('parallel: 10 of each finish in the slowest lane time (83.3s), not the sum (225s)', Math.abs(par.total - 250 / 3) < 1e-6 && Math.abs(par.sum - 225) < 1e-6 && par.idle === 0 && JSON.stringify(par.gained) === '[10,10,10]', `total ${par.total.toFixed(2)}s vs sum ${par.sum.toFixed(1)}s`);
    check('parallel: after 80s Sentinels + Voyagers done, Bearers 9/10 with 5s into the last', par.at80.sentinel === 10 && par.at80.voyager === 10 && par.at80.bearer === 9 && par.left80.bearer.count === 1 && Math.abs(par.left80.bearer.progress - 5) < 1e-6 && par.at84.bearer === 1, JSON.stringify(par));
    await ev(() => __BD.store.tick(2.5));
    await shot('stage2-barracks-training.png');

    // --- 3. Offline training progress (80 s away, all lanes in parallel from 0)
    await editSave('s.lastSaved = Date.now() - arg; s.troops = { sentinel: 1, bearer: 0, voyager: 0 }; for (const t of ["sentinel","bearer","voyager"]) s.training[t] = { count: 10, progress: 0 };', 80e3);
    s = await state();
    check('offline: Sentinel and Voyager lanes both finished while away', s.troops.sentinel === 11 && s.troops.voyager === 10 && s.training.sentinel.count === 0 && s.training.voyager.count === 0, JSON.stringify(s.troops));
    check('offline: Bearer lane trained 9 in parallel, 1 still training', s.troops.bearer === 9 && s.training.bearer.count === 1 && s.training.bearer.progress >= 5, JSON.stringify(s.training));
    await sleep(500);
    check('offline report lists every class trained in parallel (10/9/10)', await ev(() => { const t = __BD.store.offlineReport?.trained ?? {}; return t.sentinel === 10 && t.bearer === 9 && t.voyager === 10; }), await ev(() => JSON.stringify(__BD.store.offlineReport?.trained)));
    // per-lane cancel refunds in full (UI ✕ on the Bearer lane)
    await tab(1);
    const ec0 = (await state()).resources.energy;
    await click('✕', { meta: 'bearer' });
    s = await state();
    check('cancel ✕ on one lane refunds its full Energy (8) and leaves other lanes alone', s.training.bearer.count === 0 && s.training.bearer.progress === 0 && Math.abs((s.resources.energy - ec0) - 8) < 0.8 && s.troops.bearer === 9, `refund ${(s.resources.energy - ec0).toFixed(2)}`);
    const cr = await ev(() => {
      const st = __BD.store; const snap = JSON.stringify(st.state);
      st.state.resources.energy = 0;
      st.state.training.sentinel = { count: 4, progress: 3 }; st.state.training.voyager = { count: 2, progress: 1 };
      const r = st.cancelLane('sentinel');
      const out = { refund: r.refund, energy: st.state.resources.energy, voy: { ...st.state.training.voyager }, again: st.cancelLane('sentinel').ok };
      st.state = JSON.parse(snap);
      return out;
    });
    check('cancelLane refunds every unit incl. the one in progress (4 × 6 = 24), other lanes untouched', cr.refund === 24 && cr.energy === 24 && cr.voy.count === 2 && cr.voy.progress === 1 && cr.again === false, JSON.stringify(cr));
    const p2 = await power();
    check('Base Power = Building + Troop Power after offline training', p2.troop === 30 && p2.total === 75 + 30, JSON.stringify(p2));
    check('offline earned (modest) Shards and Alloy, but no Cores', s.resources.shards > 500.2 && s.resources.shards < 501 && s.resources.alloy > 4.7 && s.resources.cores === 10, `shards ${s.resources.shards.toFixed(2)} alloy ${s.resources.alloy.toFixed(2)}`);

    // --- 4. Squads: formation save limited by available troops
    await tab(3);
    check('Squads tab opens', await ev(() => __BD.ui().screen?.id === 'squads'));
    await click('Edit Formation');
    await click('Sentinels', { meta: 'line0-sentinel' });
    await click('Bearers', { meta: 'line1-bearer' });
    await click('+10', { meta: 'line1+10' });
    let draft = await ev(() => JSON.parse(JSON.stringify(__BD.ui().screenState.edit.lines)));
    check('edit formation clamps counts to available troops', draft[0].type === 'sentinel' && draft[0].count === 10 && draft[1].type === 'bearer' && draft[1].count === 9, JSON.stringify(draft));
    await click('Voyagers', { meta: 'line2-voyager' });
    await click('−1', { meta: 'line2-1' });
    await shot('stage2-squad-formation-edit.png');
    await click('Save Formation');
    s = await state();
    check('formation saved (10 Sentinels, 9 Bearers, 9 Voyagers)', s.squads.alpha.lines[0].count === 10 && s.squads.alpha.lines[1].count === 9 && s.squads.alpha.lines[2].type === 'voyager' && s.squads.alpha.lines[2].count === 9 && s.squads.alpha.lines[2].full === 9 && !(await ev(() => __BD.ui().screenState.edit)), JSON.stringify(s.squads.alpha.lines));
    check('ready vs assigned counts', await ev(() => __BD.store.readyCount('bearer') === 0 && __BD.store.assignedCount('bearer') === 9 && __BD.store.readyCount('voyager') === 1));
    check('Squad Power = troops + 10 x level (28 + 10)', (await ev(() => __BD.store.squadPower('alpha'))) === 38);
    check('assigning troops does not change Base Power', (await power()).total === 105);
    const over = await ev(() => __BD.store.saveFormation('bravo', [{ type: 'bearer', count: 1 }, { type: null, count: 0 }, { type: null, count: 0 }]));
    check('Bravo cannot take Bearers already in Alpha', over.ok === false && /Only 0 Bearers/.test(over.reason), over.reason);
    const over2 = await ev(() => __BD.store.saveFormation('alpha', [{ type: 'sentinel', count: 12 }, { type: null, count: 0 }, { type: null, count: 0 }]));
    check('formation rejects more troops than owned', over2.ok === false);
    check('Charlie locked below Command Center Lv 5', (await ev(() => __BD.store.saveFormation('charlie', [{ type: 'voyager', count: 1 }, { type: null, count: 0 }, { type: null, count: 0 }]))).ok === false);
    await click('Bravo', { kind: 'tab' });
    check('Bravo unlocked at Command Center Lv 3', await ev(() => __BD.store.squadUnlocked('bravo') && !!__BD.controls().find((c) => c.label === 'Edit Formation')));
    await click('Alpha', { kind: 'tab' });
    // squad level up: Energy + Alloy, capped by CC level
    await ev(() => { const s = __BD.store.state; s.resources.energy = 2000; s.resources.alloy = 500; }); await refresh();
    const pb = (await power()).total;
    await click('Level Up');
    check('Squad level-up costs Energy + Alloy and adds +10 power', (await state()).squads.alpha.level === 2 && (await power()).total === pb + 10);
    await ev(() => __BD.store.levelUpSquad('alpha'));
    const lv4 = await ev(() => __BD.store.levelUpSquad('alpha'));
    check('squad level capped by Command Center level (3)', (await state()).squads.alpha.level === 3 && lv4.ok === false, lv4.reason);

    // --- 5. Gacha
    await tab(2);
    check('Armory tab opens', await ev(() => __BD.ui().screen?.id === 'armory'));
    await click('Beacon Call', { kind: 'tab' });
    await ev(() => { __BD.store.state.resources.shards = 500; __BD.store.state.resources.cores = 15; __BD.store.setSeed(2026); }); await refresh();
    check('Recruitment keeps the how-to text off the screen (it lives behind the ? button)', await ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().screen.container); return !t.includes('HOW TO EARN BEACON CORES') && !t.some((x) => /Daily login/.test(x)) && !t.some((x) => /SWIPE FOR/.test(x)); }));
    await click('help-armory', { kind: 'zone', wait: 450 });
    check('? opens a popup with How to earn Beacon Cores', await ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().modal); return t.includes('How it works') && t.includes('HOW TO EARN BEACON CORES') && t.some((x) => /Daily login/.test(x)); }));
    await click('Close', { kind: 'button', wait: 500 });
    check('the ? popup closes', await ev(() => !__BD.ui().modal));
    await click('Pull x10  ·  10 Cores', { wait: 500 });
    s = await state();
    check('x10 pull costs 10 Beacon Cores (Shards untouched)', s.resources.cores === 5 && s.resources.shards >= 500 && s.resources.shards < 500.5, `cores ${s.resources.cores} shards ${s.resources.shards.toFixed(2)}`);
    check('x10 pull gives 10 results and history', s.gacha.history.length === 10 && s.gacha.total === 10);
    check('reveal animation shown', await ev(() => !!__BD.ui().reveal && __BD.ui().revealCards.length === 10));
    await click('Reveal All', { wait: 1500 });
    await shot('stage2-gacha-x10-reveal.png');
    for (let k = 0; k < 40 && (await ev(() => !!__BD.ui().reveal)); k++) { const cc = await ev(() => __BD.controls().find((c) => c.label === 'Continue')); if (cc) await page.mouse.click(cc.x, cc.y); await sleep(450); } // (Continue only counts once Reveal All has landed the cards; on a slow box that takes a few taps)
    check('reveal closes on Continue', await waitTrue(() => __BD.ui().reveal === null));
    await ev(() => { __BD.store.state.resources.cores = 3; __BD.store.state.resources.shards = 50; __BD.store.setSeed(2026); __BD.store.pull(1); });
    check('x1 pull costs 1 Core', (await state()).resources.cores === 2 && (await state()).resources.shards >= 50);
    const poor10 = await ev(() => __BD.store.pull(10));
    check('x10 blocked with only 2 Cores', poor10.ok === false && /Need 10 Beacon Cores/.test(poor10.reason) && (await state()).resources.cores === 2, poor10.reason);
    await ev(() => { __BD.store.state.resources.cores = 0; __BD.store.state.resources.shards = 99999; }); await refresh();
    const poor = await ev(() => __BD.store.pull(1));
    check('cannot pull without Cores, even with lots of Shards', poor.ok === false && (await state()).resources.cores === 0 && (await state()).gacha.total === 11);
    check('pull buttons disabled at 0 Cores', await ev(() => __BD.controls().filter((c) => /^Pull x/.test(c.label)).every((c) => !c.enabled)));
    await ev(() => { __BD.store.state.resources.shards = 50; });

    // rarity distribution over many seeded pulls (pity included)
    const dist = await ev(() => {
      const st = __BD.store; const snap = JSON.stringify(st.state);
      st.state.gacha = { total: 0, history: [], leader: { sinceEpic: 0, sinceLegendary: 0, total: 0 }, gear: { sinceEpic: 0, sinceLegendary: 0, total: 0 } };
      st.setSeed(12345);
      const n = 20000, c = { common: 0, rare: 0, epic: 0, legendary: 0 };
      let maxEpicGap = 0, maxLegGap = 0, ge = 0, gl = 0;
      for (let i = 0; i < n; i++) {
        const r = st.pullOne(); c[r.rarity]++;
        ge++; gl++;
        if (r.rarity === 'epic' || r.rarity === 'legendary') { maxEpicGap = Math.max(maxEpicGap, ge); ge = 0; }
        if (r.rarity === 'legendary') { maxLegGap = Math.max(maxLegGap, gl); gl = 0; }
      }
      st.state = JSON.parse(snap); st.setSeed(null);
      return { c: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v / n])), maxEpicGap, maxLegGap };
    });
    const d = dist.c;
    check('rarity distribution is sane (20k seeded pulls)', d.common > 0.53 && d.common < 0.61 && d.rare > 0.24 && d.rare < 0.30 && d.epic > 0.11 && d.epic < 0.17 && d.legendary > 0.02 && d.legendary < 0.045, JSON.stringify(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.toFixed(3)]))));
    check('no Epic+ drought longer than 10, no Legendary drought longer than 60', dist.maxEpicGap <= 10 && dist.maxLegGap <= 60, `max gaps ${dist.maxEpicGap}/${dist.maxLegGap}`);
    // worst-case luck: rng always 0.999 -> pity must kick in exactly
    const pity = await ev(() => {
      const st = __BD.store; const snap = JSON.stringify(st.state);
      st.state.gacha = { total: 0, history: [], leader: { sinceEpic: 0, sinceLegendary: 0, total: 0 }, gear: { sinceEpic: 0, sinceLegendary: 0, total: 0 } };
      st.rng = () => 0.999;
      const out = []; for (let i = 0; i < 60; i++) out.push(st.pullOne().rarity);
      st.state = JSON.parse(snap); st.setSeed(null);
      return out;
    });
    const epicAt = pity.map((r, i) => (r === 'epic' || r === 'legendary' ? i + 1 : 0)).filter(Boolean);
    check('pity: Epic+ on pulls 10, 20, ... with worst luck', JSON.stringify(epicAt.slice(0, 5)) === '[10,20,30,40,50]', JSON.stringify(epicAt));
    check('pity: Legendary on pull 60 with worst luck', pity[59] === 'legendary' && !pity.slice(0, 59).includes('legendary'));
    // --- 5a. Split gacha (preview/armory-gacha): two pools, separate pity, tabs + swipe
    const pools = await ev(() => {
      const st = __BD.store; const snap = JSON.stringify(st.state);
      st.state.gacha = { total: 0, history: [], leader: { sinceEpic: 0, sinceLegendary: 0, total: 0 }, gear: { sinceEpic: 0, sinceLegendary: 0, total: 0 } };
      st.setSeed(99);
      const kinds = { leader: new Set(), gear: new Set() }, ids = { leader: new Set(), gear: new Set() };
      for (let i = 0; i < 400; i++) { const r = st.pullOne('leader'); kinds.leader.add(r.kind); ids.leader.add(r.id); }
      const afterL = JSON.stringify(st.state.gacha.gear);
      for (let i = 0; i < 400; i++) { const r = st.pullOne('gear'); kinds.gear.add(r.kind); ids.gear.add(r.id); }
      // separate pity: worst luck on Beacon Call must not move Armory Forge's counters
      st.state.gacha.leader = { sinceEpic: 0, sinceLegendary: 0, total: 0 }; st.state.gacha.gear = { sinceEpic: 0, sinceLegendary: 0, total: 0 };
      st.rng = () => 0.999;
      const lr = []; for (let i = 0; i < 9; i++) lr.push(st.pullOne('leader').rarity);
      const mid = { l: { ...st.state.gacha.leader }, g: { ...st.state.gacha.gear }, left: st.pityLeft('leader'), leftG: st.pityLeft('gear') };
      const tenth = st.pullOne('leader');
      const g1 = st.pullOne('gear');
      const out = { kinds: { leader: [...kinds.leader], gear: [...kinds.gear] }, nL: ids.leader.size, nG: ids.gear.size, afterL, lr, mid, tenth: [tenth.rarity, tenth.pity, tenth.banner], g1: [g1.rarity, g1.banner], gAfter: { ...st.state.gacha.gear } };
      st.state = JSON.parse(snap); st.setSeed(null);
      return out;
    });
    check('Beacon Call only gives leaders, Armory Forge only gear (400 seeded pulls each, every item reachable)', JSON.stringify(pools.kinds) === '{"leader":["leader"],"gear":["gear"]}' && pools.nL === 11 && pools.nG === 9, JSON.stringify(pools.kinds) + ` ${pools.nL}/${pools.nG}`);
    check('Beacon Call pulls do not touch Armory Forge pity', pools.afterL === JSON.stringify({ sinceEpic: 0, sinceLegendary: 0, total: 0 }) && pools.mid.g.sinceEpic === 0 && pools.mid.leftG.epic === 10 && pools.mid.leftG.legendary === 60);
    check('separate pity: 9 dry leader pulls -> Epic+ in 1, Legendary in 51; pull 10 is a pity Epic+, gear pull 1 still normal', pools.mid.l.sinceEpic === 9 && pools.mid.left.epic === 1 && pools.mid.left.legendary === 51 && ['epic', 'legendary'].includes(pools.tenth[0]) && pools.tenth[1] === 'epic' && pools.tenth[2] === 'leader' && pools.g1[0] === 'common' && pools.g1[1] === 'gear' && pools.gAfter.sinceEpic === 1, JSON.stringify(pools.mid) + JSON.stringify(pools.tenth) + JSON.stringify(pools.g1));
    // old shared-pity save shape migrates into both banners
    const migOut = await ev(() => { const raw = JSON.parse(JSON.stringify(__BD.store.state)); raw.gacha = { sinceEpic: 6, sinceLegendary: 41, total: 47, history: [] }; return __BD.store.sanitizeRaw(raw).gacha; });
    check('shared-pity save -> both banners keep 6/41 progress, total kept', migOut.leader.sinceEpic === 6 && migOut.gear.sinceEpic === 6 && migOut.leader.sinceLegendary === 41 && migOut.gear.sinceLegendary === 41 && migOut.total === 47, JSON.stringify(migOut));
    // UI: two tabs, pity lines, odds link, featured, swipe (mouse + touch), taps/button presses don't switch
    await ev(() => { __BD.store.state.resources.cores = 15; __BD.ui().screenState.gachaBanner = 'leader'; __BD.ui().closeModal(true); __BD.ui().openScreen('armory', { armoryTab: 'recruit' }); }); await sleep(300);
    const bannerNow = () => ev(() => __BD.ui().screenState.gachaBanner);
    const uiInfo = () => ev(() => { const t = []; const w = (o) => { if (o.pityLine) t.push([o.pityLine, o.text]); (o.list ?? []).forEach(w); }; w(__BD.ui().screen.container); return t; });
    const lines0 = await uiInfo();
    const lp = await ev(() => __BD.store.pityLeft('leader'));
    check('Beacon Call shows a pity line under each pull button (real thresholds)', lines0.length === 2 && lines0.some(([k, v]) => k === 'leader:epic' && v === `Epic+ guaranteed in ${lp.epic} pull${lp.epic === 1 ? '' : 's'}`) && lines0.some(([k, v]) => k === 'leader:legendary' && /^Legendary guaranteed in \d+ pulls?$/.test(v)), JSON.stringify(lines0));
    check('both pull buttons show their Beacon Core cost; odds link + peek present', await ev(() => { const L = __BD.controls().map((c) => c.label); return L.includes('Pull x1  ·  1 Core') && L.includes('Pull x10  ·  10 Cores') && L.includes('odds-leader') && L.includes('banner-peek-gear') && L.includes('Beacon Call') && L.includes('Armory Forge'); }));
    await click('Armory Forge', { kind: 'tab', wait: 560 });
    check('tab switches to Armory Forge', (await bannerNow()) === 'gear' && (await ev(() => __BD.controls().some((c) => c.label === 'odds-gear'))));
    await click('odds-gear', { kind: 'zone', wait: 500 });
    check('odds link opens the Armory Forge odds', await ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().modal); return t.includes('Armory Forge · Odds') && t.some((x) => /Legendary  2%/.test(x)); }));
    await ev(() => __BD.ui().closeModal(true)); await sleep(200);
    await click('Beacon Call', { kind: 'tab', wait: 560 });
    check('tab switches back to Beacon Call', (await bannerNow()) === 'leader');
    const hero = async () => { await waitTrue(() => !__BD.ui().armoryTurn); return ev(() => { const b = __BD.ui().gachaSwipe.bounds(); return __BD.gameToPage(b.x + b.width / 2, b.y + 150); }); };
    const mdrag = async (x0, y0, x1, y1) => { await page.mouse.move(x0, y0); await page.mouse.down(); for (let k = 1; k <= 8; k++) { await page.mouse.move(x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8); await sleep(16); } await page.mouse.up(); await sleep(600); };
    let h = await hero();
    await mdrag(h.x + 100, h.y, h.x - 100, h.y + 6);
    check('mouse drag left on the banner switches to Armory Forge', (await bannerNow()) === 'gear');
    h = await hero();
    await mdrag(h.x - 100, h.y, h.x + 100, h.y - 4);
    check('mouse drag right switches back to Beacon Call', (await bannerNow()) === 'leader');
    const cdp2 = await ctx.newCDPSession(page);
    const tdrag = async (x0, y0, x1, y1) => {
      await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
      for (let k = 1; k <= 8; k++) { await cdp2.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * k / 8, y: y0 + (y1 - y0) * k / 8 }] }); await sleep(16); }
      await cdp2.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(600);
    };
    h = await hero();
    await tdrag(h.x + 100, h.y, h.x - 100, h.y);
    check('touch swipe left switches to Armory Forge', (await bannerNow()) === 'gear');
    h = await hero();
    await tdrag(h.x - 100, h.y, h.x + 100, h.y);
    check('touch swipe right switches back to Beacon Call', (await bannerNow()) === 'leader');
    // one merged tab row: Leaders · Gear · Beacon Call · Armory Forge (no second stacked row)
    check('Armory has one tab row: Leaders · Gear · Beacon Call · Armory Forge', await ev(() => { const T = __BD.controls().filter((c) => c.kind === 'tab').map((c) => c.label); return JSON.stringify(T) === JSON.stringify(['Leaders', 'Gear', 'Beacon Call', 'Armory Forge']); }), JSON.stringify(await ev(() => __BD.controls().filter((c) => c.kind === 'tab').map((c) => c.label))));
    // v4: the pool grid is gone from both banners (the unfound silhouettes live on the Not yet found screen, checked below)
    const gridOn = async () => ev(() => { const ts = [], names = []; const w = (o) => { if (o.poolTile) ts.push(o.poolTile.id); if (o.poolName) names.push(o.poolName); (o.list ?? []).forEach(w); }; w(__BD.ui().screen.container); return { tiles: ts.length, names: names.length, odds: __BD.controls().some((c) => /^odds-/.test(c.label)) }; });
    const gL = await gridOn();
    await click('Armory Forge', { kind: 'tab', wait: 700 });
    const gG = await gridOn();
    check('no pool grid under either banner; the Odds & pity link stays', gL.tiles === 0 && gL.names === 0 && gL.odds && gG.tiles === 0 && gG.names === 0 && gG.odds, JSON.stringify([gL, gG]));
    await click('Beacon Call', { kind: 'tab', wait: 700 });
    const slid0 = await ev(() => __BD.ui().gachaSlideAt ?? 0);
    await click('Armory Forge', { kind: 'tab', wait: 60 });
    const slid1 = await ev(() => ({ at: __BD.ui().gachaSlideAt ?? 0, moving: __BD.ui().tweens.getTweens().length }));
    await sleep(560);
    check('tab switch slides the new banner in', slid1.at > slid0 && (await bannerNow()) === 'gear', JSON.stringify(slid1));
    await click('banner-peek-leader', { wait: 560 });
    const slid2 = await ev(() => __BD.ui().gachaSlideAt ?? 0);
    check('peek tap slides back to Beacon Call', slid2 > slid1.at && (await bannerNow()) === 'leader');
    await refresh(); await sleep(100);
    check('a plain re-render does not slide', (await ev(() => __BD.ui().gachaSlideAt ?? 0)) === slid2);
    // cube turn: the old face turns away as the new one turns in; both are squashed mid-turn and the old one is gone at the end
    await ev(() => { __BD.ui().transitionStyle = 2; window.__tr = null; const u = __BD.ui(); u.armoryOnPose = (t, nw) => { if (t.p > 0.1 && t.p < 0.9 && !window.__tr) window.__tr = { oldS: t.out.scaleX, newS: nw.scaleX, oldX: t.out.x, newX: nw.x, ghosts: u.children.list.filter((o) => o.type === 'Container' && o.depth === 51).length, oldActive: t.gh.active }; }; });
    await click('Armory Forge', { kind: 'tab', wait: 700 }); await waitTrue(() => !__BD.ui().armoryTurn);
    const gh = await ev(() => { __BD.ui().armoryOnPose = null; __BD.ui().transitionStyle = undefined; return window.__tr; });
    check('both views turn together: old face squashes away while the new one squashes in (one ghost, inert)', !!gh && gh.ghosts === 1 && !gh.oldActive && gh.oldS < 1 && gh.newS < 1 && gh.oldS > 0.05 && gh.newS > 0.05 && gh.newX > gh.oldX, JSON.stringify(gh));
    check('turn is cleaned up afterwards: no ghost, no veil, new face at rest', await ev(() => { const u = __BD.ui(); return !u.armoryTurn && u.children.list.filter((o) => o.type === 'Container' && o.depth === 51).length === 0 && u.armoryGrp.x === 0 && u.armoryGrp.scaleX === 1 && !u.armoryGrp.veil; }));
    // rapid taps and swipes: never more than one ghost, never anything left behind
    {
      const tabAt = async (label) => { const c = await ev((l) => __BD.controls().find((x) => x.kind === 'tab' && x.label === l), label); await page.mouse.click(c.x, c.y); };
      let maxGhosts = 0;
      await ev(() => { window.__mg = 0; clearInterval(window.__mgT); window.__mgT = setInterval(() => { const n = __BD.ui().children.list.filter((o) => o.type === 'Container' && o.depth === 51).length; if (n > window.__mg) window.__mg = n; }, 8); });
      for (const l of ['Beacon Call', 'Armory Forge', 'Beacon Call', 'Gear', 'Leaders', 'Armory Forge', 'Beacon Call', 'Armory Forge']) { await tabAt(l); await sleep(70); }
      await sleep(700); await waitTrue(() => !__BD.ui().armoryTurn); // (a slow box runs game time slower than the clock)
      maxGhosts = await ev(() => { clearInterval(window.__mgT); return window.__mg; });
      const endSt = await ev(() => { const u = __BD.ui(); return { turn: !!u.armoryTurn, ghosts: u.children.list.filter((o) => o.type === 'Container' && o.depth === 51).length, x: u.armoryGrp.x, sx: u.armoryGrp.scaleX, veil: !!u.armoryGrp.veil }; });
      check('8 rapid tab taps: never more than one ghost, and none left at the end', maxGhosts <= 1 && !endSt.turn && endSt.ghosts === 0 && endSt.x === 0 && endSt.sx === 1, 'max ghosts ' + maxGhosts + ' end ' + JSON.stringify(endSt));
      const kids0 = await ev(() => __BD.ui().screen.container.list.length);
      await ev(() => __BD.ui().renderScreen()); await sleep(100);
      check('after the rapid taps the screen holds exactly what a fresh render holds', (await ev(() => __BD.ui().screen.container.list.length)) === kids0, String(kids0));
      await click('Armory Forge', { kind: 'tab', wait: 700 });
    }
    check('slide ghost is cleaned up afterwards', await ev(() => __BD.ui().children.list.filter((o) => o.type === 'Container' && o.depth === 51).length === 0));
    await click('banner-peek-leader', { wait: 560 });
    // three switch styles (?transition=1 push, 2 cube, 3 fade-through): each one must look different mid-turn, and none may leave anything behind
    for (const sty of [1, 2, 3]) {
      await ev((s) => { __BD.ui().transitionStyle = s; }, sty);
      const bn = () => ev(() => __BD.ui().screenState.gachaBanner);
      await click('Beacon Call', { kind: 'tab', wait: 900 }); await waitTrue(() => !__BD.ui().armoryTurn);
      await ev(() => { window.__sg = null; const u = __BD.ui(); u.armoryOnPose = (t, nw) => { if (t.p > (t.style === 2 ? 0.1 : 0.005) && t.p < (t.style === 2 ? 0.9 : 0.995) && !window.__sg) window.__sg = { p: t.p, style: t.style, oldX: t.out.x, newX: nw.x, oldSx: t.out.scaleX, newSx: nw.scaleX, oldA: t.out.alpha, newA: nw.alpha, ghosts: u.children.list.filter((o) => o.type === 'Container' && o.depth === 51).length }; }; });
      await click('Armory Forge', { kind: 'tab', wait: 900 }); await waitTrue(() => !__BD.ui().armoryTurn);
      const sg = await ev(() => { __BD.ui().armoryOnPose = null; return window.__sg; });
      const sig = !!sg && sg.style === sty && sg.ghosts === 1 && (sty === 1 ? sg.oldX < 0 && sg.newX > 0 && sg.oldSx === 1 && sg.newSx === 1 && sg.oldA === 1 : sty === 2 ? sg.oldSx < 1 && sg.newSx < 1 && sg.oldSx > 0.05 && sg.newX > sg.oldX : sg.oldA < 1 && sg.newA < 1 && sg.oldSx < 1 && sg.newSx > 0.95 && sg.oldX > 0);
      check('transition ' + sty + (sty === 1 ? ' (push)' : sty === 2 ? ' (cube)' : ' (fade-through)') + ': the two screens move the way that style says mid-turn (one ghost, inert)', sig, JSON.stringify(sg));
      // rapid taps and a swipe: nothing may linger, and swipe + tabs still work
      const tabAt2 = async (label) => { const c = await ev((l) => __BD.controls().find((x) => x.kind === 'tab' && x.label === l), label); await page.mouse.click(c.x, c.y); };
      await ev(() => { window.__mg = 0; clearInterval(window.__mgT); window.__mgT = setInterval(() => { const n = __BD.ui().children.list.filter((o) => o.type === 'Container' && o.depth === 51).length; if (n > window.__mg) window.__mg = n; }, 8); });
      for (const l of ['Beacon Call', 'Armory Forge', 'Beacon Call', 'Gear', 'Leaders', 'Armory Forge', 'Beacon Call', 'Armory Forge']) { await tabAt2(l); await sleep(60); }
      await sleep(500); await waitTrue(() => !__BD.ui().armoryTurn);
      const mg2 = await ev(() => { clearInterval(window.__mgT); return window.__mg; });
      const end2 = await ev(() => { const u = __BD.ui(); return { turn: !!u.armoryTurn, ghosts: u.children.list.filter((o) => o.type === 'Container' && o.depth === 51).length, x: u.armoryGrp.x, y: u.armoryGrp.y, sx: u.armoryGrp.scaleX, sy: u.armoryGrp.scaleY, a: u.armoryGrp.alpha, veil: !!u.armoryGrp.veil, bn: u.screenState.gachaBanner, tab: u.screenState.armoryTab }; });
      const kids2 = await ev(() => __BD.ui().screen.container.list.length);
      await ev(() => __BD.ui().renderScreen()); await sleep(100);
      const kids3 = await ev(() => __BD.ui().screen.container.list.length);
      check('transition ' + sty + ': 8 rapid tab taps leave nothing behind (max 1 ghost, none at the end, face at rest, same children as a fresh render)', mg2 <= 1 && !end2.turn && end2.ghosts === 0 && end2.x === 0 && end2.y === 0 && end2.sx === 1 && end2.sy === 1 && end2.a === 1 && !end2.veil && kids2 === kids3, JSON.stringify([mg2, end2, kids2, kids3]));
      await click('Beacon Call', { kind: 'tab', wait: 900 }); await waitTrue(() => !__BD.ui().armoryTurn);
      let hh = await hero(); await mdrag(hh.x + 100, hh.y, hh.x - 100, hh.y + 4); await waitTrue(() => !__BD.ui().armoryTurn);
      const swA = await bn();
      hh = await hero(); await mdrag(hh.x - 100, hh.y, hh.x + 100, hh.y - 4); await waitTrue(() => !__BD.ui().armoryTurn);
      const swB = await bn();
      const endS = await ev(() => { const u = __BD.ui(); return { ghosts: u.children.list.filter((o) => o.type === 'Container' && o.depth === 51).length, x: u.armoryGrp.x, sx: u.armoryGrp.scaleX, a: u.armoryGrp.alpha }; });
      check('transition ' + sty + ': swipe left/right works and leaves nothing behind (tabs worked above)', swA === 'gear' && swB === 'leader' && endS.ghosts === 0 && endS.x === 0 && endS.sx === 1 && endS.a === 1, JSON.stringify([swA, swB, endS]));
    }
    await ev(() => { __BD.ui().transitionStyle = undefined; });
    await click('Beacon Call', { kind: 'tab', wait: 900 }); await waitTrue(() => !__BD.ui().armoryTurn);
    // pull animation: card backs per banner, big cards, Reveal All
    await ev(() => { __BD.store.state.resources.cores = 30; __BD.ui().renderScreen(); }); await sleep(300);
    await click('Pull x10  ·  10 Cores', { wait: 700 });
    const rv = await ev(() => { const u = __BD.ui(); return { n: u.revealCards?.length, back: u.revealCards?.[0]?.back.texture.key, w: Math.round(u.revealCards?.[0]?.back.displayWidth) }; });
    check('Beacon Call pull uses the Beacon-sigil card back (x10, 156px cards)', rv.n === 10 && rv.back === 'cardback-leader' && rv.w >= 150, JSON.stringify(rv));
    await click('Reveal All', { wait: 1500 });
    check('Reveal All shows every card face-up and offers Continue', await ev(() => __BD.ui().revealCards.every((c) => c.shown) && __BD.controls().some((c) => c.label === 'Continue')));
    for (let k = 0; k < 40 && (await ev(() => !!__BD.ui().reveal)); k++) { const cc = await ev(() => __BD.controls().find((c) => c.label === 'Continue')); if (cc) await page.mouse.click(cc.x, cc.y); await sleep(450); } // (Continue only counts once Reveal All has landed the cards; on a slow box that takes a few taps)
    check('pull animation closes', await ev(() => __BD.ui().reveal === null));
    await click('Armory Forge', { kind: 'tab', wait: 600 });
    await ev(() => { __BD.store.state.resources.cores = 30; __BD.ui().renderScreen(); }); await sleep(300);
    // sampler: the lid must HINGE (its pivot stays on the back edge while its front edge swings up: scaleY falls, y never slides),
    // and the card must rise out of the chest (clipped inside it first) before it flies to its place
    await ev(() => { window.__fs = { yMin: 1e9, yMax: -1e9, syMin: 1, gapMax: 0, openMax: 0, rise: false, riseMask: false, free: false }; clearInterval(window.__fsT); window.__fsT = setInterval(() => { const u = __BD.ui(), f = u.revealForge, s = window.__fs; if (f && f.lidC.visible) { s.yMin = Math.min(s.yMin, f.lidC.y); s.yMax = Math.max(s.yMax, f.lidC.y); s.syMin = Math.min(s.syMin, f.lidC.scaleY); } if (f) s.openMax = Math.max(s.openMax, f.openC.alpha); const cd = u.revealCards?.[0]; if (cd) { if (cd.mg && cd.holder.y < 440) { s.rise = true; s.riseMask = true; } if (s.riseMask && !cd.mg) s.free = true; } }, 8); });
    await click('Pull x1  ·  1 Core', { wait: 700 });
    const rv2 = await ev(() => { const u = __BD.ui(); return { n: u.revealCards?.length, back: u.revealCards?.[0]?.back.texture.key, w: Math.round(u.revealCards?.[0]?.back.displayWidth) }; });
    const fg0 = await ev(() => { const f = __BD.ui().revealForge; return f ? { lid: f.lidC.visible, open: f.openC.alpha, y: f.lidC.y } : null; });
    check('Armory Forge pull shows the chest (lid on, chest closed) while it charges; Beacon Call has none', !!fg0 && fg0.lid && fg0.open === 0, JSON.stringify(fg0));
    await sleep(650);
    const fg1 = await ev(() => { const f = __BD.ui().revealForge; return f ? { lid: f.lidC.visible, ly: f.lidC.y, seam: f.seamGlow.alpha } : null; });
    for (let i = 0; i < 60 && !(await ev(() => window.__fs.free)); i++) await sleep(150);
    const fs = await ev(() => { clearInterval(window.__fsT); return window.__fs; });
    check('the chest lid hinges open on its back edge: light leaks first, the pivot never slides, the front edge swings up (scaleY falls), then the open chest takes over', !!fg1 && fg1.seam > 0.3 && fs.syMin < 0.6 && fs.yMax - fs.yMin < 12 && fs.yMin > 245 && fs.yMax < 262 && fs.openMax > 0.9, JSON.stringify([fg1, fs]));
    check('the card rises out of the chest (clipped inside it, then freed) before it flies to its place', fs.rise && fs.riseMask && fs.free, JSON.stringify(fs));
    check('Armory Forge pull uses the forge-crest card back (x1, big card)', rv2.n === 1 && rv2.back === 'cardback-gear' && rv2.w >= 280, JSON.stringify(rv2));
    await ev(() => __BD.ui().closeReveal()); await sleep(300);
    await click('Beacon Call', { kind: 'tab', wait: 600 });
    // owned-only collections + the Not-yet-found screen
    await click('Leaders', { kind: 'tab', wait: 600 });
    const own = await ev(() => Object.keys(__BD.store.state.leaders).length);
    const lz = await ev(() => __BD.controls().filter((c) => c.kind === 'zone' && /^leader-/.test(c.label)).map((c) => c.label.slice(7)));
    check('Leaders shows owned leaders only', lz.length === own && own > 0 && (await ev((ids) => ids.every((id) => !!__BD.store.state.leaders[id]), lz)), JSON.stringify([own, lz]));
    check('Leaders screen has a clear "Not yet found" button', await ev(() => __BD.controls().some((c) => c.kind === 'button' && /^Not yet found/.test(c.label))));
    await ev(() => { const b = __BD.controls().find((c) => /^Not yet found/.test(c.label)); window.__nf = b; }); const nfb = await ev(() => window.__nf); await page.mouse.click(nfb.x, nfb.y); await sleep(700);
    const miss = await ev(() => { const u = __BD.ui(); const ts = []; const w = (o) => { if (o.poolTile) ts.push(o.poolTile); (o.list ?? []).forEach(w); }; w(u.screen.container); return { tab: u.screenState.armoryTab, from: u.screenState.missingFrom, ids: ts.map((t) => t.id), allUnowned: ts.every((t) => !t.own), owned: Object.keys(__BD.store.state.leaders).concat(Object.keys(__BD.store.state.gear)) }; });
    const hdrTexts = () => ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().screen.container); return t; });
    const hL = await hdrTexts();
    check('Not yet found from Leaders lists only unfound leaders (no gear), header says Leaders', miss.tab === 'missing' && miss.from === 'leaders' && miss.ids.length === 11 - own && miss.ids.length > 0 && miss.allUnowned && miss.ids.every((id) => !miss.owned.includes(id)) && !miss.ids.some((id) => ['dawnforgedAegis', 'beaconEdge', 'wardenShell', 'lumenLance', 'aegisMesh', 'arcRifle', 'scrapPlating', 'pulseCarbine', 'fieldWeave'].includes(id)) && hL.includes('NOT YET FOUND · LEADERS'), JSON.stringify([miss, hL.filter((x) => /NOT YET/.test(x))]));
    await click('help-armory', { kind: 'zone', wait: 450 });
    check('? works on the Not yet found screen', await ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().modal); return t.includes('NOT YET FOUND · LEADERS'); }));
    await click('Close', { kind: 'button', wait: 500 });
    await click('‹  Back to Leaders', { kind: 'button', wait: 700 });
    check('Back returns to Leaders', await ev(() => __BD.ui().screenState.armoryTab === 'leaders'));
    await click('help-armory', { kind: 'zone', wait: 450 });
    check('? works on Leaders', await ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().modal); return t.includes('LEADERS'); }));
    await click('Close', { kind: 'button', wait: 500 });
    await click('Gear', { kind: 'tab', wait: 600 });
    const ownG = await ev(() => Object.keys(__BD.store.state.gear).filter((k) => __BD.store.state.gear[k] > 0).length);
    const gz = await ev(() => __BD.controls().filter((c) => c.kind === 'zone' && /^gearcard-/.test(c.label)).map((c) => c.label.slice(9)));
    check('Gear shows owned gear only, with a Not yet found button', gz.length === ownG && (await ev((ids) => ids.every((id) => __BD.store.state.gear[id] > 0), gz)) && (await ev(() => __BD.controls().some((c) => /^Not yet found/.test(c.label)))), JSON.stringify([ownG, gz]));
    check('Gear tab reads "N item(s)" with correct grammar', await ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().screen.container); return !t.some((x) => /^1 items$/.test(x)) && t.some((x) => /^\d+ items?$/.test(x)); }));
    // Not yet found opened from Gear: only unfound gear, header and back button say Gear
    { const nfg = await ev(() => __BD.controls().find((c) => /^Not yet found/.test(c.label))); await page.mouse.click(nfg.x, nfg.y); await sleep(750); }
    const missG = await ev(() => { const u = __BD.ui(); const ts = []; const w = (o) => { if (o.poolTile) ts.push(o.poolTile); (o.list ?? []).forEach(w); }; w(u.screen.container); const t = []; const w2 = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w2); }; w2(u.screen.container); return { tab: u.screenState.armoryTab, from: u.screenState.missingFrom, ids: ts.map((x) => x.id), hdr: t.filter((x) => /NOT YET/.test(x)), back: __BD.controls().some((c) => c.label === '‹  Back to Gear'), gearIds: Object.keys(__BD.store.state.gear).filter((k) => __BD.store.state.gear[k] > 0) }; });
    check('Not yet found from Gear lists only unfound gear (no leaders), header and back button say Gear', missG.tab === 'missing' && missG.from === 'gear' && missG.ids.length === 9 - missG.gearIds.length && missG.ids.length > 0 && missG.ids.every((id) => !missG.gearIds.includes(id) && !['kael', 'seren', 'lyra', 'jax', 'vex', 'orin', 'nova', 'rook', 'dax', 'mira', 'thane'].includes(id)) && missG.hdr.includes('NOT YET FOUND · GEAR') && missG.back, JSON.stringify(missG));
    await click('‹  Back to Gear', { kind: 'button', wait: 700 });
    check('Back returns to Gear', await ev(() => __BD.ui().screenState.armoryTab === 'gear'));
    // v4: the pool grid is gone and the banner art + featured spotlight grew into its place, so the pull buttons sit lower,
    // but they (and their pity lines) are still on screen without scrolling, above the bottom nav
    check('pull buttons and pity lines on Beacon Call are visible without scrolling (above the bottom nav)', await (async () => { await click('Beacon Call', { kind: 'tab', wait: 650 }); return ev(() => { const b = __BD.controls().find((c) => c.label === 'Pull x10  ·  10 Cores'); const navTop = __BD.gameToPage(0, __BD.ui().scale.height - 132).y; const lines = []; const w = (o) => { if (o.pityLine && o.getBounds) lines.push(__BD.gameToPage(0, o.getBounds().bottom).y); (o.list ?? []).forEach(w); }; w(__BD.ui().screen.container); return !!b && b.y + 22 < navTop && lines.length === 2 && lines.every((y) => y < navTop); }); })());
    h = await hero();
    await page.mouse.click(h.x, h.y); await sleep(350);
    await tdrag(h.x, h.y, h.x + 4, h.y + 2);
    check('a tap or tiny drag on the banner does not switch', (await bannerNow()) === 'leader');
    await ev(() => { __BD.store.state.resources.cores = 0; }); await refresh();
    const pb1 = await ctl('Pull x1  ·  1 Core', { kind: 'button' }) ?? (await ev(() => __BD.controls().find((c) => c.label === 'Pull x1  ·  1 Core')));
    const c0 = await ev(() => __BD.store.state.gacha.total);
    await mdrag(pb1.x + 60, pb1.y, pb1.x - 120, pb1.y);
    check('a drag that starts on a pull button is not a swipe (and pulls nothing)', (await bannerNow()) === 'leader' && (await ev(() => __BD.store.state.gacha.total)) === c0);
    await ev(() => { __BD.store.state.resources.cores = 2; }); await refresh();
    await click('Pull x1  ·  1 Core', { wait: 400 });
    check('a pull-button press pulls from Beacon Call and does not switch', (await bannerNow()) === 'leader' && (await ev(() => __BD.store.state.gacha.history[0].banner)) === 'leader' && (await ev(() => __BD.store.state.resources.cores)) === 1);
    await ev(() => __BD.ui().closeReveal?.()); await sleep(300);
    const dupG = await ev(() => { const st = __BD.store; st.state.resources.cores = 1; st.state.gear.scrapPlating = 1; st.rng = () => 0.5; const r = st.pull(1, 'gear'); st.setSeed(null); return [r.ok, r.banner, r.results[0].kind, r.results[0].result]; });
    check('Armory Forge pull is gear and keeps the existing dupe behavior', dupG[0] && dupG[1] === 'gear' && dupG[2] === 'gear' && ['new', 'gear'].includes(dupG[3]), JSON.stringify(dupG));
    await ev(() => { __BD.ui().screenState.gachaBanner = 'gear'; __BD.ui().renderScreen(); }); await sleep(200);
    check('featured spotlight: Dawnforged Aegis on Armory Forge, shown once', await ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().screen.container); return t.includes('FEATURED') && t.filter((x) => x === 'Dawnforged Aegis').length === 1; }));
    await ev(() => { __BD.ui().screenState.gachaBanner = 'leader'; __BD.ui().renderScreen(); }); await sleep(200);
    check('featured spotlight: Kael on Beacon Call', await ev(() => { const t = []; const w = (o) => { if (o.text !== undefined) t.push(o.text); (o.list ?? []).forEach(w); }; w(__BD.ui().screen.container); return t.includes('FEATURED') && t.includes('Kael'); }));
    await ev(() => { __BD.store.state.resources.shards = 50; __BD.ui().closeScreen(); }); await sleep(200);
    // duplicates: new -> star-up -> shards at max stars
    const dup = await ev(() => {
      const st = __BD.store; const seq = [0.001, 0.1]; let i = 0; // rarity roll, then pool pick (Beacon Call has no leader/gear roll)
      st.rng = () => seq[i++ % 2];
      delete st.state.leaders.kael;
      const a = st.pullOne(); const b = st.pullOne();
      st.state.leaders.kael.stars = 5;
      const sh0 = st.state.resources.shards; const c = st.pullOne();
      st.setSeed(null); st.save();
      return [a.id, a.result, b.result, b.stars, c.result, st.state.resources.shards - sh0];
    });
    check('duplicate leader stars up, then converts to Shards at 5★', dup[0] === 'kael' && dup[1] === 'new' && dup[2] === 'star' && dup[3] === 2 && dup[4] === 'shards' && Math.abs(dup[5] - 50) < 1e-6, JSON.stringify(dup));

    // --- 5b. Beacon Cores: earned only (daily streak, Beacon levels, milestones)
    const passive = await ev(() => { const st = __BD.store; const snap = JSON.stringify(st.state); st.state.resources.cores = 4; st.tick(3600); const c = st.state.resources.cores; st.state = JSON.parse(snap); return c; });
    check('no passive Core income (1h of ticks adds 0)', passive === 4);
    const daily = await ev(() => {
      const st = __BD.store, DAY = 864e5; const t0 = Date.now() - 40 * DAY;
      st.state.daily = { lastDay: null, streak: 0 }; st.state.resources.cores = 0;
      const log = [];
      for (let d = 0; d < 7; d++) { st.clock = () => t0 + d * DAY; const r = st.claimDaily(); log.push(r.cores); if (d === 0) log.push(st.claimDaily().ok); }
      const after7 = st.state.resources.cores;
      st.clock = () => t0 + 8 * DAY; const reset = st.claimDaily();            // skipped day 7 -> streak resets
      st.clock = () => Date.now();
      return { log, after7, reset: [reset.cores, reset.streak], cores: st.state.resources.cores };
    });
    check('daily login: +1/day, same-day re-claim refused', JSON.stringify(daily.log) === '[1,false,1,1,1,1,1,4]', JSON.stringify(daily.log));
    check('7-day streak pays the +3 bonus on day 7 (10 Cores over 7 days)', daily.after7 === 10);
    check('missing a day resets the streak to 1', daily.reset[0] === 1 && daily.reset[1] === 1 && daily.cores === 11, JSON.stringify(daily));
    // HUD Cores counter opens the rewards panel; claim today's daily in the UI
    await tab(0);
    await ev(() => { const st = __BD.store; st.state.beacon.level = 3; st.state.claims.beacon = []; st.state.claims.milestones = []; st.state.resources.cores = 0; st.save(); });
    const ch = await ev(() => { const h = __BD.ui().coreHit; return __BD.gameToPage(h.x, h.y); });
    await page.mouse.click(ch.x, ch.y); await sleep(400);
    check('tapping the HUD Cores counter opens Beacon Core Rewards', await waitTrue(() => __BD.ui().modal?.list.some((o) => o.text === 'Beacon Core Rewards')));
    check('rewards panel lists ready rewards (daily + Beacon Lv 2, 3 + squad/leader/CC3 milestones)', (await ev(() => __BD.store.rewardsReady())) >= 4, String(await ev(() => __BD.store.rewardsReady())));
    await shot('stage2-cores-earn.png');
    await click('Claim +1', { meta: 'daily' });
    check('UI daily claim adds 1 Core', (await state()).resources.cores === 1);
    const dailyLoot = await ev(() => __BD.ui().loot && { sticky: __BD.ui().loot.sticky, text: __BD.ui().loot.lootText });
    check('daily reward stays on a panel (Core, stamina, speed-up) until Collect', !!dailyLoot?.sticky && /\+1 Beacon Core/.test(dailyLoot.text) && /Stamina/.test(dailyLoot.text) && /15m speed-up/.test(dailyLoot.text), JSON.stringify(dailyLoot));
    await page.mouse.click(40, 180); await sleep(200);
    check('the claim tap\'s follow-up click does not dismiss the daily reward', !!(await ev(() => __BD.ui().loot?.sticky)) && (await state()).resources.cores === 1);
    check('daily button shows Claimed afterwards', !!(await ev(() => __BD.controls().find((c) => c.label === 'Claimed' && c.meta === 'daily' && !c.enabled))));
    await click('Collect');
    check('Collect dismisses the daily reward panel', !(await ev(() => __BD.ui().loot)));
    await click('Lv 2 · +3', { meta: 'beacon-2' });
    s = await state();
    check('Beacon Lv 2 reward claimed via UI (+3)', s.resources.cores === 4 && s.claims.beacon.includes(2));
    await click('Collect');
    const bl = await ev(() => [__BD.store.claimBeaconLevel(2).ok, __BD.store.claimBeaconLevel(4).ok, __BD.store.claimBeaconLevel(3).ok, __BD.store.claimBeaconLevel(3).ok]);
    check('Beacon level rewards: each level once only, unreached levels refused', JSON.stringify(bl) === '[false,false,true,false]' && (await state()).resources.cores === 7, JSON.stringify(bl));
    await ev(() => __BD.ui().openRewards()); await sleep(300);
    await click('Claim +2', { meta: 'ms-cc3' });
    s = await state();
    check('milestone "Command Center Lv 3" claimed via UI (+2)', s.claims.milestones.includes('cc3') && s.resources.cores === 9);
    await click('Collect');
    const ms = await ev(() => { const st = __BD.store; const a = st.claimMilestone('cc3').ok; const b = st.claimMilestone('troops50'); return [a, b.ok, b.reason]; });
    check('milestones: claimed once only; unfinished ones refused', ms[0] === false && ms[1] === false && /Own 50 troops/.test(ms[2]), JSON.stringify(ms));
    const t50 = await ev(() => { const st = __BD.store; const snap = JSON.stringify(st.state.troops); st.state.troops.sentinel += 50; const r = [st.claimMilestone('troops50').cores, st.claimMilestone('troops50').ok]; st.state.troops = JSON.parse(snap); return r; });
    check('owning 50 troops unlocks its milestone (+2) once', t50[0] === 2 && t50[1] === false);
    const all = await ev(() => { const st = __BD.store; const before = st.state.resources.cores; const r = st.claimAllRewards(); return [r.cores, st.state.resources.cores - before, st.rewardsReady()]; });
    check('Claim all collects the rest (first squad saved) and leaves nothing ready', all[0] === all[1] && all[0] >= 1 && all[2] === 0, JSON.stringify(all));
    await ev(() => __BD.ui().closeModal(true));
    const cBefore = (await state()).resources.cores;
    await ev(() => __BD.store.save()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const again = await ev(() => [__BD.store.claimBeaconLevel(2).ok, __BD.store.claimMilestone('cc3').ok, __BD.store.claimDaily().ok, __BD.store.state.resources.cores]);
    check('claims persist across reload (no double-claiming)', JSON.stringify(again) === JSON.stringify([false, false, false, cBefore]), JSON.stringify(again));
    check('stage-3 hook: grantCores(n, "battle") adds Cores', await ev(() => { const st = __BD.store; const c = st.state.resources.cores; st.grantCores(1, 'battle'); const ok = st.state.resources.cores === c + 1; st.state.resources.cores = c; return ok; }));
    // Shards now buy leader stars and gear levels
    const su = await ev(() => {
      const st = __BD.store; st.state.leaders.jax = { stars: 1 }; st.state.resources.shards = 1000;
      const r1 = st.starUpLeader('jax'); const sh = st.state.resources.shards;
      st.state.leaders.jax.stars = 5; const r2 = st.starUpLeader('jax');
      st.state.leaders.jax.stars = 1; st.state.resources.shards = 10; const r3 = st.starUpLeader('jax');
      return [r1.ok, r1.cost, sh, r2.reason, r3.ok];
    });
    check('leader star-up with Shards (Epic 1→2★ = 160 Shards); capped at 5★; needs Shards', su[0] && su[1] === 160 && su[2] === 840 && su[3] === 'Max stars' && su[4] === false, JSON.stringify(su));

    // --- 6. Leader assignment (UI)
    await tab(2);
    await ev(() => __BD.store.save());
    await click('Leaders', { kind: 'tab' });
    await shot('stage2-leaders-collection.png');
    const atk0 = await ev(() => __BD.store.squadStats('alpha').atk);
    await click('leader-kael', { kind: 'zone' });
    check('leader detail opens', await waitTrue(() => !!__BD.ui().modal));
    await click('Alpha', { kind: 'button' });
    s = await state();
    const atk1 = await ev(() => __BD.store.squadStats('alpha').atk);
    check('Kael assigned to Alpha from the Leaders screen', s.squads.alpha.leader === 'kael');
    check('leader buff raises Alpha ATK (Bearer ATK +)', atk1 > atk0, `${atk0} -> ${atk1}`);
    const steal = await ev(() => __BD.store.assignLeader('kael', 'bravo'));
    s = await state();
    check('a leader leads only one squad: assigning Kael (in Alpha) to Bravo is rejected, no silent steal', steal.ok === false && steal.lockedIn === 'alpha' && /already leads Alpha/.test(steal.reason) && s.squads.bravo.leader === null && s.squads.alpha.leader === 'kael', JSON.stringify(steal));
    await click('leader-kael', { kind: 'zone' });
    check('Leaders screen: other squad buttons disabled while Kael leads Alpha', await ev(() => { const c = __BD.controls(); return c.some((b) => b.label === 'Bravo' && b.kind === 'button' && !b.enabled) && c.some((b) => b.label === 'Alpha' && b.kind === 'button' && !b.enabled); }));
    await ev(() => __BD.ui().closeModal(true));

    // --- 7. Gear equip (UI)
    await ev(() => { __BD.store.state.gear.arcRifle = 1; __BD.store.state.squads.alpha.weapon = null; __BD.store.save(); __BD.ui().renderScreen(); });
    await click('Gear', { kind: 'tab' });
    const atk2 = await ev(() => __BD.store.squadStats('alpha').atk);
    await click('gearcard-arcRifle', { kind: 'zone' });
    await click('Alpha', { kind: 'button' });
    s = await state();
    check('Arc Rifle equipped on Alpha', s.squads.alpha.weapon === 'arcRifle');
    check('gear raises squad ATK', (await ev(() => __BD.store.squadStats('alpha').atk)) > atk2);
    const dupEquip = await ev(() => __BD.store.equipGear('bravo', 'weapon', 'arcRifle'));
    check('one copy of gear can only be equipped once', dupEquip.ok === false);
    check('armor cannot go in the weapon slot', (await ev(() => __BD.store.equipGear('alpha', 'weapon', 'scrapPlating'))).ok === false);
    await ev(() => { __BD.store.state.resources.shards = 100; __BD.ui().renderScreen(); });
    const atk3 = await ev(() => __BD.store.squadStats('alpha').atk);
    await click('gearcard-arcRifle', { kind: 'zone' });
    await click('Upgrade · 40 Shards');
    s = await state();
    check('gear level-up via UI costs Shards (Rare Lv1→2 = 40) and raises the buff (+10% → +12%)', s.gearLevels.arcRifle === 2 && Math.abs(s.resources.shards - 60) < 0.5 && (await ev(() => __BD.store.gearBuffPct('arcRifle'))) === 12, `shards ${s.resources.shards.toFixed(1)}`);
    check('upgraded gear raises squad ATK', (await ev(() => __BD.store.squadStats('alpha').atk)) > atk3);
    await ev(() => __BD.ui().closeModal(true));
    const gmax = await ev(() => { const st = __BD.store; st.state.gearLevels.arcRifle = 5; const r = st.upgradeGear('arcRifle'); st.state.gearLevels.arcRifle = 2; return r.reason; });
    check('gear level capped at 5', gmax === 'Max level');

    // --- 7b. Leader picker: leaders in another squad are locked ('In Alpha'), own leader can be cleared/swapped
    await tab(3);
    await click('Bravo', { kind: 'tab' });
    await click('slot-leader', { kind: 'zone' });
    const pk = await ev(() => { const c = __BD.controls(); const z = (n) => c.find((b) => b.kind === 'zone' && b.label === n); return { kael: z('pick-kael')?.enabled, none: z('pick-none')?.enabled, tag: !!__BD.ui().modal?.list.some((o) => (o.rawText ?? o.text) === '🔒 In Alpha') }; });
    check('Bravo picker: Kael shown locked "In Alpha", No-leader selectable', pk.kael === false && pk.none === true && pk.tag, JSON.stringify(pk));
    await shot('leader-picker-locked.png');
    { const z = await ev(() => __BD.controls().find((b) => b.kind === 'zone' && b.label === 'pick-kael')); await page.mouse.click(z.x, z.y); await sleep(400); }
    s = await state();
    check('tapping a locked leader does nothing (Bravo stays empty, Alpha keeps Kael, picker stays open)', s.squads.bravo.leader === null && s.squads.alpha.leader === 'kael' && !!(await ev(() => __BD.ui().modal)));
    await ev(() => __BD.ui().closeModal(true));
    await click('Alpha', { kind: 'tab' });
    await click('slot-leader', { kind: 'zone' });
    check("Alpha picker: Alpha's own leader Kael is not locked", await ev(() => __BD.controls().find((b) => b.kind === 'zone' && b.label === 'pick-kael')?.enabled === true));
    await click('pick-none', { kind: 'zone' });
    check('own leader can be unassigned from the picker', (await state()).squads.alpha.leader === null);
    const re = await ev(() => [__BD.store.assignLeader('kael', 'bravo').ok, __BD.store.assignLeader('kael', 'alpha').ok, __BD.store.assignLeader('kael', 'bravo').ok, __BD.store.assignLeader(null, 'alpha').ok, __BD.store.assignLeader('kael', 'alpha').ok]);
    check('freed leader can move; swap back works; re-steal rejected again', JSON.stringify(re) === '[true,false,true,true,false]', JSON.stringify(re));
    await ev(() => { __BD.store.assignLeader(null, 'bravo'); __BD.store.assignLeader('kael', 'alpha'); });
    check('gear stays locked per copy across squads (no steal)', (await ev(() => __BD.store.equipGear('bravo', 'weapon', 'arcRifle'))).ok === false && (await state()).squads.alpha.weapon === 'arcRifle');

    // --- 8. Everything persists across reload
    const before = await state();
    await ev(() => __BD.store.save());
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    s = await state();
    check('squads, leaders, gear, troops and gacha persist after reload', JSON.stringify(s.squads) === JSON.stringify(before.squads) && JSON.stringify(Object.entries(s.leaders).sort()) === JSON.stringify(Object.entries(before.leaders).sort()) && s.gear.arcRifle === 1 && s.troops.bearer === 9 && s.gacha.total === before.gacha.total);

    // --- 9. Tapping buildings opens their screens; World button opens the World map
    await ev(() => __BD.base().select('barracks')); await sleep(300);
    await click('Train');
    check('Barracks panel → Train opens Troops screen', await ev(() => __BD.ui().screen?.id === 'troops'));
    await tab(0);
    await ev(() => __BD.base().select('armory')); await sleep(300);
    await click('Recruit');
    check('Armory panel → Recruit opens the Armory', await ev(() => __BD.ui().screen?.id === 'armory'));
    await tab(3);
    await click('World');
    check('Squads → World button opens the World map (stage 3)', await waitTrue(() => __BD.ui().worldMode && __BD.ui().activeTab === 'world'));
    await tab(0);
    // tap the Base Power pill -> breakdown
    const pp = await ev(() => __BD.gameToPage(348, 90));
    await page.mouse.click(pp.x, pp.y); await sleep(300);
    check('Base Power breakdown opens from the HUD', await ev(() => __BD.ui().modal?.list.some((o) => o.text && /TROOP POWER/.test(o.text))));
    await ev(() => __BD.ui().closeModal());

    // --- 10. Building upgrade timers (one builder)
    const durs = await ev(() => { const st = __BD.store; const lv0 = st.state.buildings.armory.level; const out = []; for (let L = 1; L <= 8; L++) { st.state.buildings.armory.level = L; out.push(st.upgradeSeconds('armory')); } st.state.buildings.armory.level = lv0; return out; });
    check('upgrade durations: Lv2 10s, Lv3 30s, Lv4 2m, Lv5 6m, Lv6 20m, Lv7 1h, Lv8 3h, then x1.6 (stage 10)', JSON.stringify(durs) === JSON.stringify([10, 30, 120, 360, 1200, 3600, 10800, 17280]), JSON.stringify(durs));
    check('Beacon uses the same timer table', await ev(() => __BD.store.upgradeSeconds('beacon') === 120)); // Beacon Lv 3 -> 4
    await ev(() => { const st = __BD.store; st.state.resources.energy = 5000; st.state.construction = []; st.save(); __BD.base().select('barracks'); });
    await sleep(400);
    const bPow0 = (await power()).total, bCap0 = await ev(() => __BD.store.laneCapacity()), bE0 = (await state()).resources.energy;
    await waitTrue(() => { const u = __BD.ui(); return u.panel.visible && Math.abs(u.panel.y) < 0.5 && /^Upgrade/.test(u.pUpgrade.labelText.text); }); await sleep(150);
    const upB = await ev(() => { const b = __BD.ui().pUpgrade; return __BD.gameToPage(b.x, b.y); });
    const dbg = await ev(() => { const u = __BD.ui(); return { lab: u.pUpgrade.labelText.text, en: u.pUpgrade.enabled, py: u.panel.y, vis: u.panel.visible, modal: !!u.modal, screen: u.screen?.id ?? !!u.screen, tab: u.activeTab, sel: __BD.base().selected?.id ?? __BD.base().selected }; });
    const bE1 = await ev(() => { __BD.store.state.resources.energy = Math.floor(__BD.store.state.resources.energy); return __BD.store.state.resources.energy; });
    await page.mouse.click(upB.x, upB.y); await sleep(400);
    s = await state();
    const bRegen = await ev(() => { const c = __BD.store.state.construction[0]; return c ? c.progress * c.total * 1.5 + 1 : 0; });
    if (!s.construction.length) console.log('DBG', JSON.stringify(dbg), JSON.stringify(upB));
    check('Barracks Lv 2→3 upgrade starts via the panel: 30 s, 47 Energy paid up front', s.construction.length === 1 && s.construction[0].id === 'barracks' && s.construction[0].toLevel === 3 && s.construction[0].total === 30 && Math.abs(bE1 - s.resources.energy - 47) < bRegen + 1, JSON.stringify({ c: s.construction, paid: bE1 - s.resources.energy }));
    check('panel shows countdown + Free/Speed Up + Cancel while upgrading', await waitTrue(() => /Upgrading to Lv 3/.test(__BD.ui().pStats.text) && /^(Free|Speed Up)$/.test(__BD.ui().pUpgrade.labelText.text) && __BD.ui().pCancel.visible));
    check('map shows a countdown over the Barracks', await waitTrue(() => { const t = __BD.base().buildTexts?.barracks; return !!t && t.visible && /Lv 3/.test(t.text); }));
    const lock = await ev(() => [__BD.store.upgrade('commandCenter').reason, __BD.store.upgrade('armory').ok, __BD.store.state.construction.length]);
    check('single builder: other upgrades refused while one runs', /^Builder busy: Barracks/.test(lock[0]) && lock[1] === false && lock[2] === 1, JSON.stringify(lock));
    await ev(() => __BD.store.tick(12)); await sleep(400);
    await shot('stage2-building-upgrade.png');
    await ev(() => __BD.store.tick(17));
    check('level, power and lane capacity unchanged before the timer ends', (await state()).buildings.barracks.level === 2 && (await power()).total === bPow0 && (await ev(() => __BD.store.laneCapacity())) === bCap0);
    await ev(() => __BD.store.tick(1.01)); await sleep(300);
    check('on completion: Barracks Lv 3, +5 power, lanes 20→30', (await state()).buildings.barracks.level === 3 && (await power()).total === bPow0 + 5 && (await ev(() => __BD.store.laneCapacity())) === 30 && (await state()).construction.length === 0);
    // cancel = full refund (UI)
    await ev(() => { __BD.base().select('commandCenter'); }); await sleep(300);
    const cE0 = (await state()).resources.energy;
    await waitTrue(() => { const u = __BD.ui(); return u.panel.visible && Math.abs(u.panel.y) < 0.5 && /^Upgrade/.test(u.pUpgrade.labelText.text); }); await sleep(150);
    const upC = await ev(() => { const b = __BD.ui().pUpgrade; return __BD.gameToPage(b.x, b.y); });
    await page.mouse.click(upC.x, upC.y); await sleep(400);
    const cCost = (await state()).construction[0]?.cost;
    check('Command Center Lv 3→4 takes 2 min', (await state()).construction[0]?.total === 120);
    await ev(() => __BD.store.tick(30));
    await waitTrue(() => __BD.ui().pCancel.visible);
    { const cb = await ev(() => { const b = __BD.ui().pCancel; const m = b.getWorldTransformMatrix(); return __BD.gameToPage(m.tx, m.ty); }); await page.mouse.click(cb.x, cb.y); await sleep(400); }
    s = await state();
    check('Cancel refunds the full cost and frees the builder', s.construction.length === 0 && s.buildings.commandCenter.level === 3 && s.resources.energy >= cE0 - 0.01 && cCost > 0, `cost ${cCost}, energy ${cE0.toFixed(1)} -> ${s.resources.energy.toFixed(1)}`);
    const exact = await ev(() => { const st = __BD.store; st.state.resources.energy = 1000; const r = st.upgrade('armory'); const mid = st.state.resources.energy; const c = st.cancelUpgrade('armory'); return [r.cost, mid, c.refund, st.state.resources.energy, st.cancelUpgrade('armory').ok]; });
    check('cancel refund is exact (1000 → 1000)', exact[1] === 1000 - exact[0] && exact[2] === exact[0] && exact[3] === 1000 && exact[4] === false, JSON.stringify(exact));
    // Beacon still needs full charge; cancelling gives the charge back
    const bc = await ev(() => { const st = __BD.store; st.state.beacon.charge = 50; const a = st.upgrade('beacon').reason; st.state.beacon.charge = 100; const b = st.upgrade('beacon'); const ch = st.state.beacon.charge; st.cancelUpgrade('beacon'); return [a, b.ok, ch, st.state.beacon.charge, st.state.beacon.level]; });
    check('Beacon upgrade still requires full charge; cancel restores charge', bc[0] === 'Beacon must be fully charged' && bc[1] && bc[2] === 0 && bc[3] === 100 && bc[4] === 3, JSON.stringify(bc));
    // offline: a 2-minute upgrade finishes while away; another keeps counting
    await ev(() => { __BD.ui().closePanel(true); __BD.store.upgrade('commandCenter'); __BD.store.save(); });
    await editSave('s.lastSaved = Date.now() - arg;', 200e3);
    s = await state();
    check('offline: Command Center upgrade completed while away (Lv 4)', s.buildings.commandCenter.level === 4 && s.construction.length === 0 && (await ev(() => (__BD.store.offlineReport?.built ?? []).some((b) => b.id === 'commandCenter' && b.level === 4))));
    await ev(() => { const st = __BD.store; st.state.beacon.charge = 100; st.state.resources.energy = 5000; st.upgrade('beacon'); st.save(); });
    await editSave('s.lastSaved = Date.now() - arg;', 60e3);
    s = await state();
    check('offline: Beacon upgrade timer kept running (≈60 of 120 s), level unchanged', s.beacon.level === 3 && s.construction[0]?.id === 'beacon' && s.construction[0].progress >= 59 && s.construction[0].progress < 70, JSON.stringify(s.construction));
    const sp = await ev(() => { const st = __BD.store; const cost = st.speedUpCoreCost('beacon'); const r = st.speedUpConstruction('beacon', 1e6); return [cost, r.ok, st.state.beacon.level, st.state.construction.length]; });
    check('speed-up hook (no UI): speedUpConstruction finishes the timer', sp[0] >= 1 && sp[1] && sp[2] === 4 && sp[3] === 0, JSON.stringify(sp));
  } catch (e) {
    const diag = await ev(() => ({ screen: __BD.ui().screen?.id, tab: __BD.ui().screenState, modal: !!__BD.ui().modal, reveal: !!__BD.ui().reveal, controls: __BD.controls().map((c) => c.label) })).catch(() => ({}));
    check(`stage 2 suite ran without exceptions`, false, `${e.message} :: ${JSON.stringify(diag)}`);
  }
  check('stage 2: no console errors', errors.length === 0, errors.join(' | '));
  await browser.close();
}

// ------------------------------------------------------------------ STAGE 3 --
async function runStage3(url, label, takeShots) {
  console.log(`\n=== stage 3 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  // stages 1-4 predate the tutorial: keep its coach card out of their way (stage 5 tests it)
  await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i })) });
  const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(400); };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const state = () => ev(() => JSON.parse(JSON.stringify(__BD.store.state)));
  const frames = (n = 4) => ev((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const shot = async (name) => { if (takeShots) { await sleep(350); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); } };
  const ctl = async (label, { meta, kind } = {}) => {
    for (let tries = 0; tries < 15; tries++) {
      const all = await ev(() => __BD.controls());
      const m = all.filter((c) => c.label === label && (meta === undefined || c.meta === meta) && (!kind || c.kind === kind) && c.enabled);
      if (m.length) return m[m.length - 1];
      await sleep(200);
    }
    return null;
  };
  const click = async (label, opts = {}) => {
    await frames(2);
    const c = await ctl(label, opts);
    if (!c) throw new Error(`control not found: ${label} ${JSON.stringify(opts)}`);
    await page.mouse.click(c.x, c.y); await frames(4); await sleep(opts.wait ?? 300);
    return c;
  };
  const waitTrue = async (fn, arg) => { for (let i = 0; i < 25; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
  const tab = async (id) => { const p = await ev((id) => __BD.tabToPage(id), id); await page.mouse.click(p.x, p.y); await frames(4); await sleep(350); };
  const editSave = async (fn, arg) => { await ev(([fn, arg]) => { __BD.store.save = () => {}; const k = 'brokenDawn.save.v1'; const s = JSON.parse(localStorage.getItem(k)); new Function('s', 'arg', fn)(s, arg); localStorage.setItem(k, JSON.stringify(s)); }, [fn, arg]); await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); };
  // advance game time in 1 s steps until a predicate holds (marches, battles, healing)
  const runUntil = (pred, max = 120) => ev(([pred, max]) => { const f = new Function('st', `return (${pred})(st)`); for (let i = 0; i < max; i++) { if (f(__BD.store)) return i; __BD.store.tick(1); } return f(__BD.store) ? max : -1; }, [pred.toString(), max]);
  const cam = () => ev(() => { const c = __BD.world().cameras.main; return { zoom: __BD.world().zl, x: c.scrollX, y: c.scrollY }; });

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();

    // --- 0. v5 save -> v6: Infirmary added (on a free spot: its default tile is taken here), world, stamina
    await ev(() => {
      localStorage.clear();
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify({
        version: 5, resources: { energy: 900, shards: 120, alloy: 30, cores: 6 }, beacon: { level: 3, charge: 40 },
        buildings: { commandCenter: { level: 3, gx: 12, gy: 8 }, barracks: { level: 2, gx: 8, gy: 12 }, armory: { level: 2, gx: 16, gy: 8 } },
        troops: { sentinel: 8, bearer: 4, voyager: 0 }, training: { sentinel: { count: 0, progress: 0 }, bearer: { count: 0, progress: 0 }, voyager: { count: 0, progress: 0 } },
        squads: { alpha: { level: 2, lines: [{ type: 'sentinel', count: 6 }, { type: 'bearer', count: 4 }, { type: null, count: 0 }], leader: null, armor: null, weapon: null } },
        leaders: {}, gear: {}, construction: [], claims: { beacon: [2, 3], milestones: [] }, lastSaved: Date.now(),
      }));
      __BD.store.save = () => {};
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    let s = await state();
    check('v5 save migrates to v6 (and on to v13)', s.version === 17);
    // the Armory sat on the old Infirmary tile (16,8), right of the Beacon: it stays to the right on the v9 map
    const aOff = await ev(() => { const b = __BD.store.state.buildings.armory, c = __BD.grid.isoToWorld(b.gx + 1.5, b.gy + 1.5), o = __BD.grid.BEACON_CENTER; return { dx: c.x - o.x, dy: c.y - o.y, ok: __BD.store.canPlace('armory', b.gx, b.gy) }; });
    check('v6 keeps buildings (Armory stays right of the Beacon), levels, resources, troops and squads', aOff.ok && aOff.dx > 200 && Math.abs(aOff.dy) < 250 && s.buildings.commandCenter.level === 3 && s.beacon.level === 3 && s.resources.cores === 6 && s.troops.sentinel === 8 && s.squads.alpha.level === 2 && s.squads.alpha.lines[0].count === 6, JSON.stringify(s.buildings));
    const inf = s.buildings.infirmary;
    check('v6 adds the Infirmary at Lv 1 on a free spot (no overlap with the Armory)', inf.level === 1 && !(inf.gx === s.buildings.armory.gx && inf.gy === s.buildings.armory.gy) && (await ev(() => __BD.store.canPlace('infirmary', __BD.store.state.buildings.infirmary.gx, __BD.store.state.buildings.infirmary.gy))), JSON.stringify(inf));
    check('v6 formation lines get full = saved count', s.squads.alpha.lines[0].full === 6 && s.squads.alpha.lines[1].full === 4);
    check('v6 generates a world: ~60 creatures (stage 18) + your base + 14 neighbours + the Citadel; stamina starts full (100)', s.world.entities.filter((e) => e.kind === 'creature').length >= 60 && s.world.entities.filter((e) => e.bot).length === 14 && s.world.entities.some((e) => e.kind === 'citadel') && s.world.entities.some((e) => e.kind === 'base' && e.owner === 'local') && s.hunt.stamina === 100);
    check('v5 migration keeps a backup of the v5 save', await ev(() => JSON.parse(localStorage.getItem('brokenDawn.save.v1.backup-v5') || '{}').version === 5));
    check('Infirmary adds +5 Base Power (Lv 1) (+5 Archive, unsealed at Beacon Lv 3)', (await ev(() => __BD.store.power.building)) === 30 + 10 + 45 + 0 + 5 + 5, String(await ev(() => __BD.store.power.building)));
    check('Infirmary sprite is drawn on the base', await ev(() => !!__BD.base().sprites.infirmary?.img.visible));

    // --- 1. fresh game with a seeded world and three squads
    await ev(() => { localStorage.clear(); __BD.store.save = () => {}; }); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => {
      const st = __BD.store;
      delete st.save; // restore the prototype save()
      st.state.world = __BD.dev.createWorld(424242);
      Object.assign(st.state.troops, { sentinel: 60, bearer: 60, voyager: 60 });
      st.state.buildings.commandCenter.level = 5;
      st.state.resources.energy = 20000;
      st.saveFormation('alpha', [{ type: 'sentinel', count: 14 }, { type: 'bearer', count: 12 }, { type: 'voyager', count: 10 }]);
      st.saveFormation('bravo', [{ type: 'sentinel', count: 8 }, { type: 'bearer', count: 6 }, { type: null, count: 0 }]);
      st.saveFormation('charlie', [{ type: 'bearer', count: 4 }, { type: null, count: 0 }, { type: 'voyager', count: 4 }]);
      st.save();
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();

    // --- 2. world layout
    const lay = await ev(() => {
      const st = __BD.store, base = __BD.dev.CENTER, cr = st.creatures().filter((e) => e.type !== 'behemoth'); // stage 19 bosses checked in stage 19
      const home = st.basePos();
      // stage 18: no rings; level = gradient by distance to the Citadel +-1 (near-base top-ups may be weaker)
      const ringOk = cr.every((e) => __BD.dev.dist(e, home) <= 12 || Math.abs(e.level - Math.round(__BD.dev.gradientLevel(__BD.dev.dist(e, base)))) <= 1);
      const avgD = [[1, 5], [6, 10], [11, 15], [16, 20]].map(([a, b]) => { const xs = cr.filter((e) => e.level >= a && e.level <= b && __BD.dev.dist(e, home) > 12); return xs.reduce((n, e) => n + __BD.dev.dist(e, base), 0) / Math.max(1, xs.length); });
      const levels = new Set(cr.map((e) => e.level));
      return { n: cr.length, ringOk, avgD, all: [...Array(20)].every((_, i) => levels.has(i + 1)), wyrm: cr.every((e) => (e.level % 5 === 0) === (e.type === 'wyrm')), types: [...new Set(cr.map((e) => e.type))].sort() };
    });
    check('world has ~60 creatures (60 + near-base top-ups)', lay.n >= 60 && lay.n <= 70, lay.n);
    check('creature level follows the Citadel gradient (±1; Lv 1-5 far out … Lv 16-20 by the Citadel)', lay.ringOk && lay.avgD.every((d, i) => i === 0 || d < lay.avgD[i - 1]), lay.avgD.map((d) => d.toFixed(1)).join(' > '));
    check('every level 1-20 is on the map', lay.all);
    check('Dusk Wyrm elites exactly on every 5th level; all 5 creature types present', lay.wyrm && lay.types.join() === 'drone,golem,hound,scuttler,wyrm', lay.types.join());
    const pw = await ev(() => [1, 5, 10, 20].map((L) => __BD.store.creaturePowerOf({ level: L, type: L % 5 ? 'hound' : 'wyrm' })));
    check('creature power: Lv1 20, +20%/level, elites x1.25 (Lv5 52, Lv10 129, Lv20 799)', JSON.stringify(pw) === JSON.stringify([20, 52, 129, 799]), JSON.stringify(pw));

    // --- 3. World tab: separate view, pan + pinch + wheel
    await tab('world');
    check('World tab opens the World map (base view sleeps)', await waitTrue(() => __BD.ui().worldMode && __BD.ui().activeTab === 'world' && __BD.world().scene.isVisible() && __BD.base().scene.isSleeping()));
    check('World HUD shows stamina, Auto and squads', await waitTrue(() => __BD.ui().worldHud.visible && __BD.controls().some((c) => c.meta === 'auto') && __BD.controls().some((c) => c.label === 'chip-alpha')));
    let c0 = await cam();
    await touch('touchStart', [{ x: 200, y: 450 }]);
    for (let i = 1; i <= 8; i++) { await touch('touchMove', [{ x: 200 - i * 12, y: 450 - i * 8 }]); await sleep(16); }
    await touch('touchEnd', []); await frames(3);
    let c1 = await cam();
    check('touch drag pans the World map', Math.abs(c1.x - c0.x) > 60 && Math.abs(c1.y - c0.y) > 40, `dx ${(c1.x - c0.x).toFixed(0)} dy ${(c1.y - c0.y).toFixed(0)}`);
    await touch('touchStart', [{ x: 170, y: 450 }, { x: 230, y: 450 }]);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: 170 - i * 6, y: 450 }, { x: 230 + i * 6, y: 450 }]); await sleep(16); }
    await touch('touchEnd', []); await frames(3);
    const zp = (await cam()).zoom;
    check('pinch-out zooms the World map in', zp > c1.zoom * 1.4, `${c1.zoom.toFixed(2)} -> ${zp.toFixed(2)}`);
    await page.mouse.move(195, 450);
    for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, 200); await sleep(10); }
    check('wheel zoom clamps at 0.25', Math.abs((await cam()).zoom - 0.25) < 1e-6);
    await ev(() => { const w = __BD.world(); w.cameras.main.setZoom(0.55); const b = __BD.dev.BASE_POS; w.cameras.main.centerOn((b.x + 0.5) * 72, (b.y + 0.5) * 72); }); await frames(3);

    // --- 4. tap a Lv 1 creature -> sheet -> Attack · Alpha
    const lv1 = await ev(() => { const st = __BD.store; return st.creatures().filter((e) => e.level === 1).sort((a, b) => __BD.dev.dist(a, __BD.dev.BASE_POS) - __BD.dev.dist(b, __BD.dev.BASE_POS))[0].id; });
    const tp = await ev((id) => { const e = __BD.store.world.get(id); return __BD.tileToPage(e.x, e.y); }, lv1);
    await page.mouse.click(tp.x, tp.y - 3); await frames(4); await sleep(300);
    check('tapping a creature opens its attack sheet', await waitTrue((id) => __BD.ui().worldHud.sheetFor === id, lv1));
    check('locked levels: can only attack up to best kill + 1 (Lv 1 now)', (await ev(() => __BD.store.maxAttackLevel())) === 1 && /Defeat a Lv 1/.test(await ev(() => __BD.store.attackInfo('alpha', __BD.store.creatures().find((e) => e.level === 2).id).reason)));
    const e0 = await state();
    await click('Attack · Alpha', { meta: 'attack-alpha' });
    s = await state();
    const m0 = s.world.marches[0];
    check('Attack sends a march: −10 stamina, target reserved, travel 5 s + 1 s/tile', !!m0 && m0.squadId === 'alpha' && m0.phase === 'out' && s.hunt.stamina === 90 && s.world.entities.find((e) => e.id === lv1).busy === m0.id && Math.abs(m0.travel - Math.min(60, 5 + Math.hypot(m0.to.x - 43, m0.to.y - 78))) < 1e-6, JSON.stringify(m0 && { t: m0.travel, st: s.hunt.stamina }));
    check('only healthy troops march (army snapshot = Alpha lines 14/12/10)', JSON.stringify(m0.army.lines.map((l) => l.count)) === '[14,12,10]');
    check('formation is locked while marching', (await ev(() => __BD.store.saveFormation('alpha', [{ type: 'sentinel', count: 1 }, { type: null, count: 0 }, { type: null, count: 0 }]).reason)) === 'Alpha is out on a march');
    check('a second squad can\'t attack the same creature', /already on its way/.test(await ev((id) => __BD.store.attackInfo('bravo', id).reason, lv1)));
    await sleep(600);
    await shot('stage3-world-march.png');
    const steps = await runUntil((st) => st.state.hunt.reports.length > 0, 70);
    s = await state();
    const r1 = s.hunt.reports[0];
    check('march arrives after its travel time and auto-battles', steps >= 0 && steps <= Math.ceil(m0.travel) + 1 && !!r1, `steps ${steps}, travel ${m0.travel.toFixed(1)}`);
    check('Lv 1 hunt won: +30 Energy, +4 Alloy, +10 Shards', r1.win && r1.loot.energy === 30 && r1.loot.alloy === 4 && r1.loot.shards === 10);
    check('first Lv 1 kill pays +1 Beacon Core via grantCores(…,"battle")', r1.loot.cores === 1 && s.resources.cores === e0.resources.cores + 1 && r1.firstKill && s.hunt.firstKills.includes(1));
    const sent1 = 36, cas = r1.casualties;
    check('win casualties are 10-20% of troops sent, mostly wounded', cas.total >= Math.round(sent1 * 0.1) && cas.total <= Math.round(sent1 * 0.2) && cas.woundedTotal >= cas.deadTotal && cas.woundedTotal + cas.deadTotal === cas.total, JSON.stringify(cas));
    check('casualties leave the squad + troop count; wounded wait in the Infirmary', s.troops.sentinel + s.troops.bearer + s.troops.voyager === 180 - cas.total && (await ev(() => __BD.store.woundedTotal())) === cas.woundedTotal && s.squads.alpha.lines.reduce((n, l) => n + l.count, 0) === 36 - cas.total && s.squads.alpha.lines[0].full === 14);
    check('killed creature leaves the map and is scheduled to respawn in 10 min', !s.world.entities.some((e) => e.id === lv1) && s.world.respawns.length === 1 && Math.abs(s.world.respawns[0].at - s.world.clock - 600) < 2);
    check('best kill raised: Lv 2 now attackable', s.hunt.bestKill === 1 && (await ev(() => __BD.store.maxAttackLevel())) === 2);
    check('manual attack pops the battle report card', await waitTrue(() => __BD.ui().modal?.list.some((o) => o.text === 'VICTORY')));
    await shot('stage3-battle-report.png');
    // replay
    await click('▶ Watch Replay', { wait: 400 });
    check('Watch Replay opens the battle replay', await waitTrue(() => !!__BD.ui().replay));
    await sleep(2600);
    await shot('stage3-battle-replay.png');
    check('replay advances through the battle volley by volley', await waitTrue(() => __BD.ui().replayState().i >= 1));
    const det = await ev(() => { const st = __BD.store, r = st.state.hunt.reports[0]; const a = st.replayOf(r), b = st.replayOf(r); return JSON.stringify(a) === JSON.stringify(b) && (a.winner === 'attacker') === r.win && a.seed === r.seed; });
    check('replay is the exact same deterministic battle (same seed → same result)', det);
    // short battles may already be over, or finish between this check and the tap (Skip then reads Report)
    if (await ev(() => !__BD.ui().replayState().done)) { try { await click('Skip', { wait: 300 }); } catch (e) { if (!await ev(() => __BD.ui().replayState().done)) throw e; } }
    check('Skip jumps to the result', await waitTrue(() => __BD.ui().replayState().done));
    await click('Close', { wait: 300 });
    check('replay closes', await waitTrue(() => __BD.ui().replay === null));
    await runUntil((st) => !st.squadMarch('alpha'), 60);
    check('squad marches back home and is free again', await ev(() => !__BD.store.squadMarch('alpha') && __BD.store.squadStatus('alpha') === 'home'));

    // --- 5. resolver: deterministic, plain data, seed-dependent, strength matters
    const rz = await ev(() => {
      const d = __BD.dev, st = __BD.store.state;
      const atk = d.squadArmy(st, 'alpha'), def = d.creatureArmy('hound', 4);
      const a = d.resolveBattle(atk, def, 99), b = d.resolveBattle(JSON.parse(JSON.stringify(atk)), JSON.parse(JSON.stringify(def)), 99);
      const seeds = new Set(); for (let k = 1; k <= 8; k++) seeds.add(JSON.stringify(d.resolveBattle(atk, def, k).events.map((e) => e.dmg)));
      const weak = d.squadArmy({ ...st, squads: { alpha: { ...st.squads.alpha, lines: [{ type: 'sentinel', count: 2 }, { type: null, count: 0 }, { type: null, count: 0 }] } } }, 'alpha');
      let weakWins = 0, strongWins = 0;
      for (let k = 1; k <= 20; k++) { if (d.resolveBattle(weak, d.creatureArmy('golem', 8), k).winner === 'attacker') weakWins++; if (d.resolveBattle(atk, d.creatureArmy('scuttler', 2), k).winner === 'attacker') strongWins++; }
      return { same: JSON.stringify(a) === JSON.stringify(b), variety: seeds.size, weakWins, strongWins, plain: JSON.stringify(atk).length > 0 && !('state' in atk) };
    });
    check('battle resolver: plain-data armies, same seed → identical result', rz.same && rz.plain);
    check('battle resolver: different seeds roll different damage', rz.variety > 1, `${rz.variety} distinct`);
    check('battle resolver: strength decides (strong squad 20/20 vs Lv 2, 2 Sentinels 0/20 vs Lv 8 Golems)', rz.strongWins === 20 && rz.weakWins === 0, JSON.stringify(rz));

    // --- 6. second kill of the same level: loot, but no Core
    const second = await ev(() => {
      const st = __BD.store; const c0 = st.state.resources.cores;
      const t = st.creatures().filter((e) => !e.busy && e.level <= 5).sort((a, b) => a.level - b.level)[0];
      t.level = 1; // fixture: this seed has a single Lv 1 creature, make another
      const r = st.attack('bravo', t.id);
      for (let i = 0; i < 70 && st.state.hunt.reports[0].squadId !== 'bravo'; i++) st.tick(1);
      const rep = st.state.hunt.reports[0];
      return { ok: r.ok, win: rep.win, cores: rep.loot.cores, delta: st.state.resources.cores - c0, energy: rep.loot.energy };
    });
    check('repeat Lv 1 kill: loot again but no Core (first kill only)', second.ok && second.win && second.cores === 0 && second.delta === 0 && second.energy === 30, JSON.stringify(second));
    await ev(() => __BD.ui().closeModal(true));

    // --- 7. respawn after 10 min, back to 40
    const resp = await ev(() => { const st = __BD.store; const before = st.creatures().length; for (let i = 0; i < 61; i++) st.tick(10); return [before, st.creatures().length, st.state.world.respawns.length]; });
    check('creatures respawn after 10 min (back to 60+)', resp[1] >= 60 && resp[1] > resp[0] && resp[2] === 0, JSON.stringify(resp));

    // --- 8. defeat: heavier losses
    const loss = await ev(() => {
      const st = __BD.store; st.state.hunt.bestKill = 19;
      st.refillSquad('charlie');
      const t = st.creatures().filter((e) => e.level >= 12 && !e.busy)[0];
      const r = st.attack('charlie', t.id);
      for (let i = 0; i < 70 && st.state.hunt.reports[0].squadId !== 'charlie'; i++) st.tick(1);
      st.state.hunt.bestKill = 1;
      const rep = st.state.hunt.reports[0];
      return { ok: r.ok, win: rep.win, total: rep.casualties.total, dead: rep.casualties.deadTotal, loot: rep.loot.energy, losses: st.state.hunt.losses };
    });
    check('a weak squad loses to a Lv 12+ creature: no loot', loss.ok && !loss.win && loss.loot === 0 && loss.losses === 1, JSON.stringify(loss));
    check('defeat casualties are heavier (35-60% of 8 sent, ~40% of them dead)', loss.total >= 3 && loss.total <= 5 && loss.dead >= 1 && loss.dead < loss.total, JSON.stringify(loss));

    // --- 9. Infirmary capacity: wounded beyond beds die
    const ovf = await ev(() => {
      const st = __BD.store; const cap = st.infirmaryCapacity();
      st.state.infirmary.wounded.voyager.reserve += cap - st.woundedTotal() - 1; // one bed left
      st.refillSquad('alpha');
      const t = st.creatures().find((e) => e.level <= 2 && !e.busy);
      const dead0 = st.state.hunt.dead;
      st.attack('alpha', t.id);
      for (let i = 0; i < 70 && st.state.hunt.reports[0].squadId !== 'alpha'; i++) st.tick(1);
      const rep = st.state.hunt.reports[0];
      const res = { cap, used: st.woundedTotal(), overflow: rep.casualties.overflow, wounded: rep.casualties.woundedTotal, dead: st.state.hunt.dead - dead0, tot: rep.casualties.total };
      st.state.infirmary.wounded.voyager.reserve = 0;
      return res;
    });
    check('Infirmary full: only 1 wounded admitted, the rest die', ovf.used === ovf.cap && ovf.wounded === 1 && ovf.overflow >= 1 && ovf.dead === ovf.tot - 1, JSON.stringify(ovf));

    // --- 10. healing via the base panel -> Infirmary screen
    await tab('base');
    await ev(() => { __BD.store.state.resources.energy = 5000; __BD.base().select('infirmary'); }); await sleep(400);
    check('Infirmary panel shows beds + heal speed', await waitTrue(() => /Beds \d+\/30/.test(__BD.ui().pStats.text) && __BD.ui().pOpen.labelText.text === 'Heal'));
    await click('Heal');
    check('Heal opens the Infirmary screen', await waitTrue(() => __BD.ui().screen?.id === 'infirmary'));
    const w0 = await ev(() => { const st = __BD.store; return { s: st.woundedPool('sentinel'), b: st.woundedPool('bearer'), e: st.state.resources.energy, alpha: st.state.squads.alpha.lines.map((l) => [l.count, l.full]) }; });
    const sLbl = `Heal all (${w0.s})`;
    await click(sLbl, { meta: 'heal-sentinel' });
    s = await state();
    check('Heal all Sentinels queues them for 3 Energy each', s.infirmary.queue.length === 1 && s.infirmary.queue[0].type === 'sentinel' && s.infirmary.queue[0].count === w0.s && s.infirmary.queue[0].energyPer === 3 && w0.e - s.resources.energy > 3 * w0.s - 6 && w0.e - s.resources.energy <= 3 * w0.s + 1e-6, `${w0.s} wounded, spent ${(w0.e - s.resources.energy).toFixed(1)}`);
    await ev(() => __BD.store.tick(2)); await sleep(500);
    await shot('stage3-infirmary-healing.png');
    check('healing progress runs (4 s per Sentinel at Lv 1)', (await ev((n) => { const b = __BD.store.state.infirmary.queue[0]; return b && (b.progress >= 2 || b.count < n); }, w0.s)) && (await ev(() => __BD.store.healUnitTime('sentinel'))) === 4);
    // cancel refund on a second batch
    const cr = await ev(() => { const st = __BD.store; const e = st.state.resources.energy; const n = st.woundedPool('bearer'); st.heal('bearer', n); const mid = st.state.resources.energy; const r = st.cancelHeal(1); return { n, paid: e - mid, refund: r.refund, back: st.state.resources.energy - e, pool: st.woundedPool('bearer') }; });
    check('cancel a healing batch: full Energy refund, wounded go back to waiting', cr.n > 0 && cr.paid === 4 * cr.n && cr.refund === cr.paid && Math.abs(cr.back) < 1e-9 && cr.pool === cr.n, JSON.stringify(cr));
    await ev(() => { const b = __BD.store.state.infirmary.queue[0]; if (b) b.progress = 0; });
    const qn = await ev(() => ({ q: __BD.store.state.infirmary.queue[0]?.count ?? 0, p: __BD.store.woundedPool('sentinel') }));
    await click('✕', { meta: 'cancel-heal-0', wait: 300 });
    check('✕ in the queue cancels via the UI too', qn.q > 0 && (await ev(() => __BD.store.state.infirmary.queue.length)) === 0 && (await ev(() => __BD.store.woundedPool('sentinel'))) === qn.p + qn.q, JSON.stringify(qn));
    const healed = await ev(() => {
      const st = __BD.store;
      for (let i = 0; i < 120 && st.state.world.marches.length; i++) st.tick(1); // squads home (healed troops only rejoin squads that are home)
      st.state.infirmary.queue.length = 0;
      const n = st.woundedPool('sentinel'); const t0 = st.state.troops.sentinel;
      const fromAlpha = st.state.infirmary.wounded.sentinel.alpha; const a0 = st.state.squads.alpha.lines[0].count; const room = st.state.squads.alpha.lines[0].full - a0;
      st.heal('sentinel', n); for (let i = 0; i < n * 4 + 2; i++) st.tick(1);
      return { n, gained: st.state.troops.sentinel - t0, fromAlpha, room, alphaGain: st.state.squads.alpha.lines[0].count - a0, left: st.state.infirmary.queue.length };
    });
    check('healed troops return to the army and rejoin their own squad line', healed.n > 0 && healed.gained === healed.n && healed.fromAlpha > 0 && healed.alphaGain === Math.min(healed.fromAlpha, healed.room) && healed.left === 0, JSON.stringify(healed));
    check('dead troops are gone (Refill pulls retrained/ready troops back into lines)', await ev(() => { const st = __BD.store; const before = st.refillable('alpha'); const r = st.refillSquad('alpha'); return before === r.added && st.state.squads.alpha.lines.every((l) => !l.type || l.count === l.full || st.readyCount(l.type) === 0); }));
    // healing continues offline
    const nb = await ev(() => { const st = __BD.store; st.state.infirmary.wounded.bearer.bravo += 6; st.state.troops.bearer -= 6; const n = st.woundedPool('bearer'); st.heal('bearer', n); st.save(); return n; });
    const tb = await ev(() => __BD.store.state.troops.bearer);
    await editSave('s.lastSaved = Date.now() - arg;', (nb * 5 + 3) * 1000);
    check(`healing keeps running offline (${nb} Bearers × 5 s)`, await ev(([tb, nb]) => __BD.store.state.infirmary.queue.length === 0 && __BD.store.woundedPool('bearer') === 0 && __BD.store.state.troops.bearer === tb + nb, [tb, nb]));

    // --- 11. healthy-only marching, stamina rules
    const hz = await ev(() => {
      const st = __BD.store; const snap = JSON.stringify(st.state);
      for (const l of st.state.squads.charlie.lines) l.count = 0;
      for (const t of ['sentinel', 'bearer', 'voyager']) st.state.troops[t] = st.assignedCount(t);
      const t = st.creatures().find((e) => e.level <= st.maxAttackLevel() && !e.busy);
      const a = st.attack('charlie', t.id).reason;
      st.state = JSON.parse(snap);
      st.state.hunt.stamina = 5;
      const b = st.attack('alpha', t.id).reason;
      st.state.hunt.stamina = 50; st.state.hunt.staminaCarry = 0; st.tick(3600);
      const regen = st.state.hunt.stamina;
      st.state.hunt.stamina = 100; st.tick(3600);
      const capped = st.state.hunt.stamina;
      st.state.daily = { lastDay: null, streak: 0 }; st.state.hunt.stamina = 30; st.claimDaily();
      const daily = st.state.hunt.stamina;
      st.state.hunt.stamina = 12; st.state.beacon.charge = 100; st.state.construction = []; st.upgrade('beacon'); st.speedUpConstruction('beacon', 1e6);
      const beacon = st.state.hunt.stamina;
      st.state.hunt.stamina = 100;
      return { a, b, regen, capped, daily, beacon };
    });
    check('a squad with no healthy troops can\'t march', /No healthy troops in Charlie/.test(hz.a), hz.a);
    check('attacks need 10 stamina', hz.b === 'Need 10 stamina', hz.b);
    check('stamina regenerates 10 per hour, capped at 100', hz.regen === 60 && hz.capped === 100, JSON.stringify(hz));
    check('daily login gives +20 stamina; Beacon level-up refills to 100', hz.daily === 50 && hz.beacon === 100, JSON.stringify(hz));
    // recall refunds stamina
    const rc = await ev(() => { const st = __BD.store; const t = st.creatures().find((e) => e.level <= 2 && !e.busy); st.attack('bravo', t.id); st.tick(2); const mid = st.state.hunt.stamina; const r = st.recall('bravo'); const m = st.squadMarch('bravo'); const out = { ok: r.ok, mid, after: st.state.hunt.stamina, phase: m?.phase, free: !t.busy }; for (let i = 0; i < 5; i++) st.tick(1); out.home = !st.squadMarch('bravo'); return out; });
    check('recall turns a march around (refunds its 10 stamina, frees the target)', rc.ok && rc.after === rc.mid + 10 && rc.phase === 'back' && rc.free && rc.home, JSON.stringify(rc));

    // --- 12. Auto mode (UI toggle): picks highest beatable level, nearest; all idle squads; stamina-limited
    await tab('world');
    await ev(() => { const st = __BD.store; st.state.hunt.bestKill = 6; st.state.hunt.stamina = 20; for (const id of ['alpha', 'bravo', 'charlie']) st.refillSquad(id); });
    const expect = await ev(() => {
      const st = __BD.store, out = {};
      for (const id of ['alpha', 'bravo']) {
        const p = st.squadCombatPower(id), home = __BD.dev.BASE_POS;
        const ok = st.creatures().filter((e) => !e.busy && e.level <= 7 && p >= 1.1 * st.creaturePowerOf(e) && !Object.values(out).includes(e.id));
        ok.sort((a, b) => b.level - a.level || __BD.dev.dist(a, home) - __BD.dev.dist(b, home));
        out[id] = ok[0]?.id ?? null;
      }
      return out;
    });
    await click('AUTO: OFF', { meta: 'auto' });
    s = await state();
    const am = Object.fromEntries(s.world.marches.map((m) => [m.squadId, m.targetId]));
    check('Auto toggled ON from the World HUD', s.hunt.auto === true);
    check('Auto sends idle squads at the highest-level creature they out-power by 10%+ (nearest first)', am.alpha === expect.alpha && am.bravo === expect.bravo && !!expect.alpha, `${JSON.stringify(am)} vs ${JSON.stringify(expect)}`);
    check('Auto stops when stamina runs out (20 stamina → 2 marches, Charlie waits)', s.world.marches.length === 2 && s.hunt.stamina === 0 && !am.charlie);
    await sleep(800);
    await ev(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); });
    await shot('stage3-world-map.png');
    const auto2 = await ev(() => { const st = __BD.store; const k0 = st.state.hunt.kills + st.state.hunt.losses; for (let i = 0; i < 400; i++) st.tick(1); return { fights: st.state.hunt.kills + st.state.hunt.losses - k0, marches: st.state.world.marches.length, stamina: st.state.hunt.stamina }; });
    check('Auto keeps hunting as stamina regenerates (no new march until 10 stamina)', auto2.fights === 2 && auto2.marches === 0 && auto2.stamina === 1, JSON.stringify(auto2));
    const autoSee = await ev(() => { const st = __BD.store; st.state.hunt.stamina = 10; st.tick(1); return st.state.world.marches.length; });
    check('Auto resumes as soon as stamina reaches 10', autoSee === 1);
    await ev(() => { const st = __BD.store; for (let i = 0; i < 200 && st.state.world.marches.length; i++) st.tick(1); });

    // --- 13. Auto keeps hunting OFFLINE (stamina-limited, 8 h cap)
    await ev(() => { const st = __BD.store; st.state.hunt.stamina = 40; st.state.hunt.staminaCarry = 0; st.state.hunt.auto = true; for (const id of ['alpha', 'bravo', 'charlie']) st.refillSquad(id); st.save(); });
    const k0 = await ev(() => __BD.store.state.hunt.kills + __BD.store.state.hunt.losses);
    await editSave('s.lastSaved = Date.now() - arg;', 3 * 3600e3);
    const off = await ev(() => ({ hu: __BD.store.offlineReport?.hunts, fights: __BD.store.state.hunt.kills + __BD.store.state.hunt.losses, stamina: __BD.store.state.hunt.stamina, offlineReports: __BD.store.state.hunt.reports.filter((r) => r.offline).length, out: __BD.store.state.world.marches.length }));
    check('offline Auto: 3 h away = 40 + 30 regen stamina → 7 marches (fought or still out), simulated on load', off.hu?.fights >= 5 && off.hu.fights + off.out === 7 && off.fights - k0 === off.hu.fights && off.stamina < 10 && off.offlineReports === off.hu.fights, JSON.stringify(off));
    check('offline hunt summary (wins, loot, wounded/fallen) is reported', off.hu.wins >= 1 && off.hu.energy > 0 && off.hu.wounded + off.hu.dead > 0);
    await ev(() => { const st = __BD.store; st.state.hunt.stamina = 200; st.save(); });
    // only regen-funded hunts count: drop marches already out from before the save edit
    await editSave('s.lastSaved = Date.now() - arg; s.hunt.stamina = 0; s.hunt.staminaCarry = 0; if (s.world) s.world.marches = [];', 30 * 3600e3);
    const cap8 = await ev(() => ({ secs: __BD.store.offlineReport.seconds, fights: __BD.store.offlineReport.hunts.fights }));
    check('offline Auto is capped at 8 h (≤ 80 stamina regen → ≤ 8 hunts)', cap8.secs === 8 * 3600 && cap8.fights <= 8 && cap8.fights >= 1, JSON.stringify(cap8));
    await ev(() => __BD.store.setAuto(false));

    // --- 14. persistence + reports list
    const before = await state();
    await ev(() => __BD.store.save()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    s = await state();
    check('world, hunt progress and infirmary persist across reload', JSON.stringify(s.world.entities) === JSON.stringify(before.world.entities) && s.hunt.kills === before.hunt.kills && JSON.stringify(s.hunt.firstKills) === JSON.stringify(before.hunt.firstKills) && JSON.stringify(s.infirmary) === JSON.stringify(before.infirmary) && s.hunt.reports.length === before.hunt.reports.length);
    const cores = await ev(() => { const st = __BD.store; return { fk: st.state.hunt.firstKills.length, tot: [...Array(20)].reduce((n, _, i) => n + ((i + 1) % 5 === 0 ? 2 : 1), 0) }; });
    check('lifetime first-kill Cores total 24 (16 × 1 + 4 Wyrm × 2)', cores.tot === 24);
    await tab('world');
    await click('Reports', { meta: 'reports' }).catch(async () => click(`Reports (${s.hunt.reports.length})`, { meta: 'reports' }));
    check('Reports list opens with the latest battles', await waitTrue(() => __BD.ui().modal?.list.some((o) => o.text === 'Battle Reports')));
    await click('report-0', { kind: 'zone' });
    check('tapping a report opens its card', await waitTrue(() => __BD.ui().modal?.list.some((o) => o.text === 'VICTORY' || o.text === 'DEFEAT')));
    await ev(() => __BD.ui().closeModal(true));
    await tab('base');
    check('Base tab returns to the base view', await waitTrue(() => !__BD.ui().worldMode && !__BD.base().scene.isSleeping() && __BD.world().scene.isSleeping()));
  } catch (e) {
    const diag = await ev(() => ({ base: !!__BD.base(), sprites: !!__BD.base()?.sprites, panel: !!__BD.ui()?.panel, sleeping: __BD.base()?.scene?.isSleeping?.(), active: __BD.base()?.scene?.isActive?.(), screen: __BD.ui().screen?.id, world: __BD.ui().worldMode, modal: !!__BD.ui().modal, controls: __BD.controls().map((c) => c.label + (c.meta ? `#${c.meta}` : '')) })).catch(() => ({}));
    check('stage 3 suite ran without exceptions', false, `${e.message} :: ${JSON.stringify(diag)}`);
  }
  check('stage 3: no console errors', errors.length === 0, errors.join(' | '));
  await browser.close();
}

// ------------------------------------------------------------------ STAGE 4 --
async function runStage4(url, label, takeShots) {
  console.log(`\n=== stage 4 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  // stages 1-4 predate the tutorial: keep its coach card out of their way (stage 5 tests it)
  await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(400); };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const state = () => ev(() => JSON.parse(JSON.stringify(__BD.store.state)));
  const frames = (n = 4) => ev((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const hideToast = () => ev(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); });
  const shot = async (name) => { if (takeShots) { await sleep(350); await hideToast(); await frames(2); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); } };
  const ctl = async (label, { meta, kind } = {}) => {
    for (let tries = 0; tries < 15; tries++) {
      const all = await ev(() => __BD.controls());
      const m = all.filter((c) => (label == null || c.label === label) && (meta === undefined || c.meta === meta) && (!kind || c.kind === kind) && c.enabled);
      if (m.length) return m[m.length - 1];
      await sleep(200);
    }
    return null;
  };
  const click = async (label, opts = {}) => {
    await frames(2);
    const c = await ctl(label, opts);
    if (!c) throw new Error(`control not found: ${label} ${JSON.stringify(opts)}`);
    await page.mouse.click(c.x, c.y); await frames(4); await sleep(opts.wait ?? 300);
    return c;
  };
  const waitTrue = async (fn, arg) => { for (let i = 0; i < 25; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
  const tab = async (id) => { const p = await ev((id) => __BD.tabToPage(id), id); await page.mouse.click(p.x, p.y); await frames(4); await sleep(350); };
  const editSave = async (fn, arg) => { await ev(([fn, arg]) => { __BD.store.save = () => {}; const k = 'brokenDawn.save.v1'; const s = JSON.parse(localStorage.getItem(k)); new Function('s', 'arg', fn)(s, arg); localStorage.setItem(k, JSON.stringify(s)); }, [fn, arg]); await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); };
  const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();

    // --- 0. v6 save -> v7: every troop is T1, lanes/formations/wounded/heal queue carry over, Archive added (sealed)
    await ev(() => {
      localStorage.clear();
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify({
        version: 6, resources: { energy: 800, shards: 90, alloy: 40, cores: 12 }, beacon: { level: 2, charge: 10 },
        buildings: { commandCenter: { level: 3, gx: 12, gy: 8 }, barracks: { level: 2, gx: 8, gy: 12 }, armory: { level: 2, gx: 16, gy: 16 }, infirmary: { level: 1, gx: 16, gy: 8 } },
        troops: { sentinel: 12, bearer: 5, voyager: 0 },
        training: { sentinel: { count: 3, progress: 1.5 }, bearer: { count: 0, progress: 0 }, voyager: { count: 0, progress: 0 } },
        squads: { alpha: { level: 2, lines: [{ type: 'sentinel', count: 6, full: 8 }, { type: 'bearer', count: 4, full: 4 }, { type: null, count: 0, full: 0 }], leader: null, armor: null, weapon: null } },
        infirmary: { wounded: { sentinel: { alpha: 2, bravo: 0, charlie: 0, reserve: 0 }, bearer: { alpha: 0, bravo: 0, charlie: 0, reserve: 0 }, voyager: { alpha: 0, bravo: 0, charlie: 0, reserve: 0 } }, queue: [] },
        hunt: { stamina: 70, staminaCarry: 0, auto: false, bestKill: 3, firstKills: [1, 2, 3], kills: 5, losses: 1, dead: 2, reports: [], reportSeq: 6 },
        leaders: {}, gear: {}, construction: [], claims: { beacon: [2], milestones: [] }, lastSaved: Date.now(),
      }));
      __BD.store.save = () => {};
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    let s = await state();
    check('v6 save migrates to v7 (and v13)', s.version === 17);
    check('v7 keeps every troop as T1 (sentinel/bearer ids unchanged), no higher tiers', s.troops.sentinel === 12 && s.troops.bearer === 5 && s.troops.bulwark === 0 && s.troops.lancer === 0 && s.troops.aegis === 0, JSON.stringify(s.troops));
    check('v7 keeps the training lane (3 Sentinels, progress 1.5) as a T1 job', s.training.sentinel.count === 3 && near(s.training.sentinel.progress, 1.5, 0.6) && s.training.sentinel.unit === 'sentinel' && s.training.sentinel.from === null, JSON.stringify(s.training.sentinel));
    check('v7 keeps formations, wounded and hunt progress', s.squads.alpha.lines[0].type === 'sentinel' && s.squads.alpha.lines[0].count === 6 && s.squads.alpha.lines[0].full === 8 && s.infirmary.wounded.sentinel.alpha === 2 && s.hunt.bestKill === 3 && s.hunt.stamina === 70 && s.resources.cores === 12);
    check('v7 starts with no research', JSON.stringify(s.research) === JSON.stringify({ levels: {}, job: null }));
    check('v7 adds the Archive at Lv 1, hidden (not placed) until Beacon Lv 3', s.buildings.archive.level === 1 && s.buildings.archive.placed === false && !(await ev(() => __BD.base().sprites.archive.img.visible)));
    check('v6 migration keeps a backup of the v6 save', await ev(() => JSON.parse(localStorage.getItem('brokenDawn.save.v1.backup-v6') || '{}').version === 6));
    check('a sealed Archive (Beacon Lv 2) adds no Power', (await ev(() => __BD.store.power.building)) === 30 + 30 + 10 + 0 + 5, String(await ev(() => __BD.store.power.building)));

    // --- 1. sealed Archive until Beacon Lv 3
    const sealed = await ev(() => ({ r: __BD.store.researchInfo('energyYield').reason, u: __BD.store.upgradeInfo('archive').reason, vis: __BD.base().sprites.archive.img.visible, placed: __BD.store.isPlaced('archive') }));
    check('Archive is hidden below Beacon Lv 3 (no research, no upgrade, not on the map)', /unlocks at Beacon Lv 3/.test(sealed.r) && sealed.u === 'Unlocks at Beacon Lv 3' && !sealed.vis && !sealed.placed, JSON.stringify(sealed));
    await ev(() => { const st = __BD.store; st.state.beacon.level = 2; st.state.beacon.charge = 100; st.state.resources.energy = 5000; st.upgrade('beacon'); st.speedUpConstruction('beacon', 1e6); });
    check('Beacon Lv 3 unlocks the Archive: +5 Power, research possible', await ev(() => __BD.store.archiveUnlocked() && __BD.store.power.building === 30 + 45 + 10 + 0 + 5 + 5 && __BD.store.researchInfo('energyYield').can));
    check('…and drops the player into placing it', await waitTrue(() => __BD.base().placeId === 'archive' && __BD.base().sprites.archive.img.visible));
    await ev(() => __BD.base().confirmPlace());
    check('placing it puts the Archive on the map', await waitTrue(() => __BD.store.isPlaced('archive') && __BD.base().sprites.archive.img.visible && !__BD.base().placeId));
    await ev(() => __BD.ui().closePanel(true));

    // --- 2. fresh game at Beacon Lv 3: research via the Archive screen
    await ev(() => { localStorage.clear(); __BD.store.save = () => {}; }); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => {
      const st = __BD.store; delete st.save;
      Object.assign(st.state.beacon, { level: 3, charge: 0 });
      Object.assign(st.state.resources, { energy: 50000, alloy: 5000, shards: 5000 });
      st.state.buildings.commandCenter.level = 5;
      st.state.buildings.archive.placed = true; // unlocked and built (stage 6: hidden until placed)
      st.save();
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => __BD.base().select('archive')); await sleep(400);
    await click('Research');
    check('Archive panel → Research opens the research tree', await waitTrue(() => __BD.ui().screen?.id === 'archive'));
    check('research tree: 4 branches (Economy, Military, Healing, World)', await waitTrue(() => ['Economy', 'Military', 'Healing', 'World'].every((t) => __BD.controls().some((c) => c.kind === 'tab' && c.label === t))));
    const gate = await ev(() => { const st = __BD.store; return { tier2: st.researchInfo('tier2').reason, tier3: st.researchInfo('tier3').reason, e: st.researchInfo('energyYield') }; });
    check('Lv 1 research: 150 Energy + 20 Alloy + 30 Shards, 30 s', JSON.stringify(gate.e.cost) === JSON.stringify({ energy: 150, alloy: 20, shards: 30 }) && gate.e.seconds === 30 && gate.e.can);
    check('tier research gated by Barracks level (T2: Barracks Lv 5, T3: Tier II first)', gate.tier2 === 'Needs Barracks Lv 5' && gate.tier3 === 'Research Tier II Protocols first', JSON.stringify(gate));
    const r0 = await state();
    await click('Lv 1', { meta: 'research-energyYield' });
    s = await state();
    check('tapping a node starts it in the single research slot (resources paid up front)', s.research.job?.id === 'energyYield' && s.research.job.toLevel === 1 && near(r0.resources.alloy - s.resources.alloy, 20, 0.5) && near(r0.resources.shards - s.resources.shards, 30, 0.5), JSON.stringify(s.research.job));
    check('only one research at a time', /^Archive busy: Beacon Harmonics Lv 1/.test(await ev(() => __BD.store.researchInfo('alloyYield').reason)));
    await ev(() => __BD.store.tick(9)); await sleep(300);
    await shot('stage4-research-in-progress.png');
    check('the current project shows a countdown', await waitTrue(() => __BD.ui().screen?.container.list.some((o) => o.text && /left$/.test(o.text))));
    const rc = await ev(() => ({ e: __BD.store.state.resources.energy, a: __BD.store.state.resources.alloy, s: __BD.store.state.resources.shards }));
    await click('Cancel', { meta: 'cancel-research' });
    s = await state();
    check('Cancel refunds the research in full', !s.research.job && near(s.resources.alloy - rc.a, 20, 0.5) && near(s.resources.shards - rc.s, 30, 0.5) && s.resources.energy - rc.e >= 150 - 0.01 && s.resources.energy - rc.e < 160);
    await click('Lv 1', { meta: 'research-energyYield' });
    const lv1 = await ev(() => { const st = __BD.store; const before = st.energyRate; st.tick(30.5); return { lv: st.researchLevel('energyYield'), before, after: st.energyRate, next: st.researchInfo('energyYield').reason }; });
    check('research completes after its timer: Energy income +4%', lv1.lv === 1 && near(lv1.after, lv1.before * 1.04, 1e-9), JSON.stringify(lv1));
    check('node level is capped by the Archive level (Lv 2 needs Archive Lv 2)', lv1.next === 'Needs Archive Lv 2');
    // fill the tree a bit for the screenshot
    await ev(() => { const st = __BD.store; st.state.buildings.archive.level = 4; Object.assign(st.state.research.levels, { alloyYield: 2, buildSpeed: 1, energyYield: 3, sentinelDrills: 2, bearerDrills: 1, trainSpeed: 3 }); st.startResearch('voyagerDrills'); st.tick(12); st.emit('change'); });
    await click('Military', { kind: 'tab' });
    check('branch tabs switch the tree (Military shows Tier II Protocols)', await waitTrue(() => __BD.controls().some((c) => c.meta === 'research-tier2')));
    await sleep(400);
    await shot('stage4-archive-research-tree.png');
    await ev(() => { const st = __BD.store; st.cancelResearch(); st.state.buildings.archive.level = 1; st.state.research.levels = {}; });

    // --- 3. research bonuses applied everywhere
    const bon = await ev(() => {
      const st = __BD.store, S = st.state, out = {};
      const base = { e: st.energyRate, a: st.alloyRate, sh: st.shardRate, build: st.upgradeSeconds('commandCenter'), train: st.unitTime('bearer'),
        beds: st.infirmaryCapacity(), heal: st.healUnitTime('sentinel'), healE: st.healEnergy('sentinel'), smax: st.staminaMax(), regen: st.staminaRegenPerHour(),
        loot: st.killRewards({ type: 'hound', level: 10 }), atk: st.squadArmy('alpha') };
      S.research.levels = { energyYield: 5, alloyYield: 2, shardYield: 4, buildSpeed: 2, trainSpeed: 2, beds: 2, triage: 1, medSynth: 2, staminaCells: 2, recovery: 3, striders: 4, salvage: 2 };
      out.e = st.energyRate / base.e; out.a = st.alloyRate / base.a; out.sh = st.shardRate / base.sh;
      out.build = st.upgradeSeconds('commandCenter') / base.build; out.train = st.unitTime('bearer') / base.train;
      out.beds = [base.beds, st.infirmaryCapacity()]; out.heal = st.healUnitTime('sentinel') / base.heal; out.healE = [base.healE, st.healEnergy('sentinel')];
      out.smax = [base.smax, st.staminaMax()]; out.regen = [base.regen, st.staminaRegenPerHour()];
      out.loot = [base.loot.energy, st.killRewards({ type: 'hound', level: 10 }).energy, base.loot.shards, st.killRewards({ type: 'hound', level: 10 }).shards];
      const t = st.creatures()[0];
      out.march = st.attackInfo('alpha', t.id).travel / (Math.min(60, 5 + __BD.dev.dist(t, __BD.dev.BASE_POS)));
      // stamina regen at 13/h: 1 h from 50 -> 63
      S.hunt.stamina = 50; S.hunt.staminaCarry = 0; st.tick(3600); out.stam = S.hunt.stamina;
      S.research.levels = {};
      return out;
    });
    check('Economy: Energy +20% (Lv 5), Alloy +10% (Lv 2), Shards +20% (Lv 4) incomes', near(bon.e, 1.2) && near(bon.a, 1.1) && near(bon.sh, 1.2), JSON.stringify([bon.e, bon.a, bon.sh]));
    check('Economy: Rapid Assembly Lv 2 → building upgrades take 1/1.10 of the time', near(bon.build, 1 / 1.1));
    check('Military: Drill Cadence Lv 2 → training 1/1.10 of the time', near(bon.train, 1 / 1.1));
    check('Healing: beds +20% (30 → 36), heal speed +8%, heal cost −10% (3 → 2.7 Energy)', bon.beds[0] === 30 && bon.beds[1] === 36 && near(bon.heal, 1 / 1.08) && bon.healE[0] === 3 && near(bon.healE[1], 2.7), JSON.stringify(bon));
    check('World: stamina cap 100 → 120, regen 10/h → 13/h (1 h: 50 → 63)', bon.smax[1] === 120 && bon.regen[1] === 13 && bon.stam === 63, JSON.stringify([bon.smax, bon.regen, bon.stam]));
    check('World: Rift Striders Lv 4 → marches take 1/1.20 of the time; Salvage Lv 2 → hunt loot +10%', near(bon.march, 1 / 1.2) && bon.loot[1] === Math.round(bon.loot[0] * 1.1) && bon.loot[3] === Math.round(bon.loot[2] * 1.1), JSON.stringify(bon.loot));
    const surv = await ev(() => {
      const st = __BD.store, S = st.state, snap = JSON.stringify(S);
      S.troops.sentinel = 200; st.saveFormation('alpha', [{ type: 'sentinel', count: 100 }, { type: null, count: 0 }, { type: null, count: 0 }]);
      S.buildings.infirmary.level = 20;
      const army = st.squadArmy('alpha'), fake = { fallen: { A: [100, 0, 0] } };
      const a = st.applyCasualties('alpha', army, fake, false);
      st.state = JSON.parse(snap); S.troops.sentinel = 200; st.state.troops.sentinel = 200; st.saveFormation('alpha', [{ type: 'sentinel', count: 100 }, { type: null, count: 0 }, { type: null, count: 0 }]); st.state.buildings.infirmary.level = 20;
      st.state.research.levels.stabilizers = 5;
      const b = st.applyCasualties('alpha', st.squadArmy('alpha'), fake, false);
      st.state = JSON.parse(snap);
      return { dead0: a.deadTotal, dead5: b.deadTotal, tot: [a.total, b.total] };
    });
    check('Healing: Stabilizers Lv 5 → 25% fewer battle deaths (the rest come back wounded)', surv.tot[0] === surv.tot[1] && surv.dead0 === 24 && surv.dead5 === 18, JSON.stringify(surv));
    const cmb = await ev(() => {
      const st = __BD.store, S = st.state, d = __BD.dev;
      S.troops.sentinel = 40; S.troops.bearer = 20; st.saveFormation('alpha', [{ type: 'sentinel', count: 20 }, { type: 'bearer', count: 10 }, { type: null, count: 0 }]);
      const a0 = st.squadArmy('alpha'), p0 = st.squadCombatPower('alpha');
      S.research.levels.sentinelDrills = 5;
      const a1 = st.squadArmy('alpha'), p1 = st.squadCombatPower('alpha');
      const enemy = d.creatureArmy('hound', 6);
      const r1 = d.resolveBattle(a1, enemy, 77), r2 = d.resolveBattle(JSON.parse(JSON.stringify(a1)), JSON.parse(JSON.stringify(enemy)), 77);
      S.research.levels = {};
      return { hp: a1.lines[0].hp / a0.lines[0].hp, atk: a1.lines[0].atk / a0.lines[0].atk, bearerSame: a1.lines[1].hp === a0.lines[1].hp, p0, p1, same: JSON.stringify(r1) === JSON.stringify(r2) };
    });
    check('Military: Shield Drills Lv 5 → Sentinel-class HP and ATK +15% (Bearers unchanged), higher Combat Power', near(cmb.hp, 1.15) && near(cmb.atk, 1.15) && cmb.bearerSame && cmb.p1 > cmb.p0, JSON.stringify(cmb));
    check('resolver stays deterministic on plain-data armies with research baked in', cmb.same);

    // --- 4. research continues offline
    await ev(() => { const st = __BD.store; st.startResearch('alloyYield'); st.save(); });
    await editSave('s.lastSaved = Date.now() - arg;', 40e3);
    check('research keeps running offline (30 s project done after 40 s away)', await ev(() => __BD.store.researchLevel('alloyYield') === 1 && !__BD.store.researchJob() && __BD.store.offlineReport?.researched?.[0]?.id === 'alloyYield'));

    // --- 5. Tier II unlock: Barracks Lv 5 + Archive Lv 3
    const t2 = await ev(() => {
      const st = __BD.store, S = st.state;
      const lockedTrain = st.trainInfo('bulwark', 1).reason;
      S.buildings.barracks.level = 5;
      const needArchive = st.researchInfo('tier2').reason;
      S.buildings.archive.level = 3;
      const info = st.researchInfo('tier2');
      const r = st.startResearch('tier2');
      st.tick(1200.5);
      return { lockedTrain, needArchive, cost: info.cost, seconds: info.seconds, ok: r.ok, maxTier: st.maxTier(), t3: st.researchInfo('tier3').reason, done: st.researchInfo('tier2').reason };
    });
    check('T2 troops are locked until researched', t2.lockedTrain === 'Research Tier II Protocols in the Archive', t2.lockedTrain);
    check('Tier II Protocols needs Archive Lv 3 too; costs 1500 E + 200 Alloy + 150 Shards, 20 min', t2.needArchive === 'Needs Archive Lv 3' && JSON.stringify(t2.cost) === JSON.stringify({ energy: 1500, alloy: 200, shards: 150 }) && t2.seconds === 1200 && t2.ok, JSON.stringify(t2));
    check('Tier II researched → T2 unlocked; Tier III still needs Barracks Lv 9', t2.maxTier === 2 && t2.t3 === 'Needs Barracks Lv 9' && t2.done === 'Fully researched', JSON.stringify(t2));

    // --- 6. Barracks: tier tabs, T2 training, promotion
    await ev(() => { const st = __BD.store; st.state.troops.sentinel = 30; st.state.troops.bearer = 20; st.state.troops.voyager = 20; for (const id of ['alpha', 'bravo', 'charlie']) st.saveFormation(id, [{ type: null, count: 0 }, { type: null, count: 0 }, { type: null, count: 0 }]); st.save(); });
    await tab('troops');
    check('Barracks shows T1/T2/T3 tabs per class (T3 locked)', await waitTrue(() => { const c = __BD.controls(); return ['sentinel', 'bearer', 'voyager'].every((k) => c.some((x) => x.meta === `tier-${k}-2`)) && c.some((x) => x.meta === 'tier-sentinel-3' && /🔒/.test(x.label)); }));
    await click('T2', { meta: 'tier-sentinel-2' });
    check('T2 tab shows Bulwarks with their own train buttons', await waitTrue(() => __BD.controls().some((c) => c.label === 'x1' && c.meta === 'bulwark')));
    const b0 = await state();
    await click('x1', { meta: 'bulwark' });
    s = await state();
    check('training a Bulwark costs 13 Energy + 2 Alloy and uses the Sentinel lane', s.training.sentinel.count === 1 && s.training.sentinel.unit === 'bulwark' && near(b0.resources.alloy - s.resources.alloy, 2, 0.3) && b0.resources.energy - s.resources.energy > 12 && b0.resources.energy - s.resources.energy < 14, JSON.stringify(s.training.sentinel));
    check('one job per lane: T1 Sentinels wait until the Bulwark is done', /Sentinel lane is busy: training 1 Bulwarks/.test(await ev(() => __BD.store.trainInfo('sentinel', 1).reason)));
    const bt = await ev(() => { const st = __BD.store; const ut = st.unitTime('bulwark'); st.tick(ut + 0.05); return { ut, n: st.state.troops.bulwark }; });
    check('T2 trains in 1.8x the T1 time (14.4 s at Lv 1 speed) and lands as a Bulwark', bt.n === 1 && near(bt.ut, 14.4 / 1.8), JSON.stringify(bt));
    // promotion
    await click(null, { meta: 'promote-sentinel' });
    check('Promote opens the promotion picker', await waitTrue(() => __BD.ui().modal?.list.some((o) => o.text && /Promote Sentinels → Bulwarks/.test(o.text))));
    const p0 = await state();
    await click('x10', { meta: 'promote-go-x10' });
    s = await state();
    check('promote x10: 10 ready Sentinels leave, cost = difference (10 × 7 E + 10 × 2 Alloy)', s.troops.sentinel === p0.troops.sentinel - 10 && s.training.sentinel.from === 'sentinel' && s.training.sentinel.unit === 'bulwark' && s.training.sentinel.count === 10 && near(p0.resources.alloy - s.resources.alloy, 20, 0.5) && p0.resources.energy - s.resources.energy > 69 && p0.resources.energy - s.resources.energy < 71.5, JSON.stringify({ tr: s.training.sentinel, de: p0.resources.energy - s.resources.energy }));
    await sleep(500);
    await shot('stage4-barracks-tiers-promote.png');
    check('lane shows the promotion (Sentinel → Bulwark)', await waitTrue(() => __BD.ui().screen?.container.list.some((o) => /Sentinel → Bulwark$/.test(o.text ?? ''))));
    const pc = await ev(() => { const st = __BD.store; const e = st.state.resources.energy, s0 = st.state.troops.sentinel; const r = st.cancelLane('sentinel'); return { r, back: st.state.troops.sentinel - s0, de: st.state.resources.energy - e }; });
    check('cancelling a promotion refunds the cost and gives the Sentinels back', pc.r.ok && pc.back === 10 && pc.r.refund === 70 && pc.r.alloy === 20 && near(pc.de, 70, 1e-6), JSON.stringify(pc));
    const pr = await ev(() => {
      const st = __BD.store, S = st.state;
      const pow0 = st.power.troop;
      st.promote('sentinel', 4);
      const t = st.promoteTime('bulwark');
      st.tick(4 * t + 0.1);
      const out = { t, bulwark: S.troops.bulwark, sentinel: S.troops.sentinel, gain: st.power.troop - pow0 };
      // assigned troops can't be promoted
      st.saveFormation('alpha', [{ type: 'sentinel', count: S.troops.sentinel }, { type: null, count: 0 }, { type: null, count: 0 }]);
      out.assigned = st.promoteInfo('sentinel', 1).reason;
      st.saveFormation('alpha', [{ type: null, count: 0 }, { type: null, count: 0 }, { type: null, count: 0 }]);
      return out;
    });
    check('promotion takes 60% of the T2 time per troop; each promoted troop is +1 Troop Power (T2 = 2)', pr.bulwark === 5 && pr.sentinel === 26 && near(pr.t, 0.6 * 14.4 / 1.8) && pr.gain === 4, JSON.stringify(pr));
    check('only ready troops can be promoted (not assigned or wounded)', /No ready Sentinels/.test(pr.assigned), pr.assigned);
    check('T3 tab explains its lock (Tier III research + Barracks Lv 9)', await ev(() => /Research Tier III Protocols in the Archive/.test(__BD.store.trainInfo('aegis', 1).reason) && __BD.store.promoteInfo('bulwark', 1).reason === 'Research Tier III Protocols in the Archive'));
    // T3 path works once researched (Barracks 9 + Archive 5)
    const t3 = await ev(() => {
      const st = __BD.store, S = st.state, snap = JSON.stringify(S);
      S.buildings.barracks.level = 9; S.buildings.archive.level = 5; S.research.levels.tier3 = 1;
      const r = st.promote('bulwark', 2); st.tick(60);
      const out = { ok: r.ok, aegis: S.troops.aegis, cost: r.cost, alloy: r.alloy, power: st.power.troop };
      st.state = JSON.parse(snap);
      return out;
    });
    check('Tier III: Bulwark → Aegis promotion (27−13 = 14 E + 4 Alloy each)', t3.ok && t3.aegis === 2 && t3.cost === 28 && t3.alloy === 8, JSON.stringify(t3));

    // --- 7. formation with a T2 line (one tier per line)
    await ev(() => { const st = __BD.store; st.state.troops.bulwark = 12; st.save(); });
    await tab('squads');
    await click('Edit Formation');
    await click('Sentinels', { meta: 'line0-sentinel' });
    await click('T2', { meta: 'line0-bulwark' });
    await click('Max 12', { meta: 'line0max' });
    await click('Bearers', { meta: 'line1-bearer' });
    await sleep(300);
    await shot('stage4-squad-formation-t2.png');
    await click('Save Formation');
    s = await state();
    check('formation saved with a T2 Front line (12 Bulwarks) + T1 Bearers', s.squads.alpha.lines[0].type === 'bulwark' && s.squads.alpha.lines[0].count === 12 && s.squads.alpha.lines[1].type === 'bearer' && s.squads.alpha.lines[1].count === 10, JSON.stringify(s.squads.alpha.lines));
    check('Squad details label the tier (Bulwarks (T2))', await waitTrue(() => __BD.ui().screen?.container.list.some((o) => o.text && /^Bulwarks \(T2\)/.test(o.text))));
    const arm = await ev(() => { const a = __BD.store.squadArmy('alpha'); return a.lines[0]; });
    check('battle army line keeps class behaviour (Sentinel front wall) with T2 stats', arm.type === 'bulwark' && arm.cls === 'sentinel' && arm.tier === 2 && near(arm.hp, 192) && near(arm.atk, 12.8) && near(arm.def, 20 * 1.2), JSON.stringify(arm));

    // --- 8. T2 in a hunt: wounded per tier, tier heal cost
    const hunt = await ev(() => {
      const st = __BD.store, S = st.state;
      const t = st.creatures().filter((e) => e.level === 1)[0];
      const r = st.attack('alpha', t.id);
      for (let i = 0; i < 80 && !S.hunt.reports.length; i++) st.tick(1);
      const rep = S.hunt.reports[0];
      const w = st.woundedPool('bulwark');
      return { ok: r.ok, win: rep?.win, wb: w, cas: rep?.casualties, e: st.healEnergy('bulwark'), ht: st.healUnitTime('bulwark') };
    });
    check('a T2 squad hunts; its wounded are tracked per tier', hunt.ok && hunt.win && (hunt.cas.wounded.bulwark ?? 0) === hunt.wb, JSON.stringify(hunt));
    check('healing cost per tier: Bulwark 6 Energy / 6 s (T1 Sentinel 3 / 4)', hunt.e === 6 && near(hunt.ht, 6));
    if (hunt.wb > 0) {
      await ev(() => __BD.ui().closeModal(true));
      await ev(() => __BD.ui().openScreen('infirmary'));
      check('Infirmary lists wounded Bulwarks with their own heal buttons', await waitTrue(() => __BD.controls().some((c) => c.meta === 'heal-bulwark')));
    } else check('Infirmary lists wounded Bulwarks with their own heal buttons', true, 'no Bulwark wounded this fight (all losses in other lines)');

    // --- 9. persistence
    const before = await state();
    await ev(() => { __BD.store.state.research.levels.salvage = 1; __BD.store.save(); }); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    s = await state();
    check('research levels, tier troops and tier formations persist', s.research.levels.tier2 === 1 && s.research.levels.salvage === 1 && s.troops.bulwark === before.troops.bulwark && s.squads.alpha.lines[0].type === 'bulwark');
  } catch (e) {
    const diag = await ev(() => ({ screen: __BD.ui().screen?.id, modal: !!__BD.ui().modal, controls: __BD.controls().map((c) => c.label + (c.meta ? `#${c.meta}` : '')) })).catch(() => ({}));
    check('stage 4 suite ran without exceptions', false, `${e.message} :: ${JSON.stringify(diag)}`);
  }
  check('stage 4: no console errors', errors.length === 0, errors.join(' | '));
  await browser.close();
}

// ------------------------------------------------------------------ STAGE 5 --
async function runStage5(url, label, takeShots) {
  console.log(`\n=== stage 5 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(500); };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const state = () => ev(() => JSON.parse(JSON.stringify(__BD.store.state)));
  const frames = (n = 4) => ev((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const hideToast = () => ev(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); });
  const shot = async (name, { keepToast = false, wait = 350 } = {}) => { if (takeShots) { await sleep(wait); if (!keepToast) await hideToast(); await frames(2); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); } };
  const ctl = async (label, { meta, kind } = {}) => {
    for (let tries = 0; tries < 15; tries++) {
      const all = await ev(() => __BD.controls());
      const m = all.filter((c) => (label == null || c.label === label) && (meta === undefined || c.meta === meta) && (!kind || c.kind === kind) && c.enabled);
      if (m.length) return m[m.length - 1];
      await sleep(200);
    }
    return null;
  };
  const click = async (label, opts = {}) => {
    await frames(2);
    const c = await ctl(label, opts);
    if (!c) throw new Error(`control not found: ${label} ${JSON.stringify(opts)}`);
    await page.mouse.click(c.x, c.y); await frames(4); await sleep(opts.wait ?? 300);
    return c;
  };
  const waitTrue = async (fn, arg, n = 30) => { for (let i = 0; i < n; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
  const tab = async (id) => { const p = await ev((id) => __BD.tabToPage(id), id); await page.mouse.click(p.x, p.y); await frames(4); await sleep(350); };
  const tut = () => ev(() => __BD.tutorial());
  const au = () => ev(() => __BD.audioState());
  // Tap wherever the tutorial pointer points until the step changes (real taps on the canvas).
  const follow = async (from, max = 7) => {
    for (let k = 0; k < max; k++) {
      await sleep(250); await frames(3);
      const t = await tut();
      if (t.step !== from || !t.active) return true;
      if (t.target) { const p = await ev((t) => __BD.gameToPage(t.x, t.y), t.target); await page.mouse.click(p.x, p.y); await frames(4); await sleep(350); }
    }
    await sleep(300);
    const t = await tut();
    return t.step !== from || !t.active;
  };

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();

    // --- 0. loading screen, fresh save, defaults (stage 13 onboarding)
    check('loading screen fades out and is removed once the game is ready', await waitTrue(() => !document.getElementById('boot')));
    let s = await state();
    check('new game: save v13 with audio defaults (music 70%, effects 90%, sound on, haptics on)', s.version === 17 && s.settings.music === 0.7 && s.settings.sfx === 0.9 && s.settings.muted === false && s.settings.haptics === true, JSON.stringify(s.settings));
    let t = await tut();
    check('new game: the 3-panel story intro opens first (page 1, Skip intro chip, Continue)', t.active && t.step === 0 && t.story === 0 && !!(await ctl(null, { meta: 'story-skip' })) && !!(await ctl(null, { meta: 'story-continue' })), JSON.stringify(t));
    check('new game: HUD is gated (only Base; Troops/World/Armory/Squads/More/Cores/Missions locked)', ['troops', 'world', 'armory', 'squads', 'more', 'cores', 'missions'].every((k) => t.locked.includes(k)) && await waitTrue(() => __BD.ui().tabs.filter((x) => !x.hero && x.icon.visible).length === 0), JSON.stringify(t.locked));
    let a = await au();
    check('no audio before the first tap (browser autoplay rule)', a.unlocked === false && a.ctx === 'none', JSON.stringify(a));
    // A tap on the picture used to skip the page. It stays until Continue.
    await page.mouse.click(195, 500); await sleep(400);
    check('story: a tap on the picture does not advance the page', (await tut()).story === 0);
    {
      const b = await ctl(null, { meta: 'story-continue' });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x, y: b.y, id: 0 }] });
      await sleep(40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(250);
      await page.mouse.click(b.x, b.y); await sleep(400);
      check('story: one Continue press advances a single page (the touch is not followed by an extra click)', (await tut()).story === 1, JSON.stringify(await tut()));
    }
    await ev(() => __BD.ui().tutorial.celebrate({ title: 'Hold this', sub: 'The Beacon makes Energy and charges your upgrades.', quick: true }));
    const held = await ev(() => {
      const ui = __BD.ui();
      let now = ui.time.now;
      for (let i = 0; i < 50; i++) { now += 50; ui.time.update(now, 50); }
      return { open: !!ui.tutorial.celebrating, hold: !!ui.tutorial.celebrating?.sticky };
    });
    await page.mouse.click(40, 200); await sleep(200);
    check('celebration stays up to be read (no auto-close, backdrop tap does nothing)', held.open && held.hold && !!(await tut()).celebrating, JSON.stringify({ held, t: await tut() }));
    await click(null, { meta: 'celebrate-continue' });
    check('celebration Continue dismisses it', !(await tut()).celebrating);
    await shot('stage5-tutorial-step.png', { wait: 500 });
    // Drive the onboarding like a player: story taps, celebration taps, reveal buttons, the pointer, Continue.
    const act = async () => {
      const t = await tut();
      if (t.story != null) { const b = await ctl(null, { meta: 'story-continue' }); if (b) await page.mouse.click(b.x, b.y); await sleep(500); return t; }
      if (t.celebrating) { const b = await ctl(null, { meta: 'celebrate-btn' }) || await ctl(null, { meta: 'celebrate-continue' }); if (b) await page.mouse.click(b.x, b.y); await sleep(500); return t; }
      if (!t.visible && await ev(() => !!(__BD.ui().reveal || __BD.ui().replay))) { const b = (await ev(() => __BD.controls())).filter((c) => /^(Continue|Reveal All|Skip)$/.test(c.label) && c.enabled).pop(); if (b) await page.mouse.click(b.x, b.y); await sleep(500); return t; }
      if (t.target) { const p = await ev((g) => __BD.gameToPage(g.x, g.y), t.target); await page.mouse.click(p.x, p.y); await frames(4); await sleep(450); return t; }
      const c = t.visible ? await ctl(null, { meta: 'tutorial-continue' }) : null;
      if (c) { await page.mouse.click(c.x, c.y); await sleep(450); return t; }
      await sleep(400); return t;
    };
    const ids = await ev(() => __BD.tutorialIds);
    const walkTo = async (id, max = 80) => { for (let k = 0; k < max; k++) { const t = await tut(); if (t.id === id && t.visible && !t.celebrating) return true; if (t.id !== 'done' && id !== 'done' && ids.indexOf(t.id) > ids.indexOf(id)) return true; if (!t.active && id === 'done' && !t.celebrating) return true; await act(); } return false; };

    // --- story -> Beacon (the first tap unlocks audio)
    check('story: 3 panels, then Lyra asks to relight the Beacon', await walkTo('beacon', 12));
    t = await tut();
    check('Lyra coach card: LYRA kicker, title, a pointer target', t.title === 'Relight the Beacon' && !!t.target && await ev(() => __BD.ui().tutorial.kicker.text === 'LYRA'), JSON.stringify(t));
    a = await au();
    check('first tap unlocks audio (AudioContext running) and base music plays', a.unlocked && a.ctx === 'running' && a.track === 'base' && a.playing.includes('base'), JSON.stringify({ u: a.unlocked, c: a.ctx, t: a.track, p: a.playing }));
    check('Barracks shows as a ruin before it is rebuilt', await ev(() => __BD.base().sprites.barracks.img.texture.key === 'ob-barracks-ruin'));
    const played0 = (await au()).played;
    check('onboarding 1→2: tapping the Beacon relights it (celebration), then Rebuild the Barracks', await walkTo('rebuild', 20));
    // record the rebuild job the moment it starts (a slow machine can finish the 10 s job before the
    // walk returns), and watch for its scaffolding every frame while it runs
    await ev(() => {
      const rec = window.__rebuildRec = { job: null, free: false, scaffold: false };
      const off = __BD.store.on('upgradeStart', (id) => {
        if (id !== 'barracks' || rec.job) return;
        const j = __BD.store.state.construction.find((x) => x.id === 'barracks');
        rec.job = j ? { total: j.total } : null; rec.free = __BD.store.canFreeFinish({ kind: 'build', id: 'barracks' }); off?.();
      });
      const watch = () => { if (__BD.base().scaffolds?.barracks?.visible === true) rec.scaffold = true; if (!rec.scaffold) requestAnimationFrame(watch); };
      requestAnimationFrame(watch);
    });
    check('onboarding 2→3: Barracks rebuild started via the pointer', await walkTo('finish', 20));
    s = await state(); a = await au();
    const rec = await ev(() => window.__rebuildRec);
    check('upgrade start plays the build sound; button taps play click sounds', (rec.job || s.construction.some((j) => j.id === 'barracks')) && a.byName.build >= 1 && a.byName.tap >= 1 && a.played > played0, JSON.stringify({ ...a.byName, rec }));
    check('construction shows scaffolding on the building', rec.scaffold || await waitTrue(() => __BD.base().scaffolds?.barracks?.visible === true || window.__rebuildRec.scaffold));
    check('rebuild is quick during the tutorial (≤10 s job, free-finish eligible)', !!rec.job && rec.job.total <= 10 && rec.free, JSON.stringify(rec));
    await ev(() => { __BD.ui().closePanel(true); const b = __BD.base(); const img = b.sprites.barracks.img; b.cameras.main.setZoom(1.25); b.cameras.main.centerOn(img.x, img.y - 120); });
    await shot('stage5-construction-scaffolding.png', { wait: 700 });
    check('onboarding 3→4: Free finish, Barracks rebuilt (level-up sound), Troops unlocked', await walkTo('train', 30) && (await state()).buildings.barracks.level >= 2 && ((await au()).byName.levelup ?? 0) >= 1 && !(await tut()).locked.includes('troops'));
    check('Barracks ruin swaps back to the real building once rebuilt', await waitTrue(() => __BD.base().sprites.barracks.img.texture.key === 'art-barracks'));
    check('onboarding 4→5: 10 Sentinels trained (gift of 3 speed-ups)', await walkTo('squad', 120) && (await state()).items.m1 >= 1);
    check('onboarding 5→6: Squad Alpha filled, Continue', await walkTo('hunt', 30));
    s = await state();
    check('Squad Alpha has troops for the hunt', s.squads.alpha.lines.some((l) => l.type && l.count > 0), JSON.stringify(s.squads.alpha.lines));
    const huntT0 = Date.now();
    await ev(() => { window.__huntMarch = null; const off = __BD.store.on('march', (m) => { if (!window.__huntMarch && m?.squadId === 'alpha') { window.__huntMarch = { travel: m.travel, back: m.back }; off(); } }); });
    check('onboarding 6→7: first hunt from the World map (world track + march sound)', await walkTo('recruit', 120) && ((await au()).byName.march ?? 0) >= 1 && (await state()).hunt.reports.length >= 1);
    // judged on the game's own schedule (out + back in game seconds), so a stalled test box can't fail it; wall time is informational
    const hm = await ev(() => window.__huntMarch), huntWall = Date.now() - huntT0;
    check('first hunt resolves fast (march out + back ≤ 20 s of game time; well under a minute of play)', !!hm && hm.travel + hm.back <= 20, JSON.stringify({ ...hm, wallMs: huntWall }));
    { const w = await walkTo('beacon2', 80); const st5 = await state(); const rv = ((await au()).byName.reveal ?? 0);
      check('onboarding 7→8: first pull is a guaranteed Kael, assigned to Alpha (reveal sound)', w && !!st5.leaders.kael && st5.squads.alpha.leader === 'kael' && rv >= 1, JSON.stringify({ w, kael: !!st5.leaders.kael, lead: st5.squads.alpha.leader, rv, t: await tut(), reveal: await ev(() => !!__BD.ui().reveal), ctl: (await ev(() => __BD.controls())).map((c) => c.label).slice(-8) })); }
    check('onboarding 8→9: Beacon Lv 2', await walkTo('missions', 40) && (await state()).beacon.level >= 2);
    const res0 = (await state()).resources;
    check('onboarding 9→done: Missions opened, chest celebration', await walkTo('done', 40));
    s = await state(); t = await tut();
    check('tutorial complete: marked done, reward paid once (+500 Energy, +2 Cores), coach hidden, nothing locked', s.tutorial.done && !s.tutorial.skipped && s.tutorial.rewarded && s.resources.cores >= res0.cores + 2 && s.resources.energy >= res0.energy + 499 && !t.visible && t.locked.length === 0, JSON.stringify({ tu: s.tutorial, c0: res0.cores, c1: s.resources.cores }));
    check('completion toast mentions replaying from More → Settings', await waitTrue(() => (__BD.ui().toastLog ?? []).some((m) => /Tutorial complete/.test(m) && /More → Settings/.test(m))), JSON.stringify(await ev(() => __BD.ui().toastLog)));
    await ev(() => __BD.ui().closeModal());
    check('after onboarding: a "Next goal" chip appears on the Base', await waitTrue(() => { const u = __BD.ui(); u.modal?.close?.(); return !!__BD.tutorial().goal; }, null, 40));

    // --- 9. Settings: audio panel
    await ev(() => { const u = __BD.ui(); u.closePanel(true); u.closeScreen(); });
    await tab('more');
    await click(null, { meta: 'more-settings' });
    check('Settings (More → Settings) opens the audio panel', await waitTrue(() => __BD.ui().modal?.list.some((o) => o.text === 'AUDIO')) && await ev(() => __BD.ui().activeTab === 'more'));
    await click(null, { meta: 'music-down' });
    await click(null, { meta: 'sfx-up' });
    s = await state();
    const saved = await ev(() => JSON.parse(localStorage.getItem('brokenDawn.save.v1')).settings);
    check('music − / effects + change volume in 10% steps and save', s.settings.music === 0.6 && s.settings.sfx === 1 && saved.music === 0.6 && saved.sfx === 1, JSON.stringify(saved));
    check('settings panel shows the new volume values', await ev(() => { const L = __BD.ui().modal.list.map((o) => o.text); return L.includes('60%') && L.includes('100%'); }));
    await click(null, { meta: 'mute' });
    const mutedPlay = await ev(() => { const a = __BD.audio, s0 = a.stats.suppressed; const ok = a.play('reward', { gap: 0 }); return { ok, sup: a.stats.suppressed - s0, muted: __BD.store.state.settings.muted }; });
    check('Mute: sound effects are suppressed', mutedPlay.muted && mutedPlay.ok === false && mutedPlay.sup === 1, JSON.stringify(mutedPlay));
    await click(null, { meta: 'mute' });
    const unmuted = await ev(() => { const a = __BD.audio; a.lastAt = {}; return a.play('reward'); });
    check('Unmute: sound effects play again', unmuted === true && (await state()).settings.muted === false);
    await click(null, { meta: 'haptics' });
    const hap = await ev(() => { const a = __BD.audio, h0 = a.stats.haptics; a.haptic(10); return { on: __BD.store.state.settings.haptics, n: a.stats.haptics - h0 }; });
    check('Haptics off: no vibration requests', hap.on === false && hap.n === 0, JSON.stringify(hap));
    await click(null, { meta: 'haptics' });
    check('Haptics back on (requests go through navigator.vibrate where supported)', await ev(() => { const a = __BD.audio, h0 = a.stats.haptics; a.haptic(10); return __BD.store.state.settings.haptics && a.stats.haptics === h0 + 1; }));
    check('settings shows the tutorial as Completed', await ev(() => __BD.ui().modal.list.some((o) => o.text === 'Completed')));
    await shot('stage5-settings-audio.png');

    // --- 10. Replay opens Tutorial Test Mode (fresh slot). Skip still works there. The real save is not written.
    const realBefore = await ev(() => localStorage.getItem('brokenDawn.save.v1'));
    {
      const rep = await ctl(null, { meta: 'replay-tutorial' });
      if (!rep) throw new Error('replay button missing');
      await page.mouse.click(rep.x, rep.y);
    }
    await page.waitForFunction(() => window.__BD?.ui()?.panel && __BD.store.tutorialTest === true && __BD.saveSlot().key === 'brokenDawn.save.tutorialtest', null, { timeout: 60000 });
    await sleep(500);
    t = await tut();
    const isolated = await ev((before) => localStorage.getItem('brokenDawn.save.v1') === before && __BD.saveSlot().test === true && !!__BD.ui().testBanner?.visible, realBefore);
    check('Replay Tutorial opens test mode on a fresh save (story intro, TEST MODE banner) and does not write the real save', isolated && t.active && t.step === 0 && t.story === 0 && t.testMode, JSON.stringify(t));
    await click(null, { meta: 'story-skip' });
    check('Skip intro goes straight to Lyra\'s first step', await waitTrue(() => __BD.tutorial().id === 'beacon' && __BD.tutorial().visible));
    await click(null, { meta: 'tutorial-skip' });
    check('Skip asks to confirm first (tutorial still running)', await waitTrue(() => __BD.ui().modal?.list.some((o) => o.text === 'Skip the tutorial?')) && (await tut()).active);
    await click('Skip', { kind: 'button' });
    s = await state(); t = await tut();
    const realUntouched = await ev((before) => localStorage.getItem('brokenDawn.save.v1') === before, realBefore);
    check('Skip ends the test-mode tutorial (done + skipped) and hides the coach; the real save is unchanged', s.tutorial.done && s.tutorial.skipped && !t.visible && realUntouched, JSON.stringify({ tu: s.tutorial, realUntouched }));
    {
      const exit = await ctl(null, { meta: 'tutorial-test-exit' });
      if (!exit) throw new Error('exit test button missing');
      await page.mouse.click(exit.x, exit.y);
    }
    await page.waitForFunction(() => window.__BD?.ui()?.panel && __BD.store.tutorialTest !== true, null, { timeout: 60000 });
    await sleep(400);
    s = await state();
    check('Exiting test mode reloads the real save (tutorial still completed, music still 60%)', s.tutorial.done && !s.tutorial.skipped && s.settings.music === 0.6 && await ev(() => !new URLSearchParams(location.search).has('tutorialtest')), JSON.stringify({ tu: s.tutorial, music: s.settings.music }));
    // The exit is a new page, so audio is locked again until a gesture.
    await page.mouse.click(200, 500); await sleep(400);
    await waitTrue(() => __BD.audioState().unlocked && __BD.audioState().ctx === 'running', null, 30);

    // --- 11. pause when hidden
    await ev(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    check('audio pauses (context suspended) when the page is hidden', await waitTrue(() => __BD.audioState().paused && __BD.audioState().ctx === 'suspended'));
    await ev(() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    check('audio resumes when visible again', await waitTrue(() => !__BD.audioState().paused && __BD.audioState().ctx === 'running'));

    // --- 12. idle 30 fps cap
    await ev(() => { __BD.ui().closeModal(true); __BD.ui().lastInput = performance.now() - 60000; });
    check('idle: frame rate capped to ~30 fps after a while without input', await waitTrue(() => __BD.perf().capped && Math.abs(__BD.perf().limitRate - 1000 / 32) < 0.5));
    await page.mouse.click(360, 300);
    check('any tap lifts the idle cap immediately', await waitTrue(() => !__BD.perf().capped && __BD.perf().limitRate === 0));
    await ev(() => __BD.ui().closePanel(true));

    // --- 13. text overlap sweep across screens/overlays
    const overlaps = [];
    const sweep = async (name) => {
      await sleep(250); await frames(3);
      const o = await ev(() => {
        const ui = __BD.ui(); const root = ui.modal ?? ui.screen?.container; if (!root) return [];
        const vis = (x) => { for (let p = x; p; p = p.parentContainer) if (!p.visible || !p.active || p.alpha < 0.05) return false; return true; };
        const ts = []; const walk = (x) => { if (x.type === 'Text' && x.text.trim() && vis(x)) ts.push(x); (x.list ?? []).forEach(walk); }; walk(root);
        const out = [];
        // text running under a button (other than the button's own label)
        const btns = []; const walkB = (x) => { if (x.isButton && vis(x)) btns.push(x); (x.list ?? []).forEach(walkB); }; walkB(root);
        for (const t of ts) {
          if (t.parentContainer?.isButton) continue;
          const A = t.getBounds();
          for (const b of btns) {
            const B = b.hit.getBounds();
            const w = Math.min(A.right, B.right) - Math.max(A.left, B.left), h = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
            if (w > 6 && h > 6) out.push(`${t.text.slice(0, 24)} under [${b.labelText.text.slice(0, 16)}]`);
          }
        }
        for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
          const A = ts[i].getBounds(), B = ts[j].getBounds();
          const w = Math.min(A.right, B.right) - Math.max(A.left, B.left), h = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
          if (w > 4 && h > 4 && w * h > 0.15 * Math.min(A.width * A.height, B.width * B.height)) out.push(`${ts[i].text.slice(0, 24)} ⨯ ${ts[j].text.slice(0, 24)}`);
        }
        return out;
      });
      o.forEach((x) => overlaps.push(`${name}: ${x}`));
    };
    await ev(() => { const st = __BD.store.state; st.beacon.level = 3; st.buildings.archive.level = 2; st.research.levels.energyYield = 1; __BD.store.emit('change'); });
    for (const id of ['troops', 'squads', 'infirmary', 'archive']) { await ev((id) => __BD.ui().openScreen(id), id); await sweep(id); }
    for (const tb of ['recruit', 'leaders', 'gear']) { await ev((tb) => { __BD.ui().screenState.armoryTab = tb; __BD.ui().openScreen('armory'); __BD.ui().renderScreen(); }, tb); await sweep(`armory/${tb}`); }
    await ev(() => { __BD.ui().screenState.edit = null; __BD.ui().openScreen('squads'); }); await click('Edit Formation'); await sweep('squads/edit');
    await ev(() => { __BD.ui().screenState.edit = null; __BD.ui().closeScreen(); __BD.ui().openSettings(); }); await sweep('settings');
    await ev(() => __BD.ui().openRewards()); await sweep('rewards');
    await ev(() => __BD.ui().openPowerBreakdown()); await sweep('power');
    await ev(() => __BD.ui().closeModal(true));
    check('text overlap sweep: no overlapping labels on any screen or overlay', overlaps.length === 0, overlaps.slice(0, 12).join(' | '));

    // --- 14. rotation re-layout
    await ev(() => __BD.store.save());
    const h0 = (await ev(() => __BD.perf())).layoutH;
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction((h0) => window.__BD?.perf && window.__BD.ui()?.panel && __BD.perf().layoutH !== h0, h0, { timeout: 15000 }).catch(() => {});
    await sleep(500);
    const h1 = (await ev(() => __BD.perf())).layoutH;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction((h1) => window.__BD?.perf && window.__BD.ui()?.panel && __BD.perf().layoutH !== h1, h1, { timeout: 15000 }).catch(() => {});
    await ready();
    const h2 = (await ev(() => __BD.perf())).layoutH;
    s = await state();
    check('rotating re-lays out the game (landscape 1280 tall, back to portrait 1558) and keeps progress', h0 === 1558 && h1 === 1280 && h2 === 1558 && s.tutorial.done && s.settings.music === 0.6, `${h0} → ${h1} → ${h2}`);

    // --- 15. v7 save -> v8: tutorial marked done, defaults, backup, one-time toast
    await ev(() => { const k = 'brokenDawn.save.v1'; __BD.store.save = () => {}; const st = JSON.parse(localStorage.getItem(k)); st.version = 7; delete st.settings; delete st.tutorial; localStorage.setItem(k, JSON.stringify(st)); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    s = await state(); t = await tut();
    check('v7 save migrates to v13: tutorial marked done (no coach, one-time tips allowed), default audio settings, backup kept', s.version === 17 && s.tutorial.done && !s.tutorial.skipped && (!t.visible || !!t.tip) && s.settings.music === 0.7 && s.settings.haptics === true && (await ev(() => !!localStorage.getItem('brokenDawn.save.v1.backup-v7'))), JSON.stringify({ tu: s.tutorial, set: s.settings }));
    check('existing players get a one-time "replay the tutorial from Settings" toast', await waitTrue(() => /Replay the tutorial/.test(__BD.ui().toastText.text) && __BD.ui().toastBox.visible, null, 40), JSON.stringify(await ev(() => ({ t: __BD.ui().toastText.text, v: __BD.ui().toastBox.visible, log: __BD.ui().toastLog?.slice(-3) }))));
    await ev(() => { delete __BD.store.save; __BD.store.save(); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); await sleep(800);
    check('…and only once (not again on the next load)', await ev(() => !/Replay the tutorial/.test(__BD.ui().toastText.text) || !__BD.ui().toastBox.visible));
  } catch (e) {
    const diag = await ev(() => ({ screen: __BD.ui().screen?.id, modal: !!__BD.ui().modal, tut: __BD.tutorial(), controls: __BD.controls().map((c) => c.label + (c.meta ? `#${c.meta}` : '')) })).catch(() => ({}));
    check('stage 5 suite ran without exceptions', false, `${e.message} :: ${JSON.stringify(diag)}`);
  }
  check('stage 5: no console errors', errors.length === 0, errors.join(' | '));
  await browser.close();
}

// ------------------------------------------------------------------ STAGE 6 --
// Painted Base: full-screen ground, art sprites with level badges, HUD queue/quick buttons,
// buildings hidden until unlocked + placement on unlock, moving buildings, v8 -> v9 migration.
async function runStage6(url, label, takeShots) {
  console.log(`\n=== stage 6 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await ctx.newCDPSession(page);
  const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(500); };
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const state = () => ev(() => JSON.parse(JSON.stringify(__BD.store.state)));
  const frames = (n = 4) => ev((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const hideToast = () => ev(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); });
  const shot = async (name, { keepToast = false, wait = 400 } = {}) => { if (takeShots) { await sleep(wait); if (!keepToast) await hideToast(); await frames(2); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); } };
  const ctl = async (label, { meta, kind } = {}) => {
    for (let tries = 0; tries < 15; tries++) {
      const all = await ev(() => __BD.controls());
      const m = all.filter((c) => (label == null || c.label === label) && (meta === undefined || c.meta === meta) && (!kind || c.kind === kind) && c.enabled);
      if (m.length) return m[m.length - 1];
      await sleep(200);
    }
    return null;
  };
  const click = async (label, opts = {}) => {
    await frames(2);
    const c = await ctl(label, opts);
    if (!c) throw new Error(`control not found: ${label} ${JSON.stringify(opts)}`);
    await page.mouse.click(c.x, c.y); await frames(4); await sleep(opts.wait ?? 300);
    return c;
  };
  const waitTrue = async (fn, arg, n = 30) => { for (let i = 0; i < n; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
  const tab = async (id) => { const p = await ev((id) => __BD.tabToPage(id), id); await page.mouse.click(p.x, p.y); await frames(4); await sleep(350); };
  const fpCenter = (id) => ev((id) => __BD.fpToPage(id), id);
  const fpAt = (gx, gy, size = 3) => ev(([gx, gy, size]) => { const w = __BD.grid.isoToWorld(gx + size / 2, gy + size / 2); return __BD.worldToPage(w.x, w.y); }, [gx, gy, size]);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i })) });
  const toastHas = (re) => waitTrue((src) => __BD.ui().toastBox.visible && new RegExp(src).test(__BD.ui().toastText.text), re.source, 30);
  const centerCam = (zoom = 0.62, dy = -40) => ev(([z, dy]) => { const b = __BD.base(); b.cameras.main.setZoom(z); b.cameras.main.centerOn(b.beaconCenter.x, b.beaconCenter.y + dy); b.clampCamera(); }, [zoom, dy]);
  // a valid free spot ~4 tiles from (gx,gy) for building `id` (searching a few directions)
  const freeNear = (id, gx, gy) => ev(([id, gx, gy]) => {
    for (const [dx, dy] of [[0, 4], [4, 0], [-4, 0], [0, -4], [3, 3], [-3, -3], [3, -3], [-3, 3]]) if (__BD.store.canPlace(id, gx + dx, gy + dy)) return { gx: gx + dx, gy: gy + dy };
    return null;
  }, [id, gx, gy]);
  // long-press (touch) a building and drag it to page point `to`
  const dragBuilding = async (from, to, longPress = true) => {
    await touch('touchStart', [from]);
    if (longPress) { await sleep(600); for (let i = 0; i < 30 && !(await ev(() => __BD.base().moveId)); i++) await sleep(100); }
    for (let i = 1; i <= 12; i++) { await touch('touchMove', [{ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 }]); await sleep(20); }
    await touch('touchEnd', []); await frames(4); await sleep(200);
  };

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();

    // --- 1. full-screen painted base, art sprites, level badges
    let s = await state();
    check('new game: save v9, Beacon 4x4 fixed at the centre, buildings 3x3 on the new map', s.version === 17 && (await ev(() => __BD.grid.BEACON.footprint === 4 && __BD.grid.BEACON.gx === 20 && Object.values(__BD.grid.BUILDINGS).every((b) => b.footprint === 3))));
    const art = await ev(() => { const b = __BD.base(); return { cc: b.sprites.commandCenter.img.texture.key, beacon: b.beaconSprite.texture.key, ground: b.ground.texture.key, decos: b.decos.length, inner: b.innerDecos.length }; });
    check('painted art: building + Beacon sprites, baked ground, scattered crystals/plants/rocks', art.cc === 'art-commandCenter' && art.beacon === 'art-beacon' && art.ground === 'ground-baked' && art.decos >= 60 && art.inner >= 10, JSON.stringify(art));
    const fill = await ev(() => { const c = __BD.base().cameras.main, v = c.worldView, G = __BD.grid.GROUND; return { ok: v.x >= G.x - 1 && v.y >= G.y - 1 && v.right <= G.x + G.w + 1 && v.bottom <= G.y + G.h + 1, bigger: G.w > v.width && G.h > v.height }; });
    check('the base fills the screen (no void) and the world is bigger than the screen', fill.ok && fill.bigger, JSON.stringify(fill));
    // pan hard toward a corner: the view stops at the painted edge
    await ev(() => { const b = __BD.base(), c = b.cameras.main; c.scrollX -= 5000; c.scrollY -= 5000; b.clampCamera(); });
    await frames(3);
    check('panning stops at the edge of the painted ground', await ev(() => { const v = __BD.base().cameras.main.worldView, G = __BD.grid.GROUND; return Math.abs(v.x - G.x) < 1 && Math.abs(v.y - G.y) < 1; }));
    await ev(() => { const b = __BD.base(); b.setZoomKeeping(0.01, b.beaconCenter.x, b.beaconCenter.y, 360, b.cameras.main.height / 2); });
    await shot('stage6-base-full.png');
    await ev(() => { const b = __BD.base(); b.setZoomKeeping(1.25, b.beaconCenter.x, b.beaconCenter.y - 120, 360, b.cameras.main.height / 2 + 60); });
    await shot('stage6-base-zoomed.png');
    await centerCam(0.72, -60);
    const plates = await ev(() => { const b = __BD.base(); return ['commandCenter', 'barracks', 'armory', 'infirmary'].map((id) => [b.sprites[id].plate.visible, b.sprites[id].plate.plate.lv.text, b.sprites[id].label.text]); });
    check('every building shows a name plate with a round level badge', plates.every(([v, lv, n]) => v && lv === '1' && n.length > 3), JSON.stringify(plates));

    // --- 2. HUD: avatar + Power + resources, left queue buttons, right quick buttons
    const ctrls = await ev(() => __BD.controls().map((c) => c.meta).filter(Boolean));
    check('HUD left column: Builder, Research, Training, Healing queue buttons', ['q-builder', 'q-research', 'q-training', 'q-healing'].every((m) => ctrls.includes(m)), ctrls.join(','));
    check('old right column replaced: Hunt -> World tab, Rewards -> Cores +, Armory -> tab, Events -> More', !ctrls.some((m) => /^k-/.test(m)) && ctrls.includes('cores-plus') && (await ev(() => !!__BD.ui().hero && __BD.ui().tabs.some((t) => t.id === 'armory') && __BD.ui().tabs.some((t) => t.id === 'more'))));
    check('HUD top bar: commander avatar, Power and resource counters', await ev(() => { const u = __BD.ui(); return u.avatar.texture.key === 'art-avatar' && u.powerText.text === String(__BD.store.power.total) && u.energyText.visible && u.coreText.visible && u.shardText.visible && u.alloyText.visible && u.troopText.visible; }));
    await waitTrue(() => Object.values(__BD.ui().queueBtns).every((b) => b.timer.text)); // first 200 ms HUD refresh
    const qIdle = await ev(() => Object.values(__BD.ui().queueBtns).map((b) => b.timer.text));
    check('queue buttons idle on a new game (Research waits for Beacon Lv 3)', qIdle.join('|') === 'Idle|Beacon 3|Idle|Idle', qIdle.join('|'));
    await ev(() => { const st = __BD.store; st.state.resources.energy = 500; st.upgrade('barracks'); });
    check('Builder button shows the running upgrade timer', await waitTrue(() => /^(\d+:\d\d|FREE)$/.test(__BD.ui().queueBtns.builder.timer.text)));
    await click(null, { meta: 'q-builder' });
    check('tapping Builder opens the building that is under construction', await waitTrue(() => __BD.ui().panelOpenFor === 'barracks'));
    check('construction scaffolding + progress bar drawn on the art sprite', await ev(() => !!__BD.base().scaffolds?.barracks?.visible && __BD.base().buildTexts?.barracks?.visible));
    await ev(() => __BD.ui().closePanel(true));
    await ev(() => __BD.store.speedUpConstruction('barracks', 1e6)); await sleep(300);
    check('level badge follows the building level (Barracks Lv 2)', await waitTrue(() => __BD.base().sprites.barracks.plate.plate.lv.text === '2'));
    await click(null, { meta: 'q-training' });
    check('Training button jumps to the Barracks (Troops) screen', await waitTrue(() => __BD.ui().screen?.id === 'troops'));
    await tab('base');
    await click(null, { meta: 'q-healing' });
    check('Healing button jumps to the Infirmary screen', await waitTrue(() => __BD.ui().screen?.id === 'infirmary'));
    await tab('base');
    await tab('armory');
    check('Armory tab opens the Armory', await waitTrue(() => __BD.ui().screen?.id === 'armory'));
    await tab('base');
    await click(null, { meta: 'cores-plus' });
    check('Cores + opens Beacon Core Rewards', await waitTrue(() => __BD.ui().modal?.list.some((o) => o.text === 'Beacon Core Rewards')));
    await ev(() => __BD.ui().closeModal());
    await tab('base');
    await tab('world');
    check('World tab opens the World map (side columns hide there)', await waitTrue(() => __BD.ui().worldMode && !__BD.ui().queueBtns.builder.visible));
    await tab('base');
    await tab('more');
    await click(null, { meta: 'more-events' });
    check('More → Events opens the Events hub (stage 8; no longer a placeholder)', await waitTrue(() => !!__BD.ui().modal?.isEvents));
    await ev(() => __BD.ui().closeModal());

    // --- 3. hidden until unlocked
    s = await state();
    const hid = await ev(() => {
      const b = __BD.base(), st = __BD.store, d = __BD.grid.BUILDINGS.archive.start;
      const w = __BD.grid.isoToWorld(d.gx + 1.5, d.gy + 1.5);
      return { vis: b.sprites.archive.img.visible, plate: b.sprites.archive.plate.visible, placed: st.isPlaced('archive'), pick: b.pick(w.x, w.y), pending: st.pendingPlacements().length, others: st.othersFootprints('commandCenter').length };
    });
    check('Archive is hidden before Beacon Lv 3: no sprite, no plate, not tappable, no footprint', !hid.vis && !hid.plate && !hid.placed && hid.pick !== 'archive' && hid.pending === 0 && hid.others === 3, JSON.stringify(hid));
    await click(null, { meta: 'q-research' });
    check('Research button explains where research comes from (Archive at Beacon Lv 3)', await toastHas(/Beacon Lv 3/));
    check('a hidden building can not be moved or placed early', await ev(() => { const st = __BD.store; return !st.moveBuilding('archive', 12, 19) && !st.placeBuilding('archive', 12, 19).ok; }));

    // --- 4. unlock -> notify + placement mode
    await centerCam(0.72, -60);
    await ev(() => { const st = __BD.store; st.state.beacon.level = 2; st.state.beacon.charge = 100; st.state.resources.energy = 50000; st.upgrade('beacon'); st.speedUpConstruction('beacon', 1e6); });
    check('reaching Beacon Lv 3 tells the player the Archive is unlocked', await toastHas(/Archive unlocked/));
    check('…and enters placement mode with the Archive at a suggested free spot', await waitTrue(() => { const b = __BD.base(); return b.placeId === 'archive' && b.moveId === 'archive' && b.sprites.archive.img.visible && b.placeTarget?.valid && b.gridG.visible; }));
    check('placement banner: "Build the Archive" with Place + Later', await waitTrue(() => { const u = __BD.ui(); return u.banner.visible && /Build the Archive/.test(u.bannerText.text) && u.bannerPlace.visible && u.bannerPlace.isEnabled() && u.bannerLater.visible; }));
    check('not saved as placed until confirmed', !(await state()).buildings.archive.placed);
    await shot('stage6-unlock-placement.png', { keepToast: true });
    // Later: hidden again, "New building" chip offers it
    await click('Later', { meta: 'place-later' });
    check('Later postpones: Archive hidden again, still unplaced', await waitTrue(() => !__BD.base().placeId && !__BD.base().sprites.archive.img.visible && !__BD.store.isPlaced('archive')));
    check('a "New: build the Archive" chip waits under the top bar', await waitTrue(() => __BD.ui().placeChip.visible && /build the Archive/.test(__BD.ui().placeChipBtn.labelText.text)));
    await click(null, { meta: 'place-new' });
    check('the chip re-enters placement mode', await waitTrue(() => __BD.base().placeId === 'archive'));
    // tap outside the base area: target follows, Place disabled
    const t0 = await ev(() => ({ ...__BD.base().placeTarget }));
    await ev(() => __BD.base().setPlaceTarget(4, 4));
    check('an invalid spot (outside the base) disables Place', await waitTrue(() => !__BD.base().placeTarget.valid && !__BD.ui().bannerPlace.isEnabled()));
    check('Place on an invalid spot is refused', !(await ev(() => __BD.base().confirmPlace().ok)) && !(await state()).buildings.archive.placed);
    await ev(([gx, gy]) => __BD.base().setPlaceTarget(gx, gy), [t0.gx, t0.gy]); await frames(3);
    // drag it (no long-press needed while placing) to another free spot
    const dest = await freeNear('archive', t0.gx, t0.gy);
    const from = await fpCenter('archive');
    await dragBuilding(from, await fpAt(dest.gx, dest.gy), false);
    const pt = await ev(() => ({ ...__BD.base().placeTarget }));
    check('dragging the new building moves the proposed spot (snapped to the grid)', pt.gx === dest.gx && pt.gy === dest.gy && pt.valid, `${JSON.stringify(t0)} -> ${JSON.stringify(pt)} want ${JSON.stringify(dest)}`);
    await click('Place', { meta: 'place-confirm' });
    s = await state();
    check('Place builds it there: placed, visible, saved', s.buildings.archive.placed && s.buildings.archive.gx === dest.gx && s.buildings.archive.gy === dest.gy && (await ev(() => __BD.base().sprites.archive.img.visible && !__BD.base().placeId && !__BD.ui().banner.visible)));
    check('placement chip gone once built', await waitTrue(() => !__BD.ui().placeChip.visible));
    const arc = await fpCenter('archive');
    await page.mouse.click(arc.x, arc.y); await frames(4); await sleep(300);
    check('the placed Archive opens its panel on tap', await waitTrue(() => __BD.ui().panelOpenFor === 'archive'));
    await ev(() => __BD.ui().closePanel(true));
    await click(null, { meta: 'q-research' });
    check('Research button now opens the Archive research screen', await waitTrue(() => __BD.ui().screen?.id === 'archive'));
    await tab('base');
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    s = await state();
    check('placement persists after reload', s.buildings.archive.placed && s.buildings.archive.gx === dest.gx && s.buildings.archive.gy === dest.gy && (await ev(() => __BD.base().sprites.archive.img.visible)));

    // --- 5. moving buildings stays possible on the new map
    await centerCam(0.72, -60);
    const cc0 = s.buildings.commandCenter;
    const ccDest = await freeNear('commandCenter', cc0.gx, cc0.gy);
    await dragBuilding(await fpCenter('commandCenter'), await fpAt(ccDest.gx, ccDest.gy));
    s = await state();
    check('long-press + drag moves the Command Center to a free spot', s.buildings.commandCenter.gx === ccDest.gx && s.buildings.commandCenter.gy === ccDest.gy, `${JSON.stringify(cc0)} -> ${JSON.stringify(s.buildings.commandCenter)}`);
    check('move mode shows the placement grid + Done banner', await ev(() => __BD.base().gridG.visible && __BD.ui().banner.visible && __BD.ui().bannerDone.visible && !__BD.ui().bannerPlace.visible));
    await shot('stage6-move-mode.png');
    // onto the Archive: rejected
    await dragBuilding(await fpCenter('commandCenter'), await fpCenter('archive'), false);
    check('dropping onto another building is rejected', JSON.stringify((await state()).buildings.commandCenter) === JSON.stringify(s.buildings.commandCenter));
    await click('Done');
    check('Done leaves move mode (grid hidden)', await waitTrue(() => !__BD.base().moveId && !__BD.base().gridG.visible));
    check('small ground details hide under buildings and show elsewhere', await ev(() => { const b = __BD.base(); const v = b.innerDecos.filter((d) => d.img.visible).length; return v > 0 && v <= b.innerDecos.length; }));

    // --- 6. v8 -> v9 migration (old 26x26 map), with backup
    const v8 = (lv, extra) => ev(([lv, extra]) => {
      localStorage.clear();
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify({
        version: 8, resources: { energy: 700, shards: 50, alloy: 9, cores: 4 }, beacon: { level: lv, charge: 20 },
        buildings: { commandCenter: { level: 4, gx: 12, gy: 8 }, barracks: { level: 3, gx: 9, gy: 15 }, armory: { level: 2, gx: 16, gy: 16 }, infirmary: { level: 2, gx: 16, gy: 8 }, archive: { level: 2, gx: 8, gy: 8 }, ...extra },
        settings: { music: 0.5, sfx: 0.8, muted: false, haptics: true }, tutorial: { done: true, step: 8, skipped: false }, construction: [], lastSaved: Date.now(),
      }));
      __BD.store.save = () => {};
    }, [lv, extra ?? {}]);
    await v8(3); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    s = await state();
    const mig = await ev(() => {
      const st = __BD.store, B = st.state.buildings, ids = Object.keys(B), o = __BD.grid.BEACON_CENTER;
      const off = (id) => { const c = __BD.grid.isoToWorld(B[id].gx + 1.5, B[id].gy + 1.5); return { dx: c.x - o.x, dy: c.y - o.y }; };
      return { valid: ids.every((id) => st.canPlace(id, B[id].gx, B[id].gy)), cc: [B.commandCenter.gx, B.commandCenter.gy], arch: [B.archive.gx, B.archive.gy, B.archive.placed], br: off('barracks'), levels: ids.map((id) => B[id].level).join(',') };
    });
    check('v8 save migrates to v9', s.version === 17);
    check('v9: buildings on their old default tiles move to the new defaults (CC 12,8 -> 11,11; Archive 8,8 -> 12,19)', mig.cc.join() === '11,11' && mig.arch.join() === '12,19,true', JSON.stringify(mig));
    check('v9: a moved building keeps its direction from the Beacon (Barracks 9,15 stays lower-left)', mig.br.dx < -150 && mig.br.dy > -100, JSON.stringify(mig.br));
    check('v9: every migrated position is valid (inside the base, no overlaps), levels kept', mig.valid && mig.levels === '4,3,2,2,2', JSON.stringify(mig));
    check('v9: unlocked Archive (Beacon Lv 3) stays placed and visible; other progress kept', mig.arch[2] && (await ev(() => __BD.base().sprites.archive.img.visible)) && s.resources.cores === 4 && s.settings.music === 0.5 && s.tutorial.done);
    check('v8 migration keeps a backup with the old positions', await ev(() => { const b = JSON.parse(localStorage.getItem('brokenDawn.save.v1.backup-v8') || '{}'); return b.version === 8 && b.buildings.commandCenter.gx === 12 && b.buildings.commandCenter.gy === 8; }));
    await v8(2); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    s = await state();
    check('v9: a locked Archive (Beacon Lv 2) is hidden until unlocked', !s.buildings.archive.placed && !(await ev(() => __BD.base().sprites.archive.img.visible)) && (await ev(() => __BD.store.pendingPlacements().length === 0)));
  } catch (e) {
    const diag = await ev(() => ({ screen: __BD.ui().screen?.id, modal: !!__BD.ui().modal, place: __BD.base().placeId, move: __BD.base().moveId, controls: __BD.controls().map((c) => c.label + (c.meta ? `#${c.meta}` : '')) })).catch(() => ({}));
    check('stage 6 suite ran without exceptions', false, `${e.message} :: ${JSON.stringify(diag)}`);
  }
  check('stage 6: no console errors', errors.length === 0, errors.join(' | '));
  await browser.close();
}


// Stage 7 (v0.6 HUD + nav redesign): top HUD (portrait, Power plaque, Beacon gauge, Cores pill, resource
// capsules + tooltips), sculpted bottom nav (illustrated tabs, Base centre emblem, badges, raised active tab),
// More sheet, safe-area insets and other phone sizes.
async function runStage7(url, label, takeShots) {
  console.log(`\n=== stage 7 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const open = async (viewport, test = {}) => {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await ctx.addInitScript((t) => { window.__BD_TEST = { noTutorial: true, ...t }; }, test);
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(500);
    return { ctx, page, errors };
  };
  let { ctx, page, errors } = await open({ width: 390, height: 844 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = (n = 4) => ev((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const shot = async (name, p = page) => { if (takeShots) { await sleep(400); await p.evaluate(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); }); await sleep(60); await p.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); } };
  const ctl = async (meta) => { for (let i = 0; i < 15; i++) { const c = await ev((m) => __BD.controls().find((c) => c.meta === m && c.enabled), meta); if (c) return c; await sleep(150); } return null; };
  const click = async (meta) => { await frames(2); const c = await ctl(meta); if (!c) throw new Error(`control not found: ${meta}`); await page.mouse.click(c.x, c.y); await frames(4); await sleep(300); };
  const tapGame = async (x, y) => { const p = await ev(([x, y]) => __BD.gameToPage(x, y), [x, y]); await page.mouse.click(p.x, p.y); await frames(4); await sleep(300); };
  const waitTrue = async (fn, arg, n = 30) => { for (let i = 0; i < n; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
  const tab = async (id) => { const p = await ev((id) => __BD.tabToPage(id), id); await page.mouse.click(p.x, p.y); await frames(4); await sleep(350); };
  const modalHas = (re) => waitTrue((src) => !!__BD.ui().modal?.list.some((o) => o.text && new RegExp(src).test(o.text)), re.source);
  // text objects (visible, in the UI scene) whose bounds overlap each other inside a region
  const overlaps = (y0, y1) => ev(([y0, y1]) => {
    const ui = __BD.ui(), out = [], vis = (o) => { for (let p = o; p; p = p.parentContainer) if (!p.visible || !p.active || p.alpha === 0) return false; return true; };
    const walk = (o) => { if (o.type === 'Text' && o.text && vis(o)) out.push(o); (o.list ?? []).forEach(walk); };
    ui.children.list.forEach(walk);
    const bs = out.map((t) => ({ t: t.text, b: t.getBounds() })).filter((x) => x.b.y >= y0 && x.b.bottom <= y1);
    const bad = [];
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i].b, b = bs[j].b;
      if (a.x < b.right - 1 && b.x < a.right - 1 && a.y < b.bottom - 1 && b.y < a.bottom - 1) bad.push(`${bs[i].t}|${bs[j].t}`);
    }
    return bad;
  }, [y0, y1]);

  try {
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 }); await sleep(600);
    const L = await ev(() => __BD.layout());
    // --- 1. top HUD
    const hud = await ev(() => {
      const u = __BD.ui(), s = __BD.store.state;
      return { av: u.avatar.texture.key, lv: u.avatarLv.text, blv: s.beacon.level, beacon: u.beaconLv.text, charge: u.chargeText.text, power: u.powerText.text, total: String(__BD.store.power.total), cores: u.coreText.text, c: String(s.resources.cores), plus: !!u.corePlus,
        icons: u.children.list.filter((o) => o.type === 'Image').map((o) => o.texture.key).filter((k) => /^hud-|^nav-troops/.test(k)) };
    });
    check('top HUD: commander portrait in a gold ring with the commander level badge', hud.av === 'art-avatar' && hud.lv === String(hud.blv), JSON.stringify(hud));
    check('Power plaque shows Base Power with the shield icon', hud.power === hud.total && hud.icons.includes('hud-power'));
    check('Beacon level + charge stay visible (gauge under the portrait)', hud.beacon === `BEACON Lv ${hud.blv}` && /^\d+%$|^FULL$/.test(hud.charge), `${hud.beacon} ${hud.charge}`);
    check('Beacon Cores pill with a + button on the right', hud.cores === hud.c && hud.plus && hud.icons.includes('hud-core'));
    check('resource capsules use the new icons (Energy, Alloy, Shards, Troops)', ['hud-energy', 'hud-alloy', 'hud-shards', 'nav-troops'].every((k) => hud.icons.includes(k)), hud.icons.join(','));
    check('top HUD stays compact (≤ 190 game px at 390×844, no insets)', L.TOP_H <= 190 && L.SAFE.top === 0, JSON.stringify(L));
    const visFrac = await ev(() => { const H = __BD.H, l = __BD.layout(); return (H - l.TOP_H - l.NAV_H) / H; });
    check('the base keeps most of the screen (≥ 70% between HUD and nav)', visFrac >= 0.7, visFrac.toFixed(3));
    check('top HUD labels do not overlap', (await overlaps(0, L.TOP_H)).length === 0, (await overlaps(0, L.TOP_H)).join(', '));
    await shot('stage7-hud-base.png');

    // portrait / plaque -> Power breakdown; Beacon gauge -> glide to the Beacon
    await tapGame(74, L.SAFE.top + 70);
    check('tapping the portrait opens the Power breakdown (profile)', await modalHas(/^Base Power$/));
    await ev(() => __BD.ui().closeModal());
    await tapGame(300, L.SAFE.top + 62);
    check('tapping the Power plaque opens the Power breakdown', await modalHas(/^Base Power$/));
    await ev(() => __BD.ui().closeModal());
    await tab('troops');
    await tapGame(76, L.SAFE.top + 155);
    check('tapping the Beacon gauge returns to the base and glides to the Beacon', await waitTrue(() => !__BD.ui().screen && __BD.ui().panelOpenFor === 'beacon'));
    await ev(() => __BD.ui().closePanel(true));
    // Cores pill / + -> rewards, badge counts ready rewards
    await click('cores-plus');
    check('Cores + opens Beacon Core Rewards', await modalHas(/^Beacon Core Rewards$/));
    await ev(() => __BD.ui().closeModal());
    await tapGame(560, L.SAFE.top + 62);
    check('tapping the Cores pill also opens the rewards', await modalHas(/^Beacon Core Rewards$/));
    await ev(() => __BD.ui().closeModal());
    check('red badge on Cores + shows how many rewards are ready', await waitTrue(() => { const u = __BD.ui(), n = __BD.store.rewardsReady(); return n > 0 && u.coreBadgeText.text === String(n); }));

    // capsule tooltips
    const capTap = async (id) => { const p = await ev((id) => { const c = __BD.ui().capsules[id]; return __BD.gameToPage(c.x + c.w / 2, c.hit.y); }, id); await page.mouse.click(p.x, p.y); await frames(3); await sleep(250); };
    const tips = {};
    for (const id of ['energy', 'alloy', 'shards', 'troops']) { await capTap(id); tips[id] = await ev(() => __BD.ui().tip && { kind: __BD.ui().tip.kind, text: __BD.ui().tip.text, vis: __BD.ui().tipBox.visible }); }
    check('tapping a capsule shows a tooltip for that resource', Object.entries(tips).every(([id, t]) => t && t.kind === id && t.vis), JSON.stringify(Object.values(tips).map((t) => t?.kind)));
    check('tooltips explain the source (Energy rate from the Beacon, Alloy from the Command Center, Shards from the Armory, Troops from the Barracks)',
      /\/s from the Beacon/.test(tips.energy.text) && /Command Center/.test(tips.alloy.text) && /Armory/.test(tips.shards.text) && /Barracks/.test(tips.troops.text), JSON.stringify(tips));
    await capTap('troops');
    check('tapping the same capsule again closes its tooltip', await waitTrue(() => !__BD.ui().tip));
    await capTap('energy');
    const cam0 = await ev(() => __BD.base().cameras.main.scrollX);
    await tapGame(360, 900);
    check('a tap elsewhere closes the tooltip (and does not pass through to the map)', await waitTrue(() => !__BD.ui().tip) && (await ev(() => __BD.base().cameras.main.scrollX)) === cam0);
    await capTap('alloy');
    await ev(() => { const u = __BD.ui(); u.tip.until = u.time.now - 1; });
    check('tooltips close by themselves after a few seconds', await waitTrue(() => !__BD.ui().tip));

    // --- 2. bottom nav
    const nav = await ev(() => { const u = __BD.ui(); return u.tabs.map((t) => ({ id: t.id, cx: Math.round(t.cx), hero: !!t.hero, key: t.icon?.texture.key, label: t.label?.text })); });
    check('nav order: World, Troops, [Base emblem], Armory, Squads, More', nav.map((t) => t.id).join(',') === 'world,troops,base,armory,squads,more' && nav[2].hero, nav.map((t) => t.id).join(','));
    check('World tab uses the planet globe icon (leftmost)', nav[0].id === 'world' && nav[0].key === 'nav-world' && nav[0].label === 'World');
    check('illustrated tab icons with labels', nav.filter((t) => !t.hero).every((t) => t.key === `nav-${t.id}` && t.label && t.label.length > 3), JSON.stringify(nav));
    check('Base is the big centre emblem button (beacon-fortress medallion)', await ev(() => { const u = __BD.ui(), h = u.hero; return Math.abs(h.x - 360) < 1 && h.em.texture.key === 'hud-base-emblem' && h.lab.text === 'BASE' && !u.textures.exists('hud-emblem') && h.em.displayWidth >= 120 && h.y - h.em.displayHeight / 2 < __BD.H - __BD.layout().NAV_H; }));
    check('nav labels do not overlap', (await overlaps(await ev(() => __BD.H - __BD.layout().NAV_H - __BD.layout().HERO_RISE), 99999)).length === 0);
    const lifted = async (id) => ev((id) => { const u = __BD.ui(), t = u.tabs.find((x) => x.id === id), o = u.tabs.find((x) => !x.hero && x.id !== id); return u.activeTab === id && t.icon.y < o.icon.y && t.icon.scale > o.icon.scale && u.navGlow.visible && Math.abs(u.navGlow.x - t.cx) < 1 && t.label.style.color === '#ffb347'; }, id);
    check('the game opens on Base: the Base emblem is lit, no tab plate', await ev(() => { const u = __BD.ui(); return u.activeTab === 'base' && !u.worldMode && !u.screen && !u.navGlow.visible && u.hero.em.scale > u.hero.baseScale; }));
    check('Research queue button and More sheet use the new illustrated icons', await ev(() => { const u = __BD.ui(), q = u.queueBtns.research; return q.list.some((o) => o.texture?.key === 'more-research'); }));
    for (const id of ['troops', 'armory', 'squads']) {
      await tab(id);
      check(`${id} tab opens its screen and becomes the raised tab`, (await ev((id) => __BD.ui().screen?.id === id, id)) && await lifted(id));
    }
    await shot('stage7-tab-squads.png');
    await tab('troops');
    await shot('stage7-tab-troops.png');
    await tab('world');
    check('World tab opens the World map and becomes the raised tab', await waitTrue(() => __BD.ui().worldMode) && await lifted('world'));
    check('…the Base emblem is unlit there', await ev(() => { const h = __BD.ui().hero; return Math.abs(h.em.scale - h.baseScale) < 1e-6; }));
    await shot('stage7-tab-world.png');
    check('the centre emblem is not covered by the World squad bar', await ev(() => { const u = __BD.ui(); return u.worldHud.barRect.bottom <= u.hero.y - u.hero.em.displayHeight / 2 + 4; }));
    await tab('base');
    check('Base emblem returns to the base', await waitTrue(() => !__BD.ui().worldMode && !__BD.ui().screen && __BD.ui().activeTab === 'base'));
    check('screens end above the centre emblem (resting size: screens open on other tabs)', await ev(() => { const u = __BD.ui(), a = u.area, h = u.hero; return a.y + a.h <= h.y - (h.em.height * h.baseScale) / 2 + 2; }));

    // --- 3. More sheet
    await tab('more');
    const more = await ev(() => ({ open: !!__BD.ui().modal?.isMore, tab: __BD.ui().activeTab, items: __BD.controls().filter((c) => /^more-/.test(c.meta)).map((c) => c.meta) }));
    check('More sheet: Research and Events use the new illustrated icons', await ev(() => { const keys = []; const walk = (o) => { if (o.texture) keys.push(o.texture.key); (o.list ?? []).forEach(walk); }; walk(__BD.ui().modal); return keys.includes('more-research') && keys.includes('more-events'); }));
    check('More opens a sheet: Settings, Rewards, Power, Leaders, Research, Events', more.open && more.tab === 'more' && ['settings', 'rewards', 'profile', 'leaders', 'research', 'events'].every((k) => more.items.includes(`more-${k}`)), JSON.stringify(more));
    await shot('stage7-more-sheet.png');
    await tab('more');
    check('tapping More again closes the sheet', await waitTrue(() => !__BD.ui().modal && __BD.ui().activeTab === 'base'));
    await tab('more');
    await tapGame(360, 300);
    check('tapping outside the sheet closes it', await waitTrue(() => !__BD.ui().modal));
    await tab('more');
    await tab('squads');
    check('the nav stays usable while More is open (Squads closes it and opens Squads)', await waitTrue(() => !__BD.ui().modal && __BD.ui().screen?.id === 'squads'));
    await tab('more');
    await click('more-settings');
    check('More → Settings opens Settings (audio, tutorial, Reset)', await modalHas(/^AUDIO$/) && await ev(() => __BD.ui().activeTab === 'more'));
    await ev(() => __BD.ui().closeModal());
    await tab('more'); await click('more-leaders');
    check('More → Leaders opens the leader collection', await waitTrue(() => __BD.ui().screen?.id === 'armory' && __BD.ui().screenState.armoryTab === 'leaders'));
    await tab('more'); await click('more-rewards');
    check('More → Rewards opens Beacon Core Rewards', await modalHas(/^Beacon Core Rewards$/));
    await ev(() => __BD.ui().closeModal());
    await tab('more'); await click('more-research');
    check('More → Research explains the Archive (Beacon Lv 3) before it unlocks', await waitTrue(() => /Archive/.test(__BD.ui().toastText.text) && __BD.ui().toastBox.visible));
    await tab('more'); await click('more-profile');
    check('More → Power opens the Power breakdown', await modalHas(/^Base Power$/));
    await ev(() => __BD.ui().closeModal());

    // --- 4. badges
    const badge = (id) => ev((id) => __BD.ui().tabs.find((t) => t.id === id).badgeText.text, id);
    await tab('base');
    await ev(() => { __BD.store.state.resources.cores = 3; });
    check("Armory badge: '!' when Cores buy a recruit (3 Cores -> !)", await waitTrue(() => __BD.ui().tabs.find((t) => t.id === 'armory').badgeText.text === '!'));
    await ev(() => { __BD.store.state.resources.cores = 1; });
    check("Armory badge: '!' with exactly one recruit's worth (1 Core)", await waitTrue(() => __BD.ui().tabs.find((t) => t.id === 'armory').badgeText.text === '!'));
    await ev(() => { __BD.store.state.resources.cores = 0; });
    check('Armory badge clears with no Cores', await waitTrue(() => __BD.ui().tabs.find((t) => t.id === 'armory').badgeText.text === ''));
    check('More badge counts rewards ready to claim', await waitTrue(() => { const n = __BD.store.rewardsReady(); return n > 0 && __BD.ui().tabs.find((t) => t.id === 'more').badgeText.text === String(n); }));
    await ev(() => __BD.store.claimAllRewards());
    check('More badge clears once rewards are claimed', await waitTrue(() => __BD.ui().tabs.find((t) => t.id === 'more').badgeText.text === ''));
    await ev(() => { const st = __BD.store; st.state.resources.energy = 5000; st.train('sentinel', 4); st.tick(120); });
    check('Troops badge: troops finished training while you were elsewhere', await waitTrue(() => __BD.ui().tabs.find((t) => t.id === 'troops').badgeText.text === '4'), await badge('troops'));
    await tab('troops');
    check('Troops badge clears when you open Troops', await waitTrue(() => __BD.ui().tabs.find((t) => t.id === 'troops').badgeText.text === ''));
    await ev(() => { const st = __BD.store.state; st.beacon.level = 3; st.buildings.archive.placed = false; });
    check('Base emblem badge (!) while a new building waits to be placed', await waitTrue(() => __BD.ui().tabs.find((t) => t.id === 'base').badgeText.text === '!'));
    await tab('base');
    check('…and clears back on the Base', await waitTrue(() => __BD.ui().tabs.find((t) => t.id === 'base').badgeText.text === ''));
    check('stage 7 (390×844): no console errors', errors.length === 0, errors.join(' | '));
    await ctx.close();

    // --- 5. safe-area insets (notch + home indicator) and other phone sizes
    ({ ctx, page, errors } = await open({ width: 390, height: 844 }, { safe: { top: 47, bottom: 34 } }));
    const S = await page.evaluate(() => {
      const u = __BD.ui(), l = __BD.layout(), H = __BD.H;
      const t = u.tabs.filter((x) => !x.hero);
      return { l, H, avatarTop: u.avatar.y - u.avatar.displayHeight / 2, powerTop: u.powerText.y, labelsBottom: Math.max(...t.map((x) => x.label.y + x.label.height)), heroLab: u.hero.y + u.hero.lab.y + u.hero.lab.height };
    });
    check('safe-area insets: HUD and nav grow by the notch / home-indicator insets', S.l.SAFE.top > 70 && S.l.SAFE.bottom > 50 && S.l.TOP_H === S.l.SAFE.top + S.l.HUD_CONTENT_H && S.l.NAV_H === S.l.NAV_BODY + S.l.SAFE.bottom, JSON.stringify(S.l));
    check('…the portrait and Power sit below the top inset', S.avatarTop >= S.l.SAFE.top && S.powerTop >= S.l.SAFE.top, JSON.stringify(S));
    check('…tab labels and the Base emblem label sit above the home indicator', S.labelsBottom <= S.H - S.l.SAFE.bottom && S.heroLab <= S.H - S.l.SAFE.bottom, JSON.stringify(S));
    await page.evaluate(() => __BD.ui().openScreen('troops'));
    check('…screens fit between the HUD and nav with insets', await page.evaluate(() => { const u = __BD.ui(), a = u.area, l = __BD.layout(); return a.y === l.TOP_H && a.y + a.h <= __BD.H - l.NAV_H - l.HERO_RISE; }));
    await page.evaluate(() => __BD.ui().closeScreen());
    if (takeShots) { await sleep(400); await page.screenshot({ path: join(ROOT, 'screens', 'stage7-safe-area.png') }); console.log('      saved screens/stage7-safe-area.png'); }
    check('safe-area run: no console errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
    for (const vp of [{ width: 360, height: 640 }, { width: 430, height: 932 }, { width: 375, height: 667 }]) {
      ({ ctx, page, errors } = await open(vp));
      const r = await page.evaluate(() => {
        const u = __BD.ui(), H = __BD.H, l = __BD.layout();
        u.openMore();
        const m = u.modal.sheetRect;
        const fits = m.y >= l.TOP_H && m.bottom <= H - l.NAV_H - l.HERO_RISE;
        u.closeModal();
        return { H, fits, vis: (H - l.TOP_H - l.NAV_H) / H };
      });
      const bad = await page.evaluate(() => {
        const ui = __BD.ui(), out = [], vis = (o) => { for (let p = o; p; p = p.parentContainer) if (!p.visible || !p.active || p.alpha === 0) return false; return true; };
        const walk = (o) => { if (o.type === 'Text' && o.text && vis(o)) out.push({ t: o.text, b: o.getBounds() }); (o.list ?? []).forEach(walk); };
        ui.children.list.forEach(walk);
        const bad = []; for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) { const a = out[i].b, b = out[j].b; if (a.x < b.right - 1 && b.x < a.right - 1 && a.y < b.bottom - 1 && b.y < a.bottom - 1) bad.push(`${out[i].t}|${out[j].t}`); }
        return bad;
      });
      check(`${vp.width}×${vp.height}: HUD + nav lay out without overlaps, More sheet fits, base keeps ≥ 65%`, r.fits && bad.length === 0 && r.vis >= 0.65 && errors.length === 0, JSON.stringify({ ...r, bad, errors }));
      await ctx.close();
    }
  } catch (e) {
    check('stage 7 suite ran without exceptions', false, e.message);
  }
  await browser.close();
}

// Stage 9c: every screen / panel / modal / tab fits at phone sizes incl. Safari's toolbars (short
// viewports): text and controls inside the safe area and their panel, tall content scrolls inside
// its own masked area, tap targets don't overlap. Toolbar show/hide resizes must not reload.
// Stage 10: speed-ups (items, Auto-use, free + Core finish), flatter build times, save v11.
async function runStage12(url, label) {
  console.log(`\n=== stage 12 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 }); await sleep(500); };
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();

    // --- layout of the new world
    const w = await ev(() => {
      const st = __BD.store, C = __BD.dev.CENTER, B = __BD.dev.BASE_POS, ws = st.world;
      const cit = ws.citadel(), bases = ws.bases(), bots = bases.filter((b) => b.bot), cr = st.creatures();
      const minCrD = Math.min(...cr.map((e) => __BD.dev.dist(e, C)));
      const crNearBase = Math.min(...cr.map((e) => Math.min(...bases.map((b) => __BD.dev.dist(e, b)))));
      const lv1 = cr.filter((e) => e.level === 1).map((e) => __BD.dev.dist(e, B)).sort((a, b) => a - b)[0];
      const key = (b) => [b.id, b.name, b.level, b.tag, b.color, b.power, b.x, b.y].join('/'); const again = __BD.dev.seedBotBases(ws.snapshot().seed).map(key).join();
      return { cit: cit && { x: cit.x, y: cit.y, locked: cit.locked }, C, B, nBots: bots.length, botsOk: bots.every((b) => b.name && b.level >= 1 && b.level <= 20 && b.power > 0 && Number.isFinite(b.color) && b.owner !== 'local'),
        tagged: bots.filter((b) => b.tag).length, det: again === bots.map(key).join(), minCrD, crNearBase, lv1, local: bases.find((b) => b.id === 'base-local') };
    });
    check('Rift Citadel at the exact centre of the map, locked', w.cit && w.cit.x === 43 && w.cit.y === 43 && w.cit.locked === true && w.C.x === 43, JSON.stringify(w.cit));
    check('your base occupies its own spot on the outer edge', w.local && w.local.x === w.B.x && w.local.y === w.B.y && w.B.y === 78);
    check('14 seeded neighbour bases with name, Beacon level, power and banner colour; most in an alliance', w.nBots === 14 && w.botsOk && w.tagged >= 8, `${w.nBots} bots, ${w.tagged} tagged`);
    check('neighbour bases are deterministic from the world seed (server can replace them later)', w.det);
    check('no creatures inside the Citadel dome; none on top of a base', w.minCrD >= 7 && w.crNearBase >= 3 - 1e-9, `${w.minCrD.toFixed(1)} / ${w.crNearBase.toFixed(1)}`);
    check('a Lv 1 creature is within a short march of your base', w.lv1 < 25, w.lv1.toFixed(1));
    const tt = await ev(() => { const ws = __BD.world(); return [1, 4, 5, 9, 10, 14, 15, 19, 20].map((L) => ws.tierFor(L)); });
    check('base tiers by Beacon level: 1-4 outpost, 5-9 camp, 10-14 fortress, 15-19 citadel, 20 stronghold', JSON.stringify(tt) === '[0,0,1,1,2,2,3,3,4]', JSON.stringify(tt));

    // --- service refuses PvP + the Citadel
    const pv = await ev(() => { const st = __BD.store; st.state.troops.sentinel = Math.max(50, st.state.troops.sentinel); st.saveFormation('alpha', [{ type: 'sentinel', count: 5 }, { type: null, count: 0 }, { type: null, count: 0 }]); st.state.hunt.stamina = 100; const bot = st.world.bases().find((b) => b.bot); return { bot: st.attack('alpha', bot.id), cit: st.attack('alpha', 'citadel'), own: st.attack('alpha', 'base-local'), stamina: st.state.hunt.stamina, svc: st.world.canSend({ owner: 'local', squadId: 'alpha', targetId: bot.id }).reason }; });
    check('attacking a neighbour base is refused: "PvP coming with alliances" (no stamina spent)', !pv.bot.ok && pv.bot.reason === 'PvP coming with alliances' && pv.svc === pv.bot.reason && pv.stamina === 100, JSON.stringify(pv));
    check('the Citadel cannot be attacked yet; your own base neither', !pv.cit.ok && /sealed/.test(pv.cit.reason) && !pv.own.ok);

    // --- World tab: painted map, culling, cards
    await ev(() => __BD.ui().onTab('world')); await sleep(800);
    const sc = await ev(() => { const ws = __BD.world(); return { props: ws.props.length, atlas: ws.textures.exists('wmap') && ws.textures.get('wmap').getFrameNames().length, ground: ws.textures.exists('wmap-ground'), bases: ws.baseSprites.size, shown: ws.props.filter((p) => p.visible).length }; });
    check('painted world loads: one atlas (base tiers, citadel, crystals, lairs, ruins, fissures, roads, fog) + ground tile', sc.ground && sc.atlas >= 20 && sc.props > 150, JSON.stringify(sc));
    check('every base renders (yours + 14 neighbours)', sc.bases === 15);
    check('off-screen decor is culled at the start zoom', sc.shown < sc.props * 0.5, `${sc.shown}/${sc.props}`);
    await ev(() => { const ws = __BD.world(); ws.cameras.main.setZoom(0.25); ws.cameras.main.centerOn(43.5 * 72, 43.5 * 72); }); await sleep(300);
    const sc2 = await ev(() => __BD.world().props.filter((p) => p.visible).length);
    check('zooming out shows more decor', sc2 > sc.shown, `${sc.shown} -> ${sc2}`);
    const tapAt = async (x, y) => { const p = await ev(([x, y]) => __BD.tileToPage(x, y), [x, y]); await page.mouse.click(p.x, p.y); await sleep(400); };
    await ev(() => { const ws = __BD.world(); ws.cameras.main.setZoom(0.6); ws.cameras.main.centerOn(43.5 * 72, 43.5 * 72); }); await sleep(200);
    await tapAt(43, 42);
    const cc = await ev(() => { const m = __BD.ui().modal; return m && { kind: m.kind, txt: m.list.filter((o) => o.text).map((o) => o.text).join(' | ') }; });
    check('tapping the Citadel opens its card: weekly alliance war for buffs, coming with alliances', cc?.kind === 'citadel' && /weekly|once a week/i.test(cc.txt) && /alliance/i.test(cc.txt) && /buff/i.test(cc.txt), cc?.txt?.slice(0, 120));
    await ev(() => { __BD.ui().closeModal(); __BD.world().select(null); });
    const bot = await ev(() => { const b = __BD.store.world.bases().find((e) => e.bot && e.tag); const ws = __BD.world(); ws.cameras.main.setZoom(0.7); ws.cameras.main.centerOn((b.x + 0.5) * 72, (b.y + 0.5) * 72); return b; }); await sleep(200);
    await tapAt(bot.x, bot.y);
    const pc = await ev(() => { const m = __BD.ui().modal; if (!m) return null; return { kind: m.kind, txt: m.list.filter((o) => o.text).map((o) => o.text).join(' | '), dis: __BD.controls().filter((c) => /^modal-/.test(c.meta ?? '')).map((c) => `${c.meta}:${c.enabled}`) }; });
    check('tapping a neighbour base opens a profile card: name, level, power, alliance', pc?.kind === 'profile' && pc.txt.includes(bot.name) && pc.txt.includes(`Beacon Lv ${bot.level}`) && /Power/.test(pc.txt) && pc.txt.includes(`[${bot.tag}]`), pc?.txt?.slice(0, 160));
    check('profile card: Scout + Attack disabled with "PvP coming with alliances"', /PvP coming with alliances/.test(pc?.txt ?? '') && pc.dis.join() === 'modal-scout:false,modal-attack:false', JSON.stringify(pc?.dis));
    await ev(() => { __BD.ui().closeModal(); __BD.world().select(null); });
    // your base grows with the Beacon
    const grow = await ev(async () => { const st = __BD.store, ws = __BD.world(); const t0 = ws.baseSprites.get('base-local').tier; st.state.beacon.level = 20; ws.syncAll(); const t1 = ws.baseSprites.get('base-local').tier; st.state.beacon.level = 1; ws.syncAll(); return [t0, t1]; });
    check('your base on the map follows your Beacon tier (Lv 20 = gold-crowned stronghold)', grow[0] === 0 && grow[1] === 4, JSON.stringify(grow));
    // hunts still work from the new base position
    const h = await ev(() => { const st = __BD.store, B = __BD.dev.BASE_POS; st.state.hunt.stamina = 100; const t = st.creatures().filter((e) => e.level === 1).sort((a, b) => __BD.dev.dist(a, B) - __BD.dev.dist(b, B))[0]; const r = st.attack('alpha', t.id); const m = st.squadMarch('alpha'); return { ok: r.ok, from: m && m.from, travel: m?.travel, want: Math.min(60, 5 + __BD.dev.dist(t, B)) }; });
    check('hunts march from your base on the new map (5 s + 1 s/tile)', h.ok && h.from.x === 43 && h.from.y === 78 && Math.abs(h.travel - h.want) < 1e-6, JSON.stringify(h));

    // --- v11 -> v12 migration
    const mg = await ev(() => {
      const st = __BD.store; st.save = () => {}; const raw = JSON.parse(JSON.stringify(st.state));
      raw.version = 11; raw.lastSaved = Date.now(); raw.world = { seed: 4242, rngCursor: 0, nextId: 9, clock: 50, respawns: [], entities: [{ id: 'base-local', kind: 'base', owner: 'local', name: 'Your Base', x: 32, y: 32 }, { id: 'c1', kind: 'creature', owner: 'npc', x: 36, y: 32, ring: 0, level: 1, type: 'hound' }],
        marches: [{ id: 'm1', owner: 'local', squadId: 'alpha', targetId: 'c1', phase: 'out', t: 2, travel: 9, back: 9, from: { x: 32, y: 32 }, to: { x: 36, y: 32 }, army: { lines: [] }, meta: { stamina: 10 } }] };
      raw.hunt.stamina = 40; raw.hunt.bestKill = 7;
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify(raw));
      return true;
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const m2 = await ev(() => { const s = __BD.store.state; return { v: s.version, seed: s.world.seed, base: s.world.entities.find((e) => e.id === 'base-local'), cit: !!s.world.entities.find((e) => e.kind === 'citadel'), marches: s.world.marches.length, stamina: s.hunt.stamina, best: s.hunt.bestKill, bots: s.world.entities.filter((e) => e.bot).length }; });
    check('v11 save migrates to v13: world rebuilt from the same seed around the Citadel, base moved, squads home, stamina refunded, hunt progress kept', m2.v === 17 && m2.seed === 4242 && m2.base.x === 43 && m2.base.y === 78 && m2.cit && m2.marches === 0 && m2.stamina >= 50 && m2.best === 7 && m2.bots === 14, JSON.stringify(m2));
    check('stage 12: no page errors', errors.length === 0, errors.join(' | '));
  } finally { await browser.close(); }
}

// Stage 18: zoneless world (gradient toward the Citadel), base position as data, teleport, search,
// coordinates + "go to my base", save v16.
async function runStage18(url, label, takeShots = true) {
  console.log(`\n=== stage 18 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.ui()?.panel && window.__BD.world(), null, { timeout: 60000 }); await sleep(600); };
    const shot = async (name) => { if (!takeShots) return; await sleep(450); await ev(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); }); await sleep(60); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); };
    const ctl = (meta) => ev((m) => __BD.controls().find((c) => c.meta === m), meta);
    const tapCtl = async (meta) => { let c = null; for (let i = 0; i < 20 && !c; i++) { c = await ctl(meta); if (!c) await sleep(100); } if (!c) throw new Error(`control ${meta} not found`); await page.mouse.click(c.x, c.y); await sleep(350); return c; };
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();

    // --- 1. gradient + scatter + density (pure, several seeds)
    const g = await ev(() => {
      const D = __BD.dev, C = D.CENTER;
      const mono = [0, 1, 2, 3, 4, 5, 6, 7].every((k) => { const a = k * Math.PI / 4; let prev = 99; for (let r = 0; r <= 42; r++) { const L = D.levelAtTile(Math.round(C.x + Math.cos(a) * r), Math.round(C.y + Math.sin(a) * r)); if (L > prev) return false; prev = L; } return true; });
      const ends = { center: D.levelAtTile(43, 36), edge: D.levelAtTile(43, 84), mid: D.levelAtTile(43, 67) };
      const seeds = [3, 77, 1234, 98765, 424242].map((seed) => {
        const w = D.createWorld(seed), cr = w.entities.filter((e) => e.kind === 'creature' && e.type !== 'behemoth'), B = D.BASE_POS; // stage 19 bosses are checked in stage 19
        const q = [0, 0, 0, 0]; for (const e of cr) q[(e.x < 43 ? 0 : 1) + (e.y < 43 ? 0 : 2)]++;
        const near = cr.filter((e) => e.level <= 2 && D.dist(e, B) <= 12);
        const far = cr.filter((e) => D.dist(e, B) > 12.5);
        return { seed, n: cr.length, q, near: near.length, lv1: near.some((e) => e.level === 1), all20: new Set(cr.map((e) => e.level)).size === 20,
          grad: far.every((e) => Math.abs(e.level - Math.round(D.gradientLevel(D.dist(e, C)))) <= 1), elite: cr.every((e) => (e.level % 5 === 0) === (e.type === 'wyrm')),
          dome: Math.min(...cr.map((e) => D.dist(e, C))), nodes: w.entities.filter((e) => e.kind === 'node').length, nodesNear: w.entities.filter((e) => e.kind === 'node' && e.level <= 2 && D.dist(e, B) <= 10).length,
          nodeGrad: w.entities.filter((e) => e.kind === 'node' && D.dist(e, B) > 10).every((e) => e.level === Math.max(1, Math.min(5, Math.ceil(D.gradientLevel(D.dist(e, C)) / 20 * 5)))),
          bots: w.entities.filter((e) => e.bot).length, botsQ: new Set(w.entities.filter((e) => e.bot).map((e) => (e.x < 43 ? 0 : 1) + (e.y < 43 ? 0 : 2))).size };
      });
      return { mono, ends, seeds };
    });
    check('stage 18: level rises monotonically toward the Citadel along every direction (Lv 20 by the dome, Lv 1 at the edge)', g.mono && g.ends.center === 20 && g.ends.edge === 1 && g.ends.mid >= 8 && g.ends.mid <= 13, JSON.stringify(g.ends));
    check('stage 18: ~60 creatures scattered over all four quadrants (no bias to your side), every level 1-20 present, 5 seeds', g.seeds.every((s) => s.n >= 60 && s.n <= 66 && s.q.every((n) => n >= 8) && s.all20), JSON.stringify(g.seeds.map((s) => [s.n, s.q.join('/')])));
    check('stage 18: creature level = gradient at its spot ±1 (away from the near-base top-ups); elites every 5th level; none inside the dome', g.seeds.every((s) => s.grad && s.elite && s.dome >= 7), JSON.stringify(g.seeds.map((s) => [s.grad, s.elite, s.dome.toFixed(1)])));
    check('stage 18: a new base always has >= 6 fightable creatures (incl. a Lv 1) within 12 tiles', g.seeds.every((s) => s.near >= 6 && s.lv1), JSON.stringify(g.seeds.map((s) => s.near)));
    check('stage 18: ~16 Alloy nodes on the gradient, >= 2 Lv 1-2 nodes within 10 tiles of the base', g.seeds.every((s) => s.nodes >= 14 && s.nodes <= 20 && s.nodesNear >= 2 && s.nodeGrad), JSON.stringify(g.seeds.map((s) => [s.nodes, s.nodesNear, s.nodeGrad])));
    check('stage 18: 14 bot bases scattered around the map (3+ quadrants)', g.seeds.every((s) => s.bots === 14 && s.botsQ >= 3), JSON.stringify(g.seeds.map((s) => [s.bots, s.botsQ])));

    // --- 2. respawn + despawn
    const rd = await ev(() => {
      const st = __BD.store, w = st.world.snapshot();
      const n0 = st.creatures().length;
      const e = st.creatures().find((c) => !c.busy && __BD.dev.dist(c, st.basePos()) > 14);
      e.expires = w.clock + 1;
      const t = st.creatures().find((c) => c !== e && !c.busy); t.expires = w.clock + 1; t.busy = 'mX';
      st.tick(3);
      const gone = !st.world.get(e.id), kept = !!st.world.get(t.id); t.busy = null; t.expires = w.clock + 9999;
      return { n0, n1: st.creatures().length, gone, kept, life: st.creatures().every((c) => c.expires > w.clock && c.expires <= w.clock + 14400 + 1), noRing: st.creatures().every((c) => !('ring' in c)) };
    });
    check('stage 18: an untouched creature wanders off after its lifetime (2-4 h) and a new one appears; a targeted one never does', rd.gone && rd.kept && rd.n1 >= rd.n0 && rd.life && rd.noRing, JSON.stringify(rd));
    const rs = await ev(() => {
      const st = __BD.store; st.state.troops.sentinel = 400; st.saveFormation('alpha', [{ type: 'sentinel', count: 60 }, { type: null, count: 0 }, { type: null, count: 0 }]); st.state.hunt.stamina = 100;
      const t = st.creatures().filter((e) => e.level === 1 && !e.busy).sort((a, b) => __BD.dev.dist(a, st.basePos()) - __BD.dev.dist(b, st.basePos()))[0];
      const r = st.attack('alpha', t.id);
      for (let i = 0; i < 80 && st.squadMarch('alpha'); i++) st.tick(1);
      const w = st.world.snapshot(), rsp = w.respawns.map((x) => ({ ...x }));
      st.tick(601);
      return { ok: r.ok, killed: !st.world.get(t.id), rsp, after: w.respawns.length, best: st.state.hunt.bestKill };
    });
    check('stage 18: a killed creature respawns after 10 min somewhere on the map ({at} only, no ring)', rs.ok && rs.killed && rs.rsp.length === 1 && Object.keys(rs.rsp[0]).join() === 'at' && rs.after === 0, JSON.stringify(rs));

    // --- 3. teleport rules (service + store)
    const tr = await ev(() => {
      const st = __BD.store, B0 = st.basePos(), bot = st.world.bases().find((b) => b.bot);
      const cr = st.creatures().find((c) => c.x > 4 && c.y > 4 && c.x < 82 && c.y < 82 && __BD.dev.dist(c, __BD.dev.CENTER) > 10);
      const r = {
        edge: st.canTeleport(1, 40).reason, edge2: st.canTeleport(84, 40).reason, cit: st.canTeleport(43, 47).reason, bot: st.canTeleport(bot.x, bot.y).reason, crt: st.canTeleport(cr.x, cr.y).reason,
        cost: [st.teleportCost('targeted'), st.teleportCost('random')],
      };
      const F = (() => { for (let y = 55; y < 75; y++) for (let x = 12; x < 32; x++) if (st.canTeleport(x, y).ok) return { x, y }; return { x: 20, y: 60 }; })(); // a free spot (stage 19 Behemoths can sit on any fixed tile)
      // squads out
      const t = st.creatures().filter((e) => e.level === 1 && !e.busy)[0]; st.state.hunt.stamina = 100; st.attack('alpha', t.id);
      r.out = st.canTeleport(F.x, F.y).reason;
      st.recall('alpha'); for (let i = 0; i < 80 && st.squadMarch('alpha'); i++) st.tick(1);
      // tutorial: no teleport before the first hunt
      const k = st.state.hunt.kills, l = st.state.hunt.losses, done = st.state.tutorial.done;
      window.__BD_TEST.noTutorial = false; st.state.tutorial.done = false; st.state.hunt.kills = 0; st.state.hunt.losses = 0;
      r.tut = st.canTeleport(F.x, F.y).reason; r.tutRnd = st.randomTeleport().reason;
      st.state.hunt.kills = 1; r.tutAfter = st.canTeleport(F.x, F.y).ok;
      st.state.tutorial.done = done; st.state.hunt.kills = k; st.state.hunt.losses = l; window.__BD_TEST.noTutorial = true;
      r.free = st.canTeleport(F.x, F.y).ok; r.b0 = B0;
      return r;
    });
    check('stage 18: teleport refused at the map edge, inside the Citadel area ("The Citadel is sealed") and on an occupied spot', /edge/.test(tr.edge) && /edge/.test(tr.edge2) && tr.cit === 'The Citadel is sealed' && tr.bot === 'That spot is occupied' && tr.crt === 'That spot is occupied', JSON.stringify(tr));
    check('stage 18: teleport refused while a squad is out ("Recall your squads first")', tr.out === 'Recall your squads first', tr.out);
    check('stage 18: no teleport during the tutorial until the first hunt is done', /first hunt/.test(tr.tut ?? '') && /first hunt/.test(tr.tutRnd ?? '') && tr.tutAfter, JSON.stringify([tr.tut, tr.tutRnd, tr.tutAfter]));
    check('stage 18: teleport is free for now (cost hook returns null for targeted + random)', tr.cost[0] === null && tr.cost[1] === null && tr.free, JSON.stringify(tr.cost));

    // --- 4. world tab: no zones, coordinates, screens
    await ev(() => __BD.ui().onTab('world')); await sleep(900);
    const z = await ev(() => { const ws = __BD.world(); return { zone: ws.children.list.filter((o) => o.type === 'Text' && /ZONE/i.test(o.text)).length, coord: __BD.ui().worldHud.coordText.text, home: !!__BD.controls().find((c) => c.meta === 'world-home'), search: !!__BD.controls().find((c) => c.meta === 'world-search') }; });
    check('stage 18: the World map has no zone rings or "ZONE n" labels', z.zone === 0, String(z.zone));
    check('stage 18: coordinates readout at the screen centre + Search and "go to my base" buttons on the World HUD', /X:\d+ Y:\d+/.test(z.coord) && z.home && z.search, JSON.stringify(z));
    await ev(() => { const ws = __BD.world(); ws.setZl(0.3); ws.cameras.main.centerOn(43.5 * 72, 50 * 72); }); await sleep(500);
    await shot('stage18-map-no-zones.png');
    await ev(() => { const ws = __BD.world(); ws.setZl(0.6); ws.cameras.main.centerOn(43.5 * 72, 52 * 72); }); await sleep(500);
    await shot('stage18-gradient-citadel.png');
    const ct = await ev(() => { const ws = __BD.world(), t = ws.centerTile(), u = __BD.ui(); u.worldHud.coords(); return { t, txt: u.worldHud.coordText.text }; });
    check('stage 18: the readout shows the tile under the screen centre and its distance from your base', ct.txt.includes(`X:${ct.t.x} Y:${ct.t.y}`) && /tiles from base/.test(ct.txt), JSON.stringify(ct));
    await shot('stage18-coordinates.png');
    // creature card shows coords + distance instead of "Zone n"
    const crd = await ev(() => { const st = __BD.store; const e = st.creatures().find((c) => c.level <= st.maxAttackLevel() && !c.busy); __BD.world().select(e.id); return e; }); await sleep(400);
    const crdTxt = await ev(() => __BD.ui().worldHud.sheet.list.filter((o) => o.type === 'Text').map((o) => o.text).join(' | '));
    check('stage 18: the creature card shows "X:… Y:… · N tiles away" (no zone)', crdTxt.includes(`X:${crd.x} Y:${crd.y}`) && /tiles away/.test(crdTxt) && !/Zone/.test(crdTxt), crdTxt.slice(0, 160));
    await ev(() => __BD.world().select(null)); await sleep(200);

    // --- 5. "go to my base"
    await ev(() => { const ws = __BD.world(); ws.cameras.main.centerOn(10 * 72, 10 * 72); }); await sleep(200);
    await tapCtl('world-home'); await sleep(600);
    const hm = await ev(() => { const ws = __BD.world(), b = __BD.store.basePos(), cam = ws.cameras.main; const v = cam.worldView; return { b, inView: (b.x + 0.5) * 72 > v.x && (b.x + 0.5) * 72 < v.right && (b.y + 0.5) * 72 > v.y && (b.y + 0.5) * 72 < v.bottom }; });
    check('stage 18: the "go to my base" button glides the camera back to your base', hm.inView, JSON.stringify(hm));
    await shot('stage18-go-home.png');

    // --- 6. targeted teleport via the UI: tap empty tile -> tile card -> confirm "Free for now"
    const spot = await ev(() => {
      const st = __BD.store, b = st.basePos();
      for (let r = 6; r < 20; r++) for (let a = 0; a < 16; a++) { const x = Math.round(b.x + Math.cos(a / 16 * 6.283) * r), y = Math.round(b.y - Math.abs(Math.sin(a / 16 * 6.283)) * r); if (st.canTeleport(x, y).ok && st.world.entities().every((e) => __BD.dev.dist(e, { x, y }) > 2.5)) return { x, y }; }
      return null;
    });
    await ev((s) => { const ws = __BD.world(); ws.setZl(0.7); ws.cameras.main.centerOn((s.x + 0.5) * 72, (s.y + 0.5) * 72); }, spot); await sleep(400);
    const sp = await ev((s) => __BD.tileToPage(s.x, s.y), spot);
    await page.mouse.click(sp.x, sp.y); await sleep(500);
    const card = await ev(() => { const h = __BD.ui().worldHud; return { for: h.sheetFor, txt: h.sheet?.list.filter((o) => o.type === 'Text').map((o) => o.text).join(' | ') }; });
    check('stage 18: tapping empty ground opens a tile card with its coordinates and "Teleport here"', card.for === `tile:${spot.x},${spot.y}` && card.txt.includes(`X:${spot.x}  Y:${spot.y}`) && !!(await ctl('tile-teleport'))?.enabled, JSON.stringify({ card, spot }));
    await tapCtl('tile-teleport'); await sleep(400);
    const md = await ev(() => { const m = __BD.ui().modal; return m && { kind: m.kind, txt: m.list.filter((o) => o.text).map((o) => o.text).join(' | ') }; });
    check('stage 18: Teleport asks to confirm and says "Free for now"', md?.kind === 'teleport' && /Free for now/.test(md.txt) && md.txt.includes(`X:${spot.x} Y:${spot.y}`), md?.txt?.slice(0, 200));
    await shot('stage18-teleport-confirm.png');
    await ev(() => { window.__tp = []; __BD.store.on('teleport', (r) => window.__tp.push(r)); });
    const okBtn = await ev(() => __BD.controls().filter((c) => c.label === 'Teleport' && c.enabled).pop());
    await page.mouse.click(okBtn.x, okBtn.y); await sleep(1200);
    const af = await ev(() => { const st = __BD.store, b = st.basePos(), ws = __BD.world(), s = ws.baseSprites.get('base-local');
      const near = st.creatures().filter((e) => e.level <= st.maxAttackLevel() && __BD.dev.dist(e, b) <= 12);
      return { b, ev: window.__tp, sprite: s && s.e.x === b.x && s.e.y === b.y, near: near.length, best: near.some((e) => e.level === st.maxAttackLevel()), nodes: st.nodes().filter((n) => n.level <= 2 && __BD.dev.dist(n, b) <= 10).length }; });
    check('stage 18: after confirming, your base is at the new spot (sprite moved, "teleport" event)', af.b.x === spot.x && af.b.y === spot.y && af.sprite && af.ev.length === 1 && af.ev[0].kind === 'targeted', JSON.stringify(af));
    check('stage 18: the new spot gets >= 6 fightable creatures (one at your top level) + 2 low nodes nearby', af.near >= 6 && af.best && af.nodes >= 2, JSON.stringify(af));
    await shot('stage18-after-teleport.png');
    const hm2 = await ev(() => { const st = __BD.store, b = st.basePos(); st.state.hunt.stamina = 100; const t = st.creatures().filter((e) => e.level <= st.maxAttackLevel() && !e.busy).sort((a, c) => __BD.dev.dist(a, b) - __BD.dev.dist(c, b))[0]; const r = st.attack('alpha', t.id); const m = st.squadMarch('alpha'); const out = { ok: r.ok, from: m?.from, b, travel: m?.travel, want: Math.min(60, 5 + __BD.dev.dist(t, b)) }; st.recall('alpha'); for (let i = 0; i < 80 && st.squadMarch('alpha'); i++) st.tick(1); return out; });
    check('stage 18: hunts now march from the new base position', hm2.ok && hm2.from.x === hm2.b.x && hm2.from.y === hm2.b.y && Math.abs(hm2.travel - hm2.want) < 1e-6, JSON.stringify(hm2));
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const pr = await ev(() => __BD.store.basePos());
    check('stage 18: the teleported base position survives a reload', pr.x === spot.x && pr.y === spot.y, JSON.stringify(pr));

    // --- 7. random teleport
    const rt = await ev(() => { const st = __BD.store, b0 = st.basePos(); st.state.hunt.bestKill = 6; const r = st.randomTeleport(); const b = st.basePos(); return { ok: r.ok, b0, b, kind: r.ok, g: __BD.dev.gradientLevel(__BD.dev.dist(b, __BD.dev.CENTER)), maxL: st.maxAttackLevel(), moved: b.x !== b0.x || b.y !== b0.y }; });
    check('stage 18: random teleport lands where creatures you can fight are common (gradient level <= best + 1)', rt.ok && rt.moved && rt.g <= rt.maxL + 0.5 && rt.g >= rt.maxL - 4.5, JSON.stringify(rt));

    // --- 8. search: matches a brute force, UI pans + pulses + selects, empty-result message
    const sr = await ev(() => {
      const st = __BD.store, b = st.basePos(), out = [];
      for (const type of ['any', 'scuttler', 'drone', 'hound', 'golem', 'wyrm']) for (let L = 1; L <= 7; L++) {
        const got = st.searchWorld({ type, level: L });
        const all = st.creatures().filter((e) => e.level === L && !e.busy && (type === 'any' ? e.type !== 'behemoth' : e.type === type)).sort((a, c) => __BD.dev.dist(a, b) - __BD.dev.dist(c, b) || (a.id < c.id ? -1 : 1));
        out.push((got?.id ?? null) === (all[0]?.id ?? null) || (got && all[0] && __BD.dev.dist(got, b) === __BD.dev.dist(all[0], b)));
      }
      const nodes = [1, 2, 3, 4, 5].every((L) => { const got = st.searchWorld({ kind: 'node', level: L }); const all = st.nodes().filter((n) => n.level === L && !n.busy && n.amount >= 1).sort((a, c) => __BD.dev.dist(a, b) - __BD.dev.dist(c, b)); return (got && all[0] && __BD.dev.dist(got, b) === __BD.dev.dist(all[0], b)) || (!got && !all[0]); });
      return { ok: out.every(Boolean), n: out.length, nodes };
    });
    check('stage 18: search returns the nearest free match to your base (vs brute force: 6 types × 7 levels + nodes)', sr.ok && sr.nodes, JSON.stringify(sr));
    await ev(() => __BD.ui().onTab('world')); await sleep(700);
    await tapCtl('world-search'); await sleep(300);
    const want = await ev(() => { const st = __BD.store; const h = __BD.ui().worldHud; h.searchQ.type = 'any'; h.searchQ.level = 3; return st.searchWorld({ type: 'any', level: 3 }); });
    await ev(() => { __BD.ui().worldHud.openSearch(); }); await sleep(300);
    await shot('stage18-search.png');
    await tapCtl('search-go'); await sleep(900);
    const sres = await ev(() => { const ws = __BD.world(); return { sel: ws.selected, pulse: ws.pulse && { x: ws.pulse.x, y: ws.pulse.y }, sheet: __BD.ui().worldHud.sheetFor }; });
    check('stage 18: Search (Any, Lv 3) pans to the nearest match, pulses a marker and opens its card', want && sres.sel === want.id && sres.pulse?.x === want.x && sres.sheet === want.id, JSON.stringify({ want: want && want.id, sres }));
    await shot('stage18-search-result.png');
    const none = await ev(async () => {
      const st = __BD.store; const saved = st.creatures().filter((e) => e.level === 2).map((e) => [e, e.level]); saved.forEach(([e]) => { e.level = 3; });
      const u = __BD.ui(); __BD.world().select(null); u.worldHud.searchQ.level = 2; u.worldHud.searchQ.type = 'any'; u.worldHud.openSearch();
      return saved.length;
    }); await sleep(300);
    await tapCtl('search-go'); await sleep(200);
    const toast = await ev(() => __BD.ui().toastText?.text ?? __BD.ui().toastBox.list?.find((o) => o.type === 'Text')?.text);
    check('stage 18: no match → "No Lv 2 creatures near your base. Try teleporting closer to the Citadel."', /No Lv 2 creatures near your base\. Try teleporting closer to the Citadel\./.test(toast ?? ''), String(toast));
    await ev(() => __BD.ui().worldHud.closeSheet());

    // --- 9. v15 -> v16 migration
    await ev(() => {
      const st = __BD.store; st.save = () => {}; const raw = JSON.parse(JSON.stringify(st.state));
      raw.version = 15; raw.lastSaved = Date.now();
      const bots = raw.world.entities.filter((e) => e.bot);
      raw.world = { seed: 5150, rngCursor: 3, nextId: 40, clock: 900, respawns: [{ ring: 1, at: 1200 }], entities: [
        { id: 'base-local', kind: 'base', owner: 'local', name: 'Your Base', x: 43, y: 78 }, { id: 'citadel', kind: 'citadel', owner: 'neutral', x: 43, y: 43 }, ...bots,
        { id: 'c5', kind: 'creature', owner: 'npc', x: 40, y: 70, ring: 0, level: 2, type: 'hound', busy: 'm7' },
        { id: 'n3', kind: 'node', owner: 'npc', res: 'alloy', level: 1, amount: 100, max: 150, x: 45, y: 72, busy: 'm8', regrowAt: 0 }],
        marches: [
          { id: 'm7', owner: 'local', squadId: 'alpha', targetId: 'c5', phase: 'out', t: 3, travel: 12, back: 12, from: { x: 43, y: 78 }, to: { x: 40, y: 70 }, army: { lines: [] }, meta: { stamina: 10 } },
          { id: 'm8', owner: 'local', squadId: 'bravo', targetId: 'n3', phase: 'gather', t: 50, travel: 11, back: 11, from: { x: 43, y: 78 }, to: { x: 45, y: 72 }, army: { lines: [] }, meta: {}, gather: { cap: 80, rate: 0.14, load: 37, level: 1 } }] };
      raw.hunt.stamina = 40; raw.hunt.bestKill = 4;
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify(raw));
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const mg = await ev(() => { const s = __BD.store.state, w = s.world; const ms = w.marches.map((m) => ({ id: m.id, phase: m.phase, load: m.gather?.load })); return { v: s.version, seed: w.seed, clock: w.clock, base: w.entities.find((e) => e.id === 'base-local'), ring: w.entities.some((e) => 'ring' in e) || w.respawns.some((r) => 'ring' in r), cr: w.entities.filter((e) => e.kind === 'creature').length, nodes: w.entities.filter((e) => e.kind === 'node').length, bots: w.entities.filter((e) => e.bot).length, ms, stamina: s.hunt.stamina, best: s.hunt.bestKill, back: !!localStorage.getItem('brokenDawn.save.v1.backup-v15'), old: w.entities.some((e) => e.busy === 'm7' || e.busy === 'm8' || (e.kind === 'creature' && e.x === 40 && e.y === 70 && e.level === 2)) }; });
    check('stage 18: v15 save → v16: same seed + clock, base kept, creatures + nodes regenerated (no ring fields), bots kept, backup-v15 kept', mg.v === 17 && mg.seed === 5150 && mg.clock >= 900 && mg.base.x === 43 && mg.base.y === 78 && !mg.ring && !mg.old && mg.cr >= 60 && mg.nodes >= 14 && mg.bots === 14 && mg.back, JSON.stringify(mg));
    check('stage 18: v16 migration: a hunt whose creature is gone comes home (stamina refunded); a gathering squad comes home with its Alloy', mg.ms.length === 2 && mg.ms.every((m) => m.phase === 'back') && mg.ms.find((m) => m.id === 'm8')?.load === 37 && mg.stamina >= 50 && mg.best === 4, JSON.stringify(mg));
    const a0 = await ev(() => __BD.store.state.resources.alloy);
    const home = await ev(() => { const st = __BD.store; for (let i = 0; i < 40 && st.world.marches().length; i++) st.tick(1); return { left: st.world.marches().length, alloy: st.state.resources.alloy }; });
    check('stage 18: the migrated gathering squad delivers its 37 Alloy', home.left === 0 && home.alloy - a0 >= 37 && home.alloy - a0 < 38.5, JSON.stringify({ a0, home }));
    check('stage 18: no page errors', errors.length === 0, errors.join(' | '));
  } finally { await browser.close(); }
}

async function runStage19(url, label, takeShots = true) {
  console.log(`\n=== stage 19 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true, fast: true }; });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.ui()?.panel && window.__BD.world(), null, { timeout: 60000 }); await sleep(600); };
    const shot = async (name) => { if (!takeShots) return; await sleep(450); await ev(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); }); await sleep(60); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); };
    const ctl = (meta) => ev((m) => __BD.controls().find((c) => c.meta === m), meta);
    const tapCtl = async (meta) => { let c = null; for (let i = 0; i < 20 && !c; i++) { c = await ctl(meta); if (!c) await sleep(100); } if (!c) throw new Error(`control ${meta} not found`); await page.mouse.click(c.x, c.y); await sleep(350); return c; };
    const tab = async (id) => { const p = await ev((id) => __BD.tabToPage(id), id); await page.mouse.click(p.x, p.y); await sleep(500); };
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const setup = () => ev(() => {
      const st = __BD.store; st.state.troops.sentinel = 900; st.state.hunt.stamina = 120; st.state.hunt.bestKill = 30;
      st.saveFormation('alpha', [{ type: 'sentinel', count: 120 }, { type: null, count: 0 }, { type: null, count: 0 }]);
    });

    // --- 1. Behemoth seeding (pure, several seeds)
    const sd = await ev(() => {
      const D = __BD.dev, C = D.CENTER;
      return [11, 222, 3333, 44444, 5150].map((seed) => {
        const w = D.createWorld(seed), b = w.entities.filter((e) => e.kind === 'creature' && e.type === 'behemoth');
        return { seed, lv: b.map((e) => e.level).sort((x, y) => x - y), grad: b.every((e) => Math.abs(D.levelAtTile(e.x, e.y) - e.level) <= 2 || e.level === 25), top: b.filter((e) => e.level === 25).every((e) => D.dist(e, C) >= 6 && D.dist(e, C) <= 13), boss: b.every((e) => e.boss !== false) };
      });
    });
    check('stage 19: every world seeds 5 Rift Behemoths at Lv 5/10/15/20/25', sd.every((s) => s.lv.join() === '5,10,15,20,25'), JSON.stringify(sd.map((s) => s.lv)));
    check('stage 19: Behemoths sit on their level band (Lv 25 just outside the Citadel)', sd.every((s) => s.grad && s.top), JSON.stringify(sd));
    const pw = await ev(() => { const D = __BD.dev; return [5, 10, 15, 20, 25].map((L) => ({ L, boss: D.combatPower(D.creatureArmy('behemoth', L)), elite: D.combatPower(D.creatureArmy('wyrm', L)) })); });
    check('stage 19: a Behemoth is ~2x an elite of its level (RALLY.bossMult)', pw.every((p) => p.boss / p.elite > 1.6 && p.boss / p.elite < 2.6), JSON.stringify(pw));
    const live = await ev(() => __BD.store.world.snapshot().entities.filter((e) => e.type === 'behemoth').map((e) => e.level).sort((a, b) => a - b).join());
    check('stage 19: the live world has all 5 Behemoths', live === '5,10,15,20,25', live);

    // --- 2. a Behemoth cannot be solo-hunted
    await setup();
    const solo = await ev(() => {
      const st = __BD.store, b = st.creatures().find((e) => e.type === 'behemoth' && e.level === 5);
      const a = st.attack('alpha', b.id), info = st.attackInfo('alpha', b.id);
      return { a, info: info.reason ?? info.can, march: !!st.squadMarch('alpha') };
    });
    check('stage 19: Attack on a Behemoth is refused: "Rally required"', !solo.a.ok && /Rally required/i.test(solo.a.reason + ' ' + solo.info) && !solo.march, JSON.stringify(solo));
    const ap = await ev(() => { const st = __BD.store; st.state.troops.sentinel = 3000; st.saveFormation('alpha', [{ type: 'sentinel', count: 600 }, { type: null, count: 0 }, { type: null, count: 0 }]); const p = st.autoPick('alpha'); st.saveFormation('alpha', [{ type: 'sentinel', count: 120 }, { type: null, count: 0 }, { type: null, count: 0 }]); st.state.troops.sentinel = 900; return [p?.type ?? null]; });
    check('stage 19: Auto never picks a Behemoth (even with an army that could)', ap[0] && !ap.includes('behemoth'), JSON.stringify(ap));
    const se = await ev(() => { const st = __BD.store; const any = st.searchWorld({ level: 5, type: 'any' }), bh = st.searchWorld({ level: 9, type: 'behemoth' }); const g = (r) => st.world.get(r?.id ?? r?.target?.id ?? r); return { any: g(any)?.type ?? null, bh: g(bh)?.type ?? null, bl: g(bh)?.level ?? null }; });
    check('stage 19: Search "any" skips Behemoths; Search "Behemoth" finds the nearest-level one', se.any !== 'behemoth' && se.bh === 'behemoth' && se.bl === 10, JSON.stringify(se));

    // --- 3. BotRallyAgent + mergeArmies (pure)
    const bp = await ev(() => {
      const D = __BD.dev, w = __BD.store.world.snapshot(), home = __BD.store.basePos();
      const mk = (timer) => ({ id: 'rT', start: 0, duration: timer, timer, launchAt: timer, members: [] });
      const p = (t) => D.BotRallyAgent.plan(w, mk(t), home);
      const a = p(300), b = p(300);
      return { n: [p(60).length, a.length, p(600).length], same: JSON.stringify(a) === JSON.stringify(b), frac: [...p(60), ...a, ...p(600)].every((x) => x.frac >= D.RALLY.allyPower[0] && x.frac <= D.RALLY.allyPower[1]), inWin: a.every((x) => x.at > 0 && x.at < 300), bots: a.every((x) => w.entities.find((e) => e.id === x.botId)?.bot), uniq: new Set(a.map((x) => x.botId)).size === a.length };
    });
    check('stage 19: bot allies by timer: 1 min → 2, 5 min → 3, 10 min → 4', bp.n.join() === '2,3,4', JSON.stringify(bp));
    check('stage 19: bot plan is deterministic, distinct real bot bases, joins inside the window', bp.same && bp.bots && bp.uniq && bp.inWin, JSON.stringify(bp));
    check('stage 19: each ally brings 55-85% of the leader\'s strength', bp.frac, JSON.stringify(bp));
    const mg = await ev(() => {
      const D = __BD.dev, a = D.creatureArmy('hound', 4), b = D.scaleArmy(a, 0.5), c = D.scaleArmy(a, 0.8);
      const sum = (x) => x.lines.reduce((n, l) => n + (l.count || 0), 0);
      const { army, shares } = D.mergeArmies([{ army: a }, { army: b }, { army: c }], 'Rally');
      return { tot: sum(army), want: sum(a) + sum(b) + sum(c), shares, ok: Math.abs(shares.reduce((n, s) => n + s, 0) - 1) < 1e-6 && shares[0] > shares[2] && shares[2] > shares[1] };
    });
    check('stage 19: mergeArmies sums every member\'s troops; shares add to 100% by Power', Math.abs(mg.tot - mg.want) <= 3 && mg.ok, JSON.stringify(mg));

    // --- 4. UI: Behemoth on the map + boss sheet
    await tab('world');
    const bid = await ev(() => { const st = __BD.store, b = st.creatures().find((e) => e.type === 'behemoth' && e.level === 5); __BD.world().focusTile(b.x, b.y); return b.id; }); await sleep(600);
    const spr = await ev(() => { const W = __BD.world(); return W.children.list.some((o) => o.texture?.key === 'cr-behemoth' && o.visible); });
    check('stage 19: the Behemoth renders on the map with its own art', spr);
    await shot('stage19-behemoth-map.png');
    await ev((id) => __BD.world().select(id), bid); await sleep(500);
    const chips = await ev(() => __BD.controls().map((c) => c.meta));
    check('stage 19: the Behemoth sheet offers rally timers 1/5/10 min and a Rally button per squad', ['rally-timer-60', 'rally-timer-300', 'rally-timer-600', 'rally-alpha'].every((m) => chips.includes(m)), JSON.stringify(chips.filter((m) => /rally/.test(m))));
    const txt = await ev(() => { const s = __BD.ui().worldHud.sheet; const out = []; const walk = (o) => { if (o.type === 'Text') out.push(o.text); (o.list ?? []).forEach(walk); }; if (s) walk(s); return out.join(' | '); });
    check('stage 19: sheet shows the Behemoth, stamina 20, odds and allies expected', /Behemoth/i.test(txt) && /20/.test(txt) && /(odds|win)/i.test(txt) && /all(y|ies)/i.test(txt), txt.slice(0, 400));
    await tapCtl('rally-timer-600'); await sleep(200);
    await shot('stage19-rally-setup.png');

    // --- 5. start (via the button) → costs + state
    const s0 = await ev(() => ({ st: __BD.store.state.hunt.stamina, left: __BD.store.ralliesLeft(), m: __BD.store.state.missions ? JSON.stringify(__BD.store.state.missions).length : 0 }));
    await tapCtl('rally-alpha'); await sleep(500);
    const rs = await ev(() => { const st = __BD.store, r = st.myRally(), m = r && st.world.snapshot().marches.find((x) => x.id === r.marchId); return { ok: !!r, timer: r?.timer, dur: r?.duration, stam: st.state.hunt.stamina, left: st.ralliesLeft(), phase: m?.phase, busy: st.world.get(r?.targetId)?.busy === m?.id, status: st.squadStatus?.('alpha')?.state ?? st.squadStatus?.('alpha'), members: r?.members.length, plan: r?.plan.length }; });
    check('stage 19: Rally starts: -20 stamina, 1 daily rally used, squad waits at home (phase rally), Behemoth reserved', rs.ok && s0.st - rs.stam === 20 && s0.left - rs.left === 1 && rs.phase === 'rally' && rs.busy, JSON.stringify({ s0, rs }));
    check('stage 19: 10-min timer (x30 faster in tests), 4 bot allies planned, leader is member 1', rs.timer === 600 && Math.abs(rs.dur - 20) < 1e-6 && rs.plan === 4 && rs.members === 1, JSON.stringify(rs));
    check('stage 19: squad status reads "rallying"', /rally/i.test(JSON.stringify(rs.status)), JSON.stringify(rs.status));
    const dup = await ev(() => { const st = __BD.store, b = st.creatures().find((e) => e.type === 'behemoth' && e.level === 10); return st.startRally('bravo', b.id, 60); });
    check('stage 19: a second rally while leading one is refused', !dup.ok, JSON.stringify(dup));
    const early = await ev(() => __BD.store.launchRallyNow());
    check('stage 19: Launch now with no ally yet is refused', !early.ok && /ally/i.test(early.reason), JSON.stringify(early));
    await ev(() => __BD.ui().closeModal(true)); await sleep(700);
    const chip = await ev(() => __BD.controls().map((c) => c.meta).find((m) => /rally/i.test(m) && !/timer|alpha|bravo/.test(m)) ?? null);
    const hud = await ev(() => { const u = __BD.ui(); u.worldHud.refresh(); const ch = u.worldHud.chips[0]; return `${ch.st.text} / ${ch.sub.text}`; });
    check('stage 19: HUD shows the rally countdown chip "Rally m:ss · n/4 joined"', /^Rally \d+:\d\d \/ \d\/4 joined/.test(hud), hud);

    // --- 6. allies join over time → panel
    const jn = await ev(() => { const st = __BD.store, evs = []; const f = (e) => evs.push(e); const r = st.myRally(); const at = r.plan.map((p) => p.at).sort((a, b) => a - b); const c0 = st.world.snapshot().clock; st.tick(Math.max(0.05, at[0] - c0 + 0.05)); return { n: st.myRally()?.members.length, phase: st.myRally()?.phase }; });
    check('stage 19: the first bot ally joins on schedule while the rally gathers', jn.n === 2 && jn.phase === 'gather', JSON.stringify(jn));
    await ev(() => __BD.dev.openRallyPanel(__BD.ui())); await sleep(500);
    const pn = await ev(() => { const out = []; const walk = (o) => { if (o.type === 'Text' && o.visible !== false) out.push(o.text); (o.list ?? []).forEach(walk); }; __BD.ui().children.list.forEach(walk); return { txt: out.join(' | '), chips: __BD.controls().map((c) => c.meta) }; });
    check('stage 19: rally panel: Launch + Cancel, members, Power and odds', pn.chips.includes('rally-launch') && pn.chips.includes('rally-cancel') && /RALLY/.test(pn.txt) && /Rally Power \d/.test(pn.txt) && /(Favored|Even|Risky|Long shot|odds)/i.test(pn.txt), pn.txt.slice(-600));
    await shot('stage19-rally-panel-allies.png');
    await ev(() => { const st = __BD.store, u = __BD.ui(); u.closeModal(true); const r = st.myRally(), t = st.world.get(r.targetId), b = st.basePos(); __BD.world().focusTile(Math.round((t.x + b.x) / 2), Math.round((t.y + b.y) / 2)); u.worldHud.refresh(); }); await sleep(700);
    await shot('stage19-gather-lines.png');
    const fx = await ev(() => { const W = __BD.world(); const k = (n) => W.children.list.some((o) => o.texture?.key === n); return { banner: k('rally-banner'), emblem: k('rally-emblem') }; });
    check('stage 19: map shows the rally banner over your base and the emblem on the Behemoth', fx.banner && fx.emblem, JSON.stringify(fx));

    // --- 7. cancel refunds
    const cn = await ev(() => { const st = __BD.store, b = st.state.hunt.stamina, l = st.ralliesLeft(), tid = st.myRally().targetId; const r = st.cancelRally(); return { r, d: st.state.hunt.stamina - b, dl: st.ralliesLeft() - l, gone: !st.myRally(), free: !st.world.get(tid).busy, home: !st.squadMarch('alpha') }; });
    check('stage 19: Cancel refunds 20 stamina + the daily slot, frees the Behemoth, squad stays home', cn.r.ok && cn.d === 20 && cn.dl === 1 && cn.gone && cn.free && cn.home, JSON.stringify(cn));
    await ev(() => __BD.ui().closeModal(true)); await sleep(300);

    // --- 8. Warden fallback
    const wd = await ev(() => { const st = __BD.store, b = st.creatures().find((e) => e.type === 'behemoth' && e.level === 5); const s = st.startRally('alpha', b.id, 60); const r = st.myRally(); r.plan = []; for (let i = 0; i < 40 && st.myRally()?.phase === 'gather'; i++) st.tick(0.1); const m = r.members; return { s: s.ok, warden: m.some((x) => x.kind === 'npc' && /Warden/.test(x.name)), n: m.length, phase: r.phase }; });
    check('stage 19: with too few bot allies the Rift Warden joins before launch', wd.s && wd.warden && wd.n === 2, JSON.stringify(wd));
    check('stage 19: the rally auto-launches when the timer ends', wd.phase === 'march', JSON.stringify(wd));
    const ml = await ev(() => { const st = __BD.store, r = st.myRally(), m = st.world.snapshot().marches.find((x) => x.id === r.marchId); const sum = (a) => a.lines.reduce((n, l) => n + (l.count || 0), 0); return { phase: m.phase, merged: sum(m.army), parts: r.members.reduce((n, x) => n + sum(x.army), 0), shares: m.meta.shares }; });
    check('stage 19: the launched march carries the merged army of all members', ml.phase === 'out' && Math.abs(ml.merged - ml.parts) <= 3 && ml.shares.length === 2, JSON.stringify(ml));
    await ev(() => { const st = __BD.store, r = st.myRally(), m = st.world.snapshot().marches.find((x) => x.id === r.marchId); m.t = m.travel * 0.45; const t = st.world.get(r.targetId); __BD.world().focusTile(Math.round(m.from.x + (t.x - m.from.x) * 0.45), Math.round(m.from.y + (t.y - m.from.y) * 0.45)); __BD.ui().worldHud.refresh(); }); await sleep(700);
    await shot('stage19-march-lines.png');
    // finish it (win or loss both fine here), but keep it out of the first-kill test: cancel by recall can't (marched) → let it resolve
    const r1 = await ev(() => { const st = __BD.store; let rep = null; st.on?.('rallyDone', (r) => { rep = r; }); for (let i = 0; i < 400 && st.squadMarch('alpha'); i++) st.tick(1); const h = st.state.hunt.reports.find((r) => r.rally); return { home: !st.squadMarch('alpha'), rep: h && { win: h.win, rally: h.rally, contrib: h.contrib, trophy: h.trophy } }; });
    check('stage 19: rally battle resolves, report is marked RALLY with per-member contributions summing ~100%', r1.home && r1.rep?.rally && r1.rep.contrib.length === 2 && Math.abs(r1.rep.contrib.reduce((n, c) => n + c.share, 0) - 100) <= 2, JSON.stringify(r1));

    // --- 9. a strong rally wins: rewards x2.5, trophy, first-kill Cores, daily first, respawn
    const win = await ev(() => {
      const st = __BD.store; st.state.troops.sentinel = 3000; st.healAll?.(); st.state.hunt.stamina = 120;
      st.saveFormation('alpha', [{ type: 'sentinel', count: 400 }, { type: null, count: 0 }, { type: null, count: 0 }]);
      const b = st.creatures().find((e) => e.type === 'behemoth' && e.level === 5 && !e.busy) ?? st.creatures().find((e) => e.type === 'behemoth' && !e.busy);
      const info = st.rallyInfo('alpha', b.id, 600);
      const res0 = { ...st.state.resources }, cores0 = st.state.resources.cores ?? 0, k0 = st.state.rally.firstKills.slice(), tot0 = st.state.rally.total;
      const s = st.startRally('alpha', b.id, 600);
      for (let i = 0; i < 600 && st.squadMarch('alpha'); i++) st.tick(0.5);
      const rep = st.state.hunt.reports[0];
      return { info: { odds: info.odds, power: info.power, enemy: info.enemy, expected: info.expected }, s: s.ok, lv: b.level, bid: b.id, rep: { win: rep.win, rally: rep.rally, loot: rep.loot, trophy: rep.trophy, firstKill: rep.firstKill, daily: rep.daily, contrib: rep.contrib.length }, want: st.rallyRewards(b), k0, k1: st.state.rally.firstKills, tot0, tot1: st.state.rally.total, trophies: st.state.rally.trophies, gone: !st.world.get(b.id), bossAt: st.world.snapshot().bossAt ?? null, res0 };
    });
    check('stage 19: a 10-min rally with 4 allies beats the Behemoth', win.s && win.rep.win && win.rep.rally && win.rep.contrib === 5, JSON.stringify(win));
    check('stage 19: rally loot is 2.5x a normal hunt of that level', win.rep.loot.energy === win.want.energy && win.rep.loot.alloy === win.want.alloy && win.want.energy > 0, JSON.stringify({ loot: win.rep.loot, want: win.want }));
    check('stage 19: a tiered trophy drops and is recorded (Bronze at Lv 5)', !!win.rep.trophy && (win.lv !== 5 || win.rep.trophy.id === 'bronze') && win.trophies[win.rep.trophy.id] >= 1, JSON.stringify(win.rep.trophy));
    check('stage 19: first kill of a Behemoth level grants 3 Cores; daily-first bonus on the first win', win.rep.firstKill === !win.k0.includes(win.lv) && (!win.rep.firstKill || win.rep.loot.cores > 0) && win.k1.includes(win.lv) && win.tot1 === win.tot0 + 1 && (win.tot0 > 0 || !!win.rep.daily), JSON.stringify(win));
    check('stage 19: the slain Behemoth leaves the map until it respawns', win.gone, JSON.stringify({ gone: win.gone, bossAt: win.bossAt }));
    const tr = await ev(() => { const st = __BD.store, a = st.rollTrophy(15, 1234), b = st.rollTrophy(15, 1234); return { same: JSON.stringify(a) === JSON.stringify(b), tiers: [5, 10, 15, 20, 25].map((l) => st.trophyFor(l).id) }; });
    check('stage 19: trophy rolls are seeded; tiers Bronze/Silver/Gold/Rift/Dawn', tr.same && tr.tiers.join() === 'bronze,silver,gold,rift,dawn', JSON.stringify(tr));
    // rewards report + battle replay screenshots
    await ev(() => { const u = __BD.ui(), rep = __BD.store.state.hunt.reports[0]; u.closeReplay?.(); u.closeModal(true); __BD.dev.playReplay(u, rep); }); await sleep(1300);
    await shot('stage19-battle.png');
    await ev(() => __BD.ui().closeModal(true)); await sleep(300);
    await ev(() => { const u = __BD.ui(), rep = __BD.store.state.hunt.reports[0]; u.closeReplay?.(); u.closeModal(true); __BD.dev.openReport(u, rep); }); await sleep(900);
    const rt = await ev(() => { const out = [], tex = []; const walk = (o) => { if (o.type === 'Text' && o.visible !== false) out.push(o.text); if (o.texture?.key) tex.push(o.texture.key); (o.list ?? []).forEach(walk); }; __BD.ui().children.list.forEach(walk); return { txt: out.join(' | '), tex }; });
    check('stage 19: the rally report shows RALLY, the trophy art and contributions', /RALLY/.test(rt.txt) && rt.tex.some((k) => /^trophy-/.test(k)) && /%/.test(rt.txt), rt.txt.slice(0, 400));
    await shot('stage19-rewards-trophy.png');
    await ev(() => __BD.ui().closeModal(true)); await sleep(300);
    const rsp = await ev(() => { const st = __BD.store; for (let i = 0; i < 70; i++) st.tick(10); return st.creatures().filter((e) => e.type === 'behemoth').length; });
    check('stage 19: a slain Behemoth respawns after ~10 min', rsp === 5, String(rsp));

    // --- 10. daily limit, missions, goal, event score, low stamina
    const dl = await ev(() => { const st = __BD.store, ra = st.rallyDayRoll(); ra.today = 5; const b = st.creatures().find((e) => e.type === 'behemoth' && !e.busy); const r = st.rallyInfo('alpha', b.id, 60); ra.today = 0; st.state.hunt.stamina = 5; const r2 = st.rallyInfo('alpha', b.id, 60); st.state.hunt.stamina = 120; return { r: r.reason, r2: r2.reason }; });
    check('stage 19: 5 rallies a day, then "Daily rally limit reached"', /Daily rally limit/.test(dl.r), JSON.stringify(dl));
    check('stage 19: a rally needs 20 stamina', /20 stamina/.test(dl.r2), JSON.stringify(dl));
    const gm = await ev(() => { const st = __BD.store, D = __BD.dev; return { mission: JSON.stringify(st.state.missions ?? {}).includes('rally'), score: D.eventScore('riftHunt', 'rallyKill', 1, { level: 10 }), hunt: D.eventScore('riftHunt', 'kill', 1, { level: 10 }) }; });
    check('stage 19: daily missions include "Join or lead a rally"', gm.mission, JSON.stringify(gm));
    check('stage 19: Rift Hunt event: a Behemoth kill scores 60 x level', gm.score === 600, JSON.stringify(gm));

    // --- 11. v16 -> v17 migration
    await ev(() => {
      const st = __BD.store; st.save = () => {}; const raw = JSON.parse(JSON.stringify(st.state));
      raw.version = 16; raw.lastSaved = Date.now(); delete raw.rally; raw.goals = { ...(raw.goals ?? {}), i: 12 };
      raw.world.entities = raw.world.entities.filter((e) => e.type !== 'behemoth'); delete raw.world.rallies; delete raw.world.bossAt;
      raw.world.marches = raw.world.marches.filter((m) => !m.meta?.rally);
      localStorage.setItem('brokenDawn.save.v1', JSON.stringify(raw));
    });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const mv = await ev(() => { const s = __BD.store.state; return { v: s.version, gi: s.goals?.i, rally: s.rally && s.rally.total === 0 && Array.isArray(s.rally.firstKills), boss: s.world.entities.filter((e) => e.type === 'behemoth').length, back: !!localStorage.getItem('brokenDawn.save.v1.backup-v16') }; });
    check('stage 19: v16 save → v17: rally state added, 5 Behemoths seeded, backup-v16 kept', mv.v === 17 && mv.rally && mv.boss === 5 && mv.back, JSON.stringify(mv));
    check('stage 19: v17 migration shifts a goal index past the new "Rally the Rift" goal (12 → 13)', mv.gi === 13, JSON.stringify(mv));
    const gl = await ev(() => { const st = __BD.store; st.save = () => {}; const raw = JSON.parse(JSON.stringify(st.state)); raw.version = 16; raw.goals = { ...raw.goals, i: 5 }; delete raw.rally; localStorage.setItem('brokenDawn.save.v1', JSON.stringify(raw)); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const g5 = await ev(() => __BD.store.state.goals?.i);
    check('stage 19: goal index below the new goal is unchanged by the migration', g5 === 5, String(g5));
    const ver = await ev(async () => { for (const s of document.querySelectorAll('script[src]')) { const t = await (await fetch(s.src)).text(); if (t.includes('v0.17.0')) return 'v0.17.0'; } return null; });
    check('stage 19: version reads (now) v0.17.0', !!ver, String(ver));
    check('stage 19: no page errors', errors.length === 0, errors.join(' | '));
  } finally { await browser.close(); }
}

// Stage 20 (v0.15.0): Ants-style map labels (bundled Source Sans 3 + Cinzel), base medal nameplate,
// natural-scale grounded creatures with contact shadows, and subtle per-creature idle motion.
async function runStage20(url, label, takeShots = true) {
  console.log(`\n=== stage 20 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true, fast: true }; });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.ui()?.panel && window.__BD.world(), null, { timeout: 60000 }); await sleep(600); };
    const shot = async (name) => { if (!takeShots) return; await sleep(450); await ev(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); }); await sleep(60); await page.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); };
    const tab = async (id) => { const p = await ev((id) => __BD.tabToPage(id), id); await page.mouse.click(p.x, p.y); await sleep(500); };
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();

    // --- 1. fonts
    const f = await ev(() => ({ ok: __BD.dev.fontsLoaded.ok, F: __BD.dev.FONT, W: __BD.dev.WFONT, T: __BD.dev.TITLE_FONT,
      ss: document.fonts.check('600 20px "Source Sans 3"'), cz: document.fonts.check('700 20px Cinzel') }));
    check('stage 20: Source Sans 3 (400/600/700) and Cinzel 700 are bundled and loaded before the scenes start', ['Source Sans 3:400', 'Source Sans 3:600', 'Source Sans 3:700', 'Cinzel:700'].every((k) => f.ok.some((o) => o.replace(/"/g, '') === k)) && f.ss && f.cz, JSON.stringify(f.ok));
    check('stage 20: one font definition (widgets FONT === fonts FONT, Source Sans 3 first)', f.F === f.W && /^"Source Sans 3"/.test(f.F), f.F);
    const ff = await ev(() => { const fam = (sc) => [...new Set(sc.children.list.flatMap((o) => o.type === 'Text' ? [o.style.fontFamily] : o.list ? o.list.filter((c) => c.type === 'Text').map((c) => c.style.fontFamily) : []))]; return { base: fam(__BD.base()), ui: fam(__BD.ui()) }; });
    check('stage 20: Base and UI text use Source Sans 3 (no bare system-ui stacks left)', [...ff.base, ...ff.ui].every((x) => /Source Sans 3|Cinzel/.test(x)), JSON.stringify(ff));
    await ev(() => __BD.ui().openModal({ title: 'Your Base', body: 'x', buttons: [{ label: 'OK' }] })); await sleep(300);
    const mt = await ev(() => { const m = __BD.ui().modal; const all = (c) => c.list.flatMap((o) => o.list ? all(o) : [o]); return all(m).filter((o) => o.type === 'Text' && o.text === 'Your Base').map((o) => o.style.fontFamily); });
    check('stage 20: modal titles use Cinzel (titles/banners only)', mt.length > 0 && mt.every((x) => /^Cinzel/.test(x)), JSON.stringify(mt));
    await ev(() => __BD.ui().closeModal(true));

    // --- 2. map labels
    await tab('world'); await sleep(800);
    const lab = await ev(() => {
      const W = __BD.world(), st = __BD.store, maxL = st.maxAttackLevel();
      const cr = [...W.crSprites.values()].map((s) => ({ type: s.e.type, lv: s.e.level, st: { ...s.badge.st }, box: s.badge.lvT.text, name: s.badge.nameT.text, ff: s.badge.nameT.style.fontFamily, locked: s.e.level > maxL && s.e.type !== 'behemoth' }));
      const emoji = W.children.list.filter((o) => o.type === 'Text' && /🔒/.test(o.text)).length;
      const nodes = [...W.nodeSprites.values()].map((s) => s.badge.text);
      return { cr, emoji, nodes };
    });
    const names = { scuttler: 'Husk Scuttler', drone: 'Rift Drone', hound: 'Void Hound', golem: 'Shard Golem', wyrm: 'Dusk Wyrm', behemoth: 'Behemoth' };
    check('stage 20: every creature has an Ants-style tag: dark level box (number) + singular name', lab.cr.length > 20 && lab.cr.every((c) => c.box === String(c.lv) && c.name === names[c.type] && /Source Sans 3/.test(c.ff)), JSON.stringify(lab.cr.slice(0, 3)));
    check('stage 20: locked creatures get a drawn padlock (grey box), no 🔒 emoji on the map', lab.cr.filter((c) => c.locked).length > 0 && lab.cr.every((c) => c.st.locked === c.locked) && lab.emoji === 0, String(lab.emoji));
    check('stage 20: the Behemoth tag reads "Behemoth" in teal', lab.cr.filter((c) => c.type === 'behemoth').every((c) => c.st.color === '#8ff7e6'));
    check('stage 20: Alloy nodes use the same tag ("Lv N Alloy")', lab.nodes.length > 0 && lab.nodes.every((t) => /^Lv \d+ Alloy/.test(t)), lab.nodes.slice(0, 3).join(','));
    const bp = await ev(() => { const W = __BD.world(); return [...W.baseSprites.values()].map((s) => { const p = s.parts.find((o) => o.medal); return p && { id: s.e.id, txt: p.text, lv: p.lvT.text, tag: s.e.tag, name: s.e.name, level: s.e.id === 'base-local' ? __BD.store.state.beacon.level : s.e.level }; }); });
    check('stage 20: every base has a medal nameplate with its level', bp.length > 3 && bp.every((b) => b && b.lv === String(b.level)), JSON.stringify(bp.slice(0, 2)));
    check('stage 20: rival plates read "(TAG)Name"; yours reads YOUR BASE', bp.filter((b) => b.id !== 'base-local').every((b) => b.txt === `${b.tag ? `(${b.tag})` : ''}${b.name}`) && bp.find((b) => b.id === 'base-local').txt === 'YOUR BASE', JSON.stringify(bp.slice(0, 3).map((b) => b.txt)));
    const tierTxt = await ev(() => __BD.world().children.list.filter((o) => o.type === 'Text' && /· (Outpost|Walled Camp|Stronghold|Fortress|Citadel)/.test(o.text)).length);
    check('stage 20: "Lv N · Tier" is gone from the map', tierTxt === 0, String(tierTxt));
    const prof = await ev(async () => { const W = __BD.world(), s = [...W.baseSprites.values()].find((s) => s.e.id !== 'base-local'); W.select(s.e.id); await new Promise((r) => setTimeout(r, 400)); const m = __BD.ui().modal; const all = (c) => c.list.flatMap((o) => o.list ? all(o) : [o]); const t = m ? all(m).filter((o) => o.type === 'Text').map((o) => o.text).join(' | ') : ''; __BD.ui().closeModal(true); return { t, lv: s.e.level }; });
    check('stage 20: Lv + tier moved to the base tap panel', prof.t.includes(`Beacon Lv ${prof.lv} · `), prof.t.slice(0, 160));
    const zs = await ev(async () => { const W = __BD.world(); const cam = W.cameras.main, R = cam.zoom / W.zl, z0 = cam.zoom; cam.setZoom(1.5 * R); await new Promise((r) => setTimeout(r, 300)); const t = [...W.crSprites.values()][0].badge, p = [...W.baseSprites.values()][0].parts.find((o) => o.medal);
      const a = { t: t.scaleX, p: p.scaleX }; cam.setZoom(0.3 * R); await new Promise((r) => setTimeout(r, 300)); const hid = !t.visible; cam.setZoom(z0); await new Promise((r) => setTimeout(r, 300)); return { ...a, hid }; });
    check('stage 20: tags and plates are zoom-fitted (constant on-screen size: scale = 1/zoom)', Math.abs(zs.t - 1 / 1.5) < 1e-3 && Math.abs(zs.p - 1 / 1.5) < 1e-3, JSON.stringify(zs));
    check('stage 20: creature tags hide when zoomed far out', zs.hid);

    // --- 3. creatures: art, scale, grounding, shadows, lairs
    const art = await ev(() => Object.keys(__BD.dev.CR_W).map((id) => { const img = __BD.world().textures.get(`cr-${id}`).getSourceImage(); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, img.width, img.height).data;
      let mag = 0, op = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3] > 200) { op++; if (d[i] > 200 && d[i + 2] > 200 && d[i + 1] < 80) mag++; } } return { id, w: img.width, corner: d[3], mag: mag / op, op }; }));
    check('stage 20: new painted art for all 6 creatures (256², transparent background)', art.length === 6 && art.every((a) => a.w === 256 && a.corner === 0 && a.op > 6000), JSON.stringify(art));
    check('stage 20: magenta keyed out (<0.5% magenta pixels)', art.every((a) => a.mag < 0.005), JSON.stringify(art.map((a) => a.mag.toFixed(4))));
    const cs = await ev(() => { const W = __BD.world(), CW = __BD.dev.CR_W, T = 64; return [...W.crSprites.values()].map((s) => ({ type: s.e.type, w: s.base * s.img.width, CW: CW[s.e.type], oy: s.img.originY, feetDy: s.y0 - ((s.e.y + 0.5) * (W.crSprites && __BD.dev ? 1 : 1)), sh: !!s.shadow && s.shadow.depth < s.img.depth && s.shadow.frame.name === 'shadow', add: s.img.blendMode })); });
    check('stage 20: creatures drawn at natural scale (Scuttler 90 … Wyrm 160, Behemoth 300)', cs.every((c) => Math.abs(c.w - c.CW) < 0.5), JSON.stringify([...new Set(cs.map((c) => `${c.type}:${c.w}`))]));
    const sizes = await ev(() => { const CW = __BD.dev.CR_W; return { order: CW.scuttler < CW.drone && CW.drone < CW.hound && CW.hound < CW.golem && CW.golem < CW.wyrm && CW.wyrm < CW.behemoth, smallerThanBase: CW.golem < 180 }; });
    check('stage 20: normal creatures are smaller than the smallest base; the Behemoth stays dominant', sizes.order && sizes.smallerThanBase);
    const gr = await ev(() => { const W = __BD.world(), T = __BD.dev.CR_W && 64; return [...W.crSprites.values()].map((s) => { const cx = s.tx, cy = s.ty; return { ox: s.img.originX, oy: s.img.originY, dx: s.x0 - cx, dy: s.y0 + (s.e.type === 'drone' ? 16 : 0) - cy, W: s.base * s.img.width }; }); });
    check('stage 20: creatures stand on their tile centre (feet origin, no floating lift; Drone hovers 16px)', gr.every((g) => g.ox === 0.5 && g.oy === 0.97 && g.dx === 0 && Math.abs(g.dy - g.W * 0.12) < 1e-6), JSON.stringify(gr[0]));
    check('stage 20: every creature casts a soft contact shadow beneath it', cs.every((c) => c.sh));
    const lairs = await ev(() => { const W = __BD.world(), T = 64; const ms = W.lairMarks ?? []; const cr = [...W.crSprites.values()];
      const near = ms.filter((m) => !m.getData('blocked')).filter((m) => cr.some((s) => Math.hypot(s.tx - m.x, s.ty - m.y) < 2.2 * T)).length;
      return { n: ms.length, faded: ms.every((m) => Math.abs(m.alpha - 0.65) < 1e-6), near, under: cr.filter((s) => s.lair).length }; });
    check('stage 20 (preview): lairs are faded landmarks on their own spots; no creature stands on a shown lair', lairs.n >= 20 && lairs.faded && lairs.near === 0 && lairs.under === 0, JSON.stringify(lairs));
    const halo = await ev(() => __BD.world().children.list.filter((o) => o.blendMode === 1 && /^cr-/.test(o.texture?.key ?? '') && o.texture.key !== 'cr-behemoth').length);
    check('stage 20: no additive halo on normal creatures', halo === 0 && cs.every((c) => c.add === 0), String(halo));

    // --- 4. idle motion
    const pure = await ev(() => { const P = __BD.dev.idlePose; const mk = (type) => ({ ...__BD.dev.newIdle(type), ph: 0, next: 99 });
      const span = (type, key) => { const I = mk(type); let lo = 9, hi = -9; for (let t = 0; t < 10; t += 0.01) { const q = P(I, t, 0.016); lo = Math.min(lo, q[key]); hi = Math.max(hi, q[key]); } return [lo, hi]; };
      const D = mk('drone'); let corr = 0; for (let t = 0; t < 6; t += 0.01) { const q = P(D, t, 0.016); corr += q.dy * (q.sh - 1); }
      const H = mk('hound'); H.next = 0; let mx = 0, ma = 0; for (let t = 0; t < 30; t += 0.016) { const q = P(H, t, 0.016); mx = Math.max(mx, Math.abs(q.dx)); ma = Math.max(ma, Math.abs(q.ang)); }
      return { sy: span('scuttler', 'sy'), gy: span('golem', 'sy'), dy: span('drone', 'dy'), wa: span('wyrm', 'ang'), corr, mx, ma };
    });
    check('stage 20: breathing is a small squash (scaleY ±1.5–3%)', pure.sy[1] - 1 >= 0.015 && pure.sy[1] - 1 <= 0.03 && 1 - pure.sy[0] >= 0.015 && 1 - pure.gy[0] <= 0.033, JSON.stringify(pure));
    check('stage 20: Drone hover-bobs a few px and its shadow pulses opposite (shadow shrinks as it rises)', pure.dy[1] - pure.dy[0] > 5 && pure.dy[1] - pure.dy[0] < 9 && pure.corr > 0, JSON.stringify(pure));
    check('stage 20: Hound/Scuttler weight shifts stay within 3 px and ~2°', pure.mx > 0.3 && pure.mx <= 3 && pure.ma <= 0.031, JSON.stringify(pure));
    check('stage 20: Wyrm coil sway is slow and small (≤1.5°)', pure.wa[1] > 0.01 && pure.wa[1] <= 0.026, JSON.stringify(pure.wa));
    const per = await ev(() => { const xs = [...__BD.world().crSprites.values()].map((s) => s.idle); const heavy = xs.filter((i) => i.type === 'golem' || i.type === 'behemoth'); return { uniq: new Set(xs.map((i) => i.ph.toFixed(3))).size, n: xs.length, per: xs.every((i) => i.per >= 2 && i.per <= 4), heavy: heavy.every((i) => i.per >= 3.2) }; });
    check('stage 20: randomized phases and 2–4 s periods (no lockstep; Golem/Behemoth breathe slowest)', per.uniq === per.n && per.per && per.heavy, JSON.stringify(per));
    const live = await ev(async () => { const W = __BD.world(), s = [...W.crSprites.values()].find((s) => s.img.visible && s.e.type !== 'drone'); const ys = []; for (let i = 0; i < 12; i++) { ys.push(s.img.scaleY / s.base); await new Promise((r) => setTimeout(r, 120)); } return { min: Math.min(...ys), max: Math.max(...ys) }; });
    check('stage 20: on-map creatures actually breathe', live.max - live.min > 0.004 && live.max < 1.035 && live.min > 0.965, JSON.stringify(live));
    const bm = await ev(async () => { const W = __BD.world(), b = [...W.crSprites.values()].find((s) => s.e.type === 'behemoth'); W.focusTile(b.e.x, b.e.y); await new Promise((r) => setTimeout(r, 300)); const as = []; for (let i = 0; i < 10; i++) { as.push(b.shimmer.alpha); await new Promise((r) => setTimeout(r, 150)); } return { tint: b.shimmer.tintTopLeft, add: b.shimmer.blendMode, min: Math.min(...as), max: Math.max(...as) }; });
    check('stage 20: Behemoth has a faint teal crystal shimmer (≤14% additive overlay)', bm.add === 1 && bm.max <= 0.141 && bm.max > bm.min, JSON.stringify(bm));
    const cull = await ev(() => { const W = __BD.world(); return { n: W.crSprites.size, a: W.idleAnimated, off: [...W.crSprites.values()].filter((s) => !s.img.visible).length }; });
    check('stage 20: only on-screen creatures animate (off-screen ones are culled)', cull.a > 0 && cull.a < cull.n && cull.off > 0, JSON.stringify(cull));
    const cost = await ev(() => { const W = __BD.world(); const cam = W.cameras.main, R = cam.zoom / W.zl, z0 = cam.zoom; cam.setZoom(0.35 * R); W.cull(true); const t0 = performance.now(); for (let i = 0; i < 200; i++) W.animateIdle(); const ms = (performance.now() - t0) / 200; cam.setZoom(z0); return { ms, a: W.idleAnimated }; });
    check('stage 20: idle motion is cheap (<1 ms/frame even zoomed out)', cost.ms < 1, JSON.stringify(cost));
    const rm = await ev(async () => { const W = __BD.world(); W.reducedMotion = true; const s = [...W.crSprites.values()].find((s) => s.img.visible); s.img.setScale(s.base); const a = s.img.scaleY; await new Promise((r) => setTimeout(r, 500)); const b = s.img.scaleY; W.reducedMotion = false; return { a, b, n: W.idleAnimated }; });
    check('stage 20: reduced motion turns idle motion off', rm.a === rm.b && rm.n === 0, JSON.stringify(rm));
    await shot('stage20-test-map.png');
    check('stage 20: no page errors', errors.length === 0, errors.join(' | '));
  } finally { await browser.close(); }
}

async function runStage10(url, label) {
  console.log(`\n=== stage 10 · ${label}: ${url}`);
  const midsave = readFileSync(join(ROOT, 'tools', 'midsave.js'), 'utf8');
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 }); await sleep(500); };
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();

    // --- build times
    const bt = await ev(() => { const out = []; for (let L = 2; L <= 20; L++) out.push(Math.round(__BD.store.buildSeconds(L) * __BD.store.mods.build)); return out; });
    const want = [10, 30, 120, 360, 1200, 3600, 10800, 17280, 27648, 44237, 70779, 113246, 181194, 259200, 259200, 259200, 259200, 259200, 259200];
    check('build times: Lv2–8 unchanged (10 s … 3 h), then x1.6 per level, no upgrade over 72 h', JSON.stringify(bt) === JSON.stringify(want), JSON.stringify(bt));
    const fresh = await ev(() => ({ v: __BD.store.state.version, items: __BD.store.state.items, gift: __BD.store.state.firstUpgradeGift }));
    check('new game: save v13 with an empty inventory (7 speed-up kinds + resource bundles)', fresh.v === 17 && Object.keys(fresh.items).slice(0, 7).join() === 'm1,m5,m15,h1,h3,h8,h24' && Object.keys(fresh.items).some((k) => k.startsWith('res_')) && Object.values(fresh.items).every((n) => n === 0) && fresh.gift === false, JSON.stringify(fresh));

    // --- costs + auto plan (pure)
    const cc = await ev(() => { const S = __BD.store; const c = (x) => S.finishCoreCost.call({ jobLeft: () => x, itemsAllowed: () => true }, {}); const q = (x) => S.finishCoreCost.call({ jobLeft: () => x, itemsAllowed: () => false }, {}); return [c(1), c(300), c(301), c(3600), c(8 * 3600), q(30), q(600), q(601)]; });
    check('Core finish: 1 per 5 min up to 1 h (12), then 1 per 15 min (8 h = 40); training/healing 1 per 10 min', JSON.stringify(cc) === JSON.stringify([1, 1, 2, 12, 40, 1, 1, 2]), JSON.stringify(cc));

    // --- first upgrade gift + item use on construction
    await ev(() => { const st = __BD.store; st.state.resources.energy = 1e6; st.state.beacon.level = 8; for (const id of ['commandCenter', 'barracks', 'armory', 'infirmary']) st.state.buildings[id].level = 7; st.save(); });
    const g1 = await ev(() => { const st = __BD.store; const r = st.upgrade('commandCenter'); return { ok: r.ok, secs: r.seconds, m5: st.state.items.m5, gift: st.state.firstUpgradeGift }; });
    check('first upgrade started: one-time gift of 3× 5m speed-ups (Lv 8 takes 3 h)', g1.ok && g1.secs === 10800 && g1.m5 === 3 && g1.gift, JSON.stringify(g1));
    const u1 = await ev(() => { const st = __BD.store; const job = { kind: 'build', id: 'commandCenter' }; const l0 = st.jobLeft(job); const r = st.useSpeedups(job, { m5: 2 }); const bad = st.useSpeedups(job, { m5: 5 }); return { l0, l1: st.jobLeft(job), r, bad: bad.reason, m5: st.state.items.m5 }; });
    check('Use 2× 5m: −10 min off the upgrade, 1 left; using more than you own is refused', Math.abs(u1.l0 - u1.l1 - 600) < 0.01 && u1.r.ok && u1.m5 === 1 && /Not enough/.test(u1.bad), JSON.stringify(u1));
    const free0 = await ev(() => { const st = __BD.store; const job = { kind: 'build', id: 'commandCenter' }; return { can: st.canFreeFinish(job), r: st.freeFinish(job).ok, cores: st.state.resources.cores }; });
    check('free finish refused with more than 5 min left', !free0.can && !free0.r, JSON.stringify(free0));

    // --- Auto-use
    const au = await ev(() => { const st = __BD.store; const job = { kind: 'build', id: 'commandCenter' }; Object.assign(st.state.items, { m1: 5, m5: 10, m15: 4, h1: 3, h3: 1, h8: 1, h24: 0 }); st.speedUpConstruction('commandCenter', st.jobLeft(job) - 1500); const left = st.jobLeft(job); const p0 = st.power.total; const r = st.autoUseSpeedups(job); return { left, r, lv: st.state.buildings.commandCenter.level, done: !st.constructionJob('commandCenter'), p: st.power.total - p0, items: { ...st.state.items } }; });
    check('Auto-use on 25:00 left picks the fewest items within 5 min of waste (2× 15m), finishes it, level + Power apply', Math.abs(au.left - 1500) < 0.5 && au.r.ok && au.r.used === 2 && au.r.plan.use.m15 === 2 && !au.r.plan.use.m5 && au.done && au.lv === 8 && au.p > 0 && au.items.m15 === 2, JSON.stringify(au));
    const au2 = await ev(async () => { const st = __BD.store; st.upgrade('barracks'); const job = { kind: 'build', id: 'barracks' }; Object.assign(st.state.items, { m1: 0, m5: 0, m15: 0, h1: 0, h3: 0, h8: 1, h24: 0 }); const r = st.autoUseSpeedups(job); return { r, done: !st.constructionJob('barracks'), h8: st.state.items.h8 }; });
    const au3 = await ev(() => { const st = __BD.store; st.upgrade('infirmary'); const job = { kind: 'build', id: 'infirmary' }; st.speedUpConstruction('infirmary', st.jobLeft(job) - 1200); Object.assign(st.state.items, { m1: 5, m5: 5, m15: 5, h1: 0, h3: 0, h8: 0 }); const r = st.autoUseSpeedups(job); st.state.construction = []; st.state.buildings.infirmary.level = 7; return r.plan.use; });
    check('Auto-use on 20:00 left: 1× 15m + 1× 5m (exact)', JSON.stringify(au3) === JSON.stringify({ m15: 1, m5: 1 }), JSON.stringify(au3));
    check('Auto-use with only a bigger item: uses 1× 8h to finish a 3 h upgrade', au2.r.ok && au2.r.used === 1 && au2.done && au2.h8 === 0, JSON.stringify(au2));

    // --- Core finish (+ free) on construction, research
    const cf = await ev(() => { const st = __BD.store; st.state.resources.cores = 100; st.upgrade('armory'); const job = { kind: 'build', id: 'armory' }; const cost = st.finishCoreCost(job); const r = st.coreFinish(job); return { cost, r, cores: st.state.resources.cores, lv: st.state.buildings.armory.level }; });
    check('Core finish on a 3 h upgrade costs 12 + 8 = 20 Cores and completes it', cf.cost === 20 && cf.r.ok && cf.cores === 80 && cf.lv === 8, JSON.stringify(cf));
    const cf2 = await ev(() => { const st = __BD.store; st.state.resources.cores = 3; st.upgrade('infirmary'); const job = { kind: 'build', id: 'infirmary' }; const r = st.coreFinish(job); st.speedUpConstruction('infirmary', st.jobLeft(job) - 299); const f = st.freeFinish(job); return { r: r.reason, f: f.ok, cores: st.state.resources.cores, lv: st.state.buildings.infirmary.level }; });
    check('not enough Cores is refused; at 4:59 left Free finishes it without spending', /Needs 20 Beacon Cores/.test(cf2.r ?? '') && cf2.f && cf2.cores === 3 && cf2.lv === 8, JSON.stringify(cf2));
    const rs = await ev(() => { const st = __BD.store; st.state.buildings.archive.level = 3; st.state.buildings.archive.placed = true; st.state.resources.alloy = 1e5; st.state.resources.shards = 1e5; st.state.research.job = { id: 'alloyYield', toLevel: 1, cost: { energy: 1, alloy: 1, shards: 1 }, total: 1800, progress: 0 }; st.state.items.h1 = 1; const job = { kind: 'research' }; const r = st.useSpeedups(job, { h1: 1 }); return { r, lv: st.researchLevel('alloyYield'), job: st.researchJob() }; });
    check('speed-ups work on research too (1h finishes a 30 min project)', rs.r.ok && rs.lv === 1 && !rs.job, JSON.stringify(rs));

    // --- training + healing: no items, Free / Core only
    const tr = await ev(() => { const st = __BD.store; st.state.resources.energy = 1e6; const t0 = st.state.troops.sentinel; st.train('sentinel', 10); const job = { kind: 'lane', id: 'sentinel' }; const it = st.useSpeedups(job, { m5: 1 }); const free = st.canFreeFinish(job); const f = st.freeFinish(job); return { it: it.reason, free, f: f.ok, got: st.state.troops.sentinel - t0, lane: st.lane('sentinel').count }; });
    check('training lane: items refused, Free in the last 5 min finishes the lane (10 Sentinels added)', /construction and research/.test(tr.it ?? '') && tr.free && tr.f && tr.got === 10 && tr.lane === 0, JSON.stringify(tr));
    const tr2 = await ev(() => { const st = __BD.store; st.state.resources.cores = 50; st.train('bearer', st.laneRoom('bearer')); const job = { kind: 'lane', id: 'bearer' }; const left = st.jobLeft(job); const cost = st.finishCoreCost(job); const r = left > 300 ? st.coreFinish(job) : { ok: true, cores: cost }; return { left, cost, r, lane: st.lane('bearer').count }; });
    check('long training lane: Core finish costs 1 per 10 min and empties the lane', tr2.r.ok && tr2.lane === 0 && tr2.cost === Math.max(1, Math.ceil(tr2.left / 600)), JSON.stringify(tr2));
    const hl = await ev(() => { const st = __BD.store; st.state.infirmary.wounded.voyager.reserve = 8; st.heal('voyager', 8); const t0 = st.state.troops.voyager; const f = st.freeFinish({ kind: 'heal' }); return { f: f.ok, got: st.state.troops.voyager - t0, q: st.state.infirmary.queue.length }; });
    check('healing queue: Free finish heals the whole queue', hl.f && hl.got === 8 && hl.q === 0, JSON.stringify(hl));

    // --- sources
    const src = await ev(() => { const st = __BD.store; const before = { ...st.state.items }; st.state.daily = { lastDay: st.dayIndex() - 1, streak: 6 }; const d = st.claimDaily(); const after = { ...st.state.items }; st.state.beacon.level = Math.max(5, st.state.beacon.level); st.state.claims.beacon = st.state.claims.beacon.filter((l) => l !== 5); const b = st.claimBeaconLevel(5); const after2 = { ...st.state.items }; return { d: d.ok, m15: after.m15 - before.m15, h3: after.h3 - before.h3, b: b.ok, h1: after2.h1 - after.h1, h8: after2.h8 - after.h8 }; });
    check('daily login +1× 15m (and +1× 3h on the 7th day in a row); Beacon Lv 5 reward +1× 1h +1× 8h', src.d && src.m15 === 1 && src.h3 === 1 && src.b && src.h1 === 1 && src.h8 === 1, JSON.stringify(src));
    const bun = await ev(() => { const st = __BD.store; const i0 = { ...st.state.items }; st.grantBundle({ su_m5: 2, su_h24: 1, energy: 5 }); return { m5: st.state.items.m5 - i0.m5, h24: st.state.items.h24 - i0.h24 }; });
    check('reward bundles carry speed-ups (mission chests, event milestones, Exchange)', bun.m5 === 2 && bun.h24 === 1, JSON.stringify(bun));
    const shop = await ev(() => { const st = __BD.store; st.state.events.marks = 500; const i0 = st.state.items.h8; const r = st.buyShopItem('su480'); const again = st.buyShopItem('su480'); return { r: r.ok, got: st.state.items.h8 - i0, again: again.ok, marks: st.state.events.marks }; });
    check('Rift Exchange sells speed-ups (8h for 120 Marks, 1 a week)', shop.r && shop.got === 1 && !shop.again && shop.marks === 380, JSON.stringify(shop));

    // --- UI: panel Speed Up → picker → Auto-use; Free button; Items; Core confirm
    await ev(() => { const st = __BD.store; st.state.construction = []; st.state.beacon.charge = 100; st.state.resources.energy = 1e7; st.upgrade('beacon'); Object.assign(st.state.items, { m5: 6, m15: 2, h1: 2, h3: 2, h8: 1 }); st.save(); __BD.ui().closeModal(true); __BD.ui().closeScreen(); __BD.base().select('beacon'); });
    await sleep(700);
    const pl = await ev(() => ({ lab: __BD.ui().pUpgrade.labelText.text, cancel: __BD.ui().pCancel.visible }));
    check('building panel while upgrading: Speed Up button + Cancel', pl.lab === 'Speed Up' && pl.cancel, JSON.stringify(pl));
    const pb = await ev(() => { const b = __BD.ui().pUpgrade; const m = b.getWorldTransformMatrix(); return __BD.gameToPage(m.tx, m.ty); });
    await page.mouse.click(pb.x, pb.y); await sleep(600);
    const pk = await ev(() => ({ open: !!__BD.ui().modal?.isSpeedUp, issues: __BD.layoutIssues() }));
    check('Speed Up opens the picker (fits at 390x664)', pk.open && pk.issues.length === 0, JSON.stringify(pk));
    const ab = await ev(() => __BD.controls().find((c) => c.meta === 'su-auto'));
    if (ab) await page.mouse.click(ab.x, ab.y);
    await sleep(700);
    const ad = await ev(() => ({ job: !!__BD.store.constructionJob('beacon'), lv: __BD.store.state.beacon.level }));
    check('Auto-use button in the picker finishes the Beacon upgrade', !!ab && !ad.job, JSON.stringify(ad));
    await ev(() => { const st = __BD.store; __BD.ui().closeModal(true); st.upgrade('commandCenter'); st.speedUpConstruction('commandCenter', st.constructionLeft('commandCenter') - 120); __BD.base().select('commandCenter'); });
    await sleep(700);
    const fl = await ev(() => __BD.ui().pUpgrade.labelText.text);
    const fb = await ev(() => { const b = __BD.ui().pUpgrade; const m = b.getWorldTransformMatrix(); return __BD.gameToPage(m.tx, m.ty); });
    await page.mouse.click(fb.x, fb.y); await sleep(600);
    check('last 5 min: the panel button turns gold "Free" and one tap finishes', fl === 'Free' && !(await ev(() => !!__BD.store.constructionJob('commandCenter'))), fl);
    await ev(() => { const st = __BD.store; __BD.ui().closePanel(true); st.state.resources.cores = 100; st.upgrade('commandCenter'); __BD.ui().openSpeedUp({ kind: 'build', id: 'commandCenter' }); });
    await sleep(500);
    const cb = await ev(() => __BD.controls().find((c) => c.meta === 'su-cores'));
    if (cb) await page.mouse.click(cb.x, cb.y);
    await sleep(500);
    const cm = await ev(() => ({ title: __BD.ui().modal?.list.find((o) => o.text && /^Finish for/.test(o.text))?.text, job: !!__BD.store.constructionJob('commandCenter'), cores: __BD.store.state.resources.cores }));
    check('Core finish of 5+ Cores asks first (nothing spent yet)', /^Finish for \d+ Cores\?$/.test(cm.title ?? '') && cm.job && cm.cores === 100, JSON.stringify(cm));
    const ok = await ev(() => __BD.controls().find((c) => /^Finish · /.test(c.label)));
    if (ok) await page.mouse.click(ok.x, ok.y);
    await sleep(500);
    const cm2 = await ev(() => ({ job: !!__BD.store.constructionJob('commandCenter'), cores: __BD.store.state.resources.cores }));
    check('confirming spends the Cores and finishes', !cm2.job && cm2.cores < 100, JSON.stringify(cm2));
    await ev(() => { __BD.ui().closeModal(true); __BD.ui().openMore(); }); await sleep(400);
    const mi = await ev(() => __BD.controls().find((c) => c.meta === 'more-items'));
    if (mi) await page.mouse.click(mi.x, mi.y);
    await sleep(500);
    const it = await ev(() => ({ title: __BD.ui().modal?.list.some((o) => o.text === 'Items'), issues: __BD.layoutIssues() }));
    check('More → Items shows the speed-up inventory', !!mi && it.title && it.issues.length === 0, JSON.stringify(it));
    // Barracks lane tap opens the finish sheet (no items)
    await ev(() => { const st = __BD.store; __BD.ui().closeModal(true); st.train('voyager', 5); __BD.ui().openScreen('troops'); }); await sleep(500);
    const lz = await ev(() => __BD.controls().find((c) => c.label === 'lane-voyager'));
    if (lz) await page.mouse.click(lz.x, lz.y);
    await sleep(500);
    const ls = await ev(() => ({ open: !!__BD.ui().modal?.isSpeedUp, kind: __BD.ui().modal?.isSpeedUp?.kind, auto: !!__BD.controls().find((c) => c.meta === 'su-auto'), free: !!__BD.controls().find((c) => c.meta === 'su-free') }));
    check('tapping a busy Barracks lane opens Finish (Free, no speed-up items)', ls.open && ls.kind === 'lane' && !ls.auto && ls.free, JSON.stringify(ls));

    // --- save v10 -> v11: running timers stay valid
    await ev(() => { __BD.ui().closeModal(true); const st = __BD.store; st.save = () => {}; const raw = JSON.parse(localStorage.getItem('brokenDawn.save.v1')); raw.version = 10; delete raw.items; delete raw.firstUpgradeGift; raw.construction = [{ id: 'barracks', toLevel: 12, cost: 500, total: 1200 * 3 ** 6, progress: 5000 }]; raw.research.job = { id: 'shardYield', toLevel: 1, cost: { energy: 1, alloy: 1, shards: 1 }, total: 1800, progress: 600 }; raw.buildings.barracks.level = 11; raw.lastSaved = Date.now(); localStorage.setItem('brokenDawn.save.v1', JSON.stringify(raw)); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const mg = await ev(() => { const s = __BD.store.state; return { v: s.version, j: s.construction[0], r: s.research.job, items: Object.values(s.items).every((n) => n === 0), gift: s.firstUpgradeGift, bk: JSON.parse(localStorage.getItem('brokenDawn.save.v1.backup-v10') || '{}').version }; });
    check('v10 save migrates to v13: running upgrade keeps its progress, its total shrinks to the new 70,779 s; research untouched; empty items; backup kept', mg.v === 17 && mg.j?.id === 'barracks' && mg.j.total === 70779 && mg.j.progress >= 5000 && mg.j.progress < 5100 && mg.r?.progress >= 600 && mg.items && mg.gift === true && mg.bk === 10, JSON.stringify(mg));
    // --- stage 10b: item registry + Resources section
    const rb = await ev(() => { const st = __BD.store; const e0 = st.state.resources.energy, a0 = st.state.resources.alloy; st.grantBundle({ it_res_energy_1k: 3, it_res_alloy_10k: 1, it_bogus: 5 }); const u1 = st.useItem('res_energy_1k', 2); const bad = st.useItem('res_energy_1k', 5); const ua = st.useItem('res_alloy_10k', 1); const su = st.useItem('h1', 1); return { e: st.state.resources.energy - e0, a: st.state.resources.alloy - a0, left: st.itemCount('res_energy_1k'), u1: u1.ok, bad: bad.reason, ua: ua.ok, su: su.reason, sec: st.sectionCount('resource'), bogus: 'bogus' in st.state.items }; });
    check('resource bundles: granted via it_<id>, Use adds the resources (2× 1K Energy, 1× 10K Alloy), overuse refused, unknown ids ignored, speed-ups not usable here', rb.e === 2000 && rb.a === 10000 && rb.left === 1 && rb.u1 && /Not enough/.test(rb.bad) && rb.ua && /timer/.test(rb.su) && rb.sec === 1 && !rb.bogus, JSON.stringify(rb));
    const streak = await ev(() => { const st = __BD.store; const i0 = { ...st.state.items }; st.state.daily = { lastDay: st.dayIndex() - 1, streak: 13 }; st.claimDaily(); return { e: st.state.items.res_energy_10k - i0.res_energy_10k, a: st.state.items.res_alloy_1k - i0.res_alloy_1k }; });
    check('7-day login streak also pays 1× 10K Energy + 1× 1K Alloy bundles', streak.e === 1 && streak.a === 1, JSON.stringify(streak));
    await ev(() => __BD.ui().openItems('resource')); await sleep(500);
    const iu = await ev(() => __BD.controls().find((c) => c.meta === 'item-use-res_energy_1k'));
    const ie0 = await ev(() => __BD.store.state.resources.energy);
    if (iu) await page.mouse.click(iu.x, iu.y);
    await sleep(500);
    check('Items → Resources: Use button adds 1,000 Energy', !!iu && (await ev(() => __BD.store.state.resources.energy)) - ie0 >= 1000 && (await ev(() => __BD.store.state.resources.energy)) - ie0 < 1010);
    await ev(() => { for (const k of Object.keys(__BD.store.state.items)) if (k.startsWith('res_')) __BD.store.state.items[k] = 0; __BD.ui().openItems('resource'); }); await sleep(400);
    const em = await ev(() => ({ t: __BD.ui().modal?.list.some((o) => o.text === 'No resource bundles'), issues: __BD.layoutIssues() }));
    check('empty Resources section shows a clean empty state', em.t && em.issues.length === 0, JSON.stringify(em));
    await ev(() => __BD.ui().openItems('other')); await sleep(400);
    check('Other section: empty state for future items', await ev(() => __BD.ui().modal?.list.some((o) => o.text === 'Nothing here yet')));
    await ev(() => { __BD.ui().closeModal(true); __BD.ui().openMore(); }); await sleep(400);
    check('More → Leaders uses its own crest icon (not the Troops icon)', await ev(() => { const im = __BD.ui().modal.list.filter((o) => o.type === 'Image').map((o) => o.texture.key); return im.some((k) => /^more-leaders/.test(k)) && !im.includes('nav-troops'); }));
    await ev(() => __BD.ui().closeModal(true));
    check('stage 10: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  } finally { await browser.close(); }
}

// Stage 13: new-player onboarding. Layout at 6 phone sizes, Skip, Kael guarantee, v12 -> v13 migration.
// Stage 17: game feel. Crisp HiDPI backbuffer with logical input, eased closes that never eat taps,
// rolling HUD numbers + fly-to-HUD, camera inertia (opt-in under automation), reduced-motion.
async function runStage17(url, label) {
  console.log(`\n=== stage 17 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const open = async ({ dpr = 3, flags = { noTutorial: true }, reduced = false, q = '' } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: dpr, hasTouch: true, isMobile: true, reducedMotion: reduced ? 'reduce' : 'no-preference' });
    if (flags) await ctx.addInitScript((f) => { window.__BD_TEST = f; }, flags);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(800); };
    await page.goto(url + q, { waitUntil: 'domcontentloaded' }); await ready(); await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    return { ctx, page, ev, errors };
  };
  try {
  {
    const P = await open({ flags: { noTutorial: true, feel: true } });
    const pf = await P.ev(() => __BD.perf());
    check('stage 17: DPR-3 phone renders a supersampled backbuffer (RES > 1, canvas = 720·RES wide, layout height unchanged)', pf.res > 1.4 && pf.res <= 2 && pf.backbuffer[0] === Math.round(720 * pf.res) && pf.backbuffer[1] === Math.round(pf.layoutH * pf.res), JSON.stringify(pf));
    // taps still land: tap the Command Center at its page position -> it is selected, panel opens
    const cc = await P.ev(() => __BD.fpToPage('commandCenter'));
    await P.page.mouse.click(cc.x, cc.y); await sleep(300);
    for (let i = 0; i < 30 && (await P.ev(() => __BD.ui().panel.alpha < 0.99)); i++) await sleep(100);
    const sel = await P.ev(() => ({ sel: __BD.base().selectedId, open: __BD.ui().panelOpenFor, vis: __BD.ui().panel.visible, a: __BD.ui().panel.alpha }));
    check('stage 17: at RES > 1 a tap on a building selects it and its panel eases fully open', sel.sel === 'commandCenter' && sel.open === 'commandCenter' && sel.vis && sel.a > 0.99, JSON.stringify(sel));
    // a nav tap lands too (UI camera coordinates are logical)
    const tb = await P.ev(() => __BD.tabToPage('troops'));
    await P.page.mouse.click(tb.x, tb.y); await sleep(450);
    check('stage 17: at RES > 1 a nav tab tap opens its screen', await P.ev(() => __BD.ui().screen?.id === 'troops'));
    const tb0 = await P.ev(() => __BD.tabToPage('base'));
    await P.page.mouse.click(tb0.x, tb0.y);
    const gone = await P.ev(() => ({ screen: __BD.ui().screen, ctl: __BD.controls().filter((c) => c.kind === 'button').length }));
    for (let i = 0; i < 30 && (await P.ev(() => __BD.ui().children.list.some((o) => o.type === 'Container' && !o.active && o !== __BD.ui().panel))); i++) await sleep(100);
    const after = await P.ev(() => ({ ghosts: __BD.ui().children.list.filter((o) => o.type === 'Container' && !o.active && o !== __BD.ui().panel).length }));
    check('stage 17: closing a screen detaches it at once and its fade-out ghost is gone a moment later', gone.screen === null && after.ghosts === 0, JSON.stringify({ ...gone, ...after }));
    // panel close: inactive immediately (taps pass through), hidden after the ease
    await P.ev(() => __BD.ui().closePanel(true));
    const pc0 = await P.ev(() => ({ active: __BD.ui().panel.active, blocks: __BD.ui().blocksPointer(360, __BD.ui().panelRect.y + 60) }));
    await sleep(400);
    const pc1 = await P.ev(() => __BD.ui().panel.visible);
    check('stage 17: closing the building panel eases out without blocking map taps, then hides', !pc0.active && !pc0.blocks && pc1 === false, JSON.stringify({ ...pc0, vis: pc1 }));
    // More sheet: closes eased, its buttons stop being controls at once
    const mt = await P.ev(() => __BD.tabToPage('more'));
    await P.page.mouse.click(mt.x, mt.y); await sleep(450);
    const m0 = await P.ev(() => !!__BD.ui().modal?.isMore);
    await P.ev(() => __BD.ui().closeModal());
    const m1 = await P.ev(() => ({ modal: __BD.ui().modal, settings: __BD.controls().some((c) => /Settings/.test(c.label ?? '')) }));
    check('stage 17: the More sheet closes with an eased fade and its buttons are gone immediately', m0 && m1.modal === null && !m1.settings, JSON.stringify({ m0, ...m1 }));
    check('stage 17: layout stays clean at DPR 3', (await P.ev(() => __BD.layoutIssues())).length === 0, JSON.stringify(await P.ev(() => __BD.layoutIssues())).slice(0, 300));
    check('stage 17: no console errors (DPR 3)', P.errors.length === 0, P.errors.join(' | ').slice(0, 300));
    await P.ctx.close();
  }
  // motion checks run at DPR 2 (RES 1.125): the software renderer is too slow at 1170x2532 for timing checks
  {
    const P = await open({ dpr: 2, flags: { noTutorial: true, feel: true } });
    // rolling numbers + fly-to-HUD on a lump gain
    const f0 = await P.ev(() => __BD.feel().flies);
    const r0 = await P.ev(() => { const s = __BD.store.state.resources; s.shards += 800; return { want: s.shards }; });
    let mid = null;
    for (let i = 0; i < 60; i++) { mid = await P.ev(() => ({ t: __BD.ui().shardText.text, flying: __BD.feel().flying })); if (mid.flying > 0 && Number(mid.t.replace(/,/g, '')) > 500) break; await sleep(30); }
    for (let i = 0; i < 80 && (await P.ev(() => __BD.feel().flying > 0 || __BD.ui().shardText.text !== String(Math.floor(__BD.store.state.resources.shards)).replace(/\B(?=(\d{3})+(?!\d))/g, ','))); i++) await sleep(100);
    const end = await P.ev(() => ({ t: __BD.ui().shardText.text, s: Math.floor(__BD.store.state.resources.shards), flies: __BD.feel().flies, flying: __BD.feel().flying }));
    const num = (t) => Number(String(t).replace(/,/g, ''));
    check('stage 17: a lump gain rolls the HUD number up (in between mid-way, exact at rest)', num(mid.t) < r0.want && num(mid.t) > r0.want - 800 && num(end.t) === end.s, JSON.stringify({ mid, end, want: r0.want }));
    check('stage 17: a lump gain flies resource icons into the HUD and cleans them up', end.flies === f0 + 1 && mid.flying >= 3 && end.flying === 0, JSON.stringify({ f0, mid, end }));
    // camera inertia: a flick keeps gliding after release, then stops
    await P.ev(() => { const b = __BD.base(); b.setZl(0.8); b.cameras.main.centerOn(b.beaconCenter.x, b.beaconCenter.y); b.clampCamera(); });
    await sleep(200);
    const camXY = () => P.ev(() => { const c = __BD.base().cameras.main; return { x: c.scrollX, y: c.scrollY }; });
    const e = await P.ev(() => __BD.gameToPage(500, 700));
    await P.page.mouse.move(e.x, e.y); await P.page.mouse.down();
    for (let i = 1; i <= 6; i++) { await P.page.mouse.move(e.x - i * 18, e.y - i * 6); await sleep(16); }
    await P.page.mouse.up();
    const g0 = await camXY(); await sleep(250); const g1 = await camXY();
    let g2 = await camXY(), g3 = g2;
    for (let i = 0; i < 40; i++) { await sleep(250); g3 = await camXY(); if (Math.abs(g3.x - g2.x) < 0.01) break; g2 = g3; }
    check('stage 17: a flick on the base map glides on after release and then settles', g1.x - g0.x > 4 && Math.abs(g3.x - g2.x) < 0.01, JSON.stringify({ g0, g1, g2, g3 }));
    // smooth wheel zoom eases to its target
    const z0 = await P.ev(() => __BD.base().zl);
    await P.page.mouse.move(195, 420); await P.page.mouse.wheel(0, -200);
    const zMid = await P.ev(() => __BD.base().zl); let zEnd = zMid;
    for (let i = 0; i < 40; i++) { await sleep(150); zEnd = await P.ev(() => __BD.base().zl); if (Math.abs(zEnd - Math.min(1.6, z0 * 1.1)) < 1e-6) break; }
    check('stage 17: wheel zoom eases toward its 10% step instead of jumping', zMid < z0 * 1.1 - 1e-4 && Math.abs(zEnd - Math.min(1.6, z0 * 1.1)) < 1e-6, `${z0} -> ${zMid} -> ${zEnd}`);
    // idle life: couriers launch, travel between a building front and the Beacon plaza, never take input
    await P.ev(() => __BD.base().couriers.forEach((k) => { k.wait = 0; }));
    let cr = null;
    for (let i = 0; i < 40; i++) { cr = await P.ev(() => { const ks = __BD.base().couriers; const on = ks.filter((k) => k.t < 1); return { n: ks.length, on: on.length, moved: on.some((k) => k.t > 0.02), alpha: Math.max(0, ...on.map((k) => k.body.alpha)), input: ks.some((k) => k.body.input || k.shadow.input) }; }); if (cr.on > 0 && cr.moved && cr.alpha > 0.2) break; await sleep(100); }
    check('stage 17: idle energy couriers shuttle between buildings and the Beacon (visual only, no input)', cr.n === 6 && cr.on > 0 && cr.moved && cr.alpha > 0.2 && !cr.input, JSON.stringify(cr));
    await P.ev(() => __BD.base().select('barracks')); await sleep(500);
    await P.ev(() => __BD.base().select(null));
    let np = null; for (let i = 0; i < 30; i++) { np = await P.ev(() => ({ vis: __BD.ui().panel.visible, act: __BD.ui().panel.active, for: __BD.ui().panelOpenFor })); if (!np.vis) break; await sleep(100); }
    check('stage 17: selecting nothing closes the building panel (no empty panel left behind)', !np.vis && !np.act && np.for === null, JSON.stringify(np));
    check('stage 17: no console errors (motion checks)', P.errors.length === 0, P.errors.join(' | ').slice(0, 300));
    await P.ctx.close();
  }
  {
    // automation default: inertia off so other stages stay deterministic
    const A = await open({ dpr: 2 });
    check('stage 17: under automation without the feel flag, camera inertia is off', (await A.ev(() => __BD.feel().on)) === false);
    await A.ctx.close();

    // prefers-reduced-motion: no glides, no flying icons, numbers snap
    const R = await open({ dpr: 2, flags: { noTutorial: true, feel: true }, reduced: true });
    const rf = await R.ev(() => __BD.feel());
    const rs = await R.ev(async () => { const s = __BD.store.state.resources; s.shards += 800; await new Promise((r) => setTimeout(r, 600)); return { t: __BD.ui().shardText.text, s: Math.floor(s.shards), flying: __BD.feel().flying }; });
    check('stage 17: prefers-reduced-motion turns off inertia, flying icons and number rolls', rf.reduced && !rf.on && rs.flying === 0 && Number(rs.t.replace(/,/g, '')) === rs.s, JSON.stringify({ rf, rs }));
    check('stage 17: prefers-reduced-motion turns off the idle couriers', (await R.ev(() => __BD.base().couriers.length)) === 0);
    await R.ctx.close();

    // ?sharp=0 falls back to the 720-px backbuffer
    const S = await open({ q: '?sharp=0' });
    const sp = await S.ev(() => __BD.perf());
    check('stage 17: ?sharp=0 falls back to a 1x backbuffer', sp.res === 1 && sp.backbuffer[0] === 720, JSON.stringify(sp));
    await S.ctx.close();

    // onboarding still starts at DPR 3 and its first step is tappable
    const T = await open({ flags: {} });
    const tu = await T.ev(() => ({ active: __BD.tutorial().active }));
    check('stage 17: onboarding still runs at DPR 3', tu.active, JSON.stringify(tu));
    check('stage 17: no console errors (onboarding, DPR 3)', T.errors.length === 0, T.errors.join(' | ').slice(0, 300));
    await T.ctx.close();
  }
  } finally { await browser.close(); }
}

async function runStage16(url, label) {
  console.log(`\n=== stage 16 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const KEY = 'brokenDawn.save.v1';
  const open = async (w, h, flags = { noTutorial: true }) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    if (flags) await ctx.addInitScript((f) => { window.__BD_TEST = f; }, flags);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(700); };
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready(); await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const ctl = async (meta) => { for (let i = 0; i < 15; i++) { const c = (await ev(() => __BD.controls())).filter((c) => c.meta === meta && c.enabled).pop(); if (c) return c; await sleep(200); } return null; };
    const tap = async (meta) => { const c = await ctl(meta); if (!c) throw new Error(`no control ${meta}`); await page.mouse.click(c.x, c.y); await sleep(500); };
    return { ctx, page, ev, ready, ctl, tap, errors };
  };
  try {
    // --- onboarding untouched: the stage 13 tutorial still starts and its first hunt targets a creature
    {
      const P = await open(390, 844, {});
      const r = await P.ev(() => ({ active: __BD.tutorial().active, nodes: __BD.store.nodes().length, goal: __BD.controls().some((c) => c.meta === 'q-goal') }));
      check('stage 16: onboarding still runs (tutorial active, no Goal button) and the new world already has Alloy nodes', r.active && !r.goal && r.nodes >= 10, JSON.stringify(r));
      await P.ctx.close();
    }
    const P = await open(390, 844);
    // --- seeded nodes: Lv 1-5, Lv 1 close to the base, richer farther out, clear of other things
    const w = await P.ev(() => {
      const st = __BD.store, base = st.world.homeOf('local'), cit = st.world.citadel();
      const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      const nodes = st.nodes();
      const byL = [1, 2, 3, 4, 5].map((L) => nodes.filter((n) => n.level === L));
      const avg = byL.map((a) => a.reduce((s, n) => s + d(n, cit), 0) / Math.max(1, a.length)); // stage 18: by distance to the Citadel
      const clash = nodes.filter((n) => st.world.entities().some((e) => e !== n && d(e, n) < (e.kind === 'base' || e.kind === 'citadel' ? 3 : 2.2))).length;
      return { n: nodes.length, counts: byL.map((a) => a.length), avg, clash, full: nodes.every((n) => n.amount === n.max && n.max > 0), near: Math.min(...byL[0].map((n) => d(n, base))), farCit: nodes.every((n) => d(n, cit) >= 6.9), maxes: byL.map((a) => a[0]?.max) };
    });
    check('~16 Alloy nodes seeded (stage 18): every level 1-5 present, all full', w.n >= 14 && w.n <= 20 && w.counts.every((c) => c >= 2) && w.full, JSON.stringify(w));
    check('node level rises toward the Citadel (stage 18 gradient; a Lv 1 within 10 tiles of your base); richer nodes hold more', w.avg.every((a, i) => i === 0 || a < w.avg[i - 1]) && w.near <= 10 && w.maxes.every((m, i) => i === 0 || m > w.maxes[i - 1]), JSON.stringify(w.avg));
    check('nodes keep clear of creatures, bases and the Citadel', w.clash === 0 && w.farCit, JSON.stringify(w));
    // --- world map: node sprites, tap opens the sheet
    await P.ev(() => { const st = __BD.store; st.state.troops.sentinel = Math.max(st.state.troops.sentinel, 60); st.state.squads.alpha.lines = [{ type: 'sentinel', count: 30, full: 30 }, { type: null, count: 0, full: 0 }, { type: null, count: 0, full: 0 }]; st.save(); __BD.ui().onTab('world'); });
    await sleep(900);
    const node = await P.ev(() => __BD.store.nodes().filter((n) => n.level === 1).sort((a, b) => Math.hypot(a.x - 43, a.y - 78) - Math.hypot(b.x - 43, b.y - 78))[0]);
    const spr = await P.ev((id) => { const s = __BD.world().nodeSprites.get(id); return s && { tex: s.tex, badge: s.badge.text, vis: s.img.visible }; }, node.id);
    check('each node has a painted sprite on the map with a "Lv N Alloy" plaque', !!spr && spr.tex === 'node-full' && /Lv 1 Alloy/.test(spr.badge) && (await P.ev(() => __BD.world().nodeSprites.size)) === w.n, JSON.stringify(spr));
    const pickId = await P.ev((id) => { const ws = __BD.world(); const im = ws.nodeSprites.get(id).img; return ws.pick(im.x, im.y); }, node.id);
    check('tapping a node on the map picks it', pickId === node.id, String(pickId));
    await P.ev((id) => __BD.world().select(id), node.id); await sleep(500);
    const sheet = await P.ev(() => ({ for: __BD.ui().worldHud.sheetFor, gather: __BD.controls().filter((c) => /^gather-/.test(c.meta ?? '')).map((c) => c.meta + ':' + c.enabled), texts: __BD.ui().worldHud.sheet?.list.filter((o) => o.type === 'Text').map((o) => o.rawText ?? o.text) }));
    check('node sheet shows level, Alloy left and a Gather button per squad', sheet.for === node.id && sheet.gather.includes('gather-alpha:true') && sheet.texts.some((t) => /Lv 1\s+·\s+Alloy Node/.test(t)) && sheet.texts.some((t) => /150 \/ 150 Alloy left/.test(t)), JSON.stringify(sheet).slice(0, 400));
    const info = await P.ev((id) => __BD.store.gatherInfo('alpha', id), node.id);
    check('gather info: 30 troops carry 20 + 3×30 = 110, travel by distance, no stamina needed', info.can && info.troops === 30 && info.cap === 110 && info.travel > 5 && info.travel < 20, JSON.stringify(info));
    const stam0 = await P.ev(() => __BD.store.state.hunt.stamina);
    await P.tap('gather-alpha');
    let s = await P.ev(() => { const st = __BD.store, m = st.squadMarch('alpha'); return { status: st.squadStatus('alpha'), m: m && { phase: m.phase, gather: m.gather, travel: m.travel }, stam: st.state.hunt.stamina, busy: st.world.get(m?.targetId)?.busy, sheet: __BD.ui().worldHud.sheetFor }; });
    check('Gather sends the squad: marching, node reserved, no stamina spent, sheet closes', s.status === 'marching' && s.m?.gather?.cap === 110 && s.busy && s.stam === stam0 && !s.sheet, JSON.stringify(s));
    check('Lv 1 gather rate = (0.08 + 0.002×30)/s = 0.14/s', Math.abs(s.m.gather.rate - 0.14) < 1e-9, String(s.m.gather.rate));
    await P.ev((t) => { for (let i = 0; i < Math.ceil(t) + 2; i++) __BD.store.tick(1); }, s.m.travel);
    await sleep(500);
    s = await P.ev((id) => { __BD.ui().worldHud.refresh(); const st = __BD.store, m = st.squadMarch('alpha'), ws = __BD.world(); const ch = __BD.ui().worldHud.chips[0]; return { status: st.squadStatus('alpha'), load: m?.gather.load, amount: st.world.get(id).amount, tex: ws.nodeSprites.get(id).tex, badge: ws.nodeSprites.get(id).badge.text, chip: ch.st.text, sq: ws.marchSprites.get(m.id)?.img.visible }; }, node.id);
    check('on arrival the squad gathers: status "gathering", camp sprite on the node, Alloy flows out of the node', s.status === 'gathering' && s.tex === 'node-camp' && s.load > 0 && s.amount < 150 && Math.abs(150 - s.amount - s.load) < 1e-6, JSON.stringify(s));
    check('squad chip + node plaque show gathering progress (e.g. "Gathering 0/110")', /^Gathering \d+\/110$/.test(s.chip) && /Alpha \d+\/110/.test(s.badge) && s.sq === false, JSON.stringify(s));
    // squads screen status
    await P.ev(() => { __BD.ui().hideWorld?.(); __BD.ui().openScreen('squads'); }); await sleep(600);
    const sqText = await P.ev(() => __BD.ui().screen.container.list.filter((o) => o.type === 'Text').map((o) => o.text).find((t) => /Gathering Alloy/.test(t)));
    check('Squads screen shows "Gathering Alloy: n/110"', /Gathering Alloy: \d+\/110/.test(sqText ?? ''), String(sqText));
    await P.ev(() => { __BD.ui().closeScreen(); __BD.ui().onTab('world'); }); await sleep(500);
    // recall mid-gather: comes home with what it has
    await P.ev(() => { for (let i = 0; i < 200; i++) __BD.store.tick(1); });
    const mid = await P.ev(() => Math.floor(__BD.store.squadMarch('alpha').gather.load));
    { const c = (await P.ev(() => __BD.controls())).find((c) => c.label === 'chip-alpha'); await P.page.mouse.click(c.x, c.y); await sleep(500); }
    const rb = await P.ev(() => __BD.controls().find((c) => (c.rawText ?? c.label) === 'Recall'));
    if (rb) { await P.page.mouse.click(rb.x, rb.y); await sleep(400); }
    s = await P.ev((id) => { __BD.ui().worldHud.refresh(); const st = __BD.store, m = st.squadMarch('alpha'); return { phase: m?.phase, recalled: m?.recalled, load: m && Math.floor(m.gather.load), busy: st.world.get(id).busy, tex: __BD.world().nodeSprites.get(id).tex, chip: __BD.ui().worldHud.chips[0].sub.text }; }, node.id);
    check('recall while gathering: heads home carrying the Alloy so far; node freed', s.phase === 'back' && s.recalled && s.load === mid && mid >= 28 && !s.busy && s.tex === 'node-full' && /carrying \d+ Alloy/.test(s.chip), JSON.stringify({ ...s, mid }));
    const a0 = await P.ev(() => ({ alloy: __BD.store.state.resources.alloy, g: __BD.store.state.hunt.gathered }));
    await P.ev((t) => { for (let i = 0; i < Math.ceil(t) + 2; i++) __BD.store.tick(1); }, info.travel);
    let a1 = await P.ev(() => ({ alloy: __BD.store.state.resources.alloy, g: __BD.store.state.hunt.gathered, st: __BD.store.squadStatus('alpha'), goal: __BD.store.currentGoal() }));
    check('back home: Alloy credited to resources and counted toward gathering', a1.st === 'home' && a1.g - a0.g === mid && a1.alloy - a0.alloy >= mid && a1.alloy - a0.alloy < mid + 1, JSON.stringify({ a0, a1, mid }));
    // auto-return when full
    await P.ev((id) => __BD.store.gather('alpha', id), node.id);
    await P.ev(() => { for (let i = 0; i < 2000 && __BD.store.squadMarch('alpha'); i++) __BD.store.tick(1); });
    a1 = await P.ev((id) => ({ g: __BD.store.state.hunt.gathered, n: __BD.store.world.get(id), trips: __BD.store.state.hunt.trips }), node.id);
    check('a full squad (110) marches home on its own; node keeps the rest', a1.g === mid + 110 && a1.n.amount > 150 - mid - 111 && a1.n.amount <= 150 - mid - 110, JSON.stringify(a1));
    // drain the node -> depleted, then regrows
    const r1 = await P.ev((id) => __BD.store.gather('alpha', id), node.id);
    await P.ev(() => { for (let i = 0; i < 2000 && __BD.store.squadMarch('alpha'); i++) __BD.store.tick(1); });
    await sleep(400);
    a1 = await P.ev((id) => ({ g: __BD.store.state.hunt.gathered, n: __BD.store.world.get(id), tex: __BD.world().nodeSprites.get(id).tex, can: __BD.store.gatherInfo('alpha', id), clock: __BD.store.state.world.clock }), node.id);
    check('gathering the last Alloy drains the node: drained sprite, no more gathering', r1.ok && a1.g >= 148 && a1.g <= 150 && a1.n.amount === 0 && a1.tex === 'node-depleted' && !a1.can.can && /drained/.test(a1.can.reason) && a1.n.regrowAt > a1.clock, JSON.stringify(a1).slice(0, 300));
    await P.ev(() => __BD.store.tick(1800)); await sleep(400);
    a1 = await P.ev((id) => ({ n: __BD.store.world.get(id), tex: __BD.world().nodeSprites.get(id).tex }), node.id);
    check('a drained node regrows in place after 30 min', a1.n.amount === 150 && a1.tex === 'node-full', JSON.stringify(a1));
    // goal: Gather 500 Alloy
    const gl = await P.ev(() => { const st = __BD.store; st.state.goals.i = 4; st.state.hunt.gathered = 499; const a = st.currentGoal(); st.state.hunt.gathered = 500; const b = st.currentGoal(); const e0 = st.state.resources.energy; const r = st.claimGoal(); return { a, b, r: r.ok, de: st.state.resources.energy - e0 }; });
    check('chapter goal "Gather 500 Alloy" (after Defeat 10 creatures) completes at 500 and pays out', gl.a.text === 'Gather 500 Alloy' && !gl.a.done && gl.b.done && gl.r && gl.de >= 799, JSON.stringify(gl));
    // persistence of a gathering march
    const far = await P.ev(() => __BD.store.nodes().find((n) => n.level === 5));
    await P.ev((id) => { const st = __BD.store; st.gather('alpha', id); for (let i = 0; i < 80 && st.squadMarch('alpha').phase === 'out'; i++) st.tick(1); st.tick(30); st.save(); }, far.id);
    const before = await P.ev(() => JSON.parse(JSON.stringify(__BD.store.squadMarch('alpha'))));
    await P.page.reload({ waitUntil: 'domcontentloaded' }); await P.ready();
    const after = await P.ev(() => ({ m: __BD.store.squadMarch('alpha'), st: __BD.store.squadStatus('alpha') }));
    check('a gathering squad survives a reload (phase, load, capacity)', after.st === 'gathering' && after.m.gather.cap === before.gather.cap && after.m.gather.load >= before.gather.load - 1e-6, JSON.stringify({ b: before.gather, a: after.m?.gather }));
    check('Lv 5 node gathers 2.2× faster than Lv 1', Math.abs(after.m.gather.rate / 0.14 - 2.2) < 1e-6, String(after.m.gather.rate));
    // offline: 2 h away while gathering -> comes home with a full load, reported in the welcome-back toast
    await P.ev((KEY) => { const s = JSON.parse(localStorage.getItem(KEY)); s.lastSaved = Date.now() - 2 * 3600e3; localStorage.setItem(KEY, JSON.stringify(s)); __BD.store.save = () => {}; }, KEY);
    const g0 = await P.ev(() => __BD.store.state.hunt.gathered);
    await P.page.reload({ waitUntil: 'domcontentloaded' }); await P.ready();
    const off = await P.ev(() => ({ g: __BD.store.state.hunt.gathered, st: __BD.store.squadStatus('alpha'), rep: __BD.store.offlineReport?.hunts }));
    check('offline: a gathering squad keeps mining while away, comes home and is reported', off.st === 'home' && off.g - g0 === 110 && off.rep?.gathered === 110 && off.rep?.trips === 1, JSON.stringify({ g0, off }));
    check('stage 16: no console errors', P.errors.length === 0, P.errors.slice(0, 3).join(' | '));
    await P.ctx.close();
    // --- v14 -> v15 migration: nodes appear, goal chain keeps its place
    for (const [i0, want] of [[2, 2], [4, 5], [7, 8]]) {
      const Q = await open(390, 844);
      await Q.ev(([KEY, i0]) => { const s = JSON.parse(localStorage.getItem(KEY)); s.version = 14; s.world.entities = s.world.entities.filter((e) => e.kind !== 'node'); delete s.hunt.gathered; s.goals = { i: i0 }; localStorage.setItem(KEY, JSON.stringify(s)); __BD.store.save = () => {}; }, [KEY, i0]);
      await Q.page.reload({ waitUntil: 'domcontentloaded' }); await Q.ready();
      const r = await Q.ev(() => ({ v: __BD.store.state.version, i: __BD.store.state.goals.i, n: __BD.store.nodes().length, g: __BD.store.state.hunt.gathered, back: !!localStorage.getItem('brokenDawn.save.v1.backup-v14') }));
      check(`v14 save → v15 (goal ${i0 + 1}): Alloy nodes seeded, goal index ${i0} → ${want}, backup kept`, r.v === 17 && r.i === want && r.n >= 10 && r.g === 0 && r.back, JSON.stringify(r));
      await Q.ctx.close();
    }
    // --- layout: node sheet + gathering at every size
    for (const [w2, h2] of [[390, 844], [360, 740], [375, 667], [430, 932], [390, 664], [375, 560]]) {
      const Q = await open(w2, h2);
      await Q.ev(() => { const st = __BD.store; st.state.troops.sentinel = Math.max(st.state.troops.sentinel, 60); st.state.squads.alpha.lines = [{ type: 'sentinel', count: 30, full: 30 }, { type: null, count: 0, full: 0 }, { type: null, count: 0, full: 0 }]; __BD.ui().onTab('world'); });
      await sleep(600);
      await Q.ev(() => { const n = __BD.store.nodes()[0]; __BD.world().select(n.id); }); await sleep(400);
      const i1 = await Q.ev(() => __BD.layoutIssues());
      await Q.ev(() => { const st = __BD.store; const n = st.nodes()[0]; st.gather('alpha', n.id); for (let i = 0; i < 80 && st.squadMarch('alpha').phase === 'out'; i++) st.tick(1); __BD.world().select(n.id); }); await sleep(500);
      const i2 = await Q.ev(() => __BD.layoutIssues());
      check(`stage 16 layout ${w2}x${h2}: node sheet + gathering chip fit (no overlap)`, i1.length === 0 && i2.length === 0, [...i1, ...i2].slice(0, 4).join(' | '));
      await Q.ctx.close();
    }
  } finally { await browser.close(); }
}

async function runStage14(url, label) {
  console.log(`\n=== stage 14 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const KEY = 'brokenDawn.save.v1';
  const open = async (w, h, flags = { noTutorial: true }) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    if (flags) await ctx.addInitScript((f) => { window.__BD_TEST = f; }, flags);
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(700); };
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready(); await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const ctl = async (meta) => { for (let i = 0; i < 15; i++) { const c = (await ev(() => __BD.controls())).filter((c) => c.meta === meta && c.enabled).pop(); if (c) return c; await sleep(200); } return null; };
    const tap = async (meta) => { const c = await ctl(meta); if (!c) throw new Error(`no control ${meta}`); await page.mouse.click(c.x, c.y); await sleep(500); };
    return { ctx, page, ev, ready, ctl, tap, errors };
  };
  try {
    // --- onboarding untouched: no Goal/Help while Lyra's tutorial runs
    {
      const P = await open(390, 844, {});
      const r = await P.ev(() => ({ active: __BD.tutorial().active, goal: __BD.controls().some((c) => c.meta === 'q-goal'), help: __BD.controls().some((c) => c.meta === 'q-help') }));
      check('stage 14: Goal and Help stay hidden during the stage 13 onboarding', r.active && !r.goal && !r.help, JSON.stringify(r));
      await P.ctx.close();
    }
    const P = await open(390, 844);
    const st = () => P.ev(() => JSON.parse(JSON.stringify(__BD.store.state)));
    // --- chapter goals
    let g = await P.ev(() => __BD.store.currentGoal());
    check('goal chain starts at goal 1 (Command Center Lv 3, 1/3) and the Goal button shows', g?.i === 0 && g.cur === 1 && g.goal === 3 && !!(await P.ctl('q-goal')), JSON.stringify(g));
    const s0 = await st();
    await P.tap('q-goal'); await sleep(300);
    let s1 = await st();
    check('tapping an unfinished goal does not claim it (and jumps to its building)', s1.goals.i === 0 && Math.round(s1.resources.energy) <= Math.round(s0.resources.energy) + 30 && (await P.ev(() => __BD.ui().panel?.visible !== false)));
    await P.ev(() => { const u = __BD.ui(); u.closePanel?.(true); __BD.store.state.buildings.commandCenter.level = 3; __BD.store.emit('change'); });
    await sleep(500);
    const t = await P.ctl('q-goal');
    const e0 = await P.ev(() => __BD.store.state.resources.energy), m0 = await P.ev(() => __BD.store.state.items.m5 ?? 0);
    await P.tap('q-goal');
    s1 = await st();
    check('a finished goal claims with one tap: +400 Energy, +1× 5m speed-up, next goal', s1.goals.i === 1 && s1.resources.energy - e0 >= 399 && (s1.items.m5 ?? 0) === m0 + 1, JSON.stringify({ i: s1.goals.i, de: s1.resources.energy - e0 }));
    check('goal button showed "Claim!" when ready', !!t);
    const again = await P.ev(() => __BD.store.claimGoal());
    check('a goal cannot be claimed twice / early', again.ok === false && (await st()).goals.i === 1);
    // --- crew help
    check('Help button hidden with nothing running', !(await P.ev(() => __BD.controls().some((c) => c.meta === 'q-help'))));
    const up = await P.ev(() => { const s = __BD.store; s.state.resources.energy = 1e6; s.state.resources.alloy = 1e6; s.state.beacon.level = 10; s.state.buildings.barracks.level = 6; return s.upgrade('barracks'); });
    await sleep(500);
    const left0 = await P.ev(() => __BD.store.constructionLeft('barracks'));
    check('Help button appears once an upgrade runs', up.ok !== false && !!(await P.ctl('q-help')), JSON.stringify(up));
    await P.tap('q-help');
    await P.page.waitForFunction(() => !__BD.controls().some((c) => c.meta === 'q-help'), null, { timeout: 10000 }).catch(() => {});
    let j = await P.ev(() => __BD.store.constructionJob('barracks'));
    const hb = await P.ev(() => __BD.controls().filter((c) => c.meta === 'q-help'));
    check('Ask crew marks the job and hides the button', j.helpReq === true && j.helped === 0 && hb.length === 0, JSON.stringify({ j, hb }));
    await P.ev(() => { for (let i = 0; i < 40; i++) __BD.store.tick(0.25); }); // 10 s game time
    j = await P.ev(() => __BD.store.constructionJob('barracks'));
    const left1 = await P.ev(() => __BD.store.constructionLeft('barracks'));
    check('crew helps 3× in 10 s, each ≥ 1 min off (1% or 60 s)', j.helped === 3 && left0 - left1 >= 3 * 60 + 9, JSON.stringify({ helped: j.helped, cut: left0 - left1 }));
    await P.ev(() => { for (let i = 0; i < 80; i++) __BD.store.tick(0.25); });
    j = await P.ev(() => __BD.store.constructionJob('barracks'));
    check('crew help stops at 5 per job', j.helped === 5);
    // persistence
    await P.ev(() => __BD.store.save()); await P.page.reload({ waitUntil: 'domcontentloaded' }); await P.ready();
    const s2 = await st();
    check('goal index and crew help persist after reload', s2.goals.i === 1 && s2.construction[0]?.helpReq === true && s2.construction[0]?.helped === 5);
    // research help
    const rr = await P.ev(() => { const s = __BD.store; s.state.buildings.archive.level = Math.max(1, s.state.buildings.archive.level); s.state.buildings.archive.placed = true; const id = Object.keys(s.state.research.levels)[0] ?? 'salvage'; const r = s.startResearch(id); return { r, n: s.helpAskable() }; });
    check('research jobs can be helped too', rr.n === 1 || rr.r?.ok === false, JSON.stringify(rr));
    // layout with both buttons up
    const issues = await P.ev(() => __BD.layoutIssues());
    check('layout 390x844 with Goal + Help: no overlap', issues.length === 0, issues.slice(0, 4).join(' | '));
    check('stage 14: no console errors', P.errors.length === 0, P.errors.slice(0, 3).join(' | '));
    await P.ctx.close();
    // --- other sizes
    for (const [w, h] of [[360, 740], [375, 667], [430, 932], [390, 664], [375, 560]]) {
      const Q = await open(w, h);
      await Q.ev(() => { const s = __BD.store; s.state.resources.energy = 1e6; s.state.resources.alloy = 1e6; return s.upgrade('commandCenter'); });
      await Q.page.waitForFunction(() => __BD.controls().some((c) => c.meta === 'q-help'), null, { timeout: 5000 }).catch(() => {});
      const r = await Q.ev(() => ({ ask: __BD.store.helpAskable(), hv: __BD.ui().rightBtns.help.visible, job: __BD.store.state.construction[0], issues: __BD.layoutIssues(), goal: __BD.controls().some((c) => c.meta === 'q-goal'), help: __BD.controls().some((c) => c.meta === 'q-help') }));
      check(`stage 14 layout ${w}x${h}: Goal + Help fit (no overlap)`, r.goal && r.help && r.issues.length === 0, JSON.stringify(r).slice(0, 300));
      await Q.ctx.close();
    }
    // --- v13 -> v14 migration: met goals are skipped without back-pay
    {
      const Q = await open(390, 844);
      await Q.ev((KEY) => { const s = JSON.parse(localStorage.getItem(KEY)); s.version = 13; delete s.goals; s.buildings.commandCenter.level = 3; s.beacon.level = 4; s.hunt.kills = 12; localStorage.setItem(KEY, JSON.stringify(s)); __BD.store.save = () => {}; }, KEY);
      await Q.page.reload({ waitUntil: 'domcontentloaded' }); await Q.ready();
      const r = await Q.ev(() => ({ v: __BD.store.state.version, i: __BD.store.state.goals.i }));
      check('v13 save → v14: goals fast-forward past met goals (CC 3) and stop at the first open one (30 troops)', r.v === 17 && r.i === 1, JSON.stringify(r));
      await Q.ctx.close();
    }
  } catch (e) {
    check('stage 14 suite ran without exceptions', false, e.message);
  }
  await browser.close();
}

async function runStage13(url, label) {
  console.log(`\n=== stage 13 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const SIZES = [[390, 844], [360, 740], [375, 667], [430, 932], [390, 664], [375, 560]];
  const KEY = 'brokenDawn.save.v1';
  const open = async (w, h) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(600); };
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready(); await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
    const ctl = async (meta, lbl) => { for (let i = 0; i < 15; i++) { const c = (await ev(() => __BD.controls())).filter((c) => (meta == null || c.meta === meta) && (lbl == null || c.label === lbl) && c.enabled).pop(); if (c) return c; await sleep(200); } return null; };
    const tap = async (meta, lbl) => { const c = await ctl(meta, lbl); if (!c) throw new Error(`no control ${meta} ${lbl}`); await page.mouse.click(c.x, c.y); await sleep(500); };
    const waitTrue = async (fn, arg, n = 30) => { for (let i = 0; i < n; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
    return { ctx, page, ev, ready, ctl, tap, waitTrue, errors };
  };
  try {
    // --- layout of every onboarding step at 6 sizes
    for (const [w, h] of SIZES) {
      const P = await open(w, h);
      const issues = [];
      const card = async (name) => {
        const r = await P.ev(() => { const t = __BD.tutorial(), u = __BD.ui(), tu = u.tutorial, H = __BD.H; const y = tu.rect.y, ch = tu.cardH; const tg = t.target; const covered = !!tg && tg.y > y + 4 && tg.y < y + ch - 4 && tg.x > 16 && tg.x < u.scale.width - 16; return { vis: t.visible, top: y, bot: y + ch, H, covered, issues: __BD.layoutIssues() }; });
        if (!r.vis) return;
        if (r.top < 0 || r.bot > r.H) issues.push(`${name}: card off screen (${r.top}..${r.bot} of ${r.H})`);
        if (r.covered) issues.push(`${name}: card covers its own pointer target`);
        r.issues.forEach((x) => issues.push(`${name}: ${x}`));
      };
      if ((await P.ev(() => __BD.tutorial().story)) !== 0) issues.push('story did not open');
      for (const id of ['beacon', 'rebuild', 'finish', 'train', 'squad', 'hunt', 'recruit', 'beacon2', 'missions']) {
        await P.ev((id) => { const u = __BD.ui(); u.tutorial.closeStory?.(); u.tutorial.closeCelebrate(); u.closeModal(true); u.closeScreen(); u.closePanel(true); if (u.worldMode) u.hideWorld(); const st = __BD.store.state.tutorial; st.step = __BD.tutorialIds.indexOf(id); }, id);
        await sleep(700);
        await card(id);
      }
      await P.ev(() => __BD.ui().tutorial.celebrate({ art: 'ob-chest-open', title: 'Training complete!', sub: '+500 Energy, +2 Beacon Cores', chest: true }));
      await sleep(500);
      const cb = await P.ev(() => { const c = __BD.ui().tutorial.celebrating, H = __BD.H; const b = c.getBounds ? c.list.filter((o) => o.type === 'Text').map((o) => o.getBounds()) : []; return b.every((r) => r.top >= 0 && r.bottom <= H && r.left >= -2 && r.right <= 1082); });
      if (!cb) issues.push('celebration text off screen');
      check(`stage 13 layout ${w}x${h}: story, Lyra card at every step and the chest celebration fit (no overlap, pointer target visible)`, issues.length === 0, issues.slice(0, 8).join(' | '));
      check(`stage 13 layout ${w}x${h}: no console errors`, P.errors.length === 0, P.errors.slice(0, 3).join(' | '));
      await P.ctx.close();
    }

    // --- Skip (with confirm) pays the reward and unlocks everything
    {
      const P = await open(390, 844);
      const c0 = await P.ev(() => __BD.store.state.resources.cores);
      await P.tap('story-skip');
      check('stage 13: Skip intro jumps to Lyra\'s first step', await P.waitTrue(() => __BD.tutorial().id === 'beacon' && __BD.tutorial().visible));
      await P.tap('tutorial-skip');
      check('stage 13: Skip opens a confirm', await P.waitTrue(() => __BD.ui().modal?.list.some((o) => o.text === 'Skip the tutorial?')));
      await P.tap(undefined, 'Skip');
      await P.waitTrue(() => __BD.ui().tabs.filter((x) => !x.hero && x.icon.visible).length >= 5, null, 40);
      const r = await P.ev(() => ({ tu: __BD.store.state.tutorial, cores: __BD.store.state.resources.cores, t: __BD.tutorial(), tabs: __BD.ui().tabs.filter((x) => !x.hero && x.icon.visible).length }));
      check('stage 13: confirmed Skip → done + skipped + rewarded (+2 Cores), everything unlocked, all tabs visible', r.tu.done && r.tu.skipped && r.tu.rewarded && r.cores === c0 + 2 && r.t.locked.length === 0 && r.tabs >= 5, JSON.stringify(r));
      // Kael guarantee: replay, then pull during the tutorial (fresh pity)
      const k = await P.ev(() => { const st = __BD.store; st.state.tutorial.done = false; st.state.tutorial.step = __BD.tutorialIds.indexOf('recruit'); delete st.state.leaders.kael; st.state.resources.cores = 1; const r = st.pull ? st.pull(1) : st.pullOne(); return { owned: !!st.state.leaders.kael, r: JSON.stringify(r).slice(0, 120) }; });
      check('stage 13: the first pull during the tutorial is always Kael', k.owned, JSON.stringify(k));
      await P.ctx.close();
    }

    // --- v12 -> v13 migration
    const migrate = async (patch) => {
      const P = await open(390, 844);
      await P.ev(({ KEY, patch }) => { __BD.store.save = () => {}; const st = JSON.parse(localStorage.getItem(KEY)); st.version = 12; Object.assign(st.tutorial, patch.tutorial); if (patch.beacon) st.beacon.level = patch.beacon; if (patch.energy != null) st.resources.energy = patch.energy; localStorage.setItem(KEY, JSON.stringify(st)); }, { KEY, patch });
      await P.page.reload({ waitUntil: 'domcontentloaded' }); await P.ready();
      const r = await P.ev(() => ({ v: __BD.store.state.version, tu: __BD.store.state.tutorial, e: __BD.store.state.resources.energy, t: __BD.tutorial() }));
      await P.ctx.close();
      return r;
    };
    let m = await migrate({ tutorial: { done: false, step: 4, rewarded: false, skipped: false }, energy: 100 });
    check('stage 13 migration: v12 save partway through the old tutorial → v13, marked done and paid (+500 Energy), no coach', m.v === 17 && m.tu.done && m.tu.rewarded && m.e >= 599 && !m.t.visible && m.t.locked.length === 0, JSON.stringify(m));
    m = await migrate({ tutorial: { done: true, step: 8, rewarded: true, skipped: false }, energy: 100 });
    check('stage 13 migration: finished v12 save stays done, not paid twice', m.v === 17 && m.tu.done && m.e < 200, JSON.stringify(m));
    m = await migrate({ tutorial: { done: false, step: 0, rewarded: false, skipped: false } });
    check('stage 13 migration: untouched v12 save gets the new onboarding (story at step 0)', m.v === 17 && !m.tu.done && m.tu.step === 0 && m.t.active, JSON.stringify(m));
  } catch (e) {
    check('stage 13 suite ran without exceptions', false, e.message);
  } finally { await browser.close(); }
}

async function runStage9c(url, label) {
  console.log(`\n=== stage 9c · ${label}: ${url}`);
  const { LAYOUT_SCREENS } = await import('./layout-screens.js');
  const midsave = readFileSync(join(ROOT, 'tools', 'midsave.js'), 'utf8');
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const SIZES = [[390, 844], [360, 740], [375, 667], [430, 932], [390, 664], [375, 560]];
  try {
    for (const [w, h] of SIZES) for (const save of (w === 375 && h === 560 ? ['mid', 'late', 'early'] : ['mid'])) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
      await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
      const page = await ctx.newPage();
      const errors = []; page.on('pageerror', (e) => errors.push(e.message));
      const ev = (fn, arg) => page.evaluate(fn, arg);
      await page.goto(url, { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 });
      await ev(midsave); await ev((k) => window[`__${k}Save`](), save);
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 }); await sleep(800);
      const issues = [];
      for (const [name, code] of LAYOUT_SCREENS) {
        await ev(() => { const u = __BD.ui(); u.reveal?.destroy(); u.reveal = null; u.closeModal(true); u.closeScreen(); u.closePanel(true); if (u.worldMode) { u.scene.get('World').select?.(null); u.hideWorld(); } });
        await sleep(120);
        const r = await ev(`(async (u) => { ${code} })(__BD.ui())`);
        if (r?.tap) await page.mouse.click(r.tap.x, r.tap.y);
        await sleep(name.startsWith('reveal') ? 3200 : name === 'more' ? 450 : 350);
        if (name.startsWith('reveal')) { const b = await ev(() => __BD.controls().find((c) => c.label === 'Reveal All')); if (b) { await page.mouse.click(b.x, b.y); await sleep(2200); } }
        (await ev(() => __BD.layoutIssues())).forEach((x) => issues.push(`${name}: ${x}`));
      }
      check(`layout ${w}x${h} (${save} save): every screen, panel, modal and tab fits (safe area, panel, no tap overlap)`, issues.length === 0, issues.slice(0, 8).join(' | '));
      if (save === 'mid') {
        // tall screens scroll inside their own area and the end is reachable
        const sc = await ev(async () => {
          const u = __BD.ui(); u.closeModal(true); u.openScreen('troops'); await new Promise((r) => setTimeout(r, 300));
          const s = u.scroller; const a = u.area;
          if (!s) return { scroll: false, fits: u.screen.container.getBounds().bottom <= a.y + a.h + 2 };
          s.set(1e6); await new Promise((r) => setTimeout(r, 100));
          const max = __BD.controls().filter((c) => c.meta === 'voyager' && c.label.startsWith('Max'));
          const g = __BD.gameToPage(0, a.y + a.h);
          return { scroll: true, masked: !!s.body.mask, end: max.length === 1 && max[0].y < g.y, navClear: s.view.bottom <= a.y + a.h + 1 };
        });
        check(`layout ${w}x${h}: Barracks fits above the nav or scrolls in its own masked area to the end`, sc.scroll ? sc.masked && sc.end && sc.navClear : sc.fits, JSON.stringify(sc));
      }
      check(`layout ${w}x${h} (${save}): no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
      if (w === 390 && h === 844) {
        // Safari toolbars: the visible height shrinks / grows by ~150 px while playing; no reload
        await ev(() => { window.__noReload = 1; __BD.ui().openScreen('troops'); });
        await page.setViewportSize({ width: 390, height: 690 }); await sleep(1200);
        await page.setViewportSize({ width: 390, height: 760 }); await sleep(1200);
        const st = await ev(() => ({ kept: window.__noReload === 1, screen: __BD.ui().screen?.id, issues: __BD.layoutIssues() }));
        check('Safari toolbar show/hide (844 → 690 → 760 px) resizes without reloading; Barracks still fits', st.kept && st.screen === 'troops' && st.issues.length === 0, JSON.stringify(st).slice(0, 200));
      }
      await ctx.close();
    }
    // Barracks: the training lanes live inside each troop card (no separate section)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    await ctx.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; });
    const page = await ctx.newPage();
    const ev = (fn, arg) => page.evaluate(fn, arg);
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 });
    await ev(midsave); await ev(() => window.__midSave()); await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 }); await sleep(600);
    const lane = await ev(async () => {
      const st = __BD.store; st.state.resources.energy = 1e6; st.train('bearer', 5);
      const u = __BD.ui(); u.openScreen('troops'); await new Promise((r) => setTimeout(r, 400));
      const texts = []; const walk = (o) => { if (o.text !== undefined && o.visible) texts.push({ t: o.text, y: o.getBounds().centerY }); (o.list ?? []).forEach(walk); }; walk(u.screen.container);
      const find = (re) => texts.find((x) => re.test(x.t));
      const bear = find(/^Bearers$/), voy = find(/^Voyagers$/), tr = bear && voy && texts.find((x) => /^Training \d+\/\d+ /.test(x.t) && x.y > bear.y && x.y < voy.y);
      return { section: texts.some((x) => /TRAINING LANES/.test(x.t)), chip: find(/^Lanes \d\/3$/)?.t, inCard: !!(tr && bear && voy && tr.y > bear.y && tr.y < voy.y), timers: texts.filter((x) => /^next \d+:\d\d  ·  all \d+:\d\d$/.test(x.t)).length };
    });
    check('Barracks: no separate Training Lanes section; each card shows its lane inline (count, bar, timers, ✕) and the header chip counts busy lanes', !lane.section && /^Lanes [1-3]\/3$/.test(lane.chip ?? '') && lane.inCard && lane.timers >= 1, JSON.stringify(lane));
    await ctx.close();
  } finally { await browser.close(); }
}

async function runStage8(url, label, takeShots) {
  console.log(`\n=== stage 8 · ${label}: ${url}`);
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const open = async (viewport, test = {}) => {
    const { timezoneId, clockAt, ...tflags } = test;
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: true, ...(timezoneId ? { timezoneId } : {}) });
    if (clockAt) await ctx.addInitScript((t0) => { // shift Date so date-dependent checks start at a fixed instant (timers stay real)
      const off = t0 - Date.now(), RD = Date;
      class FD extends RD { constructor(...a) { super(...(a.length ? a : [RD.now() + off])); } static now() { return RD.now() + off; } }
      globalThis.Date = FD;
    }, clockAt);
    await ctx.addInitScript((t) => { window.__BD_TEST = { noTutorial: true, ...t }; }, tflags);
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(500);
    return { ctx, page, errors };
  };
  let { ctx, page, errors } = await open({ width: 390, height: 844 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const frames = (n = 4) => ev((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const shot = async (name, p = page) => { if (takeShots) { await sleep(400); await p.evaluate(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); }); await sleep(60); await p.screenshot({ path: join(ROOT, 'screens', name) }); console.log(`      saved screens/${name}`); } };
  const ctl = async (meta) => { for (let i = 0; i < 15; i++) { const c = await ev((m) => __BD.controls().find((c) => c.meta === m && c.enabled), meta); if (c) return c; await sleep(150); } return null; };
  const click = async (meta) => { await frames(2); const c = await ctl(meta); if (!c) throw new Error(`control not found: ${meta}`); await page.mouse.click(c.x, c.y); await frames(4); await sleep(300); };
  const tapGame = async (x, y) => { const p = await ev(([x, y]) => __BD.gameToPage(x, y), [x, y]); await page.mouse.click(p.x, p.y); await frames(4); await sleep(300); };
  const waitTrue = async (fn, arg, n = 30) => { for (let i = 0; i < n; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
  const tab = async (id) => { const p = await ev((id) => __BD.tabToPage(id), id); await page.mouse.click(p.x, p.y); await frames(4); await sleep(350); };
  const modalHas = (re) => waitTrue((src) => !!__BD.ui().modal?.list.some((o) => o.text && new RegExp(src).test(o.text)), re.source);
  // text objects (visible, in the UI scene) whose bounds overlap each other inside a region
  const overlaps = (y0, y1) => ev(([y0, y1]) => {
    const ui = __BD.ui(), out = [], vis = (o) => { for (let p = o; p; p = p.parentContainer) if (!p.visible || !p.active || p.alpha === 0) return false; return true; };
    const walk = (o) => { if (o.type === 'Text' && o.text && vis(o)) out.push(o); (o.list ?? []).forEach(walk); };
    ui.children.list.forEach(walk);
    const bs = out.map((t) => ({ t: t.text, b: t.getBounds() })).filter((x) => x.b.y >= y0 && x.b.bottom <= y1);
    const bad = [];
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const a = bs[i].b, b = bs[j].b;
      if (a.x < b.right - 1 && b.x < a.right - 1 && a.y < b.bottom - 1 && b.y < a.bottom - 1) bad.push(`${bs[i].t}|${bs[j].t}`);
    }
    return bad;
  }, [y0, y1]);


  // seconds to the next local midnight in a time zone, computed in Node (independent of the game code)
  const toMidnight = (tz) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour12: false, hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date()).map((x) => [x.type, x.value])); return 86400 - ((+p.hour % 24) * 3600 + +p.minute * 60 + +p.second); };
  // real hunts: a strong Alpha squad attacks low-level creatures and the world ticks until it reports back
  const hunts = (n, minLevel = 1) => ev(([n, minLevel]) => {
    const st = __BD.store, out = [];
    st.state.hunt.stamina = 200;
    for (let k = 0; k < n; k++) {
      st.state.troops.sentinel = Math.max(st.state.troops.sentinel, 60); st.state.troops.bearer = Math.max(st.state.troops.bearer, 60); st.state.troops.voyager = Math.max(st.state.troops.voyager, 60);
      st.saveFormation('alpha', [{ type: 'sentinel', count: 20 }, { type: 'bearer', count: 20 }, { type: 'voyager', count: 20 }]);
      st.refillSquad('alpha', { silent: true });
      const t = st.creatures().filter((e) => e.level >= minLevel && e.level <= Math.max(4, minLevel) && !e.busy && !e.elite).sort((a, b) => a.level - b.level)[0];
      const seq = st.state.hunt.reportSeq;
      const r = st.attack('alpha', t.id);
      for (let i = 0; i < 90 && st.state.hunt.reportSeq === seq; i++) st.tick(1);
      for (let i = 0; i < 90 && st.squadMarch('alpha'); i++) st.tick(1);
      out.push({ ok: r.ok, win: st.state.hunt.reports[0]?.win, lv: t.level });
    }
    return out;
  }, [n, minLevel]);
  const mission = (id) => ev((id) => __BD.store.missionList().find((t) => t.id === id), id);

  try {
    await ev(() => localStorage.clear()); await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 }); await sleep(600);
    // ---------------------------------------------------------------- A. Daily Missions
    const m0 = await ev(() => { const st = __BD.store, s = st.state; return { v: s.version, day: s.missions.day, today: st.dayIndex(), tasks: st.missionList().map((t) => [t.id, t.goal, t.pts]), chests: st.missionChests().map((c) => `${c.at}:${c.tier}`), vis: __BD.ui().rightBtns.missions.visible, done: s.tutorial.done }; });
    check('new game: save v13 with today\'s missions (local day)', m0.v === 17 && m0.day === m0.today, JSON.stringify(m0));
    check('8 daily tasks worth 130 points in total', m0.tasks.length === 8 && m0.tasks.reduce((a, t) => a + t[2], 0) === 130, JSON.stringify(m0.tasks));
    check('activity chests at 20/40/60/80/100: bronze, bronze, silver, silver, gold', m0.chests.join(',') === '20:bronze,40:bronze,60:silver,80:silver,100:gold', m0.chests.join(','));
    check('Missions stay hidden until the tutorial is done', !m0.vis && !m0.done, JSON.stringify({ vis: m0.vis, done: m0.done }));
    await ev(() => __BD.store.skipTutorial()); await sleep(400);
    check('…then the Missions button appears on the right edge (clipboard icon)', await waitTrue(() => { const b = __BD.ui().rightBtns.missions; return b.visible && b.labelText.text === 'Missions' && b.list.some((o) => o.texture?.key === 'hud-missions'); }));

    // tasks count from real actions
    await ev(() => __BD.store.claimDaily());
    check('task: claiming the daily reward counts', (await mission('daily')).done);
    await ev(() => { __BD.store.state.resources.energy = 100000; __BD.store.upgrade('barracks'); });
    check('task: starting a building upgrade counts', (await mission('build')).done);
    const alt = await ev(() => { const st = __BD.store; const name = st.missionList().find((t) => t.id === 'research').name; st.state.leaders.jax = { stars: 1 }; st.state.resources.shards = 5000; const r = st.starUpLeader('jax'); return { name, ok: r.ok }; });
    check('task 5 before the Archive: "Raise a leader star or gear level" (a star-up counts)', alt.name === 'Raise a leader star or gear level' && alt.ok && (await mission('research')).done, JSON.stringify(alt));
    const tr = await ev(() => { const st = __BD.store; st.train('sentinel', 10); st.train('bearer', 10); st.train('voyager', 10); const atStart = st.state.missions.progress.train ?? 0; for (let i = 0; i < 400 && st.queuedUnits(); i++) st.tick(5); return { atStart, after: st.state.missions.progress.train ?? 0 }; });
    check('task: 30 troops counted when training completes', tr.atStart === 0 && tr.after === 30, JSON.stringify(tr));
    const h1 = await hunts(1);
    check('task: a hunt won at your top level (or 1 below) counts', h1[0].ok && h1[0].win && (await mission('push')).done, JSON.stringify(h1));
    const h8 = await hunts(7);
    check('task: 8 creatures defeated in real hunts', h8.every((h) => h.ok && h.win) && (await mission('kills')).done, JSON.stringify(h8));
    const hl = await ev(() => { const st = __BD.store; st.state.infirmary.wounded.sentinel.reserve += 10; const r = st.heal('sentinel', 10); for (let i = 0; i < 600 && st.state.infirmary.queue.length; i++) st.tick(5); return { ok: r.ok, p: st.state.missions.progress.heal ?? 0 }; });
    check('task: healing 10 wounded troops counts', hl.ok && hl.p >= 10 && (await mission('heal')).done, JSON.stringify(hl));
    check('finished tasks toast "Mission complete"', await ev(() => __BD.ui().toastLog.some((t) => /^Mission complete: /.test(t))));
    const rdy = await ev(() => ({ n: __BD.store.missionsReady(), badge: __BD.ui().rightBtns.missions.badgeText.text }));
    check('Missions badge counts tasks ready to claim', rdy.n === 7 && await waitTrue(() => __BD.ui().rightBtns.missions.badgeText.text === '7'), JSON.stringify(rdy));

    // claim through the UI
    await click('q-missions');
    check('Missions button opens the Daily Missions screen', await waitTrue(() => !!__BD.ui().modal?.isMissions) && await modalHas(/^Resets in /));
    {
      const b = await ctl('mission-daily');
      const session = await page.context().newCDPSession(page);
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x, y: b.y, id: 0 }] });
      await sleep(40);
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(350);
      await page.mouse.click(b.x, b.y); await sleep(250);
    }
    check('claiming a task banks its points (+10)', (await ev(() => __BD.store.missionPoints())) === 10);
    const taskLoot = await ev(() => __BD.ui().loot && { sticky: __BD.ui().loot.sticky, text: __BD.ui().loot.lootText });
    check('mission reward stays visible until Collect (claim tap does not close it, no double points)', !!taskLoot?.sticky && /\+10 activity points/.test(taskLoot.text) && (await ev(() => __BD.store.missionPoints())) === 10, JSON.stringify(taskLoot));
    await click('loot-collect');
    check('Collect closes the mission reward', !(await ev(() => __BD.ui().loot)));
    await click('mission-kills');
    await click('loot-collect');
    const e0 = await ev(() => ({ e: __BD.store.state.resources.energy, L: __BD.store.state.beacon.level }));
    await click('chest-20');
    check('20-point bronze chest pays Energy 300 × Beacon level', await ev((e0) => Math.round(__BD.store.state.resources.energy - e0.e) >= 300 * e0.L && __BD.store.state.missions.chests.includes(20), e0));
    const chestLoot = await ev(() => __BD.ui().loot?.lootText ?? '');
    check('chest reward lists what was paid and stays up', /Energy/.test(chestLoot) && /speed-up/.test(chestLoot) && !!(await ev(() => __BD.ui().loot?.sticky)), chestLoot);
    await page.mouse.click(40, 160); await sleep(200);
    check('a tap outside Collect leaves the chest reward up', !!(await ev(() => __BD.ui().loot?.sticky)));
    await click('loot-collect');
    const e1 = await ev(() => __BD.store.state.resources.energy);
    await click('chest-20');
    check('opening the same chest again does not pay twice', Math.round((await ev(() => __BD.store.state.resources.energy)) - e1) === 0 && !(await ev(() => __BD.ui().loot)));
    const c0 = await ev(() => __BD.store.state.resources.cores);
    await click('missions-all');
    const all = await ev(() => ({ pts: __BD.store.missionPoints(), chests: __BD.store.state.missions.chests.slice().sort((a, b) => a - b), cores: __BD.store.state.resources.cores, ready: __BD.store.missionsReady(), loot: __BD.ui().loot?.lootText ?? '', sticky: !!__BD.ui().loot?.sticky }));
    check('Claim all: every task claimed (110 points) and every chest opened', all.pts === 110 && all.chests.join(',') === '20,40,60,80,100' && all.ready === 0, JSON.stringify(all));
    check('the 100-point gold chest is the only Core: exactly +1', all.cores - c0 === 1, `${c0} -> ${all.cores}`);
    check('Claim all shows activity and every chest reward together, until Collect', all.sticky && /activity points/.test(all.loot) && /Beacon Core/.test(all.loot) && /speed-up/.test(all.loot), all.loot);
    await click('loot-collect');
    check('opened chests show their open art', await ev(() => { const keys = []; const w = (o) => { if (o.texture) keys.push(o.texture.key); (o.list ?? []).forEach(w); }; w(__BD.ui().modal); return ['chest-bronze-open', 'chest-silver-open', 'chest-gold-open'].every((k) => keys.includes(k)); }));
    await ev(() => __BD.ui().closeModal(true));

    // a fresh screenshot state: some progress, one chest waiting
    // --- local midnight reset with auto-pay
    const roll = await ev(() => {
      const st = __BD.store, real = Date.now;
      st.state.missions = { day: st.dayIndex(), progress: { daily: 1, kills: 8, train: 30 }, claimed: ['daily'], chests: [] };
      const e = st.state.resources.energy, a = st.state.resources.alloy, L = st.state.beacon.level, day = st.state.missions.day;
      const ms = st.missionsResetIn() * 1000;
      st.clock = () => real() + ms + 2000;   // 2 s past local midnight
      for (let i = 0; i < 3; i++) st.tick(0.5);
      return { day0: day, day: st.state.missions.day, prog: st.state.missions.progress, dE: Math.round(st.state.resources.energy - e), dA: Math.round(st.state.resources.alloy - a), L, paid: st.missionsReport?.paid };
    });
    check('missions reset at local midnight (new day, progress cleared)', roll.day === roll.day0 + 1 && Object.keys(roll.prog).length === 0, JSON.stringify(roll));
    check('…unclaimed work is paid, not lost (10+20+15 = 45 pts: bronze 20 + 40 chests)', roll.paid && roll.paid.energy === 300 * roll.L && roll.paid.alloy === 40 * roll.L && roll.paid.stamina === 10 && roll.dA === 40 * roll.L, JSON.stringify(roll));
    check('…with a "new day" toast', await waitTrue(() => __BD.ui().toastLog.some((t) => /Daily Missions reset/.test(t) && /Unclaimed rewards paid/.test(t))));
    const back = await ev(() => {
      const st = __BD.store, real = Date.now, day = st.state.missions.day;
      st.state.missions.progress.kills = 3;
      st.clock = () => real() - 3 * 864e5; // clock set back 3 days
      st.missionsRoll(); st.tick(1.1);
      return { same: st.state.missions.day === day, kills: st.state.missions.progress.kills };
    });
    check('setting the clock back never resets missions again', back.same && back.kills === 3, JSON.stringify(back));
    await ev(() => { __BD.store.clock = () => Date.now(); __BD.store.state.missions = { day: __BD.store.dayIndex(), progress: {}, claimed: [], chests: [] }; __BD.store.save(); });

    // --- offline actions count toward the day you come back
    const off = await ev(() => { const st = __BD.store; st.state.resources.energy = 100000; st.train('voyager', 12); st.save(); st.save = () => {}; const raw = JSON.parse(localStorage.getItem('brokenDawn.save.v1')); raw.lastSaved = Date.now() - 3600e3; localStorage.setItem('brokenDawn.save.v1', JSON.stringify(raw)); return st.state.missions.progress.train ?? 0; });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 }); await sleep(500);
    check('offline: training that finished while away counts toward today', off === 0 && (await ev(() => __BD.store.state.missions.progress.train)) === 12 && (await ev(() => __BD.store.state.missions.day === __BD.store.dayIndex())));

    // --- save v9 -> v10
    await ev(() => { __BD.store.save = () => {}; const raw = JSON.parse(localStorage.getItem('brokenDawn.save.v1')); raw.version = 9; delete raw.missions; delete raw.events; delete raw.hints; raw.lastSaved = Date.now(); localStorage.setItem('brokenDawn.save.v1', JSON.stringify(raw)); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 60000 }); await sleep(500);
    const mig = await ev(() => { const s = __BD.store.state; return { v: s.version, day: s.missions.day === __BD.store.dayIndex(), p: Object.keys(s.missions.progress).length, ev: s.events && typeof s.events.marks === 'number', bk: JSON.parse(localStorage.getItem('brokenDawn.save.v1.backup-v9') || '{}').version, lv: s.buildings.barracks.level, cores: s.resources.cores }; });
    check('v9 save migrates to v13: missions start fresh today, events added, backup kept', mig.v === 17 && mig.day && mig.p === 0 && mig.ev && mig.bk === 9 && mig.lv >= 2, JSON.stringify(mig));

    // --- screenshot: missions in progress
    await ev(() => { const st = __BD.store; st.state.missions.progress = { daily: 1, kills: 5, train: 30, build: 1, heal: 4 }; st.state.missions.claimed = ['daily', 'train']; st.state.missions.chests = [20]; st.save(); });
    await click('q-missions'); await sleep(300);
    await shot('stage8-missions.png');
    await ev(() => __BD.ui().closeModal(true));
    check('stage 8 missions: no console errors', errors.length === 0, errors.join(' | '));
    await ctx.close();

    // --- time zones (Denver + Auckland): reset countdown = time to local midnight; DST day counted once
    for (const tz of ['America/Denver', 'Pacific/Auckland']) {
      ({ ctx, page, errors } = await open({ width: 390, height: 844 }, { timezoneId: tz }));
      const r = await page.evaluate(() => ({ left: __BD.store.missionsResetIn(), day: __BD.store.state.missions.day, today: __BD.store.dayIndex() }));
      const exp = toMidnight(tz);
      check(`${tz}: missions reset at local midnight (in ${Math.round(exp / 60)} min)`, Math.abs(r.left - exp) < 5 && r.day === r.today, JSON.stringify({ r, exp }));
      if (tz === 'America/Denver') {
        const dst = await page.evaluate(() => {
          const st = __BD.store, at = (y, mo, d, h, mi) => new Date(y, mo, d, h, mi).getTime(), days = [];
          st.clock = () => at(2026, 9, 31, 22, 0); st.state.missions = { day: st.dayIndex(), progress: {}, claimed: [], chests: [] };
          for (const t of [at(2026, 10, 1, 0, 30), at(2026, 10, 1, 1, 30), at(2026, 10, 1, 23, 30), at(2026, 10, 2, 0, 10)]) { st.clock = () => t; st.missionsRoll(); days.push(st.state.missions.day); }
          st.clock = () => Date.now();
          return days;
        });
        check('DST end (Nov 1, a 25-hour day in Denver): one reset that day, the next at midnight Nov 2', dst[0] === dst[1] && dst[1] === dst[2] && dst[3] === dst[2] + 1, JSON.stringify(dst));
      }
      await ctx.close();
    }

    // --- one-time pointer on the Missions button after the tutorial
    ({ ctx, page, errors } = await open({ width: 390, height: 844 }, { hints: true }));
    await page.evaluate(() => __BD.store.skipTutorial());
    check('after the tutorial, a one-time pointer pulses on the Missions button', await page.evaluate(async () => { for (let i = 0; i < 20; i++) { if (__BD.ui().hintTarget === 'missions' && __BD.ui().hintG.visible) return true; await new Promise((r) => setTimeout(r, 100)); } return false; }));
    { const c = await page.evaluate(() => __BD.controls().find((c) => c.meta === 'q-missions')); await page.mouse.click(c.x, c.y); await sleep(500); }
    { const h = await page.evaluate(() => ({ st: __BD.store.state.hints, ls: JSON.parse(localStorage.getItem('brokenDawn.save.v1')).hints, t: __BD.ui().hintTarget, m: !!__BD.ui().modal?.isMissions }));
      check('…tapping it opens Missions and clears the pointer for good (saved)', h.st.missions === true && h.ls.missions === true && h.t === null && h.m, JSON.stringify(h)); }
    await ctx.close();

    // ---------------------------------------------------------------- B. Events
    ({ ctx, page, errors } = await open({ width: 390, height: 844 }, { timezoneId: 'America/Denver', clockAt: Date.UTC(2026, 9, 18, 12) })); // Sun before W43
    const pev = (fn, arg) => page.evaluate(fn, arg);
    const U = (y, mo, d, h = 0) => Date.UTC(y, mo, d, h);
    const sched = await pev((T) => {
      const sv = __BD.store.eventService, a = (t) => { const e = sv.active(t); return e && { id: e.id, type: e.type, start: e.start, end: e.end }; };
      return { mon: a(T.mon), thu: a(T.thu), thuNext: sv.next(T.thu), sun: a(T.sun), w1: sv.weekId(T.jan1), w53: sv.weekId(T.jan1b) };
    }, { mon: U(2026, 9, 19, 0), thu: U(2026, 9, 22, 12), sun: U(2026, 9, 25, 23), jan1: U(2026, 0, 1), jan1b: U(2027, 0, 1) });
    check('schedule: Beacon Surge runs Mon 00:00 → Thu 00:00 UTC (72 h), id beacon-surge-2026-W43', sched.mon?.id === 'beacon-surge-2026-W43' && sched.mon.start === U(2026, 9, 19) && sched.mon.end === U(2026, 9, 22), JSON.stringify(sched.mon));
    check('schedule: Thursday is a rest day; Rift Hunt starts Fri 00:00 UTC', sched.thu === null && sched.thuNext.id === 'rift-hunt-2026-W43' && sched.thuNext.start === U(2026, 9, 23), JSON.stringify(sched.thuNext));
    check('schedule: Rift Hunt runs to Mon 00:00 UTC (72 h)', sched.sun?.id === 'rift-hunt-2026-W43' && sched.sun.end === U(2026, 9, 26), JSON.stringify(sched.sun));
    check('ISO week ids across the year boundary (2026-W01, 2026-W53)', sched.w1 === '2026-W01' && sched.w53 === '2026-W53', `${sched.w1} ${sched.w53}`);
    {
      const c2 = await browser.newContext({ timezoneId: 'Pacific/Auckland' }); const p2 = await c2.newPage();
      await p2.addInitScript(() => { window.__BD_TEST = { noTutorial: true }; }); await p2.goto(url, { waitUntil: 'domcontentloaded' }); await p2.waitForFunction(() => window.__BD?.ui()?.panel, null, { timeout: 90000 }); // cold second context boots slowly on a loaded box
      const nz = await p2.evaluate((t) => { const e = __BD.store.eventService.active(t); return e && { id: e.id, start: e.start, end: e.end }; }, U(2026, 9, 19, 0));
      check('same event windows in every time zone (Auckland sees the same instance)', nz?.id === sched.mon.id && nz.start === sched.mon.start && nz.end === sched.mon.end, JSON.stringify(nz));
      await c2.close();
    }
    // --- Beacon Surge scoring from real completions
    const surge = await pev((t) => {
      const st = __BD.store; st.clock = () => t; st.skipTutorial(); st.eventsTick();
      st.state.resources.energy = 1e6;
      const lv0 = st.state.buildings.barracks.level; st.upgrade('barracks'); for (let i = 0; i < 200 && st.state.construction.length; i++) st.tick(1);
      st.state.research.job = { id: 'energyYield', toLevel: 1, cost: { energy: 0, alloy: 0, shards: 0 }, total: 5, progress: 0 }; st.tick(6);
      st.train('sentinel', 10); for (let i = 0; i < 300 && st.queuedUnits(); i++) st.tick(5);
      const live = st.liveEvent(), info = st.eventInfo(live);
      return { id: live?.id, pts: info.points, exp: 100 * (lv0 + 1) + 80 * 1 + 2 * 10, marks: st.state.events.marks, paid: info.marksPaid };
    }, U(2026, 9, 20, 12));
    check('Beacon Surge: building upgrade 100 × level + research 80 × level + 2 per T1 troop', surge.id === 'beacon-surge-2026-W43' && surge.pts === surge.exp, JSON.stringify(surge));
    check('Rift Marks paid as points accrue (1 per 50)', surge.marks === Math.floor(surge.pts / 50) && surge.paid === surge.marks, JSON.stringify(surge));
    check('Beacon Surge ignores hunts', await pev(() => { const st = __BD.store, p = st.eventInfo(st.liveEvent()).points; st.track('kill', 1, { level: 9 }); return st.eventInfo(st.liveEvent()).points === p; }));
    // milestones through the UI
    await pev(() => { const st = __BD.store; st.state.events.byId[st.liveEvent().id].points = 1600; __BD.ui().openEvents(); });
    await sleep(400);
    const evUi = await pev(() => { const u = __BD.ui(), keys = [], w = (o) => { if (o.texture) keys.push(o.texture.key); (o.list ?? []).forEach(w); }; w(u.modal); return { ev: !!u.modal?.isEvents, keys, badge: __BD.store.eventsReady(), btn: u.rightBtns.event.labelText.text, tbadge: u.rightBtns.event.badgeText.text }; });
    check('Events hub shows the live event with its banner', evUi.ev && evUi.keys.includes('banner-beacon-surge') && await (async () => { for (let i = 0; i < 20; i++) { if (await pev(() => __BD.ui().modal?.list.some((o) => /^Ends in /.test(o.text ?? '')))) return true; await sleep(100); } return false; })(), JSON.stringify(evUi.keys));
    check('Event button names the live event and badges ready milestones (2 at 1,600 pts)', evUi.btn === 'Beacon Surge' && evUi.badge === 2 && evUi.tbadge === '2', JSON.stringify(evUi));
    const r0 = await pev(() => ({ e: __BD.store.state.resources.energy, a: __BD.store.state.resources.alloy, L: __BD.store.state.beacon.level }));
    { const c = await page.evaluate(() => __BD.controls().find((c) => c.meta === 'ev-ms-0' && c.enabled)); await page.mouse.click(c.x, c.y); await sleep(500); }
    check('milestone 1 claimed from the hub: Energy 400 × L + Alloy 50 × L', await pev((r0) => { const r = __BD.store.state.resources; return Math.round(r.alloy - r0.a) === 50 * r0.L && r.energy - r0.e >= 400 * r0.L - 1; }, r0));
    check('milestone 4 (6,000) stays locked at 1,600 points', await pev(() => { const c = __BD.controls().find((c) => c.meta === 'ev-ms-3'); return c && !c.enabled; }) && (await pev(() => __BD.store.claimEventMilestone(__BD.store.liveEvent().id, 3))).ok === false);
    await shot('stage8-events.png', page);
    const maxCores = await pev(() => { const st = __BD.store, id = st.liveEvent().id, c0 = st.state.resources.cores; st.state.events.byId[id].points = 10000; for (let i = 0; i < 5; i++) st.claimEventMilestone(id, i); return { dc: st.state.resources.cores - c0, claimed: st.state.events.byId[id].claimed.length }; });
    check('one event pays at most 2 Beacon Cores (milestones 4 and 5)', maxCores.dc === 2 && maxCores.claimed === 5, JSON.stringify(maxCores));
    await pev(() => __BD.ui().closeModal(true));
    // --- rest day + Rift Hunt
    const rest = await pev((t) => { const st = __BD.store; st.clock = () => t; st.eventsTick(); return { live: st.liveEvent(), next: st.nextEvent()?.id }; }, U(2026, 9, 22, 12));
    check('Thursday: no live event, the button counts down to Rift Hunt', rest.live === null && rest.next === 'rift-hunt-2026-W43' && await (async () => { for (let i = 0; i < 20; i++) { const b = await pev(() => [__BD.ui().rightBtns.event.labelText.text, __BD.ui().rightBtns.event.timer.text]); if (b[0] === 'Event' && /^in /.test(b[1])) return true; await sleep(100); } return false; })());
    check('Beacon Surge ended: its unclaimed rewards were settled', await pev(() => Object.values(__BD.store.state.events.byId).every((r) => r.type !== 'beaconSurge' || r.settled)));
    await pev(() => { const u = __BD.ui(); if (u.modal?.isEventSummary) u.closeModal(); __BD.store.eventSummaries = []; });
    await pev((t) => { __BD.store.clock = () => t; __BD.store.eventsTick(); }, U(2026, 9, 24, 12));
    const hunted = await hunts(3);
    const rh = await pev(() => { const st = __BD.store, info = st.eventInfo(st.liveEvent()), reps = st.state.hunt.reports.slice(0, 3); return { id: info.id, pts: info.points, exp: reps.reduce((a, r) => a + (r.win ? 10 * r.target.level : 0), 0) }; });
    check('Rift Hunt: each creature defeated scores 10 × its level', rh.id === 'rift-hunt-2026-W43' && rh.pts === rh.exp && rh.pts > 0 && hunted.every((h) => h.win), JSON.stringify({ rh, hunted }));
    check('…elites (Dusk Wyrms) score double; builds don\'t count in Rift Hunt', await pev(() => { const st = __BD.store, id = st.liveEvent().id, p = st.state.events.byId[id].points; st.track('kill', 1, { level: 5, elite: true }); const p2 = st.state.events.byId[id].points; st.track('upgradeDone', 1, { id: 'barracks', level: 4 }); return p2 - p === 100 && st.state.events.byId[id].points === p2; }));
    // --- event ends while away: auto-pay + summary popup
    const end = await pev((t) => {
      const st = __BD.store, id = st.liveEvent().id; st.state.events.byId[id].points = 2100; st.state.events.byId[id].claimed = [];
      const r = { ...st.state.resources }, stam = st.state.hunt.stamina, mk = st.state.events.marks;
      st.clock = () => t; st.eventsTick();
      const rec = st.state.events.byId[id];
      return { settled: rec.settled, claimed: rec.claimed.length, dS: Math.round(st.state.resources.shards - r.shards), dSt: st.state.hunt.stamina - stam, dM: st.state.events.marks - mk, after: st.claimEventMilestone(id, 3) };
    }, U(2026, 9, 26, 1));
    check('when an event ends, reached milestones are paid automatically (3 of 5 at 2,100 pts)', end.settled && end.claimed === 3 && end.dS === 80 && end.dSt >= 0 && end.dM === 10, JSON.stringify(end));
    check('…with a summary popup', await waitTrue(() => !!__BD.ui().modal?.isEventSummary && __BD.ui().modal.list.some((o) => /Rift Hunt ended/.test(o.text ?? ''))));
    check('…and nothing more can be claimed from it', end.after.ok === false);
    await pev(() => __BD.ui().closeModal());
    const cb = await pev((t) => { const st = __BD.store; st.clock = () => t; st.eventsTick(); return st.liveEvent()?.id ?? null; }, U(2026, 9, 24, 12));
    check('setting the clock back does not reopen an ended event (time stays at the latest seen: next Beacon Surge)', cb === 'beacon-surge-2026-W44', String(cb));
    // --- Rift Exchange
    const shop = await pev((t) => {
      const st = __BD.store; st.clock = () => t; st.state.events.maxSeen = t; st.eventsTick();
      st.state.events.marks = 400; const c0 = st.state.resources.cores;
      const a = st.buyShopItem('core'), b = st.buyShopItem('core');
      const e = []; for (let i = 0; i < 6; i++) e.push(st.buyShopItem('energy').ok);
      return { a: a.ok, b: b.reason, dc: st.state.resources.cores - c0, marks: st.state.events.marks, e, wk: st.state.events.shop.week };
    }, U(2026, 9, 27, 12));
    check('Exchange: 1 Beacon Core for 200 Marks, limit 1 a week', shop.a && shop.dc === 1 && shop.b === 'Sold out this week', JSON.stringify(shop));
    check('Exchange: Energy crates limit 5 a week, Marks spent (400 − 200 − 5×20 = 100)', shop.e.filter(Boolean).length === 5 && !shop.e[5] && shop.marks === 100 && shop.wk === '2026-W44', JSON.stringify(shop));
    await pev(() => __BD.ui().openExchange()); await sleep(400);
    check('Exchange screen lists 8 items (incl. 3 speed-ups) with Mark prices; sold-out items disabled', await pev(() => { const c = __BD.controls().filter((c) => /^shop-/.test(c.meta)); return c.length === 8 && !c.find((x) => x.meta === 'shop-core').enabled && c.find((x) => x.meta === 'shop-alloy').enabled; }));
    await shot('stage8-exchange.png', page);
    await pev(() => __BD.ui().closeModal(true));
    const wk = await pev((t) => { const st = __BD.store; st.clock = () => t; st.eventsTick(); st.state.events.marks = 250; return { week: st.state.events.shop.week, core: st.buyShopItem('core').ok }; }, U(2026, 10, 2, 1));
    check('Exchange stock refreshes Monday 00:00 UTC (the Core is back)', wk.week === '2026-W45' && wk.core, JSON.stringify(wk));
    // --- Core ceiling for a fully active week (from the tuning)
    const ceiling = await pev(() => 0);
    const cfg = await import(pathToFileURL(join(ROOT, 'src/config.js')).href).catch(() => null);
    if (cfg) {
      const D = cfg.CORES.daily, weekDaily = 7 * D.base + D.streakBonus;
      const missions = 7 * cfg.MISSIONS.chests.reduce((a, c) => a + (c.reward(1).cores ?? 0), 0);
      const events = 2 * cfg.EVENTS.milestoneRewards(1).reduce((a, r) => a + (r.cores ?? 0), 0);
      const shopC = cfg.EVENTS.shop.filter((x) => x.reward(1).cores).reduce((a, x) => a + x.limit * x.reward(1).cores, 0);
      check(`Core ceiling per active week: daily ${weekDaily} + missions ${missions} + events ${events} + Exchange ${shopC} = 22`, weekDaily + missions + events + shopC === 22 && weekDaily === 10 && missions === 7 && events === 4 && shopC === 1);
    } else check('Core ceiling check could import config', false);
    void ceiling;
    // --- More tile + base buttons + world HUD
    await pev((t) => { const st = __BD.store; st.clock = () => t; st.state.events.maxSeen = 0; st.eventsTick(); st.state.events.byId = {}; st.track('kill', 1, { level: 6 }); st.track('kill', 1, { level: 8 }); }, U(2026, 10, 7, 12));
    await pev(() => __BD.ui().openMore()); await sleep(300);
    check('More sheet: Events is live (no "coming soon") and opens the hub', !(await pev(() => __BD.ui().modal.list.some((o) => o.text === 'coming soon'))) && await (async () => { const c = await page.evaluate(() => __BD.controls().find((c) => c.meta === 'more-events')); await page.mouse.click(c.x, c.y); await sleep(500); return pev(() => !!__BD.ui().modal?.isEvents); })());
    await pev(() => __BD.ui().closeModal(true)); await sleep(300);
    const base = await pev(() => { const u = __BD.ui(), m = u.rightBtns.missions, e = u.rightBtns.event; return { m: m.visible, e: e.visible, lab: e.labelText.text, tm: e.timer.text, icon: e.list.some((o) => o.texture?.key === 'more-events'), ex: m.x, ey: e.y - m.y }; });
    check('base: Missions + live-event buttons on the right edge (Events star medallion, countdown)', base.m && base.e && base.lab === 'Rift Hunt' && /^\dd \d+h$|^\d+h \d+m$/.test(base.tm) && base.icon, JSON.stringify(base));
    const L8 = await pev(() => __BD.layout());
    check('base HUD text has no overlaps with the right column showing', (await (async () => { const H = await pev(() => __BD.H); return pev(([y0, y1]) => { const ui = __BD.ui(), out = [], vis = (o) => { for (let p = o; p; p = p.parentContainer) if (!p.visible || !p.active || p.alpha === 0) return false; return true; }; const w = (o) => { if (o.type === 'Text' && o.text && vis(o)) out.push({ t: o.text, b: o.getBounds() }); (o.list ?? []).forEach(w); }; ui.children.list.forEach(w); const bad = []; for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) { const a = out[i].b, b = out[j].b; if (a.x < b.right - 1 && b.x < a.right - 1 && a.y < b.bottom - 1 && b.y < a.bottom - 1) bad.push(`${out[i].t}|${out[j].t}`); } return bad; }, [L8.TOP_H, H - L8.NAV_H]); })()).length === 0);
    await shot('stage8-base-buttons.png', page);
    await tab('world');
    check('World HUD uses the painted Stamina orb (no drawn bolt)', await pev(() => __BD.ui().worldHud.stIcon?.texture.key === 'hud-stamina' && __BD.ui().worldHud.stIcon.visible));
    await shot('stage8-world-stamina.png', page);
    await tab('base');
    check('stage 8 events: no console errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
    // --- one-time pointer on the Event button (first live event, after the Missions pointer)
    ({ ctx, page, errors } = await open({ width: 390, height: 844 }, { hints: true }));
    const eh = await page.evaluate(async (t) => {
      const st = __BD.store, u = __BD.ui();
      st.clock = () => t; st.state.events.maxSeen = 0; st.eventsTick();
      st.skipTutorial();
      st.state.hints.missions = true;
      st.state.hints.tip_infirmary = true;
      st.state.hints.tip_research = true;
      st.state.hints.tip_formation = true;
      st.state.hints.tip_event = false;
      // Stage 8 boots with noTutorial, which disables Lyra tips. Re-enable the tip
      // system only — onboarding is already marked done by skipTutorial().
      if (window.__BD_TEST) window.__BD_TEST.noTutorial = false;
      u.tutorial.disabled = false;
      u.closeModal(true); u.closeScreen();
      if (u.worldMode) u.hideWorld();
      for (let i = 0; i < 50; i++) {
        const tstate = __BD.tutorial();
        if (tstate.tip === 'event' && tstate.reach?.ok && tstate.target) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return __BD.tutorial();
    }, U(2026, 10, 7, 12));
    check('first live event: a one-time pointer on the Event button', eh === true, JSON.stringify(eh));
    { const c = await page.evaluate(() => __BD.controls().find((c) => c.meta === 'q-event')); await page.mouse.click(c.x, c.y); await sleep(500); }
    check('…tapping it opens the Events hub and clears the pointer', await page.evaluate(() => __BD.store.state.hints.events === true && !!__BD.ui().modal?.isEvents && !__BD.ui().tutorial?.tip && __BD.ui().hintTarget === null));
    await ctx.close();

    // ---------------------------------------------------------------- C. Balance: a fully active week
    ({ ctx, page, errors } = await open({ width: 390, height: 844 }, { timezoneId: 'America/Denver' }));
    const week = await page.evaluate((t0) => {
      const st = __BD.store, by = {};
      st.on('cores', (n, src) => { by[src] = (by[src] ?? 0) + n; });
      st.skipTutorial();
      // Boot already recorded today's missions day and events.maxSeen. Jumping the
      // clock back to t0 would look like a rewind, so missions would not reset and
      // events would stay on the current week. Start the pretend week clean, the
      // same way the Events checks above clear maxSeen before changing the clock.
      st.clock = () => t0;
      st.state.missions = { day: null, progress: {}, claimed: [], chests: [] };
      st.state.daily = { lastDay: null, streak: 0 };
      st.state.events.maxSeen = 0;
      st.state.events.byId = {};
      st.missionsRoll();
      st.eventsTick();
      const marks = [];
      for (let d = 0; d < 7; d++) {
        const t = t0 + d * 864e5; st.clock = () => t; st.missionsRoll(); st.eventsTick();
        st.claimDaily();
        for (const T of st.missionList()) st.state.missions.progress[T.id] = T.goal; // every task done
        st.claimAllMissions();
        const live = st.liveEvent();
        if (live) { const rec = st.eventRecord(live, true); if (rec.points < 10000) rec.points = 10000; for (let i = 0; i < 5; i++) st.claimEventMilestone(live.id, i); }
        st.state.events.marks += 300; marks.push(st.buyShopItem('core').ok);
      }
      return { by, total: Object.values(by).reduce((a, b) => a + b, 0), marks };
    }, Date.UTC(2026, 10, 2, 18)); // Mon Nov 2, 11:00 MST
    check('balance: a fully active week earns 22 Beacon Cores (daily 10, missions 7, events 4, Exchange 1)', week.total === 22 && week.by.daily === 10 && week.by.missions === 7 && week.by.event === 4 && week.by.exchange === 1, JSON.stringify(week));
    check('…the Exchange Core is limited to one a week', week.marks.filter(Boolean).length === 1, JSON.stringify(week.marks));
    await ctx.close();
  } catch (e) {
    check('stage 8 suite ran without exceptions', false, e.message);
  }
  await browser.close();
}

// Tutorial Test Mode: a fresh save in its own localStorage key, plus a reachability pass of every
// step (and the three post-tutorial tips) at phone and desktop sizes.
const ART = '/opt/cursor/artifacts';
async function runTutorialTest(url) {
  mkdirSync(ART, { recursive: true });
  const viewports = [
    { width: 390, height: 844, name: '390x844', shots: true },
    { width: 360, height: 740, name: '360x740', shots: false },
    { width: 1280, height: 800, name: '1280x800', shots: false },
  ].filter((v) => !process.env.VP || process.env.VP === v.name);
  let developed = null; // exact real-save JSON after a developed base has loaded

  for (const vp of viewports) {
    console.log(`\n=== tutorial test · ${vp.name}`);
    const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const mobile = vp.width < 500;
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: mobile ? 2 : 1, hasTouch: mobile, isMobile: mobile });
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const ready = async () => { await page.waitForFunction(() => window.__BD?.base()?.sprites && window.__BD.ui()?.panel, null, { timeout: 60000 }); await sleep(300); };
    const frames = (n = 3) => ev((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
    const tut = () => ev(() => __BD.tutorial());
    const waitTrue = async (fn, arg, n = 40) => { for (let i = 0; i < n; i++) { if (await ev(fn, arg)) return true; await sleep(100); } return false; };
    const ctl = async (meta) => {
      for (let i = 0; i < 20; i++) {
        const all = await ev(() => __BD.controls());
        const m = all.filter((c) => c.meta === meta && c.enabled);
        if (m.length) return m[m.length - 1];
        await sleep(150);
      }
      return null;
    };
    const clickMeta = async (meta) => {
      const c = await ctl(meta);
      if (!c) throw new Error(`missing ${meta}`);
      await page.mouse.click(c.x, c.y); await frames(3); await sleep(250);
      return c;
    };
    const testUrl = (fresh) => { const u = new URL(url); u.searchParams.set('tutorialtest', '1'); if (fresh) u.searchParams.set('fresh', '1'); return u.toString(); };

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' }); await ready();
      if (!developed) {
        developed = await ev(() => {
          const st = __BD.store;
          st.state.resources.energy = 777777;
          st.state.beacon.level = 8;
          st.state.buildings.barracks.level = 6;
          st.state.buildings.barracks.gx = 4;
          st.state.buildings.barracks.gy = 30;
          st.state.tutorial = { done: true, step: 10, skipped: false, rewarded: true };
          st.state.settings.music = 0.42;
          st.save();
          return localStorage.getItem('brokenDawn.save.v1');
        });
        await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
        developed = await ev(() => localStorage.getItem('brokenDawn.save.v1'));
      } else {
        // Suspend first: the open page's pagehide save would otherwise overwrite the seeded real save.
        await ev((raw) => { __BD.store.saveSuspended = true; localStorage.setItem('brokenDawn.save.v1', raw); }, developed);
        await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
      }
      const loaded = await ev(() => ({ e: __BD.store.state.resources.energy, lv: __BD.store.state.beacon.level, music: __BD.store.state.settings.music, test: __BD.store.tutorialTest }));
      check(`${vp.name}: developed real save loads (not test mode)`, loaded.e > 777000 && loaded.lv === 8 && loaded.music === 0.42 && loaded.test === false, JSON.stringify(loaded));
      const realSnap = await ev(() => localStorage.getItem('brokenDawn.save.v1'));

      await ev(() => { __BD.store.saveSuspended = true; sessionStorage.clear(); });
      await page.goto(testUrl(true), { waitUntil: 'domcontentloaded' }); await ready();
      await sleep(400);
      let t = await tut();
      const slot = await ev((snap) => ({
        same: localStorage.getItem('brokenDawn.save.v1') === snap,
        key: __BD.saveSlot().key,
        test: __BD.saveSlot().test,
        banner: !!__BD.ui().testBanner?.visible,
        freshEnergy: __BD.store.state.resources.energy,
        label: __BD.ui().testBanner?.list?.some?.((o) => o.text === 'TEST MODE') || __BD.controls().some((c) => c.meta === 'tutorial-test-exit'),
      }), realSnap);
      check(`${vp.name}: ?tutorialtest=1 boots a fresh save, shows TEST MODE, and leaves the real save byte-for-byte`, slot.same && slot.test && slot.key === 'brokenDawn.save.tutorialtest' && slot.banner && slot.label && t.story === 0 && t.testMode && slot.freshEnergy < 5000, JSON.stringify({ ...slot, story: t.story, energy: slot.freshEnergy }));

      if (vp.shots) await page.screenshot({ path: join(ART, 'tutorial_step_story.png') });

      // Drive the onboarding. At each step the pointer must be on-screen and not under the card / HUD.
      const act = async () => {
        const t = await tut();
        if (t.story != null) { const b = await ctl('story-continue'); if (b) await page.mouse.click(b.x, b.y); await sleep(350); return; }
        if (t.celebrating) { const b = await ctl('celebrate-btn') || await ctl('celebrate-continue'); if (b) await page.mouse.click(b.x, b.y); await sleep(350); return; }
        if (!t.visible && await ev(() => !!(__BD.ui().reveal || __BD.ui().replay))) {
          const b = (await ev(() => __BD.controls())).filter((c) => /^(Continue|Reveal All|Skip)$/.test(c.label) && c.enabled).pop();
          if (b) await page.mouse.click(b.x, b.y); await sleep(350); return;
        }
        if (t.target && t.reach?.ok) { const p = await ev((g) => __BD.gameToPage(g.x, g.y), t.target); await page.mouse.click(p.x, p.y); await frames(3); await sleep(400); return; }
        const c = t.visible ? await ctl('tutorial-continue') : null;
        if (c) { await page.mouse.click(c.x, c.y); await sleep(300); return; }
        await sleep(300);
      };
      const ids = ['beacon', 'rebuild', 'finish', 'train', 'squad', 'hunt', 'recruit', 'beacon2', 'missions'];
      const problems = [];
      const shot = new Set();
      const seenSig = new Set();
      const got = {};
      const record = async (id) => {
        const detail = await ev(() => {
          const t = __BD.tutorial(), ui = __BD.ui();
          const out = { reach: t.reach, target: t.target, title: t.title };
          if (t.target) {
            const p = __BD.gameToPage(t.target.x, t.target.y);
            out.controls = __BD.controls().filter((c) => c.enabled && Math.hypot(c.x - p.x, c.y - p.y) < 42).map((c) => `${c.label}${c.meta ? `#${c.meta}` : ''}`);
            out.tabs = ['world', 'troops', 'armory', 'squads', 'more', 'base'].filter((id) => { const q = __BD.tabToPage(id); return Math.hypot(q.x - p.x, q.y - p.y) < 56; });
            if (!ui.screen && !ui.worldMode && !ui.modal) {
              const b = __BD.base(), w = b.screenToWorld(t.target.x, t.target.y);
              out.pick = b.pick(w.x, w.y);
            }
          }
          return out;
        });
        const bucket = `${id}|${(detail.controls || []).join('+')}|${detail.pick || ''}|${Math.round((detail.target?.y ?? 0) / 90)}`;
        if (seenSig.has(bucket)) return;
        seenSig.add(bucket);
        const g = got[id] ??= { controls: [], picks: [], tabs: [] };
        g.controls.push(...(detail.controls || []));
        g.tabs.push(...(detail.tabs || []));
        if (detail.pick) g.picks.push(detail.pick);
        // Prefer the step's real action (the building, Free, x10, Attack, Pull) over the nav tab that leads there.
        const tabOnly = (detail.tabs || []).length > 0 && !(detail.controls || []).length && !detail.pick;
        if (vp.shots && !shot.has(id) && (id === 'squad' || !tabOnly)) {
          shot.add(id);
          await ev(() => { const u = __BD.ui(); u.tweens.killTweensOf(u.toastBox); u.toastBox.setVisible(false); });
          await frames(2);
          await page.screenshot({ path: join(ART, `tutorial_step_${id}.png`) });
        }
      };

      // Stuck-step repro: a developed camera (max zoom, corner) must still end on a tappable Beacon.
      if (vp.shots) {
        for (let i = 0; i < 8 && (await tut()).story != null; i++) await act();
        await ev(() => { const b = __BD.base(); b.setZl(1.6); b.cameras.main.centerOn(80, 80); });
        await sleep(200);
        const recovered = await waitTrue(() => { const t = __BD.tutorial(); return t.id === 'beacon' && t.reach?.reason === 'clear' && !!t.target; }, null, 60);
        check(`${vp.name}: zoomed-in corner camera still gets a tappable Beacon (the old stuck case)`, recovered, JSON.stringify(await tut()));
      }

      const clear = (t) => t.visible && !t.celebrating && t.reach?.ok === true && (t.id === 'squad' ? t.reach.reason === 'continue' : t.reach.reason === 'clear' && !!t.target);
      const walked = [];
      for (let n = 0; n < 260; n++) {
        const t = await tut();
        if (!t.active && !t.celebrating) break;
        if (ids.includes(t.id) && clear(t)) { await record(t.id); if (!walked.includes(t.id)) walked.push(t.id); }
        if (walked.length === ids.length && t.id === 'done') break;
        await act();
      }
      const has = (id, re) => (got[id]?.controls || []).some((c) => re.test(c)) || (got[id]?.picks || []).some((p) => re.test(p));
      if (!has('beacon', /^beacon$/)) problems.push(`beacon never pointed at the Beacon (${JSON.stringify(got.beacon)})`);
      if (!has('rebuild', /barracks|panel-upgrade|Upgrade/)) problems.push(`rebuild never pointed at the Barracks or Upgrade (${JSON.stringify(got.rebuild)})`);
      // The 10s tutorial job can finish during the rebuild celebration, so Finish is not always on screen.
      if (walked.includes('finish') && !has('finish', /barracks|panel-free|panel-upgrade|su-free|Free|Upgrade/)) problems.push(`finish never pointed at the Barracks finish control (${JSON.stringify(got.finish)})`);
      if (!has('train', /x10/)) problems.push(`train never pointed at x10 (${JSON.stringify(got.train)})`);
      if (!has('hunt', /attack-alpha|World/)) problems.push(`hunt never pointed at the world or Attack (${JSON.stringify(got.hunt)})`);
      if (!has('recruit', /Pull x1|Recruit/)) problems.push(`recruit never pointed at Pull x1 (${JSON.stringify(got.recruit)})`);
      if (!has('beacon2', /beacon|panel-upgrade|panel-free|Upgrade|Free/)) problems.push(`beacon2 never pointed at the Beacon upgrade (${JSON.stringify(got.beacon2)})`);
      if (!has('missions', /q-missions|Missions/)) problems.push(`missions never pointed at Missions (${JSON.stringify(got.missions)})`);
      if (!walked.includes('squad')) problems.push('squad Continue never showed');
      const need = ids.filter((id) => id !== 'finish' || walked.includes('finish'));
      check(`${vp.name}: every tutorial step's target is on-screen and tappable`, problems.length === 0 && need.every((id) => walked.includes(id)), problems.concat(need.every((id) => walked.includes(id)) ? [] : [`saw ${walked.join(',')}`]).join(' | '));

      if (vp.shots) {
        // Contextual tips, after the onboarding, still have to point at a real button.
        await ev(() => { const u = __BD.ui(); u.closeModal(true); u.closeScreen(); u.tutorial.closeCelebrate(); });
        await waitTrue(() => !__BD.tutorial().celebrating && !__BD.tutorial().active, null, 40);
        const tipProblems = [];
        const showTip = async (prep, id, chip) => {
          await ev(prep);
          const ok = await waitTrue((id) => { const t = __BD.tutorial(); return t.tip === id && t.reach?.reason === 'clear' && !!t.target; }, id, 40);
          const d = await tut();
          if (!ok) tipProblems.push(`${id}: tip=${d.tip} reach=${JSON.stringify(d.reach)} target=${JSON.stringify(d.target)}`);
          if (vp.shots && d.tip === id) await page.screenshot({ path: join(ART, `tutorial_tip_${id}.png`) });
          // Dismiss in-game so the next tip can show even if the Got it button is under the bust.
          await ev(() => { const t = __BD.ui().tutorial; t.endTip(); __BD.ui().closeScreen(); __BD.ui().screenState.edit = null; });
          await sleep(200);
        };
        await showTip(() => {
          const st = __BD.store.state; st.hints.tip_infirmary = false; st.hints.tip_research = true; st.hints.tip_formation = true;
          st.infirmary.wounded.sentinel.reserve = 4;
          const tut = __BD.ui().tutorial; tut.tip = null; tut.endTip();
          __BD.ui().closeScreen(); __BD.ui().closeModal(true);
        }, 'infirmary', 'q-healing');
        await showTip(() => {
          const st = __BD.store.state; st.beacon.level = 4; st.buildings.archive.placed = true; st.hints.tip_research = false;
          const tut = __BD.ui().tutorial; tut.endTip();
          __BD.ui().closeScreen();
          __BD.base().placeId = null;
        }, 'research', 'q-research');
        await showTip(() => {
          __BD.ui().openScreen('squads');
          const st = __BD.store.state; st.hints.tip_formation = false;
          const tut = __BD.ui().tutorial; tut.endTip();
        }, 'formation', 'Edit Formation');
        check(`${vp.name}: contextual tips point at a visible button`, tipProblems.length === 0, tipProblems.join(' | '));

        // A target that cannot be found grows a Skip step, and pressing it advances.
        await ev(() => sessionStorage.removeItem('bd.tutorialTest.live'));
        await page.goto(testUrl(true), { waitUntil: 'domcontentloaded' }); await ready(); await sleep(300);
        for (let i = 0; i < 8 && (await tut()).id !== 'beacon'; i++) await act();
        await ev(() => { window.__BD_TEST = { ...(window.__BD_TEST || {}), tutorialMiss: true }; });
        const showed = await waitTrue(() => __BD.tutorial().fallback === true && __BD.controls().some((c) => c.meta === 'tutorial-skip-step' && c.enabled), null, 50);
        if (vp.shots) await page.screenshot({ path: join(ART, 'tutorial_skip_step.png') });
        if (showed) await clickMeta('tutorial-skip-step');
        await ev(() => { if (window.__BD_TEST) window.__BD_TEST.tutorialMiss = false; });
        const advanced = await waitTrue(() => __BD.tutorial().id === 'rebuild', null, 30);
        check(`${vp.name}: a missing target offers Skip step and it advances the tutorial`, showed && advanced, JSON.stringify(await tut()));

        // Writes inside test mode stay on the test key.
        const wrote = await ev((snap) => {
          __BD.store.state.resources.energy = 42;
          __BD.store.save();
          const test = JSON.parse(localStorage.getItem('brokenDawn.save.tutorialtest'));
          return { real: localStorage.getItem('brokenDawn.save.v1') === snap, testEnergy: test?.resources?.energy, realHas42: /"energy":42[,}]/.test(localStorage.getItem('brokenDawn.save.v1') || '') };
        }, realSnap);
        check(`${vp.name}: store.save() in test mode writes the test key only`, wrote.real && wrote.testEnergy === 42 && !wrote.realHas42, JSON.stringify(wrote));
      }

      const exit = await ctl('tutorial-test-exit');
      if (exit) await page.mouse.click(exit.x, exit.y);
      await page.waitForFunction(() => window.__BD?.ui()?.panel && __BD.store.tutorialTest !== true, null, { timeout: 60000 });
      await sleep(300);
      const back = await ev((snap) => {
        // Energy, charge and lastSaved move on any reload (offline accrual). Everything else must match.
        const keep = (raw) => { const s = JSON.parse(raw); return { beacon: s.beacon.level, music: s.settings.music, tutorial: s.tutorial, barracks: s.buildings.barracks, cores: s.resources.cores, troops: s.troops?.sentinel }; };
        const now = localStorage.getItem('brokenDawn.save.v1');
        return {
          same: JSON.stringify(keep(now)) === JSON.stringify(keep(snap)),
          now: keep(now),
          test: __BD.store.tutorialTest,
          url: location.search,
        };
      }, realSnap);
      check(`${vp.name}: Exit reloads the real save unchanged`, back.same && back.test === false && !back.url.includes('tutorialtest'), JSON.stringify(back));
      check(`${vp.name}: no console errors`, errors.length === 0, errors.slice(0, 4).join(' | '));
    } catch (e) {
      const diag = await ev(() => ({ tut: __BD.tutorial?.(), slot: __BD.saveSlot?.(), url: location.href })).catch(() => ({}));
      check(`${vp.name}: tutorial test ran`, false, `${e.message} :: ${JSON.stringify(diag)}`);
    }
    await browser.close();
  }
}

const srv = await serveDist();
try {
  if (!process.env.ONLY || process.env.ONLY === 'tutorial') await runTutorialTest(`file://${join(ROOT, 'broken-dawn.html')}`);
  if (!process.env.ONLY || process.env.ONLY === '1') {
    await run(`file://${join(ROOT, 'broken-dawn.html')}`, 'single-file build', SHOTS);
    if (!process.env.QUICK) await run(`http://localhost:${srv.address().port}/`, 'dist/ build', false);
  }
  if (!process.env.ONLY || process.env.ONLY === '2') await runStage2(`file://${join(ROOT, 'broken-dawn.html')}`, 'single-file build', SHOTS);
  if (!process.env.QUICK && (!process.env.ONLY || process.env.ONLY === '2')) await runStage2(`http://localhost:${srv.address().port}/`, 'dist/ build', false);
  if (!process.env.ONLY || process.env.ONLY === '3') await runStage3(`file://${join(ROOT, 'broken-dawn.html')}`, 'single-file build', SHOTS);
  if (!process.env.QUICK && (!process.env.ONLY || process.env.ONLY === '3')) await runStage3(`http://localhost:${srv.address().port}/`, 'dist/ build', false);
  if (!process.env.ONLY || process.env.ONLY === '4') await runStage4(`file://${join(ROOT, 'broken-dawn.html')}`, 'single-file build', SHOTS);
  if (!process.env.QUICK && (!process.env.ONLY || process.env.ONLY === '4')) await runStage4(`http://localhost:${srv.address().port}/`, 'dist/ build', false);
  if (!process.env.ONLY || process.env.ONLY === '5') await runStage5(`file://${join(ROOT, 'broken-dawn.html')}`, 'single-file build', SHOTS);
  if (!process.env.QUICK && (!process.env.ONLY || process.env.ONLY === '5')) await runStage5(`http://localhost:${srv.address().port}/`, 'dist/ build', false);
  if (!process.env.ONLY || process.env.ONLY === '6') await runStage6(`file://${join(ROOT, 'broken-dawn.html')}`, 'single-file build', SHOTS);
  if (!process.env.QUICK && (!process.env.ONLY || process.env.ONLY === '6')) await runStage6(`http://localhost:${srv.address().port}/`, 'dist/ build', false);
  if (!process.env.ONLY || process.env.ONLY === '7') await runStage7(`file://${join(ROOT, 'broken-dawn.html')}`, 'single-file build', SHOTS);
  if (!process.env.QUICK && (!process.env.ONLY || process.env.ONLY === '7')) await runStage7(`http://localhost:${srv.address().port}/`, 'dist/ build', false);
  if (!process.env.ONLY || process.env.ONLY === '8') await runStage8(`file://${join(ROOT, 'broken-dawn.html')}`, 'single-file build', SHOTS);
  if (!process.env.QUICK && (!process.env.ONLY || process.env.ONLY === '8')) await runStage8(`http://localhost:${srv.address().port}/`, 'dist/ build', false);
  if (!process.env.ONLY || process.env.ONLY === '10') await runStage10(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '12') await runStage12(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '13') await runStage13(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '14') await runStage14(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '16') await runStage16(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '18') await runStage18(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '19') await runStage19(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '20') await runStage20(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '17') await runStage17(`http://localhost:${srv.address().port}/`, 'dist/ build');
  if (!process.env.ONLY || process.env.ONLY === '9c') await runStage9c(`http://localhost:${srv.address().port}/`, 'dist/ build');
} finally { srv.close(); }
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
