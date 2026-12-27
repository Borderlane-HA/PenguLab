'use strict';
/* A small homelab for tests: Home Assistant with WebSocket, OPNsense, Proxmox,
 * PBS, Docker, Pi-hole and AdGuard Home plus stand-ins for the AI providers.
 * node tests/fixtures/homelab.cjs <port>   or   require(...).start(port)
 * GET /__set?key=value changes the state, GET /__log returns and empties the request log. */
const http = require('http'), crypto = require('crypto'), zlib = require('zlib');

// Put together at runtime: secret scanners would report a complete example key.
const FAKE_KEY = ['sk', 'abc'.repeat(8) + '0123456789'].join('-');

exports.start = (port, extra) => {
  const T0 = Date.now(), state = {}, log = [], sockets = new Set();
  const iso = ago => new Date(Date.now() - ago * 1000).toISOString().replace('Z', '+00:00');
  const now = () => Math.floor(Date.now() / 1000);
  const wave = (base, amp, period = 600) => +(base + amp * Math.sin(Date.now() / 1000 / period * 6.28)).toFixed(2);
  const json = (res, value, code = 200) => { res.writeHead(code, {'Content-Type': 'application/json'}); res.end(JSON.stringify(value)); };

  // ---- Home Assistant ----
  const ANNA = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const states = () => [
    ['automation.flur_licht_bei_bewegung', 'on', {friendly_name: 'Flur Licht bei Bewegung', id: '1700000000001', last_triggered: iso(420), mode: 'restart'}, 86400],
    ['automation.garage_zu_bei_nacht', 'on', {friendly_name: 'Garage zu bei Nacht', id: '1700000000002', last_triggered: iso(40000)}, 86400],
    ['automation.nur_yaml', 'off', {friendly_name: 'Nur YAML', last_triggered: null}, 86400],
    ['light.flur', state.flur || 'on', {friendly_name: 'Flur Decke'}, 420],
    ['light.wohnzimmer', 'off', {friendly_name: 'Wohnzimmer Stehlampe', entity_picture: '/api/x?token=GEHEIM123456'}, 5000],
    ['binary_sensor.flur_bewegung', 'on', {friendly_name: 'Flur Bewegung', device_class: 'motion'}, 420],
    ['sensor.pv', '0.424', {friendly_name: 'PV-Gesamt', unit_of_measurement: 'kW'}, 60],
    ['sensor.serverraum_temperatur', '27.4', {friendly_name: 'Serverraum Temperatur', unit_of_measurement: '°C'}, 60],
    ['switch.guest', state.guest || 'off', {friendly_name: 'Gäste Decke'}, 7000],
    ['sensor.aquarium_ph', 'unavailable', {friendly_name: 'Aquarium pH'}, 9000],
    ['calendar.familie', 'on', {friendly_name: 'Familie'}, 9000],
    ['calendar.muell', 'off', {friendly_name: 'Müllabfuhr'}, 9000],
    ['weather.zuhause', 'partlycloudy', {friendly_name: 'Zuhause', temperature: 3.4, temperature_unit: '°C', humidity: 81, wind_speed: 14.4, wind_speed_unit: 'km/h', supported_features: 3}, 600],
    ['camera.einfahrt', 'idle', {friendly_name: 'Einfahrt'}, 600],
    ['person.anna', 'home', {friendly_name: 'Anna', user_id: ANNA}, 30000],
  ].map(([entity_id, s, attributes, ago]) => ({entity_id, state: s, attributes, last_changed: iso(ago), last_updated: iso(ago), context: {id: 'c', parent_id: null, user_id: null}}));
  const trace = () => ({
    run_id: 'run1', state: 'stopped', script_execution: 'finished', timestamp: {start: iso(420), finish: iso(419)}, domain: 'automation', item_id: '1700000000001', trigger: 'state of binary_sensor.flur_bewegung', last_step: 'action/0', error: null,
    context: {id: 'ctx1', parent_id: 'ctx0', user_id: null},
    trace: {
      'trigger/0': [{path: 'trigger/0', timestamp: iso(420), changed_variables: {trigger: {id: '0', idx: '0', platform: 'state', entity_id: 'binary_sensor.flur_bewegung', from_state: {state: 'off', last_changed: iso(1200)}, to_state: {state: 'on', last_changed: iso(420)}, description: 'state of binary_sensor.flur_bewegung'}}}],
      'condition/0': [{path: 'condition/0', timestamp: iso(420), result: {result: true, state: 32, wanted_state_below: 50}}],
      'action/0': [{path: 'action/0', timestamp: iso(420), result: {params: {domain: 'light', service: 'turn_on', service_data: {brightness_pct: 60}, target: {entity_id: ['light.flur']}}, running_script: false}}],
    },
    config: {id: '1700000000001', alias: 'Flur Licht bei Bewegung', triggers: [{trigger: 'state', entity_id: 'binary_sensor.flur_bewegung', to: 'on'}], conditions: [{condition: 'numeric_state', entity_id: 'sensor.flur_helligkeit', below: 50}], actions: [{action: 'light.turn_on', target: {entity_id: ['light.flur']}}], mode: 'restart'},
  });
  const logbook = entity => [
    {when: iso(7000), name: 'Gäste Decke', state: 'off', entity_id: 'switch.guest', context_user_id: ANNA, context_event_type: 'call_service', context_domain: 'switch', context_service: 'turn_off'},
    {when: iso(1200), name: 'Flur Bewegung', state: 'off', entity_id: 'binary_sensor.flur_bewegung'},
    {when: iso(420), name: 'Flur Bewegung', state: 'on', entity_id: 'binary_sensor.flur_bewegung'},
    {when: iso(420), name: 'Flur Licht bei Bewegung', message: 'triggered by state of binary_sensor.flur_bewegung', source: 'state of binary_sensor.flur_bewegung', domain: 'automation', entity_id: 'automation.flur_licht_bei_bewegung', context_id: 'ctx1'},
    {when: iso(419), name: 'Flur Decke', state: 'on', entity_id: 'light.flur', context_domain: 'automation', context_name: 'Flur Licht bei Bewegung', context_message: 'triggered by state of binary_sensor.flur_bewegung', context_source: 'state of binary_sensor.flur_bewegung', context_entity_id: 'automation.flur_licht_bei_bewegung', context_event_type: 'automation_triggered'},
  ].filter(e => !entity || e.entity_id === entity);
  const day = n => { const d = new Date(Date.now() + n * 864e5); return new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Berlin'}).format(d); };
  const calendars = {
    'calendar.familie': () => [
      {summary: 'Zahnarzt', start: {dateTime: day(1) + 'T09:30:00+01:00'}, end: {dateTime: day(1) + 'T10:15:00+01:00'}, location: 'Praxis am Markt'},
      {summary: 'Skifahren', start: {date: day(3)}, end: {date: day(5)}}, {summary: 'Schon vorbei', start: {dateTime: iso(7200)}, end: {dateTime: iso(3600)}},
      {summary: 'Videokonferenz', start: {dateTime: iso(-1800)}, end: {dateTime: iso(-5400)}}],
    'calendar.muell': () => [{summary: 'Restmüll', start: {date: day(0)}, end: {date: day(1)}}, {summary: 'Papier', start: {date: day(2)}, end: {date: day(3)}}],
  };
  /** A small picture that changes with every request. */
  const picture = () => {
    const w = 320, h = 180, shift = Date.now() / 100 % w, rows = Buffer.alloc((w * 3 + 1) * h), crc = zlib.crc32 || (() => 0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3, road = Math.abs(x - w / 2) < (y - 70) * .9 && y > 70, car = y > 110 && y < 140 && Math.abs(x - shift) < 26; rows[o] = car ? 200 : road ? 70 : y < 70 ? 90 + y : 50; rows[o + 1] = car ? 60 : road ? 72 : y < 70 ? 130 + y : 95; rows[o + 2] = car ? 50 : road ? 78 : y < 70 ? 180 : 60; }
    const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc(b) >>> 0); return Buffer.concat([n, b, c]); };
    const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  };
  const homeassistant = (req, res, path, q, body) => {
    if (req.headers.authorization !== 'Bearer ha-token') return json(res, {message: 'Unauthorized'}, 401);
    if (path === '/api/config') return json(res, {version: '2026.12.3', time_zone: 'Europe/Berlin'});
    if (path === '/api/states') return json(res, states());
    if (path.startsWith('/api/states/')) { const s = states().find(x => x.entity_id === path.split('/').pop()); return s ? json(res, s) : json(res, {message: 'Entity not found.'}, 404); }
    if (path.startsWith('/api/calendars/')) return calendars[path.split('/').pop()] ? json(res, calendars[path.split('/').pop()]()) : json(res, {}, 404);
    if (path === '/api/services/weather/get_forecasts') { const m = JSON.parse(body); return json(res, {changed_states: [], service_response: {[m.entity_id]: {forecast: Array.from({length: m.type === 'hourly' ? 24 : 6}, (_, i) => ({datetime: new Date(Date.now() + i * (m.type === 'hourly' ? 36e5 : 864e5)).toISOString(), condition: ['partlycloudy', 'rainy', 'snowy', 'sunny', 'cloudy', 'lightning-rainy'][i % 6], temperature: 4 - i % 5, ...(m.type === 'hourly' ? {} : {templow: -1 - i % 4}), precipitation_probability: i * 15 % 100}))}}}); }
    if (path === '/api/camera_proxy/camera.einfahrt') { if (state.camera === 'down') return json(res, {}, 500); res.writeHead(200, {'Content-Type': state.camera === 'html' ? 'image/jpeg' : 'image/png'}); return res.end(state.camera === 'html' ? '<script>alert(1)</script>' : picture()); }
    if (path === '/api/template') { res.writeHead(200, {'Content-Type': 'text/plain'}); return res.end(String(states().filter(s => s.state === 'unavailable').length)); }
    if (path.startsWith('/api/logbook')) return json(res, logbook(q.get('entity')));
    if (path.startsWith('/api/history/period')) return json(res, [Array.from({length: 60}, (_, i) => ({state: String(+(24 + i * 0.06).toFixed(2)), last_changed: iso((60 - i) * 900)}))]);
    if (path === '/api/services') return json(res, [{domain: 'light', services: {}}, {domain: 'notify', services: {persistent_notification: {name: 'x'}, send_message: {name: 'x'}, mobile_app_pixel: {name: 'Pixel'}, notify: {name: ''}}}]);
    if (path.startsWith('/api/services/notify/')) return state.notify === 'down' ? json(res, {}, 500) : json(res, []);
    json(res, {}, 404);
  };
  const frame = text => { const b = Buffer.from(text), n = b.length; const h = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x81, 127, 0, 0, 0, 0]), Buffer.from([n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255])]); return Buffer.concat([h, b]); };
  const upgrade = (req, socket) => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
    const send = v => socket.write(frame(JSON.stringify(v)));
    send({type: 'auth_required', ha_version: '2026.12.3'});
    let buf = Buffer.alloc(0);
    socket.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 6) {
        let len = buf[1] & 127, at = 2;
        if (!(buf[1] & 128)) { log.push(['ha', 'UNMASKED', '']); return socket.destroy(); }
        if (len === 126) { len = buf.readUInt16BE(2); at = 4; } else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); at = 10; }
        if (buf.length < at + 4 + len) return;
        const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + len)).map((b, i) => b ^ mask[i % 4]);
        const op = buf[0] & 15; buf = buf.subarray(at + 4 + len);
        if (op === 8) return socket.end();
        if (op !== 1) continue;
        const m = JSON.parse(data.toString()); log.push(['ha', 'ws:' + m.type, JSON.stringify({...m, access_token: undefined})]);
        if (m.type === 'auth') { send(m.access_token === 'ha-token' ? {type: 'auth_ok'} : {type: 'auth_invalid'}); socket.write(Buffer.from([0x89, 0])); continue; }
        if (state.haadmin === 'no') { send({id: m.id, type: 'result', success: false, error: {code: 'unauthorized', message: 'Unauthorized'}}); continue; }
        if (m.type === 'trace/list') { const t = trace(); delete t.trace; delete t.config; send({id: m.id, type: 'result', success: true, result: m.item_id === '1700000000001' ? [{...t, run_id: 'run0', timestamp: {start: iso(9000), finish: iso(8999)}}, t] : []}); }
        else if (m.type === 'trace/get') send({id: m.id, type: 'result', success: true, result: {...trace(), blueprint_inputs: 'x'.repeat(70000)}});
        else if (m.type === 'system_log/list') send({id: m.id, type: 'result', success: true, result: [{name: 'homeassistant.components.mqtt', message: ['Verbindung verloren, password=supergeheim'], level: 'ERROR', timestamp: now() - 600, count: 4}]});
        else send({id: m.id, type: 'result', success: false, error: {code: 'unknown_command', message: 'Unknown'}});
      }
    });
  };

  // ---- OPNsense ----
  const interfaces = () => { const t = (Date.now() - T0) / 1000; return {wan: {name: 'WAN', device: 'igc0', 'bytes received': 9e11 + t * 1.6e6, 'bytes transmitted': 2e11 + t * 5.6e6}, lan: {name: 'LAN', device: 'igc1', 'bytes received': 3e11 + t * 5.7e6, 'bytes transmitted': 8e11 + t * 1.5e6}}; };
  const opnsense = (req, res, path) => {
    if (req.headers.authorization !== 'Basic ' + Buffer.from('k:s').toString('base64')) return json(res, {}, 401);
    const loss = state.loss || '0.0 %';
    const table = {
      '/api/core/system/status': {status: 'OK'},
      '/api/diagnostics/system/system_information': {name: 'opnsense.lan', versions: ['OPNsense 26.7']},
      '/api/diagnostics/system/system_resources': {memory: {total: '8589934592', used: '2920577761'}},
      '/api/diagnostics/system/system_disk': {devices: [{device: '/dev/gpt/rootfs', mountpoint: '/', capacity: '21%', used_pct: 21}]},
      '/api/diagnostics/system/system_temperature': [{device: 'cpu0', temperature: String(wave(47, 3))}],
      '/api/diagnostics/firewall/pf_states': {current: '1240', limit: '805000'},
      '/api/core/service/search': {rows: [{name: 'unbound', description: 'Unbound DNS', running: 1}, {name: 'ntpd', description: 'Network Time Daemon', running: state.ntpd === 'off' ? 0 : 1}]},
      '/api/diagnostics/interface/get_interface_statistics': {statistics: {'[WAN] (igc0) / 1': {name: 'igc0', network: '<Link#1>', 'received-bytes': Math.round(interfaces().wan['bytes received']), 'sent-bytes': Math.round(interfaces().wan['bytes transmitted']), 'received-errors': 0, 'send-errors': 0, 'dropped-packets': 3, collisions: 0}}},
      '/api/diagnostics/interface/get_interface_names': {igc0: 'WAN', igc1: 'LAN'},
      '/api/routing/settings/search_gateway': {rows: [{name: 'WAN_GW', address: '100.64.0.1', status: loss === '0.0 %' ? 'Online' : 'Packetloss', delay: wave(loss === '0.0 %' ? 14 : 96, 3) + ' ms', stddev: '1.8 ms', loss, defaultgw: true}]},
      '/api/diagnostics/traffic/interface': {interfaces: interfaces(), time: Date.now() / 1000},
      '/api/diagnostics/interface/get_arp': [{ip: '192.168.1.20', mac: 'aa:bb:cc:00:11:22', hostname: 'nas-ts453d', manufacturer: 'QNAP', intf_description: 'LAN'}, {ip: '192.168.1.55', mac: 'aa:bb:cc:00:11:33', hostname: 'wohnzimmer-tv', manufacturer: 'LG', intf_description: 'LAN'}],
      '/api/diagnostics/firewall/log': [...Array(14)].map(() => ({interface: 'igc1', action: 'block', dir: 'in', src: '192.168.1.55', dst: '8.8.8.8', dstport: '53', protoname: 'udp', label: 'DNS nur über Pi-hole', __timestamp__: iso(30)})).concat([{interface: 'igc0', action: 'pass', src: '1.1.1.1', dst: '2.2.2.2', label: 'x'}]),
    };
    if (path === '/api/diagnostics/cpu_usage/stream') { res.writeHead(200, {'Content-Type': 'text/event-stream'}); return res.end(`data: {"total":${wave(12, 5)},"user":4,"nice":0,"sys":3,"intr":1,"idle":88}\n\n`); }
    if (path.startsWith('/api/diagnostics/traffic/top/')) return json(res, {lan: {status: 'ok', records: [{address: '192.168.1.20', rate_bits_in: 1.1e6, rate_bits_out: 41.6e6, rate_bits: 42.7e6, tags: ['local'], details: [{address: '203.0.113.9'}]}, {address: '192.168.1.55', rate_bits_in: 8.2e6, rate_bits_out: 0.2e6, rate_bits: 8.4e6, tags: ['local'], details: []}]}});
    table[path] ? json(res, table[path]) : json(res, {}, 404);
  };

  // ---- Proxmox VE and Backup Server ----
  const GB = 1073741824;
  const resources = () => [
    {id: 'node/pve1', type: 'node', node: 'pve1', status: 'online', cpu: wave(0.31, 0.08) , maxcpu: 8, mem: 41 * GB, maxmem: 64 * GB, uptime: 1814400},
    {id: 'node/pve2', type: 'node', node: 'pve2', status: state.pve2 || 'online', cpu: wave(0.12, 0.05), maxcpu: 8, mem: 18 * GB, maxmem: 32 * GB, uptime: 1814400},
    {id: 'qemu/100', type: 'qemu', vmid: 100, name: 'homeassistant', node: 'pve1', status: 'running', cpu: 0.06, maxcpu: 4, mem: 3 * GB, maxmem: 6 * GB, disk: 0, maxdisk: 64 * GB, uptime: 500000},
    {id: 'qemu/110', type: 'qemu', vmid: 110, name: 'nextcloud', node: 'pve1', status: 'running', cpu: wave(0.78, 0.12), maxcpu: 4, mem: 7.1 * GB, maxmem: 8 * GB, disk: 0, maxdisk: 200 * GB, uptime: 500000},
    {id: 'lxc/124', type: 'lxc', vmid: 124, name: 'csvmusic', node: 'pve2', status: 'stopped', cpu: 0, maxcpu: 2, mem: 0, maxmem: GB, uptime: 0},
    {id: 'storage/pve1/local-zfs', type: 'storage', storage: 'local-zfs', node: 'pve1', status: 'available', disk: Number(state.zfs || 71) / 100 * 930 * GB, maxdisk: 930 * GB},
  ];
  const proxmox = (req, res, path) => {
    if (!/^PVEAPIToken=.+=x$/.test(req.headers.authorization || '')) return json(res, {}, 401);
    if (path.endsWith('/version')) return json(res, {data: {version: '9.1', release: '9.1'}});
    if (path.endsWith('/cluster/resources')) return json(res, {data: resources()});
    if (path.endsWith('/cluster/tasks')) return json(res, {data: [{starttime: now() - 3000, endtime: now() - 2990, node: 'pve2', type: 'vzstop', id: '124', user: 'root@pam', status: 'OK'}, {starttime: now() - 30000, endtime: now() - 29000, node: 'pve1', type: 'vzdump', id: '110', user: 'root@pam', status: 'job errors'}]});
    if (/\/nodes\/[^/]+\/status$/.test(path)) return json(res, {data: {wait: 0.014, loadavg: ['2.41', '2.20', '2.02']}});
    if (path.endsWith('/rrddata')) return json(res, {data: Array.from({length: 40}, (_, i) => ({time: now() - (40 - i) * 1800, cpu: i > 30 ? 0.8 : 0.15, mem: 7 * GB, maxmem: 8 * GB}))});
    json(res, {}, 404);
  };
  const pbs = (req, res, path) => {
    if (path.endsWith('/version')) return json(res, {data: {version: '4.2', release: '1'}});
    if (path.endsWith('/datastore-usage')) return json(res, {data: [{store: 'backup', total: 4e12, used: Number(state.store || 62) / 100 * 4e12, avail: 1.5e12, 'estimated-full-date': now() + 86400 * 90}]});
    if (path.endsWith('/tasks')) { const rows = []; for (let i = 0; i < 30; i++) rows.push({worker_type: 'backup', worker_id: 'backup:vm/' + (100 + i % 5 * 10), starttime: now() - i * 7200 - 600, endtime: now() - i * 7200, status: 'OK'}); rows.unshift({worker_type: 'backup', worker_id: 'backup:vm/110', starttime: now() - 400, endtime: now() - 300, status: state.backup === 'ok' ? 'OK' : 'backup write data failed: No space left on device'}); return json(res, {data: rows, total: rows.length}); }
    json(res, {}, 404);
  };

  // ---- Docker, Pi-hole, AdGuard Home ----
  const docker = (req, res, path) => {
    const list = [{Id: 'c1'.padEnd(64, '0'), Names: ['/paperless'], State: state.paperless || 'running', Status: state.paperless ? 'Restarting (137) 5 seconds ago' : 'Up 3 days (healthy)', Image: 'paperless:latest'}, {Id: 'c2'.padEnd(64, '0'), Names: ['/watchtower'], State: 'exited', Status: 'Exited (0) 2 weeks ago', Image: 'watchtower'}];
    if (path === '/version') return json(res, {Version: '29.1', ApiVersion: '1.52'});
    if (path.endsWith('/info')) return json(res, {Containers: 2, ContainersRunning: 1, ContainersStopped: 1, NCPU: 8, MemTotal: 32 * GB});
    if (path.endsWith('/containers/json')) return json(res, list);
    if (path.endsWith('/images/json')) return json(res, []);
    if (path.endsWith('/logs')) { const lines = ['2026-12-26T10:00:00Z Starte', '2026-12-26T10:00:01Z \x1b[31mFehler\x1b[0m: Speicher erschöpft PASSWORD=supergeheim']; res.writeHead(200, {'Content-Type': 'application/vnd.docker.raw-stream'}); return res.end(Buffer.concat(lines.map(l => { const b = Buffer.from(l + '\n'), h = Buffer.alloc(8); h[0] = 1; h.writeUInt32BE(b.length, 4); return Buffer.concat([h, b]); }))); }
    if (/\/containers\/[^/]+\/json$/.test(path)) return json(res, {State: {Status: 'restarting', ExitCode: 137, OOMKilled: true, StartedAt: iso(20), FinishedAt: iso(5)}, RestartCount: 41, HostConfig: {RestartPolicy: {Name: 'always'}}, Config: {Image: 'paperless:latest', Env: ['PAPERLESS_SECRET_KEY=nie-zeigen']}});
    json(res, {}, 404);
  };
  let queries = 49600;
  const pihole = (req, res, path, q) => {
    if (path === '/api/auth') return req.method === 'DELETE' ? (res.writeHead(204), res.end()) : json(res, {session: {valid: true, sid: 'sid-1', csrf: 'y'}});
    if (req.headers['x-ftl-sid'] !== 'sid-1' && !path.startsWith('/api/stats/summary')) return json(res, {error: {key: 'unauthorized'}}, 401);
    if (path === '/api/stats/summary') { queries += 7; return json(res, {queries: {total: queries, blocked: 4500, percent_blocked: 9.1}, clients: {active: 11}}); }
    if (path === '/api/dns/blocking') return json(res, {blocking: state.pihole === 'off' ? 'disabled' : 'enabled'});
    if (path === '/api/stats/upstreams') return json(res, {upstreams: [{ip: 'cache', name: 'cache', count: 100}, {ip: '9.9.9.9', name: 'dns.quad9.net', port: 53, count: 8200, statistics: {response: 0.0184, variance: 0}}]});
    if (path === '/api/stats/top_clients') return json(res, {clients: [{ip: '192.168.1.55', name: 'wohnzimmer-tv', count: 9120}]});
    if (path === '/api/stats/top_domains') return json(res, {domains: [{domain: q.get('blocked') === 'true' ? 'ads.example.com' : 'example.org', count: 512}]});
    if (path === '/api/queries') return json(res, {queries: [{time: now() - 50, domain: 'ads.example.com', client: {ip: '192.168.1.55', name: 'wohnzimmer-tv'}, status: 'GRAVITY', reply: {time: 0.0002}}]});
    json(res, {messages: []});
  };
  const adguard = (req, res, path) => {
    if (path === '/control/stats') return json(res, {num_dns_queries: 40311, num_blocked_filtering: 1814, avg_processing_time: 0.0121, top_clients: [{'192.168.1.20': 900}], top_queried_domains: [{'example.org': 88}], top_blocked_domains: [{'tracker.example': 40}], top_upstreams_avg_time: [{'https://dns.quad9.net/dns-query': 0.0212}]});
    if (path === '/control/filtering/check_host') return json(res, {reason: 'FilteredBlackList', rules: [{text: '||tracker.example^', filter_list_id: 1}]});
    if (path === '/control/querylog') return json(res, {data: [{time: iso(60), question: {name: 'tracker.example'}, client: '192.168.1.20', client_info: {name: 'nas'}, reason: 'FilteredBlackList', elapsedMs: '0.08'}]});
    json(res, {running: true, protection_enabled: state.adguard !== 'off', version: 'v0.107'});
  };

  // ---- Zabbix and Portainer ----
  const zabbix = (req, res, body) => {
    const r = JSON.parse(body || '{}'), ok = result => json(res, {jsonrpc: '2.0', result, id: r.id}), fail = data => json(res, {jsonrpc: '2.0', error: {code: -32500, message: 'Application error.', data}, id: r.id});
    if (r.method === 'apiinfo.version') return req.headers.authorization ? fail('must be called without authorization header.') : ok('8.0.0');
    if (req.headers.authorization !== 'Bearer tok') return fail('Not authorized.');
    const problems = [{eventid: '900', objectid: '1', name: 'Free space is less than 20% on volume /data', severity: '2', clock: String(now() - 1500), acknowledged: '0', suppressed: '0'}, {eventid: '700', objectid: '2', name: 'Disk 2: SMART status is not good', severity: '4', clock: String(now() - 260000), acknowledged: '0', suppressed: '0'}];
    if (r.method === 'host.get') return ok([{hostid: '10', name: 'nas-ts453d', host: 'nas', status: '0', maintenance_status: '0', active_available: '1', interfaces: [{available: '1'}]}, {hostid: '11', name: 'mailgw', host: 'mailgw', status: '0', maintenance_status: '0', active_available: '0', interfaces: [{available: '1'}]}]);
    if (r.method === 'problem.get') return ok(r.params.countOutput ? '2' : problems);
    if (r.method === 'trigger.get') return ok([{triggerid: '1', hosts: [{hostid: '11', name: 'mailgw'}]}, {triggerid: '2', hosts: [{hostid: '10', name: 'nas-ts453d'}]}]);
    if (r.method === 'event.get') return ok([{eventid: '900', name: problems[0].name, clock: problems[0].clock, severity: '2', r_eventid: '0', hosts: [{name: 'mailgw'}]}, {eventid: '880', name: 'High CPU utilization', clock: String(now() - 9000), severity: '3', r_eventid: '881', hosts: [{name: 'nas-ts453d'}]}]);
    if (r.method === 'item.get') return ok([{itemid: '55', name: 'CPU utilization', lastvalue: '12.5', units: '%', lastclock: String(now() - 30), value_type: '0'}]);
    if (r.method === 'history.get') return ok(Array.from({length: 50}, (_, i) => ({clock: String(now() - (50 - i) * 60), value: String(10 + i)})));
    fail('unknown');
  };
  const portainer = (req, res, path) => {
    if (req.headers['x-api-key'] !== 'ptr') return json(res, {}, 401);
    if (path === '/api/status') return json(res, {Version: '2.33'});
    if (path === '/api/endpoints') return json(res, [{Id: 1, Name: 'server01', Status: 1, Type: 1, Snapshots: []}, {Id: 2, Name: 'server02', Status: state.env2 === 'down' ? 2 : 1, Type: 1, Snapshots: []}]);
    if (path === '/api/stacks') return json(res, []);
    const m = path.match(/^\/api\/endpoints\/(\d)\/docker(\/.*)$/); m ? docker(req, res, m[2]) : json(res, {}, 404);
  };

  // ---- AI providers: they ask for one tool, then answer with what came back ----
  const ai = (kind, res, body) => {
    const m = JSON.parse(body), tools = (m.tools || []).map(t => t.function?.name || t.name), text = JSON.stringify(m.messages) + JSON.stringify(m.system || '');
    const done = /"role":"tool"|tool_result/.test(text), want = state.want ? state.want.split(',') : ['homeassistant_automation_warum'];
    const answer = state.answer || 'Auslöser war **Flur Bewegung** um 12:03 Uhr.\n\n- Bedingung erfüllt: Helligkeit 32, Grenze 50\n- Geschaltet: `light.flur`';
    if (state.ai === '401') return json(res, {error: {message: 'invalid key ' + FAKE_KEY}}, 401);
    if (state.ai === 'notools' && tools.length) return json(res, {error: `model "${m.model}" does not support tools`}, 400);
    if (state.ai === 'slow') return void setTimeout(() => json(res, {message: {role: 'assistant', content: 'spät'}, done_reason: 'stop'}), 8000);
    const finish = kind === 'ollama' ? !tools.length : m.tool_choice === 'none' || m.tool_choice?.type === 'none';
    const call = tools.length && !finish && (!done || state.ai === 'loop');
    const args = state.args ? JSON.parse(state.args) : {name: 'Flur Licht bei Bewegung' + (state.ai === 'loop' ? log.length : '')};
    if (kind === 'ollama') return json(res, {model: m.model, message: call ? {role: 'assistant', content: '', tool_calls: want.map(name => ({function: {name, arguments: args}}))} : {role: 'assistant', content: '<think>grübel</think>' + answer}, done: true, done_reason: 'stop', prompt_eval_count: 900, eval_count: 80});
    if (kind === 'anthropic') return json(res, {role: 'assistant', content: call ? [{type: 'text', text: 'Ich sehe nach.'}, ...want.map((name, i) => ({type: 'tool_use', id: 'tu' + i, name, input: state.noargs ? {} : args}))] : [{type: 'text', text: answer}], stop_reason: call ? 'tool_use' : 'end_turn', usage: {input_tokens: 900, output_tokens: 80}});
    json(res, {choices: [{message: call ? {role: 'assistant', content: null, refusal: null, annotations: [], tool_calls: want.map((name, i) => ({id: 'c' + i, type: 'function', function: {name, arguments: state.noargs ? '' : JSON.stringify(args)}, extra_content: {google: {thought_signature: 'sig'}}}))} : {role: 'assistant', content: answer}, finish_reason: call ? 'tool_calls' : 'stop'}], usage: {prompt_tokens: 900, completion_tokens: 80}});
  };

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => body += d);
    req.on('end', () => {
      const u = new URL(req.url, 'http://x'), [, svc, ...rest] = u.pathname.split('/'), path = '/' + rest.join('/');
      if (svc === '__set') { for (const [k, v] of u.searchParams) if (v === '') delete state[k]; else state[k] = v; return json(res, state); }
      if (svc === '__log') return json(res, log.splice(0));
      log.push([svc, path, body, req.method]);
      if ((state.down || '').split(',').includes(svc)) { res.writeHead(502); return res.end('bad gateway'); }
      if (svc === 'ha') return homeassistant(req, res, decodeURIComponent(path), u.searchParams, body);
      if (svc === 'opn') return opnsense(req, res, path);
      if (svc === 'pve') return proxmox(req, res, path);
      if (svc === 'pbs') return pbs(req, res, path);
      if (svc === 'docker') return docker(req, res, path);
      if (svc.startsWith('pihole')) return pihole(req, res, path, u.searchParams);
      if (svc.startsWith('adguard')) return adguard(req, res, path);
      if (svc === 'zabbix') return zabbix(req, res, body);
      if (svc === 'portainer') return portainer(req, res, path);
      if (svc === 'ntfy') return json(res, {id: 'x'});
      if (svc === 'ollama' && path === '/api/tags') return json(res, {models: [{name: 'qwen3:8b'}, {name: 'llama3.2:3b'}]});
      if (['ollama', 'anthropic', 'openai'].includes(svc)) return ai(svc, res, body);
      if (extra && extra(svc, path, req, res, body, u)) return;
      json(res, {}, 404);
    });
  });
  server.on('upgrade', (req, socket) => req.url === '/ha/api/websocket' ? upgrade(req, socket) : socket.destroy());
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({server, state, log, stop: () => { for (const s of sockets) s.destroy(); server.close(); server.closeAllConnections?.(); }})));
};
if (require.main === module) exports.start(Number(process.argv[2]) || 9912).then(() => console.log('ready'));
