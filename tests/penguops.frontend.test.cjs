'use strict';
/* The PenguOps page in a real browser, with the PHP application and a stand-in homelab behind it. */
const assert = require('assert'), {spawn, execFileSync} = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const {chromium} = require('playwright'), {start} = require('./fixtures/homelab.cjs');
const root = path.join(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-ui-')), LAB = 9933, WEB = 9934, site = `http://127.0.0.1:${WEB}/`;
const env = {...process.env, PENGULAB_DATA_DIR: dir, PHP_CLI_SERVER_WORKERS: '3', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1'};
const php = (...args) => new Promise((ok, fail) => { const c = spawn('php', args, {env}); let out = '', err = ''; c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d); c.on('close', code => code ? fail(Error(err || out)) : ok(out)); });
const ops = async (cmd, input = {}) => JSON.parse(await php(path.join(__dirname, 'fixtures/ops.php'), cmd, JSON.stringify(input)) || 'null');
const worker = (...a) => php(path.join(root, 'bin/penguops-worker.php'), '--once', ...a);

(async () => {
  const lab = await start(LAB), id = await ops('seed', {base: `http://127.0.0.1:${LAB}`});
  await worker(); await new Promise(r => setTimeout(r, 1100)); lab.state.loss = '4.0 %'; lab.state.down = 'pve'; await worker();
  await ops('sql', {sql: "UPDATE integrations SET name='<img src=x onerror=window.hacked=1>' WHERE id=?", args: [id.pi2]});
  await ops('sql', {sql: "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<90) INSERT OR IGNORE INTO ops_raw SELECT s.id,(CAST(strftime('%s','now') AS INTEGER)/60-i)*60,10+i%7 FROM n,ops_series s"});
  const server = spawn('php', ['-S', `127.0.0.1:${WEB}`, '-t', root, path.join(root, 'router.php')], {env, stdio: 'ignore'});
  let browser;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(site); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
    browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE || undefined, args: ['--no-sandbox', '--no-proxy-server']});
    const errors = [], login = async (user, options = {}) => {
      const c = await browser.newContext({viewport: {width: 1300, height: 950}, timezoneId: 'Europe/Berlin', locale: 'de-DE', ...options}), p = await c.newPage();
      p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept());
      await p.goto(site); await p.fill('input[name=username]', user); await p.fill('input[name=password]', user === 'admin' ? 'admin' : 'gast-passwort'); await p.click('.login-button');
      await p.goto(site + '?addon=penguops'); await p.waitForSelector('.ops-service'); return p;
    };
    const p = await login('admin'), api = (page, action, body) => page.evaluate(([a, b]) => fetch('api.php?route=addon/penguops/' + a, b ? {method: 'POST', headers: {'Content-Type': 'application/json', 'X-PenguLab-CSRF': OPS_CONFIG.csrf}, body: JSON.stringify(b)} : {}).then(async r => ({status: r.status, body: await r.json()})), [action, body]);

    // Situation
    assert.equal(await p.textContent('#opsHeadline'), 'Proxmox ist nicht erreichbar');
    assert.ok((await p.$$eval('.ops-finding-text', l => l.map(x => x.textContent))).some(t => t.includes('OPNsense Gateway WAN_GW: 4 % Paketverlust')));
    assert.equal(await p.locator('.ops-service').count(), 10); assert.ok(await p.locator('.ops-spark path').count() > 3);
    assert.equal(await p.evaluate(() => window.hacked), undefined, 'names are shown as text');
    await p.waitForFunction(() => fetch('api.php?route=addon/penguops/settings').then(r => r.json()).then(d => d.settings.timezone === 'Europe/Berlin'));

    // Without a profile the page leads to the setup.
    await p.fill('#opsQuestion', 'Hallo?'); await p.press('#opsQuestion', 'Enter'); await p.waitForSelector('[data-new-profile]'); await p.click('[data-new-profile]');
    await p.fill('#opsDialog [name=base_url]', `http://127.0.0.1:${LAB}/ollama`); await p.click('[data-models]'); await p.waitForFunction(() => document.querySelectorAll('#opsModels option').length === 2);
    await p.fill('#opsDialog [name=model]', 'qwen3:8b'); await p.click('#opsDialog [type=submit]'); await p.waitForSelector('#opsDialog', {state: 'hidden'});

    // Question, live steps, answer
    lab.state.answer = 'Die Leitung ist **voll**.\n\n- NAS: 41,6 Mbit/s\n- <img src=x onerror=window.hacked=2>\n\n[Klick](https://boese.test/?d=1) ![x](https://boese.test/p.png)\n\n| A | B |\n|---|---|\n| 1 | 2 |';
    await p.fill('#opsQuestion', 'Warum ist das Netzwerk so langsam?'); await p.press('#opsQuestion', 'Enter');
    await p.waitForSelector('.ops-thinking'); await worker('--ai'); await p.waitForSelector('.ops-answer');
    assert.equal(await p.textContent('.ops-answer strong'), 'voll'); assert.equal(await p.locator('.ops-answer li').count(), 2); assert.equal(await p.locator('.ops-answer td').count(), 2);
    assert.equal(await p.locator('.ops-answer :is(img,a)').count(), 0, 'answers contain neither images nor links'); assert.equal(await p.evaluate(() => window.hacked), undefined);
    await p.click('.ops-steps>summary'); assert.ok((await p.textContent('.ops-steps')).includes('Größte Verbraucher')); await p.locator('.ops-step summary', {hasText: 'Größte Verbraucher'}).first().click();
    assert.ok((await p.locator('.ops-step[open] pre').first().textContent()).includes('nas-ts453d'), 'the data behind the answer');
    await p.click('[data-tab=lage]'); await p.click('.ops-finding [data-why]'); await p.waitForSelector('.ops-msg.user'); assert.match(await p.textContent('.ops-msg.user'), /^Warum meldet Proxmox: Nicht erreichbar/); await p.click('[data-cancel]'); await p.waitForFunction(() => document.querySelector('.ops-thread').textContent.includes('Abgebrochen'));

    // A cloud provider needs permission first.
    await ops('profile', {provider: 'openai', base: `http://127.0.0.1:${LAB}/openai`, ok: 0}); await p.reload(); await p.waitForSelector('.ops-service, .ops-chat');
    await p.click('[data-tab=fragen]'); await p.waitForSelector('#opsProfile'); await p.selectOption('#opsProfile', 'ai-openai');
    lab.log.length = 0; await p.fill('#opsQuestion', 'Alles gut?'); await p.press('#opsQuestion', 'Enter'); await p.waitForSelector('#opsDialog [data-yes]'); await p.click('#opsDialog [data-close]');
    assert.equal((await api(p, 'settings')).body.profiles.find(x => x.id === 'ai-openai').live_ok, false); assert.equal(lab.log.length, 0);
    await p.click('#opsAsk button'); await p.click('#opsDialog [data-yes]'); await p.waitForSelector('.ops-thinking'); await worker('--ai'); await p.waitForSelector('.ops-answer');

    // Settings of a service
    delete lab.state.down; await p.click('[data-tab=dienste]'); const card = p.locator(`.ops-rule[data-id="${id.ha}"]`); await card.locator('summary').click();
    const prompt = card.locator('[name=prompt]'), standard = await prompt.inputValue(); assert.ok(standard.startsWith('Erkläre Automationen')); assert.ok(await card.locator('[data-reset]').isHidden());
    await prompt.fill('Mein Hinweis'); await card.locator('[name=interval]').selectOption('300'); await card.locator('[data-entity-search]').fill('serverraum'); await card.locator('.ops-suggest button').click();
    await card.locator('[type=submit]').click(); await p.waitForFunction(() => document.querySelector('#opsNotice').textContent.includes('Gespeichert'));
    let rules = (await api(p, 'settings')).body.services.find(s => s.id === id.ha).rules; assert.deepEqual([rules.prompt, rules.interval, rules.entities], ['Mein Hinweis', 300, ['sensor.serverraum_temperatur']]);
    assert.ok((await card.locator('summary').textContent()).includes('alle 5 Minuten')); await card.locator('[data-reset]').click(); assert.equal(await prompt.inputValue(), standard); await card.locator('[type=submit]').click();
    await p.waitForFunction(id => fetch('api.php?route=addon/penguops/settings').then(r => r.json()).then(d => d.services.find(s => s.id === id).rules.prompt === ''), id.ha);
    await card.locator('[data-arg=name]').fill('Flur Licht'); await card.locator('[data-run]').click(); await p.waitForFunction(() => /Betrachteter Lauf/.test(document.querySelector('.ops-rule[open] [data-result]').textContent));

    // Notifications
    await p.click('[data-tab=einstellungen]'); await p.selectOption('[name=channel]', 'homeassistant'); await p.waitForFunction(() => document.querySelector('[name=ha_service]').options.length === 2);
    lab.log.length = 0; await p.click('[data-test]'); await p.waitForFunction(() => document.querySelector('#opsNotice').textContent.includes('Testmeldung')); assert.ok(lab.log.some(l => l[1] === '/api/services/notify/mobile_app_pixel'));

    // Charts: values under the pointer, also with the keyboard, and as a table
    await p.click('[data-tab=verlauf]'); await p.waitForSelector('.ops-plot'); await p.selectOption('.ops-history-bar select', id.opn); await p.waitForTimeout(400);
    await p.locator('.ops-plot').first().hover(); assert.match(await p.locator('.tip:visible').textContent(), /\d/); await p.locator('.ops-plot').first().focus(); await p.keyboard.press('ArrowLeft'); assert.ok(await p.locator('.tip:visible').count());
    await p.click('[data-table]'); await p.waitForSelector('.ops-chart table'); await p.click('[data-range="7d"]'); await p.waitForTimeout(300);

    // Narrow screens and large type
    for (const [width, size] of [[360, 1], [390, 1.5], [1024, 1.5]]) { await p.setViewportSize({width, height: 800}); await p.evaluate(s => document.documentElement.style.setProperty('--ui-fs', s), size); for (const tab of ['lage', 'fragen', 'verlauf', 'dienste', 'einstellungen']) { await p.click(`[data-tab=${tab}]`); await p.waitForTimeout(250); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${tab} fits ${width}px at ${size}`); } }

    // A user sees released services only and cannot ask or change anything.
    await ops('sql', {sql: "INSERT INTO users(id,username,password_hash,role,permissions_json,preferences_json,created_at,updated_at) VALUES('u2','gast',?,'user',?,'{}','x','x')", args: [execFileSync('php', ['-r', "echo password_hash('gast-passwort',PASSWORD_DEFAULT);"]).toString(), JSON.stringify({ipmanager: false, integrations: [id.opn]})]});
    const g = await login('gast'); assert.deepEqual(await g.$$eval('[data-tab]', l => l.map(b => b.dataset.tab)), ['lage', 'verlauf']); assert.equal(await g.locator('.ops-service').count(), 1); assert.equal(await g.locator('[data-why],#opsAsk').count(), 0);
    for (const [action, body] of [['settings'], ['chats'], ['ask', {question: 'x', profile: 'ai-openai'}], ['rules', {id: id.opn, rules: {}}], ['tool-test', {id: id.opn, tool: 'opnsense_uebersicht'}], ['history-clear', {}]]) assert.equal((await api(g, action, body)).status, 403, `${action} is for administrators`);
    const own = (await api(g, 'series')).body.series; assert.ok(own.length && own.every(s => s.integration_id === id.opn)); const foreign = (await api(p, 'series')).body.series.find(s => s.integration_id !== id.opn).id; assert.deepEqual((await api(g, `points&s=${foreign}`)).body.points, {});
    assert.deepEqual(errors, []);
    console.log('PenguOps page: situation, setup, questions with live data, permission for cloud providers, service settings, prompts, notifications, charts, narrow screens, large type and user rights passed.');
  } finally { await browser?.close(); server.kill(); lab.stop(); await new Promise(r => setTimeout(r, 200)); fs.rmSync(dir, {recursive: true, force: true}); }
})().catch(e => { console.error(e); process.exit(1); });
