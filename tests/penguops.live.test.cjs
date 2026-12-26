'use strict';
/* PenguOps against a stand-in homelab: collecting, live tools, AI conversations
 * with every provider format, notifications. No real service is contacted. */
const assert = require('assert'), {execFileSync, spawn} = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const {start} = require('./fixtures/homelab.cjs');
const root = path.join(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-live-')), PORT = 9931, base = `http://127.0.0.1:${PORT}`;
const env = {...process.env, PENGULAB_DATA_DIR: dir, TZ: 'UTC', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1'};
const run = (args, extra = {}) => new Promise((ok, fail) => { const c = spawn('php', args, {env: {...env, ...extra}}); let out = '', err = ''; c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d); c.on('close', code => code ? fail(Error(`php ${args[1] || args[0]}: ${err || out}`)) : ok(out + (args[0].includes('worker') ? err : ''))); });
const ops = async (cmd, input = {}) => JSON.parse(await run([path.join(__dirname, 'fixtures/ops.php'), cmd, JSON.stringify(input)]) || 'null');
// Dashboard and collector share fresh readings; tests want a new one every time.
const collect = async () => { await ops('sql', {sql: 'DELETE FROM integration_widget_cache'}); fs.rmSync(path.join(dir, 'locks'), {recursive: true, force: true}); await new Promise(r => setTimeout(r, 1000 - Date.now() % 1000 + 5)); assert.equal(await run([path.join(root, 'bin/penguops-worker.php'), '--once']), '', 'collector reports no errors'); };
const think = async () => assert.equal(await run([path.join(root, 'bin/penguops-worker.php'), '--ai', '--once']), '', 'AI worker reports no errors');
const sql = (q, args = []) => ops('sql', {sql: q, args});

(async () => {
  const lab = await start(PORT), {state, log} = lab;
  try {
    const id = await ops('seed', {base});

    // --- Collecting -------------------------------------------------------------------
    await ops('rules', {id: id.ha, rules: {entities: ['sensor.pv', 'sensor.aquarium_ph', 'light.weg']}});
    await collect();
    let report = await ops('report'), by = Object.fromEntries(report.services.map(s => [s.name, s]));
    assert.equal(report.total, 10); assert.equal(report.assessed, 10);
    assert.deepEqual(report.services.filter(s => s.status === 'offline'), []);
    assert.deepEqual(by['Home Assistant'].issues.map(i => i.key).sort(), ['entity-read:light.weg', 'entity:sensor.aquarium_ph']);
    assert.ok(by['Home Assistant'].values.some(v => v.label === 'PV-Gesamt' && v.value === 0.424), 'selected entity becomes a metric');
    assert.deepEqual(by['Backup Server'].issues.map(i => i.message), ['Letztes Backup von vm/110 ist fehlgeschlagen']);
    assert.deepEqual(by.Zabbix.issues.map(i => i.message), ['nas-ts453d: Disk 2: SMART status is not good'], 'only severe Zabbix problems count');
    assert.ok(!by.OPNsense.values.some(v => v.label.startsWith('Download')), 'a counter needs two readings');
    await new Promise(r => setTimeout(r, 1100));
    Object.assign(state, {loss: '4.0 %', pihole: 'off', adguard: 'off', backup: 'ok', down: 'pve', env2: 'down'});
    await collect();
    report = await ops('report'); by = Object.fromEntries(report.services.map(s => [s.name, s]));
    const rate = by.OPNsense.values.find(v => v.label === 'Download WAN');
    assert.ok(rate.value > 9 && rate.value < 17, `rate from counter: ${rate.value} Mbit/s`);
    assert.equal(by.OPNsense.issues[0].message, 'Gateway WAN_GW: 4 % Paketverlust');
    assert.equal(by.PiHole01.status, 'warning'); assert.equal(by.AdGuard.status, 'warning');
    assert.deepEqual(by['Backup Server'].issues, [], 'a later successful backup settles the finding');
    assert.equal(by.Portainer.issues[0].message, 'Umgebung server02 ist offline');
    assert.equal(by.Proxmox.status, 'offline');
    assert.equal(report.headline, '2 Dienste sind gestört'); delete state.env2;
    await ops('rules', {id: id.docker, rules: {depends_on: id.pve}}); state.down = 'pve,docker';
    await collect(); report = await ops('report');
    assert.equal(report.services.find(s => s.name === 'Docker').caused_by, 'Proxmox');
    assert.equal(report.headline, 'Proxmox ist gestört, ein weiterer Dienst hängt daran');
    for (const k of Object.keys(state)) delete state[k];
    await collect();
    assert.equal((await ops('report')).critical, 0);

    // Interval: a normal run asks only for what is due.
    await ops('rules', {id: id.opn, rules: {interval: 3600}});
    await sql('UPDATE ops_snapshots SET observed_at=observed_at-90');
    log.length = 0;
    await run(['-r', `$ctx=require '${root}/bootstrap.php';unset($ctx['auth']);PenguLab\\OpsCollector::run($ctx);`]);
    const asked = new Set(log.map(l => l[0]));
    assert.ok(asked.has('pve') && !asked.has('opn'), 'hourly service is not due after 90 seconds');
    await ops('rules', {id: id.opn, rules: {interval: 60}});

    // --- Tools ------------------------------------------------------------------------
    const call = (tool, args) => ops('call', {tool, args});
    let r = await call('homeassistant_automation_warum', {name: 'Warum wurde die Automation Flur Licht ausgeführt?'});
    assert.ok(r.ok, r.text);
    for (const part of ['Automation: Flur Licht bei Bewegung', 'binary_sensor.flur_bewegung, Kennung: 0, vorher: off', 'nachher: on', 'erfüllt: ja', 'light.turn_on', 'vollständig ausgeführt']) assert.ok(r.text.includes(part), `trace names: ${part}\n${r.text}`);
    assert.ok(!log.some(l => l[1] === 'UNMASKED'), 'client frames are masked');
    state.haadmin = 'no'; r = await call('homeassistant_automation_warum', {name: 'Flur Licht'}); delete state.haadmin;
    assert.ok(r.ok && r.text.includes('Administratorrechten') && r.text.includes('triggered by state of binary_sensor.flur_bewegung'), 'without admin rights the logbook answers');
    r = await call('homeassistant_ursache', {name: 'Gäste Decke'});
    assert.ok(r.text.includes('Benutzer Anna') && r.text.includes('switch.turn_off'), 'person behind an action');
    r = await call('homeassistant_ursache', {name: 'Warum ist das Licht im Flur angegangen?'});
    assert.ok(r.text.includes('Flur Decke (light.flur)') && r.text.includes('Betrachteter Lauf'), 'light leads to its automation');
    r = await call('homeassistant_fehlerprotokoll'); assert.ok(r.text.includes('password=[entfernt]') && !r.text.includes('supergeheim'), 'secrets in logs');
    r = await call('opnsense_top_verbraucher'); assert.ok(r.text.includes('192.168.1.20 „nas-ts453d“: ↓ 1,1 Mbit/s, ↑ 41,6 Mbit/s'));
    r = await call('opnsense_durchsatz'); assert.match(r.text, /WAN \(wan\): ↓ 1[23],\d Mbit\/s, ↑ 4[345],\d Mbit\/s/);
    r = await call('opnsense_firewall_blockiert', {ip: '192.168.1.55'}); assert.ok(r.text.includes('14× 192.168.1.55 „wohnzimmer-tv“ → 8.8.8.8:53'));
    log.length = 0; r = await call('pihole_suche', {domain: 'ads', dienst: 'PiHole02'});
    assert.ok(r.text.includes('GRAVITY')); assert.equal(r.service, 'PiHole02');
    assert.deepEqual(log.filter(l => l[1] === '/api/auth').map(l => l[3]), ['POST', 'DELETE'], 'the Pi-hole session is closed again');
    r = await call('pihole_uebersicht'); assert.equal(r.service, 'PiHole01, PiHole02');
    r = await call('proxmox_gast', {name: 'nextcloud'}); assert.ok(r.text.includes('qemu/110 nextcloud') && r.text.includes('job errors'));
    r = await call('zabbix_probleme'); assert.ok(r.text.includes('[Hoch] nas-ts453d: Disk 2') && r.text.includes('Offen: 2'), r.text);
    r = await call('zabbix_ereignisse', {stunden: 5}); assert.ok(r.text.includes('High CPU utilization (behoben)'));
    r = await call('zabbix_host_werte', {host: 'nas'}); assert.ok(r.text.includes('[55] CPU utilization: 12.5 %'));
    r = await call('zabbix_verlauf', {itemid: '55'}); assert.ok(r.text.includes('Aktuell: 59'));
    r = await call('portainer_details', {name: 'server01 paperless'}); assert.ok(r.ok, r.text);
    r = await call('docker_details', {name: 'paperless'}); assert.ok(r.text.includes('Neustarts: 41') && !r.text.includes('nie-zeigen'));
    r = await call('docker_protokoll', {name: 'paperless'}); assert.ok(!r.ok, 'logs need a release');
    await ops('rules', {id: id.docker, rules: {ai_logs: true}});
    r = await call('docker_protokoll', {name: 'paperless'}); assert.ok(r.ok && r.text.includes('Fehler: Speicher erschöpft') && !r.text.includes('supergeheim') && !r.text.includes('\x1b'), r.text);
    r = await call('homeassistant_verlauf', {}); assert.ok(!r.ok && r.text.includes('entity_id'), 'missing argument');
    await ops('rules', {id: id.pve, rules: {ai: false}});
    r = await call('proxmox_uebersicht'); assert.ok(!r.ok, 'service not released for the AI'); assert.ok(!(await call('lage')).text.includes('Proxmox'));
    await ops('rules', {id: id.pve, rules: {ai: true}});
    const catalog = await ops('catalog');
    for (const t of catalog) { assert.match(t.name, /^[a-z0-9_]{1,64}$/); assert.equal(t.schema.type, 'object'); assert.ok(!Array.isArray(t.schema.properties), `${t.name}: properties must be an object`); }
    assert.ok(catalog.find(t => t.name === 'pihole_suche').schema.properties.dienst, 'two of a kind: the model can choose');
    assert.equal((await ops('route', {question: 'Warum ist das Netzwerk so langsam?'}))[0], 'OPNsense');
    assert.equal((await ops('route', {question: 'Warum ist in HomeAssistant die Automation ausgeführt worden?'}))[0], 'Home Assistant');
    assert.equal((await ops('route', {question: 'Sind alle Backups gelaufen?'}))[0], 'Backup Server');

    // --- Conversations: every provider format ------------------------------------------
    const question = 'Warum ist in Home Assistant die Automation Flur Licht ausgeführt worden?';
    const ai = async (provider, text = question, more = {}) => {
      const profile = await ops('profile', {provider, base: `${base}/${{ollama: 'ollama', anthropic: 'anthropic'}[provider] || 'openai'}`, ...more.profile});
      const asked = await ops('ask', {question: text, profile, chat: more.chat, scope: more.scope});
      await think();
      const chat = await ops('chat', {id: asked.chat});
      return {chat, last: chat.messages.at(-1)};
    };
    const requests = svc => log.filter(l => l[0] === svc && l[1] !== '/api/tags').map(l => JSON.parse(l[2]));
    state.want = 'homeassistant_logbuch,opnsense_uebersicht'; state.args = '{"stunden":3}';
    for (const provider of ['ollama', 'openai', 'anthropic', 'gemini', 'ionos', 'xai']) {
      log.length = 0;
      const {last} = await ai(provider), sent = requests({ollama: 'ollama', anthropic: 'anthropic'}[provider] || 'openai');
      assert.equal(last.status, 'done', `${provider}: ${last.content}`);
      assert.ok(last.content.startsWith('Auslöser war **Flur Bewegung**'), `${provider}: thoughts are removed`);
      assert.deepEqual(last.steps.map(s => s.tool), ['homeassistant_automation_warum', 'homeassistant_logbuch', 'opnsense_uebersicht'], `${provider}: prefetch, then the model's own questions`);
      assert.equal(sent.length, 2); assert.deepEqual([last.usage.in, last.usage.out, last.usage.rounds], [1800, 160, 2]);
      const all = JSON.stringify(sent);
      for (const secret of ['ha-token', 'key-geheim', 'GEHEIM', 'x@pve', `127.0.0.1:${PORT}`]) assert.ok(!all.includes(secret), `${provider}: ${secret} is not sent`);
      assert.ok(all.includes('Betrachteter Lauf') && all.includes('Aktuelle Lage'));
      const tail = sent[1].messages;
      if (provider === 'anthropic') {
        assert.ok(sent[1].system.includes('PenguOps')); assert.equal(tail[1].content[1].type, 'tool_use'); assert.equal(typeof tail[1].content[1].input, 'object');
        assert.deepEqual(tail[2].content.map(c => c.tool_use_id), ['tu0', 'tu1']); assert.ok(sent[0].tools[0].input_schema);
      } else if (provider === 'ollama') {
        assert.equal(tail.at(-1).tool_name, 'opnsense_uebersicht'); assert.ok(!Array.isArray(tail[2].tool_calls[0].function.arguments)); assert.ok(sent[1].options.num_ctx >= 8192);
      } else {
        assert.deepEqual(tail.filter(m => m.role === 'tool').map(m => m.tool_call_id), ['c0', 'c1']);
        const echo = tail.find(m => m.tool_calls); assert.deepEqual(Object.keys(echo).sort(), ['content', 'role', 'tool_calls']); assert.ok(echo.tool_calls[0].extra_content, 'signatures survive');
        assert.equal(provider === 'openai' ? sent[0].max_completion_tokens : sent[0].max_tokens, 1024);
      }
    }
    // Calls without arguments must stay objects, not become lists.
    state.noargs = '1'; log.length = 0; await ai('anthropic');
    assert.ok(log.filter(l => l[0] === 'anthropic').at(-1)[2].includes('"input":{}')); log.length = 0; await ai('openai');
    assert.ok(log.filter(l => l[0] === 'openai').at(-1)[2].includes('"arguments":"{}"')); delete state.noargs;

    // Models without tool support answer from the prefetched data.
    state.ai = 'notools'; log.length = 0;
    let {last} = await ai('ollama', 'Warum ist das Netzwerk so langsam?');
    assert.equal(last.status, 'done'); assert.deepEqual(last.steps.filter(s => s.tool).map(s => s.tool).slice(0, 5), ['was_hat_sich_geaendert', 'antwortzeiten', 'opnsense_uebersicht', 'opnsense_durchsatz', 'opnsense_top_verbraucher']);
    const plain = requests('ollama').at(-1); assert.ok(!plain.tools && plain.messages.at(-1).content.includes('nas-ts453d'));
    // A model that never stops asking is brought to an answer.
    state.ai = 'loop'; await ops('settings', {max_rounds: 3}); log.length = 0; ({last} = await ai('openai'));
    assert.equal(last.status, 'done', last.content); assert.equal(requests('openai').length, 4); assert.equal(requests('openai').at(-1).tool_choice, 'none');
    await ops('settings', {max_rounds: 6});
    state.ai = '401'; ({last} = await ai('openai')); assert.equal(last.status, 'failed'); assert.ok(last.content.includes('401') && !last.content.includes('sk-abc'), last.content);
    delete state.ai;

    // Follow-up questions carry the conversation, failed ones are left out.
    let first = await ai('openai'); log.length = 0;
    let next = await ai('openai', 'Und wer war das gestern?', {chat: first.chat.id});
    assert.equal(next.chat.messages.length, 4); assert.deepEqual(requests('openai')[0].messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
    // Consent, scope, own prompt and knowledge.
    await assert.rejects(ai('openai', question, {profile: {ok: 0}}), /Freigabe/);
    await ops('rules', {id: id.ha, rules: {prompt: 'EIGENER HINWEIS'}}); await ops('settings', {knowledge: 'Der NAS steht im Keller', timezone: 'Europe/Berlin'}); log.length = 0;
    await ai('openai', 'Was ist los?', {scope: [id.ha]});
    let sys = requests('openai')[0]; assert.ok(sys.messages[0].content.includes('EIGENER HINWEIS') && sys.messages[0].content.includes('Der NAS steht im Keller') && sys.messages[0].content.includes('Europe/Berlin'));
    assert.ok(!sys.messages[0].content.includes('OPNsense') && !sys.tools.some(t => t.function.name.startsWith('opnsense')), 'scope limits data and tools');
    // Cancelling while the model is thinking.
    state.ai = 'slow'; const profile = await ops('profile', {provider: 'ollama', base: `${base}/ollama`}), slow = await ops('ask', {question: 'Dauert das?', profile});
    const t = Date.now(), working = think(); await new Promise(r => setTimeout(r, 2500));
    await sql("UPDATE ops_messages SET status='cancelled' WHERE chat_id=?", [slow.chat]); await working;
    assert.ok(Date.now() - t < 6500, 'cancelling ends the request'); assert.equal((await ops('chat', {id: slow.chat})).messages.at(-1).status, 'cancelled'); delete state.ai;

    // --- Notifications ------------------------------------------------------------------
    const sent = () => log.filter(l => l[1].startsWith('/api/services/notify/') || l[0] === 'ntfy').map(l => ({path: l[1], ...JSON.parse(l[2])}));
    await ops('settings', {notify: {channel: 'homeassistant', ha_integration: id.ha, ha_service: 'mobile_app_pixel', delay: 60, min_severity: 'critical'}});
    await ops('rules', {id: id.ha, rules: {entities: []}}); state.down = 'pve,docker'; await collect(); log.length = 0;
    await collect(); assert.equal(sent().length, 0, 'waits for the delay');
    await sql('UPDATE ops_incidents SET first_seen=first_seen-120 WHERE resolved_at IS NULL'); await collect();
    assert.equal(sent().length, 1); assert.equal(sent()[0].path, '/api/services/notify/mobile_app_pixel'); assert.equal(sent()[0].title, 'PenguOps: Störung');
    assert.match(sent()[0].message, /^Proxmox: Nicht erreichbar/); assert.ok(!sent()[0].message.includes('Docker'), 'consequences stay silent');
    await collect(); assert.equal(sent().length, 1, 'no repetition');
    delete state.down; await collect(); await collect();
    assert.deepEqual(sent().map(m => m.title), ['PenguOps: Störung', 'PenguOps: Wieder in Ordnung']);
    state.down = 'pve'; await collect(); await sql('UPDATE ops_incidents SET first_seen=first_seen-120 WHERE resolved_at IS NULL'); await collect();
    assert.equal(sent().length, 2, 'something that comes and goes does not report every time');
    await ops('rules', {id: id.pve, rules: {notify: false}}); await sql('UPDATE ops_incidents SET notified_at=notified_at-7200'); await collect(); assert.equal(sent().length, 2, 'switched off per service');
    await ops('rules', {id: id.pve, rules: {notify: true}});
    const hm = d => new Date(Date.now() + d * 60000).toLocaleTimeString('de-DE', {timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit'});
    await ops('settings', {notify: {quiet_from: hm(-5), quiet_to: hm(60), quiet_critical: false}}); await collect(); assert.equal(sent().length, 2, 'quiet hours');
    await ops('settings', {notify: {quiet_from: '', quiet_to: '', channel: 'ntfy', ntfy_url: `${base}/ntfy/mein-thema`, ntfy_token: 'tk_geheim'}}); await collect();
    assert.equal(sent().length, 3); assert.equal(sent()[2].topic, 'mein-thema'); assert.equal(sent()[2].priority, 5);
    assert.ok(!JSON.stringify(await sql('SELECT * FROM ops_meta')).includes('tk_geheim'), 'token is stored encrypted');
    delete state.down; await collect();
    // Daily report, with and without AI.
    log.length = 0; await ops('settings', {notify: {report_time: hm(-1)}}); await collect(); assert.equal(sent().length, 0, 'a time that has passed starts tomorrow');
    await sql("DELETE FROM ops_meta WHERE key='report_day'"); await collect(); assert.equal(sent()[0].title, 'PenguOps: Tagesbericht'); await collect(); assert.equal(sent().length, 1);
    await ops('settings', {default_profile: await ops('profile', {provider: 'openai', base: `${base}/openai`}), notify: {report_ai: true}});
    await sql("DELETE FROM ops_meta WHERE key='report_day'"); await collect(); assert.equal(sent().length, 1, 'waits for the AI'); await think(); await collect();
    assert.equal(sent().length, 2); assert.ok(sent()[1].message.startsWith('Auslöser war Flur Bewegung') && sent()[1].message.includes('• Bedingung'), 'no markup on the phone');
    // A failing channel is reported in the settings and does not stop collecting.
    state.notify = 'down'; await ops('settings', {notify: {channel: 'homeassistant'}}); await sql("DELETE FROM ops_meta WHERE key='report_day'"); await ops('settings', {notify: {report_ai: false}}); await collect();
    assert.match((await sql("SELECT value FROM ops_meta WHERE key='notify_error'"))[0].value, /HTTP 500/);

    // --- History ------------------------------------------------------------------------
    const now = Math.floor(Date.now() / 1000), s = (await sql("SELECT id FROM ops_series WHERE key LIKE 'store.%'"))[0].id;
    await sql('DELETE FROM ops_raw'); await sql('DELETE FROM ops_quarter');
    await sql(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<959) INSERT INTO ops_quarter SELECT ?,(?/900-960+i)*900,70+i/96.0,70,90,15 FROM n`, [s, now]);
    const f = await ops('forecast', {series: s}); assert.ok(f.days >= 18 && f.days <= 21 && Math.abs(f.per_day - 1) < 0.05, JSON.stringify(f));
    await collect(); assert.ok((await ops('report')).services.find(x => x.name === 'Backup Server').issues.some(i => i.severity === 'info' && i.message.startsWith('Datastore backup ist in etwa')));
    const cpu = (await sql("SELECT id FROM ops_series WHERE key='gcpu.110'"))[0].id;
    await sql(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<700) INSERT INTO ops_quarter SELECT ?,(?/900-705+i)*900,10+i%3,8,20,15 FROM n`, [cpu, now]);
    await sql('DELETE FROM ops_raw'); await sql(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i<14) INSERT INTO ops_raw SELECT ?,(?/60-i)*60,75 FROM n`, [cpu, now]);
    assert.deepEqual(await ops('anomaly', {series: cpu, unit: '%'}), {value: 75, usual: 11});
    assert.ok((await call('was_hat_sich_geaendert', {stunden: 1})).text.includes('Proxmox: CPU nextcloud jetzt im Mittel 75 %, vorher 11 %'));
    const size = await ops('maintain', {now: now + 86400, limit: 200}); assert.ok(size.tables.ops_day > 0, 'days are condensed');
    const small = await ops('maintain', {now: now + 86400, limit: 0}); assert.ok(small.bytes < size.bytes / 10, 'the limit removes the oldest values');
    console.log('PenguOps live: collecting, intervals, rates, dependencies, live tools of 9 services, automation traces, 6 AI formats, fallback, cancel, notifications, reports, forecast and history limits passed.');
  } finally { lab.stop(); fs.rmSync(dir, {recursive: true, force: true}); }
})().catch(e => { console.error(e); process.exit(1); });
