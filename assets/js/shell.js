(() => {
  'use strict';
  const apiUrl = window.PENGULAB?.api || 'api.php';
  const csrf = window.PENGULAB?.csrf || '';
  const t = window.PenguI18n?.t || (s => s);
  const root = document.documentElement;

  async function savePreference(key, value) {
    try {
      const u = new URL(apiUrl, location.href); u.searchParams.set('route', 'users/preference');
      const res = await fetch(u, {method:'POST', headers:{'Content-Type':'application/json','X-PenguLab-CSRF':csrf}, cache:'no-store', keepalive:true, body:JSON.stringify({key, value})});
      return res.ok;
    } catch (_) { return false; /* the page already shows the change; the next one is saved again */ }
  }

  function setCollapsed(collapsed) { document.body.classList.toggle('sidebar-collapsed', collapsed); savePreference('sidebar_collapsed', collapsed); }
  document.querySelectorAll('[data-sidebar-collapse]').forEach(b => b.addEventListener('click', () => setCollapsed(true)));
  document.querySelectorAll('[data-sidebar-open]').forEach(b => b.addEventListener('click', () => setCollapsed(false)));
  document.getElementById('mobileMenu')?.addEventListener('click', () => document.getElementById('sidebar')?.classList.toggle('open'));

  /* ---- Text size -------------------------------------------------------- */
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  let scale = clamp(Number(getComputedStyle(root).getPropertyValue('--ui-fs')) || 1, .9, 1.5), saveTimer = 0;

  /** Slider with step buttons. Used for the account setting and for single widgets. */
  function control({value, min, max, label, onChange, note}) {
    const el = document.createElement('div'); el.className = 'font-control';
    el.innerHTML = `<div class="font-control-row"><button type="button" data-step="-5">A−</button><input type="range" min="${min}" max="${max}" step="5"><button type="button" data-step="5">A+</button></div><div class="font-control-foot"><output></output><button type="button" data-reset>${t('Zurücksetzen')}</button></div>`;
    const range = el.querySelector('input'), out = el.querySelector('output');
    range.setAttribute('aria-label', label);
    el.querySelector('[data-step="-5"]').setAttribute('aria-label', t('Kleiner'));
    el.querySelector('[data-step="5"]').setAttribute('aria-label', t('Größer'));
    const show = v => { range.value = String(v); out.textContent = `${v} %`; el.querySelector('[data-reset]').hidden = v === 100; };
    const set = v => { v = clamp(Math.round(v / 5) * 5, min, max); show(v); onChange(v / 100); };
    range.addEventListener('input', () => set(Number(range.value)));
    el.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', () => set(Number(range.value) + Number(b.dataset.step))));
    el.querySelector('[data-reset]').addEventListener('click', () => set(100));
    show(clamp(Math.round(value * 20) * 5, min, max));
    if (note) { const p = document.createElement('p'); p.textContent = note; el.append(p); }
    return {el, show: v => show(clamp(Math.round(v * 20) * 5, min, max))};
  }

  const mounted = new Set();
  function setScale(value) {
    scale = clamp(Math.round(value * 100) / 100, .9, 1.5);
    root.style.setProperty('--ui-fs', String(scale));
    for (const c of mounted) { if (c.el.isConnected) c.show(scale); else mounted.delete(c); }
    window.dispatchEvent(new CustomEvent('pengulab:fontscale', {detail: scale}));
    clearTimeout(saveTimer); saveTimer = setTimeout(() => { saveTimer = 0; savePreference('font_scale', scale); }, 350);
  }
  // Leaving the page within the debounce time must not lose the setting.
  window.addEventListener('pagehide', () => { if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; savePreference('font_scale', scale); } });

  function accountControl() {
    const c = control({value: scale, min: 90, max: 150, label: t('Schriftgröße'), onChange: setScale});
    mounted.add(c); return c.el;
  }

  let popover = null;
  function closePopover() {
    if (!popover) return;
    popover.el.remove(); popover.anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true);
    popover = null;
  }
  const outside = e => { if (popover && !popover.el.contains(e.target) && !popover.anchor.contains(e.target)) closePopover(); };
  const escape = e => { if (e.key === 'Escape') { e.stopPropagation(); const a = popover?.anchor; closePopover(); a?.focus(); } };
  function openPopover(anchor, title, text, controlEl, beside = anchor) {
    const same = popover?.anchor === anchor; closePopover(); if (same) return null;
    const el = document.createElement('div'); el.className = 'font-popover'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', title);
    const head = document.createElement('strong'); head.textContent = title;
    const p = document.createElement('p'); p.textContent = text;
    el.append(head, controlEl, p); document.body.append(el);
    // Next to the tile that is being changed, not on top of it.
    const a = beside.getBoundingClientRect(), r = el.getBoundingClientRect();
    el.style.left = `${clamp(a.right - r.width, 12, Math.max(12, innerWidth - r.width - 12))}px`;
    el.style.top = `${a.bottom + 10 + r.height > innerHeight ? Math.max(12, a.top - r.height - 10) : a.bottom + 10}px`;
    anchor.setAttribute('aria-expanded', 'true');
    popover = {el, anchor};
    document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape, true);
    el.querySelector('input')?.focus({preventScroll: true});
    return {el, text: value => { p.textContent = value; }};
  }

  document.getElementById('fontButton')?.addEventListener('click', e => openPopover(e.currentTarget, t('Schriftgröße'), t('Gilt für dein Benutzerkonto. Einzelne Kacheln lassen sich unter „Layout bearbeiten“ zusätzlich anpassen.'), accountControl()));
  window.PenguFont = {control, accountControl, openPopover, closePopover, get scale() { return scale; }};
})();
