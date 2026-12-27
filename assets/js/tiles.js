/* Dashboard: problems, details behind a click, and the tiles made from several sources. app.js hands over its helpers. */
window.PenguTiles = ctx => {
  'use strict';
  const {$, $$, esc, attr, t, info, api, state, isAdmin, showModal, closeModal, toast, fmt, fmtWhen, fmtTime, LOCALE, pageWidgets, widgetTitle} = ctx;
  const C = window.PenguChart, val = (v, unit) => v === null || v === undefined ? '—' : C.val(v, unit);
  const integrations = () => (state.boot?.integrations || []).filter(i => i.enabled);
  const integration = id => integrations().find(i => i.id === id) || null;
  const ENTITY = ['homeassistant', 'iobroker', 'nodered'], DNS = ['pihole', 'adguardhome'];
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  /** Integrations a tile shows. */
  const idsOf = w => w.type === 'compare' ? w.config?.integration_ids || [] : w.config?.integration_id ? [w.config.integration_id] : [];

  // ---- What is wrong right now ------------------------------------------------------------
  state.status = null; state.sparks = {};
  let sparksAt = 0;
  let statusFailed = false;
  async function poll(force = false) {
    if (document.hidden && !force || !state.boot) return;
    try {
      const sparks = Date.now() - sparksAt > 300000, d = await api('dashboard/status', {params: sparks ? {sparks: '1'} : {}});
      if (sparks) { sparksAt = Date.now(); state.sparks = Object.fromEntries(d.services.filter(s => s.sparks?.length).map(s => [s.id, s.sparks])); }
      state.boot.appStatus = d.apps; state.status = d; statusFailed = false; ctx.paintAppStatus(); paint(); if (sparks) ctx.scheduleFit();
    } catch { statusFailed = true; paint(); /* the tiles know enough until the next try */ }
  }
  setInterval(poll, 30000);
  document.addEventListener('visibilitychange', () => poll());
  const service = id => state.status?.services.find(s => s.id === id) || null;
  /** All open findings, worst first. What the browser itself could not reach counts, too. */
  function problems() {
    const out = [];
    for (const s of state.status?.services || []) for (const i of s.issues) out.push({...i, id: s.id, name: s.name, caused_by: s.caused_by});
    for (const w of pageWidgets()) {
      if (state.widgetHealth.get(w.id) !== 'offline') continue;
      const id = idsOf(w)[0] || w.id;
      if (w.type !== 'compare' && !out.some(p => p.id === id && p.key === 'api')) out.push({id, key: 'api', severity: 'critical', name: integration(id)?.name || w.title || widgetTitle(w), message: 'Nicht erreichbar', since: null, caused_by: ''});
    }
    return out.sort((a, b) => (a.severity === 'critical' ? 0 : 1) - (b.severity === 'critical' ? 0 : 1) || (b.since || 0) - (a.since || 0));
  }
  /** Consequences of another failure are listed, but not counted again. */
  function counts(list) { const own = list.filter(p => !p.caused_by); return {critical: own.filter(p => p.severity === 'critical').length, warning: own.filter(p => p.severity !== 'critical').length}; }
  const summary = c => c.critical ? plural(c.critical, 'Problem', 'Probleme') : plural(c.warning, 'Hinweis', 'Hinweise');

  function paint(only = null) {
    const list = problems();
    if (!only) pill(list);
    for (const w of only ? [only] : pageWidgets()) {
      const el = $(`.widget[data-widget-id="${CSS.escape(w.id)}"]`); if (!el) continue;
      let mine = [];
      if (['integration-summary', 'compare'].includes(w.type)) mine = list.filter(p => idsOf(w).includes(p.id));
      else if (['app', 'app-group'].includes(w.type)) { const ids = w.type === 'app' ? [w.config?.app_id] : w.config?.app_ids || []; mine = list.filter(p => ids.some(id => p.key === 'app:' + id)); }
      const c = counts(mine), level = c.critical ? 'critical' : c.warning ? 'warning' : '';
      if (level) el.dataset.problem = level; else delete el.dataset.problem;
      // The label in the corner says what is wrong instead of "Online".
      const chip = w.type === 'integration-summary' && !$('.widget-body', el)?.matches('.is-stale,.is-pending') ? $('.service-heading .service-state', el) : null;
      if (chip) {
        if (chip.dataset.normal === undefined) { chip.dataset.normal = chip.textContent; chip.dataset.normalClass = chip.className; }
        const text = level ? summary(c) : chip.dataset.normal, cls = level ? `service-state ${level}` : chip.dataset.normalClass;
        if (chip.textContent !== t(text)) chip.textContent = text; if (chip.className !== cls) chip.className = cls;
        chip.title = mine.map(p => t(p.message)).join('\n');
      }
      for (const row of $$('[data-compare]', el)) { const p = list.filter(x => x.id === row.dataset.compare), worst = p.some(x => x.severity === 'critical') ? 'critical' : p.length ? 'warning' : ''; row.dataset.level = row.dataset.offline ? 'critical' : worst; row.title = p.map(x => t(x.message)).join('\n'); }
    }
  }
  function pill(list) {
    const el = $('.health-pill'), label = $('#healthText'); if (!el || !label) return;
    const c = counts(list), known = state.status?.services.some(s => s.status !== 'unknown') || [...state.widgetHealth.values()].length, waiting = !state.status && !statusFailed || !known && (state.status?.services.length || pageWidgets().some(ctx.isRemote));
    const text = c.critical || c.warning ? summary(c) : waiting ? 'Prüfe Dienste…' : known ? 'Alles in Ordnung' : 'PenguLab bereit';
    if (label.dataset.source !== text) { label.dataset.source = text; label.textContent = text; }
    $('.status-dot', el).className = `status-dot ${c.critical ? 'offline' : c.warning ? 'warn' : known ? '' : 'neutral'}`;
    el.dataset.level = c.critical ? 'critical' : c.warning ? 'warning' : ''; el.disabled = !list.length && !known;
  }
  const since = s => { if (!s) return ''; const d = Math.max(0, Date.now() / 1000 - s); return d < 90 ? 'gerade eben' : d < 5400 ? `seit ${Math.round(d / 60)} Minuten` : d < 129600 ? `seit ${Math.round(d / 3600)} Stunden` : `seit ${Math.round(d / 86400)} Tagen`; };
  const mark = level => `<i class="level-dot ${level === 'critical' ? 'critical' : 'warning'}" role="img" aria-label="${level === 'critical' ? 'Problem' : 'Hinweis'}"></i>`;
  function openProblems(anchor) {
    const list = problems(), wrap = document.createElement('div'); wrap.className = 'problem-list';
    wrap.innerHTML = list.length ? list.slice(0, 40).map((p, i) => `<button type="button" data-problem-index="${i}">${mark(p.severity)}<span><b data-no-i18n>${esc(p.name)}</b> <span>${esc(p.message)}</span><small>${p.caused_by ? `Folge von ${esc(p.caused_by)}` : since(p.since)}</small></span></button>`).join('') : '<p class="problem-none"><i class="level-dot ok"></i><span>Keine offenen Befunde.</span></p>';
    if (state.status?.ops) wrap.insertAdjacentHTML('beforeend', '<a class="problem-more" href="?addon=penguops">In PenguOps ansehen</a>');
    const pop = window.PenguFont.openPopover(anchor, t(list.length ? 'Braucht Aufmerksamkeit' : 'Alles in Ordnung'), '', wrap); if (!pop) return;
    pop.el.classList.add('problem-popover');
    const a = anchor.getBoundingClientRect(); pop.el.style.left = Math.max(12, Math.min(innerWidth - pop.el.offsetWidth - 12, a.right - pop.el.offsetWidth)) + 'px'; pop.el.style.top = a.bottom + 10 + 'px';
    $$('[data-problem-index]', wrap).forEach(b => b.onclick = () => { const p = list[b.dataset.problemIndex]; window.PenguFont.closePopover(); if (service(p.id)) openService(p.id); else ctx.showWidget(p.id); });
  }
  $('.health-pill')?.addEventListener('click', e => openProblems(e.currentTarget));

  // ---- Details ------------------------------------------------------------------------------
  const RANGES = {'3h': '3 Stunden', '24h': '24 Stunden', '7d': '7 Tage', '30d': '30 Tage'};
  const segment = (ranges, active) => ranges.length > 1 ? `<div class="detail-ranges" role="group" aria-label="Zeitraum">${ranges.map(r => `<button type="button" data-range="${r}" aria-pressed="${r === active}">${RANGES[r]}</button>`).join('')}</div>` : '';
  const wide = modal => $('.modal', modal).classList.add('modal-wide');
  /** Hands a question to PenguOps. It travels in this tab only, so no link from outside can trigger one. */
  function askWhy(name, message) { sessionStorage.setItem('penguops.ask', JSON.stringify({name, message})); location.href = '?addon=penguops#fragen'; }
  function openHistory(id) { sessionStorage.setItem('penguops.service', id); location.href = '?addon=penguops#verlauf'; }

  async function openService(id, range = '24h') {
    const known = service(id), i = integration(id);
    showModal(known?.name || i?.name || 'Dienst', '', '<div class="detail"><div class="widget-loading">Lädt…</div></div>', '<button class="btn" data-close-modal>Schließen</button>', wide);
    const modal = $('#modalBackdrop'); let d;
    const load = async r => {
      try { d = (await api('integrations/detail', {params: {id, range: r}})).detail; } catch (e) { if (modal.isConnected) $('.detail', modal).innerHTML = `<div class="widget-error"><span>${esc(e.message)}</span></div>`; return; }
      if (modal.isConnected) { range = r; draw(); }
    };
    const draw = () => {
      $('.modal-head p', modal).textContent = d.kind === d.name ? '' : d.kind;
      const drawn = d.series.filter(s => s.points.length > 2), rest = d.series.filter(s => !drawn.includes(s) && s.value !== null), why = isAdmin() && d.ops;
      const issues = d.issues.length ? `<ul class="detail-issues">${d.issues.map((p, n) => `<li>${mark(p.severity)}<span><span>${esc(p.message)}</span>${p.since ? `<small>${since(p.since)}</small>` : ''}</span>${why ? `<button type="button" class="btn small" data-why="${n}">Warum?</button>` : ''}</li>`).join('')}</ul>${d.caused_by ? `<p class="detail-note">Folge von ${esc(d.caused_by)}</p>` : ''}`
        : d.status === 'maintenance' ? '<p class="detail-ok">Wartung: Der Dienst wird gerade nicht geprüft.</p>' : d.status === 'unknown' ? '<p class="detail-note">Noch keine Messwerte.</p>' : '<p class="detail-ok"><i class="level-dot ok"></i><span>Keine offenen Befunde.</span></p>';
      const problemRows = (d.problems || []).filter(p => p.severity < 4 || p.acknowledged), names = ['Nicht klassifiziert', 'Information', 'Warnung', 'Durchschnitt', 'Hoch', 'Katastrophe'];
      $('.detail', modal).innerHTML = issues
        + (drawn.length || range !== '24h' ? `<div class="detail-bar"><h3>Verlauf</h3>${segment(d.ranges, range)}</div>${drawn.length ? '' : '<p class="detail-note">Für diesen Zeitraum gibt es noch keine Werte.</p>'}<div class="detail-charts">${drawn.map((s, n) => `<article><header><span>${esc(s.label)}</span><b>${val(s.value ?? s.points.at(-1)[1], s.unit)}</b></header><div data-chart="${n}"></div></article>`).join('')}</div>` : '')
        + (rest.length ? `<h3>Weitere Werte</h3><dl class="detail-values">${rest.map(s => `<div><dt>${esc(s.label)}</dt><dd>${val(s.value, s.unit)}</dd></div>`).join('')}</dl>` : '')
        + (d.blocked ? `<h3>Letzte Blockierungen</h3>${d.blocked.length ? `<ul class="detail-rows">${d.blocked.map(b => `<li><span data-no-i18n>${esc(b.domain)}</span><small data-no-i18n>${esc(b.client)}</small><time>${esc(fmtTime(b.time))}</time></li>`).join('')}</ul>` : `<p class="detail-note">${d.blocked_error ? 'Query-Log nicht verfügbar' : 'Noch keine Blockierungen im geladenen Zeitraum.'}</p>`}` : '')
        + (problemRows.length ? `<h3>Weitere Probleme in Zabbix</h3><ul class="detail-rows">${problemRows.map(p => `<li><span><span class="severity severity-${Number(p.severity) || 0}">${names[p.severity] || ''}</span> <span data-no-i18n>${esc([p.host, p.name].filter(Boolean).join(' · '))}</span></span><time>${esc(fmtWhen(p.clock))}</time></li>`).join('')}</ul>` : '')
        + (d.apps ? `<ul class="detail-rows">${d.apps.map(a => `<li><span><i class="level-dot ${a.ok === null ? 'none' : a.ok ? 'ok' : 'critical'}"></i> <a href="${attr(a.url)}" target="_blank" rel="noopener" data-no-i18n>${esc(a.name)}</a></span><small>${a.ok === null ? 'Noch nicht geprüft' : a.ok ? (a.ms === null ? 'Erreichbar' : `${fmt(a.ms)} ms`) : esc(t(a.error))}</small></li>`).join('')}</ul>` : '')
        + (!d.ops && !d.apps && isAdmin() ? '<p class="detail-note">Mit dem Add-on PenguOps zeichnet PenguLab alle Werte dauerhaft auf, auch wenn niemand das Dashboard offen hat.</p>' : '');
      drawn.forEach((s, n) => C.draw($(`[data-chart="${n}"]`, modal), s, s.points, d.from, d.to));
      $$('[data-range]', modal).forEach(b => b.onclick = () => load(b.dataset.range));
      $$('[data-why]', modal).forEach(b => b.onclick = () => askWhy(d.name, d.issues[b.dataset.why].message));
      const foot = $('.modal-footer', modal), own = integration(id);
      foot.innerHTML = `${isAdmin() && own ? '<button class="btn" data-settings>Einstellungen</button>' : ''}${d.ops && !d.apps ? '<button class="btn" data-history>Verlauf in PenguOps</button>' : ''}<button class="btn" data-close-modal>Schließen</button>${d.url ? `<a class="btn primary" href="${attr(d.url)}" target="_blank" rel="noopener">Öffnen ↗</a>` : ''}`;
      $('[data-close-modal]', foot).onclick = closeModal; if (d.url) $('a', foot).title = d.url;
      $('[data-history]', foot)?.addEventListener('click', () => openHistory(id));
      $('[data-settings]', foot)?.addEventListener('click', () => { closeModal(); ctx.openIntegrationModal(own); });
    };
    await load(range);
  }

  async function openEntity(id, entity, name, unit = '') {
    let range = '24h';
    showModal(name, entity, '<div class="detail"><div class="widget-loading">Lädt…</div></div>', '<button class="btn primary" data-close-modal>Schließen</button>', wide);
    const modal = $('#modalBackdrop'), box = $('.detail', modal);
    const load = async r => {
      range = r;
      try {
        const d = await api('homeassistant/history', {params: {id, entity, range}}); if (!modal.isConnected) return;
        const v = d.points.map(p => p[1]), lo = Math.min(...d.points.map(p => p[2])), hi = Math.max(...d.points.map(p => p[3]));
        box.innerHTML = `<div class="detail-bar"><h3>Verlauf</h3>${segment(['3h', '24h', '7d'], range)}</div>${v.length > 2 ? `<div class="detail-charts one"><article><header><span>Aktuell</span><b>${val(v.at(-1), unit)}</b></header><div data-chart></div></article></div><dl class="detail-values"><div><dt>Tiefst</dt><dd>${val(lo, unit)}</dd></div><div><dt>Mittelwert</dt><dd>${val(v.reduce((a, b) => a + b, 0) / v.length, unit)}</dd></div><div><dt>Höchst</dt><dd>${val(hi, unit)}</dd></div></dl>` : '<p class="detail-note">Home Assistant hat für diesen Zeitraum keine Werte.</p>'}`;
        if (v.length > 2) C.draw($('[data-chart]', box), {label: name, unit}, d.points, d.from, d.to);
      } catch (e) { box.innerHTML = `<div class="detail-bar"><h3>Verlauf</h3>${segment(['3h', '24h', '7d'], range)}</div><p class="detail-note">${esc(e.message)}</p>`; }
      $$('[data-range]', box).forEach(b => b.onclick = () => load(b.dataset.range));
    };
    await load(range);
  }

  /** A click on a tile, except on what already does something by itself. */
  function openTile(w, target) {
    if (['integration-summary'].includes(w.type)) return integration(w.config?.integration_id) && openService(w.config.integration_id);
    if (w.type === 'compare') { const row = target.closest('[data-compare]'); return row && openService(row.dataset.compare); }
    if (w.type === 'value') { const i = integration(w.config?.integration_id); if (!i) return; if (i.type === 'homeassistant') { const d = data.get(w.id); return openEntity(i.id, w.config.key, w.title || d?.label || w.config.key, d?.unit); } return ENTITY.includes(i.type) ? null : openService(i.id); }
    if (w.type === 'homeassistant-entities') { const e = target.closest('[data-entity-open]'); return e && openEntity(w.config.integration_id, e.dataset.entityOpen, e.dataset.name, e.dataset.unit); }
    if (w.type === 'camera') return openCamera(w);
  }
  const OPENS = ['integration-summary', 'value', 'camera'];
  document.addEventListener('click', e => {
    const el = e.target.closest?.('#dashboardGrid .widget'); if (!el || state.editMode || e.defaultPrevented) return;
    if (e.target.closest('a,button,input,select,textarea,label,summary') || String(getSelection())) return;
    const w = pageWidgets().find(x => x.id === el.dataset.widgetId); if (w) openTile(w, e.target);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ' || state.editMode) return;
    const el = e.target.closest?.('#dashboardGrid .widget'); if (!el || !e.target.matches('.widget,[data-compare],[data-entity-open]')) return;
    e.preventDefault(); const w = pageWidgets().find(x => x.id === el.dataset.widgetId); if (w) openTile(w, e.target);
  });
  /** Tiles that lead somewhere can be reached with the keyboard. */
  function mountTile(w, el) {
    const opens = !state.editMode && OPENS.includes(w.type);
    el.classList.toggle('opens', opens);
    if (opens) { el.tabIndex = 0; el.setAttribute('role', 'button'); el.setAttribute('aria-label', `${w.title || widgetTitle(w)}: ${t('Details anzeigen')}`); }
  }

  // ---- Tiles ----------------------------------------------------------------------------------
  const data = new Map();
  function valueHtml(w, d) {
    data.set(w.id, d);
    const number = d.value === null ? t(d.text === 'unavailable' ? 'Nicht verfügbar' : d.text === 'unknown' ? 'Unbekannt' : d.text || '—') : C.num(d.value), unit = d.value === null ? '' : d.unit;
    const label = w.title || d.label, len = Math.max(3, number.length + unit.length * .55 + (unit ? .4 : 0));
    return `<div class="value-tile" style="--len:${len.toFixed(2)}"><div class="value-label" title="${attr(`${d.service}: ${d.label}`)}" ${w.title ? 'data-no-i18n' : ''}><span>${esc(label)}</span>${w.title || d.label === d.service || ENTITY.includes(integration(w.config?.integration_id)?.type) ? '' : `<small data-no-i18n>${esc(d.service)}</small>`}</div><div class="value-number" data-no-i18n><b>${esc(number)}</b>${unit ? `<span>${esc(unit)}</span>` : ''}</div>${C.mini(d.points)}</div>`;
  }
  function compareHtml(w, d) {
    const rows = d.rows, heads = rows.find(r => r.cells.length)?.cells.map(c => c.label) || [], same = rows.every(r => !r.cells.length || r.cells.map(c => c.label).join('|') === heads.join('|'));
    const dot = r => `<i class="level-dot"></i><span class="compare-name" data-no-i18n>${esc(r.name)}</span>${r.paused ? '<span class="compare-paused">pausiert</span>' : ''}`;
    const attrs = r => `data-compare="${attr(r.id)}" tabindex="0" role="button" ${r.ok ? '' : 'data-offline="1"'}`;
    const cell = c => `<span class="${c.bad ? 'bad' : ''}">${val(c.value, c.unit)}</span>`;
    const dns = rows.filter(r => r.queries !== undefined), queries = dns.reduce((n, r) => n + r.queries, 0);
    const total = d.total && dns.length > 1 && dns.length === rows.length ? `<tr class="compare-total"><th scope="row">Zusammen</th><td>${val(queries, '')}</td><td>${val(queries ? dns.reduce((n, r) => n + r.blocked, 0) / queries * 100 : 0, '%')}</td></tr>` : '';
    if (!rows.length) return '<div class="widget-loading">Keine Dienste freigegeben.</div>';
    if (same && heads.length) return `<div class="compare-tile"><table><thead><tr><th scope="col">Dienst</th>${heads.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr ${attrs(r)}><th scope="row"><span class="compare-service">${dot(r)}</span></th>${r.cells.length ? r.cells.map(c => `<td>${cell(c)}</td>`).join('') : `<td colspan="${heads.length}" class="compare-none">${r.ok ? '—' : 'Offline'}</td>`}</tr>`).join('')}${total}</tbody></table></div>`;
    return `<div class="compare-tile"><ul>${rows.map(r => `<li ${attrs(r)}><span class="compare-service">${dot(r)}</span><span class="compare-cells">${r.cells.length ? r.cells.map(c => `<span><small>${esc(c.label)}</small> ${cell(c)}</span>`).join('') : `<span class="compare-none">${r.ok ? 'Online' : 'Offline'}</span>`}</span></li>`).join('')}</ul></div>`;
  }
  const dayDiff = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 864e5);
  const dayName = (day, today) => { const n = dayDiff(day, today); return n <= 0 ? 'Heute' : n === 1 ? 'Morgen' : new Intl.DateTimeFormat(LOCALE, {weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC'}).format(new Date(day + 'T00:00:00Z')); };
  function calendarHtml(w, d) {
    const groups = new Map();
    for (const e of d.events) { const day = e.start.slice(0, 10) < d.today ? d.today : e.start.slice(0, 10); if (!groups.has(day)) groups.set(day, []); groups.get(day).push(e); }
    const now = Date.now(), last = e => new Date(Date.parse(e.end.slice(0, 10) + 'T00:00:00Z') - (e.all_day ? 864e5 : 0)).toISOString().slice(0, 10);
    const until = (e, day) => dayDiff(last(e), day) > 0 ? ` <small>${esc(t(`bis ${new Intl.DateTimeFormat(LOCALE, {weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC'}).format(new Date(last(e) + 'T00:00:00Z'))}`))}</small>` : '';
    return `<div class="calendar-tile">${[...groups].map(([day, list]) => `<section><h4>${esc(dayName(day, d.today))}</h4><ul>${list.map(e => { const running = !e.all_day && Date.parse(e.start) <= now; return `<li class="${running ? 'now' : ''}" ${e.location ? `title="${attr(e.location)}" ` : ''}><i class="cal c${e.calendar % 4}"></i><time>${e.all_day ? 'ganztägig' : running ? 'jetzt' : esc(e.start.slice(11, 16))}</time><span data-no-i18n>${esc(e.title || '—')}${until(e, day)}</span></li>`; }).join('')}</ul></section>`).join('') || `<p class="tile-empty">${d.days === 1 ? 'Heute keine Termine.' : `Keine Termine in den nächsten ${d.days} Tagen.`}</p>`}</div>`;
  }
  const WEATHER = {'clear-night': 'Klar', cloudy: 'Bewölkt', exceptional: 'Unwetter', fog: 'Nebel', hail: 'Hagel', lightning: 'Gewitter', 'lightning-rainy': 'Gewitter mit Regen', partlycloudy: 'Teils bewölkt', pouring: 'Starkregen', rainy: 'Regen', snowy: 'Schnee', 'snowy-rainy': 'Schneeregen', sunny: 'Sonnig', windy: 'Windig', 'windy-variant': 'Windig'};
  function weatherIcon(c) {
    const cloud = '<path class="w-cloud" d="M7.5 17.5h9.6a3.6 3.6 0 0 0 .5-7.17 5.5 5.5 0 0 0-10.6-1.1A4.2 4.2 0 0 0 7.5 17.5z"/>', high = `<g transform="translate(0 -3)">${cloud}</g>`;
    const sun = (x, y, r) => `<g class="w-sun"><circle cx="${x}" cy="${y}" r="${r}"/>${[...Array(8)].map((_, i) => { const a = i * Math.PI / 4, f = n => n.toFixed(1); return `<path d="M${f(x + Math.cos(a) * (r + 1.8))} ${f(y + Math.sin(a) * (r + 1.8))}L${f(x + Math.cos(a) * (r + 3.3))} ${f(y + Math.sin(a) * (r + 3.3))}"/>`; }).join('')}</g>`;
    const drops = '<path class="w-rain" d="M9 17.5l-1 3M13 17.5l-1 3M17 17.5l-1 3"/>', flakes = '<path class="w-snow" d="M8.5 18.5h.01M12.5 20.5h.01M16.5 18.5h.01"/>', bolt = '<path class="w-bolt" d="M12.8 14.5l-2.3 3.5h3l-2 3.5"/>';
    const body = {'clear-night': '<path class="w-moon" d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>', sunny: sun(12, 12, 4.5), partlycloudy: sun(8.5, 8, 2.8) + `<g transform="translate(1.5 1.5)">${cloud}</g>`, cloudy: `<g transform="translate(0 -1)">${cloud}</g>`, fog: high + '<path class="w-fog" d="M6 18h12M8 21h8"/>', rainy: high + drops, pouring: high + drops + '<path class="w-rain" d="M11 18.5l-1 3M15 18.5l-1 3"/>', snowy: high + flakes, hail: high + flakes, 'snowy-rainy': high + drops, lightning: high + bolt, 'lightning-rainy': high + bolt + '<path class="w-rain" d="M8.5 17.5l-1 3M17 17.5l-1 3"/>', windy: '<path class="w-fog" d="M4 9h10a2.5 2.5 0 1 0-2.5-2.5M4 13h14a2.5 2.5 0 1 1-2.5 2.5M4 17h7"/>', exceptional: '<path class="w-bolt" d="M12 4l9 16H3zM12 10v4M12 17h.01"/>'};
    body['windy-variant'] = body.windy;
    return `<svg class="weather-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="${attr(WEATHER[c] || c)}">${body[c] || body.cloudy}</svg>`;
  }
  const degree = (v, unit) => v === null ? '–' : `${Math.round(v)}${unit === '°F' ? '°F' : '°'}`;
  function weatherHtml(w, d) {
    const label = (f, i) => { const at = new Date(f.time * 1000); return d.mode === 'hourly' ? new Intl.DateTimeFormat(LOCALE, {hour: '2-digit', minute: '2-digit'}).format(at) : at.toDateString() === new Date().toDateString() ? (f.night ? 'Nacht' : 'Heute') : new Intl.DateTimeFormat(LOCALE, {weekday: 'short'}).format(at); };
    const facts = [d.humidity !== null ? `<span title="Luftfeuchtigkeit">${C.num(d.humidity, 0)} %</span>` : '', d.wind !== null ? `<span title="Wind">${C.num(d.wind, 0)} ${esc(d.wind_unit)}</span>` : ''].join('');
    return `<div class="weather-tile"><div class="weather-now">${weatherIcon(d.condition)}<div><b>${d.temperature === null ? '–' : `${C.num(d.temperature, 1)}${esc(d.unit)}`}</b><span>${esc(WEATHER[d.condition] || (['unavailable', 'unknown', ''].includes(d.condition) ? 'Nicht verfügbar' : d.condition))}</span><small>${facts}</small></div></div>${d.forecast.length ? `<ol class="weather-forecast">${d.forecast.map((f, i) => `<li><span>${esc(label(f, i))}</span>${weatherIcon(f.condition)}<b>${degree(f.high, d.unit)}</b>${f.low !== null ? `<small>${degree(f.low, d.unit)}</small>` : ''}${f.rain ? `<em title="Regenwahrscheinlichkeit">${C.num(f.rain, 0)} %</em>` : ''}</li>`).join('')}</ol>` : ''}</div>`;
  }

  // ---- Camera: a new picture replaces the old one only when it has arrived ---------------------
  const pictures = new Map();
  function camera(body, w) {
    const timers = state.widgetRefreshTimers, generation = state.widgetGeneration, every = Math.max(2, Number(w.config?.refresh) || 10) * 1000, name = w.title || '';
    body.innerHTML = `<div class="camera-tile ${w.config?.fit === 'contain' ? 'contain' : ''}"><img alt="${attr(name || t('Kamera'))}" ${pictures.has(w.id) ? `src="${pictures.get(w.id)}"` : 'hidden'}><p ${pictures.has(w.id) ? 'hidden' : ''}>Lädt…</p>${name ? `<span data-no-i18n>${esc(name)}</span>` : ''}</div>`;
    const img = $('img', body), note = $('p', body); let wait = every;
    const next = async () => {
      if (generation !== state.widgetGeneration || !body.isConnected) return;
      const box = body.getBoundingClientRect();
      if (!document.hidden && !state.interactionActive && box.bottom > -200 && box.top < innerHeight + 200) {
        try { await fetchPicture(w.id); wait = every; img.src = pictures.get(w.id); img.hidden = false; note.hidden = true; body.classList.remove('is-stale'); }
        catch (e) { wait = Math.min(120000, Math.max(wait, 5000) * 2); note.textContent = e.message; note.hidden = false; body.classList.add('is-stale'); }
      }
      if (generation === state.widgetGeneration) timers.set('camera-' + w.id, setTimeout(next, wait));
    };
    next();
  }
  async function fetchPicture(id) {
    const r = await fetch(`api.php?route=widgets/camera&id=${encodeURIComponent(id)}`, {cache: 'no-store'});
    if (!r.ok || !/^image\//.test(r.headers.get('Content-Type') || '')) throw Error((await r.json().catch(() => ({}))).error || 'Die Kamera liefert gerade kein Bild.');
    const old = pictures.get(id), url = URL.createObjectURL(await r.blob()), probe = new Image(); probe.src = url; await probe.decode();
    pictures.set(id, url); if (old) setTimeout(() => URL.revokeObjectURL(old), 4000);
  }
  function openCamera(w) {
    showModal(w.title || 'Kamera', '', `<div class="camera-large"><img alt="${attr(w.title || t('Kamera'))}" ${pictures.has(w.id) ? `src="${pictures.get(w.id)}"` : ''}></div>`, '<button class="btn primary" data-close-modal>Schließen</button>', wide);
    const modal = $('#modalBackdrop'), img = $('img', modal);
    const next = async () => { if (!modal.isConnected) return; try { await fetchPicture(w.id); img.src = pictures.get(w.id); } catch { /* the last picture stays */ } setTimeout(next, 2000); }; next();
  }

  // ---- Free space in service tiles -------------------------------------------------------------
  const blocked = new Map();
  async function loadBlocked(id) {
    const old = blocked.get(id); if (old && Date.now() - old.at < 60000) return;
    blocked.set(id, {at: Date.now(), rows: old?.rows || []});
    try { const d = await api('integrations/blocked', {params: {id}}); blocked.set(id, {at: Date.now(), rows: d.blocked}); if (JSON.stringify(old?.rows) !== JSON.stringify(d.blocked)) fill(); } catch { /* the tile works without it */ }
  }
  /** Shows what fits: first a chart, then the latest blocked domains. Runs after every change of size or content. */
  function fill() {
    if (state.view !== 'dashboard' || state.interactionActive) return;
    const phone = ctx.isPhone(), jobs = [];
    for (const w of pageWidgets()) {
      if (w.type !== 'integration-summary') continue;
      const body = $(`[data-widget-body="${CSS.escape(w.id)}"]`), i = integration(w.config?.integration_id), box = body?.querySelector(':scope>.dns-widget,:scope>.opn-widget,:scope>.infra-widget,:scope>.json-widget');
      body?.querySelectorAll('.tile-fill').forEach(x => x.remove());
      if (!box || !i || phone || i.type === 'zabbix' || !ctx.integrationOption(i, 'fill_space', true)) continue;
      jobs.push({w, i, box});
    }
    for (const j of jobs) {
      const gap = parseFloat(getComputedStyle(j.box).rowGap) || 0, kids = [...j.box.children];
      const used = kids.reduce((n, k) => { const s = getComputedStyle(k); return n + k.offsetHeight + (k.matches('.infra-foot,.service-actions') ? 0 : parseFloat(s.marginTop) || 0) + (parseFloat(s.marginBottom) || 0); }, 0) + gap * Math.max(0, kids.length - 1);
      const s = getComputedStyle(j.box); j.free = j.box.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom) - used - gap;
    }
    for (const {i, box, ...j} of jobs) {
      let free = j.free; const before = box.querySelector('.infra-foot'), add = html => { const el = document.createElement('div'); el.className = 'tile-fill'; el.innerHTML = html; before ? before.before(el) : box.append(el); };
      if (DNS.includes(i.type)) {
        const h = ctx.historyBucket(`${i.id}:dns`), graph = ctx.integrationOption(i, 'show_graph', true) && !box.querySelector('.mini-graph-grid') && free >= 62 && h.a.length > 2;
        if (graph) { add(`<div class="mini-graph-grid"><div><div class="mini-graph-label"><span>Anfragen/min</span><strong>${fmt(h.a.at(-1))}</strong></div>${ctx.sparkline(h.a, 'queries')}</div><div><div class="mini-graph-label"><span>Blockiert/min</span><strong>${fmt(h.b.at(-1))}</strong></div>${ctx.sparkline(h.b, 'blocked')}</div></div>`); free -= 72; }
        if (!box.querySelector('.recent-blocked') && free >= 78) {
          loadBlocked(i.id); const rows = (blocked.get(i.id)?.rows || []).slice(0, Math.floor((free - 34) / 22));
          if (rows.length) add(`<div class="recent-blocked"><div class="recent-blocked-head"><span>Letzte Blockierungen</span></div>${rows.map(r => `<div class="recent-blocked-row"><span class="recent-blocked-domain" title="${attr([r.domain, r.client].filter(Boolean).join(' · '))}">${esc(r.domain)}</span><span class="recent-blocked-time">${esc(fmtTime(r.time))}</span></div>`).join('')}</div>`);
        }
      } else if (free >= 62) {
        const sparks = (state.sparks[i.id] || []).filter(s => new Set(s.points.map(p => p[1])).size > 1);
        if (sparks.length) add(`<div class="mini-graph-grid" ${sparks.length === 1 ? 'data-one' : ''}>${sparks.map(s => `<div><div class="mini-graph-label"><span>${esc(s.label)}</span><small>24 h</small></div>${C.mini(s.points)}</div>`).join('')}</div>`);
      }
    }
  }

  // ---- Choosing what a new tile shows ------------------------------------------------------------
  const ha = () => integrations().filter(i => i.type === 'homeassistant');
  const field = (label, control, help = '', example = '') => `<div class="field-row"><label>${label}${info(help, example)}</label>${control}</div>`;
  const options = (list, current) => list.map(([v, l]) => `<option value="${attr(v)}" ${String(v) === String(current) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  const toggle = (key, on, label, help = '') => `<label class="setting-line compact"><span class="setting-copy"><strong>${label}${info(help)}</strong></span><input data-key="${key}" type="checkbox" ${on ? 'checked' : ''}></label>`;
  async function save(w, type, payload, units) {
    if (!w) { closeModal(); return ctx.createWidget({type, ...payload, units}); }
    try { const d = await api('widgets/update', {body: {id: w.id, title: payload.title, config: {...w.config, ...payload.config}}}); ctx.takeWidgets(d.widgets); closeModal(); ctx.renderDashboard(); toast('Gespeichert.'); } catch (e) { toast(e.message, 'error'); }
  }
  /** One dialog for all: source, searchable list, options. */
  function choose({w, type, title, sub, kind, sources, multi, limit = 1, extra = '', read = () => ({}), units, empty, titleHelp}) {
    if (!sources.length) { toast('Dafür fehlt noch die passende Integration.', 'error'); return; }
    const current = w?.config || {}, picked = new Set(kind === 'value' ? [current.key].filter(Boolean) : current.entity_ids || []); let source = integration(current.integration_id)?.id || sources[0].id, list = [];
    showModal(w ? `${title} bearbeiten` : title, sub, `${sources.length > 1 ? field('Dienst', `<select id="tileSource" data-no-i18n>${options(sources.map(i => [i.id, i.name]), source)}</select>`) : ''}
      <div class="field-row"><label>${multi ? 'Auswahl' : kind === 'value' ? 'Wert' : 'Auswahl'}</label><input id="tileSearch" type="search" placeholder="Suchen" aria-label="Suchen"></div><div class="choice-list" id="tileChoices"><div class="widget-loading">Lädt…</div></div>
      ${field('Titel', `<input data-title maxlength="100" value="${attr(w?.title || '')}">`, titleHelp || 'Freiwillig. Steht oben auf der Kachel.')}${extra}`,
      `<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveTile">${w ? 'Speichern' : 'Hinzufügen'}</button>`, modal => {
        const box = $('#tileChoices', modal), search = $('#tileSearch', modal);
        const draw = () => {
          const q = search.value.trim().toLowerCase(), hits = list.filter(c => !q || `${c.name} ${c.id}`.toLowerCase().includes(q)), shown = hits.slice(0, 150);
          box.innerHTML = shown.map(c => `<label class="choice-row"><input type="${multi ? 'checkbox' : 'radio'}" name="tileChoice" value="${attr(c.id)}" ${picked.has(c.id) ? 'checked' : ''}><span><b data-no-i18n>${esc(t(c.name))}</b>${kind !== 'value' || ENTITY.includes(integration(source)?.type) ? `<small data-no-i18n>${esc(c.id)}</small>` : ''}</span>${c.value !== undefined && c.value !== null ? `<em data-no-i18n>${val(c.value, c.unit)}</em>` : ''}</label>`).join('') + (hits.length > shown.length ? '<p class="detail-note">Es gibt noch mehr. Suche nach dem Namen.</p>' : '') || `<p class="detail-note">${q ? 'Nichts gefunden.' : empty}</p>`;
          $$('input', box).forEach(x => x.onchange = () => { if (!multi) picked.clear(); if (x.checked) picked.add(x.value); else picked.delete(x.value); if (multi && picked.size > limit) { x.checked = false; picked.delete(x.value); toast(t(`Höchstens ${limit}.`), 'error'); } });
        };
        const load = async () => { box.innerHTML = '<div class="widget-loading">Lädt…</div>'; const mine = source; try { const d = await api('integrations/choices', {params: {id: source, kind}}); if (mine !== source || !modal.isConnected) return; list = d.choices; if (!w && !multi && list.length === 1) picked.add(list[0].id); draw(); } catch (e) { box.innerHTML = `<p class="detail-note">${esc(e.message)}</p>`; } };
        $('#tileSource', modal)?.addEventListener('change', e => { source = e.target.value; picked.clear(); load(); });
        search.oninput = draw; load();
        $('#saveTile', modal).onclick = () => {
          if (!picked.size) { toast('Bitte mindestens einen Eintrag auswählen.', 'error'); return; }
          const config = {integration_id: source, ...(kind === 'value' ? {key: [...picked][0], label: list.find(c => picked.has(c.id))?.name || current.label || ''} : {entity_ids: [...picked]}), ...read(modal)};
          save(w, type, {title: $('[data-title]', modal).value.trim(), config}, units);
        };
      });
  }
  const checked = (modal, key) => $(`[data-key="${key}"]`, modal).checked, picked = (modal, key) => { const v = $(`[data-key="${key}"]`, modal).value; return /^\d+$/.test(v) ? Number(v) : v; };
  const select = (key, list, current) => `<select data-key="${key}">${options(list, current)}</select>`;
  const DIALOGS = {
    value: w => choose({w, type: 'value', kind: 'value', title: 'Einzelwert', sub: 'Ein Wert groß auf einer Kachel.', sources: integrations(), units: {w: 24, h: 14}, empty: 'Dieser Dienst liefert noch keine Zahlen.', titleHelp: 'Leer lassen, dann steht dort der Name des Werts.',
      extra: toggle('show_graph', w?.config.show_graph !== false, 'Verlauf im Hintergrund', 'Die letzten 24 Stunden als Linie. Bei Home Assistant kommt sie von dort, sonst aus PenguOps oder aus der Zeit, in der das Dashboard offen war.'), read: m => ({show_graph: checked(m, 'show_graph')})}),
    calendar: w => choose({w, type: 'calendar', kind: 'calendar', title: 'Kalender', sub: 'Termine aus Home Assistant.', sources: ha(), multi: true, limit: 10, units: {w: 38, h: 30}, empty: 'In Home Assistant ist kein Kalender eingerichtet.',
      extra: field('Zeitraum', select('days', [[1, 'Heute'], [3, '3 Tage'], [7, '7 Tage'], [14, '14 Tage'], [30, '30 Tage']], w?.config.days || 7)), read: m => ({days: picked(m, 'days')})}),
    weather: w => choose({w, type: 'weather', kind: 'weather', title: 'Wetter', sub: 'Wetter und Vorhersage aus Home Assistant.', sources: ha(), units: {w: 44, h: 22}, empty: 'In Home Assistant ist kein Wetterdienst eingerichtet.',
      extra: field('Vorhersage', select('forecast', [['daily', 'Tage'], ['hourly', 'Stunden']], w?.config.forecast || 'daily')), read: m => ({forecast: picked(m, 'forecast')})}),
    camera: w => choose({w, type: 'camera', kind: 'camera', title: 'Kamera', sub: 'Das aktuelle Bild einer Kamera aus Home Assistant.', sources: ha(), units: {w: 44, h: 32}, empty: 'In Home Assistant ist keine Kamera eingerichtet.',
      extra: `<p class="detail-note">Alle Benutzer, die diese Seite und die Integration sehen dürfen, sehen auch das Bild.</p><div class="form-grid">${field('Neues Bild', select('refresh', [[2, 'alle 2 Sekunden'], [5, 'alle 5 Sekunden'], [10, 'alle 10 Sekunden'], [30, 'alle 30 Sekunden'], [60, 'jede Minute'], [300, 'alle 5 Minuten']], w?.config.refresh || 10), 'Einzelbilder, kein Video. Kurze Abstände belasten Kamera und Home Assistant.')}${field('Ausschnitt', select('fit', [['cover', 'Kachel füllen'], ['contain', 'Ganzes Bild']], w?.config.fit || 'cover'))}</div>`, read: m => ({refresh: picked(m, 'refresh'), fit: picked(m, 'fit')})}),
    compare: w => {
      const all = integrations(), dns = all.filter(i => DNS.includes(i.type)), byType = all.map(i => all.filter(x => x.type === i.type)).find(g => g.length > 1), start = new Set(w?.config.integration_ids || (dns.length > 1 ? dns : byType || []).map(i => i.id));
      showModal(w ? 'Vergleich bearbeiten' : 'Vergleich', 'Mehrere Dienste untereinander in einer Kachel.', `<div class="field-row"><label>Dienste${info('Am übersichtlichsten mit Diensten derselben Art, zum Beispiel allen DNS-Filtern. Ein Klick auf eine Zeile öffnet die Details.')}</label></div><div class="choice-list">${all.map(i => `<label class="choice-row"><input type="checkbox" value="${attr(i.id)}" ${start.has(i.id) ? 'checked' : ''}><span><b data-no-i18n>${esc(i.name)}</b><small>${esc(kindOf(i.type))}</small></span></label>`).join('')}</div>${field('Titel', `<input data-title maxlength="100" value="${attr(w?.title || '')}">`, 'Freiwillig. Steht oben auf der Kachel.')}${toggle('show_total', w?.config.show_total !== false, 'Summe anzeigen', 'Zählt bei Pi-hole und AdGuard Home alle Anfragen zusammen.')}`,
        `<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveTile">${w ? 'Speichern' : 'Hinzufügen'}</button>`, modal => {
          $('#saveTile', modal).onclick = () => { const ids = $$('.choice-list input:checked', modal).map(x => x.value); if (ids.length < 2) { toast('Bitte mindestens zwei Dienste auswählen.', 'error'); return; } save(w, 'compare', {title: $('[data-title]', modal).value.trim(), config: {integration_ids: ids, show_total: checked(modal, 'show_total')}}, {w: 50, h: compareHeight(ids)}); };
        });
    },
  };
  /** Room for a title, the column names and one line per service; a table of one kind needs less than a mixed list. */
  const compareHeight = ids => { const types = new Set(ids.map(id => integration(id)?.type)), dns = [...types].every(x => DNS.includes(x)); return Math.min(48, 13 + ids.length * (dns || types.size === 1 ? 4 : 6) + (dns ? 4 : 0)); };
  const kindOf = type => ({pihole: 'Pi-hole', adguardhome: 'AdGuard Home', homeassistant: 'Home Assistant', opnsense: 'OPNsense', proxmox: 'Proxmox VE', pbs: 'Proxmox Backup Server', zabbix: 'Zabbix', docker: 'Docker', portainer: 'Portainer', npmplus: 'NPMplus', nodered: 'Node-RED', iobroker: 'ioBroker', 'generic-api': 'JSON API'}[type] || type);
  const catalog = () => {
    const usable = integrations(), hasHa = ha().length > 0;
    return [
      usable.length ? {key: 'value', name: 'Einzelwert', desc: 'Ein Wert groß, mit Verlauf im Hintergrund.'} : null, usable.length > 1 ? {key: 'compare', name: 'Vergleich', desc: 'Mehrere Dienste untereinander, zum Beispiel alle DNS-Filter.'} : null,
      hasHa ? {key: 'weather', name: 'Wetter', desc: 'Aktuell und Vorhersage aus Home Assistant.'} : null, hasHa ? {key: 'calendar', name: 'Kalender', desc: 'Nächste Termine aus Home Assistant.'} : null, hasHa ? {key: 'camera', name: 'Kamera', desc: 'Aktuelles Bild einer Kamera aus Home Assistant.'} : null,
    ].filter(Boolean);
  };
  const titleOf = w => { const d = data.get(w.id); if (w.type === 'value') return d?.label || w.config?.label || 'Einzelwert'; if (w.type === 'compare') { const types = [...new Set(idsOf(w).map(id => integration(id)?.type))]; return types.every(x => DNS.includes(x)) ? 'DNS-Filter' : types.length === 1 && types[0] ? kindOf(types[0]) : 'Vergleich'; } return {calendar: 'Kalender', weather: 'Wetter', camera: 'Kamera'}[w.type]; };

  // ---- Templates for new pages ---------------------------------------------------------------------
  const TEMPLATE_COLS = 150;
  /** Rows from left to right, each filled to the full width; a heading starts a new section. */
  function arrange(items) {
    let y = 0, row = []; const out = [];
    const close = () => {
      if (!row.length) return;
      const wide = row.filter(i => i.w > 20), rest = TEMPLATE_COLS - row.reduce((n, i) => n + i.w + 2, -2);
      if (wide.length) {
        // One tile alone gets half the page, several share all of it and end at the same height.
        const sum = wide.reduce((n, i) => n + i.w, 0), extra = wide.length > 1 ? rest : Math.min(rest, Math.max(0, 74 - sum)); let given = 0;
        wide.forEach((i, n) => { const add = n === wide.length - 1 ? extra - given : Math.floor(extra * i.w / sum); given += add; i.w += add; });
        const h = Math.max(...wide.map(i => i.type === 'camera' ? Math.min(44, Math.round(i.w * .56)) : i.h)); wide.forEach(i => { i.h = h; });
      }
      let x = 0; for (const i of row) { out.push({...i, x, y}); x += i.w + 2; }
      y += Math.max(...row.map(i => i.h)) + 2; row = [];
    };
    for (const i of items) {
      if (i.type === 'heading') { close(); out.push({...i, x: 0, y, w: TEMPLATE_COLS, h: 5}); y += 6; continue; }
      if (row.reduce((n, r) => n + r.w + 2, i.w) > TEMPLATE_COLS) close();
      row.push({...i});
    }
    close();
    // A heading without anything below it says nothing.
    return out.filter((i, n) => i.type !== 'heading' || out[n + 1] && out[n + 1].type !== 'heading');
  }
  function templates() {
    const of = (...types) => integrations().filter(i => types.includes(i.type)), has = type => (state.boot.widgetCatalog || []).some(c => c.type === type), head = title => ({type: 'heading', title: t(title), config: {}});
    const tile = (i, w = 49, h = 24) => ({type: 'integration-summary', title: '', config: {integration_id: i.id}, w, h}), several = list => list.length > 1 ? [{type: 'compare', title: '', config: {integration_ids: list.map(i => i.id)}, w: 49, h: compareHeight(list.map(i => i.id))}] : list.map(i => tile(i));
    const apps = re => (state.boot.apps || []).filter(a => re.test(a.category || '')).slice(0, 16).map(a => ({type: 'app', title: '', config: {app_id: a.id, layout: 'vertical'}, w: 17, h: 12}));
    const number = (i, key, label) => ({type: 'value', title: '', config: {integration_id: i.id, key, label, show_graph: true}, w: 24, h: 14});
    const entities = async (kind, make, max = 1) => { const out = []; for (const i of ha()) { try { for (const e of (await api('integrations/choices', {params: {id: i.id, kind}})).choices.slice(0, max)) out.push(make(i, e)); } catch { /* without this part */ } if (out.length) break; } return out.slice(0, max); };
    const weather = () => entities('weather', (i, e) => ({type: 'weather', title: '', config: {integration_id: i.id, entity_ids: [e.id]}, w: 49, h: 22})), camera = max => entities('camera', (i, e) => ({type: 'camera', title: e.name, config: {integration_id: i.id, entity_ids: [e.id]}, w: 49, h: 30}), max);
    const calendar = async () => { for (const i of ha()) { try { const c = (await api('integrations/choices', {params: {id: i.id, kind: 'calendar'}})).choices; if (c.length) return [{type: 'calendar', title: '', config: {integration_id: i.id, entity_ids: c.slice(0, 6).map(e => e.id), days: 7}, w: 49, h: 30}]; } catch { /* without this part */ } } return []; };
    const ops = has('penguops-health') ? [{type: 'penguops-health', title: '', config: {}, w: 49, h: 24}] : [], clock = {type: 'clock', title: '', config: {}, w: 49, h: 16};
    return [
      {key: 'network', name: 'Netzwerk', ok: of('opnsense', ...DNS, 'npmplus').length || has('ipmanager-summary'), build: async () => [head('Firewall und DNS'), ...of('opnsense').map(i => tile(i, 49, 30)), ...several(of(...DNS)), ...of('npmplus').map(i => tile(i)), ...(has('ipmanager-summary') ? [{type: 'ipmanager-summary', title: '', config: {}, w: 30, h: 14}] : []), head('Geräte'), ...apps(/netz|network|router|switch|wlan|wifi|access|dns/i)]},
      {key: 'server', name: 'Server', ok: of('proxmox', 'pbs', 'docker', 'portainer', 'zabbix').length, build: async () => [head('Zustand'), ...ops, ...of('zabbix').map(i => tile(i, 62, 24)), head('Virtualisierung und Backup'), ...of('proxmox').flatMap(i => [tile(i), number(i, 'cpu', 'CPU'), number(i, 'memory', 'RAM')]), ...of('pbs').map(i => tile(i, 62, 24)), head('Container'), ...several(of('docker', 'portainer')), head('Apps'), ...apps(/server|proxmox|virtual|docker|backup|nas|storage/i)]},
      {key: 'smarthome', name: 'Smart Home', ok: ha().length, build: async () => [head('Heute'), ...await weather(), ...await calendar(), head('Kameras'), ...await camera(3), head('Apps'), ...apps(/smart|home|haus/i)]},
      {key: 'wall', name: 'Wandtablet', ok: true, build: async () => [clock, ...await weather(), ...ops, ...await calendar(), ...await camera(2)]},
    ].filter(x => x.ok);
  }
  const buildTemplate = async key => arrange(await templates().find(x => x.key === key).build());

  const RENDER = {value: valueHtml, compare: compareHtml, calendar: calendarHtml, weather: weatherHtml};
  return {poll, paint, problems, openService, openEntity, mountTile, fill, camera, catalog, kindOf, titleOf, templates, buildTemplate, TEMPLATE_COLS,
    types: ['value', 'compare', 'calendar', 'weather', 'camera'], configure: (type, w = null) => DIALOGS[type](w),
    render: (w, d) => RENDER[d.kind]?.(w, d) ?? null};
};
