(() => {
'use strict';
const cfg = window.OPS_CONFIG, root = document.querySelector('#penguOps'), dialog = document.querySelector('#opsDialog');
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const lang = window.PenguI18n?.lang || 'de', locale = lang === 'en' ? 'en-GB' : 'de-DE', t = s => window.PenguI18n ? PenguI18n.t(s) : s;
const num = (v, digits) => Number(v).toLocaleString(locale, {maximumFractionDigits: digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2)});
const val = (v, unit) => num(v) + (unit ? '\u202f' + unit : '');
const clock = s => new Date(s * 1000).toLocaleTimeString(locale, {hour: '2-digit', minute: '2-digit'});
const stamp = s => s ? new Date(s * 1000).toLocaleString(locale, {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '—';
const ago = s => { const d = Math.max(0, Date.now() / 1000 - s); return d < 90 ? 'gerade eben' : d < 5400 ? `seit ${Math.round(d / 60)} Minuten` : d < 129600 ? `seit ${Math.round(d / 3600)} Stunden` : `seit ${Math.round(d / 86400)} Tagen`; };
const span = s => s < 60 ? `${s} Sekunden` : s < 3600 ? (s === 60 ? '1 Minute' : `${s / 60} Minuten`) : s === 3600 ? '1 Stunde' : `${Math.round(s / 3600)} Stunden`;
const every = s => s === 60 ? 'jede Minute' : s === 3600 ? 'jede Stunde' : `alle ${span(s)}`;
const why = (service, text) => lang === 'en' ? `Why does ${service} report: ${t(text)}? What is the cause, and what can I do about it?` : `Warum meldet ${service}: ${text}? Was ist die Ursache, und was kann ich tun?`;
const suggestion = s => { const text = s.message ? why(s.name, s.message) : t(s.text); return `<button type="button" data-no-i18n data-suggest="${esc(text)}">${esc(s.message ? text.replace(/\? .*$/, '?') : text)}</button>`; };
const STATUS = {healthy: ['✓', 'In Ordnung'], warning: ['!', 'Hinweis'], critical: ['✕', 'Kritisch'], offline: ['✕', 'Nicht erreichbar'], unknown: ['?', 'Keine Daten'], maintenance: ['⏸', 'Wartung'], info: ['↗', 'Ausblick']};
const badge = s => `<span class="ops-badge ${s}"><i aria-hidden="true">${STATUS[s][0]}</i>${STATUS[s][1]}</span>`;
const PROVIDERS = {ollama: 'Ollama (lokal)', openai: 'OpenAI', anthropic: 'Claude (Anthropic)', gemini: 'Google Gemini', ionos: 'IONOS AI Model Hub', xai: 'xAI'};

let tab = '', report = null, settings = null, sparksAt = 0;
const chat = {list: [], suggestions: [], open: null, id: '', timer: 0, scope: ''};
const history = {service: '', range: '24h', table: false, series: null};
const store = {get: k => { try { return localStorage.getItem('penguops.' + k) || ''; } catch { return ''; } }, set: (k, v) => { try { localStorage.setItem('penguops.' + k, v); } catch { /* private mode */ } }};

async function api(action, body) {
  const res = await fetch('api.php?route=addon/penguops/' + action, body === undefined ? {} : {method: 'POST', headers: {'Content-Type': 'application/json', 'X-PenguLab-CSRF': cfg.csrf}, body: JSON.stringify(body)});
  let data;
  try { data = await res.json(); } catch { throw Error('PenguLab antwortet nicht.'); }
  if (!res.ok || !data.ok) throw Error(data.error || 'Anfrage fehlgeschlagen.');
  return data;
}
let noticeTimer = 0;
function notice(text, bad = false) {
  const el = $('#opsNotice');
  clearTimeout(noticeTimer);
  el.textContent = text; el.classList.toggle('bad', bad); el.hidden = !text;
  if (text && !bad) noticeTimer = setTimeout(() => el.hidden = true, 5000);
}
const safely = fn => async (...a) => { try { await fn(...a); } catch (e) { notice(e.message, true); } };
const busy = async (button, fn) => { button.disabled = true; try { await fn(); } catch (e) { notice(e.message, true); } finally { button.disabled = false; } };
const panel = name => $(`[data-panel="${name}"]`);
const name = id => report?.services.find(s => s.id === id)?.name || '';

// ---- Head and situation ----------------------------------------------------------------
function head() {
  const r = report, h = $('#opsHeadline');
  h.textContent = r.headline; h.className = r.level;
  const stale = !r.worker_at || Date.now() / 1000 - r.worker_at > 180;
  $('#opsSub').innerHTML = `<span>${r.assessed} von ${r.total} Diensten bewertet</span>${r.score === null ? '' : ` · <span title="Start bei 100, je kritischem Befund −15, je Hinweis −5">Wert ${r.score} von 100</span>`}${r.worker_at ? ` · <span>Stand ${clock(r.worker_at)}</span>` : ''}${stale ? '<br><strong class="ops-bad">Der Sammler liefert keine neuen Werte. Container neu starten; ohne Docker bin/penguops-worker.php starten.</strong>' : ''}`;
}
function spark(points) {
  if (!points || points.length < 3) return '<span class="ops-spark"></span>';
  const v = points.map(p => p[1]), lo = Math.min(...v), hi = Math.max(...v), range = hi - lo, from = points[0][0], width = points.at(-1)[0] - from || 1;
  if (!range) return '<span class="ops-spark"></span>'; // a value that never changes needs no line
  return `<svg class="ops-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><path d="${points.map((p, i) => `${i ? 'L' : 'M'}${((p[0] - from) / width * 100).toFixed(1)} ${(22 - (p[1] - lo) / range * 20).toFixed(1)}`).join('')}"/></svg>`;
}
const sparks = {};
function lage() {
  const el = panel('lage'), r = report;
  if (!r.total) { el.innerHTML = '<div class="ops-empty"><h2>Noch keine Dienste angebunden</h2><p>PenguOps überwacht die Integrationen, die du in PenguLab eingerichtet hast, zum Beispiel Home Assistant, Proxmox oder OPNsense.</p><a class="btn primary" href="./#integrations">Integration einrichten</a></div>'; return; }
  const rows = r.services.flatMap(s => s.issues.map(i => ({...i, s}))), rank = {critical: 0, warning: 1, info: 2};
  const open = rows.filter(i => i.severity !== 'info').sort((a, b) => rank[a.severity] - rank[b.severity] || b.since - a.since), info = rows.filter(i => i.severity === 'info');
  const row = i => `<li class="ops-finding"><div>${badge(i.severity)}</div><div class="ops-finding-text"><strong data-no-i18n>${esc(i.s.name)}</strong> <span>${esc(i.message)}</span>${i.s.caused_by ? `<small>Folge von ${esc(i.s.caused_by)}</small>` : i.severity !== 'info' ? `<small>${ago(i.since)}</small>` : ''}</div>${cfg.admin ? `<button class="btn" type="button" data-why="${esc(i.s.id)}" data-text="${esc(i.message)}">Warum?</button>` : ''}</li>`;
  el.innerHTML = `${open.length ? `<h2>Braucht Aufmerksamkeit</h2><ul class="ops-findings">${open.map(row).join('')}</ul>` : ''}${info.length ? `<h2>Ausblick</h2><ul class="ops-findings">${info.map(row).join('')}</ul>` : ''}
  <h2>Dienste</h2><div class="ops-grid">${r.services.map(s => {
    const main = s.values.filter(v => v.main).slice(0, 4);
    return `<button type="button" class="ops-card ops-service" data-service="${esc(s.id)}"><span class="ops-service-head"><strong data-no-i18n>${esc(s.name)}</strong>${badge(s.status)}</span>${main.length ? `<span class="ops-values">${main.map(v => `<span class="ops-value"><span class="ops-value-label">${esc(v.label)}</span><span class="ops-value-number">${val(v.value, v.unit)}</span>${spark(sparks[v.id])}</span>`).join('')}</span>` : `<span class="ops-muted">${s.status === 'maintenance' ? 'Während der Wartung wird nichts abgefragt.' : s.status === 'offline' ? 'Sobald der Dienst wieder antwortet, erscheinen hier Werte.' : 'Noch keine Werte.'}</span>`}<span class="ops-foot">${s.observed_at ? `<span>${clock(s.observed_at)}</span> · <span>${every(s.interval)}</span>` : 'Wartet auf die erste Abfrage'}</span></button>`;
  }).join('')}</div>`;
  $$('[data-why]', el).forEach(b => b.onclick = () => ask(why(name(b.dataset.why), b.dataset.text)));
  $$('[data-service]', el).forEach(b => b.onclick = () => { history.service = b.dataset.service; go('verlauf'); });
}
async function refresh() {
  const want = Date.now() - sparksAt > 60000;
  report = (await api('report' + (want ? '&sparks=1' : ''))).report;
  if (want) { sparksAt = Date.now(); for (const s of report.services) Object.assign(sparks, s.sparks); }
  head();
  // Do not redraw while someone tabs through the page.
  if (tab === 'lage' && !panel('lage').contains(document.activeElement)) lage();
}

// ---- Questions ---------------------------------------------------------------------------
/** Safe subset of Markdown. Links stay text: their target could come from a service's data. */
function markdown(text) {
  const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*([^\s*][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>').replace(/!?\[([^\]]*)\]\(([^)\s]+)\)/g, (_, a, b) => a === b ? a : `${a} (${b})`);
  const out = [], lines = text.replace(/\r/g, '').split('\n');
  let list = '';
  const close = () => { if (list) out.push(`</${list}>`); list = ''; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]; let m;
    if (/^\s*```/.test(line)) { close(); const code = []; while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]); out.push(`<pre>${esc(code.join('\n'))}</pre>`); }
    else if (!line.trim()) { if (!/^\s*([-*•]|\d+[.)])\s/.test(lines[i + 1] || '')) close(); }
    else if ((m = line.match(/^#{1,6}\s+(.*)/))) { close(); out.push(`<h3>${inline(m[1])}</h3>`); }
    else if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) {
      close(); const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim())); let html = `<div class="ops-scroll"><table class="ops-table"><thead><tr>${cells(line).map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>`; i++;
      while (/^\s*\|.*\|\s*$/.test(lines[i + 1] || '')) html += `<tr>${cells(lines[++i]).map(c => `<td>${c}</td>`).join('')}</tr>`;
      out.push(html + '</tbody></table></div>');
    } else if ((m = line.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)/))) {
      const kind = /\d/.test(m[2]) ? 'ol' : 'ul';
      if (list !== kind && !(list && m[1].length > 1)) { close(); out.push(kind === 'ol' ? `<ol start="${parseInt(m[2], 10)}">` : '<ul>'); list = kind; }
      out.push(`<li${m[1].length > 1 ? ' class="sub"' : ''}>${inline(m[3])}</li>`);
    } else if (/^\s*([-*_])\1\1+\s*$/.test(line)) { close(); out.push('<hr>'); }
    else { close(); const p = [line]; while (lines[i + 1]?.trim() && !/^\s*(```|#{1,6}\s|\||[-*•]\s|\d+[.)]\s)/.test(lines[i + 1])) p.push(lines[++i]); out.push(`<p>${p.map(inline).join('<br>')}</p>`); }
  }
  close();
  return out.join('');
}
const pending = m => ['queued', 'running'].includes(m.status);
function step(s, running) {
  const args = Object.entries(s.args || {}).filter(([k]) => k !== 'dienst').map(([k, v]) => typeof v === 'string' ? v : `${k}: ${v === true ? 'ja' : v}`).join(', ');
  const title = `<span class="ops-step-icon" aria-hidden="true">${s.ms === null || running && s.ms === undefined ? '…' : s.ok ? '✓' : '!'}</span><span>${esc(s.label)}</span>${s.service ? ` <span class="ops-muted" data-no-i18n>${esc(s.service)}</span>` : ''}${args ? ` <span class="ops-muted ops-step-args" data-no-i18n>${esc(args)}</span>` : ''}`;
  return s.text ? `<details class="ops-step"><summary>${title}</summary><pre>${esc(s.text)}</pre></details>` : `<div class="ops-step">${title}</div>`;
}
function message(m) {
  if (m.role === 'user') return `<div class="ops-msg user" data-no-i18n>${esc(m.content)}</div>`;
  const wait = Date.now() / 1000 - m.created_at, real = m.steps.filter(s => s.tool);
  const steps = m.steps.length ? (pending(m) ? `<div class="ops-steps">${m.steps.map(s => step(s, true)).join('')}</div>` : `<details class="ops-steps" data-steps="${m.id}"><summary>${real.length === 1 ? '1 Abfrage' : `${real.length} Abfragen`} als Grundlage</summary>${m.steps.map(s => step(s)).join('')}</details>`) : '';
  const u = m.usage || {};
  const body = m.status === 'done' ? `<div class="ops-answer" data-no-i18n>${markdown(m.content)}</div>${u.truncated ? '<p class="ops-bad">Die Antwort wurde am Ausgabelimit abgeschnitten. Im KI-Profil lassen sich mehr Ausgabe-Tokens erlauben.</p>' : ''}`
    : m.status === 'failed' ? `<p class="ops-bad">${esc(m.content)}</p>` : m.status === 'cancelled' ? '<p class="ops-muted">Abgebrochen.</p>'
    : `<p class="ops-thinking"><span class="ops-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${m.status === 'queued' ? (wait > 25 ? 'Der KI-Dienst im Container läuft nicht. Container neu starten.' : 'Frage ist eingereiht') : m.steps.some(s => s.ms === null) ? 'Sieht in deinen Diensten nach' : m.steps.length ? 'Wertet die Daten aus' : 'Beginnt'}</span></p>`;
  const foot = m.status === 'done' ? `<div class="ops-msg-foot"><span data-no-i18n>${esc(u.model || '')}</span><span>${num(u.seconds || 0, 0)} Sekunden</span>${u.in ? `<span>${num(u.in + u.out, 0)} Tokens</span>` : ''}<button type="button" class="ops-link" data-copy="${m.id}">Kopieren</button></div>` : '';
  return `<div class="ops-msg assistant">${steps}${body}${foot}</div>`;
}
function fragen() {
  const el = panel('fragen'), profiles = settings?.profiles || [];
  if (settings && !profiles.length) {
    el.innerHTML = `<div class="ops-empty"><h2>Noch keine KI eingerichtet</h2><p>Mit einem lokalen Modell über Ollama bleiben alle Daten in deinem Netz. Anbieter wie Claude, OpenAI, Gemini, IONOS oder xAI gehen auch.</p><button type="button" class="btn primary" data-new-profile>KI einrichten</button></div>`;
    $('[data-new-profile]', el).onclick = () => editProfile(); return;
  }
  if (!$('.ops-chat', el)) {
    el.innerHTML = '<div class="ops-chat"><aside><button type="button" class="btn" data-new>Neue Frage</button><ul class="ops-chats"></ul></aside><div class="ops-chat-main"><div class="ops-thread"></div><div class="ops-compose"><div class="ops-options"></div></div></div></div>';
    $('[data-new]', el).onclick = () => { chat.id = ''; chat.open = null; clearTimeout(chat.timer); fragen(); $('#opsQuestion').focus(); };
  }
  if (askForm.parentElement !== $('.ops-compose', el)) $('.ops-compose', el).prepend(askForm);
  const waiting = chat.open?.messages.some(pending), selected = store.get('profile') || settings?.settings.default_profile, thread = $('.ops-thread', el);
  $('.ops-chats', el).innerHTML = chat.list.map(c => `<li class="${c.id === chat.id ? 'active' : ''}"><button type="button" data-chat="${esc(c.id)}"><span data-no-i18n>${esc(c.title)}</span><small>${c.kind === 'report' ? '<span>Tagesbericht</span> · ' : ''}${stamp(c.updated_at)}</small></button><button type="button" class="ops-x" data-delete="${esc(c.id)}" aria-label="Gespräch löschen" title="Gespräch löschen">×</button></li>`).join('');
  // Opened details stay open while an answer is being built.
  const opened = new Set($$('.ops-step[open] summary,.ops-steps[open]>summary', thread).map(s => s.textContent));
  thread.innerHTML = chat.open ? chat.open.messages.map(message).join('') : `<div class="ops-empty slim"><h2>Was möchtest du wissen?</h2><p>PenguOps sieht live in deinen Diensten nach, bevor es antwortet. Es liest nur und schaltet nichts.</p><div class="ops-chips">${chat.suggestions.map(suggestion).join('')}</div></div>`;
  $$('.ops-step summary,.ops-steps>summary', thread).forEach(s => { if (opened.has(s.textContent)) s.parentElement.open = true; });
  const bar = $('.ops-options', el), state = JSON.stringify([waiting, selected, chat.scope, profiles.map(p => [p.id, p.name, p.model]), settings?.services.length]);
  if (bar.dataset.state !== state) {
    bar.dataset.state = state;
    bar.innerHTML = `<label><span>KI-Profil</span><select id="opsProfile">${profiles.map(p => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''} data-no-i18n>${esc(p.name)}${p.model ? ` · ${esc(p.model)}` : ''}</option>`).join('')}</select></label><label><span>Dienste</span><select id="opsScope"><option value="">alle freigegebenen</option>${(settings?.services || []).filter(s => s.rules.ai && s.rules.enabled).map(s => `<option value="${esc(s.id)}" ${s.id === chat.scope ? 'selected' : ''} data-no-i18n>${esc(s.name)}</option>`).join('')}</select></label>${waiting ? '<button type="button" class="btn" data-cancel>Abbrechen</button>' : ''}`;
    $('[data-cancel]', bar)?.addEventListener('click', safely(async () => { await api('cancel', {id: chat.id}); await openChat(chat.id); }));
    $('#opsProfile').onchange = e => store.set('profile', e.target.value);
    $('#opsScope').onchange = e => chat.scope = e.target.value;
  }
  $$('[data-chat]', el).forEach(b => b.onclick = safely(async () => { await openChat(b.dataset.chat); showLast(); }));
  $$('[data-suggest]', thread).forEach(b => b.onclick = () => ask(b.dataset.suggest));
  $$('[data-delete]', el).forEach(b => b.onclick = safely(async () => { if (!confirm(t('Dieses Gespräch löschen?'))) return; await api('chat-delete', {id: b.dataset.delete}); if (chat.id === b.dataset.delete) { chat.id = ''; chat.open = null; } await chats(); fragen(); }));
  $$('[data-copy]', thread).forEach(b => b.onclick = safely(async () => { await copy(chat.open.messages.find(m => m.id === Number(b.dataset.copy)).content); b.textContent = 'Kopiert'; }));
}
const askForm = $('#opsAsk');
/** The latest question goes to the top of the window, so the answer can be read from its beginning. */
const showLast = () => $$('.ops-msg.user', root).at(-1)?.scrollIntoView({block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth'});
async function copy(text) {
  // The clipboard API needs HTTPS, which many homelabs do not have.
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const a = document.createElement('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select(); document.execCommand('copy'); a.remove();
}
async function chats() { const d = await api('chats'); chat.list = d.chats; chat.suggestions = d.suggestions; chips(); }
function chips() {
  const el = $('#opsChips'); if (!el) return;
  el.hidden = tab === 'fragen' || !settings?.profiles.length;
  el.innerHTML = chat.suggestions.slice(0, 5).map(suggestion).join('');
  $$('[data-suggest]', el).forEach(b => b.onclick = () => ask(b.dataset.suggest));
}
async function openChat(id) {
  clearTimeout(chat.timer);
  const d = await api('chat&id=' + encodeURIComponent(id));
  chat.id = id; chat.open = d.chat;
  if (tab === 'fragen') fragen();
  if (d.chat.messages.some(pending)) chat.timer = setTimeout(safely(() => chat.id === id ? openChat(id) : null), 900);
  else if (chat.waiting === id) { chat.waiting = ''; await chats(); if (tab === 'fragen') fragen(); }
}
const ask = safely(async question => {
  question = question.trim(); if (!question) return;
  await loadSettings();
  if (!settings.profiles.length) { go('fragen'); return; }
  const id = $('#opsProfile')?.value || store.get('profile'), profile = settings.profiles.find(p => p.id === id) || settings.profiles.find(p => p.id === settings.settings.default_profile) || settings.profiles[0];
  if (!profile.model) { notice('Im KI-Profil fehlt noch das Modell.', true); editProfile(profile); return; }
  if (!profile.live_ok && !await consent(profile)) return;
  const d = await api('ask', {question, profile: profile.id, chat: tab === 'fragen' ? chat.id : '', scope: tab === 'fragen' && chat.scope ? [chat.scope] : []});
  const input = $('#opsQuestion'); input.value = ''; grow(input);
  chat.id = chat.waiting = d.chat;
  await chats(); go('fragen'); await openChat(d.chat); if (tab !== 'fragen') await open('fragen'); showLast();
});
function consent(profile) {
  return new Promise(resolve => {
    let ok = false;
    show(`<h2>Live-Daten an ${esc(PROVIDERS[profile.provider])} senden?</h2><p>Damit die KI Ursachen findet, fragt PenguOps deine Dienste ab und schickt die Ergebnisse an <strong data-no-i18n>${esc(new URL(profile.base_url).host)}</strong>.</p><p>Darin stehen Dienst- und Gerätenamen, IP-Adressen und Messwerte, je nach Frage auch aufgerufene Domains aus Pi-hole oder AdGuard sowie Schaltzeiten und Personen aus Home Assistant. Passwörter, Tokens und API-Keys entfernt PenguOps vorher.</p><p>Welche Dienste die KI benutzen darf, legst du unter „Dienste“ fest. Die Freigabe gilt für dieses KI-Profil und lässt sich in den Einstellungen zurücknehmen.</p><div class="ops-actions"><button type="button" class="btn primary" data-yes>Erlauben und fragen</button><button type="button" class="btn" data-close>Abbrechen</button></div>`);
    $('[data-yes]', dialog).onclick = e => busy(e.target, async () => { await api('profile-consent', {id: profile.id, ok: true}); profile.live_ok = true; ok = true; dialog.close(); });
    dialog.addEventListener('close', () => resolve(ok), {once: true});
  });
}

// ---- History -------------------------------------------------------------------------------
const RANGES = {'3h': '3 Stunden', '24h': '24 Stunden', '7d': '7 Tage', '30d': '30 Tage', '1y': '1 Jahr'};
function scale(points, unit) {
  let lo = Math.min(...points.map(p => p[2])), hi = Math.max(...points.map(p => p[3]));
  if (unit === '%' && hi > 50) return [0, 100];
  if (lo >= 0 && (lo < hi * .5 || hi === lo)) lo = 0; else { const pad = (hi - lo || Math.abs(hi) * .1 || 1) * .15; lo -= pad; }
  const raw = (hi - lo || 1) / 2, mag = 10 ** Math.floor(Math.log10(raw)), nice = [1, 2, 2.5, 5, 10].find(n => n * mag >= raw) * mag;
  lo = lo === 0 ? 0 : Math.floor(lo / nice) * nice;
  const steps = Math.max(1, Math.ceil((hi - lo) / nice - 1e-9)); return [lo, lo + nice * steps];
}
function chart(el, s, points, from, to) {
  const [lo, hi] = scale(points, s.unit), x = v => (v - from) / (to - from) * 100, y = v => 100 - (v - lo) / (hi - lo || 1) * 100;
  const gaps = points.slice(1).map((p, i) => p[0] - points[i][0]).sort((a, b) => a - b), gap = (gaps[Math.floor(gaps.length / 2)] || 60) * 3.5;
  let line = '', area = [], run = [];
  points.forEach((p, i) => { const jump = i && p[0] - points[i - 1][0] > gap; if (jump) { area.push(run); run = []; } line += `${!i || jump ? 'M' : 'L'}${x(p[0]).toFixed(2)} ${y(p[1]).toFixed(2)}`; run.push(p); }); area.push(run);
  const band = points.some(p => p[3] - p[2] > (hi - lo) * .01) ? area.filter(a => a.length > 1).map(a => 'M' + a.map(p => `${x(p[0]).toFixed(2)} ${y(p[3]).toFixed(2)}`).join('L') + 'L' + [...a].reverse().map(p => `${x(p[0]).toFixed(2)} ${y(p[2]).toFixed(2)}`).join('L') + 'Z').join('') : '';
  const long = to - from > 172800, label = v => long ? new Date(v * 1000).toLocaleDateString(locale, {day: '2-digit', month: '2-digit'}) : clock(v), mid = (from + to) / 2;
  el.innerHTML = `<div class="ops-plot" tabindex="0" role="img" aria-label="${esc(t(s.label))}: ${val(points.at(-1)[1], s.unit)}, ${val(Math.min(...points.map(p => p[2])), s.unit)} – ${val(Math.max(...points.map(p => p[3])), s.unit)}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="grid" d="M0 0H100M0 50H100M0 100H100"/>${band ? `<path class="band" d="${band}"/>` : ''}<path class="line" d="${line}"/></svg><span class="tick" style="top:0">${num(hi)}</span><span class="tick" style="top:50%">${num((hi + lo) / 2)}</span><span class="tick" style="top:100%">${num(lo)}</span><i class="cross" hidden></i><i class="dot" hidden></i><div class="tip" hidden></div></div><div class="ops-xaxis"><span>${label(from)}</span><span>${label(mid)}</span><span>${label(to)}</span></div>`;
  const plot = $('.ops-plot', el), cross = $('.cross', el), dot = $('.dot', el), tip = $('.tip', el); let at = points.length - 1;
  const mark = i => { at = Math.max(0, Math.min(points.length - 1, i)); const p = points[at], left = x(p[0]); cross.style.left = dot.style.left = left + '%'; dot.style.top = y(p[1]) + '%'; tip.innerHTML = `<strong>${val(p[1], s.unit)}</strong><span>${stamp(p[0])}</span>${p[3] - p[2] > 1e-9 ? `<span>${num(p[2])} – ${num(p[3])}</span>` : ''}`; tip.style.left = left + '%'; tip.style.transform = `translate(${left > 60 ? 'calc(-100% - 10px)' : '10px'},0)`; cross.hidden = dot.hidden = tip.hidden = false; };
  const hide = () => cross.hidden = dot.hidden = tip.hidden = true;
  plot.onpointermove = e => { const b = plot.getBoundingClientRect(), v = from + (e.clientX - b.left) / b.width * (to - from); let best = 0; points.forEach((p, i) => { if (Math.abs(p[0] - v) < Math.abs(points[best][0] - v)) best = i; }); mark(best); };
  plot.onpointerleave = hide; plot.onblur = hide; plot.onfocus = () => { if (plot.matches(':focus-visible')) mark(at); };
  plot.onkeydown = e => { const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (d) { e.preventDefault(); mark(at + d); } };
}
async function verlauf() {
  const el = panel('verlauf'), mine = `${history.service}|${history.range}`;
  if (!$('.ops-history-bar', el)) el.innerHTML = '<div class="ops-history-bar"></div><div class="ops-charts"></div><div class="ops-log"></div>';
  const bar = $('.ops-history-bar', el);
  bar.innerHTML = `<label>Dienst<select><option value="">Wichtigste Werte aller Dienste</option>${report.services.map(s => `<option value="${esc(s.id)}" ${s.id === history.service ? 'selected' : ''} data-no-i18n>${esc(s.name)}</option>`).join('')}</select></label><div class="ops-segment" role="group" aria-label="Zeitraum">${Object.entries(RANGES).map(([k, v]) => `<button type="button" data-range="${k}" aria-pressed="${k === history.range}">${v}</button>`).join('')}</div><button type="button" class="btn" data-table aria-pressed="${history.table}">Als Tabelle</button>`;
  $('select', bar).onchange = safely(async e => { history.service = e.target.value; await verlauf(); });
  $$('[data-range]', bar).forEach(b => b.onclick = safely(async () => { history.range = b.dataset.range; await verlauf(); }));
  $('[data-table]', bar).onclick = safely(async () => { history.table = !history.table; await verlauf(); });
  const mainIds = new Set(report.services.flatMap(s => s.values.filter(v => v.main).map(v => v.id)));
  const all = (await api('series')).series, wanted = all.filter(s => history.service ? s.integration_id === history.service : mainIds.has(Number(s.id)));
  const box = $('.ops-charts', el), data = {}; let from = 0, to = 0;
  for (let i = 0; i < wanted.length; i += 24) { const d = await api(`points&range=${history.range}&s=${wanted.slice(i, i + 24).map(s => s.id).join(',')}`); Object.assign(data, d.points); from = d.from; to = d.to; }
  if (mine !== `${history.service}|${history.range}` || tab !== 'verlauf') return;
  const drawn = wanted.filter(s => data[s.id]?.length > 1);
  box.innerHTML = drawn.map(s => `<article class="ops-card ops-chart"><header><span>${history.service ? '' : `<strong data-no-i18n>${esc(name(s.integration_id))}</strong> `}<span>${esc(s.label)}</span></span><b>${val(data[s.id].at(-1)[1], s.unit)}</b></header><div data-chart="${s.id}"></div></article>`).join('') || `<div class="ops-empty slim"><h2>Noch kein Verlauf</h2><p>PenguOps zeichnet seit dem Update auf Version 2.13.0 auf. Nach ein paar Minuten erscheinen hier die ersten Linien.</p></div>`;
  for (const s of drawn) {
    const target = $(`[data-chart="${s.id}"]`, box), points = data[s.id];
    if (!history.table) { chart(target, s, points, from, to); continue; }
    const skip = Math.ceil(points.length / 40);
    target.innerHTML = `<div class="ops-scroll tall"><table class="ops-table"><thead><tr><th>Zeit</th><th>Mittelwert</th><th>Tiefst</th><th>Höchst</th></tr></thead><tbody>${points.filter((_, i) => i % skip === 0 || i === points.length - 1).reverse().map(p => `<tr><td>${stamp(p[0])}</td><td>${num(p[1])}</td><td>${num(p[2])}</td><td>${num(p[3])}</td></tr>`).join('')}</tbody></table></div>`;
  }
  const names = new Map(report.services.map(s => [s.id, s.name])), log = report.incidents.filter(i => names.has(i.integration_id) && (!history.service || i.integration_id === history.service)).slice(0, 80);
  $('.ops-log', el).innerHTML = `<h2>Befunde</h2>${log.length ? `<div class="ops-card ops-scroll"><table class="ops-table"><thead><tr><th>Befund</th><th>Beginn</th><th>Ende</th></tr></thead><tbody>${log.map(i => `<tr><td>${badge(i.severity)} <strong data-no-i18n>${esc(names.get(i.integration_id))}</strong> <span>${esc(i.message)}</span></td><td>${stamp(i.first_seen)}</td><td>${i.resolved_at ? stamp(i.resolved_at) : 'offen'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="ops-muted">Noch keine Befunde.</p>'}`;
}

// ---- Services --------------------------------------------------------------------------------
async function loadSettings(force = false) { if (!settings || force) settings = await api('settings'); return settings; }
// Help sits behind the info button. A leading "!" marks what must be seen before deciding, HTML stays below the field.
const info = (text, example = '') => window.PenguHelp.button(text, example), below = help => /^!|</.test(help);
const field = (label, control, help = '', wide = false, example = '') => `<div class="ops-field${wide ? ' wide' : ''}"><label>${label}${below(help) ? '' : info(help, example)}</label>${control}${below(help) ? `<small>${help.replace(/^!/, '')}</small>` : ''}</div>`;
const check = (key, on, label, help = '') => `<label class="ops-check"><input type="checkbox" name="${key}" ${on ? 'checked' : ''}><span><b>${label}</b>${below(help) ? `<small>${help.replace(/^!/, '')}</small>` : info(help)}</span></label>`;
const options = (list, current) => list.map(([v, l, raw]) => `<option value="${esc(v)}" ${String(v) === String(current) ? 'selected' : ''}${raw ? ' data-no-i18n' : ''}>${esc(l)}</option>`).join('');
function dienste() {
  const el = panel('dienste'), open = new Set($$('details.ops-rule[open]', el).map(d => d.dataset.id));
  el.innerHTML = `<p class="ops-muted ops-lead">Lege für jeden Dienst fest, wie oft PenguOps ihn abfragt, wann es sich meldet und was die KI darf. Änderungen gelten ab der nächsten Abfrage.</p>${settings.services.map(s => {
    const r = s.rules, live = report?.services.find(x => x.id === s.id), now = Date.now() / 1000, own = r.prompt !== '';
    const facts = !r.enabled ? ['Wird nicht überwacht'] : [r.maintenance_until > now ? `Wartung bis ${stamp(r.maintenance_until)}` : every(r.interval), r.ai ? (own ? 'KI mit eigenem Hinweis' : 'KI') : 'ohne KI', r.notify ? '' : 'keine Meldungen'].filter(Boolean);
    return `<details class="ops-card ops-rule" data-id="${esc(s.id)}" ${open.has(s.id) ? 'open' : ''}><summary><strong data-no-i18n>${esc(s.name)}</strong><span class="ops-muted">${facts.map(f => `<span>${f}</span>`).join(' · ')}</span>${live ? badge(live.status) : ''}</summary>
    <form><fieldset><legend>Abfrage</legend>${check('enabled', r.enabled, 'Überwachen')}${check('history', r.history, 'Verlauf aufzeichnen', 'Nur Zahlen, keine Protokolle.')}${field('Abfrageintervall', `<select name="interval">${options(settings.intervals.map(i => [i, every(i)]), r.interval)}</select>`, 'Läuft im Hintergrund, auch wenn niemand das Dashboard offen hat.')}${field('Wartung', `<select name="maintenance">${options([['keep', r.maintenance_until > now ? `läuft bis ${stamp(r.maintenance_until)}` : 'keine'], ...(r.maintenance_until > now ? [['0', 'jetzt beenden']] : []), ['3600', '1 Stunde ab jetzt'], ['14400', '4 Stunden ab jetzt'], ['86400', '1 Tag ab jetzt'], ['604800', '7 Tage ab jetzt']], 'keep')}</select>`, 'Solange wird nichts abgefragt und nichts gemeldet.')}</fieldset>
    <fieldset><legend>Befunde</legend>${check('notify', r.notify, 'Meldungen aufs Handy', 'Den Weg legst du unter „Einstellungen“ fest.')}${field('Hinweis ab %', `<input name="warning" type="number" min="1" max="99" value="${r.warning}" required>`, 'Gilt für Auslastung von Prozessor, Arbeitsspeicher und Speicherplatz.')}${field('Kritisch ab %', `<input name="critical" type="number" min="2" max="100" value="${r.critical}" required>`, 'Muss über dem Wert für den Hinweis liegen.')}${field('Hängt ab von', `<select name="depends_on"><option value="">nichts</option>${options(settings.services.filter(x => x.id !== s.id).map(x => [x.id, x.name, 1]), r.depends_on)}</select>`, 'Fällt der andere Dienst aus, gilt dieser hier als Folge und meldet sich nicht extra.')}${['proxmox', 'docker', 'portainer'].includes(s.type) ? field('Muss immer laufen, eine ID pro Zeile', `<textarea name="required" rows="3" data-no-i18n>${esc(r.required.join('\n'))}</textarea>`, {proxmox: 'Die Nummer der VM oder des Containers. Läuft eine davon nicht, meldet sich PenguOps.', docker: 'Der Name des Containers. Läuft einer davon nicht, meldet sich PenguOps.', portainer: 'Umgebungs-ID, Doppelpunkt, Name des Containers. Läuft einer davon nicht, meldet sich PenguOps.'}[s.type], true, {proxmox: '100', docker: 'paperless', portainer: '1:paperless'}[s.type]) : ''}${s.type === 'homeassistant' ? `<div class="ops-field wide"><label>Beobachtete Entitäten${info('Höchstens 20. PenguOps meldet, wenn eine davon nicht verfügbar ist, und zeichnet Zahlenwerte auf.')}</label><ul class="ops-entities">${r.entities.map(e => `<li data-entity="${esc(e)}"><code>${esc(e)}</code><button type="button" class="ops-x" aria-label="Entfernen" title="Entfernen">×</button></li>`).join('')}</ul><input type="search" data-entity-search placeholder="Entität suchen und hinzufügen" autocomplete="off"><div class="ops-suggest" hidden></div></div>${field('Meldung erst nach', `<select name="entity_grace">${options([[0, 'sofort'], [60, '1 Minute'], [300, '5 Minuten'], [900, '15 Minuten'], [3600, '1 Stunde']].concat([0, 60, 300, 900, 3600].includes(r.entity_grace) ? [] : [[r.entity_grace, span(r.entity_grace)]]), r.entity_grace)}</select>`)}` : ''}</fieldset>
    <fieldset><legend>KI</legend>${check('ai', r.ai, 'Die KI darf diesen Dienst abfragen', 'Nur lesend.')}${s.tools.some(x => x.logs) ? check('ai_logs', r.ai_logs, 'Auch Protokolle lesen', '!Protokolle können private Inhalte enthalten. Erkennbare Zugangsdaten werden entfernt.') : ''}${field('Hinweise für die KI', `<textarea name="prompt" rows="7" maxlength="4000" data-no-i18n>${esc(r.prompt || s.prompt)}</textarea>`, `So soll die KI diesen Dienst beurteilen. Ergänze zum Beispiel, was bei dir normal ist. <button type="button" class="ops-link" data-reset ${own ? '' : 'hidden'}>Vorgabe wiederherstellen</button>`, true)}<div class="ops-field wide"><label>Abfrage ausprobieren${info('Zeigt genau das, was die KI zu sehen bekäme.')}</label><div class="ops-try"><select data-tool aria-label="Abfrage">${s.tools.map(x => `<option value="${esc(x.name)}">${esc(x.label)}</option>`).join('')}</select><span data-args data-no-i18n></span><button type="button" class="btn" data-run>Ausführen</button></div><pre data-result hidden></pre></div></fieldset>
    <div class="ops-actions"><button class="btn primary" type="submit">Speichern</button><button class="btn" type="button" data-collect>Jetzt abfragen</button></div></form></details>`;
  }).join('') || '<div class="ops-empty"><h2>Noch keine Dienste angebunden</h2></div>'}`;
  $$('details.ops-rule', el).forEach(d => {
    const s = settings.services.find(x => x.id === d.dataset.id), form = $('form', d), prompt = form.elements.prompt, reset = $('[data-reset]', d);
    const lines = k => (form.elements[k]?.value || '').split('\n').map(x => x.trim()).filter(Boolean);
    form.onsubmit = e => { e.preventDefault(); busy($('[type=submit]', form), async () => {
      const f = form.elements, m = f.maintenance.value;
      await api('rules', {id: s.id, rules: {enabled: f.enabled.checked, history: f.history.checked, interval: Number(f.interval.value), notify: f.notify.checked, warning: Number(f.warning.value), critical: Number(f.critical.value), depends_on: f.depends_on.value, required: f.required ? lines('required') : s.rules.required, entities: $('.ops-entities', d) ? $$('[data-entity]', d).map(x => x.dataset.entity) : s.rules.entities, entity_grace: Number(f.entity_grace?.value ?? s.rules.entity_grace), ai: f.ai.checked, ai_logs: f.ai_logs?.checked ?? s.rules.ai_logs, prompt: prompt.value, maintenance_until: m === 'keep' ? s.rules.maintenance_until : m === '0' ? 0 : Math.floor(Date.now() / 1000) + Number(m)}});
      await loadSettings(true); await refresh(); dienste(); notice(t('Gespeichert:') + ' ' + s.name);
    }); };
    prompt.oninput = () => reset.hidden = prompt.value.trim() === s.prompt.trim();
    reset.onclick = () => { prompt.value = s.prompt; reset.hidden = true; prompt.focus(); };
    $('[data-collect]', d).onclick = e => busy(e.target, async () => { await api('collect', {id: s.id}); await refresh(); const live = report.services.find(x => x.id === s.id); notice(live?.issues[0] ? `${s.name}: ${t(live.issues[0].message)}` : t('Abgefragt, keine Auffälligkeiten.')); });
    const tool = $('[data-tool]', d), args = $('[data-args]', d), result = $('[data-result]', d);
    const inputs = () => { const x = s.tools.find(y => y.name === tool.value); args.innerHTML = Object.entries(Array.isArray(x.params) ? {} : x.params).map(([k, p]) => p.enum ? `<select data-arg="${esc(k)}" aria-label="${esc(k)}" data-no-i18n><option value="">${esc(k)}</option>${p.enum.map(v => `<option>${esc(v)}</option>`).join('')}</select>` : p.type === 'boolean' ? `<label class="ops-inline"><input type="checkbox" data-arg="${esc(k)}"> <span>${esc(k)}</span></label>` : `<input data-arg="${esc(k)}" type="${p.type === 'integer' ? 'number' : 'text'}" placeholder="${esc(k)}${x.required.includes(k) ? ' *' : ''}" title="${esc(p.description || '')}">`).join(''); result.hidden = true; };
    tool.onchange = inputs; inputs();
    $('[data-run]', d).onclick = e => busy(e.target, async () => { const a = {}; $$('[data-arg]', args).forEach(i => { const v = i.type === 'checkbox' ? i.checked : i.value.trim(); if (v !== '' && v !== false) a[i.dataset.arg] = v; }); result.hidden = false; result.textContent = '…'; const r = (await api('tool-test', {id: s.id, tool: tool.value, args: a})).result; result.textContent = `${r.text}\n\n${r.ms} ms`; });
    entities(d, s);
  });
}
function entities(d, s) {
  const input = $('[data-entity-search]', d); if (!input) return;
  const list = $('.ops-entities', d), box = $('.ops-suggest', d); let timer = 0;
  const wire = li => $('.ops-x', li).onclick = () => li.remove();
  $$('li', list).forEach(wire);
  input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('button', box)?.click(); } if (e.key === 'Escape') box.hidden = true; };
  input.oninput = () => { clearTimeout(timer); if (input.value.trim().length < 2) { box.hidden = true; return; } timer = setTimeout(safely(async () => {
    const found = (await api(`entities&id=${encodeURIComponent(s.id)}&q=${encodeURIComponent(input.value.trim())}`)).entities;
    box.hidden = false; box.innerHTML = found.map(e => `<button type="button" data-id="${esc(e.id)}" data-no-i18n><span>${esc(e.name)}</span><small>${esc(e.id)} · ${esc(e.state)} ${esc(e.unit)}</small></button>`).join('') || '<span class="ops-muted">Nichts gefunden</span>';
    $$('button', box).forEach(b => b.onclick = () => { if (![...list.children].some(li => li.dataset.entity === b.dataset.id)) { const li = document.createElement('li'); li.dataset.entity = b.dataset.id; li.innerHTML = `<code>${esc(b.dataset.id)}</code><button type="button" class="ops-x" aria-label="Entfernen" title="Entfernen">×</button>`; list.append(li); wire(li); } input.value = ''; box.hidden = true; input.focus(); });
  }), 250); };
}

// ---- Settings --------------------------------------------------------------------------------
function einstellungen() {
  const el = panel('einstellungen'), s = settings.settings, n = s.notify, ha = settings.services.filter(x => x.type === 'homeassistant'), mb = settings.history_bytes / 1048576;
  const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
  el.innerHTML = `
  <section class="ops-card"><div class="ops-row"><h2>KI-Profile</h2><button type="button" class="btn primary" data-add>Profil hinzufügen</button></div>
    ${settings.profiles.length ? `<ul class="ops-profiles">${settings.profiles.map(p => `<li><div><strong data-no-i18n>${esc(p.name)}</strong><small><span>${PROVIDERS[p.provider]}</span> · <span ${p.model ? 'data-no-i18n' : ''}>${esc(p.model || 'noch kein Modell gewählt')}</span></small><small>${p.local ? 'Daten bleiben in deinem Netz.' : p.live_ok ? 'Live-Daten dürfen gesendet werden.' : 'Vor der ersten Frage wird um Freigabe gebeten.'}</small></div>${p.id === s.default_profile ? '<span class="ops-badge healthy">Standard</span>' : `<button type="button" class="btn" data-default="${esc(p.id)}">Als Standard</button>`}<button type="button" class="btn" data-edit="${esc(p.id)}">Bearbeiten</button></li>`).join('')}</ul>` : '<p class="ops-muted">Noch kein Profil. Für Ollama außerhalb des Containers die Adresse des Servers eintragen, nicht 127.0.0.1.</p>'}</section>
  <form class="ops-card" data-form="knowledge"><h2>Was die KI über dein Homelab wissen soll</h2><p class="ops-muted">Welcher Server macht was, was läuft nachts, welche Eigenheiten sind normal? Keine Passwörter eintragen. ${info('Geht bei jeder Frage mit an die KI. Kurze Sätze genügen.', 'Backups laufen täglich um 2 Uhr. Der NAS lädt sonntags in die Cloud hoch, dann ist der Upload ausgelastet.')}</p><textarea name="knowledge" rows="6" maxlength="6000" aria-label="Wissen über dein Homelab" data-no-i18n>${esc(s.knowledge)}</textarea>
    <div class="ops-form">${field('Zeitzone', zones.length ? `<select name="timezone" data-no-i18n>${options([['', 'Standard des Containers'], ...zones.map(z => [z, z])], s.timezone)}</select>` : `<input name="timezone" value="${esc(s.timezone)}">`)}${field('Nachfragen je Frage', `<input name="max_rounds" type="number" min="1" max="12" value="${s.max_rounds}">`, 'So oft darf die KI weitere Daten abrufen, bevor sie antworten muss.')}</div><button class="btn primary" type="submit">Speichern</button></form>
  <form class="ops-card" data-form="notify"><h2>Meldungen aufs Handy</h2>${settings.notify_error ? `<p class="ops-bad">Letzte Meldung fehlgeschlagen: <span>${esc(settings.notify_error)}</span></p>` : ''}
    <div class="ops-form">${field('Weg', `<select name="channel">${options([['', 'aus'], ['homeassistant', 'Home-Assistant-App'], ['ntfy', 'ntfy']], n.channel)}</select>`)}
    <div class="ops-sub" data-channel="homeassistant">${ha.length ? field('Home Assistant', `<select name="ha_integration">${options(ha.map(x => [x.id, x.name, 1]), n.ha_integration)}</select>`) + field('Gerät', `<select name="ha_service" data-no-i18n>${n.ha_service ? `<option value="${esc(n.ha_service)}">${esc(n.ha_service)}</option>` : ''}</select>`, 'Die Home-Assistant-App muss auf dem Handy angemeldet sein.') : '<p class="ops-muted">Dafür muss Home Assistant als Integration eingerichtet sein.</p>'}</div>
    <div class="ops-sub" data-channel="ntfy">${field('Adresse mit Thema', `<input name="ntfy_url" type="url" value="${esc(n.ntfy_url)}">`, '!Ein öffentliches Thema kann jeder mitlesen, der den Namen kennt.')}${field('Zugriffstoken', `<input name="ntfy_token" type="password" autocomplete="new-password" placeholder="${n.has_token ? 'gespeichert, leer lassen zum Behalten' : ''}">`, 'Nur bei geschützten Themen nötig.')}</div>
    ${field('Melden ab', `<select name="min_severity">${options([['critical', 'Kritisch'], ['warning', 'Hinweis'], ['info', 'Ausblick']], n.min_severity)}</select>`, 'Ausblick bedeutet: Es ist noch nichts passiert, aber zum Beispiel wird ein Datenspeicher in wenigen Tagen voll.')}${field('Erst melden, wenn es anhält', `<select name="delay">${options([[0, 'sofort'], [60, '1 Minute'], [120, '2 Minuten'], [300, '5 Minuten'], [900, '15 Minuten'], [3600, '1 Stunde']], n.delay)}</select>`, 'Verhindert Meldungen über Aussetzer, die sich von selbst erledigen.')}${field('Ruhe von', `<input name="quiet_from" type="time" value="${esc(n.quiet_from)}">`, 'In dieser Zeit kommt nichts aufs Handy. Was dann noch offen ist, folgt danach.')}${field('Ruhe bis', `<input name="quiet_to" type="time" value="${esc(n.quiet_to)}">`)}</div>
    ${check('quiet_critical', n.quiet_critical, 'Kritisches auch während der Ruhezeit')}${check('recovery', n.recovery, 'Auch melden, wenn wieder alles in Ordnung ist')}
    <h3>Tagesbericht</h3><div class="ops-form">${field('Uhrzeit', `<input name="report_time" type="time" value="${esc(n.report_time)}">`, 'Leer lassen für keinen Bericht.')}</div>${check('report_ai', n.report_ai, 'Von der KI zusammenfassen lassen', 'Nutzt das Standardprofil. Ohne KI kommt eine Liste der offenen Befunde.')}
    <div class="ops-actions"><button class="btn primary" type="submit">Speichern</button><button type="button" class="btn" data-test>Speichern und Testmeldung senden</button></div></form>
  <form class="ops-card" data-form="storage"><h2>Speicherplatz des Verlaufs</h2><p><strong>${num(mb, 1)} MB</strong> von höchstens ${s.history_mb} MB belegt.</p>${settings.disk_low ? '<p class="ops-bad">Auf dem Datenträger sind weniger als 300 MB frei. Der Verlauf pausiert, bis wieder Platz ist.</p>' : ''}<meter min="0" max="${s.history_mb}" value="${mb}" aria-label="Belegt"></meter><p class="ops-muted">Minutenwerte bleiben 48 Stunden, Viertelstunden 30 Tage, Tageswerte ein Jahr. Ist die Obergrenze erreicht, fallen die ältesten Werte zuerst weg.</p><div class="ops-form">${field('Obergrenze in MB', `<input name="history_mb" type="number" min="20" max="5000" value="${s.history_mb}">`, 'Mehr Platz braucht der Verlauf nie. Die Datei liegt im Datenordner von PenguLab.')}</div><div class="ops-actions"><button class="btn primary" type="submit">Speichern</button><button type="button" class="btn danger" data-clear>Verlauf löschen</button></div></form>`;
  const done = async () => { await loadSettings(true); einstellungen(); notice('Gespeichert.'); }, form = k => $(`[data-form="${k}"]`, el);
  $('[data-add]', el).onclick = () => editProfile();
  $$('[data-edit]', el).forEach(b => b.onclick = () => editProfile(settings.profiles.find(p => p.id === b.dataset.edit)));
  $$('[data-default]', el).forEach(b => b.onclick = () => busy(b, async () => { store.set('profile', ''); await api('settings-save', {default_profile: b.dataset.default}); await done(); }));
  form('knowledge').onsubmit = e => { e.preventDefault(); const f = e.target.elements; busy(e.submitter, async () => { await api('settings-save', {knowledge: f.knowledge.value, timezone: f.timezone.value, max_rounds: Number(f.max_rounds.value)}); await done(); }); };
  form('storage').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await api('settings-save', {history_mb: Number(e.target.elements.history_mb.value)}); await done(); }); };
  $('[data-clear]', el).onclick = e => { if (confirm(t('Den gesamten aufgezeichneten Verlauf löschen? Das lässt sich nicht rückgängig machen.'))) busy(e.target, async () => { await api('history-clear', {}); Object.keys(sparks).forEach(k => delete sparks[k]); await done(); }); };
  const f = form('notify').elements;
  const channel = () => { $$('[data-channel]', el).forEach(x => x.hidden = x.dataset.channel !== f.channel.value); if (f.channel.value === 'homeassistant' && f.ha_integration) targets(); };
  const targets = safely(async () => { const {targets} = await api('notify-targets', {id: f.ha_integration.value}); const old = f.ha_service.value || n.ha_service; f.ha_service.innerHTML = targets.map(x => `<option value="${esc(x.id)}" ${x.id === old ? 'selected' : ''}>${esc(x.id.replace(/^mobile_app_/, '').replace(/_/g, ' '))}</option>`).join(''); });
  f.channel.onchange = channel; if (f.ha_integration) f.ha_integration.onchange = targets; channel();
  const save = () => { const v = {}; for (const i of f) if (i.name) v[i.name] = i.type === 'checkbox' ? i.checked : i.name === 'delay' ? Number(i.value) : i.value; return api('settings-save', {notify: v}); };
  form('notify').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await save(); await done(); }); };
  $('[data-test]', el).onclick = e => busy(e.target, async () => { await save(); await api('notify-test', {}); await done(); notice('Testmeldung gesendet. Kommt sie an?'); });
}
function show(html) { dialog.innerHTML = html; $$('[data-close]', dialog).forEach(b => b.onclick = () => dialog.close()); if (!dialog.open) dialog.showModal(); }
const editProfile = safely(async (p = {}) => {
  await loadSettings();
  show(`<h2>${p.id ? 'KI-Profil bearbeiten' : 'KI einrichten'}</h2><form><div class="ops-form">${field('Anbieter', `<select name="provider">${options(Object.entries(PROVIDERS), p.provider || 'ollama')}</select>`)}${field('Name', `<input name="name" value="${esc(p.name || '')}" maxlength="100" required>`, 'Nur für dich, falls du mehrere Profile anlegst.')}${field('Adresse', `<input name="base_url" type="url" value="${esc(p.base_url || '')}" required>`, '<span data-hint></span>', true)}${field('API-Key', `<input name="api_key" type="password" autocomplete="new-password" placeholder="${p.has_key ? 'gespeichert, leer lassen zum Behalten' : ''}">`, 'Wird verschlüsselt gespeichert.', true)}${field('Modell', `<input name="model" value="${esc(p.model || '')}" maxlength="200" list="opsModels" autocomplete="off"><datalist id="opsModels"></datalist>`, '<button type="button" class="ops-link" data-models>Modelle abrufen</button> <span data-found></span>', true)}${field('Ausgabe-Tokens', `<input name="max_tokens" type="number" min="256" max="16384" value="${p.max_tokens || 4096}">`, 'So lang darf eine Antwort höchstens werden. 4096 reicht für fast alles.')}${field('Zeitlimit in Sekunden', `<input name="timeout" type="number" min="30" max="900" value="${p.timeout || 300}">`, 'Lokale Modelle ohne Grafikkarte brauchen oft mehrere Minuten.')}</div><p class="ops-bad" data-error hidden></p><div class="ops-actions"><button class="btn primary" type="submit">Speichern</button><button type="button" class="btn" data-close>Abbrechen</button>${p.id && !p.local && p.live_ok ? '<button type="button" class="btn" data-revoke>Freigabe zurücknehmen</button>' : ''}${p.id ? '<button type="button" class="btn danger" data-remove>Löschen</button>' : ''}</div></form>`);
  const f = $('form', dialog), e = f.elements, error = x => { const el = $('[data-error]', dialog); el.textContent = x; el.hidden = !x; }; let id = p.id, touched = !!p.name;
  const provider = change => { const v = e.provider.value; if (change) { e.base_url.value = v === 'ollama' ? '' : settings.bases[v]; e.api_key.value = ''; e.model.value = ''; } if (!touched) e.name.value = t(PROVIDERS[v]).replace(/ \(.*/, ''); $('[data-hint]', dialog).textContent = v === 'ollama' ? 'Adresse des Rechners mit Ollama, meist mit Port 11434. 127.0.0.1 wäre der PenguLab-Container selbst. Gut geeignet sind Modelle mit Werkzeugunterstützung.' : ''; };
  e.name.oninput = () => touched = true; e.provider.onchange = () => provider(true); provider(!p.id);
  const save = async () => { error(''); const d = await api('profile-save', {...Object.fromEntries(new FormData(f)), id}); id = d.id; await loadSettings(true); };
  const guard = (b, fn) => async () => { b.disabled = true; try { await fn(); } catch (x) { error(x.message); } finally { b.disabled = false; } };
  const models = $('[data-models]', dialog), remove = $('[data-remove]', dialog), revoke = $('[data-revoke]', dialog), redraw = () => { if (tab === 'einstellungen') einstellungen(); if (tab === 'fragen') fragen(); chips(); };
  models.onclick = guard(models, async () => { if (!f.reportValidity()) return; await save(); const list = (await api('models', {id})).models; $('#opsModels').innerHTML = list.map(m => `<option value="${esc(m)}">`).join(''); $('[data-found]', dialog).textContent = `${list.length} Modelle gefunden, im Feld auswählen.`; if (!e.model.value && list.length === 1) e.model.value = list[0]; e.model.focus(); redraw(); });
  f.onsubmit = x => { x.preventDefault(); guard(x.submitter, async () => { await save(); dialog.close(); redraw(); notice('Gespeichert.'); })(); };
  if (remove) remove.onclick = guard(remove, async () => { if (!confirm(t('KI-Profil löschen?'))) return; await api('profile-delete', {id}); await loadSettings(true); dialog.close(); redraw(); });
  if (revoke) revoke.onclick = guard(revoke, async () => { await api('profile-consent', {id, ok: false}); await loadSettings(true); dialog.close(); redraw(); });
});

// ---- Navigation --------------------------------------------------------------------------------
const TABS = $$('[data-tab]', root).map(b => b.dataset.tab);
const open = safely(async next => {
  tab = next;
  $$('[data-tab]', root).forEach(b => { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
  $$('[data-panel]', root).forEach(p => p.hidden = p.dataset.panel !== tab);
  if (askForm && tab !== 'fragen' && askForm.nextElementSibling !== $('#opsChips')) $('#opsChips').before(askForm);
  chips();
  if (tab === 'lage') lage();
  if (tab === 'verlauf') await verlauf();
  if (tab === 'fragen') { await loadSettings(); await chats(); fragen(); }
  if (tab === 'dienste') { await loadSettings(true); dienste(); }
  if (tab === 'einstellungen') { await loadSettings(true); einstellungen(); }
});
function go(next) { if (location.hash !== '#' + next) location.hash = next; else open(next); }
addEventListener('hashchange', () => open(TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'lage'));
$$('[data-tab]', root).forEach((b, i, all) => { b.onclick = () => go(b.dataset.tab); b.onkeydown = e => { const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (d) { const n = all[(i + d + all.length) % all.length]; n.focus(); go(n.dataset.tab); } }; });
const grow = el => { el.style.height = 'auto'; el.style.height = Math.min(200, el.scrollHeight + 2) + 'px'; };
const input = $('#opsQuestion');
if (input) {
  if (innerWidth < 700) input.placeholder = 'Frag dein Homelab …';
  input.oninput = () => grow(input);
  input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#opsAsk').requestSubmit(); } };
  $('#opsAsk').onsubmit = e => { e.preventDefault(); busy(e.submitter || $('#opsAsk button'), () => ask(input.value)); };
}
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
safely(async () => {
  await refresh();
  await open(TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'lage');
  if (cfg.admin) {
    await loadSettings();
    if (!settings.settings.timezone) { const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; if (timezone) { await api('settings-save', {timezone}); settings.settings.timezone = timezone; } }
    if (!chat.list.length) await chats();
  }
})();
setInterval(() => { if (!document.hidden && report) safely(refresh)(); }, 10000);
setInterval(() => { if (!document.hidden && tab === 'verlauf' && !panel('verlauf').matches(':hover')) safely(verlauf)(); }, 60000);
})();
