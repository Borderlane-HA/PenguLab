/* Loaded in <head> before anything is painted.
 *
 * The interface is written in German. lang/<code>.json maps source texts to
 * their translation; "{0}" stands for a variable part. Texts are replaced where
 * they enter the page, so templates and uploaded packages need no changes.
 * lang/de.json works the other way round: it covers texts that exist only in
 * English, such as server messages. */
(() => {
  'use strict';
  const {lang = 'de', dict = {}} = window.PENGULAB_I18N || {};
  const exact = new Map(), patterns = [];
  const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [from, to] of Object.entries(dict)) {
    if (from === '_meta') continue;
    if (/\{\d\}/.test(from)) patterns.push([new RegExp(`^${escapeRe(from).replace(/\\\{\d\\\}/g, '(.+?)')}$`, 's'), to]);
    else exact.set(from, to);
  }
  function t(text) {
    const source = String(text ?? ''), key = source.trim().replace(/\s+/g, ' ');
    if (!key) return source;
    let hit = exact.get(key);
    if (hit === undefined) {
      for (const [re, to] of patterns) {
        const m = key.match(re);
        if (m) { hit = to.replace(/\{(\d)\}/g, (_, n) => exact.get(m[Number(n) + 1]) ?? m[Number(n) + 1]); break; }
      }
    }
    if (hit === undefined) return source;
    return source.replace(/^(\s*)[\s\S]*?(\s*)$/, (_, a, b) => a + hit + b);
  }
  window.PenguI18n = {lang, t};
  if (!exact.size && !patterns.length) return;

  // Names, addresses and content that belong to the user stay as they are.
  const SKIP = 'script,style,textarea,code,pre,[data-no-i18n],.app-widget-name,.app-widget-meta,.app-group-name,.service-name,.widget-title,.ha-entity-name,.rss-list,.note-widget,.zabbix-problem-text,.app-library-copy,.app-card-name,.app-card-category,.integration-name,.integration-url,.user-row strong,.command-copy,.ops-analysis,.ipm-network-name,.json-paths';
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
  const text = node => {
    if (node.parentElement?.closest(SKIP)) return;
    const to = t(node.data); if (to !== node.data) node.data = to;
  };
  const attrs = el => {
    if (el.matches('.zabbix-problem,.ha-entity-name')) return;
    for (const name of ATTRS) { const v = el.getAttribute(name); if (v) { const to = t(v); if (to !== v) el.setAttribute(name, to); } }
  };
  const walk = node => {
    if (node.nodeType === 3) return text(node);
    if (node.nodeType !== 1) return;
    attrs(node);
    for (const el of node.querySelectorAll('[title],[placeholder],[aria-label],[alt]')) attrs(el);
    const it = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (it.nextNode()) text(it.currentNode);
  };
  // Observer callbacks run before the browser paints: no flash of the other language.
  new MutationObserver(records => {
    for (const r of records) {
      if (r.type === 'characterData') text(r.target);
      else if (r.type === 'attributes') attrs(r.target);
      else for (const n of r.addedNodes) if (n.isConnected) walk(n);
    }
  }).observe(document.documentElement, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS});
})();
