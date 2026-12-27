/* Settings › Themes: gallery, background picture and the own theme. Every change shows at once. */
(() => {
  'use strict';
  const T = window.PenguTheme, t = window.PenguI18n?.t || (s => s), info = (a, b) => window.PenguHelp.button(a, b);
  const COLORS = [['bg', 'Hintergrund', 'Die Fläche hinter den Kacheln.'], ['surface', 'Kacheln', 'Kacheln, Dialoge und Eingabefelder. Ist diese Farbe dunkel, richtet sich der Rest nach einem dunklen Theme.'], ['text', 'Schrift', 'Nebentexte und Rahmen leiten sich daraus ab.'], ['primary', 'Akzent', 'Knöpfe, Links, Diagramme und die aktive Seite.']];
  const range = (key, label, min, max, unit, help) => `<label class="look-range"><span>${label}${info(help)}</span><output></output><input type="range" data-bg="${key}" data-unit="${unit}" min="${min}" max="${max}"></label>`;
  /** Large photos are scaled down in the browser; that also removes location data from them. */
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp|avif|gif|bmp)$/.test(file.type)) throw Error('Bitte ein Bild als JPG, PNG oder WebP wählen.');
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { throw Error('Dieses Bild lässt sich nicht öffnen.'); }
    const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const [type, quality] of [['image/webp', .86], ['image/jpeg', .86], ['image/jpeg', .7]]) {
      const blob = await new Promise(done => canvas.toBlob(done, type, quality));
      if (blob && blob.size < 6e6 && blob.type === type) return blob;
    }
    throw Error('Das Bild ist zu groß (höchstens 6 MB).');
  }

  function mount(root, {admin, toast, csrf}) {
    root.innerHTML = `<h3>Themes</h3><p>Gelten für dein Benutzerkonto auf allen Geräten.</p><div data-gallery></div>
      <div class="look-grid"><div><h4>Hintergrundbild ${info('Liegt hinter jedem Theme. Große Fotos werden vor dem Hochladen verkleinert. Nur du siehst dein Bild.')}</h4>
        <div class="look-drop" data-drop tabindex="0" role="button" aria-label="Hintergrundbild wählen"><span></span></div><input type="file" accept="image/*" data-file hidden></div>
      <div data-bg-controls><h4>Bild anpassen</h4>${range('brightness', 'Helligkeit', 10, 150, ' %', 'Dunkler macht Text auf dem Bild besser lesbar. 100 % ist das Original.')}${range('blur', 'Unschärfe', 0, 40, ' px', 'Nimmt dem Bild die Unruhe hinter den Kacheln.')}${range('cards', 'Deckkraft der Kacheln', 30, 100, ' %', 'Je kleiner, desto mehr scheint das Bild durch.')}
        <div class="field-row"><label>Ausfüllen</label><select data-fit><option value="cover">Ganze Fläche füllen</option><option value="contain">Ganzes Bild zeigen</option><option value="tile">Kacheln</option></select></div><button type="button" class="btn small danger" data-remove>Bild entfernen</button></div></div>
      <h4>Eigenes Theme ${info('Nimm ein fertiges Theme als Ausgangspunkt und ändere die Farben. Zwischentöne wie Rahmen und Nebentexte rechnet PenguLab selbst aus.')}</h4>
      <div class="look-grid"><div><div class="field-row"><label>Farben übernehmen von</label><select data-base><option value="">Bitte wählen</option>${T.list.filter(x => x.id !== 'system').map(x => `<option value="${x.id}" data-no-i18n>${t(x.name)}</option>`).join('')}</select></div>
        <div class="look-colors">${COLORS.map(([k, l, h]) => `<div class="look-color"><div><label for="look-${k}">${l}</label>${info(h)}</div><span><input type="color" data-color="${k}" id="look-${k}"><input type="text" data-hex="${k}" maxlength="7" spellcheck="false" aria-label="${l} als Hex-Wert" data-no-i18n></span></div>`).join('')}</div><p class="look-warning" data-warning role="status" hidden></p></div>
      <div><label class="look-range"><span>Ecken</span><output></output><input type="range" data-radius min="0" max="30"></label>
        <div class="field-row"><label>Schriftart</label><select data-font><option value="standard">Standard</option><option value="mono">Schreibmaschine (Terminal)</option><option value="rund">Rund</option><option value="serif">Serifen</option></select></div>
        <div class="field-row"><label>Effekt${info('Bewegung zeigt nur der Zeichenregen. Er pausiert, wenn niemand hinsieht oder das Gerät reduzierte Bewegung verlangt.')}</label><select data-effect><option value="">Ohne</option><option value="scanlines">Bildzeilen</option><option value="grid">Raster</option><option value="stars">Sterne</option><option value="horizon">Horizont</option><option value="rain">Zeichenregen</option></select></div></div></div>
      <div class="settings-actions" data-actions></div>`;
    const $ = s => root.querySelector(s), $$ = s => [...root.querySelectorAll(s)];
    const gallery = window.PenguLook.tiles(() => sync(false)); $('[data-gallery]').append(gallery.el);
    const actions = $('[data-actions]'), effects = window.PenguLook.effectsSwitch(); effects.className = 'look-effects'; actions.append(effects);
    if (admin) { actions.insertAdjacentHTML('beforeend', `<button type="button" class="btn" data-share>Als Vorgabe für alle</button>${info('Gilt für Benutzer, die selbst noch kein Theme gewählt haben, samt Hintergrundbild.')}`); }
    const own = change => { T.set({theme: 'eigenes', custom: change}); sync(true); };
    function sync(redraw = true) {
      const {custom, background} = T.look, c = T.own(custom);
      if (redraw) gallery.draw();
      for (const [k] of COLORS) { $(`[data-color=${k}]`).value = c[k]; if (document.activeElement !== $(`[data-hex=${k}]`)) $(`[data-hex=${k}]`).value = c[k]; }
      $('[data-radius]').value = c.radius; $('[data-radius]').previousElementSibling.textContent = c.radius ? c.radius + ' px' : t('eckig');
      $('[data-font]').value = c.font; $('[data-effect]').value = c.effect;
      for (const i of $$('[data-bg]')) { i.value = background[i.dataset.bg]; i.previousElementSibling.textContent = background[i.dataset.bg] + i.dataset.unit; }
      $('[data-fit]').value = background.fit; $('[data-bg-controls]').hidden = !background.file;
      const drop = $('[data-drop]'); drop.classList.toggle('filled', !!background.file); drop.style.backgroundImage = background.file ? `url("api.php?route=background&v=${encodeURIComponent(background.file)}")` : '';
      drop.firstElementChild.textContent = background.file ? 'Anderes Bild wählen' : 'Bild hierher ziehen oder klicken';
      const text = T.contrast(c.text, c.surface), accent = T.contrast(c.primary, c.surface), warn = $('[data-warning]');
      warn.hidden = T.look.theme !== 'eigenes' || text >= 4.5 && accent >= 3;
      warn.textContent = text < 4.5 ? `Schrift und Kacheln liegen zu nah beieinander, das ist schwer lesbar (Kontrast ${text.toFixed(1)}, gut ist ab 4,5).` : `Der Akzent hebt sich kaum von den Kacheln ab (Kontrast ${accent.toFixed(1)}, gut ist ab 3).`;
    }
    $$('[data-color]').forEach(i => i.oninput = () => own({[i.dataset.color]: i.value}));
    $$('[data-hex]').forEach(i => i.oninput = () => { const v = i.value.trim().replace(/^#?/, '#').replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3'); if (/^#[0-9a-f]{6}$/i.test(v)) own({[i.dataset.hex]: v.toLowerCase()}); });
    $('[data-radius]').oninput = e => own({radius: Number(e.target.value)}); $('[data-font]').onchange = e => own({font: e.target.value}); $('[data-effect]').onchange = e => own({effect: e.target.value});
    $('[data-base]').onchange = e => { const b = T.list.find(x => x.id === e.target.value); if (b) own({bg: b.bg, surface: b.surface, text: b.text, primary: b.primary, radius: b.radius ?? 22, font: b.font || 'standard', effect: b.effect || ''}); e.target.value = ''; };
    $$('[data-bg]').forEach(i => i.oninput = () => { T.set({background: {[i.dataset.bg]: Number(i.value)}}); i.previousElementSibling.textContent = i.value + i.dataset.unit; });
    $('[data-fit]').onchange = e => T.set({background: {fit: e.target.value}});
    const send = async body => { const r = await fetch('api.php?route=look/background', {method: 'POST', headers: {'X-PenguLab-CSRF': csrf()}, body}); const d = await r.json().catch(() => ({})); if (!r.ok || !d.ok) throw Error(d.error || 'Das Bild konnte nicht gespeichert werden.'); return d.look; };
    const upload = async file => {
      if (!file) return; const drop = $('[data-drop]'); drop.firstElementChild.textContent = 'Lädt hoch …';
      try {
        await T.save(); const first = !T.look.background.file, form = new FormData(), blob = await shrink(file); form.append('image', blob, 'bild'); T.replace(await send(form));
        // A sensible start: dimmed behind dark themes, untouched behind light ones.
        if (first) T.set({background: {brightness: T.isDark() ? 65 : 105, blur: 6, cards: 82}});
      } catch (e) { toast(e.message, 'error'); }
      sync();
    };
    const drop = $('[data-drop]'), file = $('[data-file]');
    drop.onclick = () => file.click(); drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); } }; file.onchange = () => { upload(file.files[0]); file.value = ''; };
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over'); drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files[0]); };
    $('[data-remove]').onclick = async () => { try { await T.save(); T.replace(await send(new FormData())); sync(); } catch (e) { toast(e.message, 'error'); } };
    $('[data-share]')?.addEventListener('click', async e => { e.target.disabled = true; try { await T.save(); const r = await fetch('api.php?route=look/share', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-PenguLab-CSRF': csrf()}, body: '{}'}); if (!r.ok) throw Error('Das hat nicht geklappt.'); toast('Gilt jetzt als Vorgabe für alle.'); } catch (x) { toast(x.message, 'error'); } finally { e.target.disabled = false; } });
    sync(false);
  }
  window.PenguAppearance = {mount};
})();
