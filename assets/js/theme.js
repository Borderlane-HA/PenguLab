/* Themes. Loaded in the head, so a page has its colours before anything is drawn. */
(() => {
  'use strict';
  const root = document.documentElement;
  // [id, name, group, scheme, colours, extras]. Missing shades are derived from the given ones.
  const T = (id, name, group, scheme, c, x = {}) => ({id, name, group, scheme, ...c, ...x});
  const list = [
    T('system', 'System', 'standard', 'system', {bg: '#f5f6fa', surface: '#ffffff', text: '#172033', primary: '#6d6df6'}),
    T('light', 'Hell', 'standard', 'light', {bg: '#f5f6fa', surface: '#ffffff', text: '#172033', primary: '#6d6df6'}),
    T('dark', 'Dunkel', 'standard', 'dark', {bg: '#0e1118', surface: '#171c26', text: '#edf0f7', primary: '#8a82ff'}),
    T('packeis', 'Packeis', 'standard', 'light', {bg: '#e8f3fa', surface: '#ffffff', text: '#10222e', primary: '#b9420d', primary2: '#e07a2f', side: '#0d2b3e'}),
    T('hochkontrast', 'Hochkontrast', 'standard', 'dark', {bg: '#000000', surface: '#0a0a0a', text: '#ffffff', muted: '#e0e0e0', soft: '#c4c4c4', border: '#7a7a7a', primary: '#ffd60a', success: '#5cff8f', warning: '#ffb340', danger: '#ff8a80', side: '#000000'}),
    // Well-known editor palettes
    T('nord', 'Nord', 'editor', 'dark', {bg: '#2e3440', surface: '#3b4252', text: '#eceff4', primary: '#88c0d0', primary2: '#81a1c1', success: '#a3be8c', warning: '#ebcb8b', danger: '#e08c95', side: '#272c36'}),
    T('dracula', 'Dracula', 'editor', 'dark', {bg: '#21222c', surface: '#282a36', text: '#f8f8f2', primary: '#bd93f9', primary2: '#ff79c6', success: '#50fa7b', warning: '#ffb86c', danger: '#ff6e6e', side: '#191a21'}),
    T('tokyo', 'Tokyo Night', 'editor', 'dark', {bg: '#16161e', surface: '#1f2335', text: '#c8d3f5', primary: '#7aa2f7', primary2: '#bb9af7', success: '#9ece6a', warning: '#e0af68', danger: '#f7768e', side: '#101018'}),
    T('mocha', 'Catppuccin', 'editor', 'dark', {bg: '#181825', surface: '#1e1e2e', text: '#cdd6f4', primary: '#cba6f7', primary2: '#89b4fa', success: '#a6e3a1', warning: '#f9e2af', danger: '#f38ba8', side: '#11111b'}),
    T('gruvbox', 'Gruvbox', 'editor', 'dark', {bg: '#1d2021', surface: '#282828', text: '#ebdbb2', primary: '#fabd2f', primary2: '#fe8019', success: '#b8bb26', warning: '#fe8019', danger: '#fb6a57', side: '#141617'}),
    T('solar-dunkel', 'Solarized Dunkel', 'editor', 'dark', {bg: '#002b36', surface: '#073642', text: '#e4e0cf', primary: '#4fb0ea', primary2: '#2aa198', success: '#a3b83a', warning: '#d9a520', danger: '#f07a72', side: '#00212b'}),
    T('solar-hell', 'Solarized Hell', 'editor', 'light', {bg: '#eee8d5', surface: '#fdf6e3', text: '#3b4c52', primary: '#1f6fa8', primary2: '#2aa198', success: '#5d6b00', warning: '#8a6500', danger: '#c02a27', side: '#073642'}),
    // For the basement
    T('terminal', 'Terminal', 'nerd', 'dark', {bg: '#020a04', surface: '#06140a', text: '#b8ffca', primary: '#33ff66', primary2: '#0fbf45', success: '#33ff66', warning: '#e9ff4d', danger: '#ff6b5e', side: '#010502'}, {radius: 0, font: 'mono', effect: 'rain'}),
    T('bernstein', 'Bernstein-Monitor', 'nerd', 'dark', {bg: '#120a00', surface: '#1c1203', text: '#ffd591', primary: '#ffb000', primary2: '#ff7a00', success: '#d5e04a', warning: '#ffb000', danger: '#ff7355', side: '#0b0600'}, {radius: 4, font: 'mono', effect: 'scanlines'}),
    T('synthwave', 'Synthwave', 'nerd', 'dark', {bg: '#1a0b2e', surface: '#26123f', text: '#f8e9ff', primary: '#ff6ad5', primary2: '#36e0ff', success: '#5df2b0', warning: '#ffd166', danger: '#ff6b81', side: '#12061f'}, {effect: 'horizon'}),
    T('cyberdeck', 'Cyberdeck', 'nerd', 'dark', {bg: '#0a0a0c', surface: '#141417', text: '#f3f3ea', primary: '#fcee0a', primary2: '#00e5ff', success: '#39ffb6', warning: '#ff9f1c', danger: '#ff4d6d', side: '#050506'}, {radius: 0, effect: 'grid'}),
    T('blaupause', 'Blaupause', 'nerd', 'dark', {bg: '#0d3b78', surface: '#124689', text: '#eef6ff', primary: '#ffffff', primary2: '#9fd0ff', success: '#9ef7c4', warning: '#ffe08a', danger: '#ffb3ab', side: '#082c5c'}, {radius: 2, font: 'mono', effect: 'grid'}),
    T('heimcomputer', 'Heimcomputer', 'nerd', 'dark', {bg: '#8c85e6', surface: '#352a80', text: '#ded9ff', primary: '#b7b0ff', primary2: '#8fd6d8', success: '#a8e28f', warning: '#e8e07a', danger: '#f0a39b', side: '#2a2068'}, {radius: 0, font: 'mono', headInk: '#12093f'}),
    T('handheld', 'Handheld', 'nerd', 'light', {bg: '#8bac0f', surface: '#a5c61c', text: '#0b2b0b', primary: '#1d4a1d', primary2: '#306230', success: '#14401c', warning: '#4d3a00', danger: '#6b1409', side: '#0f380f'}, {radius: 0, font: 'mono'}),
    T('bluescreen', 'Bluescreen', 'nerd', 'dark', {bg: '#0000a8', surface: '#0a0abf', text: '#ffffff', primary: '#7ff7ff', primary2: '#ffffff', success: '#8dff9d', warning: '#ffff66', danger: '#ffb0a8', side: '#00007d'}, {radius: 0, font: 'mono'}),
    T('weltraum', 'Weltraum', 'nerd', 'dark', {bg: '#05070f', surface: '#0e1424', text: '#e4ebff', primary: '#7fd1ff', primary2: '#b49bff', success: '#6be5b0', warning: '#ffc56b', danger: '#ff8095', side: '#03050a'}, {effect: 'stars'}),
    T('eink', 'E-Ink', 'nerd', 'light', {bg: '#e9e7df', surface: '#f4f2ea', text: '#1b1b19', primary: '#33332f', primary2: '#6a6a62', success: '#2f4a35', warning: '#5b4712', danger: '#7a2a22', side: '#2a2a27'}, {radius: 6, font: 'serif'}),
  ];
  const byId = new Map(list.map(t => [t.id, t]));
  const FONTS = {standard: '', mono: 'ui-monospace,"Cascadia Code","JetBrains Mono","SF Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace', serif: 'Charter,"Bitstream Charter","Iowan Old Style",Georgia,"Times New Roman",serif', rund: 'ui-rounded,"SF Pro Rounded","Hiragino Maru Gothic ProN",Quicksand,Nunito,"Arial Rounded MT Bold",system-ui,sans-serif'};

  // ---- Colour maths ----
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const hex = c => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, share) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * share)); };
  const light = h => { const [r, g, b] = rgb(h).map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const contrast = (a, b) => { const x = light(a), y = light(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const ink = bg => contrast('#ffffff', bg) >= contrast('#10131c', bg) ? '#ffffff' : '#10131c';
  /** Moves a colour towards the text until it can be read on all given surfaces. */
  const readable = (color, text, surfaces, min) => { let c = color; for (let i = 0; i < 20 && surfaces.some(s => contrast(c, s) < min); i++) c = mix(c, text, .12); return c; };

  function palette(t) {
    const dark = t.scheme === 'dark', up = share => mix(t.surface, t.text, share);
    const s2 = up(dark ? .035 : .025), s3 = up(dark ? .08 : .06), side = t.side || mix(t.bg, '#000000', dark ? .35 : .85), sideText = contrast(t.text, side) > contrast('#f2f5ff', side) ? t.text : '#f2f5ff';
    const muted = readable(t.muted || mix(t.text, t.surface, .3), t.text, [t.surface, s2, s3], 4.5);
    return {
      '--bg': t.bg, '--surface': t.surface, '--surface-2': s2, '--surface-3': s3, '--text': t.text, '--muted': muted, '--soft': readable(t.soft || mix(t.text, t.surface, .45), t.text, [t.surface, s2], 3.2),
      '--border': t.border || up(dark ? .14 : .13), '--border-strong': up(dark ? .24 : .24), '--primary': t.primary, '--primary-2': t.primary2 || mix(t.primary, t.text, .2), '--primary-soft': mix(t.surface, t.primary, dark ? .17 : .12), '--on-primary': ink(t.primary),
      '--success': readable(t.success || (dark ? '#48bb86' : '#1f7d50'), t.text, [t.surface], 3), '--warning': readable(t.warning || (dark ? '#e7aa48' : '#96610a'), t.text, [t.surface], 3), '--danger': readable(t.danger || (dark ? '#ef7380' : '#c23b4b'), t.text, [t.surface], 3),
      // Headings stand on the page itself, not on a card.
      '--page-ink': t.headInk || readable(t.text, ink(t.bg), [t.bg], 7), '--page-muted': readable(mix(t.headInk || t.text, t.bg, .28), ink(t.bg), [t.bg], 4.5), '--page-accent': readable(t.primary, ink(t.bg), [t.bg], 3.6),
      '--shadow': `0 18px 48px rgba(0,0,0,${dark ? .3 : .08})`, '--shadow-sm': `0 10px 28px rgba(0,0,0,${dark ? .22 : .07})`, '--shell-highlight': 'none',
      '--sidebar-bg': side, '--sidebar-border': mix(side, sideText, .16), '--sidebar-text': sideText, '--sidebar-muted': readable(mix(sideText, side, .28), sideText, [side], 4.5), '--sidebar-soft': readable(mix(sideText, side, .45), sideText, [side], 3.2),
      '--sidebar-hover': mix(side, sideText, .09), '--sidebar-active-bg': mix(side, t.scheme === 'light' ? sideText : t.primary, .22), '--sidebar-active-border': mix(side, t.scheme === 'light' ? sideText : t.primary, .4),
    };
  }

  let look = window.PENGULAB_LOOK || {theme: 'system', effects: true, custom: {}, background: {file: ''}}, applied = [];
  /** The own theme is an ordinary one whose colours come from the account. */
  function own(custom) {
    const c = {primary: '#8a82ff', bg: '#0e1118', surface: '#171c26', text: '#edf0f7', radius: 22, font: 'standard', effect: '', ...custom};
    return T('eigenes', 'Eigenes Theme', 'eigenes', light(c.surface) < .3 ? 'dark' : 'light', c);
  }
  const current = () => look.theme === 'eigenes' ? own(look.custom) : byId.get(look.theme) || byId.get('system');
  const isDark = t => t.scheme === 'system' ? matchMedia('(prefers-color-scheme:dark)').matches : t.scheme === 'dark';

  function apply() {
    const t = current(), builtIn = ['system', 'light', 'dark'].includes(t.id), vars = builtIn ? {} : palette(t), bg = look.background || {};
    if (t.radius !== undefined && !builtIn) { vars['--radius'] = t.radius + 'px'; vars['--radius-sm'] = Math.round(t.radius * .64) + 'px'; }
    if (FONTS[t.font]) vars['--font'] = FONTS[t.font];
    if (bg.file) {
      vars['--bg-image'] = `url("${new URL("api.php", document.baseURI).href}?route=background&v=${encodeURIComponent(bg.file)}")`;
      vars['--bg-blur'] = bg.blur + 'px'; vars['--bg-light'] = String(bg.brightness / 100); vars['--cards'] = bg.cards + '%';
      vars['--bg-size'] = {cover: 'cover', contain: 'contain', tile: 'auto'}[bg.fit] || 'cover'; vars['--bg-repeat'] = bg.fit === 'tile' ? 'repeat' : 'no-repeat';
    }
    for (const key of applied) if (!(key in vars)) root.style.removeProperty(key);
    for (const key in vars) root.style.setProperty(key, vars[key]);
    applied = Object.keys(vars);
    // The stylesheet knows light, dark and system; everything else is set above.
    root.dataset.theme = t.scheme; root.dataset.look = t.id;
    root.classList.toggle('has-bg', !!bg.file);
    root.classList.toggle('square', !builtIn && t.radius !== undefined && t.radius <= 4);
    root.dataset.effect = look.effects === false ? '' : t.effect || '';
    let meta = document.querySelector('meta[name=theme-color]');
    if (!meta && document.head) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.append(meta); }
    if (meta) meta.content = builtIn ? (isDark(t) ? '#0e1118' : '#f5f6fa') : t.bg;
    rain();
    window.dispatchEvent(new CustomEvent('pengulab:theme'));
  }

  // ---- Falling characters: slow, faint, and only while someone looks ----
  let canvas = null, timer = 0;
  function rain() {
    const on = root.dataset.effect === 'rain' && !root.classList.contains('has-bg') && !matchMedia('(prefers-reduced-motion:reduce)').matches;
    if (!on || !document.body) { clearInterval(timer); timer = 0; canvas?.remove(); canvas = null; return; }
    if (canvas) return;
    canvas = document.createElement('canvas'); canvas.className = 'theme-rain'; canvas.setAttribute('aria-hidden', 'true'); document.body.prepend(canvas);
    const g = canvas.getContext('2d'), size = 16, signs = '01ﾊﾐﾋｰｳｼﾅﾓﾆｻﾜﾂｵﾘｱﾎﾃﾏｹﾒｴｶｷﾑﾕﾗｾﾈｽﾀﾇﾍ{}[]<>/\\|=+*'; let drops = [];
    const fit = () => { canvas.width = innerWidth; canvas.height = innerHeight; drops = Array.from({length: Math.ceil(innerWidth / size)}, () => Math.random() * -60 | 0); };
    fit();
    timer = setInterval(() => {
      if (document.hidden) return;
      if (canvas.width !== innerWidth || canvas.height !== innerHeight) fit();
      g.fillStyle = current().bg + '22'; g.fillRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = current().primary; g.font = `${size - 2}px monospace`;
      drops.forEach((y, i) => { if (y > 0) g.fillText(signs[Math.random() * signs.length | 0], i * size, y * size); drops[i] = y * size > canvas.height && Math.random() > .97 ? 0 : y + 1; });
    }, 90);
  }

  // ---- Saving: at once on the page, shortly after on the server ----
  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer); saveTimer = 0;
    const {theme, effects, custom, background} = look;
    return fetch('api.php?route=look/save', {method: 'POST', keepalive: true, headers: {'Content-Type': 'application/json', 'X-PenguLab-CSRF': window.PENGULAB?.csrf || ''}, body: JSON.stringify({theme, effects, custom, background})})
      .then(r => { if (!r.ok) throw Error(); }).catch(() => window.dispatchEvent(new CustomEvent('pengulab:theme-error')));
  }
  function set(change) {
    look = {...look, ...change, custom: {...look.custom, ...change.custom}, background: {...look.background, ...change.background}};
    apply(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 400);
  }
  addEventListener('pagehide', () => { if (saveTimer) save(); });
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => { if (look.theme === 'system') apply(); });

  apply();
  document.addEventListener('DOMContentLoaded', rain);
  window.PenguTheme = {list, FONTS, palette, own, current, contrast, mix, set, save, get look() { return look; }, replace: value => { look = value; apply(); }, isDark: () => isDark(current())};
})();
