/* Line charts of the dashboard and PenguOps: one series each, band between lowest and highest value. */
(() => {
'use strict';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const lang = window.PenguI18n?.lang || 'de', locale = lang === 'en' ? 'en-GB' : 'de-DE', t = s => window.PenguI18n ? PenguI18n.t(s) : s;
const num = (v, digits) => Number(v).toLocaleString(locale, {maximumFractionDigits: digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2)});
const val = (v, unit) => num(v) + (unit ? '\u202f' + unit : '');
const clock = s => new Date(s * 1000).toLocaleTimeString(locale, {hour: '2-digit', minute: '2-digit'});
const stamp = s => s ? new Date(s * 1000).toLocaleString(locale, {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '—';
function scale(points, unit) {
  let lo = Math.min(...points.map(p => p[2])), hi = Math.max(...points.map(p => p[3]));
  if (unit === '%' && hi > 50) return [0, 100];
  if (lo >= 0 && (lo < hi * .5 || hi === lo)) lo = 0; else { const pad = (hi - lo || Math.abs(hi) * .1 || 1) * .15; lo -= pad; }
  const raw = (hi - lo || 1) / 2, mag = 10 ** Math.floor(Math.log10(raw)), nice = [1, 2, 2.5, 5, 10].find(n => n * mag >= raw) * mag;
  lo = lo === 0 ? 0 : Math.floor(lo / nice) * nice;
  const steps = Math.max(1, Math.ceil((hi - lo) / nice - 1e-9)); return [lo, lo + nice * steps];
}
function draw(el, s, points, from, to) {
  const [lo, hi] = scale(points, s.unit), x = v => (v - from) / (to - from) * 100, y = v => 100 - (v - lo) / (hi - lo || 1) * 100;
  const gaps = points.slice(1).map((p, i) => p[0] - points[i][0]).sort((a, b) => a - b), gap = (gaps[Math.floor(gaps.length / 2)] || 60) * 3.5;
  let line = '', area = [], run = [];
  points.forEach((p, i) => { const jump = i && p[0] - points[i - 1][0] > gap; if (jump) { area.push(run); run = []; } line += `${!i || jump ? 'M' : 'L'}${x(p[0]).toFixed(2)} ${y(p[1]).toFixed(2)}`; run.push(p); }); area.push(run);
  const band = points.some(p => p[3] - p[2] > (hi - lo) * .01) ? area.filter(a => a.length > 1).map(a => 'M' + a.map(p => `${x(p[0]).toFixed(2)} ${y(p[3]).toFixed(2)}`).join('L') + 'L' + [...a].reverse().map(p => `${x(p[0]).toFixed(2)} ${y(p[2]).toFixed(2)}`).join('L') + 'Z').join('') : '';
  const long = to - from > 172800, label = v => long ? new Date(v * 1000).toLocaleDateString(locale, {day: '2-digit', month: '2-digit'}) : clock(v), mid = (from + to) / 2;
  el.innerHTML = `<div class="ops-plot" tabindex="0" role="img" aria-label="${esc(t(s.label))}: ${val(points.at(-1)[1], s.unit)}, ${val(Math.min(...points.map(p => p[2])), s.unit)} – ${val(Math.max(...points.map(p => p[3])), s.unit)}"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="grid" d="M0 0H100M0 50H100M0 100H100"/>${band ? `<path class="band" d="${band}"/>` : ''}<path class="line" d="${line}"/></svg><span class="tick" style="top:0">${num(hi)}</span><span class="tick" style="top:50%">${num((hi + lo) / 2)}</span><span class="tick" style="top:100%">${num(lo)}</span><i class="cross" hidden></i><i class="dot" hidden></i><div class="tip" hidden></div></div><div class="ops-xaxis"><span>${label(from)}</span><span>${label(mid)}</span><span>${label(to)}</span></div>`;
  const plot = el.querySelector('.ops-plot'), cross = el.querySelector('.cross'), dot = el.querySelector('.dot'), tip = el.querySelector('.tip'); let at = points.length - 1;
  const mark = i => { at = Math.max(0, Math.min(points.length - 1, i)); const p = points[at], left = x(p[0]); cross.style.left = dot.style.left = left + '%'; dot.style.top = y(p[1]) + '%'; tip.innerHTML = `<strong>${val(p[1], s.unit)}</strong><span>${stamp(p[0])}</span>${p[3] - p[2] > 1e-9 ? `<span>${num(p[2])} – ${num(p[3])}</span>` : ''}`; tip.style.left = left + '%'; tip.style.transform = `translate(${left > 60 ? 'calc(-100% - 10px)' : '10px'},0)`; cross.hidden = dot.hidden = tip.hidden = false; };
  const hide = () => cross.hidden = dot.hidden = tip.hidden = true;
  plot.onpointermove = e => { const b = plot.getBoundingClientRect(), v = from + (e.clientX - b.left) / b.width * (to - from); let best = 0; points.forEach((p, i) => { if (Math.abs(p[0] - v) < Math.abs(points[best][0] - v)) best = i; }); mark(best); };
  plot.onpointerleave = hide; plot.onblur = hide; plot.onfocus = () => { if (plot.matches(':focus-visible')) mark(at); };
  plot.onkeydown = e => { const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (d) { e.preventDefault(); mark(at + d); } };
}
/** Small line without axes, for tiles. */
function mini(points, cls = '') {
  if (!points || points.length < 3) return '';
  const v = points.map(p => p[1]), lo = Math.min(...v), hi = Math.max(...v), range = hi - lo || 1, from = points[0][0], width = points.at(-1)[0] - from || 1;
  const xy = p => `${((p[0] - from) / width * 100).toFixed(2)} ${(hi === lo ? 50 : 96 - (p[1] - lo) / range * 88).toFixed(2)}`, line = points.map(xy).join('L');
  return `<svg class="mini-line ${cls}" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="fill" d="M0 100L${line}L100 100Z"/><path class="line" d="M${line}"/></svg>`;
}
window.PenguChart = {num, val, clock, stamp, scale, draw, mini};
})();
