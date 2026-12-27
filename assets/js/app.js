(() => {
  'use strict';

  const apiUrl = window.PENGULAB?.api || 'api.php';
  const appRoot = document.getElementById('app');
  const state = {
    boot: null,
    csrf: '',
    view: 'dashboard',
    page: '',
    undo: [],
    editMode: false,
    layoutOriginal: null,
    layoutOriginalEngine: null,
    layoutDirty: false,
    cols: null,
    scale: {ux: 8, zoom: 1},
    selected: new Set(),
    selecting: false,
    copies: new Set(),
    compact: null,
    gap: 2,
    placeAt: null,
    appSearch: '',
    appCategory: 'all',
    appView: localStorage.getItem('pengulab-app-view') || 'compact',
    widgetRefreshTimers: new Map(),
    widgetInFlight: new Map(),
    widgetGeneration: 0,
    interactionActive: false,
    metricHistory: new Map(),
    canvasMigrationInFlight: false,
    widgetLoadedAt: new Map(),
    widgetHealth: new Map(),
  };
  const t = window.PenguI18n?.t || (text => text);
  const LOCALE = window.PenguI18n?.lang === 'en' ? 'en-GB' : 'de-DE';

  const pages = () => state.boot?.dashboards || [];
  const currentPage = () => pages().find(p => p.id === state.page) || pages()[0] || null;
  /** Tiles of the open page. state.boot.widgets holds those of all pages. */
  const pageWidgets = () => { const id = currentPage()?.id; return (state.boot?.widgets || []).filter(w => !id || !w.dashboard_id || w.dashboard_id === id); };
  const pageHash = page => page && page.id !== pages()[0]?.id ? `#dashboard/${page.id}` : '#dashboard';
  const info = (text, example = '') => window.PenguHelp?.button(text, example) || '';
  /** Same as info(); for functions that use that name themselves. */
  const help = info;
  const pageParam = () => currentPage()?.id || '';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (value) => String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  const attr = esc;
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0,2).map(x => x[0] || '').join('').toUpperCase();
  const hostOf = (url) => { try { return new URL(url).host; } catch { return url || ''; } };
  const fmt = (n) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(Number(n || 0));
  const fmtDate = (value) => { if (!value) return ''; const d = new Date(value); return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(LOCALE, { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }).format(d); };
  const fmtTime = (value) => { if (!value) return ''; const raw=typeof value==='number'&&value<1e12?value*1000:value; const d=new Date(raw); return Number.isNaN(d.getTime())?'':new Intl.DateTimeFormat(LOCALE,{hour:'2-digit',minute:'2-digit'}).format(d); };
  /** Time for today, otherwise date and time: a problem from last week must not look like one from this morning. */
  const fmtWhen = (seconds) => { const d=new Date(Number(seconds)*1000); if(!seconds||Number.isNaN(d.getTime()))return ''; const now=new Date(); if(d.toDateString()===now.toDateString())return fmtTime(d); return new Intl.DateTimeFormat(LOCALE,{day:'2-digit',month:'2-digit',...(d.getFullYear()===now.getFullYear()?{hour:'2-digit',minute:'2-digit'}:{year:'2-digit'})}).format(d); };
  const isAdmin = () => state.boot?.user?.role === 'admin';

  async function api(route, options = {}) {
    const method = options.method || (options.body ? 'POST' : 'GET');
    const url = new URL(apiUrl, window.location.href);
    url.searchParams.set('route', route);
    Object.entries(options.params || {}).forEach(([k,v]) => url.searchParams.set(k, v));
    const headers = { ...(options.headers || {}) };
    if (method !== 'GET') headers['X-PenguLab-CSRF'] = state.csrf;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method,
      signal: options.signal,
      headers,
      cache: 'no-store',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    if (response.status === 401) {
      // The session ended. Outside the editor go straight to the login page.
      if (!state.editMode && !$('#modalBackdrop')) location.reload();
      throw new Error('Sitzung abgelaufen. Bitte neu anmelden.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }

  function toast(message, type = 'ok') {
    let wrap = $('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div'); wrap.className = 'toast-wrap'; document.body.appendChild(wrap);
    }
    const el = document.createElement('div'); el.className = `toast ${type === 'error' ? 'error' : ''}`; el.textContent = message; wrap.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  function clearTimers() {
    for (const timer of state.widgetRefreshTimers.values()) clearInterval(timer);
    state.widgetRefreshTimers.clear();
    state.widgetGeneration++;
    for (const request of state.widgetInFlight.values()) request.abort?.();
    state.widgetInFlight.clear();
  }

  function setViewFromHash() {
    const [raw, detail = ''] = (location.hash.replace(/^#/, '').split('?')[0] || 'dashboard').split('/');
    const allowed = ['dashboard','apps','settings'];
    if (isAdmin() || (state.boot?.integrations||[]).length) allowed.push('integrations');
    if (isAdmin()) allowed.push('hub');
    state.view = allowed.includes(raw) ? raw : 'dashboard';
    state.detail = detail;
    if (state.view === 'dashboard') state.page = pages().some(p => p.id === detail) ? detail : pages()[0]?.id || '';
    $$('.nav-item').forEach(a => a.classList.remove('active'));
    const nav = $(`.nav-item[href$="#${state.view}"]`); if (nav) nav.classList.add('active');
  }

  function pageHead(eyebrow, title, subtitle, actions = '') {
    return `<div class="page-head"><div class="page-head-main"><div class="eyebrow">${esc(eyebrow)}</div><h1 class="page-title">${esc(title)}</h1><p class="page-subtitle">${esc(subtitle)}</p></div><div class="page-actions">${actions}</div></div>`;
  }

  function appIcon(app, className = '') {
    const image = app?.image || '';
    return `<div class="app-icon ${className}">${app?.id?appDot(app.id):''}${image ? `<img src="${attr(image)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='grid'"><span class="app-fallback" style="display:none">${esc(initials(app?.name))}</span>` : `<span class="app-fallback">${esc(initials(app?.name))}</span>`}</div>`;
  }

  /* ---- Do the apps answer? The background worker checks once a minute. ---- */
  const appState = id => state.boot?.appStatus?.[id] || null;
  const appDotView = id => { const s=appState(id);return !s||s.ok===null?null:s.ok?{off:false,text:s.ms!==null?t(`Erreichbar, ${fmt(s.ms)} ms`):t('Erreichbar')}:{off:true,text:t(`Nicht erreichbar seit ${fmtWhen(s.since)} (${t(s.error)})`)}; };
  function appDot(id) { const v=appDotView(id);return `<span class="app-dot ${v?.off?'off':''}" data-app-dot="${attr(id)}" ${v?`title="${attr(v.text)}" role="img" aria-label="${attr(v.text)}"`:'hidden'} data-no-i18n></span>`; }
  function paintAppStatus() {
    for(const dot of $$('[data-app-dot]')){
      const v=appDotView(dot.dataset.appDot);dot.hidden=!v;if(v){dot.classList.toggle('off',v.off);dot.title=v.text;dot.setAttribute('role','img');dot.setAttribute('aria-label',v.text);}
      const tile=dot.closest('.app-widget');if(tile){tile.classList.toggle('app-off',!!v?.off);const meta=$('.app-widget-meta',tile);if(meta){meta.dataset.text??=meta.textContent;meta.textContent=v?.off?t('Nicht erreichbar'):meta.dataset.text;meta.classList.toggle('app-off-label',!!v?.off);}}
    }
    updateHealth();
  }

  function groupApps(widget) {
    const ids = Array.isArray(widget?.config?.app_ids) ? widget.config.app_ids.map(String) : [];
    const byId = new Map((state.boot?.apps || []).map(app => [String(app.id), app]));
    return ids.map(id => byId.get(id)).filter(Boolean);
  }

  function groupMiniIcon(app) {
    const image = app?.image || '';
    return `<span class="app-group-mini-icon">${app?.id?appDot(app.id):''}${image ? `<img src="${attr(image)}" alt="" onerror="this.style.display='none'"><span>${esc(initials(app?.name))}</span>` : `<span>${esc(initials(app?.name))}</span>`}</span>`;
  }

  function groupedAppIds(exceptWidgetId = '') {
    const ids = new Set();
    for (const widget of pageWidgets()) {
      if (widget.type !== 'app-group' || widget.id === exceptWidgetId) continue;
      for (const id of widget.config?.app_ids || []) ids.add(String(id));
    }
    return ids;
  }

  async function boot() {
    try {
      const data = await api('bootstrap');
      state.boot = data; state.csrf = data.csrf || '';
      setViewFromHash();
      render();
      setupGlobalSearch();
      tiles.poll(true);
      if (new URL(location.href).searchParams.get('kiosk') === '1') enterKiosk(false);
      if (new URL(location.href).searchParams.get('search') === '1') {
        const clean = location.pathname + location.hash;
        history.replaceState(null, '', clean);
        setTimeout(openGlobalSearch, 60);
      }
    } catch (e) {
      appRoot.innerHTML = `<div class="section-card" style="padding:24px"><h2>PenguLab konnte nicht geladen werden</h2><p style="color:var(--muted)">${esc(e.message)}</p></div>`;
    }
  }

  async function refreshBoot({renderAfter = true} = {}) {
    const data = await api('bootstrap');
    state.boot = data; state.csrf = data.csrf || state.csrf;
    if (renderAfter) render();
    return data;
  }

  function render() {
    if (!state.boot) return;
    state.cancelInteraction?.();
    clearTimers();
    document.body.classList.toggle('editing', state.editMode && state.view === 'dashboard');
    switch (state.view) {
      case 'apps': renderApps(); break;
      case 'integrations': renderIntegrations(); break;
      case 'hub': renderHub(); break;
      case 'settings': renderSettings(); break;
      default: renderDashboard(); break;
    }
    window.scrollTo({top:0, behavior:'auto'});
  }

  const cloneConfig = value => JSON.parse(JSON.stringify(value || {}));
  const isPhoneEditor = () => matchMedia('(max-width:760px)').matches;
  const GRID_COLS = 24, GRID_SCALE = 4, GRID_MIN_H = 4, GRID_MAX_H = 32;
  const CANVAS_SNAP = 8, CANVAS_MAX_UNITS = 512;
  /**
   * A page is a number of columns that together fill the window; heights stay as they are.
   * Without a saved number the tiles themselves decide, so older layouts need no conversion.
   */
  const pageCols = () => { const edge = pageWidgets().reduce((m,w)=>Math.max(m,(Number(w.x)||0)+(Number(w.w)||0)),0), cols = state.cols ?? currentPage()?.cols; return Math.min(512,Math.max(edge, Number(cols)||120)); };
  /** Does this page close its gaps by itself? */
  const isCompact = () => state.compact ?? Boolean(currentPage()?.compact);
  const layoutRules = () => ({compact:isCompact(),gap:state.gap});
  function applyScale() {
    const grid=$('#dashboardGrid');if(!grid)return;
    grid.style.zoom='';
    if(!isCanvasLayout()||isPhoneEditor()){grid.style.removeProperty('--ux');state.scale={ux:CANVAS_SNAP,zoom:1};}
    else{
      const have=grid.clientWidth,kiosk=document.body.classList.contains('kiosk');if(!have)return;
      let ux=have/pageCols(),zoom=1;
      // Below about 80 % everything becomes smaller instead of only narrower. On a wall display it may also grow.
      if(ux<6.6){zoom=Math.max(.4,ux/6.6);ux=6.6;}else if(ux>12&&kiosk){zoom=Math.min(1.7,ux/12);ux/=zoom;}
      ux=Math.min(16,ux);grid.style.setProperty('--ux',`${ux.toFixed(3)}px`);if(zoom!==1)grid.style.zoom=zoom.toFixed(4);
      state.scale={ux:Number(ux.toFixed(3)),zoom};
    }
    for(const w of pageWidgets()){const el=grid.querySelector(`[data-widget-id="${CSS.escape(w.id)}"]`);if(el)updateWidgetSizeClasses(el,w);}
  }
  const isCanvasLayout = () => state.boot?.settings?.layout_engine === 'canvas8';
  const snapUnit = px => Math.max(0, Math.round(Number(px || 0) / CANVAS_SNAP));
  const mobileOrderOf = widget => Number.isFinite(Number(widget?.config?.mobile_order)) ? Number(widget.config.mobile_order) : ((Number(widget?.y)||0)*(isCanvasLayout()?1024:GRID_COLS) + (Number(widget?.x)||0));

  function layoutSnapshot() {
    const out = {};
    for (const w of pageWidgets()) out[w.id] = {x:w.x,y:w.y,w:w.w,h:w.h,config:cloneConfig(w.config)};
    Object.defineProperty(out,'cols',{value:state.cols});Object.defineProperty(out,'compact',{value:state.compact});
    return out;
  }

  /** Takes over the answer of the server without losing positions that are not saved yet. */
  function takeWidgets(list) {
    if(state.editMode&&state.layoutOriginal){
      const local=new Map((state.boot.widgets||[]).map(w=>[w.id,w])),page=currentPage()?.id;
      list=list.map(w=>{
        if(w.dashboard_id!==page)return w;
        const old=local.get(w.id);
        if(!old||old.dashboard_id!==page){state.layoutOriginal[w.id]={x:w.x,y:w.y,w:w.w,h:w.h,config:cloneConfig(w.config)};return w;}
        const config={...w.config};for(const key of ['font_scale','mobile_order','mobile_size']){if(old.config?.[key]===undefined)delete config[key];else config[key]=old.config[key];}
        return {...w,x:old.x,y:old.y,w:old.w,h:old.h,config};
      });
    }
    state.boot.widgets=list;for(const id of [...state.selected])if(!list.some(w=>w.id===id))state.selected.delete(id);
  }

  function beginLayoutEdit() {
    state.layoutOriginal = layoutSnapshot();
    state.layoutOriginalEngine = state.boot?.settings?.layout_engine || 'legacy24';
    state.layoutDirty = false; state.undo = [];
    state.selected.clear(); state.selecting = false;
    if (!isPhoneEditor() && !isCanvasLayout()) migrateRenderedLayoutToCanvas();
    // While editing the number of columns stays, otherwise all tiles would jump when the last one becomes narrower.
    else state.cols = pageCols();
    startEditing();
    state.editMode = true;
    renderDashboard();
  }

  /** Fixed for the whole session, so that the distances do not change while tiles are moved. */
  function startEditing(){state.compact=isCompact();state.gap=PenguLayout.usualGap(pageWidgets());}

  function migrateRenderedLayoutToCanvas() {
    const grid=$('#dashboardGrid'); if(!grid) return;
    const gridRect=grid.getBoundingClientRect();
    for(const widget of pageWidgets()){
      const el=grid.querySelector(`[data-widget-id="${CSS.escape(widget.id)}"]`); if(!el) continue;
      const r=el.getBoundingClientRect();
      widget.x=snapUnit(r.left-gridRect.left);
      widget.y=snapUnit(r.top-gridRect.top);
      widget.w=Math.max(canvasMinW(widget),snapUnit(r.width));
      widget.h=Math.max(canvasMinH(widget),snapUnit(r.height));
    }
    state.boot.settings={...(state.boot.settings||{}),layout_engine:'canvas8'};
    state.cols=Math.max(60,Math.floor(gridRect.width/CANVAS_SNAP));
    state.layoutDirty=true;
  }

  function discardLayoutEdit({renderAfter=true} = {}) {
    // Copies made in this session belong to what is being cancelled.
    const copies=[...state.copies].filter(id=>(state.boot.widgets||[]).some(w=>w.id===id));state.copies.clear();
    if(copies.length){state.boot.widgets=state.boot.widgets.filter(w=>!copies.includes(w.id));(async()=>{for(const id of copies)await api('widgets/delete',{body:{id}});})().catch(e=>toast(e.message,'error'));}
    if (state.layoutOriginal) {
      for (const widget of pageWidgets()) {
        const original = state.layoutOriginal[widget.id];
        if (original) { Object.assign(widget, {x:original.x,y:original.y,w:original.w,h:original.h}); widget.config=cloneConfig(original.config); }
      }
    }
    if(state.boot?.settings && state.layoutOriginalEngine) state.boot.settings.layout_engine=state.layoutOriginalEngine;
    state.layoutOriginal = null;
    state.layoutOriginalEngine = null;
    state.layoutDirty = false;
    state.editMode = false;
    state.cols = null; state.compact = null; state.selected.clear(); state.selecting = false;
    if (renderAfter) renderDashboard();
  }

  async function commitLayoutEdit() {
    if (!state.editMode) return;
    if (!state.layoutDirty) { discardLayoutEdit(); return; }
    const button=$('#saveLayoutBtn');if(button){button.disabled=true;button.textContent='Speichert…';}
    try {
      const d=await api('widgets/layout',{body:{engine:isCanvasLayout()?'canvas8':'legacy24',...(isCanvasLayout()&&!isPhoneEditor()?{dashboard:pageParam(),cols:pageCols(),compact:isCompact()}:{}),widgets:pageWidgets().map(({id,x,y,w,h,config})=>({id,x,y,w,h,config:cloneConfig(config)}))}});
      if(d.settings)state.boot.settings=d.settings;
      state.boot.widgets=d.widgets;if(d.dashboards)state.boot.dashboards=d.dashboards;
      state.layoutOriginal=null;state.layoutOriginalEngine=null;state.layoutDirty=false;state.editMode=false;state.cols=null;state.compact=null;state.selected.clear();state.selecting=false;state.copies.clear();
      renderDashboard();toast('Dashboard-Layout gespeichert.');
    } catch(e) {
      if(button){button.disabled=false;button.textContent='Speichern';}
      toast(e.message,'error');
    }
  }

  function renderDashboard() {
    state.cancelInteraction?.();
    const retained = new Map($$('[data-widget-body]',appRoot).map(body=>[body.dataset.widgetBody,{body,key:body.dataset.renderKey}]));
    clearTimers();
    // renderDashboard() is also called directly while entering/leaving layout edit mode.
    // Keep the body state in sync so drag handles, delete buttons and resize grips are visible.
    document.body.classList.toggle('editing', state.editMode);
    const widgets = pageWidgets();
    const title = state.boot.settings?.dashboard_title || 'My Homelab';
    const fullButton='<button class="btn icon-only" id="kioskBtn" title="Vollbild, zum Beispiel für ein Wandtablet" aria-label="Vollbild">⛶</button>';
    const dashboardActions=isAdmin()?(state.editMode
      ? `${isPhoneEditor()?'':`<button class="btn" id="undoLayoutBtn" title="Strg + Z" ${state.undo.length?'':'disabled'}>Rückgängig</button><button class="btn" id="tidyLayoutBtn" title="Richtet Kanten, Größen und Abstände aneinander aus">Aufräumen</button>${matchMedia('(pointer:coarse)').matches?`<button class="btn" id="selectModeBtn" aria-pressed="${state.selecting}">Auswählen</button>`:''}`}<button class="btn" id="cancelLayoutBtn">Abbrechen</button><button class="btn primary" id="saveLayoutBtn">Speichern</button>`
      : `${fullButton}${pages().length>1?'':'<button class="btn" id="managePagesBtn">+ Seite</button>'}<button class="btn" id="editLayoutBtn">Layout bearbeiten</button><button class="btn primary" id="addWidgetBtn">+ Widget</button>`):fullButton;
    const many=pages().length>1,page=currentPage();
    const tabs=many?`<nav class="page-tabs" aria-label="Seiten">${pages().map(p=>`<a href="${attr(pageHash(p))}" class="${p.id===page?.id?'active':''}" ${p.id===page?.id?'aria-current="page"':''} data-page="${attr(p.id)}" data-no-i18n>${esc(p.name)}</a>`).join('')}${isAdmin()&&!state.editMode?`<button type="button" id="managePagesBtn">Seiten bearbeiten</button>`:''}</nav>`:'';
    const editHint=state.editMode?(isPhoneEditor()?'<span class="edit-mode-pill">Bearbeitungsmodus</span> Kachel halten und vertikal verschieben · App auf App halten = Gruppe · Größe über ↕ ändern.':'<span class="edit-mode-pill">Bearbeitungsmodus</span> Ziehen verschiebt, Ränder und Ecke ändern die Größe.'+info('Auf eine ähnlich große Kachel ziehen: Die beiden tauschen die Plätze.\nApp auf App halten: Gruppe.\nFreie Fläche anklicken: neue Kachel genau dort.\nUmschalt + Klick oder Rahmen aufziehen: mehrere auswählen.\nAlt gedrückt halten: ohne Magnet.')):'';
    appRoot.innerHTML = pageHead('Control Center', title, 'Apps, Services und Homelab-Status an einem Ort.', dashboardActions) + (tabs||state.editMode?`<div class="dashboard-toolbar">${tabs}${state.editMode?`<span class="edit-hint">${editHint}</span>${isPhoneEditor()?'':`<button type="button" class="compact-toggle" id="compactBtn" aria-pressed="${isCompact()}" title="Kacheln rücken von selbst nach oben auf, sobald Platz frei wird">Lücken schließen</button><span class="cols-control" role="group" aria-label="Kachelbreite"><span>Kachelbreite</span><button type="button" class="widget-mini-btn" id="colsMore" title="Alle Kacheln schmaler, dafür Platz rechts">−</button><button type="button" class="widget-mini-btn" id="colsLess" title="Alle Kacheln breiter">+</button></span>`}`:''}</div>`:'') +
    `<div class="dashboard-grid ${isCanvasLayout()?'canvas-layout':''} ${isCompact()?'is-compact':''}" id="dashboardGrid" style="${isCanvasLayout()?`--canvas-height:${canvasHeightPx(widgets)}px`:''}">${widgets.length ? widgets.map(widgetShell).join('') : `<div class="empty-dashboard"><h3>Dein Dashboard ist bereit</h3><p>${isAdmin()?'Füge Apps, Statuskarten, RSS oder Add-on-Widgets hinzu.':'Für deinen Benutzer sind noch keine Dashboard-Widgets freigegeben.'}</p>${isAdmin()?'<button class="btn primary" id="emptyAddWidget">+ Erstes Widget</button>':''}</div>`}</div>`;

    $('#editLayoutBtn')?.addEventListener('click', beginLayoutEdit);
    $('#cancelLayoutBtn')?.addEventListener('click', ()=>discardLayoutEdit());
    $('#undoLayoutBtn')?.addEventListener('click', undoLayout);
    $('#tidyLayoutBtn')?.addEventListener('click', tidyLayout);
    $('#managePagesBtn')?.addEventListener('click', ()=>pages().length>1?openPagesModal():openPageModal());
    $('#kioskBtn')?.addEventListener('click', ()=>enterKiosk(true));
    // Changes to the layout are not saved yet: ask before leaving the page.
    $$('[data-page]',appRoot).forEach(a=>a.addEventListener('click',e=>{if(state.editMode&&state.layoutDirty&&!confirm(t('Die Änderungen am Layout sind noch nicht gespeichert. Trotzdem wechseln?')))e.preventDefault();}));
    $('.page-tabs a.active')?.scrollIntoView({block:'nearest',inline:'nearest'});
    applyScale();
    $('#compactBtn')?.addEventListener('click', toggleCompact);
    $('#colsMore')?.addEventListener('click', ()=>changeCols(1));
    $('#colsLess')?.addEventListener('click', ()=>changeCols(-1));
    $('#selectModeBtn')?.addEventListener('click', e=>{state.selecting=!state.selecting;e.currentTarget.setAttribute('aria-pressed',String(state.selecting));if(!state.selecting)select([]);});
    $('#saveLayoutBtn')?.addEventListener('click', commitLayoutEdit);
    $('#addWidgetBtn')?.addEventListener('click', ()=>openWidgetPicker());
    $('#emptyAddWidget')?.addEventListener('click', ()=>isAdmin()&&openWidgetPicker());
    $$('.widget-remove', appRoot).forEach(btn => btn.addEventListener('click', async e => {
      e.stopPropagation(); if (!confirm(t('Widget vom Dashboard entfernen?'))) return;
      await removeWidgets([btn.dataset.id]);
    }));
    $$('.widget-settings', appRoot).forEach(btn => btn.addEventListener('click', e => {
      e.stopPropagation(); const widget=pageWidgets().find(w=>w.id===btn.dataset.id); if(widget) openWidgetSettings(widget);
    }));
    $$('.widget-move', appRoot).forEach(btn => btn.addEventListener('click', e => {
      e.stopPropagation(); window.PenguMenu.open(btn, pages().filter(p => p.id !== currentPage()?.id).map(p => ({label: p.name, raw: true, run: () => moveToPage(btn.dataset.id, p)})));
    }));
    $$('.widget-duplicate', appRoot).forEach(btn => btn.addEventListener('click', e => { e.stopPropagation(); duplicateWidgets([btn.dataset.id]); }));
    $$('.widget-font-btn', appRoot).forEach(btn => btn.addEventListener('click', e => {
      e.stopPropagation(); const widget=pageWidgets().find(w=>w.id===btn.dataset.id); if(widget) openWidgetFont(widget,btn);
    }));
    $$('.widget-mobile-size', appRoot).forEach(btn => btn.addEventListener('click', e => {
      e.stopPropagation(); const widget=pageWidgets().find(w=>w.id===btn.dataset.id); if(widget) openMobileSizeSettings(widget);
    }));
    for(const widget of widgets){
      const body=$(`[data-widget-body="${CSS.escape(widget.id)}"]`,appRoot);
      const {font_scale:_f,mobile_order:_o,mobile_size:_m,...content}=widget.config||{};const key=JSON.stringify([widget.type,widget.title,content]);
      const old=retained.get(widget.id);
      if(old?.key===key && !['clock','camera'].includes(widget.type)) body.replaceWith(old.body);
      else if(body) body.dataset.renderKey=key;
      const tileEl=$(`.widget[data-widget-id="${CSS.escape(widget.id)}"]`,appRoot);if(tileEl)tiles.mountTile(widget,tileEl);
    }
    if(state.editMode)showSelection();
    if (state.editMode) enableGridInteractions();
    observeWidgets();
    loadWidgetData();
  }

  function widgetShell(widget) {
    const title = widget.title || t(widgetTitle(widget));
    const typeClass = (widget.type==='automation-entities'?'widget-type-homeassistant-entities ':'') + `widget-type-${String(widget.type || 'unknown').replace(/[^a-z0-9_-]/gi,'-')}`;
    const visualWidth = isCanvasLayout() ? (Number(widget.w)||0)*state.scale.ux : (Number(widget.w)||0)*56;
    const visualHeight = isCanvasLayout() ? (Number(widget.h)||0)*CANVAS_SNAP : (Number(widget.h)||0)*40;
    const sizeClass = widget.type === 'app' ? (visualWidth < 150 ? 'app-widget-xs' : visualWidth < 260 ? 'app-widget-sm' : 'app-widget-lg') : '';
    const groupSizeClass = widget.type === 'app-group' ? ((visualWidth < 135 || visualHeight < 110) ? 'app-group-sm' : (visualWidth > 220 && visualHeight > 150 ? 'app-group-lg' : 'app-group-md')) : '';
    const haCount = ['homeassistant-entities','automation-entities'].includes(widget.type) ? (Array.isArray(widget.config?.entity_ids) ? widget.config.entity_ids.length : 0) : 0;
    const haSizeClass = ['homeassistant-entities','automation-entities'].includes(widget.type) ? `${haCount===1?'ha-widget-single ':''}${visualWidth<150?'ha-widget-xs ':''}${haCount>=4||visualWidth<280?'ha-widget-dense':''}`.trim() : '';
    const settingsButton = isAdmin() && ['app','app-group','homeassistant-entities','automation-entities','integration-summary','heading','note','rss',...tiles.types].includes(widget.type) ? `<button class="widget-mini-btn widget-settings" data-id="${attr(widget.id)}" title="Einstellungen">⚙</button>` : '';
    const mobileSize = ['small','medium','large'].includes(String(widget.config?.mobile_size||'')) ? String(widget.config.mobile_size) : 'auto';
    const phoneSizeButton = isAdmin() ? `<button class="widget-mini-btn widget-mobile-size" data-id="${attr(widget.id)}" title="Größe auf Mobilgeräten">↕</button>` : '';
    const fontButton = isAdmin() ? `<button class="widget-mini-btn widget-font-btn" data-id="${attr(widget.id)}" title="Schriftgröße">Aa</button>` : '';
    const storedTitle = String(widget.title || '').trim();
    const generatedTitle = String(widgetTitle(widget) || '').trim();
    // Older PenguLab versions stored the automatically generated integration name in widget.title.
    // Treat that value as a default title, not as a user-defined custom title.
    const hasCustomTitle = !!storedTitle && !(widget.type === 'integration-summary' && storedTitle === generatedTitle) && !(widget.type === 'clock' && storedTitle === generatedTitle);
    const autoCompactHeadTypes = ['value','camera','weather','heading','homeassistant-entities','automation-entities','integration-summary','clock'];
    const hideHead = autoCompactHeadTypes.includes(widget.type) && (!hasCustomTitle || ['heading','value','camera'].includes(widget.type));
    const head = hideHead ? '' : `<div class="widget-head"><span class="widget-title">${esc(title)}</span></div>`;
    const controls = isAdmin()?`<div class="widget-editor-controls"><span class="widget-drag-handle" title="Verschieben">⠿</span><div class="widget-menu">${settingsButton}${fontButton}${phoneSizeButton}${pages().length>1?`<button class="widget-mini-btn widget-move" data-id="${attr(widget.id)}" title="Auf andere Seite verschieben">⇢</button>`:''}${widget.type==='app-group'?'':`<button class="widget-mini-btn widget-duplicate" data-id="${attr(widget.id)}" title="Duplizieren">⧉</button>`}<button class="widget-mini-btn widget-geometry" data-id="${attr(widget.id)}" title="Größe" aria-haspopup="menu">↔</button><button class="widget-mini-btn widget-remove" data-id="${attr(widget.id)}" title="Entfernen">×</button></div></div>${['n','e','s','w'].map(edge=>`<span class="widget-edge ${edge}" data-edge="${edge}"></span>`).join('')}<span class="widget-resize" title="Größe ändern"></span>`:'';
    return `<section class="widget ${typeClass} ${sizeClass} ${groupSizeClass} ${haSizeClass} mobile-size-${mobileSize} ${hideHead?'widget-no-head':''}" data-widget-id="${attr(widget.id)}" style="--x:${Number(widget.x)||0};--y:${Number(widget.y)||0};--w:${Number(widget.w)||3};--h:${Number(widget.h)||8};--cx:${Number(widget.x)||0};--cy:${Number(widget.y)||0};--cw:${Number(widget.w)||3};--ch:${Number(widget.h)||8};--mobile-order:${mobileOrderOf(widget)};--wfs:${widgetScale(widget)}">
      ${head}
      <div class="widget-body" data-widget-body="${attr(widget.id)}"><div class="widget-loading">Lädt…</div></div>${controls}
    </section>`;
  }

  function widgetTitle(widget) {
    if (widget.type === 'app') {
      const app = (state.boot.apps || []).find(a => a.id === widget.config?.app_id); return app?.name || 'App';
    }
    if (widget.type === 'app-group') return widget.title || 'Apps';
    if (widget.type === 'clock') return 'Zeit';
    if (widget.type === 'note') return 'Notiz';
    if (widget.type === 'heading') return 'Überschrift';
    if (tiles.types.includes(widget.type)) return tiles.titleOf(widget);
    if (widget.type === 'rss') return 'News';
    if (widget.type === 'penguops-health') return 'PenguOps';
    if (widget.type === 'ipmanager-summary') return 'IP Manager';
    if (widget.type === 'integration-summary') {
      const i = (state.boot.integrations || []).find(x => x.id === widget.config?.integration_id); return i?.name || 'Service';
    }
    if (['homeassistant-entities','automation-entities'].includes(widget.type)) {
      return widget.title || (state.boot.integrations||[]).find(i=>i.id===widget.config?.integration_id)?.name || 'Smart Home';
    }
    return 'Widget';
  }

  function integrationRefreshMs(widget) {
    const integration=(state.boot.integrations||[]).find(i=>i.id===widget.config?.integration_id);
    const seconds=Number(integration?.config?.refresh_interval)||Number(integration?.refresh_seconds)||30;
    return Math.max(5,Math.min(300,seconds))*1000;
  }
  const REMOTE_WIDGETS=['integration-summary','homeassistant-entities','automation-entities','rss','value','compare','calendar','weather'];
  const isRemote=widget=>REMOTE_WIDGETS.includes(widget.type);
  /** 0 = the widget has nothing to refresh. */
  function widgetRefreshMs(widget) {
    if(['rss','calendar','weather'].includes(widget.type))return 300000;
    if(widget.type==='compare')return 30000;
    if(isRemote(widget))return integrationRefreshMs(widget);
    return ['ipmanager-summary','penguops-health'].includes(widget.type)?60000:0;
  }
  /** Browsers pause hidden tabs. Catch up at once instead of showing old values until the next tick. */
  function refreshDueWidgets() {
    if(document.hidden||state.view!=='dashboard'||state.interactionActive||!state.boot)return;
    for(const widget of pageWidgets()){
      const ms=widgetRefreshMs(widget);
      if(ms&&Date.now()-(state.widgetLoadedAt.get(widget.id)||0)>=ms)loadOneWidget(widget,true);
    }
  }

  function loadWidgetData() {
    const generation=state.widgetGeneration;
    const schedule=(widget,ms)=>{
      const timer=setTimeout(async()=>{
        if(generation!==state.widgetGeneration)return;
        if(!document.hidden&&!state.interactionActive)await loadOneWidget(widget,true);
        if(generation===state.widgetGeneration)schedule(widget,ms);
      },ms);
      state.widgetRefreshTimers.set(widget.id,timer);
    };
    for(const widget of pageWidgets()){
      const body=$(`[data-widget-body="${CSS.escape(widget.id)}"]`);
      const remote=isRemote(widget),every=widgetRefreshMs(widget);
      if(!body?.querySelector('.widget-loading')&&!['clock','camera'].includes(widget.type)){
        // Reuse the live DOM when entering/leaving the editor, with no request burst.
      }else if(remote){loadCachedWidget(widget).finally(()=>{if(generation===state.widgetGeneration)loadOneWidget(widget,true);});}
      else loadOneWidget(widget);
      if(every)schedule(widget,every);
    }
    updateHealth();
  }

  async function loadCachedWidget(widget) {
    const body=$(`[data-widget-body="${CSS.escape(widget.id)}"]`),generation=state.widgetGeneration;
    if(!body)return;
    try{
      const result=await api('widgets/data',{params:{id:widget.id,cached:'1'}}),data=result.data||{};
      if(generation===state.widgetGeneration&&body.isConnected&&!state.interactionActive&&(data.cached||(data.history?.a||[]).length||(data.history?.b||[]).length)){
        // Values from the last visit are shown at once, but marked until the service has answered.
        const old=data.cached&&Number(data.cache_age)*1000>widgetRefreshMs(widget)*2+15000;
        renderWidgetData(body,widget,old?{...data,pending:true}:data);
      }
    }catch(_){/* optional cache */}
  }

  async function loadOneWidget(widget,silent=false){
    const body=$(`[data-widget-body="${CSS.escape(widget.id)}"]`),generation=state.widgetGeneration;
    if(!body||state.interactionActive)return;
    if(state.widgetInFlight.has(widget.id))return;
    const controller=new AbortController();
    state.widgetInFlight.set(widget.id,controller);
    try{
      // Apps are part of the bootstrap data; asking the server for each tile only delayed the page.
      if(widget.type==='app'){renderWidgetData(body,widget,{kind:'app',app:(state.boot.apps||[]).find(a=>String(a.id)===String(widget.config?.app_id))||null});return;}
      if(widget.type==='app-group'){renderWidgetData(body,widget,{kind:'app-group',apps:groupApps(widget),title:widget.title||'Apps'});return;}
      if(widget.type==='clock'){renderClock(body,widget.id);return;}
      if(widget.type==='camera'){tiles.camera(body,widget);return;}
      if(widget.type==='heading'){body.innerHTML=`<div class="heading-widget" data-no-i18n><span>${esc(widget.title||'…')}</span></div>`;return;}
      if(widget.type==='note'){body.innerHTML=`<div class="note-widget">${esc(widget.config?.text||t('Noch keine Notiz.'))}</div>`;scheduleFit();return;}
      const result=await api('widgets/data',{params:{id:widget.id},signal:controller.signal});
      if(generation===state.widgetGeneration&&body.isConnected&&!state.interactionActive){state.widgetLoadedAt.set(widget.id,Date.now());renderWidgetData(body,widget,result.data||{});}
    }catch(e){if(e.name!=='AbortError'&&generation===state.widgetGeneration&&body.isConnected)showWidgetError(body,widget,e);}
    finally{if(state.widgetInFlight.get(widget.id)===controller)state.widgetInFlight.delete(widget.id);}
  }

  function showWidgetError(body,widget,error) {
    const message=error instanceof TypeError?'PenguLab ist nicht erreichbar.':error.message;
    if(body.querySelector('.widget-loading,.widget-error')||!body.childElementCount){
      const retry=widgetRefreshMs(widget)?'<small>Neuer Versuch folgt automatisch.</small>':'';
      body.classList.remove('is-stale','is-pending');body.dataset.fingerprint='';
      body.innerHTML=`<div class="widget-error" title="${attr(message)}"><strong>${esc(widget.title||widgetTitle(widget))}</strong><span>${esc(message)}</span>${retry}</div>`;
      setWidgetHealth(widget,'offline');scheduleFit();return;
    }
    // Something is on screen already: keep it, but do not let it pass for current.
    body.dataset.fingerprint='';
    markWidgetState(body,widget,{stale:true,error:message,fetched_at:Number(body.dataset.fetchedAt)||0});
  }

  /** The same marking for every remote widget, uploaded packages included. */
  function markWidgetState(body,widget,data) {
    const stale=!!data.stale,pending=!stale&&!!data.pending;
    body.querySelector(':scope>.widget-stale')?.remove();
    body.classList.toggle('is-stale',stale);body.classList.toggle('is-pending',pending);
    if(stale||pending){
      $$('.service-heading .status-dot',body).forEach(el=>el.className=`status-dot ${stale?'offline':'neutral'}`);
      $$('.service-heading .service-state',body).forEach(el=>{el.className=`service-state ${stale?'offline':'neutral'}`;el.textContent=stale?'Offline':'Wird geprüft';});
      const when=fmtWhen(data.fetched_at),bar=document.createElement('div');
      bar.className='widget-stale';bar.title=data.error||'';
      bar.innerHTML=`<span>${stale?'Offline':'Aktualisiere…'}${when?` · Stand ${esc(when)}`:''}</span>`;
      body.append(bar);
    }
    if(isRemote(widget)&&!pending)setWidgetHealth(widget,stale?'offline':'ok');
  }

  function setWidgetHealth(widget,value){if(!isRemote(widget)||state.widgetHealth.get(widget.id)===value)return;state.widgetHealth.set(widget.id,value);updateHealth();}
  const updateHealth = () => tiles.paint();

  /* ---- Text size: never let a larger font cut off what fitted before ---- */
  const widgetScale=widget=>Math.max(.7,Math.min(2.5,Number(widget?.config?.font_scale)||1));
  const FIT_TEXT='.metric-value,.metric-label,.app-widget-name,.app-group-name,.ha-entity-name,.ha-entity-state,.service-name,.service-state,.service-action,.clock-time,.clock-date,.pbs-task-name,.value-label,.value-number,.compare-name';
  const fitObserver='ResizeObserver' in window?new ResizeObserver(()=>scheduleFit()):null;
  let fitFrame=0;
  function observeWidgets(){if(!fitObserver)return;fitObserver.disconnect();$$('.widget',appRoot).forEach(el=>fitObserver.observe(el));}
  function scheduleFit(){if(!fitFrame)fitFrame=requestAnimationFrame(()=>{fitFrame=0;if(!state.interactionActive){fitWidgets();tiles.fill();}});}
  function fitCost(body){
    let cut=0;const top=body.getBoundingClientRect().top;
    for(const el of body.querySelectorAll(FIT_TEXT)){if(el.scrollWidth>el.clientWidth||el.scrollHeight>el.clientHeight+3)cut++;if(el.getBoundingClientRect().top<top-1)cut++;}
    // Centred content also grows upwards, which scrollHeight does not report.
    for(const el of body.querySelectorAll('.app-icon,.app-group-preview,.ops-tile strong,.ha-entity'))if(el.getBoundingClientRect().top<top+2)cut++;
    // Lists scroll by design. Everything else has to fit into the tile.
    return Math.max(0,body.scrollHeight-body.clientHeight-1)+Math.max(0,body.scrollWidth-body.clientWidth-1)+cut*12;
  }
  function fitWidgets(){
    if(state.view!=='dashboard')return;
    const ui=window.PenguFont?.scale||1,items=[];
    for(const widget of pageWidgets()){
      const el=$(`[data-widget-id="${CSS.escape(widget.id)}"]`,appRoot),body=el&&$('.widget-body',el);if(!body)continue;
      const target=ui*widgetScale(widget);
      if(target<=1){el.style.removeProperty('--fit');el.classList.remove('text-large');el.dataset.fit='1';continue;}
      items.push({widget,el,body,target,lo:1,hi:target});
    }
    if(!items.length)return;
    // Every step writes all sizes first and reads afterwards, so the page is laid out once per step.
    const apply=pick=>{for(const i of items)i.el.style.setProperty('--fit',String(pick(i)/i.target));};
    // The reference is the tile as it looks at 100 %. Larger text may additionally wrap names.
    for(const i of items)i.el.classList.remove('text-large');
    apply(()=>1);for(const i of items)i.base=fitCost(i.body);
    for(const i of items)i.el.classList.add('text-large');
    apply(i=>i.target);for(const i of items)if(fitCost(i.body)<=i.base)i.lo=i.target;
    for(let step=0;step<5&&items.some(i=>i.lo<i.hi);step++){
      apply(i=>i.lo<i.hi?(i.lo+i.hi)/2:i.lo);
      for(const i of items)if(i.lo<i.hi){const mid=(i.lo+i.hi)/2;if(fitCost(i.body)<=i.base)i.lo=mid;else i.hi=mid;}
    }
    // Ellipses appear at fractions of a pixel, measurements are whole pixels: keep a small reserve.
    for(const i of items)if(i.lo<i.target)i.lo=Math.max(1,i.lo*.985);
    // Equal tiles get equal text: one long name must not make its neighbour look different.
    const groups=new Map();
    for(const i of items){
      const kind=['app','app-group'].includes(i.widget.type)?'app':i.widget.type,integration=(state.boot.integrations||[]).find(x=>x.id===i.widget.config?.integration_id)?.type||'';
      i.key=[kind,['pihole','adguardhome'].includes(integration)?'dns':integration,i.el.offsetWidth,i.el.offsetHeight,i.target].join('|');
      groups.set(i.key,Math.min(groups.get(i.key)??Infinity,i.lo));
    }
    apply(i=>groups.get(i.key));
    for(const i of items){if(groups.get(i.key)<=1)i.el.classList.remove('text-large');i.el.dataset.fit=(groups.get(i.key)/i.target).toFixed(3);}
  }
  function openWidgetFont(widget,button){
    if(!window.PenguFont)return;
    const el=button.closest('.widget'),base='Zusätzlich zur Schriftgröße deines Benutzerkontos. Wird mit dem Layout gespeichert.';let popover=null;
    const hint=()=>requestAnimationFrame(()=>requestAnimationFrame(()=>{const fit=Number(el.dataset.fit)||1;popover?.text(t(fit<.97?'Mehr passt nicht in diese Kachel. Zieh sie größer, dann wächst die Schrift mit.':base));}));
    const {el:control}=window.PenguFont.control({value:widgetScale(widget),min:70,max:250,label:t('Schriftgröße'),onChange:value=>{
      widget.config={...(widget.config||{})};if(value===1)delete widget.config.font_scale;else widget.config.font_scale=value;
      el.style.setProperty('--wfs',String(value));markLayoutDirty();scheduleFit();hint();
    }});
    popover=window.PenguFont.openPopover(button,t('Schriftgröße dieser Kachel'),t(base),control,el);if(popover)hint();
  }

  function renderClock(body,id) {
    const tick=()=>{
      const now=new Date();
      body.innerHTML=`<div class="clock-widget"><div><div class="clock-time">${new Intl.DateTimeFormat(LOCALE,{hour:'2-digit',minute:'2-digit'}).format(now)}</div><div class="clock-date">${new Intl.DateTimeFormat(LOCALE,{weekday:'long',day:'2-digit',month:'long'}).format(now)}</div></div></div>`;
      // Switch exactly at the full minute.
      state.widgetRefreshTimers.set(`clock-${id}`,setTimeout(tick,60050-(now.getSeconds()*1000+now.getMilliseconds())));
    };
    tick();scheduleFit();
  }

  function renderWidgetData(body, widget, data) {
    const {cached,fetched_at,cache_age,integration,...visible}=data;
    // Check times change with every request; only name and settings of the integration matter for the picture.
    const fingerprint=JSON.stringify([visible,integration?.name,integration?.config]);
    if(fetched_at)body.dataset.fetchedAt=fetched_at;
    if(body.dataset.fingerprint===fingerprint||body.contains(document.activeElement)&&document.activeElement.matches('input,select,textarea'))return;
    body.dataset.fingerprint=fingerprint;
    const scrolled=$$('*',body).filter(el=>el.scrollTop>0).map(el=>[el.className,el.scrollTop]);
    paintWidget(body,widget,data);
    for(const [name,top] of scrolled){const el=name&&$$('*',body).find(x=>x.className===name);if(el)el.scrollTop=top;}
    if(isRemote(widget))markWidgetState(body,widget,data);
    tiles.paint(widget);scheduleFit();
  }

  function paintWidget(body, widget, data) {
    if (data.kind === 'app') {
      const app = data.app;
      if (!app) { body.innerHTML = '<div class="widget-error">App wurde entfernt.</div>'; return; }
      const size = widget.w <= 1 ? 'xs' : widget.w === 2 ? 'sm' : 'lg';
      const requested = widget.config?.layout || 'auto';
      const layout = requested === 'auto' ? (widget.w <= 2 ? 'vertical' : (widget.h >= 8 && widget.w <= 3 ? 'vertical' : 'horizontal')) : requested;
      body.innerHTML = `<a class="app-widget app-widget-${size} app-layout-${attr(layout)}" href="${attr(app.url)}" target="_blank" rel="noopener" title="${attr(app.name)} öffnen">${appIcon(app)}<div class="app-widget-copy"><div class="app-widget-name">${esc(app.name)}</div><div class="app-widget-meta">${esc(app.category || hostOf(app.url))}</div></div><span class="app-widget-open" aria-hidden="true">↗</span></a>`;
      paintAppStatus();
      body.querySelector('.app-widget')?.addEventListener('click', e=>{if(state.editMode){e.preventDefault();e.stopPropagation();}});
      return;
    }
    if (data.kind === 'app-group') {
      const apps = data.apps || groupApps(widget); const preview = apps.slice(0,4);
      body.innerHTML = `<button class="app-group-widget" type="button" title="${attr(widget.title || 'Apps')} öffnen"><span class="app-group-preview">${preview.map(groupMiniIcon).join('')}${apps.length>4?`<span class="app-group-count">+${apps.length-4}</span>`:''}</span><span class="app-group-name">${esc(widget.title || 'Apps')}</span><span class="app-group-meta">${apps.length} App${apps.length===1?'':'s'}</span></button>`;
      body.querySelector('.app-group-widget')?.addEventListener('click', e=>{e.preventDefault();e.stopPropagation();if(!state.editMode)openAppGroup(widget);});
      return;
    }
    if (data.kind === 'penguops') {
const level = data.level || 'unknown', open = (data.services || []).flatMap(s => s.issues.filter(i => i.severity !== 'info').map(i => ({name:s.name, ...i}))).sort((a,b) => (a.severity === 'critical' ? 0 : 1) - (b.severity === 'critical' ? 0 : 1));
      body.innerHTML=`<a href="?addon=penguops" class="ops-tile ${attr(level)}" title="PenguOps öffnen"><strong><i aria-hidden="true"></i><span>${esc(data.headline)}</span></strong>${open.length ? `<ul>${open.slice(0,4).map(i=>`<li class="${attr(i.severity)}"><b data-no-i18n>${esc(i.name)}</b> <span>${esc(i.message)}</span></li>`).join('')}</ul>` : `<div>${data.assessed} von ${data.total} Diensten bewertet</div>`}</a>`;
      return;
    }
    const special = tiles.render(widget, data);
    if (special !== null) { body.innerHTML = special; const head=body.closest('.widget')?.querySelector('.widget-title');if(head&&!widget.title)head.textContent=t(widgetTitle(widget)); return; }
    if (data.kind === 'ipmanager') {
      body.innerHTML = `<div class="metric-grid"><div class="metric"><div class="metric-label">Netze</div><div class="metric-value">${fmt(data.networks)}</div></div><div class="metric"><div class="metric-label">Geräte</div><div class="metric-value">${fmt(data.devices)}</div></div></div>`;
      return;
    }
    if (data.kind === 'rss') {
      const items = data.items || [];
      body.innerHTML = `<div class="rss-list">${items.length ? items.map(i => `<a class="rss-item" href="${attr(i.link || '#')}" ${i.link ? 'target="_blank" rel="noopener"' : ''}><div><div class="rss-title">${esc(i.title)}</div>${i.description ? `<div class="rss-desc">${esc(i.description)}</div>` : ''}</div><div class="rss-date">${esc(fmtDate(i.date))}</div></a>`).join('') : '<div class="widget-loading">Keine Meldungen.</div>'}</div>`;
      return;
    }
    if (data.kind === 'automation') {
      body.innerHTML=automationWidgetHtml(widget,data);bindAutomationActions(body,widget,data);return;
    }
    if (data.kind === 'homeassistant') {
      body.innerHTML = homeAssistantWidgetHtml(widget, data);
      bindHomeAssistantActions(body, widget, data);
      return;
    }
    if (data.kind === 'integration') {
      if (data.history) hydrateMetricHistory(data.integration || {}, data.history);
      else updateMetricHistory(data.integration || {}, data.summary || {});
      body.innerHTML = integrationSummaryHtml(data.integration || {}, data.summary || {}, !!data.stale);
      bindIntegrationActions(body, widget, data.integration || {});
      return;
    }
    body.innerHTML = `<pre style="font-size:10px;overflow:auto">${esc(JSON.stringify(data,null,2))}</pre>`;
  }

  function haIconSvg(entity){
    const domain=entity?.domain||String(entity?.entity_id||'').split('.')[0];
    const dc=String(entity?.device_class||'').toLowerCase();
    const common='viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
    if(dc==='battery')return `<svg ${common}><rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 10v4"/><path d="M6 10h7"/></svg>`;
    if(['power','energy'].includes(dc))return `<svg ${common}><path d="M13 2 5 14h6l-1 8 9-13h-6z"/></svg>`;
    if(dc==='temperature')return `<svg ${common}><path d="M10 14.8V5a2 2 0 1 1 4 0v9.8a4 4 0 1 1-4 0Z"/><path d="M12 11v6"/></svg>`;
    if(domain==='light')return `<svg ${common}><path d="M9 18h6"/><path d="M10 22h4"/><path d="M8.4 14.5A6 6 0 1 1 15.6 14.5c-.9.8-1.6 1.6-1.8 2.5h-3.6c-.2-.9-.9-1.7-1.8-2.5Z"/></svg>`;
    if(domain==='switch')return `<svg ${common}><path d="M12 2v10"/><path d="M7.1 5.1a8 8 0 1 0 9.8 0"/></svg>`;
    if(domain==='cover')return `<svg ${common}><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 8h16M4 13h16M4 18h16"/></svg>`;
    return `<svg ${common}><path d="M4 18V9M9 18V5M14 18v-7M19 18V3"/></svg>`;
  }

  function haStateLabel(entity){
    const domain=entity?.domain||'';const state=String(entity?.state??'unknown');
    if(state==='unavailable')return 'Nicht verfügbar';if(state==='unknown')return 'Unbekannt';
    if(domain==='switch'||domain==='light'){if(state==='on'){if(domain==='light'&&Number.isFinite(Number(entity?.brightness)))return `An · ${Math.round(Number(entity.brightness)/255*100)}%`;return 'An';}if(state==='off')return 'Aus';}
    if(domain==='cover'){
      const pos=Number(entity?.current_position);const suffix=Number.isFinite(pos)?` · ${Math.round(pos)}%`:'';
      const names={open:'Offen',closed:'Geschlossen',opening:'Öffnet',closing:'Schließt'};return `${names[state]||state}${suffix}`;
    }
    // Same decimal separator as in all other widgets; the number of digits stays as reported.
    const digits=/^-?\d{1,12}(?:\.(\d{1,6}))?$/.exec(state),shown=digits&&(entity?.unit||digits[1])?new Intl.NumberFormat(LOCALE,{minimumFractionDigits:digits[1]?.length||0,maximumFractionDigits:digits[1]?.length||0}).format(Number(state)):state;
    return `${shown}${entity?.unit?` ${entity.unit}`:''}`;
  }

  function homeAssistantWidgetHtml(widget,data){
    const entities=data.entities||[];const requestedDisplay=data.display||widget.config?.display||'auto';const display=requestedDisplay==='auto'?((widget.w<=2||widget.h<=4)?'compact':'tiles'):requestedDisplay;const icons=data.show_icons!==false;const controls=data.show_controls!==false;
    if(!entities.length)return '<div class="widget-loading">Keine Entitäten ausgewählt.</div>';
    return `<div class="ha-entity-grid ha-display-${attr(display)}">${entities.map(e=>{
      const unavailable=['unavailable','unknown'].includes(String(e.state));const numeric=Number(e.state);const percent=e.unit==='%'&&Number.isFinite(numeric);
      const domain=e.domain||String(e.entity_id||'').split('.')[0];
      let action='';
      if(controls&&(domain==='switch'||domain==='light'))action=`<button class="ha-toggle ${e.state==='on'?'on':''}" data-ha-action="toggle" data-ha-entity="${attr(e.entity_id)}" title="${e.state==='on'?'Ausschalten':'Einschalten'}" aria-label="Schalten"><span></span></button>`;
      if(controls&&domain==='cover')action=`<div class="ha-cover-actions"><button data-ha-action="open" data-ha-entity="${attr(e.entity_id)}" title="Öffnen">↑</button><button data-ha-action="stop" data-ha-entity="${attr(e.entity_id)}" title="Stop">■</button><button data-ha-action="close" data-ha-entity="${attr(e.entity_id)}" title="Schließen">↓</button></div>`;
      const opens=numeric===numeric&&e.state!==''||['switch','light'].includes(domain);
      return `<div class="ha-entity ${unavailable?'unavailable':''} ha-domain-${attr(domain)}" ${opens?`data-entity-open="${attr(e.entity_id)}" data-name="${attr(e.name||e.entity_id)}" data-unit="${attr(e.unit||'')}" title="Verlauf anzeigen" ${state.editMode?'':'tabindex="0" role="button"'}`:''}>${icons?`<div class="ha-entity-icon">${haIconSvg(e)}</div>`:''}<div class="ha-entity-copy"><div class="ha-entity-name" title="${attr(e.entity_id)}">${esc(e.name||e.entity_id)}</div><div class="ha-entity-state">${esc(haStateLabel(e))}</div>${percent?`<div class="ha-percent"><span style="width:${Math.max(0,Math.min(100,numeric))}%"></span></div>`:''}</div>${action}</div>`;
    }).join('')}</div>`;
  }

  function bindHomeAssistantActions(body,widget,data){
    $$('[data-ha-action]',body).forEach(btn=>btn.onclick=async e=>{
      e.preventDefault();e.stopPropagation();const integrationId=widget.config?.integration_id;if(!integrationId)return;
      const payload={id:integrationId,entity_id:btn.dataset.haEntity,action:btn.dataset.haAction};
      btn.disabled=true;
      try{await api('homeassistant/action',{body:payload});await new Promise(r=>setTimeout(r,180));await loadOneWidget(widget,true);}catch(err){btn.disabled=false;toast(err.message,'error')}
    });
  }

  function automationWidgetHtml(widget,data){
    const controls=data.show_controls!==false,icons=data.show_icons!==false;
    return `<div class="ha-entity-grid ha-display-${attr(data.display||'auto')}">${(data.entities||[]).map(e=>{
      const available=e.state!=='unavailable'&&e.state!=='unknown';let action='';
      if(controls&&e.writable){
        const disabled=available||e.domain==='button'?'':'disabled';
        if(e.domain==='switch')action=`<button class="ha-toggle ${e.state==='on'?'on':''}" data-auto-action="set" data-entity="${attr(e.entity_id)}" ${disabled} aria-label="${attr(e.name)} schalten"><span></span></button>`;
        if(e.domain==='button')action=`<button class="btn small" data-auto-action="trigger" data-entity="${attr(e.entity_id)}">Auslösen</button>`;
        if(e.domain==='number')action=`<input class="automation-number" type="number" data-auto-number="${attr(e.entity_id)}" aria-label="${attr(e.name)}" value="${available?attr(e.value):''}" ${Number.isFinite(e.min)?`min="${e.min}"`:''} ${Number.isFinite(e.max)?`max="${e.max}"`:''} step="${Number.isFinite(e.step)&&e.step>0?e.step:'any'}" ${disabled}>`;
      }
      return `<div class="ha-entity ${available?'':'unavailable'}">${icons?`<div class="ha-entity-icon">${haIconSvg(e)}</div>`:''}<div class="ha-entity-copy"><div class="ha-entity-name" title="${attr(e.entity_id)}">${esc(e.name)}</div><div class="ha-entity-state">${esc(e.domain==='button'?'Aktion':haStateLabel(e))}</div></div>${action}</div>`;
    }).join('')}</div>`;
  }
  function bindAutomationActions(body,widget,data){
    const send=async(control,id,action,value)=>{
      if(state.editMode)return;control.disabled=true;
      try{await api('automation/action',{body:{id:widget.config.integration_id,entity_id:id,action,...(value!==undefined?{value}:{})}});body.dataset.fingerprint='';await loadOneWidget(widget,true);}
      catch(e){toast(e.message,'error');}finally{if(control.isConnected)control.disabled=false;}
    };
    $$('[data-auto-action]',body).forEach(b=>b.onclick=e=>{e.preventDefault();e.stopPropagation();const entity=data.entities.find(x=>x.entity_id===b.dataset.entity);send(b,b.dataset.entity,b.dataset.autoAction,b.dataset.autoAction==='set'?entity.state!=='on':undefined);});
    $$('[data-auto-number]',body).forEach(input=>input.onchange=()=>{if(!input.checkValidity()||input.value===''){input.reportValidity();return;}send(input,input.dataset.autoNumber,'set',Number(input.value));});
  }

  async function openHomeAssistantWidgetModal(integrationId,existingWidget=null){
    const integration=(state.boot.integrations||[]).find(i=>i.id===integrationId&&['homeassistant','iobroker','nodered'].includes(i.type));
    if(!integration){toast('Home Assistant Integration nicht gefunden.','error');return;}
    const automation=integration.type!=='homeassistant',service=integration.name,widgetType=automation?'automation-entities':'homeassistant-entities';
    showModal(existingWidget?`${service} Widget bearbeiten`:`${service} Widget`,'Lade verfügbare Entitäten…','');
    let entities=[];
    try{const d=await api(automation?'automation/entities':'homeassistant/entities',{body:{id:integrationId}});entities=d.entities||[];}catch(e){closeModal();toast(e.message,'error');return;}
    const selected=new Set((existingWidget?.config?.entity_ids||[]).map(String));
    for(const id of selected)if(!entities.some(e=>e.entity_id===id))entities.push({entity_id:id,name:id,domain:'sensor',state:'unavailable'});
    const display=existingWidget?.config?.display||'auto';const showIcons=existingWidget?.config?.show_icons!==false;const showControls=existingWidget?.config?.show_controls!==false;
    const entityRows=entities.map(e=>`<label class="ha-picker-row" data-ha-search="${attr(`${e.name} ${e.entity_id} ${e.domain}`.toLowerCase())}"><input type="checkbox" data-ha-pick="${attr(e.entity_id)}" ${selected.has(e.entity_id)?'checked':''}><span class="ha-picker-icon">${haIconSvg(e)}</span><span class="ha-picker-copy"><strong>${esc(e.name)}</strong><small>${esc(e.entity_id)} · ${esc(haStateLabel(e))}</small></span><span class="ha-picker-domain">${esc(e.domain)}</span></label>`).join('');
    showModal(existingWidget?`${service} Widget bearbeiten`:`${service} Widget`,automation?'Bis zu 8 Datenpunkte auswählen. Schreibbare Werte können gesteuert werden.':'Bis zu 8 Sensoren, Schalter, Lichter oder Cover auswählen.',`<div class="field-row"><label>Titel${info('Freiwillig. Steht oben auf der Kachel.','PV und Energie')}</label><input id="haWidgetTitle" value="${attr(existingWidget?.title||'') }"></div><div class="form-grid"><div class="field-row"><label>Darstellung</label><select id="haWidgetDisplay"><option value="auto" ${display==='auto'?'selected':''}>Automatisch</option><option value="tiles" ${display==='tiles'?'selected':''}>Kacheln</option><option value="compact" ${display==='compact'?'selected':''}>Kompakt</option></select></div><div class="field-row"><label>Entitäten suchen${info('Sucht in Name, Kennung und Art, zum Beispiel „light“ für alle Lichter.')}</label><input id="haEntitySearch" type="search"></div></div><div class="ha-picker-options"><label><input id="haShowIcons" type="checkbox" ${showIcons?'checked':''}> Icons anzeigen</label><label><input id="haShowControls" type="checkbox" ${showControls?'checked':''}> Steuerung anzeigen</label><span id="haSelectedCount">${selected.size}/8 ausgewählt</span></div><div class="ha-picker-list">${entityRows||'<div class="widget-loading">Keine unterstützten Entitäten gefunden.</div>'}</div>`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveHaWidget">${existingWidget?'Speichern':'Hinzufügen'}</button>`,modal=>{
      const search=$('#haEntitySearch',modal),count=$('#haSelectedCount',modal);const checks=$$('[data-ha-pick]',modal);
      const updateCount=()=>{const n=checks.filter(c=>c.checked).length;count.textContent=`${n}/8 ausgewählt`;checks.forEach(c=>c.disabled=!c.checked&&n>=8)};
      checks.forEach(c=>c.onchange=updateCount);updateCount();
      search.oninput=()=>{const q=search.value.trim().toLowerCase();$$('[data-ha-search]',modal).forEach(row=>row.hidden=!!q&&!row.dataset.haSearch.includes(q))};
      $('#saveHaWidget',modal).onclick=async()=>{const ids=checks.filter(c=>c.checked).map(c=>c.dataset.haPick).slice(0,8);if(!ids.length){toast('Wähle mindestens eine Entität.','error');return;}const config={...(existingWidget?.config||{}),integration_id:integrationId,entity_ids:ids,display:$('#haWidgetDisplay',modal).value,show_icons:$('#haShowIcons',modal).checked,show_controls:$('#haShowControls',modal).checked};const title=$('#haWidgetTitle',modal).value.trim();try{if(existingWidget){const d=await api('widgets/update',{body:{id:existingWidget.id,title,config}});takeWidgets(d.widgets);closeModal();renderDashboard();toast('Home Assistant Widget gespeichert.');}else{closeModal();const w=(ids.length===1?1:(ids.length===2?2:(ids.length<=4?3:4)))*2,h=(ids.length<=2?1:(ids.length<=4?2:3))*GRID_SCALE;await createWidget({type:widgetType,title,config,w,h});}}catch(e){toast(e.message,'error')}};
    });
  }

  function integrationOption(integration,key,def=true){const cfg=integration?.config||{};return Object.prototype.hasOwnProperty.call(cfg,key)?Boolean(cfg[key]):def;}
  function historyBucket(key){if(!state.metricHistory.has(key))state.metricHistory.set(key,{last:null,a:[],b:[]});return state.metricHistory.get(key);}
  function hydrateMetricHistory(integration,history){
    const metric=history?.metric||'';if(!metric)return;
    const key=`${integration.id}:${metric}`;
    const existing=historyBucket(key);
    existing.a=(history.a||[]).map(Number).filter(Number.isFinite);
    existing.b=(history.b||[]).map(Number).filter(Number.isFinite);
    existing.last=null;
  }
  function updateMetricHistory(integration,summary){
    const type=integration.type||'', now=Date.now();
    if(type==='pihole'||type==='adguardhome'){
      const h=historyBucket(`${integration.id}:dns`), current={t:now,a:Number(summary.queries||0),b:Number(summary.blocked||0)};
      if(h.last){const mins=Math.max((current.t-h.last.t)/60000,.1);h.a.push(Math.max(0,(current.a-h.last.a)/mins));h.b.push(Math.max(0,(current.b-h.last.b)/mins));if(h.a.length>30)h.a.shift();if(h.b.length>30)h.b.shift();}h.last=current;
    }
    if(type==='opnsense'&&summary.traffic){
      const rawRx=summary.traffic.rx_bytes,rawTx=summary.traffic.tx_bytes;
      if(rawRx!==null&&rawRx!==undefined&&rawTx!==null&&rawTx!==undefined){
        const rx=Number(rawRx),tx=Number(rawTx);if(Number.isFinite(rx)&&Number.isFinite(tx)){
          const h=historyBucket(`${integration.id}:traffic`),current={t:now,a:rx,b:tx};
          if(h.last){const sec=Math.max((current.t-h.last.t)/1000,1);const da=current.a-h.last.a,db=current.b-h.last.b;if(da>=0&&db>=0){h.a.push(da/sec);h.b.push(db/sec);if(h.a.length>30)h.a.shift();if(h.b.length>30)h.b.shift();}}h.last=current;
        }
      }
    }
  }
  function sparkline(values,cls=''){let nums=(values||[]).filter(Number.isFinite);if(!nums.length)return `<div class="sparkline-empty">Startet…</div>`;if(nums.length===1)nums=[nums[0],nums[0]];const min=Math.min(...nums),max=Math.max(...nums),range=Math.max(max-min,1);const pts=nums.map((v,i)=>`${(i/(nums.length-1))*100},${28-((v-min)/range)*24}`).join(' ');return `<svg class="sparkline ${attr(cls)}" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" vector-effect="non-scaling-stroke"/></svg>`;}
  function fmtRate(v){const n=Number(v||0);if(n>=125000000)return `${fmt(n*8/1e9)} Gbit/s`;if(n>=125000)return `${fmt(n*8/1e6)} Mbit/s`;if(n>=125)return `${fmt(n*8/1e3)} kbit/s`;return `${fmt(n*8)} bit/s`;}
  function fmtBytes(v){const n=Number(v);if(!Number.isFinite(n)||n<0)return '—';if(n>=1099511627776)return `${fmt(n/1099511627776)} TB`;if(n>=1073741824)return `${fmt(n/1073741824)} GB`;if(n>=1048576)return `${fmt(n/1048576)} MB`;if(n>=1024)return `${fmt(n/1024)} KB`;return `${fmt(n)} B`;}
  function fmtLatency(v){const raw=String(v??'').trim();if(!raw||raw==='~')return '';if(/ms$/i.test(raw))return raw;const n=Number(raw);return Number.isFinite(n)?`${fmt(n)} ms`:raw;}
  function fmtHandshake(v){if(v===null||v===undefined||v==='')return 'kein Handshake';const raw=String(v).trim();const n=Number(raw);if(Number.isFinite(n)&&n>1000000000){const sec=Math.max(0,Math.floor(Date.now()/1000-n));if(sec<60)return `vor ${sec}s`;if(sec<3600)return `vor ${Math.floor(sec/60)} Min`;if(sec<86400)return `vor ${Math.floor(sec/3600)} Std`;return `vor ${Math.floor(sec/86400)} Tg`;}return raw;}

  const serviceName=(integration,url)=>/^https?:\/\//i.test(url||'')?`<a class="service-name service-link" href="${attr(url)}" target="_blank" rel="noopener">${esc(integration.name)}</a>`:`<span class="service-name">${esc(integration.name)}</span>`;
  function jsonFieldText(field,stale){
    if(stale||!field.known)return {text:'unbekannt',unknown:true};
    const value=field.value,unit=field.unit?` ${field.unit}`:'';
    if(field.format==='datetime'){const raw=typeof value==='number'&&value<1e12?value*1000:value,text=fmtDate(raw);return text?{text}:{text:String(value)};}
    if(typeof value==='boolean')return {text:t(value?'Ja':'Nein')};
    if(field.format!=='text'&&(typeof value==='number'||/^-?\d+(\.\d+)?$/.test(String(value)))){const digits=field.decimals===''||field.decimals===null||field.decimals===undefined?null:Number(field.decimals);return {text:new Intl.NumberFormat(LOCALE,digits===null?{maximumFractionDigits:2}:{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(Number(value))+unit};}
    return {text:String(value)+unit};
  }

  function integrationSummaryHtml(integration, summary, stale=false) {
    const type = integration.type || '';
    if (type === 'pihole' || type === 'adguardhome') {
      const active = summary.protection !== false;
      const showStats=integrationOption(integration,'show_stats',true),showGraph=integrationOption(integration,'show_graph',true),showControls=integrationOption(integration,'show_controls',true),showClients=type==='pihole'&&integrationOption(integration,'show_clients',true),showRecent=integrationOption(integration,'show_recent_blocked',false);
      const h=historyBucket(`${integration.id}:dns`);const graph=showGraph?`<div class="mini-graph-grid"><div><div class="mini-graph-label"><span>Anfragen/min</span><strong>${h.a.length?fmt(h.a.at(-1)):''}</strong></div>${sparkline(h.a,'queries')}</div><div><div class="mini-graph-label"><span>Blockiert/min</span><strong>${h.b.length?fmt(h.b.at(-1)):''}</strong></div>${sparkline(h.b,'blocked')}</div></div>`:'';
      const metricItems=[];if(showStats){metricItems.push(['Anfragen',fmt(summary.queries)]);metricItems.push(['Blockiert',`${fmt(summary.blocked_percent)}%`]);if(showClients)metricItems.push(['Clients',fmt(summary.clients)]);}
      const metrics=showStats?`<div class="metric-grid dns-metrics dns-metrics-${metricItems.length}" style="--dns-columns:${Math.max(1,metricItems.length)}">${metricItems.map(([label,value])=>`<div class="metric"><div class="metric-label">${esc(label)}</div><div class="metric-value">${esc(String(value))}</div></div>`).join('')}</div>`:'';
      const recentRows=Array.isArray(summary.recent_blocked)?summary.recent_blocked:[];
      const recent=showRecent?`<div class="recent-blocked"><div class="recent-blocked-head"><span>Letzte Blockierungen</span>${summary.recent_blocked_error?'<small>Query-Log nicht verfügbar</small>':''}</div>${recentRows.length?recentRows.map(row=>`<div class="recent-blocked-row"><span class="recent-blocked-domain" title="${attr(row.domain||'')}">${esc(row.domain||'')}</span><span class="recent-blocked-time">${esc(fmtTime(row.time))}</span></div>`).join(''):`<div class="recent-blocked-empty">${summary.recent_blocked_error?'Keine Daten verfügbar.':'Noch keine Blockierungen im geladenen Zeitraum.'}</div>`}</div>`:'';
      // Pausing is rare and easily hit by accident, so it is in the menu. Resuming stays visible.
      const controls=showControls&&!active?`<div class="service-actions"><button class="service-action primary" data-integration-action="protection_enable">Schutz fortsetzen</button></div>`:'';
      const menuButton=showControls&&active?`<button type="button" class="tile-menu-btn" data-dns-menu aria-haspopup="menu" aria-expanded="false" title="Schutz pausieren" aria-label="Schutz pausieren">⋯</button>`:'';
      return `<div class="dns-widget"><div class="service-heading"><span class="status-dot ${active?'':'paused'}"></span><span class="service-name">${esc(integration.name)}</span><span class="service-state ${active?'active':'paused'}">${active?'Schutz aktiv':'Schutz pausiert'}</span>${menuButton}</div>${metrics}${graph}${recent}${controls}</div>`;
    }
    if (type === 'opnsense') {
      const cfg=integration.config||{}, metrics=[];
      const enabled=(key,def=false)=>integrationOption(integration,key,def);
      if(enabled('show_system',true))metrics.push(['Firewall','Online']);
      if(enabled('show_gateway',true)&&summary.gateway){
        const g=summary.gateway;metrics.push(['Gateway',g.status||'unknown']);
        const latency=fmtLatency(g.delay);if(latency)metrics.push(['Latenz',latency]);
        if(enabled('show_gateway_loss',false)){
          const loss=String(g.loss??'').trim();if(loss&&loss!=='~')metrics.push(['Paketverlust',/%$/.test(loss)?loss:`${loss}%`]);
          const jitter=fmtLatency(g.stddev);if(jitter)metrics.push(['RTT Δ',jitter]);
        }
      }
      if(enabled('show_cpu',false)&&summary.cpu_percent!==null&&summary.cpu_percent!==undefined)metrics.push(['CPU',`${fmt(summary.cpu_percent)}%`]);
      if(enabled('show_memory',false)&&summary.memory_percent!==null&&summary.memory_percent!==undefined)metrics.push(['RAM',`${fmt(summary.memory_percent)}%`]);
      if(enabled('show_disk',false)&&summary.disk_percent!==null&&summary.disk_percent!==undefined)metrics.push(['Speicher',`${fmt(summary.disk_percent)}%`]);
      if(enabled('show_temperature',false)&&summary.temperature?.value!==null&&summary.temperature?.value!==undefined)metrics.push(['Temperatur',`${fmt(summary.temperature.value)} °C`]);
      if(enabled('show_uptime',false)&&summary.uptime)metrics.push(['Uptime',summary.uptime]);
      if(enabled('show_firewall_states',false)&&summary.firewall_states){const fs=summary.firewall_states;metrics.push(['States',fs.limit?`${fmt(fs.current)}/${fmt(fs.limit)}`:fmt(fs.current)]);}
      const wgEnabled=enabled('show_wireguard',false)&&summary.wireguard?.available;
      if(wgEnabled){const wg=summary.wireguard||{};const total=Number(wg.online||0)+Number(wg.stale||0)+Number(wg.offline||0);metrics.push(['WireGuard',total?`${fmt(wg.online||0)}/${fmt(total)} online`:(wg.running?'Online':'Offline')]);}

      const trafficEnabled=enabled('show_traffic',true)&&summary.traffic;const h=historyBucket(`${integration.id}:traffic`);const rx=h.a.length?h.a.at(-1):null,tx=h.b.length?h.b.at(-1):null;
      const trafficErrors=trafficEnabled&&enabled('show_traffic_errors',false)?`<div class="opn-traffic-meta"><span>RX Fehler <b>${fmt(summary.traffic.rx_errors||0)}</b></span><span>TX Fehler <b>${fmt(summary.traffic.tx_errors||0)}</b></span><span>Drops <b>${fmt(summary.traffic.drops||0)}</b></span>${Number(summary.traffic.collisions||0)?`<span>Kollisionen <b>${fmt(summary.traffic.collisions)}</b></span>`:''}</div>`:'';
      const traffic=trafficEnabled?`<div class="opn-traffic"><div class="mini-graph-label"><span>${esc(summary.traffic.label||summary.traffic.interface||cfg.traffic_interface||'WAN')} Traffic</span><strong>${rx===null||tx===null?'Messung startet…':`↓ ${fmtRate(rx)} · ↑ ${fmtRate(tx)}`}</strong></div><div class="traffic-sparks">${sparkline(h.a,'rx')}${sparkline(h.b,'tx')}</div>${trafficErrors}</div>`:'';

      const peerLimit=Math.max(1,Math.min(15,Number(cfg.wireguard_peer_limit||5)));
      const showPeers=wgEnabled&&enabled('show_wireguard_peers',true);
      const peers=showPeers&&Array.isArray(summary.wireguard?.peers)?summary.wireguard.peers.slice(0,peerLimit):[];
      const peerTraffic=enabled('show_wireguard_peer_traffic',false);
      const peerList=showPeers?`<div class="opn-wireguard"><div class="opn-wireguard-head"><span>WireGuard Peers</span><strong>${fmt(summary.wireguard?.online||0)} online · ${fmt(summary.wireguard?.stale||0)} stale · ${fmt(summary.wireguard?.offline||0)} offline</strong></div>${peers.length?`<div class="opn-peer-list">${peers.map(p=>`<div class="opn-peer ${peerTraffic?'with-traffic':''}"><span class="opn-peer-dot ${attr(p.status||'offline')}"></span><span class="opn-peer-copy"><span class="opn-peer-name" title="${attr(`${p.interface||''} ${p.allowed_ips||''} ${p.endpoint||''}`)}">${esc(p.name||'Peer')}</span>${peerTraffic?`<small>↓ ${esc(fmtBytes(p.rx))} · ↑ ${esc(fmtBytes(p.tx))}</small>`:''}</span><span class="opn-peer-meta">${esc(fmtHandshake(p.latest_handshake))}</span></div>`).join('')}</div>`:'<div class="opn-peer-empty">Keine Peer-Statusdaten verfügbar.</div>'}</div>`:'';

      const serviceLimit=Math.max(1,Math.min(15,Number(cfg.service_limit||5)));
      const services=enabled('show_services',false)&&Array.isArray(summary.services)?summary.services.slice(0,serviceLimit):[];
      const serviceList=enabled('show_services',false)?`<div class="opn-detail"><div class="opn-detail-head"><span>Dienste</span><strong>${fmt((summary.services||[]).filter(s=>s.running).length)}/${fmt((summary.services||[]).length)} aktiv</strong></div>${services.length?`<div class="opn-detail-list">${services.map(s=>`<div class="opn-detail-row"><span class="opn-peer-dot ${s.running?'online':'offline'}"></span><span title="${attr(s.id||'')}">${esc(s.name||s.id||'Service')}</span><strong class="${s.running?'ok':'bad'}">${s.running?'Online':'Gestoppt'}</strong></div>`).join('')}</div>`:'<div class="opn-peer-empty">Keine Servicedaten verfügbar.</div>'}</div>`:'';

      const carpLimit=Math.max(1,Math.min(10,Number(cfg.carp_limit||3)));
      const carpRows=enabled('show_carp',false)&&Array.isArray(summary.carp)?summary.carp.slice(0,carpLimit):[];
      const carpList=enabled('show_carp',false)?`<div class="opn-detail"><div class="opn-detail-head"><span>CARP / VIP</span><strong>${fmt((summary.carp||[]).length)}</strong></div>${carpRows.length?`<div class="opn-detail-list">${carpRows.map(c=>{const status=String(c.status||'unknown');const good=/master|active|ok/i.test(status);return `<div class="opn-detail-row"><span class="opn-peer-dot ${good?'online':'stale'}"></span><span>${esc(c.address||c.interface||'VIP')}${c.vhid?` <small>VHID ${esc(c.vhid)}</small>`:''}</span><strong class="${good?'ok':''}">${esc(status)}</strong></div>`}).join('')}</div>`:'<div class="opn-peer-empty">Keine CARP/VIP-Daten verfügbar.</div>'}</div>`:'';

      return `<div class="opn-widget"><div class="service-heading"><span class="status-dot"></span><span class="service-name">${esc(integration.name)}</span><span class="service-state active">API online</span></div>${metrics.length?`<div class="metric-grid opn-metrics">${metrics.map(([k,v])=>`<div class="metric"><div class="metric-label">${esc(k)}</div><div class="metric-value">${esc(String(v))}</div></div>`).join('')}</div>`:''}${traffic}${peerList}${serviceList}${carpList}</div>`;
    }
    if (type === 'proxmox') {
      const metrics=[];
      if(integrationOption(integration,'show_nodes',true))metrics.push(['Nodes',`${fmt(summary.nodes_online)}/${fmt(summary.nodes_total)}`]);
      if(integrationOption(integration,'show_guests',true))metrics.push(['Gäste',`${fmt(summary.guests_running)}/${fmt(summary.guests_total)}`]);
      if(integrationOption(integration,'show_cpu',true)&&summary.cpu_percent!==null&&summary.cpu_percent!==undefined)metrics.push(['CPU',`${fmt(summary.cpu_percent)}%`]);
      if(integrationOption(integration,'show_memory',true)&&summary.memory_percent!==null&&summary.memory_percent!==undefined)metrics.push(['RAM',`${fmt(summary.memory_percent)}%`]);
      if(integrationOption(integration,'show_storage',true)&&summary.storage_percent!==null&&summary.storage_percent!==undefined)metrics.push(['Speicher',`${fmt(summary.storage_percent)}%`]);
      return `<div class="infra-widget"><div class="service-heading"><span class="status-dot"></span><span class="service-name">${esc(integration.name)}</span><span class="service-state active">Online</span></div><div class="metric-grid infra-metrics">${metrics.map(([k,v])=>`<div class="metric"><div class="metric-label">${esc(k)}</div><div class="metric-value">${esc(String(v))}</div></div>`).join('')}</div><div class="infra-foot"><span>${fmt(summary.vms_total)} VM${Number(summary.vms_total)===1?'':'s'}</span><span>${fmt(summary.lxcs_total)} LXC${Number(summary.lxcs_total)===1?'':'s'}</span>${summary.version?`<span>VE ${esc(summary.version)}</span>`:''}</div></div>`;
    }
    if (type === 'zabbix') {
      const metrics=[],high=Number(summary.problems_high)||0;
      if(integrationOption(integration,'show_hosts',true))metrics.push(['Hosts',fmt(summary.hosts_monitored)]);
      if(integrationOption(integration,'show_problems',true)){metrics.push(['Probleme',`${fmt(summary.problems_total)}${summary.problems_truncated?'+':''}`]);metrics.push(['Ab Hoch',fmt(high),high?'bad':'']);}
      const names=['Nicht klassifiziert','Information','Warnung','Durchschnitt','Hoch','Katastrophe'];
      const list=integrationOption(integration,'show_recent_problems',true),recent=list&&Array.isArray(summary.recent_problems)?summary.recent_problems:[];
      const rows=recent.map(p=>{
        const level=Math.max(0,Math.min(5,Number(p.severity)||0)),flags=[p.acknowledged?'bestätigt':'',p.suppressed?'unterdrückt':''].filter(Boolean);
        const tip=[p.host,p.name,flags.map(t).join(', '),p.clock?new Date(p.clock*1000).toLocaleString(LOCALE):''].filter(Boolean).join(' · ');
        const inner=`<span class="severity severity-${level}">${names[level]}</span><span class="zabbix-problem-text">${p.acknowledged?'✓ ':''}${p.host?`<b>${esc(p.host)}</b> · `:''}${esc(p.name||'Problem')}</span><span class="zabbix-problem-time">${esc(fmtWhen(p.clock))}</span>`;
        const cls=`zabbix-problem ${flags.length?'muted':''}`;
        return p.url?`<a class="${cls}" href="${attr(p.url)}" target="_blank" rel="noopener" title="${attr(tip)}">${inner}</a>`:`<div class="${cls}" title="${attr(tip)}">${inner}</div>`;
      }).join('');
      const problems=!list?'':recent.length?`<div class="zabbix-problems">${rows}</div>`:`<div class="zabbix-ok">✓ <span>Keine offenen Probleme</span></div>`;
      const foot=[
        Number(summary.hosts_unreachable)?`<span class="bad" title="${attr((summary.unreachable_hosts||[]).join(', '))}">${fmt(summary.hosts_unreachable)} nicht erreichbar</span>`:'',
        Number(summary.hosts_disabled)?`<span>${fmt(summary.hosts_disabled)} deaktiviert</span>`:'',
        Number(summary.hosts_maintenance)?`<span>${fmt(summary.hosts_maintenance)} in Wartung</span>`:'',
        Number(summary.problems_suppressed)?`<span>${fmt(summary.problems_suppressed)} unterdrückt</span>`:'',
        summary.problems_filtered===false?'<span class="bad" title="Die Token-Rolle darf trigger.get nicht aufrufen. Probleme deaktivierter Trigger sind deshalb enthalten.">ungefiltert</span>':'',
        summary.version?`<span>Zabbix ${esc(summary.version)}</span>`:'',
      ].join('');
      return `<div class="infra-widget"><div class="service-heading"><span class="status-dot"></span>${serviceName(integration,summary.url)}<span class="service-state active">Online</span></div>${metrics.length?`<div class="metric-grid infra-metrics">${metrics.map(([k,v,cls])=>`<div class="metric"><div class="metric-label">${esc(k)}</div><div class="metric-value ${cls||''}">${esc(String(v))}</div></div>`).join('')}</div>`:''}${problems}<div class="infra-foot">${foot}</div></div>`;
    }
    if (type === 'pbs') {
      const cfg=integration.config||{},all=summary.task_summary||{};
      const rows=[];
      const add=(key,enabled=true)=>{if(enabled&&all[key])rows.push(all[key]);};
      add('backup',integrationOption(integration,'show_backup',true));
      add('prune',integrationOption(integration,'show_prune',true));
      add('garbage_collection',integrationOption(integration,'show_gc',true));
      add('sync',integrationOption(integration,'show_sync',true));
      add('verify',integrationOption(integration,'show_verify',true));
      add('tape_backup',integrationOption(integration,'show_tape_backup',false));
      add('tape_restore',integrationOption(integration,'show_tape_restore',false));
      const table=rows.map(r=>`<div class="pbs-task-row"><span class="pbs-task-name">${esc(r.label||'Task')}</span><span class="pbs-task-count error ${Number(r.error||0)?'':'zero'}"><i>×</i>${fmt(r.error||0)}</span><span class="pbs-task-count warning ${Number(r.warning||0)?'':'zero'}"><i>!</i>${fmt(r.warning||0)}</span><span class="pbs-task-count ok ${Number(r.ok||0)?'':'zero'}"><i>✓</i>${fmt(r.ok||0)}</span></div>`).join('');
      return `<div class="pbs-widget"><div class="service-heading"><span class="status-dot"></span><span class="service-name">${esc(integration.name)}</span><span class="service-state active">Online</span></div><div class="pbs-summary-head"><span>Aufgaben (${fmt(summary.days||cfg.summary_days||30)} Tage)</span>${summary.version?`<small>PBS ${esc(summary.version)}</small>`:''}</div><div class="pbs-task-table">${table||'<div class="pbs-task-empty">Keine Task-Kategorien aktiviert.</div>'}</div></div>`;
    }
    if (type === 'generic-api') {
      const mapped=Array.isArray(summary.fields);
      const values=mapped?summary.fields.map(f=>({label:f.label,...jsonFieldText(f,stale)})):Object.entries(summary.values||{}).map(([label,value])=>({label,...jsonFieldText({value,known:value!==null},false)}));
      return `<div class="json-widget"><div class="service-heading"><span class="status-dot"></span>${serviceName(integration,summary.link)}</div><div class="metric-grid">${values.map(v=>`<div class="metric" title="${attr(`${v.label}: ${v.text}`)}"><div class="metric-label">${esc(v.label)}</div><div class="metric-value ${v.unknown?'unknown':''}">${esc(v.text)}</div></div>`).join('')||'<div class="metric"><div class="metric-label">Status</div><div class="metric-value">Erreichbar</div></div>'}</div></div>`;
    }
    if(summary&&summary.metrics&&typeof summary.metrics==='object'){
      const metrics=Array.isArray(summary.metrics)?summary.metrics:Object.entries(summary.metrics).map(([label,value])=>({label,value}));
      const rows=Array.isArray(summary.rows)?summary.rows:[];
      return `<div class="infra-widget custom-integration-widget"><div class="service-heading"><span class="status-dot"></span><span class="service-name">${esc(integration.name||summary.service||'Service')}</span>${summary.status?`<span class="service-state active">${esc(summary.status)}</span>`:''}</div><div class="metric-grid infra-metrics">${metrics.slice(0,6).map(m=>`<div class="metric"><div class="metric-label">${esc(m.label||m.name||'Value')}</div><div class="metric-value">${esc(String(m.value??''))}</div></div>`).join('')}</div>${rows.length?`<div class="custom-summary-rows">${rows.slice(0,8).map(r=>`<div><span>${esc(r.label||'')}</span><strong>${esc(String(r.value??''))}</strong>${r.meta?`<small>${esc(r.meta)}</small>`:''}</div>`).join('')}</div>`:''}</div>`;
    }
    return `<div class="service-heading"><span class="status-dot"></span><span class="service-name">${esc(integration.name || summary.service || 'Service')}</span></div><pre style="font-size:10px;overflow:auto">${esc(JSON.stringify(summary,null,2))}</pre>`;
  }

  function bindIntegrationActions(body, widget, integration) {
    const runAction = async (action, button) => {
      const label = button.textContent;
      $$('[data-integration-action],[data-dns-menu]', body).forEach(b => b.disabled = true);
      button.textContent = '…';
      try {
        const result = await api('integrations/action', {body:{id:integration.id, action}});
        state.boot.integrations = result.integrations || state.boot.integrations;
        if(result.summary){body.dataset.fingerprint='';state.widgetLoadedAt.set(widget.id,Date.now());renderWidgetData(body,widget,{kind:'integration',integration:result.integration||integration,summary:result.summary,history:result.history,fetched_at:Math.floor(Date.now()/1000)});}
        toast(action === 'protection_enable' ? 'Schutz fortgesetzt.' : action === 'protection_pause_300' ? 'Schutz für 5 Minuten pausiert.' : 'Schutz angehalten.');
      } catch (err) {
        toast(err.message, 'error');
        button.textContent = label;
        await loadOneWidget(widget, true);
      }
    };
    $$('[data-integration-action]', body).forEach(button => button.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); runAction(button.dataset.integrationAction, button); }));
    $('[data-dns-menu]', body)?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); if (state.editMode) return; const button = e.currentTarget; window.PenguMenu.open(button, [{label:'5 Minuten pausieren',run:()=>runAction('protection_pause_300',button)},{label:'Anhalten, bis ich fortsetze',danger:true,run:()=>runAction('protection_disable',button)}]); });
  }

  function enableGridInteractions() {
    const grid = $('#dashboardGrid'); if (!grid) return;
    const widgets = pageWidgets();
    if (isPhoneEditor()) { enableMobileGridInteractions(grid, widgets); return; }
    grid.addEventListener('pointerdown',ev=>startMarquee(ev,grid));
    $$('.widget-geometry',grid).forEach(b=>b.onclick=()=>openSizeMenu(b,widgets.find(w=>w.id===b.dataset.id)));
    grid.addEventListener('click',ev=>{if(ev.target===grid&&!grid._marquee)offerPlace(ev,grid);grid._marquee=false;});
    $$('.widget', grid).forEach(el => {
      const id = el.dataset.widgetId; const widget = widgets.find(w => w.id === id); if (!widget) return;
      el.tabIndex=0;
      el.addEventListener('keydown',e=>{
        if(e.target!==el||state.interactionActive||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
        e.preventDefault();const p={...widget},step=e.shiftKey?4:1;
        if(state.selected.size>1&&state.selected.has(widget.id)){pushUndo(layoutSnapshot());applyPositionMap(PenguLayout.moveMany([...state.selected],e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0,e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0,positionSnapshot(widgets),canvasCols(),layoutRules()),widgets,grid);markLayoutDirty();return;}
        p.x=Math.max(0,Math.min(canvasCols(grid)-p.w,p.x+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0)));
        p.y=Math.max(0,p.y+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0));
        pushUndo(layoutSnapshot());applyPositionMap(reflowPreview(widget.id,p,positionSnapshot(widgets),widgets,canvasCols(grid)),widgets,grid);markLayoutDirty();
      });
      // In edit mode the complete tile is a drag target. This is much easier on
      // touch devices than aiming for a tiny drag handle.
      el.addEventListener('pointerdown', ev => {
        if (ev.button !== undefined && ev.button !== 0) return;
        if (ev.target.closest('.widget-mini-btn,.widget-resize,.widget-edge,.widget-drag-handle,input,select,textarea,label')) return;
        if (ev.shiftKey || ev.ctrlKey || ev.metaKey || state.selecting) { ev.preventDefault(); ev.stopPropagation(); select([id], !state.selected.has(id)); return; }
        if (state.selected.size > 1 && state.selected.has(id)) { startGroupMove(ev, grid); return; }
        if (state.selected.size) select([]);
        const button=ev.target.closest('button');if(button && !(widget.type==='app-group'&&button.classList.contains('app-group-widget')))return;
        const link=ev.target.closest('a'); if(link && !['app','app-group'].includes(widget.type)) return;
        startDrag(ev, el, widget, grid);
      });
      $('.widget-drag-handle', el)?.addEventListener('pointerdown', ev => startDrag(ev, el, widget, grid));
      $$('.widget-resize,.widget-edge', el).forEach(h => h.addEventListener('pointerdown', ev => startCanvasGesture(ev, el, widget, grid, h.dataset.edge || 'se')));
    });
  }

  function enableMobileGridInteractions(grid, widgets) {
    $$('.widget', grid).forEach(el => {
      const widget=widgets.find(w=>w.id===el.dataset.widgetId); if(!widget)return;
      const start=ev=>{
        if(ev.button!==undefined&&ev.button!==0)return;
        if(ev.target.closest('.widget-mini-btn,input,select,textarea,label'))return;
        const button=ev.target.closest('button');if(button&&!(widget.type==='app-group'&&button.classList.contains('app-group-widget')))return;
        const link=ev.target.closest('a');if(link&&!['app','app-group'].includes(widget.type))return;
        startMobileDrag(ev,el,widget,grid,widgets);
      };
      el.addEventListener('pointerdown',start);
      $('.widget-drag-handle',el)?.addEventListener('pointerdown',ev=>startMobileDrag(ev,el,widget,grid,widgets));
    });
  }

  function startMobileDrag(ev,el,widget,grid,widgets){
    ev.preventDefault();ev.stopPropagation();el.setPointerCapture?.(ev.pointerId);el.classList.add('dragging');grid.classList.add('grid-reflowing');
    const ordered=[...widgets].sort((a,b)=>mobileOrderOf(a)-mobileOrderOf(b));
    const originalOrder=ordered.map(w=>w.id);let current=[...originalOrder];const dirtyBefore=state.layoutDirty;
    let groupTarget=null,groupSince=0,readyTimer=null;
    const clearTarget=()=>{if(readyTimer)clearTimeout(readyTimer);readyTimer=null;groupTarget=null;groupSince=0;clearGroupDropHighlight(grid);};
    const setTarget=target=>{if(!target){clearTarget();return;}if(groupTarget?.widget?.id===target.widget.id)return;clearTarget();groupTarget=target;groupSince=performance.now();target.el.classList.add('group-drop-target');readyTimer=setTimeout(()=>{if(groupTarget?.widget?.id===target.widget.id)target.el.classList.add('group-drop-ready');},350);};
    const apply=ids=>{ids.forEach((id,index)=>{const w=widgets.find(x=>x.id===id);if(!w)return;w.config={...(w.config||{}),mobile_order:index};const node=grid.querySelector(`[data-widget-id="${CSS.escape(id)}"]`);if(node){node.style.setProperty('--mobile-order',index);node.style.order=String(index);}})};
    let latest=ev;const move=e=>{
      e.preventDefault?.();latest=e;
      if(widget.type==='app'){
        const target=findAppGroupDropTarget(e.clientX,e.clientY,widget.id,grid);setTarget(target);
        if(target)return;
      }
      const others=current.filter(id=>id!==widget.id);
      let targetIndex=others.length;
      for(let i=0;i<others.length;i++){const node=grid.querySelector(`[data-widget-id="${CSS.escape(others[i])}"]`);if(!node)continue;const r=node.getBoundingClientRect();if(e.clientY<r.top+r.height/2){targetIndex=i;break;}}
      const next=[...others];next.splice(targetIndex,0,widget.id);
      if(next.join('|')!==current.join('|')){current=next;apply(current);}
    };
    const stopScroll=scrollAlong(ev,()=>latest,()=>move(latest));
    const up=async()=>{stopScroll();el.classList.remove('dragging');grid.classList.remove('grid-reflowing');el.releasePointerCapture?.(ev.pointerId);window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);const target=groupTarget&&performance.now()-groupSince>=320?groupTarget.widget:null;clearTarget();if(target){apply(originalOrder);await applyAppGrouping(widget,target,positionSnapshot(widgets),widgets,grid,dirtyBefore);return;}if(current.join('|')!==originalOrder.join('|'))markLayoutDirty();};
    window.addEventListener('pointermove',move,{passive:false});window.addEventListener('pointerup',up,{once:true});
  }

  const SMALL_WIDGETS=['app','app-group','homeassistant-entities','automation-entities','value'];
  function canvasMinW(widget){ return widget?.type==='heading'||SMALL_WIDGETS.includes(widget?.type) ? 11 : 20; }
  function canvasMinH(widget){ return widget?.type==='heading' ? 4 : SMALL_WIDGETS.includes(widget?.type) ? 9 : 11; }
  const canvasCols = pageCols;
  function canvasHeightPx(widgets){
    if(!isCanvasLayout()) return 240;
    const bottom=(widgets||[]).reduce((m,w)=>Math.max(m,(Number(w.y)||0)+(Number(w.h)||0)),0);
    return Math.max(240,bottom*CANVAS_SNAP+(state.editMode?180:16)); // room to click below the last tile
  }
  function updateCanvasHeight(grid,widgets){if(isCanvasLayout()&&grid)grid.style.setProperty('--canvas-height',`${canvasHeightPx(widgets)}px`);}
  function gridMetrics(grid) {
    if(isCanvasLayout()) {const {ux,zoom}=state.scale;return {scrollY:window.scrollY,rect:grid.getBoundingClientRect(),gap:0,col:ux*zoom,row:CANVAS_SNAP*zoom,unitY:CANVAS_SNAP*zoom,cols:pageCols()};}
    const style = getComputedStyle(grid); const gap = parseFloat(style.columnGap) || 16; const row = parseFloat(style.gridAutoRows) || 9.5; const rect = grid.getBoundingClientRect();
    return { rect, gap, col: (rect.width - gap * (GRID_COLS - 1)) / GRID_COLS, row, unitY: row + gap, cols:GRID_COLS };
  }
  const intersects = (a,b) => a.id !== b.id && a.x < b.x+b.w && a.x+a.w > b.x && a.y < b.y+b.h && a.y+a.h > b.y;
  function setWidgetStyle(el,w){
    el.style.setProperty('--x',w.x);el.style.setProperty('--y',w.y);el.style.setProperty('--w',w.w);el.style.setProperty('--h',w.h);
    el.style.setProperty('--cx',w.x);el.style.setProperty('--cy',w.y);el.style.setProperty('--cw',w.w);el.style.setProperty('--ch',w.h);
    el.style.setProperty('--mobile-order',mobileOrderOf(w));if(isPhoneEditor())el.style.order=String(mobileOrderOf(w));
  }
  function pushUndo(snapshot){state.undo.push(snapshot);if(state.undo.length>40)state.undo.shift();const b=$('#undoLayoutBtn');if(b)b.disabled=false;}
  function undoLayout(){
    const last=state.undo.pop();if(!last||!state.editMode)return;
    // A step that added tiles also moved others: both are taken back.
    const layout=last.copies?last.layout||{}:last;
    if(layout.cols!=null)state.cols=layout.cols;if(layout.compact!=null)state.compact=layout.compact;
    for(const w of pageWidgets()){const p=layout[w.id];if(p){Object.assign(w,{x:p.x,y:p.y,w:p.w,h:p.h});w.config=cloneConfig(p.config);}}
    state.layoutDirty=true;
    if(last.copies){last.copies.forEach(id=>state.copies.delete(id));removeWidgets(last.copies,false);return;}
    renderDashboard();
  }
  /** Moves everything up as far as it goes, if this page is set to do so. */
  function closeGaps(){
    if(!isCompact()||!isCanvasLayout()||isPhoneEditor())return false;
    const widgets=pageWidgets(),next=PenguLayout.settle(Object.values(positionSnapshot(widgets)),{compact:true,gap:state.gap});
    if(!layoutChangedFrom(next,widgets))return false;
    for(const w of widgets)w.y=next[w.id].y;state.layoutDirty=true;return true;
  }
  function toggleCompact(){pushUndo(layoutSnapshot());state.compact=!isCompact();state.layoutDirty=true;closeGaps();renderDashboard();}
  function changeCols(direction){
    const grid=$('#dashboardGrid'),edge=pageWidgets().reduce((m,w)=>Math.max(m,w.x+w.w),60),now=pageCols(),step=Math.max(4,Math.round(now*.06));
    const next=Math.min(512,Math.max(edge,now+direction*step));
    if(next===now){toast(direction<0?'Breiter geht nicht: Die Kacheln reichen schon bis zum Rand.':'Schmaler geht nicht.');return;}
    pushUndo(layoutSnapshot());state.cols=next;markLayoutDirty();applyScale();updateCanvasHeight(grid,pageWidgets());scheduleFit();
  }

  /* ---- Several tiles at once ---- */
  function select(ids,on=null){
    if(on===null){state.selected.clear();ids.forEach(id=>state.selected.add(id));}
    else ids.forEach(id=>on?state.selected.add(id):state.selected.delete(id));
    showSelection();
  }
  function showSelection(){
    const ids=[...state.selected];
    $$('#dashboardGrid .widget').forEach(el=>el.classList.toggle('selected',state.selected.has(el.dataset.widgetId)));
    $('.selection-bar')?.remove();if(!ids.length||!state.editMode)return;
    const bar=document.createElement('div');bar.className='selection-bar';bar.setAttribute('role','toolbar');
    bar.innerHTML=`<b>${ids.length} ausgewählt</b><button type="button" class="btn small" data-act="duplicate">Duplizieren</button>${pages().length>1?'<button type="button" class="btn small" data-act="move">Auf andere Seite</button>':''}<button type="button" class="btn small danger" data-act="remove">Entfernen</button><button type="button" class="widget-mini-btn" data-act="clear" title="Auswahl aufheben" aria-label="Auswahl aufheben">×</button>`;
    document.body.append(bar);
    $('[data-act=duplicate]',bar).onclick=()=>duplicateWidgets(ids);
    $('[data-act=clear]',bar).onclick=()=>select([]);
    $('[data-act=remove]',bar).onclick=()=>{if(confirm(t(ids.length===1?'Widget vom Dashboard entfernen?':`${ids.length} Kacheln vom Dashboard entfernen?`)))removeWidgets(ids);};
    const move=$('[data-act=move]',bar);if(move)move.onclick=()=>window.PenguMenu.open(move,pages().filter(p=>p.id!==currentPage()?.id).map(p=>({label:p.name,raw:true,run:()=>moveToPage(ids,p)})));
  }
  async function removeWidgets(ids,tighten=true){
    try{let d;for(const id of ids)d=await api('widgets/delete',{body:{id}});takeWidgets(d.widgets);if(tighten&&state.editMode)closeGaps();renderDashboard();}catch(e){toast(e.message,'error');}
  }
  async function duplicateWidgets(ids){
    try{
      const layout=layoutSnapshot(),d=await api('widgets/duplicate',{body:{ids}});takeWidgets(d.widgets);
      if(isCanvasLayout()&&!isPhoneEditor()){
        // Each copy lands as close to its original as there is room.
        const widgets=pageWidgets(),placed=widgets.filter(w=>!Object.values(d.created).includes(w.id)).map(w=>({id:w.id,x:w.x,y:w.y,w:w.w,h:w.h}));
        for(const [from,to] of Object.entries(d.created)){const a=widgets.find(w=>w.id===from),b=widgets.find(w=>w.id===to);if(!a||!b)continue;const slot=PenguLayout.nearestSlot({id:b.id,x:a.x,y:a.y+a.h+1,w:b.w,h:b.h},placed,pageCols());Object.assign(b,{x:slot.x,y:slot.y});placed.push(slot);}
        state.layoutDirty=true;closeGaps();
      }
      const copies=Object.values(d.created);if(state.editMode){copies.forEach(id=>state.copies.add(id));pushUndo({copies,layout});}
      state.selected=new Set(copies);renderDashboard();toast(state.selected.size===1?'Kachel dupliziert.':t(`${state.selected.size} Kacheln dupliziert.`));
      const first=$('.widget.selected',appRoot);first?.scrollIntoView({block:'nearest'});
    }catch(e){toast(e.message,'error');}
  }
  /** Drags the whole selection as one block. */
  function startGroupMove(ev,grid){
    const start=positionSnapshot(pageWidgets()),ids=[...state.selected].filter(id=>start[id]);
    const box=ids.reduce((b,id)=>{const w=start[id];return {l:Math.min(b.l,w.x),t:Math.min(b.t,w.y),r:Math.max(b.r,w.x+w.w),b:Math.max(b.b,w.y+w.h)};},{l:1e9,t:1e9,r:0,b:0});
    const block={id:'*',x:box.l,y:box.t,w:box.r-box.l,h:box.b-box.t},rest={};for(const [id,w] of Object.entries(start))if(!ids.includes(id))rest[id]=w;
    const refs=PenguLayout.targets(rest,'*'),locks={};
    gesture(ev,grid,ids,{paint(dx,dy,e,{base,m}){
      dx=Math.max(-box.l,Math.min(m.cols-box.r,dx));dy=Math.max(-box.t,dy);
      const snapped=PenguLayout.snap({...block,x:block.x+dx,y:block.y+dy},refs,'',locks,e.altKey),map=PenguLayout.moveMany(ids,snapped.position.x-block.x,snapped.position.y-block.y,base,m.cols,layoutRules());
      return {map,free:Object.fromEntries(ids.map(id=>[id,{x:base[id].x+dx,y:base[id].y+dy}])),guides:snapped.guides};
    }});
  }
  /** Drawing a frame on the empty canvas selects everything it touches. */
  function startMarquee(ev,grid){
    if(ev.button!==0||ev.pointerType!=='mouse'||ev.target!==grid)return;
    ev.preventDefault();const add=ev.shiftKey||ev.ctrlKey||ev.metaKey,start=add?new Set(state.selected):new Set(),box=document.createElement('div');box.className='marquee';document.body.append(box);grid._marquee=state.selected.size>0;
    const area=e=>({l:Math.min(ev.clientX,e.clientX),t:Math.min(ev.clientY,e.clientY),r:Math.max(ev.clientX,e.clientX),b:Math.max(ev.clientY,e.clientY)});
    const move=e=>{const a=area(e);if(a.r-a.l+a.b-a.t>5)grid._marquee=true;Object.assign(box.style,{left:a.l+'px',top:a.t+'px',width:a.r-a.l+'px',height:a.b-a.t+'px'});const hit=$$('.widget',grid).filter(el=>{const q=el.getBoundingClientRect();return q.left<a.r&&q.right>a.l&&q.top<a.b&&q.bottom>a.t;}).map(el=>el.dataset.widgetId);state.selected=new Set([...start,...hit]);$$('.widget',grid).forEach(el=>el.classList.toggle('selected',state.selected.has(el.dataset.widgetId)));};
    const up=()=>{box.remove();window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);showSelection();};
    if(!add){state.selected.clear();showSelection();}
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up);
  }
  document.addEventListener('keydown',e=>{
    if(!state.editMode||$('#modalBackdrop')||e.target.closest('input,textarea,select'))return;
    if(e.key==='Escape'&&state.selected.size&&!state.interactionActive){select([]);}
    if((e.key==='Delete'||e.key==='Backspace')&&state.selected.size){e.preventDefault();$('.selection-bar [data-act=remove]')?.click();}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'&&!isPhoneEditor()){e.preventDefault();select(pageWidgets().map(w=>w.id));}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='d'&&state.selected.size){e.preventDefault();duplicateWidgets([...state.selected]);}
  });
  function tidyLayout(){
    const grid=$('#dashboardGrid'),widgets=pageWidgets(),before=layoutSnapshot(),cols=canvasCols(grid);
    const next=PenguLayout.tidy(widgets.map(w=>({id:w.id,type:w.type,x:w.x,y:w.y,w:w.w,h:w.h,minW:canvasMinW(w),minH:canvasMinH(w)})),cols);
    const result=isCompact()?PenguLayout.settle(widgets.map(w=>({...next[w.id],type:w.type})),{compact:true,gap:state.gap}):next;
    if(!layoutChangedFrom(result,widgets)){toast('Ist schon aufgeräumt.');return;}
    pushUndo(before);applyPositionMap(result,widgets,grid);markLayoutDirty();scheduleFit();
  }
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&e.key.toLowerCase()==='z'&&state.editMode&&!e.target.closest('input,textarea,select')&&!$('#modalBackdrop')){e.preventDefault();undoLayout();}});
  function markLayoutDirty(){state.layoutDirty=true;const btn=$('#saveLayoutBtn');if(btn)btn.disabled=false;}
  function positionSnapshot(widgets){const out={};for(const w of widgets||[])out[w.id]={id:w.id,type:w.type,x:w.x,y:w.y,w:w.w,h:w.h};return out;}
  function applyPositionMap(map,widgets,grid){
    let changed=false;
    for(const w of widgets||[]){const p=map[w.id];if(!p||['x','y','w','h'].every(k=>w[k]===p[k]))continue;
      Object.assign(w,{x:p.x,y:p.y,w:p.w,h:p.h});
      const el=grid._widgetElements?.get(w.id)||grid.querySelector(`[data-widget-id="${CSS.escape(w.id)}"]`);
      if(el){setWidgetStyle(el,w);updateWidgetSizeClasses(el,w);}changed=true;
    }
    if(changed)updateCanvasHeight(grid,widgets);
  }
  function updateWidgetSizeClasses(el,w){
    const px=isCanvasLayout()?w.w*state.scale.ux:w.w*56,py=isCanvasLayout()?w.h*8:w.h*40;
    if(w.type==='app'){el.classList.toggle('app-widget-xs',px<150);el.classList.toggle('app-widget-sm',px>=150&&px<260);el.classList.toggle('app-widget-lg',px>=260);}
    if(w.type==='app-group'){el.classList.toggle('app-group-sm',px<135||py<110);el.classList.toggle('app-group-lg',px>=135&&py>=110&&px>220&&py>150);el.classList.toggle('app-group-md',px>=135&&py>=110&&!(px>220&&py>150));}
    if(['homeassistant-entities','automation-entities'].includes(w.type)){el.classList.toggle('ha-widget-xs',px<150);el.classList.toggle('ha-widget-dense',(w.config?.entity_ids||[]).length>=4||px<280);}
  }
  function reflowPreview(id,candidate,base,widgets,cols,resize=''){return PenguLayout.reflow(id,candidate,base,widgets,cols,{...layoutRules(),resize});}
  function layoutChangedFrom(base,widgets){return (widgets||[]).some(w=>{const b=base[w.id];return !b||w.x!==b.x||w.y!==b.y||w.w!==b.w||w.h!==b.h;});}
  function startDrag(ev,el,widget,grid){if(state.selected.size>1&&state.selected.has(widget.id)){startGroupMove(ev,grid);return;}startCanvasGesture(ev,el,widget,grid,'');}
  /** Near the upper or lower edge the page scrolls along, but only in the direction the tile was pulled. */
  function scrollAlong(ev,latest,scrolled){
    let id=0;const tick=()=>{
      const top=($('.topbar')?.getBoundingClientRect().bottom||0)+56,bottom=innerHeight-56,y=latest().clientY,v=y<top&&y<ev.clientY-8?y-top:y>bottom&&y>ev.clientY+8?y-bottom:0;
      if(v){const old=window.scrollY;window.scrollBy(0,Math.max(-20,Math.min(20,v/3)));if(window.scrollY!==old)scrolled();}
      id=requestAnimationFrame(tick);
    };
    id=requestAnimationFrame(tick);return ()=>cancelAnimationFrame(id);
  }
  /**
   * What both ways of moving share: the pointer, scrolling at the edges of the window, the outline of the
   * place where a tile will land, Escape and clean-up. `paint(dx,dy,event)` returns the new positions and
   * how far the moving tiles are away from them on the screen.
   */
  function gesture(ev,grid,ids,{paint,drop,cancelled}){
    ev.preventDefault();ev.stopPropagation();state.cancelInteraction?.();
    const widgets=pageWidgets(),base=positionSnapshot(widgets),m=gridMetrics(grid),before=layoutSnapshot(),dirtyBefore=state.layoutDirty,sx=window.scrollX,sy=window.scrollY,{ux}=state.scale;
    grid._widgetElements=new Map($$('.widget',grid).map(n=>[n.dataset.widgetId,n]));
    const els=ids.map(id=>grid._widgetElements.get(id)).filter(Boolean),overlay=document.createElement('div'),slots=ids.map(()=>{const s=document.createElement('div');s.className='drop-slot';s.hidden=true;return s;});
    overlay.className='layout-guides';grid.append(...slots,overlay);els.forEach(e=>e.classList.add('dragging'));grid.classList.add('grid-reflowing');state.interactionActive=true;
    let latest=ev,frame=0,moved=false,last='';
    const render=()=>{
      frame=0;const px=latest.clientX-ev.clientX+window.scrollX-sx,py=latest.clientY-ev.clientY+window.scrollY-sy;
      if(!moved&&Math.abs(px)+Math.abs(py)<4)return;moved=true;
      const r=paint(px/m.col,py/m.unitY,latest,{base,widgets,m});if(!r)return;
      const key=JSON.stringify(Object.values(r.map).map(p=>[p.x,p.y,p.w,p.h]));if(key!==last){last=key;applyPositionMap(r.map,widgets,grid);}
      ids.forEach((id,i)=>{const p=r.map[id],s=slots[i],free=r.free?.[id];s.hidden=!free;if(!free){els[i].style.transform='';return;}Object.assign(s.style,{left:p.x*ux+'px',top:p.y*8+'px',width:p.w*ux+'px',height:p.h*8+'px'});els[i].style.transform=`translate(${((free.x-p.x)*ux).toFixed(1)}px,${((free.y-p.y)*8).toFixed(1)}px)`;});
      overlay.innerHTML=(r.guides||[]).map(g=>`<span class="layout-guide ${g.axis}" style="${g.axis==='x'?'left':'top'}:${g.line*(g.axis==='x'?ux:8)}px"></span>`).join('')+(r.note?`<span class="layout-measure" style="left:${r.at.x*ux}px;top:${Math.max(0,r.at.y*8-27)}px">${esc(r.note)}</span>`:'');
    };
    const queue=()=>{if(!frame)frame=requestAnimationFrame(render);};
    const stopScroll=scrollAlong(ev,()=>latest,queue);
    const finish=async cancel=>{
      if(frame){cancelAnimationFrame(frame);frame=0;if(!cancel)render();}
      stopScroll();for(const [type,fn] of handlers)window.removeEventListener(type,fn);
      overlay.remove();slots.forEach(s=>s.remove());for(const e of els){e.classList.remove('dragging');if(e.style.transform){e.classList.add('landing');e.style.transform='';setTimeout(()=>e.classList.remove('landing'),200);}}
      grid.classList.remove('grid-reflowing');state.interactionActive=false;state.cancelInteraction=null;scheduleFit();
      if(cancel){applyPositionMap(base,widgets,grid);state.layoutDirty=dirtyBefore;cancelled?.();}
      else if(!(await drop?.({base,widgets,dirtyBefore}))&&layoutChangedFrom(base,widgets)){pushUndo(before);markLayoutDirty();}
      delete grid._widgetElements;
    };
    const handlers=[['pointermove',e=>{if(e.pointerId!==ev.pointerId)return;e.preventDefault();latest=e;queue();}],['pointerup',e=>{if(e.pointerId!==ev.pointerId)return;latest=e;queue();finish(false);}],['pointercancel',()=>finish(true)],['keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finish(true);}}]];
    state.cancelInteraction=()=>finish(true);for(const [type,fn] of handlers)window.addEventListener(type,fn,{passive:false});
  }
  function startCanvasGesture(ev,el,widget,grid,edges){
    if(ev.button!==undefined&&ev.button!==0)return;
    const start=positionSnapshot(pageWidgets()),own=start[widget.id],refs=PenguLayout.targets(start,widget.id),locks={},minW=canvasMinW(widget),minH=canvasMinH(widget),isApp=widget.type==='app';
    let target=null,since=0,timer=0;
    const clearTarget=()=>{clearTimeout(timer);target=null;since=0;clearGroupDropHighlight(grid);};
    el.focus({preventScroll:true});el.setPointerCapture?.(ev.pointerId);
    const inside=(w,x,y)=>x>w.x+w.w*.25&&x<w.x+w.w*.75&&y>w.y+w.h*.25&&y<w.y+w.h*.75;
    gesture(ev,grid,[widget.id],{
      paint(dx,dy,e,{base,widgets,m}){
        const raw={...own};
        if(!edges){raw.x+=dx;raw.y+=dy;}
        else{
          if(edges.includes('e'))raw.w+=dx;if(edges.includes('s'))raw.h+=dy;
          if(edges.includes('w')){const d=Math.max(-own.x,Math.min(own.w-minW,dx));raw.x+=d;raw.w-=d;}
          if(edges.includes('n')){const d=Math.max(-own.y,Math.min(own.h-minH,dy));raw.y+=d;raw.h-=d;}
        }
        const snapped=PenguLayout.snap(raw,refs,edges,locks,e.altKey),p=snapped.position,size=()=>`${Math.round(p.w*state.scale.ux)} × ${p.h*8} px`,label=snapped.guides.find(g=>g.label)?.label;
        if(edges){
          const right=p.x+p.w,low=p.y+p.h;
          p.w=Math.max(minW,Math.min(edges.includes('w')?right:m.cols-own.x,512,p.w));p.h=Math.max(minH,Math.min(512,p.h));
          if(edges.includes('w'))p.x=right-p.w;if(edges.includes('n'))p.y=low-p.h;
          const map=reflowPreview(widget.id,p,base,widgets,m.cols,edges);
          return {map,guides:snapped.guides,at:map[widget.id],note:size()+(label?' · '+t(label):'')};
        }
        p.x=Math.max(0,Math.min(m.cols-p.w,p.x));p.y=Math.max(0,p.y);
        const free={x:Math.max(-2,Math.min(m.cols-own.w+2,raw.x)),y:Math.max(-2,raw.y)};
        // The original places decide: tiles that made room must not become moving targets.
        const px=(e.clientX-m.rect.left)/m.col,py=(e.clientY-m.rect.top+window.scrollY-m.scrollY)/m.unitY,hit=widgets.find(w=>w.id!==widget.id&&w.type!=='heading'&&inside(base[w.id],px,py));
        const group=isApp&&hit&&['app','app-group'].includes(hit.type)?hit:null;
        const swap=hit&&PenguLayout.similar(own,base[hit.id])&&base[hit.id].w>=minW&&base[hit.id].h>=minH&&own.w>=canvasMinW(hit)?hit:null;
        if(group?.id!==target?.id){clearTarget();if(group){target=group;since=performance.now();const node=grid._widgetElements.get(group.id);node?.classList.add('group-drop-target');timer=setTimeout(()=>node?.classList.add('group-drop-ready'),650);}}
        // Over an app the others wait: holding makes a group, letting go swaps.
        if(group)return {map:{...base,[widget.id]:{...own,x:Math.round(free.x<0?0:Math.min(m.cols-own.w,free.x)),y:Math.max(0,Math.round(free.y))}},guides:[],at:{x:Math.max(0,free.x),y:free.y},note:t(swap?'Loslassen: tauschen · Halten: Gruppe':'Halten für Gruppe')};
        if(swap){const map=PenguLayout.exchange(widget.id,swap.id,base,widgets,m.cols,layoutRules());return {map,free:{[widget.id]:free},guides:[],at:{x:Math.max(0,free.x),y:free.y},note:t('Plätze tauschen')};}
        const map=reflowPreview(widget.id,p,base,widgets,m.cols);
        return {map,free:{[widget.id]:free},guides:map[widget.id].y===p.y?snapped.guides:snapped.guides.filter(g=>g.axis==='x'),at:{x:Math.max(0,free.x),y:free.y},note:size()+(label?' · '+t(label):'')};
      },
      async drop({base,widgets,dirtyBefore}){
        const over=target,held=over&&performance.now()-since>=650;clearTarget();el.releasePointerCapture?.(ev.pointerId);
        if(held){await applyAppGrouping(widget,over,base,widgets,grid,dirtyBefore);return true;}
        if(over){
          const cols=pageCols(),swap=PenguLayout.similar(own,base[over.id])&&base[over.id].w>=minW;
          applyPositionMap(swap?PenguLayout.exchange(widget.id,over.id,base,widgets,cols,layoutRules()):reflowPreview(widget.id,{x:widget.x,y:widget.y},base,widgets,cols),widgets,grid);
        }
      },
      cancelled:clearTarget,
    });
  }
  /** A click on an empty spot offers a new tile right there. */
  function offerPlace(ev,grid){
    $('.place-here')?.remove();if(state.selected.size)return;
    const m=gridMetrics(grid),{ux}=state.scale,point={x:Math.max(0,Math.min(m.cols-11,(ev.clientX-m.rect.left)/m.col)),y:Math.max(0,(ev.clientY-m.rect.top)/m.unitY)};
    const button=document.createElement('button');button.type='button';button.className='btn small primary place-here';button.textContent='+ Kachel hier';
    Object.assign(button.style,{left:point.x*ux+'px',top:point.y*8+'px'});grid.append(button);button.focus({preventScroll:true});
    const at=PenguLayout.anchor({x:Math.round(point.x),y:Math.round(point.y)},positionSnapshot(pageWidgets()));
    button.onclick=e=>{e.stopPropagation();button.remove();openWidgetPicker(at);};
    const away=e=>{if(e.type==='keydown'?e.key!=='Escape':e.target===button)return;button.remove();document.removeEventListener('pointerdown',away,true);document.removeEventListener('keydown',away,true);};
    document.addEventListener('pointerdown',away,true);document.addEventListener('keydown',away,true);
  }
  /** Shows where a new tile went. While editing it takes the chosen spot and belongs to this session. */
  function settleNew(known,layout){
    const fresh=pageWidgets().filter(w=>!known.has(w.id)),at=state.placeAt;state.placeAt=null;if(!fresh.length)return;
    if(state.editMode&&isCanvasLayout()&&!isPhoneEditor()){
      const w=fresh[0],cols=pageCols();
      if(at)Object.assign(w,{x:Math.max(0,Math.min(cols-w.w,at.x)),y:at.y});
      const map=reflowPreview(w.id,{},positionSnapshot(pageWidgets()),pageWidgets(),cols);for(const x of pageWidgets())Object.assign(x,{x:map[x.id].x,y:map[x.id].y});
      fresh.forEach(x=>state.copies.add(x.id));pushUndo({copies:fresh.map(x=>x.id),layout});state.layoutDirty=true;
    }
    return fresh[0].id;
  }
  function showNew(id){
    const el=id&&$(`.widget[data-widget-id="${CSS.escape(id)}"]`,appRoot);if(!el)return;
    const r=el.getBoundingClientRect();if(r.top<70||r.bottom>innerHeight)el.scrollIntoView({block:'center'});
    el.classList.add('just-added');setTimeout(()=>el.classList.remove('just-added'),1600);
  }

  // Sizes in grid steps: small, medium, large. Medium is what a new tile of this kind gets, or close to it.
  const TILE_SIZES={app:[[14,10],[17,12],[24,16]],'app-group':[[14,12],[18,16],[26,20]],value:[[18,11],[24,14],[36,20]],clock:[[24,11],[32,14],[48,20]],weather:[[30,16],[44,22],[66,26]],camera:[[32,20],[44,28],[70,44]],calendar:[[30,20],[38,30],[50,42]],'homeassistant-entities':[[20,10],[40,14],[60,22]],'automation-entities':[[20,10],[40,14],[60,22]],default:[[36,18],[46,26],[66,36]]};
  function openSizeMenu(button,widget){
    const cols=pageCols(),grid=$('#dashboardGrid'),set=(size,edges='se')=>()=>{
      const p={x:widget.x,y:widget.y,...size};p.w=Math.min(cols,Math.max(canvasMinW(widget),p.w));p.x=Math.max(0,Math.min(cols-p.w,p.x));
      const before=layoutSnapshot(),base=positionSnapshot(pageWidgets()),map=reflowPreview(widget.id,p,base,pageWidgets(),cols,edges);
      if(!layoutChangedFrom(map,pageWidgets()))return;
      pushUndo(before);applyPositionMap(map,pageWidgets(),grid);markLayoutDirty();scheduleFit();
    };
    const sizes=widget.type==='heading'?[]:TILE_SIZES[widget.type]||TILE_SIZES.default;
    window.PenguMenu.open(button,[...sizes.map(([w,h],i)=>({label:['Klein','Mittel','Groß'][i],run:set({w,h})})),{label:'Volle Breite',run:set({x:0,w:cols,h:widget.h},'')},{label:'Position und Größe…',run:()=>openGeometryModal(widget)}]);
  }
  function openGeometryModal(widget){
    showModal('Position und Größe',t(`In Schritten des Rasters. Die Seite ist ${pageCols()} Schritte breit.`),`<div class="form-grid">${[['x','Links'],['y','Oben'],['w','Breite'],['h','Höhe']].map(([k,label])=>`<div class="field-row"><label>${label}</label><input id="geometry-${k}" type="number" min="0" step="1" value="${widget[k]}"></div>`).join('')}</div>`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="applyGeometry">Übernehmen</button>`,modal=>{
      $('#applyGeometry',modal).onclick=()=>{
        const grid=$('#dashboardGrid');
        const p={...widget};for(const k of ['x','y','w','h']){const value=Number($(`#geometry-${k}`,modal).value);if(!Number.isFinite(value))return;p[k]=Math.round(value);}
        p.w=Math.max(canvasMinW(widget),Math.min(canvasCols(grid),512,p.w));p.h=Math.max(canvasMinH(widget),Math.min(512,p.h));p.x=Math.max(0,Math.min(canvasCols(grid)-p.w,p.x));p.y=Math.max(0,p.y);
        pushUndo(layoutSnapshot());applyPositionMap(reflowPreview(widget.id,p,positionSnapshot(pageWidgets()),pageWidgets(),canvasCols(grid)),pageWidgets(),grid);markLayoutDirty();closeModal();
      };
    });
  }

  function openAppGroup(widget) {
    const apps=groupApps(widget);
    showModal(widget.title||'Apps',`${apps.length} App${apps.length===1?'':'s'} in dieser Gruppe.`,
      `<div class="app-folder-grid">${apps.map(app=>`<a class="app-folder-item" href="${attr(app.url)}" target="_blank" rel="noopener">${groupMiniIcon(app)}<strong>${esc(app.name)}</strong><small>${esc(app.category||hostOf(app.url))}</small></a>`).join('')||'<div class="widget-loading">Die Gruppe ist leer.</div>'}</div>`,
      `${isAdmin()?'<button class="btn" id="editOpenedGroup">Bearbeiten</button>':''}<button class="btn primary" data-close-modal>Schließen</button>`,
      modal=>{$('#editOpenedGroup',modal)?.addEventListener('click',()=>{closeModal();openAppGroupSettings(widget);});});
  }

  function openCreateAppGroupModal() {
    const used=groupedAppIds();
    const apps=(state.boot.apps||[]).filter(a=>!used.has(String(a.id)));
    if(apps.length<2){toast('Für eine neue Gruppe werden mindestens zwei noch nicht gruppierte Apps benötigt.','error');return;}
    const rows=apps.map(app=>`<label class="group-app-pick"><input type="checkbox" data-group-pick="${attr(app.id)}"><span>${groupMiniIcon(app)}</span><span><strong>${esc(app.name)}</strong><small>${esc(app.category||hostOf(app.url))}</small></span></label>`).join('');
    showModal('App-Gruppe erstellen','Wähle mindestens zwei Apps. Bereits gruppierte Apps werden nicht doppelt angeboten.',`<div class="field-row"><label>Name${info('Leer lassen: PenguLab nimmt die gemeinsame Kategorie der Apps.','Netzwerk')}</label><input id="groupName" ></div><div class="app-group-pick-list">${rows}</div>`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="createAppGroup">Gruppe erstellen</button>`,modal=>{
      $('#createAppGroup',modal).onclick=async()=>{const ids=$$('[data-group-pick]',modal).filter(x=>x.checked).map(x=>x.dataset.groupPick);if(ids.length<2){toast('Wähle mindestens zwei Apps.','error');return;}try{const known=new Set(pageWidgets().map(w=>w.id)),layout=layoutSnapshot(),d=await api('widgets/group',{body:{action:'create_from_apps',dashboard:pageParam(),app_ids:ids,title:$('#groupName',modal).value.trim()}});takeWidgets(d.widgets);const added=settleNew(known,layout);closeModal();renderDashboard();showNew(added);toast('App-Gruppe erstellt.');}catch(e){toast(e.message,'error')}};
    });
  }

  function openAppGroupSettings(widget) {
    let ids=(widget.config?.app_ids||[]).map(String).filter(Boolean);
    const available=()=>{const used=groupedAppIds(widget.id);return (state.boot.apps||[]).filter(a=>!ids.includes(String(a.id))&&!used.has(String(a.id)));};
    const appById=id=>(state.boot.apps||[]).find(a=>String(a.id)===String(id));
    const body=()=>`<div class="field-row"><label>Gruppenname</label><input id="appGroupTitle" value="${attr(widget.title||'Apps')}"></div><div class="modal-section-title">Apps in der Gruppe</div><div class="app-group-editor-list" id="appGroupEditorList">${ids.map((id,index)=>{const app=appById(id);if(!app)return'';return `<div class="app-group-editor-row" draggable="true" data-group-row="${attr(id)}"><span class="group-sort-handle" title="Sortieren">⠿</span>${groupMiniIcon(app)}<span class="app-group-editor-copy"><strong>${esc(app.name)}</strong><small>${esc(app.category||hostOf(app.url))}</small></span><button type="button" class="widget-mini-btn" data-group-up="${attr(id)}" title="Nach oben">↑</button><button type="button" class="widget-mini-btn" data-group-down="${attr(id)}" title="Nach unten">↓</button><button type="button" class="widget-mini-btn" data-group-extract="${attr(id)}" title="Auf Dashboard">↗</button></div>`}).join('')}</div><div class="modal-section-title">App hinzufügen</div><div class="group-add-row"><select id="groupAddApp">${available().map(a=>`<option value="${attr(a.id)}">${esc(a.name)}</option>`).join('')||'<option value="">Keine weitere App verfügbar</option>'}</select><button type="button" class="btn small" id="groupAddAppBtn">+ App</button></div>`;
    showModal('App-Gruppe bearbeiten','Reihenfolge ändern, Apps hinzufügen oder wieder aufs Dashboard legen.',body(),`<button class="btn danger" id="dissolveGroup">Gruppe auflösen</button><button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveAppGroup">Speichern</button>`,modal=>{
      const rerender=()=>{const title=$('#appGroupTitle',modal)?.value||widget.title||'Apps';const container=$('.modal-body',modal);container.innerHTML=body();$('#appGroupTitle',modal).value=title;bindRows();};
      const moveId=(id,delta)=>{const from=ids.indexOf(id),to=Math.max(0,Math.min(ids.length-1,from+delta));if(from<0||from===to)return;ids.splice(to,0,ids.splice(from,1)[0]);rerender();};
      const bindRows=()=>{
        $$('[data-group-up]',modal).forEach(b=>b.onclick=()=>moveId(b.dataset.groupUp,-1));
        $$('[data-group-down]',modal).forEach(b=>b.onclick=()=>moveId(b.dataset.groupDown,1));
        $$('[data-group-extract]',modal).forEach(b=>b.onclick=async()=>{if(!confirm(t('App aus der Gruppe lösen und als eigene Kachel aufs Dashboard legen?')))return;try{const d=await api('widgets/group',{body:{action:'extract_app',group_widget_id:widget.id,app_id:b.dataset.groupExtract}});takeWidgets(d.widgets);closeModal();renderDashboard();toast('App wieder auf dem Dashboard.');}catch(e){toast(e.message,'error')}});
        $('#groupAddAppBtn',modal)?.addEventListener('click',async()=>{const appId=$('#groupAddApp',modal).value;if(!appId)return;try{const d=await api('widgets/group',{body:{action:'add_app',group_widget_id:widget.id,app_id:appId}});takeWidgets(d.widgets);const fresh=state.boot.widgets.find(w=>w.id===widget.id);closeModal();if(fresh)openAppGroupSettings(fresh);else renderDashboard();toast('App zur Gruppe hinzugefügt.');}catch(e){toast(e.message,'error')}});
        let dragId='';
        $$('[data-group-row]',modal).forEach(row=>{row.ondragstart=e=>{dragId=row.dataset.groupRow;e.dataTransfer.effectAllowed='move';row.classList.add('sorting')};row.ondragend=()=>{dragId='';row.classList.remove('sorting')};row.ondragover=e=>{e.preventDefault();if(!dragId||dragId===row.dataset.groupRow)return;const from=ids.indexOf(dragId),to=ids.indexOf(row.dataset.groupRow);if(from<0||to<0)return;ids.splice(to,0,ids.splice(from,1)[0]);rerender();};});
      };
      bindRows();
      $('#saveAppGroup',modal).onclick=async()=>{if(ids.length<2){toast('Eine Gruppe braucht mindestens zwei Apps.','error');return;}const title=$('#appGroupTitle',modal).value.trim()||'Apps';try{const d=await api('widgets/update',{body:{id:widget.id,title,config:{...(widget.config||{}),app_ids:ids}}});takeWidgets(d.widgets);closeModal();renderDashboard();toast('App-Gruppe gespeichert.');}catch(e){toast(e.message,'error')}};
      $('#dissolveGroup',modal).onclick=async()=>{if(!confirm(t('Gruppe auflösen und alle Apps wieder als einzelne Kacheln ablegen?')))return;try{const d=await api('widgets/group',{body:{action:'dissolve',group_widget_id:widget.id}});takeWidgets(d.widgets);closeModal();renderDashboard();toast('Gruppe aufgelöst.');}catch(e){toast(e.message,'error')}};
    });
  }

  function findAppGroupDropTarget(clientX,clientY,sourceId,grid) {
    for(const node of document.elementsFromPoint(clientX,clientY)){
      const el=node.closest?.('.widget');if(!el||!grid.contains(el)||el.dataset.widgetId===sourceId)continue;
      const target=pageWidgets().find(w=>w.id===el.dataset.widgetId);
      if(target&&['app','app-group'].includes(target.type))return {widget:target,el};
    }
    return null;
  }

  function clearGroupDropHighlight(grid) {
    $$('.group-drop-target,.group-drop-ready',grid).forEach(el=>el.classList.remove('group-drop-target','group-drop-ready'));
  }

  async function applyAppGrouping(sourceWidget,targetWidget,base,widgets,grid,dirtyBefore) {
    applyPositionMap(base,widgets,grid);clearGroupDropHighlight(grid);
    if(dirtyBefore){await commitLayoutEdit();if(state.editMode)return;}
    try{
      const body=targetWidget.type==='app-group'?{action:'add_widget',source_widget_id:sourceWidget.id,group_widget_id:targetWidget.id}:{action:'create_from_widgets',source_widget_id:sourceWidget.id,target_widget_id:targetWidget.id};
      const d=await api('widgets/group',{body});takeWidgets(d.widgets);state.cols=isPhoneEditor()?null:pageCols();startEditing();state.editMode=true;state.layoutOriginal=layoutSnapshot();state.layoutOriginalEngine=state.boot?.settings?.layout_engine||'canvas8';state.layoutDirty=false;state.undo=[];closeGaps();renderDashboard();toast(targetWidget.type==='app-group'?'App zur Gruppe hinzugefügt.':'App-Gruppe erstellt.');
    }catch(e){renderDashboard();toast(e.message,'error')}
  }

  /* ---- Pages ---- */
  function openPageModal(page=null){
    showModal(page?'Seite bearbeiten':'Seite hinzufügen','Eine Seite ist ein eigenes Dashboard mit eigenen Kacheln.',`<div class="field-row"><label>Name${info('Steht oben als Reiter.','Netzwerk')}</label><input id="pageName" maxlength="40" value="${attr(page?.name||'')}"></div>${!page&&pages().length===1?`<div class="field-row"><label>Name der bisherigen Seite${info('Ab zwei Seiten braucht auch die erste einen Namen.')}</label><input id="firstPageName" maxlength="40" value="${attr(pages()[0].name==='Dashboard'?t('Übersicht'):pages()[0].name)}"></div>`:''}<label class="setting-line compact"><span class="setting-copy"><strong>Nur für Administratoren</strong><p>Andere Benutzer sehen die Seite nicht.</p></span><input id="pageAdmin" type="checkbox" ${page?.admin_only?'checked':''}></label>${page?'':`<div class="field-row"><label>Inhalt${info('Vorlagen legen passende Kacheln aus deinen Integrationen und Apps an. Danach kannst du alles ändern oder löschen.')}</label><select id="pageTemplate"><option value="">Leere Seite</option>${tiles.templates().map(x=>`<option value="${attr(x.key)}">Vorlage: ${esc(x.name)}</option>`).join('')}<option value="copy">Kopie der Seite, die gerade offen ist</option></select></div>`}`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="savePage">Speichern</button>`,modal=>{
      const template=$('#pageTemplate',modal);template?.addEventListener('change',()=>{const name=$('#pageName',modal);if(!name.value||name.dataset.auto===name.value){name.value=name.dataset.auto=template.value&&template.value!=='copy'?t(tiles.templates().find(x=>x.key===template.value).name):'';}});
      $('#savePage',modal).onclick=async e=>{
        e.target.disabled=true;
        try{
          // Older dashboards still use the coarse grid, in which positions belong to one page only.
          if(!isCanvasLayout()&&!isPhoneEditor()&&state.view==='dashboard'){beginLayoutEdit();state.layoutDirty=true;await commitLayoutEdit();}
          const first=$('#firstPageName',modal)?.value.trim();if(first&&first!==pages()[0].name)await api('dashboards/save',{body:{id:pages()[0].id,name:first,admin_only:pages()[0].admin_only}});
          const from=template?.value||'',extra=from==='copy'?{cols:pageCols(),compact:isCompact(),widgets:pageWidgets().map(({type,title,config,x,y,w,h})=>({type,title,config,x,y,w,h}))}:from?{cols:tiles.TEMPLATE_COLS,widgets:await tiles.buildTemplate(from)}:{};
          const d=await api('dashboards/save',{body:{id:page?.id,name:$('#pageName',modal).value,admin_only:$('#pageAdmin',modal).checked,...extra}});
          state.boot.dashboards=d.dashboards;if(d.widgets)state.boot.widgets=d.widgets;closeModal();
          const target=pageHash(d.dashboards.find(p=>p.id===d.id));if(!page&&location.hash!==target)location.hash=target;else renderDashboard();
        }catch(x){e.target.disabled=false;toast(x.message,'error');}
      };
    });
  }
  function openPagesModal(){
    const row=(p,i,all)=>`<li class="${p.id===currentPage()?.id?'active':''}"><span><b data-no-i18n>${esc(p.name)}</b>${p.admin_only?' <small class="badge">Nur Administratoren</small>':''}</span><button class="widget-mini-btn" data-up="${i}" title="Nach vorn" ${i?'':'disabled'}>↑</button><button class="widget-mini-btn" data-down="${i}" title="Nach hinten" ${i<all.length-1?'':'disabled'}>↓</button><button class="btn small" data-edit="${attr(p.id)}">Bearbeiten</button><button class="btn small danger" data-delete="${attr(p.id)}">Löschen</button></li>`;
    showModal('Seiten','Die erste Seite öffnet sich beim Start.',`<ul class="page-order">${pages().map(row).join('')}</ul>`,`<button class="btn" data-close-modal>Schließen</button><button class="btn primary" id="newPage">+ Seite</button>`,modal=>{
      const run=async(route,body)=>{try{const d=await api(route,{body});state.boot.dashboards=d.dashboards;if(d.widgets)takeWidgets(d.widgets);if(!pages().some(p=>p.id===state.page))state.page=pages()[0].id;history.replaceState(null,'',pageHash(currentPage()));renderDashboard();if(pages().length>1)openPagesModal();else closeModal();}catch(e){toast(e.message,'error');}};
      const move=(i,d)=>{const order=pages().map(p=>p.id);order.splice(i+d,0,order.splice(i,1)[0]);run('dashboards/save',{order});};
      $$('[data-up]',modal).forEach(b=>b.onclick=()=>move(Number(b.dataset.up),-1));$$('[data-down]',modal).forEach(b=>b.onclick=()=>move(Number(b.dataset.down),1));
      $$('[data-edit]',modal).forEach(b=>b.onclick=()=>openPageModal(pages().find(p=>p.id===b.dataset.edit)));
      $$('[data-delete]',modal).forEach(b=>b.onclick=()=>{const p=pages().find(x=>x.id===b.dataset.delete),n=(state.boot.widgets||[]).filter(w=>w.dashboard_id===p.id).length;if(confirm(t(n?`Seite „${p.name}“ mit ${n} Kacheln löschen? Apps und Integrationen bleiben erhalten.`:`Seite „${p.name}“ löschen?`)))run('dashboards/delete',{id:p.id});});
      $('#newPage',modal).onclick=()=>openPageModal();
    });
  }

  /* ---- Full screen, for example on a wall tablet: ?kiosk=1 opens it directly ---- */
  const kiosk={awake:0,rotate:0,lock:null};
  function enterKiosk(byHand){
    if(state.editMode)return;
    document.body.classList.add('kiosk');
    const url=new URL(location.href);url.searchParams.set('kiosk','1');history.replaceState(null,'',url);
    if(byHand)document.documentElement.requestFullscreen?.().catch(()=>{});
    if(!$('.kiosk-exit')){
      const bar=document.createElement('div');bar.className='kiosk-exit';
      bar.innerHTML=`<select aria-label="Seiten wechseln">${[[0,'Seite bleibt stehen'],[30,'Alle 30 Sekunden wechseln'],[60,'Jede Minute wechseln'],[300,'Alle 5 Minuten wechseln']].map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select><button class="btn primary" type="button">Vollbild beenden</button>`;
      document.body.append(bar);$('button',bar).onclick=leaveKiosk;const select=$('select',bar);select.hidden=pages().length<2;
      try{select.value=localStorage.getItem('pengulab-kiosk-rotate')||'0';}catch(_){/* private mode */}
      const rotate=()=>{clearInterval(kiosk.rotate);const every=Number(select.value);try{localStorage.setItem('pengulab-kiosk-rotate',select.value);}catch(_){/* private mode */}if(every)kiosk.rotate=setInterval(()=>{const all=pages();if(all.length>1&&!$('#modalBackdrop'))location.hash=pageHash(all[(all.findIndex(p=>p.id===state.page)+1)%all.length]);},every*1000);};
      select.onchange=rotate;rotate();
    }
    applyScale();wakeKiosk();keepScreenOn();
  }
  function leaveKiosk(){
    document.body.classList.remove('kiosk','kiosk-awake');clearInterval(kiosk.rotate);clearTimeout(kiosk.awake);$('.kiosk-exit')?.remove();applyScale();
    kiosk.lock?.release?.().catch(()=>{});kiosk.lock=null;if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});
    const url=new URL(location.href);url.searchParams.delete('kiosk');history.replaceState(null,'',url);
  }
  function wakeKiosk(){if(!document.body.classList.contains('kiosk'))return;document.body.classList.add('kiosk-awake');clearTimeout(kiosk.awake);kiosk.awake=setTimeout(()=>document.body.classList.remove('kiosk-awake'),3500);}
  async function keepScreenOn(){try{if(document.body.classList.contains('kiosk')&&!document.hidden)kiosk.lock=await navigator.wakeLock?.request('screen');}catch(_){/* needs HTTPS */}}
  for(const type of ['pointermove','pointerdown','keydown'])document.addEventListener(type,wakeKiosk,{passive:true});
  document.addEventListener('visibilitychange',keepScreenOn);
  document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&document.body.classList.contains('kiosk'))leaveKiosk();});

  async function moveToPage(ids,page){
    ids=[].concat(ids);
    // Unsaved positions belong to the current page and would be lost otherwise.
    if(state.layoutDirty){await commitLayoutEdit();if(state.editMode)return;}
    try{let d;for(const id of ids)d=await api('widgets/move',{body:{id,dashboard:page.id}});state.boot.widgets=d.widgets;state.cols=isPhoneEditor()?null:pageCols();startEditing();state.selected.clear();state.editMode=true;state.layoutOriginal=layoutSnapshot();state.layoutOriginalEngine=state.boot?.settings?.layout_engine||'canvas8';state.layoutDirty=false;state.undo=[];closeGaps();renderDashboard();toast(t(`Verschoben nach „${page.name}“.`));}
    catch(e){toast(e.message,'error');}
  }

  function openWidgetSettings(widget){
    if(tiles.types.includes(widget.type)){tiles.configure(widget.type,widget);return;}
    if(widget.type==='rss'){openFeedModal(widget);return;}
    if(widget.type==='heading'||widget.type==='note'){
      const note=widget.type==='note';
      showModal(note?'Notiz':'Überschrift','',`<div class="field-row"><label>${note?'Titel':'Text'}</label><input id="widgetTitle" maxlength="100" value="${attr(widget.title||'')}"></div>${note?`<div class="field-row"><label>Text</label><textarea id="widgetText">${esc(widget.config?.text||'')}</textarea></div>`:''}`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveWidgetSettings">Speichern</button>`,modal=>{$('#saveWidgetSettings',modal).onclick=async()=>{const title=$('#widgetTitle',modal).value.trim();if(!note&&!title){toast('Bitte einen Text eingeben.','error');return;}try{const d=await api('widgets/update',{body:{id:widget.id,title,config:note?{...(widget.config||{}),text:$('#widgetText',modal).value}:widget.config}});takeWidgets(d.widgets);closeModal();renderDashboard();toast('Gespeichert.');}catch(e){toast(e.message,'error')}}});
      return;
    }
    if(widget.type==='app'){
      const current=widget.config?.layout||'auto';
      showModal('App-Widget Darstellung','Die Darstellung gilt nur für dieses Dashboard-Widget.',`<div class="field-row"><label>Layout</label><select id="appWidgetLayout"><option value="auto" ${current==='auto'?'selected':''}>Automatisch nach Größe</option><option value="vertical" ${current==='vertical'?'selected':''}>Icon oben · Text darunter</option><option value="horizontal" ${current==='horizontal'?'selected':''}>Icon links · Text daneben</option><option value="icon" ${current==='icon'?'selected':''}>Nur Icon</option></select></div><div class="widget-layout-preview"><span>1×1 wird bei Bedarf automatisch sehr kompakt dargestellt.</span></div>`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveWidgetSettings">Speichern</button>`,modal=>{$('#saveWidgetSettings',modal).onclick=async()=>{const config={...(widget.config||{}),layout:$('#appWidgetLayout',modal).value};try{const d=await api('widgets/update',{body:{id:widget.id,config}});takeWidgets(d.widgets);closeModal();renderDashboard();toast('Darstellung gespeichert.');}catch(e){toast(e.message,'error')}}});
      return;
    }
    if(widget.type==='app-group'){
      openAppGroupSettings(widget);return;
    }
    if(['homeassistant-entities','automation-entities'].includes(widget.type)){
      openHomeAssistantWidgetModal(widget.config?.integration_id, widget);return;
    }
    if(widget.type==='integration-summary'){
      const integration=(state.boot.integrations||[]).find(i=>i.id===widget.config?.integration_id);
      if(integration)openIntegrationModal(integration);else toast('Integration nicht gefunden.','error');
    }
  }

  function openMobileSizeSettings(widget){
    const current=['small','medium','large'].includes(String(widget.config?.mobile_size||''))?String(widget.config.mobile_size):'medium';
    showModal('Mobile Widget-Größe','Gilt für die einspaltige Smartphone-Ansicht. Das Desktop-/iPad-Raster bleibt unverändert.',`<div class="mobile-size-picker"><button type="button" data-mobile-size="small" class="${current==='small'?'active':''}"><strong>Klein</strong><span>Kompakt</span></button><button type="button" data-mobile-size="medium" class="${current==='medium'?'active':''}"><strong>Mittel</strong><span>Standard</span></button><button type="button" data-mobile-size="large" class="${current==='large'?'active':''}"><strong>Groß</strong><span>Mehr Inhalt</span></button></div>`,`<button class="btn" data-close-modal>Abbrechen</button>`,modal=>{
      $$('[data-mobile-size]',modal).forEach(btn=>btn.onclick=()=>{widget.config={...(widget.config||{}),mobile_size:btn.dataset.mobileSize};markLayoutDirty();closeModal();renderDashboard();});
    });
  }

  function openWidgetPicker(at=null) {
    state.placeAt=at;
    const integrations = state.boot.integrations || []; const apps = state.boot.apps || []; const catalog = state.boot.widgetCatalog || [];
    const installedTypes = new Set(catalog.map(c=>c.type)); const usedApps=groupedAppIds(); const freeApps=apps.filter(a=>!usedApps.has(String(a.id)));
    const cards = [
      freeApps.length ? {key:'app',name:'App-Kachel',desc:'Eine vorhandene App als Schnellstart.',icon:'A'} : null,
      freeApps.length >= 2 ? {key:'app-group',name:'App-Gruppe',desc:'Mehrere Apps in einem kompakten Ordner bündeln.',icon:'▦'} : null,
      {key:'heading',name:'Überschrift',desc:'Teilt die Seite in Abschnitte.',icon:'T'},
      ...tiles.catalog(),
      {key:'clock',name:'Uhr',desc:'Uhrzeit und Datum.',icon:'C'},
      {key:'note',name:'Notiz',desc:'Kurze Notiz direkt auf dem Dashboard.',icon:'N'},
      installedTypes.has('rss') ? {key:'rss',name:'RSS / Atom',desc:'News und Feeds anzeigen.',icon:'R'} : null,
      installedTypes.has('penguops-health') ? {key:'penguops-health',name:'PenguOps',desc:'Zustand des Homelabs und offene Befunde.',icon:'♥'} : null,
      installedTypes.has('ipmanager-summary') ? {key:'ipmanager-summary',name:'IP Manager',desc:'Netze und dokumentierte Geräte.',icon:'IP'} : null,
      ...integrations.filter(i=>i.enabled).map(i=>({key:'integration:'+i.id,name:i.name,desc:['homeassistant','iobroker','nodered'].includes(i.type)?'Sensoren, Schalter, Lichter und Cover auswählen.':tiles.kindOf(i.type),icon:initials(i.name)})),
    ].filter(Boolean);
    showModal('Widget hinzufügen','Wähle, was auf dem Dashboard erscheinen soll.', `<div class="widget-picker">${cards.map(c=>`<button class="widget-choice" type="button" data-widget-choice="${attr(c.key)}"><strong>${esc(c.name)}</strong><span>${esc(c.desc)}</span></button>`).join('') || '<p>Installiere zuerst Pakete im PenguHub oder lege Apps an.</p>'}</div>`, '', modal => {
      $$('[data-widget-choice]',modal).forEach(btn=>btn.addEventListener('click',()=>configureWidgetChoice(btn.dataset.widgetChoice)));
    });
  }

  function configureWidgetChoice(key) {
    closeModal();
    if (key === 'clock' || key === 'ipmanager-summary' || key === 'penguops-health') { createWidget({type:key,w:(key==='clock'?3:4)*2,h:2*GRID_SCALE,...(key==='clock'?{units:{w:32,h:14}}:{})}); return; }
    if (key.startsWith('integration:')) {
      const id=key.split(':')[1];const integration=(state.boot.integrations||[]).find(i=>i.id===id);if(['homeassistant','iobroker','nodered'].includes(integration?.type)){openHomeAssistantWidgetModal(id);return;}const catalog=(state.boot.widgetCatalog||[]).find(c=>c.type==='integration-summary'&&c.integrationType===integration?.type);const size=catalog?.defaultSize||[4,2];createWidget({type:'integration-summary',title:integration?.name||'',config:{integration_id:id},w:size[0]*2,h:size[1]*GRID_SCALE});return;
    }
    if (key === 'app-group') {
      openCreateAppGroupModal(); return;
    }
    if (key === 'app') {
      const used=groupedAppIds();const available=(state.boot.apps||[]).filter(a=>!used.has(String(a.id)));if(!available.length){toast('Alle Apps auf dem Dashboard liegen bereits in Gruppen.','error');return;}
      const opts=available.map(a=>`<option value="${attr(a.id)}">${esc(a.name)}</option>`).join('');
      showModal('App-Kachel','Wähle App und Darstellung.',`<div class="form-grid"><div class="field-row full"><label>App</label><select id="widgetAppId">${opts}</select></div><div class="field-row full"><label>Darstellung</label><select id="widgetAppLayout"><option value="vertical">Icon oben · Text darunter</option><option value="horizontal">Icon links · Text daneben</option><option value="auto">Automatisch nach Größe</option><option value="icon">Nur Icon</option></select></div></div>`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveWidgetConfig">Hinzufügen</button>`,modal=>{$('#saveWidgetConfig',modal).onclick=()=>{const id=$('#widgetAppId',modal).value,layout=$('#widgetAppLayout',modal).value;closeModal();createWidget({type:'app',config:{app_id:id,layout},w:2,h:1*GRID_SCALE});}});return;
    }
    if (key === 'heading') {
      showModal('Überschrift','Teilt die Seite in Abschnitte.',`<div class="field-row"><label>Text${info('Steht mit einer Linie über den Kacheln darunter. Breite und Position änderst du wie bei jeder Kachel.','Netzwerk')}</label><input id="widgetTitle" maxlength="100"></div>`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveWidgetConfig">Hinzufügen</button>`,modal=>{$('#saveWidgetConfig',modal).onclick=()=>{const title=$('#widgetTitle',modal).value.trim();if(!title){toast('Bitte einen Text eingeben.','error');return;}closeModal();createWidget({type:'heading',title,w:12,h:1*GRID_SCALE});}});return;
    }
    if (key === 'note') {
      showModal('Notiz','Kurzer Text für dein Dashboard.',`<div class="field-row"><label>Titel (optional)</label><input id="widgetTitle"></div><div class="field-row"><label>Text${info('Bleibt so stehen, wie du ihn schreibst, mit Zeilenumbrüchen.')}</label><textarea id="widgetText"></textarea></div>`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveWidgetConfig">Hinzufügen</button>`,modal=>{$('#saveWidgetConfig',modal).onclick=()=>{const title=$('#widgetTitle',modal).value,text=$('#widgetText',modal).value;closeModal();createWidget({type:'note',title,config:{text},w:6,h:2*GRID_SCALE});}});return;
    }
    if (key === 'rss') { openFeedModal(); return; }
    if (tiles.types.includes(key)) tiles.configure(key);
  }
  function openFeedModal(widget=null){
    const c=widget?.config||{};
    showModal('RSS / Atom Feed','Feed wird serverseitig geladen.',`<div class="field-row"><label>Titel${info('Steht oben auf der Kachel. Leer lassen für „News“.')}</label><input id="widgetTitle" maxlength="100" value="${attr(widget?.title||'')}"></div><div class="field-row"><label>Feed-Adresse${info('Die Adresse des RSS- oder Atom-Feeds, nicht die der Webseite. Viele Seiten verlinken ihn ganz unten.','https://www.heise.de/rss/heise-atom.xml')}</label><input id="feedUrl" type="url" inputmode="url" value="${attr(c.feed_url||'')}"></div><div class="field-row"><label>Max. Meldungen</label><input id="feedLimit" type="number" min="1" max="15" value="${Number(c.limit)||6}"></div>`,`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="saveWidgetConfig">${widget?'Speichern':'Hinzufügen'}</button>`,modal=>{$('#saveWidgetConfig',modal).onclick=async()=>{
      const title=$('#widgetTitle',modal).value.trim(),feed_url=$('#feedUrl',modal).value.trim(),limit=Number($('#feedLimit',modal).value)||6;if(!feed_url){toast('Feed URL fehlt.','error');return;}
      if(!widget){closeModal();createWidget({type:'rss',title,config:{feed_url,limit,verify_tls:true},w:12,h:3*GRID_SCALE});return;}
      try{const d=await api('widgets/update',{body:{id:widget.id,title,config:{...c,feed_url,limit}}});takeWidgets(d.widgets);closeModal();renderDashboard();toast('Gespeichert.');}catch(e){toast(e.message,'error');}
    };});
  }

  async function createWidget(payload){
    try{
      payload={dashboard:pageParam(),...payload};const units=payload.units;delete payload.units;
      if(units)payload=isCanvasLayout()?{...payload,...units}:{...payload,w:Math.ceil(units.w/7),h:Math.max(4,Math.ceil(units.h/3.2))};
      else if(isCanvasLayout()){
        const oldW=Math.max(1,Number(payload.w)||6),oldH=Math.max(1,Number(payload.h)||8);
        payload={...payload,config:{...(payload.config||{}),layout_engine:'canvas8'},w:Math.max(canvasMinW(payload),Math.round(oldW*7)),h:payload.type==='heading'?5:Math.max(canvasMinH(payload),Math.round(oldH*3.2))};
      }
      const known=new Set(pageWidgets().map(w=>w.id)),layout=layoutSnapshot(),d=await api('widgets/create',{body:payload});takeWidgets(d.widgets);const added=settleNew(known,layout);if(state.view==='dashboard')renderDashboard();else render();showNew(added);toast('Widget hinzugefügt.');
    }catch(e){toast(e.message,'error')}
  }

  function renderApps() {
    const all = state.boot.apps || [];
    const cats = [...new Set(all.map(a=>a.category).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    const q = state.appSearch.trim().toLowerCase();
    const filtered = all.filter(a => (state.appCategory==='all'||a.category===state.appCategory) && (!q || `${a.name} ${a.url} ${a.description} ${a.category}`.toLowerCase().includes(q)));
    const categoryButtons = `<button class="category-chip ${state.appCategory==='all'?'active':''}" data-app-category="all">Alle <span>${all.length}</span></button>${cats.map(c=>`<button class="category-chip ${state.appCategory===c?'active':''}" data-app-category="${attr(c)}">${esc(c)} <span>${all.filter(a=>a.category===c).length}</span></button>`).join('')}`;
    const compact = state.appView === 'compact'; const admin=isAdmin(); const grouped=groupedAppIds();
    const cards = filtered.map(app => compact ? `
      <article class="app-library-item">
        <a class="app-library-open" href="${attr(app.url)}" target="_blank" rel="noopener">${appIcon(app,'library-icon')}<span class="app-library-copy"><strong>${esc(app.name)}</strong><small>${esc(app.category || hostOf(app.url))}</small></span><span class="app-library-arrow">↗</span></a>
        ${admin?`<div class="app-library-actions">${grouped.has(String(app.id))?'<button title="Bereits in einer App-Gruppe" disabled>▦</button>':`<button title="Zum Dashboard" data-add-app-widget="${attr(app.id)}">＋</button>`}<button title="Bearbeiten" data-edit-app="${attr(app.id)}">⋯</button></div>`:''}
      </article>` : `
      <article class="app-card"><div class="app-card-top">${appIcon(app)}<div class="app-card-copy"><div class="app-card-name">${esc(app.name)}</div>${app.category?`<div class="app-card-category">${esc(app.category)}</div>`:''}<div class="url-host">${esc(hostOf(app.url))}</div></div></div><div class="app-card-description">${esc(app.description||'Keine Beschreibung.')}</div><div class="app-card-actions"><a class="btn soft" href="${attr(app.url)}" target="_blank" rel="noopener">Öffnen ↗</a>${admin?`${grouped.has(String(app.id))?'<button class="btn" disabled>In Gruppe</button>':`<button class="btn" data-add-app-widget="${attr(app.id)}">Dashboard</button>`}<button class="btn" data-edit-app="${attr(app.id)}">Bearbeiten</button>`:''}</div></article>`).join('');

    appRoot.innerHTML = pageHead('Bibliothek','Apps','Viele Homelab-Dienste schnell finden, sauber gruppieren und mit einem Klick öffnen.',`<div class="view-switch"><button data-app-view="compact" class="${compact?'active':''}" title="Kompakt">▦</button><button data-app-view="cards" class="${!compact?'active':''}" title="Details">▤</button></div>${admin?'<button class="btn primary" id="addAppBtn">+ App</button>':''}`) +
      `<div class="section-card app-library-tools"><div class="search-field"><span>⌕</span><input id="appSearch" placeholder="App, Host oder Kategorie suchen…" value="${attr(state.appSearch)}"></div><div class="category-strip">${categoryButtons}</div></div>` +
      `<div class="${compact?'app-library-grid':'apps-grid'}">${cards || `<div class="empty-dashboard"><h3>Keine Apps gefunden</h3><p>Lege deine erste App an oder ändere den Filter.</p></div>`}</div>`;

    if($('#addAppBtn'))$('#addAppBtn').onclick=()=>openAppModal();
    $('#appSearch').addEventListener('input',e=>{state.appSearch=e.target.value;renderApps();requestAnimationFrame(()=>{$('#appSearch')?.focus();$('#appSearch')?.setSelectionRange(state.appSearch.length,state.appSearch.length)})});
    $$('[data-app-category]').forEach(b=>b.onclick=()=>{state.appCategory=b.dataset.appCategory;renderApps()});
    $$('[data-app-view]').forEach(b=>b.onclick=()=>{state.appView=b.dataset.appView;localStorage.setItem('pengulab-app-view',state.appView);renderApps()});
    $$('[data-edit-app]').forEach(b=>b.onclick=e=>{e.preventDefault();e.stopPropagation();openAppModal(all.find(a=>a.id===b.dataset.editApp))});
    $$('[data-add-app-widget]').forEach(b=>b.onclick=e=>{e.preventDefault();e.stopPropagation();createWidget({type:'app',config:{app_id:b.dataset.addAppWidget,layout:'vertical'},w:2,h:1*GRID_SCALE})});
  }

  function openAppModal(app=null) {
    const editing = !!app;
    const imageValue = app?.image?.startsWith('data:') ? '' : (app?.image||'');
    const currentPreview = app?.image || '';
    showModal(editing?'App bearbeiten':'App hinzufügen',editing?'':'Name und Adresse genügen.',`<div class="form-grid"><div class="field-row full"><label>Name${info('Steht unter dem Symbol auf dem Dashboard.','Home Assistant')}</label><input id="appName" maxlength="100" value="${attr(app?.name||'')}"></div><div class="field-row full"><label>Adresse${info('Was sich beim Klick öffnet, am besten mit http:// oder https:// und Port. Ohne Angabe nimmt PenguLab https.','http://192.168.1.10:8123')}</label><input id="appUrl" type="url" inputmode="url" value="${attr(app?.url||'')}"></div><div class="field-row"><label>Kategorie${info('Freiwillig. Danach kannst du die App-Bibliothek filtern. Bereits benutzte Kategorien werden vorgeschlagen.','Smart Home')}</label><input id="appCategoryField" list="appCategories" value="${attr(app?.category||'')}" autocomplete="off"><datalist id="appCategories">${[...new Set((state.boot.apps||[]).map(a=>a.category).filter(Boolean))].map(c=>`<option value="${attr(c)}">`).join('')}</datalist></div><div class="field-row"><label>Eigenes Symbol${info('Freiwillig: Adresse eines Bildes. Leer lassen, dann holt PenguLab das Symbol der Webseite.','https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/png/proxmox.png')}</label><input id="appImage" value="${attr(imageValue)}"></div><div class="field-row full"><label>Symbol</label><div class="favicon-row"><div id="faviconPreview">${appIcon({name:app?.name||'App',image:currentPreview},'favicon-preview-icon')}</div><div><button class="btn small" type="button" id="lookupFavicon">Symbol jetzt suchen</button><div class="field-help" id="faviconHelp"></div></div></div></div><div class="field-row full"><label>Beschreibung${info('Freiwillig. Erscheint in der Detailansicht der App-Bibliothek und wird von der Suche gefunden.')}</label><textarea id="appDescription">${esc(app?.description||'')}</textarea></div><label class="setting-line full"><span class="setting-copy"><strong>Erreichbarkeit prüfen${info('PenguLab ruft die Adresse einmal pro Minute auf und zeigt einen Punkt am Symbol. Es meldet sich dabei nirgends an. Ausfälle erscheinen auch in PenguOps.')}</strong><p>Punkt am Symbol: grün oder rot.</p></span><button type="button" class="toggle ${!app||Number(app.monitor??1)?'on':''}" id="appMonitorToggle" role="switch" aria-checked="${!app||!!Number(app.monitor??1)}" aria-label="Erreichbarkeit prüfen"></button></label>${!editing?`<label class="setting-line full"><span class="setting-copy"><strong>Direkt zum Dashboard</strong><p data-no-i18n>${esc(pages().length>1?t(`Kachel auf der Seite „${currentPage()?.name||''}“.`):t('Legt gleich eine Kachel an.'))}</p></span><button type="button" class="toggle on" id="appDashboardToggle" role="switch" aria-checked="true" aria-label="Direkt zum Dashboard"></button></label>`:''}</div>`, `<button class="btn" data-close-modal>Abbrechen</button>${editing?`<button class="btn danger" id="deleteApp">Löschen</button>`:''}<button class="btn primary" id="saveApp">Speichern</button>`, modal=>{
      let addToDashboard=!editing;
      let detectedImage=currentPreview;
      let refreshFavicon=false;
      $('#appDashboardToggle',modal)?.addEventListener('click',e=>{e.currentTarget.classList.toggle('on');addToDashboard=e.currentTarget.classList.contains('on');e.currentTarget.setAttribute('aria-checked',String(addToDashboard))});
      const monitor=$('#appMonitorToggle',modal);monitor.addEventListener('click',()=>monitor.setAttribute('aria-checked',String(monitor.classList.toggle('on'))));
      const updatePreview=()=>{const name=$('#appName',modal).value||'App';const manual=$('#appImage',modal).value.trim();$('#faviconPreview',modal).innerHTML=appIcon({name,image:manual||detectedImage},'favicon-preview-icon')};
      $('#appName',modal).addEventListener('input',updatePreview);
      $('#appImage',modal).addEventListener('input',()=>{if($('#appImage',modal).value.trim())detectedImage='';updatePreview()});
      $('#lookupFavicon',modal).onclick=async()=>{const url=$('#appUrl',modal).value.trim();if(!url){toast('Bitte zuerst die Adresse eingeben.','error');return;}const btn=$('#lookupFavicon',modal);btn.disabled=true;btn.textContent='Suche…';try{const d=await api('apps/favicon',{body:{url,verify_tls:true}});detectedImage=d.image||'';refreshFavicon=true;$('#appImage',modal).value='';updatePreview();$('#faviconHelp',modal).textContent=detectedImage?'Gefunden, wird beim Speichern übernommen.':'Kein Symbol gefunden. Du kannst eine Bildadresse eintragen.';}catch(e){$('#faviconHelp',modal).textContent=e.message;toast(e.message,'error')}finally{btn.disabled=false;btn.textContent='Symbol jetzt suchen'}};
      $('#saveApp',modal).onclick=async()=>{const manualImage=$('#appImage',modal).value.trim();const payload={id:app?.id,name:$('#appName',modal).value,url:$('#appUrl',modal).value,category:$('#appCategoryField',modal).value,image:manualImage || detectedImage || '',description:$('#appDescription',modal).value,add_to_dashboard:addToDashboard,dashboard:pageParam(),monitor:monitor.classList.contains('on'),refresh_favicon:refreshFavicon};try{const d=await api('apps/save',{body:payload});state.boot.apps=d.apps;takeWidgets(d.widgets);closeModal();renderApps();toast('App gespeichert.');setTimeout(()=>tiles.poll(true),8000);}catch(e){toast(e.message,'error')}};
      $('#deleteApp',modal)?.addEventListener('click',async()=>{if(!confirm(t(`App „${app.name}“ löschen?`)))return;try{const d=await api('apps/delete',{body:{id:app.id}});state.boot.apps=d.apps;takeWidgets(d.widgets);closeModal();renderApps();toast('App gelöscht.');}catch(e){toast(e.message,'error')}});
    });
  }

  function renderIntegrations() {
    const integrations=state.boot.integrations||[];const types=state.boot.integrationTypes||[];const admin=isAdmin();const catalog=state.boot.widgetCatalog||[];
    const actions=admin?(types.length?`<button class="btn primary" id="addIntegration">+ Verbindung</button>`:`<a class="btn primary" href="#hub">PenguHub öffnen</a>`):'';
    const cards=integrations.map(i=>{
      const canWidget=['homeassistant','iobroker','nodered'].includes(i.type)||catalog.some(c=>c.type==='integration-summary'&&c.integrationType===i.type);
      const special=i.type==='npmplus'?`<button class="btn small primary" data-npmplus-import="${attr(i.id)}">Apps importieren</button>`:'';
      return `<article class="section-card integration-card"><div class="integration-top"><div class="package-icon" data-letter="${attr(initials(i.name))}"></div><div><div class="integration-name">${esc(i.name)}</div><div class="integration-type">${esc(i.type)}</div></div><div class="integration-status ${attr(i.last_status)}"><span class="status-dot"></span>${esc(i.last_status==='unknown'?'Nicht getestet':i.last_status==='offline'?'Offline':'Online')}</div></div><div class="integration-url">${esc(i.base_url)}</div>${i.last_error?`<div style="font-size:10px;color:var(--danger);margin-bottom:10px">${esc(i.last_error)}</div>`:''}${admin?`<div class="integration-actions"><button class="btn small soft" data-test-integration="${attr(i.id)}">Testen</button>${special}${canWidget?`<button class="btn small" data-widget-integration="${attr(i.id)}">Widget</button>`:''}<button class="btn small" data-edit-integration="${attr(i.id)}">Bearbeiten</button></div>`:'<div class="integration-access-note">Für deinen Benutzer freigegeben</div>'}</article>`;
    }).join('');
    appRoot.innerHTML=pageHead('Verbindungen','Integrationen',admin?'Zugangsdaten bleiben in PenguLab. Widgets sprechen nie direkt aus dem Browser mit deinen Diensten.':'Hier siehst du die Integrationen, die dir ein Administrator freigegeben hat.',actions)+
      `<div class="integration-list">${cards||`<div class="empty-dashboard" style="grid-column:1/-1"><h3>Keine Integrationen freigegeben</h3><p>${admin?'Installiere im PenguHub einen Connector und füge eine Verbindung hinzu.':'Bitte einen Administrator um eine Freigabe.'}</p></div>`}</div>`;
    $('#addIntegration')?.addEventListener('click',()=>openIntegrationTypePicker());
    $$('[data-test-integration]').forEach(b=>b.onclick=async()=>{b.disabled=true;b.textContent='Teste…';try{const d=await api('integrations/test',{body:{id:b.dataset.testIntegration}});state.boot.integrations=d.integrations;renderIntegrations();toast('Verbindung erfolgreich.');}catch(e){b.disabled=false;b.textContent='Testen';toast(e.message,'error')}});
    $$('[data-edit-integration]').forEach(b=>b.onclick=()=>openIntegrationModal(integrations.find(i=>i.id===b.dataset.editIntegration)));
    $$('[data-npmplus-import]').forEach(b=>b.onclick=()=>openNpmplusImportModal(integrations.find(i=>i.id===b.dataset.npmplusImport)));
    $$('[data-widget-integration]').forEach(b=>{b.onclick=()=>{const i=integrations.find(x=>x.id===b.dataset.widgetIntegration);if(!i)return;if(['homeassistant','iobroker','nodered'].includes(i.type)){openHomeAssistantWidgetModal(i.id);return;}const cat=catalog.find(c=>c.type==='integration-summary'&&c.integrationType===i?.type);if(!cat){toast('Für diese Integration gibt es kein Dashboard-Widget.','error');return;}const sz=cat.defaultSize||[4,2];createWidget({type:'integration-summary',title:i?.name||'',config:{integration_id:i.id},w:sz[0]*2,h:sz[1]*GRID_SCALE});}});
  }

  function openNpmplusImportModal(integration){
    if(!integration?.id)return;
    showModal('NPMplus Apps importieren','Proxy Hosts werden direkt aus NPMplus gelesen. Du entscheidest, welche Einträge PenguLab übernimmt.',`<div class="npmplus-import-loading"><span class="spinner"></span><strong>Proxy Hosts werden geladen…</strong><small>PenguLab meldet sich nur für diesen Abruf an NPMplus an.</small></div>`,`<button class="btn" data-close-modal>Schließen</button>`,async modal=>{
      const body=$('.modal-body',modal),footer=$('.modal-footer',modal);
      try{
        const d=await api('npmplus/hosts',{body:{id:integration.id}});if(d.integrations)state.boot.integrations=d.integrations;
        const hosts=Array.isArray(d.hosts)?d.hosts:[];const usable=hosts.filter(h=>h.importable);const defaultCategory=integration?.config?.last_import_category||'NPMplus';
        body.innerHTML=`<div class="npmplus-import-tools"><div class="field-row"><label>Kategorie für neue Apps${info('Unter dieser Kategorie findest du die importierten Apps in der Bibliothek.')}</label><input id="npmImportCategory" value="${attr(defaultCategory)}"></div><div class="field-row"><label>Dashboard</label><select id="npmDashboardMode"><option value="library">Nur App-Bibliothek</option><option value="group">Als eine App-Gruppe</option><option value="individual">Als einzelne Kacheln</option></select></div><div class="field-row npm-group-name" id="npmGroupNameRow"><label>Name der App-Gruppe</label><input id="npmGroupName" value="NPMplus"></div><label class="setting-line compact npm-update-existing"><span class="setting-copy"><strong>Bereits importierte Apps aktualisieren</strong><p>PenguLab aktualisiert die Ziel-URL, behält aber eigene Namen, Icons und Kategorien bei.</p></span><input id="npmUpdateExisting" type="checkbox" checked></label></div><div class="npmplus-import-head"><div><strong>${fmt(hosts.length)} Proxy Hosts</strong><span>${fmt(usable.filter(h=>h.enabled).length)} aktiv importierbar</span></div><div><button class="btn small soft" id="npmSelectActive">Alle aktiven</button><button class="btn small" id="npmSelectNone">Keine</button></div></div><div class="npmplus-host-list">${hosts.length?hosts.map(h=>{const unavailable=!h.importable;const checked=h.enabled&&h.importable&&!h.imported;const stateLabel=h.imported?`Bereits importiert${h.app_name?` · ${h.app_name}`:''}`:(h.existing?'Bestehende App gefunden':(h.enabled?'Aktiv':'Deaktiviert'));return `<label class="npmplus-host-row ${unavailable?'disabled':''}"><input type="checkbox" data-npm-host="${attr(h.key)}" ${checked?'checked':''} ${unavailable?'disabled':''}><span class="npmplus-host-main"><strong>${esc(h.domain||'Unbekannter Host')}</strong><small>${esc(h.backend||'Kein Backend gemeldet')}</small></span><span class="npmplus-host-badges">${h.https?'<i class="npm-badge https">HTTPS</i>':'<i class="npm-badge">HTTP</i>'}${!h.enabled?'<i class="npm-badge disabled">Aus</i>':''}${h.imported?'<i class="npm-badge imported">Importiert</i>':(h.existing?'<i class="npm-badge existing">Vorhanden</i>':'')}</span><span class="npmplus-host-state">${esc(unavailable?'Wildcard nicht direkt importierbar':stateLabel)}</span></label>`}).join(''):'<div class="widget-loading">NPMplus hat keine Proxy Hosts zurückgegeben.</div>'}</div>`;
        footer.innerHTML=`<button class="btn" data-close-modal>Abbrechen</button><button class="btn primary" id="npmImportSelected" ${usable.length?'':'disabled'}>Ausgewählte importieren</button>`;$$('[data-close-modal]',footer).forEach(b=>b.addEventListener('click',closeModal));
        const mode=$('#npmDashboardMode',modal),groupRow=$('#npmGroupNameRow',modal);const syncMode=()=>groupRow?.classList.toggle('visible',mode?.value==='group');mode?.addEventListener('change',syncMode);syncMode();
        $('#npmSelectActive',modal)?.addEventListener('click',()=>$$('[data-npm-host]',modal).forEach(el=>{if(!el.disabled)el.checked=hosts.find(h=>h.key===el.dataset.npmHost)?.enabled!==false;}));
        $('#npmSelectNone',modal)?.addEventListener('click',()=>$$('[data-npm-host]',modal).forEach(el=>el.checked=false));
        $('#npmImportSelected',modal)?.addEventListener('click',async()=>{const keys=$$('[data-npm-host]',modal).filter(el=>el.checked&&!el.disabled).map(el=>el.dataset.npmHost);if(!keys.length){toast('Wähle mindestens einen Proxy Host.','error');return;}const btn=$('#npmImportSelected',modal);btn.disabled=true;btn.textContent='Importiere…';try{const result=await api('npmplus/import',{body:{id:integration.id,dashboard:pageParam(),keys,category:$('#npmImportCategory',modal).value,dashboard_mode:mode.value,group_name:$('#npmGroupName',modal)?.value||'NPMplus',update_existing:$('#npmUpdateExisting',modal).checked}});state.boot.apps=result.apps||state.boot.apps;state.boot.widgets=result.widgets||state.boot.widgets;state.boot.integrations=result.integrations||state.boot.integrations;closeModal();renderIntegrations();const parts=[];if(result.created)parts.push(`${result.created} neu`);if(result.updated)parts.push(`${result.updated} aktualisiert`);if(result.reused)parts.push(`${result.reused} vorhandene übernommen`);toast(`NPMplus Import fertig${parts.length?`: ${parts.join(' · ')}`:''}.`);}catch(e){btn.disabled=false;btn.textContent='Ausgewählte importieren';toast(e.message,'error')}});
      }catch(e){body.innerHTML=`<div class="npmplus-import-error"><strong>Proxy Hosts konnten nicht geladen werden.</strong><p>${esc(e.message)}</p><small>Prüfe NPMplus URL, Login, Passwort und ggf. die TLS-Einstellung.</small></div>`;toast(e.message,'error');}
    });
  }

  function openIntegrationTypePicker(){const types=state.boot.integrationTypes||[];showModal('Verbindung hinzufügen','Installierte PenguHub-Connectoren.',`<div class="widget-picker">${types.map(t=>`<button class="widget-choice" data-integration-type="${attr(t.type)}"><strong>${esc(t.name)}</strong><span>${esc(t.description||'')}</span></button>`).join('')}</div>`,'',modal=>{$$('[data-integration-type]',modal).forEach(b=>b.onclick=()=>{closeModal();openIntegrationModal(null,b.dataset.integrationType)})});}

  function openIntegrationModal(existing=null, forcedType='') {
    const type=forcedType||existing?.type;const info=(state.boot.integrationTypes||[]).find(t=>t.type===type);if(!info){toast('Connector nicht installiert.','error');return;}
    const fields=(info.fields||[]).map(f=>integrationFieldHtml(f,existing)).join('');
    const widgetOptions=(info.widget_options||[]).map(o=>integrationWidgetOptionHtml(o,existing)).join('');
    const widgetSection=widgetOptions?`<div class="modal-section-title">Widget-Inhalte</div><div class="integration-widget-options">${widgetOptions}</div>`:'';
    showModal(existing?'Verbindung bearbeiten':`${info.name} verbinden`,'Zugangsdaten werden serverseitig verschlüsselt gespeichert.',`<div class="field-row"><label>Name${help(`Frei wählbar, steht auf den Kacheln. Leer lassen für „${info.name}“. Wichtig, wenn du mehrere davon hast.`)}</label><input id="integrationName" maxlength="100" value="${attr(existing?.name||'')}"></div>${fields}${info.json_mapping?jsonMappingHtml(info,existing):''}${widgetSection}`,`<button class="btn" data-close-modal>Abbrechen</button>${existing?`<button class="btn danger" id="deleteIntegration">Löschen</button>`:''}<button class="btn primary" id="saveIntegration">Speichern</button>`,modal=>{
      $('#saveIntegration',modal).onclick=async()=>{const payload={id:existing?.id,type,name:$('#integrationName',modal).value.trim()||info.name,secrets:{},config:{...(existing?.config||{})}};for(const f of info.fields||[]){const el=$(`[data-field="${CSS.escape(f.key)}"]`,modal);if(!el)continue;let value=f.type==='boolean'?el.checked:el.value;if(f.secret)payload.secrets[f.key]=value;else payload[f.key]=value;}for(const o of info.widget_options||[]){const el=$(`[data-widget-option="${CSS.escape(o.key)}"]`,modal);if(!el)continue;payload.config[o.key]=o.type==='boolean'?el.checked:(o.type==='number'?Number(el.value):el.value);}if(info.json_mapping)Object.assign(payload.config,readJsonMapping(modal));try{const d=await api('integrations/save',{body:payload});state.boot.integrations=d.integrations;closeModal();render();toast('Integration gespeichert.');}catch(e){toast(e.message,'error')}};
      $('#deleteIntegration',modal)?.addEventListener('click',async()=>{if(!confirm(t('Integration löschen?')))return;try{const d=await api('integrations/delete',{body:{id:existing.id}});state.boot.integrations=d.integrations;closeModal();render();toast('Integration gelöscht.');}catch(e){toast(e.message,'error')}});
      if(type==='opnsense')loadOpnsenseInterfaces(modal,existing);
      if(info.json_mapping)bindJsonMapping(modal,info,existing);
    });
  }

  function jsonMappingHtml(info,existing){
    const templates=info.templates||[];
    return `<div class="modal-section-title">Angezeigte Werte</div><p class="field-help" style="margin:0 0 10px">Ohne Auswahl zeigt das Widget die ersten einfachen Werte der obersten Ebene.</p><div class="json-tools">${templates.length?`<select id="jsonTemplate" aria-label="Vorlage"><option value="">Vorlage wählen…</option>${templates.map(x=>`<option value="${attr(x.id)}">${esc(x.name)}</option>`).join('')}</select>`:''}<button type="button" class="btn small" id="jsonAdd">+ Wert</button><button type="button" class="btn small soft" id="jsonLoad">Werte aus URL laden</button></div><div class="field-help" id="jsonHelp" style="margin:0 0 10px"></div><div class="json-paths" id="jsonPaths"></div><div class="json-map" id="jsonMap"></div><div class="field-row"><label>Link beim Klick auf den Namen${help('Freiwillig: Seite, die sich beim Klick auf den Namen der Kachel öffnet.','https://status.example.org')}</label><input id="jsonLink" type="url" inputmode="url" value="${attr(existing?.config?.json_link||'')}"></div>`;
  }
  function jsonMappingRow(f={}){
    const row=document.createElement('div');row.className='json-map-row';
    row.innerHTML=`<label class="json-map-name"><span>Name${info('So heißt der Wert auf der Kachel.','Erfolgsquote')}</span><input data-json="label" maxlength="60" value="${attr(f.label||'')}"></label><label class="json-map-path"><span>Pfad${info('Wo der Wert in der Antwort steht, Ebenen mit Punkt getrennt. Am einfachsten: „Werte aus URL laden“ und den Wert anklicken.','totals.success_percent')}</span><input data-json="path" spellcheck="false" value="${attr(f.path||'')}"></label><label><span>Einheit${info('Steht hinter dem Wert.','%')}</span><input data-json="unit" maxlength="12" value="${attr(f.unit||'')}"></label><label><span>Stellen${info('Nachkommastellen. Leer lassen für automatisch.')}</span><input data-json="decimals" type="number" min="0" max="4" value="${attr(f.decimals??'')}"></label><button type="button" class="json-map-remove" title="Entfernen">×</button><label class="json-map-guard"><span>Nur anzeigen, wenn dieser Pfad größer als 0 ist${info('Freiwillig. Verhindert zum Beispiel eine Quote von 0 %, solange es noch keine Messungen gibt.','totals.sample_count')}</span><input data-json="requires" spellcheck="false" value="${attr(f.requires||'')}"></label><label class="json-map-format">Format<select data-json="format">${[['auto','Automatisch'],['datetime','Datum & Zeit'],['text','Text']].map(([v,l])=>`<option value="${v}" ${(f.format||'auto')===v?'selected':''}>${l}</option>`).join('')}</select></label><div class="json-map-value"></div>`;
    return row;
  }
  function readJsonMapping(modal){
    const json_fields=$$('.json-map-row',modal).map(row=>Object.fromEntries($$('[data-json]',row).map(el=>[el.dataset.json,el.value.trim()]))).filter(f=>f.path);
    return {json_fields,json_link:$('#jsonLink',modal).value.trim()};
  }
  function bindJsonMapping(modal,info,existing){
    const list=$('#jsonMap',modal),paths=$('#jsonPaths',modal),help=$('#jsonHelp',modal);let known=null;
    const preview=()=>{for(const row of $$('.json-map-row',modal)){const out=$('.json-map-value',row),path=$('[data-json="path"]',row).value.trim();out.classList.remove('bad');out.textContent=known&&known.has(path)?`Aktueller Wert: ${known.get(path)}`:'';}};
    const add=f=>{if(list.children.length>=12){toast('Höchstens 12 Werte pro Widget.','error');return;}const row=jsonMappingRow(f);$('.json-map-remove',row).onclick=()=>row.remove();$('[data-json="path"]',row).oninput=preview;list.append(row);preview();};
    (existing?.config?.json_fields||[]).forEach(add);
    $('#jsonAdd',modal).onclick=()=>{add({});list.lastElementChild?.querySelector('input')?.focus();};
    $('#jsonTemplate',modal)?.addEventListener('change',e=>{
      const template=(info.templates||[]).find(x=>x.id===e.target.value);if(!template)return;
      const url=$('[data-field="base_url"]',modal),link=$('#jsonLink',modal),tls=$('[data-field="verify_tls"]',modal),refresh=$('[data-widget-option="refresh_interval"]',modal);
      const example=(el,value)=>{const b=el.closest('.field-row').querySelector('.info-btn');if(b&&value)b.dataset.example=value;};example(url,template.base_url);example(link,template.link);
      if(tls&&template.verify_tls)tls.checked=true;if(refresh&&template.refresh_interval)refresh.value=template.refresh_interval;
      list.replaceChildren();(template.fields||[]).forEach(add);help.textContent=template.info||'';
    });
    $('#jsonLoad',modal).onclick=async()=>{
      const button=$('#jsonLoad',modal),value=key=>$(`[data-field="${key}"]`,modal);button.disabled=true;help.textContent='Lade…';
      try{
        const secrets={};for(const f of info.fields||[])if(f.secret)secrets[f.key]=value(f.key)?.value||'';
        const d=await api('integrations/json-preview',{body:{id:existing?.id||'',base_url:value('base_url').value.trim(),username:value('username')?.value||'',verify_tls:!!value('verify_tls')?.checked,secrets}});
        const show=v=>v===null?'null':typeof v==='boolean'?String(v):String(v);
        known=new Map((d.paths||[]).map(p=>[p.path,show(p.value)]));
        paths.innerHTML=(d.paths||[]).map(p=>`<button type="button" data-path="${attr(p.path)}"><code>${esc(p.path)}</code><span>${esc(show(p.value))}</span></button>`).join('');
        help.textContent=known.size?'Klick auf einen Wert übernimmt ihn. Von Listen werden die ersten drei Einträge gezeigt.':'Die Antwort enthält keine einfachen Werte.';
        $$('[data-path]',paths).forEach(b=>b.onclick=()=>add({path:b.dataset.path,label:b.dataset.path.split(/[.\[\]"]+/).filter(Boolean).pop().replace(/[_-]+/g,' ')}));
        preview();
      }catch(e){help.textContent=t(e.message);paths.replaceChildren();}finally{button.disabled=false;}
    };
  }

  async function loadOpnsenseInterfaces(modal,existing){
    const interfaceSelect=$('[data-widget-option="traffic_interface"]',modal);
    const gatewaySelect=$('[data-widget-option="gateway_name"]',modal);
    const savedInterface=String(existing?.config?.traffic_interface||'auto');const currentInterface=savedInterface.toLowerCase()==='wan'?'auto':savedInterface;
    const currentGateway=String(existing?.config?.gateway_name||'auto');
    if(!existing?.id){
      if(interfaceSelect){interfaceSelect.innerHTML='<option value="auto">Automatisch (WAN erkennen)</option>';interfaceSelect.disabled=true;interfaceSelect.title='Nach dem ersten Speichern werden die OPNsense-Interfaces automatisch geladen.';}
      if(gatewaySelect){gatewaySelect.innerHTML='<option value="auto">Automatisch (Default Gateway)</option>';gatewaySelect.disabled=true;gatewaySelect.title='Nach dem ersten Speichern werden die OPNsense-Gateways automatisch geladen.';}
      return;
    }
    if(interfaceSelect){interfaceSelect.disabled=true;interfaceSelect.innerHTML=`<option value="${attr(currentInterface)}">Interfaces werden geladen…</option>`;}
    if(gatewaySelect){gatewaySelect.disabled=true;gatewaySelect.innerHTML=`<option value="${attr(currentGateway)}">Gateways werden geladen…</option>`;}
    try{
      const d=await api('integrations/interfaces',{body:{id:existing.id}});
      if(interfaceSelect){
        const interfaces=d.interfaces||[];const options=[{id:'auto',label:'Automatisch (WAN erkennen)',address:''},...interfaces];
        if(currentInterface!=='auto'&&!options.some(i=>String(i.id)===currentInterface))options.push({id:currentInterface,label:`${currentInterface} (gespeichert)`,address:''});
        interfaceSelect.innerHTML=options.map(i=>{const label=i.id==='auto'?i.label:`${i.label||i.id} · ${i.id}${i.address?` · ${i.address}`:''}`;return `<option value="${attr(i.id)}" ${String(i.id)===currentInterface?'selected':''}>${esc(label)}</option>`}).join('');interfaceSelect.disabled=false;
      }
      if(gatewaySelect){
        const gateways=d.gateways||[];const options=[{name:'auto',status:'',default:true},...gateways];
        if(currentGateway!=='auto'&&!options.some(g=>String(g.name)===currentGateway))options.push({name:currentGateway,status:'gespeichert',default:false});
        gatewaySelect.innerHTML=options.map(g=>{const value=g.name||'auto';const label=value==='auto'?'Automatisch (Default Gateway)':`${g.name}${g.default?' · Default':''}${g.status?` · ${g.status}`:''}`;return `<option value="${attr(value)}" ${String(value)===currentGateway?'selected':''}>${esc(label)}</option>`}).join('');gatewaySelect.disabled=false;
      }
    }catch(e){
      if(interfaceSelect){interfaceSelect.innerHTML=`<option value="${attr(currentInterface)}">${esc(currentInterface==='auto'?'Automatisch (WAN erkennen)':currentInterface)}</option>`;interfaceSelect.disabled=false;interfaceSelect.title=e.message;}
      if(gatewaySelect){gatewaySelect.innerHTML=`<option value="${attr(currentGateway)}">${esc(currentGateway==='auto'?'Automatisch (Default Gateway)':currentGateway)}</option>`;gatewaySelect.disabled=false;gatewaySelect.title=e.message;}
    }
  }

  const fieldHelp=field=>info(field.help||'',field.example??field.placeholder??'');
  function integrationFieldHtml(field,existing){
    const k=field.key,label=text=>`<label>${esc(text)}${fieldHelp(field)}</label>`;
    if(k==='base_url')return `<div class="field-row">${label(field.label)}<input data-field="base_url" type="url" inputmode="url" value="${attr(existing?.base_url||'')}"></div>`;
    if(k==='username')return `<div class="field-row">${label(field.label)}<input data-field="username" autocomplete="off" value="${attr(existing?.username||'')}"></div>`;
    if(k==='verify_tls'){const checked=existing?existing.verify_tls:(field.default!==false);return `<label class="setting-line"><span class="setting-copy"><strong>Zertifikat prüfen${info('Nur einschalten, wenn der Dienst ein gültiges Zertifikat hat. Mit dem selbst ausgestellten, das die meisten Dienste mitbringen, schlägt die Verbindung sonst fehl.')}</strong></span><input data-field="verify_tls" type="checkbox" ${checked?'checked':''}></label>`;}
    if(field.secret){const has=existing?.has_secrets?.[k];return `<div class="field-row">${label(field.label)}<input data-field="${attr(k)}" type="password" autocomplete="new-password" placeholder="${has?'Gespeichert, leer lassen zum Behalten':''}"></div>`;}
    return `<div class="field-row">${label(field.label)}<input data-field="${attr(k)}" value="${attr(existing?.config?.[k]??field.default??'')}"></div>`;
  }
  function integrationWidgetOptionHtml(option,existing){if(option.type==='heading')return `<div class="integration-option-heading">${esc(option.label||'')}</div>`;const cfg=existing?.config||{},value=Object.prototype.hasOwnProperty.call(cfg,option.key)?cfg[option.key]:option.default;if(option.type==='boolean')return `<label class="setting-line compact"><span class="setting-copy"><strong>${esc(option.label)}${fieldHelp(option)}</strong></span><input data-widget-option="${attr(option.key)}" type="checkbox" ${value!==false?'checked':''}></label>`;if(option.type==='interface-select'||option.type==='gateway-select'){const help=option.type==='interface-select'?'Die Liste kommt aus OPNsense und steht nach dem ersten Speichern bereit. „Automatisch“ nimmt das WAN.':'Die Liste kommt aus OPNsense und steht nach dem ersten Speichern bereit. „Automatisch“ nimmt das Standard-Gateway.';return `<div class="field-row"><label>${esc(option.label)}${info(help)}</label><select data-widget-option="${attr(option.key)}"><option value="${attr(value||'auto')}">${esc(String(value||'auto'))}</option></select></div>`;}if(option.type==='select')return `<div class="field-row"><label>${esc(option.label)}${fieldHelp(option)}</label><select data-widget-option="${attr(option.key)}">${(option.options||[]).map(o=>{const ov=typeof o==='object'?o.value:o,ol=typeof o==='object'?(o.label??o.value):o;return `<option value="${attr(ov)}" ${String(value)===String(ov)?'selected':''}>${esc(ol)}</option>`}).join('')}</select></div>`;if(option.type==='number')return `<div class="field-row"><label>${esc(option.label)}${fieldHelp(option)}</label><input data-widget-option="${attr(option.key)}" type="number" min="${attr(option.min??'')}" max="${attr(option.max??'')}" step="${attr(option.step??1)}" value="${attr(value??'')}"></div>`;return `<div class="field-row"><label>${esc(option.label)}${fieldHelp(option)}</label><input data-widget-option="${attr(option.key)}" value="${attr(value??'')}"></div>`;}

  async function uploadAddonPackage(file){
    const url=new URL(apiUrl,window.location.href);url.searchParams.set('route','addons/upload');
    const form=new FormData();form.append('package',file);
    const response=await fetch(url,{method:'POST',headers:{'X-PenguLab-CSRF':state.csrf},cache:'no-store',body:form});
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.ok)throw new Error(data.error||`HTTP ${response.status}`);
    return data;
  }

  function renderHub() {
    const addons=state.boot.addons||[];
    const upload=`<section class="section-card addon-upload-card"><div><div class="eyebrow">ADMIN</div><h3>Integration hochladen</h3><p>Installiere ein PenguHub-Paket als ZIP. Hochgeladene Pakete liegen persistent unter <code>/data/addons</code> und bleiben bei PenguLab-Updates erhalten.</p><div class="addon-upload-warning">Ein Integrationspaket kann serverseitigen PHP-Code enthalten. Lade nur Pakete hoch, deren Quelle du vertraust.</div></div><div class="addon-upload-actions"><input id="addonUploadFile" type="file" accept=".zip,application/zip" hidden><label class="btn" for="addonUploadFile">ZIP auswählen</label><span id="addonUploadName" class="addon-upload-name">Keine Datei gewählt</span><button class="btn primary" id="addonUploadBtn" disabled>Hochladen & installieren</button></div></section>`;
    appRoot.innerHTML=pageHead('Erweiterungen','PenguHub','Funktionen werden als klar getrennte Pakete installiert. Der PenguLab-Core bleibt klein und stabil.')+
      `<section class="section-card hub-hero"><div class="hub-hero-icon">P</div><div><h2>Baue dir genau dein PenguLab</h2><p>IP Management, DNS-Monitoring, Firewall-Status, RSS und API-Anbindungen sind Erweiterungen – nicht fest im Dashboard verdrahtet.</p></div></section>`+upload+
      `<div class="hub-grid">${addons.map(a=>`<article class="section-card hub-card"><div class="hub-head"><div class="package-icon" data-letter="${attr(initials(a.name))}"></div><div><div class="hub-name">${esc(a.name)}</div><div class="hub-meta">${esc(a.category||'Addon')} · v${esc(a.version)}</div></div><div class="hub-badges">${a.uploaded?'<span class="badge custom">Hochgeladen</span>':''}${a.enabled?'<span class="badge installed">Installiert</span>':'<span class="badge">Verfügbar</span>'}</div></div><div class="hub-description">${esc(a.description||'')}</div><div class="hub-permissions">${(a.permissions||[]).map(p=>esc(p)).join(' · ')}</div><div class="hub-actions">${a.enabled?(['ipmanager','penguops'].includes(a.id)?`<a class="btn small soft" href="?addon=${attr(a.id)}">Öffnen</a>`:'')+`<button class="btn small" data-uninstall-addon="${attr(a.id)}">Deaktivieren</button>`:`<button class="btn small primary" data-install-addon="${attr(a.id)}">Installieren</button>`}${a.uploaded?`<button class="btn small danger" data-delete-uploaded="${attr(a.id)}">Paket löschen</button>`:''}</div></article>`).join('')}</div>`;
    const file=$('#addonUploadFile'),button=$('#addonUploadBtn'),name=$('#addonUploadName');
    if(file&&button){file.onchange=()=>{const f=file.files?.[0];name.textContent=f?`${f.name} · ${Math.max(1,Math.round(f.size/1024))} KB`:'Keine Datei gewählt';button.disabled=!f;};button.onclick=async()=>{const f=file.files?.[0];if(!f)return;button.disabled=true;button.textContent='Prüfe & installiere…';try{await uploadAddonPackage(f);toast('PenguHub-Paket installiert.');location.reload();}catch(e){button.disabled=false;button.textContent='Hochladen & installieren';toast(e.message,'error')}};}
    $$('[data-install-addon]').forEach(b=>b.onclick=async()=>{b.disabled=true;b.textContent='Installiere…';try{await api('addons/install',{body:{id:b.dataset.installAddon}});toast('Paket installiert.');location.reload();}catch(e){b.disabled=false;toast(e.message,'error')}});
    $$('[data-uninstall-addon]').forEach(b=>b.onclick=async()=>{if(!confirm(t('Paket deaktivieren? Daten bleiben erhalten.')))return;try{await api('addons/uninstall',{body:{id:b.dataset.uninstallAddon}});toast('Paket deaktiviert.');location.reload();}catch(e){toast(e.message,'error')}});
    $$('[data-delete-uploaded]').forEach(b=>b.onclick=async()=>{if(!confirm(t('Hochgeladenes Paket wirklich löschen? Zugehörige Integrationen werden deaktiviert.')))return;try{await api('addons/delete-uploaded',{body:{id:b.dataset.deleteUploaded}});toast('Paket gelöscht.');location.reload();}catch(e){toast(e.message,'error')}});
  }

  function renderSettings() {
    const s=state.boot.settings||{},user=state.boot.user||{},admin=isAdmin();
    const account=`<section class="section-card settings-card"><h3>Benutzerkonto</h3><p>Angemeldet als <strong>${esc(user.username||'')}</strong> · ${admin?'Administrator':'Benutzer'}</p>${state.boot.defaultPassword?'<div class="security-warning"><strong>Standardpasswort aktiv</strong><span>Bitte <code>admin</code> jetzt durch ein eigenes Passwort ersetzen.</span></div>':''}<div class="field-row"><label>Aktuelles Passwort</label><input id="currentPassword" type="password" autocomplete="current-password"></div><div class="field-row"><label>Neues Passwort${info('Mindestens 8 Zeichen. Andere Geräte müssen sich danach neu anmelden.')}</label><input id="newPassword" type="password" autocomplete="new-password" minlength="8"></div><div class="settings-actions"><button class="btn primary" id="changePassword">Passwort ändern</button><a class="btn" href="?logout=1" onclick="return confirm(PenguI18n.t('Möchtest du dich wirklich abmelden?'))">Abmelden</a></div></section>`;
    const instance=admin?`<h4>Sprache</h4><div class="segmented"><button data-language-value="de" class="${s.language!=='en'?'active':''}">Deutsch</button><button data-language-value="en" class="${s.language==='en'?'active':''}">English</button></div><div class="field-row" style="margin-top:18px"><label>Dashboard-Titel${info('Die große Überschrift über dem Dashboard.','Mein Homelab')}</label><input id="dashboardTitle" value="${attr(s.dashboard_title||'My Homelab')}"></div><button class="btn primary" id="saveGeneral">Speichern</button>`:'';
    const appearance=`<section class="section-card settings-card"><h3>Darstellung</h3><p>${admin?'Die Schriftgröße gilt für dein Benutzerkonto, Sprache und Titel für alle.':'Die Schriftgröße gilt für dein Benutzerkonto.'}</p><h4>Schriftgröße</h4><div id="fontSetting"></div>${instance}</section>`;
    const backup=admin?`<section class="section-card settings-card"><h3>Backup & Migration</h3><p>JSON-Export enthält Apps, Layout und Konfiguration, aber keine Passwörter, Benutzer-Hashes oder Integration-Secrets. Für ein vollständiges Backup das gesamte <code>data/</code>-Verzeichnis sichern.</p><div class="settings-actions"><button class="btn" id="exportBtn">JSON exportieren</button><label class="btn" for="importFile">JSON importieren</label><input id="importFile" type="file" accept="application/json" hidden></div><div class="setting-line" style="margin-top:15px"><span class="setting-copy"><strong>Datenbank</strong><p>SQLite · /data/pengulab.sqlite</p></span><span class="badge installed">Aktiv</span></div><div class="setting-line"><span class="setting-copy"><strong>Angemeldet bleiben</strong><p>90 Tage · HttpOnly Cookie · serverseitig gehashter Token</p></span><span class="badge installed">Aktiv</span></div></section>`:'';
    const users=admin?usersSettingsHtml():'';
    appRoot.innerHTML=pageHead('System','Einstellungen',admin?'Benutzer, Aussehen, Sicherheit und Backups.':'Konto und persönliche Einstellungen.')+`<div class="settings-grid">${account}${appearance}<section class="section-card settings-card appearance-card" id="lookCard"></section>${users}${installCard()}${backup}</div>`;
    window.PenguAppearance.mount($('#lookCard'),{admin,toast,csrf:()=>state.csrf});bindInstallCard();
    if(state.detail==='look')requestAnimationFrame(()=>$('#lookCard').scrollIntoView({block:'start'}));
    $('#changePassword')?.addEventListener('click',async()=>{try{await api('users/password',{body:{current:$('#currentPassword').value,password:$('#newPassword').value}});$('#currentPassword').value='';$('#newPassword').value='';state.boot.defaultPassword=false;toast('Passwort geändert.');renderSettings();}catch(e){toast(e.message,'error')}});
    if(window.PenguFont)$('#fontSetting')?.append(window.PenguFont.accountControl());
    $$('[data-language-value]').forEach(b=>b.onclick=async()=>{if(b.classList.contains('active'))return;try{await api('settings/save',{body:{language:b.dataset.languageValue}});location.reload();}catch(e){toast(e.message,'error')}});
    if($('#saveGeneral'))$('#saveGeneral').onclick=async()=>{try{const d=await api('settings/save',{body:{dashboard_title:$('#dashboardTitle').value}});state.boot.settings=d.settings;toast('Gespeichert.');}catch(e){toast(e.message,'error')}};
    $('#exportBtn')?.addEventListener('click',async()=>{try{const d=await api('export');const blob=new Blob([JSON.stringify(d.data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`pengulab-export-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(url);}catch(e){toast(e.message,'error')}});
    if($('#importFile'))$('#importFile').onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{const data=JSON.parse(await file.text());await api('import',{body:{data}});await refreshBoot();toast('Import abgeschlossen.');}catch(err){toast(err.message,'error')}};
    $$('[data-edit-user]').forEach(b=>b.onclick=()=>openUserModal((state.boot.users||[]).find(u=>u.id===b.dataset.editUser)));
    $('#addUser')?.addEventListener('click',()=>openUserModal());
  }

  /* ---- PenguLab as an app on the phone ---- */
  function installCard(){
    const i=window.PenguInstall;if(i.installed)return '';
    const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)||navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1;
    return `<section class="section-card settings-card" id="installCard"><h3>Als App installieren</h3><p>PenguLab bekommt ein eigenes Symbol und öffnet sich ohne Adressleiste.</p><button class="btn primary" type="button" id="installApp" ${i.ready?'':'hidden'}>Installieren</button><div id="installHow" ${i.ready?'hidden':''}>${ios?'<p>In Safari auf „Teilen“ tippen, dann „Zum Home-Bildschirm“.</p>':window.isSecureContext?'<p>Im Menü des Browsers „App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.</p>':'<p>Android und Desktop-Browser erlauben das nur über HTTPS. Rufe PenguLab über deinen Reverse Proxy mit gültigem Zertifikat auf. Auf iPhone und iPad klappt es auch ohne.</p>'}</div></section>`;
  }
  function bindInstallCard(){$('#installApp')?.addEventListener('click',async()=>{if(await window.PenguInstall.run())$('#installCard')?.remove();});}
  window.addEventListener('pengulab:installable',()=>{const b=$('#installApp');if(b){b.hidden=false;$('#installHow').hidden=true;}});

  function usersSettingsHtml(){const users=state.boot.users||[];return `<section class="section-card settings-card settings-users"><div class="settings-card-head"><div><h3>Benutzer</h3><p>Freigaben gelten pro Integration. Dashboard-Apps sind für alle Benutzer sichtbar.</p></div><button class="btn small primary" id="addUser">+ Benutzer</button></div><div class="user-list">${users.map(u=>`<button class="user-row" data-edit-user="${attr(u.id)}"><span class="user-avatar">${esc((u.username||'?')[0].toUpperCase())}</span><span><strong>${esc(u.username)}</strong><small>${u.role==='admin'?'Administrator':`${(u.permissions?.integrations||[]).length} Integration(en)${u.permissions?.ipmanager?' · IP Manager':''}`}</small></span><span class="badge ${u.role==='admin'?'installed':''}">${esc(u.role)}</span></button>`).join('')}</div></section>`;}

  function openUserModal(existing=null){const integrations=state.boot.integrations||[],perms=existing?.permissions||{ipmanager:false,integrations:[]};showModal(existing?'Benutzer bearbeiten':'Benutzer anlegen','Administratoren haben immer Vollzugriff. Normale Benutzer erhalten nur die ausgewählten Integrationen und optional den IP Manager.',`<div class="field-row"><label>Benutzername${info('Zum Anmelden. Buchstaben, Zahlen, Punkt, Binde- und Unterstrich.')}</label><input id="userName" value="${attr(existing?.username||'')}" autocomplete="off"></div><div class="field-row"><label>${existing?'Neues Passwort':'Passwort'}${info(existing?'Mindestens 8 Zeichen. Leer lassen, damit das bisherige bleibt.':'Mindestens 8 Zeichen.')}</label><input id="userPassword" type="password" autocomplete="new-password"></div><div class="field-row"><label>Rolle${info('Administratoren dürfen alles einrichten und ändern. Benutzer sehen das Dashboard und nur die Dienste, die du unten freigibst.')}</label><select id="userRole"><option value="user" ${existing?.role!=='admin'?'selected':''}>Benutzer</option><option value="admin" ${existing?.role==='admin'?'selected':''}>Administrator</option></select></div><div class="modal-section-title">Freigaben für Benutzer</div><label class="setting-line compact"><span class="setting-copy"><strong>IP Manager</strong></span><input id="userIpm" type="checkbox" ${perms.ipmanager?'checked':''}></label><div class="permission-list">${integrations.map(i=>`<label class="setting-line compact"><span class="setting-copy"><strong>${esc(i.name)}</strong><p>${esc(i.type)}</p></span><input data-user-integration="${attr(i.id)}" type="checkbox" ${(perms.integrations||[]).includes(i.id)?'checked':''}></label>`).join('')||'<p class="field-help">Noch keine Integrationen vorhanden.</p>'}</div>`,`<button class="btn" data-close-modal>Abbrechen</button>${existing&&existing.id!==state.boot.user.id?'<button class="btn danger" id="deleteUser">Löschen</button>':''}<button class="btn primary" id="saveUser">Speichern</button>`,modal=>{const syncRole=()=>{const admin=$('#userRole',modal).value==='admin';$('#userIpm',modal).disabled=admin;$$('[data-user-integration]',modal).forEach(e=>e.disabled=admin)};$('#userRole',modal).onchange=syncRole;syncRole();$('#saveUser',modal).onclick=async()=>{const payload={id:existing?.id,username:$('#userName',modal).value,password:$('#userPassword',modal).value,role:$('#userRole',modal).value,permissions:{ipmanager:$('#userIpm',modal).checked,integrations:$$('[data-user-integration]',modal).filter(e=>e.checked).map(e=>e.dataset.userIntegration)}};try{const d=await api('users/save',{body:payload});state.boot.users=d.users;closeModal();renderSettings();toast('Benutzer gespeichert.');}catch(e){toast(e.message,'error')}};$('#deleteUser',modal)?.addEventListener('click',async()=>{if(!confirm(t(`Benutzer „${existing.username}“ löschen?`)))return;try{const d=await api('users/delete',{body:{id:existing.id}});state.boot.users=d.users;closeModal();renderSettings();toast('Benutzer gelöscht.');}catch(e){toast(e.message,'error')}})});}

  function showModal(title, subtitle, bodyHtml, footerHtml = '', onMount = null) {
    closeModal(); const wrap=document.createElement('div');wrap.className='modal-backdrop';wrap.id='modalBackdrop';wrap.innerHTML=`<div class="modal" role="dialog" aria-modal="true"><div class="modal-head"><div><h2>${esc(title)}</h2><p>${esc(subtitle||'')}</p></div><button class="modal-close" data-close-modal aria-label="Schließen">×</button></div><div class="modal-body">${bodyHtml}</div>${footerHtml?`<div class="modal-footer">${footerHtml}</div>`:''}</div>`;document.body.appendChild(wrap);wrap.addEventListener('mousedown',e=>{if(e.target===wrap)closeModal()});$$('[data-close-modal]',wrap).forEach(b=>b.addEventListener('click',closeModal));onMount?.(wrap);setTimeout(()=>(wrap.querySelector('.modal-body :is(input,select,textarea):not([type=hidden])')||wrap.querySelector('.modal-body button:not(.info-btn),.modal-footer .primary,button'))?.focus(),20);
  }
  function closeModal(){document.getElementById('modalBackdrop')?.remove();}

  // The sidebar, the window and the full screen view all change the width of the page.
  let widthSeen=0;
  new ResizeObserver(()=>{const w=appRoot.clientWidth;if(w===widthSeen||state.view!=='dashboard')return;widthSeen=w;requestAnimationFrame(()=>{applyScale();scheduleFit();});}).observe(appRoot);

  const tiles = window.PenguTiles({$, $$, esc, attr, t, info, api, state, isAdmin, showModal, closeModal, toast, fmt, fmtWhen, fmtTime, LOCALE, pageWidgets, widgetTitle, paintAppStatus, scheduleFit, isRemote, isPhone: isPhoneEditor, integrationOption, historyBucket, sparkline, createWidget, takeWidgets, renderDashboard, openIntegrationModal,
    showWidget: id => { const el = $(`.widget[data-widget-id="${CSS.escape(id)}"]`); el?.scrollIntoView({block: 'center'}); el?.focus({preventScroll: true}); }});

  function setupGlobalSearch() {
    $('#globalSearchButton')?.addEventListener('click',openGlobalSearch);
    document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openGlobalSearch()}if(e.key==='Escape'){$('#searchOverlay')?.remove();closeModal();}});
  }

  function openGlobalSearch(){if($('#searchOverlay'))return;const overlay=document.createElement('div');overlay.id='searchOverlay';overlay.className='search-overlay';overlay.innerHTML=`<div class="command"><div class="command-input"><span>⌕</span><input id="commandSearch" placeholder="App, IP, Hostname, Integration…" autocomplete="off"><kbd>ESC</kbd></div><div class="command-results" id="commandResults"><div class="command-empty">Tippe zum Suchen…</div></div></div>`;document.body.appendChild(overlay);overlay.addEventListener('mousedown',e=>{if(e.target===overlay)overlay.remove()});const input=$('#commandSearch',overlay),results=$('#commandResults',overlay);let timer;input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(async()=>{const q=input.value.trim();if(!q){results.innerHTML='<div class="command-empty">Tippe zum Suchen…</div>';return;}try{const d=await api('search',{params:{q}});results.innerHTML=d.items.length?d.items.map(item=>`<button class="command-item" data-search-type="${attr(item.type)}" data-search-id="${attr(item.id||'')}" data-search-url="${attr(item.url||'')}" data-search-addon="${attr(item.addon||'')}"><span class="command-kind">${esc((item.type||'?').slice(0,2))}</span><span class="command-copy"><span class="command-title">${esc(item.title)}</span><span class="command-subtitle">${esc(item.subtitle||'')}</span></span></button>`).join(''):'<div class="command-empty">Nichts gefunden.</div>';$$('.command-item',results).forEach(b=>b.onclick=()=>activateSearchResult(b));}catch(e){results.innerHTML=`<div class="command-empty">${esc(e.message)}</div>`}},160)});input.focus();}
  function activateSearchResult(btn){const type=btn.dataset.searchType,url=btn.dataset.searchUrl;if(type==='app'&&url){window.open(url,'_blank','noopener');return;}$('#searchOverlay')?.remove();if(btn.dataset.searchAddon==='ipmanager'||['network','device'].includes(type)){location.href='?addon=ipmanager';return;}if(type==='integration'){location.hash='integrations';return;}location.hash='dashboard';}

  document.addEventListener('visibilitychange',refreshDueWidgets);
  window.addEventListener('online',refreshDueWidgets);
  window.addEventListener('pengulab:fontscale',scheduleFit);
  window.addEventListener('pengulab:theme-error',()=>toast('Das Theme konnte nicht gespeichert werden.','error'));
  window.addEventListener('hashchange',()=>{if(state.editMode)discardLayoutEdit({renderAfter:false});setViewFromHash();render();$('#sidebar')?.classList.remove('open')});
  boot();
})();
