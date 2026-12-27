'use strict';
/* Dashboard tiles against the stand-in homelab: status, details, single values, comparison,
 * calendar, weather, camera, templates, editing several tiles, permissions. */
const {chromium} = require('playwright');
const assert = require('assert/strict'), {spawn} = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const {start} = require('./fixtures/homelab.cjs');
const root = path.join(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiles-live-')), LAB = 9941, PORT = 9942, base = `http://127.0.0.1:${LAB}`, site = `http://127.0.0.1:${PORT}/`;
const env = {...process.env, PENGULAB_DATA_DIR: dir, PHP_CLI_SERVER_WORKERS: '4', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1'};
const run = args => new Promise((ok, fail) => { const c = spawn('php', args, {env, stdio: ['ignore', 'pipe', 'pipe']}); let out = '', err = ''; c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d); c.on('close', code => code ? fail(Error(err || out)) : ok(out)); });
const ops = async (cmd, input = {}) => JSON.parse(await run([path.join(__dirname, 'fixtures/ops.php'), cmd, JSON.stringify(input)]) || 'null');
const worker = (...more) => run([path.join(root, 'bin/penguops-worker.php'), '--once', ...more]);
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const lab = await start(LAB), {state} = lab, id = await ops('seed', {base}); let php, browser;
  try {
    state.pihole = 'off'; state.loss = '4.0 %';
    await worker(); await wait(1100);
    // A day of history for one value.
    const now = Math.floor(Date.now() / 1000), series = (await ops('sql', {sql: "SELECT id,key FROM ops_series WHERE integration_id=? AND key='cpu'", args: [id.pve]}))[0];
    for (let i = 1; i < 40; i++) await ops('sql', {sql: 'INSERT OR REPLACE INTO ops_raw VALUES(?,?,?)', args: [series.id, now - i * 1800, 20 + i % 7]});
    php = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', root, path.join(root, 'router.php')], {env, stdio: 'ignore'});
    for (let i = 0; i < 50; i++) { try { await fetch(site); break; } catch { await wait(100); } }
    browser = await chromium.launch({headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? {executablePath: process.env.CHROMIUM_EXECUTABLE} : {}), args: ['--no-sandbox', '--no-proxy-server']});
    const errors = [];
    const login = async (user, password, viewport = {width: 1600, height: 1000}) => {
      const page = await (await browser.newContext({viewport, locale: 'de-DE', timezoneId: 'Europe/Berlin'})).newPage(); page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
      await page.goto(site); await page.fill('input[name=username]', user); await page.fill('input[name=password]', password); await page.click('.login-button'); await page.waitForSelector('#app');
      const api = (route, body) => page.evaluate(async ([route, body]) => { const r = await fetch('api.php?route=' + route, body ? {method: 'POST', headers: {'Content-Type': 'application/json', 'X-PenguLab-CSRF': window.PENGULAB.csrf}, body: JSON.stringify(body)} : {}); const type = r.headers.get('Content-Type') || ''; return {status: r.status, type, ...(type.includes('json') ? await r.json() : {size: (await r.arrayBuffer()).byteLength})}; }, [route, body]);
      return {page, api};
    };
    const {page, api} = await login('admin', 'admin');
    for (const w of (await api('bootstrap')).widgets) await api('widgets/delete', {id: w.id});
    const add = async (type, x, y, w, h, config, title = '') => { const old = new Set((await api('bootstrap')).widgets.map(n => n.id)), d = await api('widgets/create', {type, x, y, w, h, config, title}); assert.ok(d.ok, `${type}: ${d.error}`); return (await api('bootstrap')).widgets.find(n => !old.has(n.id)).id; };
    const ha = more => ({integration_id: id.ha, ...more});
    // The layout is the free canvas from the start.
    await api('widgets/layout', {engine: 'canvas8', widgets: []});
    const t = {
      value: await add('value', 0, 0, 24, 14, {integration_id: id.pve, key: 'cpu', show_graph: true}), sensor: await add('value', 26, 0, 24, 14, ha({key: 'sensor.pv'})),
      compare: await add('compare', 52, 0, 46, 24, {integration_ids: [id.pi1, id.pi2, id.ad]}), mixed: await add('compare', 100, 0, 48, 24, {integration_ids: [id.opn, id.pve, id.pbs]}),
      calendar: await add('calendar', 0, 26, 40, 30, ha({entity_ids: ['calendar.familie', 'calendar.muell'], days: 7})), weather: await add('weather', 42, 26, 44, 22, ha({entity_ids: ['weather.zuhause'], forecast: 'daily'})),
      camera: await add('camera', 88, 26, 44, 30, ha({entity_ids: ['camera.einfahrt'], refresh: 2})), pihole: await add('integration-summary', 0, 58, 44, 40, {integration_id: id.pi1}), pve: await add('integration-summary', 46, 58, 60, 34, {integration_id: id.pve}), ad: await add('integration-summary', 108, 58, 40, 30, {integration_id: id.ad}),
    };
    const tile = key => page.locator(`.widget[data-widget-id="${t[key]}"]`), text = key => tile(key).innerText(), modal = () => page.locator('.modal').innerText();
    await page.reload(); await page.waitForFunction(() => document.querySelector('.widget') && !document.querySelector('.widget-loading') && document.querySelector('.widget[data-problem]')); await page.waitForSelector('.camera-tile img:not([hidden])');

    // ---- What the tiles say
    assert.match(await text('value'), /CPU[\s\S]*%/); assert.ok(await tile('value').locator('.mini-line').count(), 'history behind the value');
    assert.match(await text('sensor'), /PV-Gesamt[\s\S]*0,42/);
    const dns = await text('compare'); assert.match(dns, /DNS-Filter/); assert.match(dns, /PiHole01[\s\S]*pausiert[\s\S]*AdGuard[\s\S]*Zusammen/); assert.match(await text('mixed'), /OPNsense[\s\S]*Latenz[\s\S]*Proxmox[\s\S]*RAM/);
    assert.match(await text('calendar'), /Heute[\s\S]*Restmüll[\s\S]*Morgen/); assert.match(await text('weather'), /3,4 ?°C[\s\S]*Teils bewölkt[\s\S]*Heute/);
    assert.doesNotMatch(await text('pihole'), /Status/, 'the state is only shown once'); await tile('pihole').locator('.tile-fill .recent-blocked-row').first().waitFor();
    // Foreign entities and incomplete tiles are refused by the server.
    for (const [type, config] of [['value', {integration_id: id.pve}], ['camera', ha({entity_ids: ['light.flur']})], ['compare', {integration_ids: ['nope']}], ['calendar', {integration_id: id.pve, entity_ids: ['calendar.familie']}]]) assert.equal((await api('widgets/create', {type, config})).ok, false, type);

    // ---- Problems first
    assert.match(await page.locator('#healthText').innerText(), /^\d+ (Hinweise|Probleme)$/); for (const key of ['compare', 'mixed', 'pihole']) assert.equal(await tile(key).getAttribute('data-problem'), 'warning', key); assert.equal(await tile('pve').getAttribute('data-problem'), null);
    await page.click('.health-pill'); assert.match(await page.locator('.problem-popover').innerText(), /Gateway WAN_GW: 4 % Paketverlust/);
    await page.locator('.problem-list button', {hasText: 'OPNsense'}).click(); await page.waitForSelector('.detail-issues'); assert.match(await modal(), /OPNsense[\s\S]*Paketverlust[\s\S]*Warum\?/); await page.click('.modal-close');

    // ---- Details, by mouse and by keyboard
    await tile('value').click(); await page.waitForSelector('.detail-charts svg'); assert.match(await modal(), /Proxmox[\s\S]*Keine offenen Befunde[\s\S]*Verlauf/); assert.equal(await page.locator('.modal-footer a').getAttribute('href'), `${base}/pve`);
    await page.click('[data-range="7d"]'); await page.waitForSelector('[data-range="7d"][aria-pressed=true]'); await page.click('.modal-close');
    await tile('compare').locator('[data-compare]').nth(1).press('Enter'); await page.waitForSelector('.detail-rows'); assert.match(await modal(), /PiHole02[\s\S]*Letzte Blockierungen/); await page.click('.modal-close');
    await tile('sensor').click(); await page.waitForSelector('.detail-values'); assert.match(await modal(), /sensor\.pv[\s\S]*Mittelwert/); await page.click('.modal-close');
    await page.locator('[data-dns-menu]').first().click(); assert.equal(await page.locator('.modal').count(), 0, 'buttons inside a tile keep their own meaning'); await page.keyboard.press('Escape');

    // ---- Width: the same tiles always fill the page, without cutting any off
    for (const width of [1100, 1600, 2300]) {
      await page.setViewportSize({width, height: 1000}); await wait(300);
      const m = await page.evaluate(() => { const g = document.querySelector('#dashboardGrid').getBoundingClientRect(), r = [...document.querySelectorAll('.widget')].map(e => e.getBoundingClientRect().right); return {right: g.right - Math.max(...r), over: document.documentElement.scrollWidth - innerWidth}; });
      assert.ok(m.right > -2 && m.right < 40, `${width} px: ${m.right} px left`); assert.ok(m.over <= 0);
    }
    await page.setViewportSize({width: 1600, height: 1000}); await wait(300);

    let boot;
    // ---- Editing: several at once
    const at = async key => { const w = (await api('bootstrap')).widgets.find(n => n.id === t[key]); return [w.x, w.y, w.w, w.h]; }, n = await page.locator('.widget').count(), before = await at('value'), tiles = c => page.waitForFunction(c => document.querySelectorAll('.widget').length === c, c);
    const mid = async key => { const r = await tile(key).boundingBox(); return [r.x + r.width / 2, r.y + 40]; }, pick = async () => { await page.keyboard.down('Shift'); for (const key of ['value', 'sensor']) await page.mouse.click(...await mid(key)); await page.keyboard.up('Shift'); assert.match(await page.locator('.selection-bar').innerText(), /2 ausgewählt/); };
    await page.click('#editLayoutBtn'); await pick(); await page.keyboard.press('Control+d'); await tiles(n + 2); await page.keyboard.press('Control+z'); await tiles(n); await page.evaluate(() => scrollTo(0, 0));
    await pick(); const [x, y] = await mid('value'); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 480, {steps: 12}); await page.mouse.up(); await page.click('#saveLayoutBtn'); await page.waitForSelector('#editLayoutBtn');
    const a = await at('value'), b = await at('sensor'); assert.ok(a[1] > before[1] + 40, 'moved down'); assert.equal(a[1], b[1], 'moved together'); assert.equal(b[0] - a[0], 26, 'distance kept');
    // Cancelling also takes back copies made in the meantime.
    await page.click('#editLayoutBtn'); await tile('pve').hover(); await tile('pve').locator('.widget-duplicate').click(); await tiles(n + 1); await page.click('#cancelLayoutBtn'); await wait(600); assert.equal((await api('bootstrap')).widgets.length, n);
    // The width of the page is saved with it.
    await page.click('#editLayoutBtn'); const wide = (await tile('pve').boundingBox()).width; await page.click('#colsMore'); await wait(200); assert.ok((await tile('pve').boundingBox()).width < wide); await page.click('#saveLayoutBtn'); await page.waitForSelector('#editLayoutBtn'); assert.ok((await api('bootstrap')).dashboards[0].cols > 148);

    // ---- Arranging: swap, pull an edge, close gaps, a new tile exactly here
    const spot = key => tile(key).evaluate(e => ['--cx', '--cy', '--cw', '--ch'].map(k => +e.style.getPropertyValue(k))), centre = async key => { const r = await tile(key).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    const drag = async (from, to, look) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, {steps: 5}); await page.mouse.move(...to, {steps: 5}); await wait(120); await look?.(); await page.mouse.up(); await wait(250); };
    const start = {}; await page.click('#editLayoutBtn'); await page.evaluate(() => scrollTo(0, 0)); for (const key in t) start[key] = await spot(key);
    await tile('value').scrollIntoViewIfNeeded(); await drag(await centre('value'), await centre('sensor'), async () => { assert.equal(await page.locator('.layout-measure').innerText(), 'Plätze tauschen'); assert.ok(await page.locator('.drop-slot').isVisible()); });
    assert.deepEqual([await spot('value'), await spot('sensor')], [start.sensor, start.value]); assert.equal(await page.locator('.drop-slot').count(), 0); for (const key of ['compare', 'pve', 'camera']) assert.deepEqual(await spot(key), start[key], 'nobody else moves');
    await page.keyboard.press('Control+z'); await wait(300); for (const key in t) assert.deepEqual(await spot(key), start[key], 'undone');
    await page.evaluate(() => scrollTo(0, 0)); let edge = await tile('mixed').boundingBox(); await drag([edge.x + 1, edge.y + edge.height / 2], [edge.x + 81, edge.y + edge.height / 2]); const pulled = await spot('mixed'); assert.ok(pulled[0] > start.mixed[0]); assert.equal(pulled[0] + pulled[2], start.mixed[0] + start.mixed[2], 'the opposite edge stays'); assert.deepEqual(pulled.slice(1, 2).concat(pulled[3]), [start.mixed[1], start.mixed[3]]); await page.keyboard.press('Control+z'); await wait(300);
    // Every tile rests on the one above it, and stays there after saving and loading.
    await page.click('#compactBtn'); await wait(250); assert.equal(await page.locator('#compactBtn').getAttribute('aria-pressed'), 'true'); const stacked = {}; for (const key in t) stacked[key] = await spot(key); assert.ok(stacked.value[1] < start.value[1], 'moved up');
    await page.click('#saveLayoutBtn'); await page.waitForSelector('#editLayoutBtn'); await page.reload(); await page.waitForSelector('.dashboard-grid.is-compact .widget'); for (const key in t) assert.deepEqual(await spot(key), stacked[key]); assert.equal((await api('bootstrap')).dashboards[0].compact, true);
    await page.click('#editLayoutBtn'); await page.click('#compactBtn'); await page.evaluate(() => scrollTo(0, document.body.scrollHeight)); await wait(300);
    const area = await page.locator('#dashboardGrid').boundingBox(); await page.mouse.click(area.x + 40, area.y + area.height - 30); await page.click('.place-here'); await page.click('[data-widget-choice=clock]'); await tiles(n + 1); const fresh = page.locator('.widget-type-clock'), where = await fresh.boundingBox(); assert.ok(where.x - area.x < 3 && where.y + where.height > area.y + area.height - 200, 'where it was clicked');
    // The page scrolls along while a tile is pulled to its edge; Escape puts everything back.
    const bottom = await page.evaluate(() => scrollY); assert.ok(bottom > 0); const c = await fresh.boundingBox(); await page.mouse.move(c.x + 60, c.y + 40); await page.mouse.down(); await page.mouse.move(c.x + 60, 80, {steps: 6}); await wait(900); assert.ok(await page.evaluate(() => scrollY) < bottom, 'scrolled up'); await page.keyboard.press('Escape'); await page.mouse.up();
    await page.evaluate(() => scrollTo(0, 0)); await tile('pve').hover(); await tile('pve').locator('.widget-geometry').click(); await page.locator('.menu-popover button', {hasText: 'Volle Breite'}).click(); await wait(250); assert.equal((await spot('pve'))[0], 0); assert.ok((await spot('pve'))[2] >= 148);
    await page.click('#cancelLayoutBtn'); await wait(600); for (const key in t) assert.deepEqual(await spot(key), stacked[key], 'cancelled'); boot = await api('bootstrap'); assert.equal(boot.widgets.length, n, 'the new tile is gone again');

    // ---- Page from a template
    await page.click('#managePagesBtn'); await page.selectOption('#pageTemplate', 'server'); assert.equal(await page.inputValue('#pageName'), 'Server'); await page.locator('.modal .btn.primary').last().click(); await page.waitForSelector('.page-tabs a.active:has-text("Server")');
    boot = await api('bootstrap'); const made = boot.widgets.filter(w => w.dashboard_id === boot.dashboards[1].id); assert.ok(made.length >= 8); assert.ok(made.some(w => w.type === 'penguops-health'));
    for (const p of made) for (const q of made) assert.ok(p.id === q.id || p.x >= q.x + q.w || q.x >= p.x + p.w || p.y >= q.y + q.h || q.y >= p.y + p.h, 'template without overlaps');

    // ---- Permissions: only what the account may see
    assert.ok((await api('users/save', {username: 'gast', password: 'gast-gast-1', role: 'user', permissions: {integrations: [id.pi1]}})).ok);
    const guest = await login('gast', 'gast-gast-1'); await wait(800);
    boot = await guest.api('bootstrap'); assert.ok(!boot.widgets.some(w => ['value', 'calendar', 'weather', 'camera'].includes(w.type)));
    const rows = (await guest.api('widgets/data&id=' + t.compare)).data.rows; assert.deepEqual(rows.map(r => r.name), ['PiHole01']);
    for (const route of ['widgets/camera&id=' + t.camera, 'widgets/data&id=' + t.value, 'widgets/data&id=' + t.calendar, 'integrations/detail&id=' + id.opn, 'integrations/blocked&id=' + id.ad, `integrations/choices&kind=value&id=${id.pi1}`, `homeassistant/history&id=${id.ha}&entity=sensor.pv`]) assert.equal((await guest.api(route)).status, 403, route);
    assert.equal((await guest.api('widgets/duplicate', {ids: [t.compare]})).status, 403);
    const seen = await guest.api('dashboard/status'); assert.deepEqual(seen.services.filter(s => s.id !== 'apps').map(s => s.name), ['PiHole01']); assert.doesNotMatch(JSON.stringify(seen), /WAN_GW|OPNsense/);

    // ---- Camera: only pictures get through, no internal address in the message
    assert.equal((await api('widgets/camera&id=' + t.camera)).type, 'image/png');
    for (const broken of ['html', 'down']) { state.camera = broken; await wait(2100); const r = await api('widgets/camera&id=' + t.camera); assert.equal(r.ok, false); assert.equal(r.error, 'Die Kamera liefert gerade kein Bild.'); } delete state.camera;
    state.down = 'ha'; const gone = await api('widgets/camera&id=' + t.camera); assert.equal(gone.ok, false); assert.doesNotMatch(gone.error, /127\.0\.0\.1/); delete state.down;

    // ---- "Why?" hands the finding to the assistant
    await ops('profile', {provider: 'ollama', base: `${base}/ollama`}); await page.goto(site + '#dashboard'); await page.reload(); await page.waitForFunction(() => /\d/.test(document.querySelector('#healthText')?.textContent || ''));
    await page.click('.health-pill'); await page.locator('.problem-list button', {hasText: 'OPNsense'}).click(); await page.click('[data-why]'); await page.waitForURL(/addon=penguops/);
    let chats = []; for (let i = 0; i < 40 && !chats.length; i++) { await wait(200); chats = await ops('sql', {sql: 'SELECT * FROM ops_chats'}); } assert.equal(chats.length, 1); assert.match(JSON.stringify(chats), /Paketverlust/);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('penguops.ask')), null, 'asked once only');

    // ---- Without PenguOps the same findings come from the last known values
    await ops('sql', {sql: "UPDATE addons SET enabled=0 WHERE id='penguops'"}); const bare = await api('dashboard/status'); assert.ok(bare.ok, bare.error); assert.equal(bare.ops, false); assert.ok(bare.services.find(s => s.name === 'PiHole01').issues.length);
    assert.ok((await api('integrations/detail&id=' + id.pi1)).ok);
    // Right after an update or a restart nothing is known yet.
    await ops('sql', {sql: 'DELETE FROM integration_widget_cache'}); const blank = await api('dashboard/status'); assert.ok(blank.ok, blank.error); assert.ok(blank.services.some(s => s.status === 'unknown'));

    assert.deepEqual(errors, []);
    console.log('Tile tests passed (values, comparison, calendar, weather, camera, problems, details, width, arranging, editing several tiles, templates, permissions, handover to the AI).');
  } catch (e) { try { await browser.contexts()[0].pages()[0].screenshot({path: os.tmpdir() + '/pengulab-tiles-fail.png'}); } catch { /* no page yet */ } throw e; }
  finally { await browser?.close(); php?.kill(); fs.rmSync(dir, {recursive: true, force: true}); }
})().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
