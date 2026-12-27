/* Shared parts of every page: info buttons, menus, theme picker, installation as an app. */
(() => {
  'use strict';
  const t = window.PenguI18n?.t || (s => s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));
  /** Below the anchor, or above it when there is no room; always inside the window. */
  function place(el, anchor) {
    const a = anchor.getBoundingClientRect(), r = el.getBoundingClientRect();
    el.style.left = clamp(a.left + a.width / 2 - r.width / 2, 12, innerWidth - r.width - 12) + 'px';
    el.style.top = (a.bottom + 8 + r.height > innerHeight - 8 && a.top - 8 - r.height > 8 ? a.top - r.height - 8 : clamp(a.bottom + 8, 8, innerHeight - r.height - 8)) + 'px';
  }

  // ---- Info buttons: hover or focus shows the help, a click keeps it open ----
  const button = (text, example = '', extra = '') => text || example ? `<button type="button" class="info-btn" aria-label="Hilfe anzeigen" aria-expanded="false" data-info="${esc(text)}"${example ? ` data-example="${esc(example)}"` : ''}${extra}>i</button>` : '';
  let tip = null, timer = 0;
  function hide() { clearTimeout(timer); if (!tip) return; tip.anchor.setAttribute('aria-expanded', 'false'); tip.anchor.removeAttribute('aria-describedby'); tip.el.remove(); tip = null; }
  function show(anchor, pinned) {
    if (tip?.anchor === anchor) { tip.pinned ||= pinned; return; }
    hide();
    const el = document.createElement('div'); el.className = 'info-tip'; el.id = 'infoTip'; el.setAttribute('role', 'tooltip');
    for (const part of (anchor.dataset.info || '').split('\n').filter(Boolean)) { const p = document.createElement('div'); p.textContent = t(part); el.append(p); }
    if (anchor.dataset.example) { const s = document.createElement('small'), c = document.createElement('code'); s.textContent = t('Beispiel'); c.textContent = t(anchor.dataset.example); el.append(s, c); }
    // Dialogs opened with showModal() lie above everything else, so the help has to be inside them.
    (anchor.closest('dialog[open]') || document.body).append(el);
    place(el, anchor); anchor.setAttribute('aria-expanded', 'true'); anchor.setAttribute('aria-describedby', 'infoTip');
    el.addEventListener('pointerenter', () => clearTimeout(timer)); el.addEventListener('pointerleave', later);
    tip = {el, anchor, pinned};
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { if (tip && !tip.pinned) hide(); }, 180); };
  document.addEventListener('pointerover', e => { const b = e.pointerType === 'mouse' && e.target.closest?.('.info-btn'); if (b) { clearTimeout(timer); timer = setTimeout(() => show(b, false), 110); } });
  document.addEventListener('pointerout', e => { if (e.pointerType === 'mouse' && e.target.closest?.('.info-btn')) later(); });
  document.addEventListener('focusin', e => { const b = e.target.closest?.('.info-btn'); if (b?.matches(':focus-visible')) show(b, false); else if (tip && !tip.pinned) hide(); });
  document.addEventListener('click', e => {
    const b = e.target.closest?.('.info-btn');
    if (b) { e.preventDefault(); e.stopPropagation(); if (tip?.anchor === b && tip.pinned) hide(); else show(b, true); }
    else if (tip && !tip.el.contains(e.target)) hide();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && tip) { e.preventDefault(); e.stopPropagation(); hide(); } }, true);
  addEventListener('scroll', e => { if (tip && !tip.el.contains(e.target)) { if (tip.anchor.isConnected) place(tip.el, tip.anchor); else hide(); } }, true);
  new MutationObserver(() => { if (tip && !tip.anchor.isConnected) hide(); }).observe(document.documentElement, {childList: true, subtree: true});
  let count = 0;
  /**
   * Ties labels to their fields: a click on the label focuses the field, screen readers name it.
   * Without this the info button would count as the labelled control because it comes first.
   */
  function labels() {
    for (const label of document.querySelectorAll('label:not([for]):is(.field-row>*,.ops-field>*,:has(.info-btn))')) {
      const query = 'input:not([type=hidden]),select,textarea', field = label.querySelector(query) || label.parentElement.querySelector(query);
      if (field) { field.id ||= 'field-' + (++count); label.htmlFor = field.id; }
    }
  }
  new MutationObserver(labels).observe(document.documentElement, {childList: true, subtree: true}); labels();
  window.PenguHelp = {button, hide};

  // ---- Menu ----
  let menu = null;
  function closeMenu() { if (!menu) return; menu.el.remove(); menu.anchor.setAttribute('aria-expanded', 'false'); menu = null; }
  function openMenu(anchor, items) {
    const same = menu?.anchor === anchor; closeMenu(); if (same) return;
    const el = document.createElement('div'); el.className = 'menu-popover'; el.setAttribute('role', 'menu');
    for (const item of items) { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.textContent = item.raw ? item.label : t(item.label); if (item.raw) b.dataset.noI18n = ''; if (item.danger) b.className = 'danger'; b.onclick = () => { closeMenu(); item.run(); }; el.append(b); }
    document.body.append(el); place(el, anchor); anchor.setAttribute('aria-expanded', 'true'); menu = {el, anchor}; el.querySelector('button')?.focus({preventScroll: true});
    el.onkeydown = e => { const all = [...el.children], d = {ArrowDown: 1, ArrowUp: -1}[e.key]; if (d) { e.preventDefault(); all[(all.indexOf(document.activeElement) + d + all.length) % all.length].focus(); } };
  }
  document.addEventListener('pointerdown', e => { if (menu && !menu.el.contains(e.target) && !menu.anchor.contains(e.target)) closeMenu(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menu) { e.stopPropagation(); const a = menu.anchor; closeMenu(); a.focus(); } }, true);
  window.PenguMenu = {open: openMenu, close: closeMenu};

  // ---- Theme picker ----
  const GROUPS = {standard: 'Standard', editor: 'Aus dem Editor', nerd: 'Für den Serverkeller', eigenes: 'Eigenes'};
  function tiles(onPick) {
    const T = window.PenguTheme, el = document.createElement('div');
    const draw = () => {
      const all = [...T.list, T.own(T.look.custom)];
      el.innerHTML = Object.entries(GROUPS).map(([g, title]) => `<h4>${title}</h4><div class="theme-grid">${all.filter(x => x.group === g).map(x => { const p = x.id === 'system' ? {} : T.palette(x); return `<button type="button" class="theme-tile" data-theme-id="${x.id}" aria-pressed="${T.look.theme === x.id}"><span class="theme-swatch" style="--t-bg:${x.id === 'system' ? 'linear-gradient(115deg,#f5f6fa 50%,#0e1118 50%)' : x.bg};--t-surface:${x.id === 'system' ? '#8f96aa' : x.surface};--t-primary:${x.primary};--t-text:${x.id === 'system' ? '#fff' : x.text};--t-side:${['system', 'light', 'dark'].includes(x.id) ? '#0a0d16' : p['--sidebar-bg']}"><i></i></span><span>${esc(x.name)}</span></button>`; }).join('')}</div>`).join('');
      el.querySelectorAll('[data-theme-id]').forEach(b => b.onclick = () => { T.set({theme: b.dataset.themeId}); el.querySelectorAll('[data-theme-id]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); onPick?.(b.dataset.themeId); });
    };
    draw(); return {el, draw};
  }
  function effectsSwitch() {
    const label = document.createElement('label'); label.innerHTML = '<input type="checkbox"> <span>Effekte</span>';
    const box = label.querySelector('input'); box.checked = PenguTheme.look.effects !== false; box.onchange = () => PenguTheme.set({effects: box.checked}); return label;
  }
  document.getElementById('themeButton')?.addEventListener('click', e => {
    const wrap = document.createElement('div'); wrap.append(tiles().el);
    const foot = document.createElement('div'); foot.className = 'theme-foot'; foot.append(effectsSwitch()); foot.insertAdjacentHTML('beforeend', '<a href="./#settings/look">Hintergrund &amp; eigenes Theme</a>'); wrap.append(foot);
    const p = window.PenguFont.openPopover(e.currentTarget, t('Theme'), t('Gilt für dein Benutzerkonto auf allen Geräten.'), wrap);
    if (p) { p.el.classList.add('theme-popover'); const a = e.currentTarget.getBoundingClientRect(); p.el.style.left = clamp(a.right - p.el.offsetWidth, 12, innerWidth - p.el.offsetWidth - 12) + 'px'; p.el.style.top = a.bottom + 10 + 'px'; p.el.querySelector('[aria-pressed=true]')?.focus({preventScroll: true}); foot.querySelector('a').onclick = () => window.PenguFont.closePopover(); }
  });
  window.PenguLook = {tiles, effectsSwitch};

  // ---- Installation ----
  let prompt = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; dispatchEvent(new CustomEvent('pengulab:installable')); });
  window.PenguInstall = {
    get ready() { return !!prompt; },
    get installed() { return matchMedia('(display-mode:standalone)').matches || navigator.standalone === true; },
    async run() { if (!prompt) return false; prompt.prompt(); const {outcome} = await prompt.userChoice; prompt = null; return outcome === 'accepted'; },
  };
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => { /* works without it */ });
})();
