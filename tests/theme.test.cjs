'use strict';
/* Every theme must be readable: contrast of text, muted text, buttons, accents, sidebar and page headings. */
const assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
const noop = () => {}, style = {setProperty: noop, removeProperty: noop};
const window = {dispatchEvent: noop}, document = {documentElement: {style, dataset: {}, classList: {toggle: noop, contains: () => false}}, querySelector: () => null, head: null, body: null, addEventListener: noop, createElement: () => ({})};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/js/theme.js'), 'utf8'), {window, document, matchMedia: () => ({matches: false, addEventListener: noop}), addEventListener: noop, CustomEvent: class {}, setTimeout, clearTimeout, setInterval, clearInterval, fetch: noop});
const {list, palette, contrast, own} = window.PenguTheme;
const problems = [], need = (theme, what, value, min) => { if (value < min) problems.push(`${theme}: ${what} ${value.toFixed(2)} < ${min}`); };
assert.equal(new Set(list.map(t => t.id)).size, list.length);
for (const t of [...list.filter(t => !['system', 'light', 'dark'].includes(t.id)), own({}), own({bg: '#ffffff', surface: '#f7f7f7', text: '#222222', primary: '#005bd3'})]) {
  assert.match(t.id, /^[a-z0-9-]{1,30}$/); const p = palette(t);
  for (const [key, value] of Object.entries(p)) if (!['--shadow', '--shadow-sm', '--shell-highlight'].includes(key)) assert.match(value, /^#[0-9a-f]{6}$/i, `${t.id} ${key}`);
  for (const s of ['--surface', '--surface-2', '--surface-3']) { need(t.name, `Text auf ${s}`, contrast(p['--text'], p[s]), 5.5); need(t.name, `Nebentext auf ${s}`, contrast(p['--muted'], p[s]), 4.5); }
  need(t.name, 'Akzent auf Karte', contrast(p['--primary'], p['--surface']), 4.5); need(t.name, 'Akzent auf weicher Fläche', contrast(p['--primary'], p['--primary-soft']), 3.6);
  need(t.name, 'Knopfschrift', contrast(p['--on-primary'], p['--primary']), 4.5); need(t.name, 'Überschrift', contrast(p['--page-ink'], p['--bg']), 4.5); need(t.name, 'Untertitel', contrast(p['--page-muted'], p['--bg']), 4.5);
  need(t.name, 'Seitenleiste', contrast(p['--sidebar-muted'], p['--sidebar-bg']), 4.5); need(t.name, 'Seitenleiste aktiv', contrast(p['--sidebar-text'], p['--sidebar-active-bg']), 4.5);
  for (const c of ['--success', '--warning', '--danger']) need(t.name, c, contrast(p[c], p['--surface']), 3);
}
assert.deepEqual(problems, []);
console.log(`Themes: ${list.length} themes with readable text, buttons, accents, status colours and sidebar.`);
