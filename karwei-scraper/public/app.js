(() => {
  const $ = (id) => document.getElementById(id);
  const euro = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });
  const dateFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const dayFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const PAGE = 60;
  let products = [];
  let imports = [];
  let shown = PAGE;

  /* ---------- prefs (per browser, mag mislukken) ---------- */
  const prefs = (() => {
    try { return JSON.parse(localStorage.getItem('karwei-scraper-prefs')) || {}; } catch { return {}; }
  })();
  const savePrefs = () => {
    try { localStorage.setItem('karwei-scraper-prefs', JSON.stringify(prefs)); } catch {}
  };

  /* ---------- bookmarklet ---------- */
  async function setupBookmarklet() {
    const src = await fetch('/bookmarklet.src.js').then((r) => r.text());
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace('__BASE__', location.origin);
    const link = $('bookmarklet');
    link.href = 'javascript:' + encodeURIComponent(code.trim());
    link.addEventListener('click', (e) => {
      e.preventDefault();
      alert('Sleep deze knop naar je bladwijzerbalk en klik er daarna op terwijl je op karwei.nl bent.');
    });
  }

  /* ---------- helpers ---------- */
  const priceChange = (p) => {
    const h = (p.history || []).filter((x) => typeof x.price === 'number');
    if (h.length < 2) return 0;
    return Math.round((h[h.length - 1].price - h[0].price) * 100) / 100;
  };
  const effectiveDiscount = (p) => {
    if (p.discountPct) return p.discountPct;
    if (p.oldPrice && p.price && p.oldPrice > p.price) return Math.round((1 - p.price / p.oldPrice) * 100);
    if (p.clubPrice && p.price && p.clubPrice < p.price) return Math.round((1 - p.clubPrice / p.price) * 100);
    return 0;
  };
  const isPromo = (p) => !!(p.promo || p.discountPct || (p.oldPrice && p.oldPrice > p.price) || (p.clubPrice && p.clubPrice < p.price));
  const stars = (r) => {
    const full = Math.round(r);
    return '★★★★★'.slice(0, full) + '☆☆☆☆☆'.slice(0, 5 - full);
  };

  /* ---------- filters ---------- */
  function fillSelect(sel, values, label) {
    const current = sel.value;
    sel.innerHTML = `<option value="">${label}</option>` +
      values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
    sel.value = values.includes(current) ? current : '';
  }

  function refreshFilters() {
    const cats = [...new Set(products.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'nl'));
    const brands = [...new Set(products.map((p) => p.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'nl'));
    fillSelect($('category'), cats, 'Alle categorieën');
    fillSelect($('brand'), brands, 'Alle merken');
    $('brand').hidden = brands.length === 0;
  }

  function filtered() {
    const q = $('q').value.trim().toLowerCase();
    const cat = $('category').value;
    const brand = $('brand').value;
    const onlyPromo = $('only-promo').checked;
    const onlyChanged = $('only-changed').checked;
    const list = products.filter((p) => {
      if (cat && p.category !== cat) return false;
      if (brand && p.brand !== brand) return false;
      if (onlyPromo && !isPromo(p)) return false;
      if (onlyChanged && priceChange(p) === 0) return false;
      if (q && ![p.name, p.brand, p.ean, p.id].some((v) => v && String(v).toLowerCase().includes(q))) return false;
      return true;
    });
    const priceOf = (p) => (typeof p.price === 'number' ? p.price : null);
    const sorters = {
      recent: (a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''),
      'price-asc': (a, b) => (priceOf(a) ?? Infinity) - (priceOf(b) ?? Infinity),
      'price-desc': (a, b) => (priceOf(b) ?? -Infinity) - (priceOf(a) ?? -Infinity),
      discount: (a, b) => effectiveDiscount(b) - effectiveDiscount(a),
      change: (a, b) => priceChange(a) - priceChange(b),
      rating: (a, b) => (b.rating || 0) - (a.rating || 0) || (b.reviews || 0) - (a.reviews || 0),
      name: (a, b) => a.name.localeCompare(b.name, 'nl'),
    };
    return list.sort(sorters[$('sort').value] || sorters.recent);
  }

  /* ---------- render ---------- */
  function card(p) {
    const change = priceChange(p);
    const disc = effectiveDiscount(p);
    const badges = [];
    if (p.promo) badges.push(`<span class="badge promo">${esc(p.promo)}</span>`);
    else if (disc) badges.push(`<span class="badge promo">-${disc}%</span>`);
    if (change < 0) badges.push(`<span class="badge down">↓ ${euro.format(-change)}</span>`);
    if (change > 0) badges.push(`<span class="badge up">↑ ${euro.format(change)}</span>`);

    const meta = [p.brand, p.category && p.category.split('/').pop()].filter(Boolean)
      .map((m) => `<span>${esc(m)}</span>`).join('');
    const history = (p.history || []).slice().reverse()
      .map((h) => `<li>${dateFmt.format(new Date(h.t))}: ${h.price != null ? euro.format(h.price) : '–'}${h.clubPrice != null ? ` (club ${euro.format(h.clubPrice)})` : ''}</li>`).join('');

    return `
      <article class="card">
        <div class="media">
          ${p.image ? `<img src="${esc(p.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="noimg">Geen afbeelding</span>'}
          ${badges.length ? `<div class="badges">${badges.join('')}</div>` : ''}
        </div>
        <button class="remove" type="button" data-remove="${esc(p.id)}" title="Verwijderen" aria-label="Verwijder ${esc(p.name)}">✕</button>
        <div class="body">
          ${meta ? `<div class="meta">${meta}</div>` : ''}
          <h3><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)}</a></h3>
          ${p.rating ? `<div class="rating"><span class="stars" aria-hidden="true">${stars(p.rating)}</span><span>${p.rating.toFixed(1).replace('.', ',')}${p.reviews ? ` (${p.reviews})` : ''}</span></div>` : ''}
          <div class="price-row">
            ${p.price != null
              ? `<span class="price">${p.fromPrice ? '<span class="from">vanaf</span>' : ''}${euro.format(p.price)}</span>`
              : '<span class="muted">Prijs op aanvraag</span>'}
            ${p.oldPrice ? `<span class="old">${euro.format(p.oldPrice)}</span>` : ''}
          </div>
          ${p.clubPrice ? `<div class="club"><b>${euro.format(p.clubPrice)}</b> met Club Karwei</div>` : ''}
          ${p.actieTot && isPromo(p) ? `<div class="actie-tot">Actie t/m ${dayFmt.format(new Date(p.actieTot + 'T12:00:00'))}</div>` : ''}
          ${p.actieVerlopenOp ? `<div class="actie-tot verlopen">Actie verlopen (t/m ${dayFmt.format(new Date(p.verlopenActie?.actieTot + 'T12:00:00'))})</div>` : ''}
          ${p.history && p.history.length > 1 ? `<details><summary>Prijsgeschiedenis (${p.history.length})</summary><ul>${history}</ul></details>` : ''}
        </div>
      </article>`;
  }

  function render() {
    const list = filtered();
    const grid = $('grid');
    if (!products.length) {
      grid.innerHTML = '<div class="empty"><b>Nog geen producten</b>Gebruik de bookmarklet op een Karwei-pagina om producten te verzamelen.</div>';
    } else if (!list.length) {
      grid.innerHTML = '<div class="empty"><b>Geen resultaten</b>Pas je zoekterm of filters aan.</div>';
    } else {
      // Bij een volledige feed (tienduizenden producten) tonen we ze in porties.
      grid.innerHTML = list.slice(0, shown).map(card).join('');
    }
    const rest = list.length - Math.min(shown, list.length);
    $('more').hidden = rest <= 0;
    $('more').textContent = `Toon meer (${rest.toLocaleString('nl-NL')} resterend)`;

    const nl = (n) => n.toLocaleString('nl-NL');
    $('count').textContent = `${nl(list.length)} ${list.length === 1 ? 'product' : 'producten'}${list.length !== products.length ? ` van ${nl(products.length)}` : ''}`;
    const priced = list.filter((p) => typeof p.price === 'number');
    $('avg').textContent = priced.length ? `Gemiddelde prijs ${euro.format(priced.reduce((s, p) => s + p.price, 0) / priced.length)}` : '';

    $('k-total').textContent = nl(products.length);
    $('k-promo').textContent = nl(products.filter(isPromo).length);
    $('k-changed').textContent = nl(products.filter((p) => priceChange(p) !== 0).length);
    $('k-last').textContent = imports[0] ? dateFmt.format(new Date(imports[0].t)) : '–';

    $('imports').hidden = imports.length === 0;
    $('imports-body').innerHTML = imports.slice(0, 10).map((i) => `
      <tr>
        <td>${dateFmt.format(new Date(i.t))}</td>
        <td class="src">${i.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title || i.url)}</a>` : esc(i.title || '–')}</td>
        <td class="num">${i.received}</td><td class="num">${i.added}</td><td class="num">${i.priceChanges}</td>
      </tr>`).join('');
  }

  /* ---------- actiecontrole ---------- */
  function renderActies(v) {
    const box = $('acties');
    if (!v || !v.t) { box.hidden = true; return; }
    box.hidden = false;
    $('acties-sub').textContent = `Laatste controle: ${dateFmt.format(new Date(v.t))} · ${v.metActie} producten met een actie · elke maandag automatisch`;
    const delen = [];
    if (v.verlopen.length) {
      delen.push(`<p><b>${v.verlopen.length} actie(s) verlopen</b> en uit de prijzen gehaald:
        ${v.verlopen.slice(0, 6).map((x) => esc(x.naam)).join(', ')}${v.verlopen.length > 6 ? ' …' : ''}</p>`);
    }
    if (v.onzeker.length) {
      const links = v.paginas.length
        ? ` Open deze pagina's en klik op de bladwijzer <i>Karwei → Scraper</i> om ze bij te werken:</p>
          <ul class="acties-links">${v.paginas.map((p) => `<li><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url.replace('https://www.karwei.nl', ''))}</a> <span class="muted">(${p.aantal})</span></li>`).join('')}</ul>`
        : '</p>';
      delen.push(`<p><b>${v.onzeker.length} actie(s)</b> zijn al 7 dagen of langer niet opnieuw gecontroleerd.${links}
        ${v.zonderPagina ? `<p class="muted">${v.zonderPagina} daarvan hebben geen bekende Karwei-pagina (verzameld vóór deze functie of uit een feed). Zoek ze op karwei.nl op en klik op de bladwijzer, of verwijder ze.</p>` : ''}`);
    }
    if (!delen.length) delen.push('<p class="ok-line">Alle acties zijn actueel.</p>');
    $('acties-body').innerHTML = delen.join('');
    box.classList.toggle('let-op', v.verlopen.length > 0 || v.onzeker.length > 0);
  }

  $('acties-nu').addEventListener('click', async () => {
    $('acties-nu').disabled = true;
    try {
      const v = await fetch('/api/acties/controleer', { method: 'POST' }).then((r) => r.json());
      await load();
      renderActies(v);
    } finally {
      $('acties-nu').disabled = false;
    }
  });

  async function load() {
    const [data, acties] = await Promise.all([
      fetch('/api/products').then((r) => r.json()),
      fetch('/api/acties').then((r) => r.json()).catch(() => null),
    ]);
    products = data.products || [];
    imports = data.imports || [];
    refreshFilters();
    if (prefs.installHidden === undefined) $('install').hidden = products.length > 0;
    render();
    renderActies(acties);
  }

  /* ---------- events ---------- */
  let searchTimer;
  ['q', 'category', 'brand', 'sort', 'only-promo', 'only-changed'].forEach((id) =>
    $(id).addEventListener(id === 'q' ? 'input' : 'change', () => {
      if (id === 'sort') { prefs.sort = $('sort').value; savePrefs(); }
      shown = PAGE;
      clearTimeout(searchTimer);
      // Zoeken door tienduizenden producten: even wachten tot er niet meer getypt wordt.
      if (id === 'q' && products.length > 5000) searchTimer = setTimeout(render, 200);
      else render();
    }),
  );
  $('more').addEventListener('click', () => { shown += PAGE * 2; render(); });
  if (prefs.sort) $('sort').value = prefs.sort;
  if (prefs.installHidden !== undefined) $('install').hidden = prefs.installHidden;

  $('toggle-install').addEventListener('click', () => {
    $('install').hidden = !$('install').hidden;
    prefs.installHidden = $('install').hidden;
    savePrefs();
  });

  $('clear').addEventListener('click', async () => {
    if (!confirm('Alle opgeslagen producten en imports verwijderen? Dit kan niet ongedaan worden gemaakt.')) return;
    await fetch('/api/products', { method: 'DELETE' });
    load();
  });

  $('grid').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    await fetch('/api/products/' + encodeURIComponent(btn.dataset.remove), { method: 'DELETE' });
    products = products.filter((p) => p.id !== btn.dataset.remove);
    refreshFilters();
    render();
  });

  /* Pop-up meldt een nieuwe import via localStorage → automatisch verversen. */
  window.addEventListener('storage', (e) => { if (e.key === 'karwei-scraper-updated') load(); });
  window.addEventListener('focus', load);

  /* ---------- productfeed importeren ---------- */
  const dlg = $('feed-dialog');
  let feedMode = 'file';
  let feedFile = null;
  let busy = false;

  const fmtBytes = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' kB');
  const setStatus = (html, cls = '') => {
    const el = $('feed-status');
    el.hidden = !html;
    el.className = 'feed-status ' + cls;
    el.innerHTML = html;
  };
  const updateStart = () => {
    $('feed-start').disabled = busy || (feedMode === 'file' ? !feedFile : !/^https?:\/\/\S+/.test($('feed-url').value.trim()));
  };
  const setMode = (mode) => {
    feedMode = mode;
    $('tab-file').setAttribute('aria-selected', mode === 'file');
    $('tab-url').setAttribute('aria-selected', mode === 'url');
    $('pane-file').hidden = mode !== 'file';
    $('pane-url').hidden = mode !== 'url';
    updateStart();
  };
  const pickFile = (f) => {
    feedFile = f || null;
    $('drop-label').textContent = f ? `${f.name} (${fmtBytes(f.size)})` : 'Kies een feedbestand';
    setStatus('');
    updateStart();
  };

  $('open-feed').addEventListener('click', () => { if (!busy) setStatus(''); dlg.showModal(); });
  $('feed-cancel').addEventListener('click', () => dlg.close());
  $('tab-file').addEventListener('click', () => setMode('file'));
  $('tab-url').addEventListener('click', () => setMode('url'));
  $('feed-url').addEventListener('input', updateStart);
  $('feed-file').addEventListener('change', (e) => pickFile(e.target.files[0]));
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', (e) => { e.preventDefault(); pickFile(e.dataTransfer.files[0]); });

  function sendFeed() {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/feed');
      xhr.responseType = 'json';
      if (feedMode === 'file') {
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.setRequestHeader('X-Filename', encodeURIComponent(feedFile.name));
        xhr.upload.onprogress = (e) => {
          if (!e.lengthComputable) return;
          const pct = Math.round((e.loaded / e.total) * 100);
          setStatus(pct < 100
            ? `Uploaden… ${pct}%<div class="progress"><div style="width:${pct}%"></div></div>`
            : 'Feed verwerken…<div class="progress indeterminate"><div></div></div>');
        };
      } else {
        xhr.setRequestHeader('Content-Type', 'application/json');
      }
      xhr.onload = () => (xhr.status === 200 ? resolve(xhr.response) : reject(new Error((xhr.response && xhr.response.error) || `Fout ${xhr.status}`)));
      xhr.onerror = () => reject(new Error('Kon de lokale server niet bereiken.'));
      xhr.send(feedMode === 'file' ? feedFile : JSON.stringify({ url: $('feed-url').value.trim() }));
    });
  }

  $('feed-start').addEventListener('click', async () => {
    busy = true;
    updateStart();
    setStatus(feedMode === 'file' ? 'Uploaden…<div class="progress"><div></div></div>' : 'Feed downloaden en verwerken…<div class="progress indeterminate"><div></div></div>');
    try {
      const r = await sendFeed();
      const labels = { name: 'Naam', price: 'Prijs', oldPrice: 'Oude prijs', url: 'Link', image: 'Afbeelding', brand: 'Merk', category: 'Categorie', ean: 'EAN', sku: 'Artikelnr.', availability: 'Voorraad' };
      const map = Object.entries(r.mapping || {}).filter(([k]) => labels[k])
        .map(([k, v]) => `<dt>${labels[k]}</dt><dd>${esc(v)}</dd>`).join('');
      setStatus(`<b>${r.received.toLocaleString('nl-NL')} ${r.received === 1 ? 'product' : 'producten'} verwerkt</b> (${esc(r.format)})
        <dl><dt>Nieuw</dt><dd>${r.added.toLocaleString('nl-NL')}</dd><dt>Bijgewerkt</dt><dd>${r.updated.toLocaleString('nl-NL')}</dd>
        <dt>Prijswijzigingen</dt><dd>${r.priceChanges.toLocaleString('nl-NL')}</dd>${r.skipped ? `<dt>Overgeslagen</dt><dd>${r.skipped.toLocaleString('nl-NL')} (geen naam of link)</dd>` : ''}</dl>
        <details><summary>Gebruikte kolommen</summary><dl>${map}</dl></details>`, 'ok');
      await load();
    } catch (err) {
      setStatus(esc(err.message), 'err');
    } finally {
      busy = false;
      updateStart();
    }
  });

  /* ---------- Klusbot (AI-chat) in een venstertje rechtsonder ---------- */
  // De scraper-server geeft /api/klusbot/* door aan de Klusbot (Python, poort 8000).
  const botEl = $('bot-chat');
  const botMsgs = $('bot-msgs');
  const botInput = $('bot-input');
  let botThread = null;
  let botBusy = false;
  let botChecked = false;
  try { botThread = sessionStorage.getItem('klusbot-thread'); } catch {}

  /* Kleine, veilige markdown-weergave: eerst escapen, dan opmaak toevoegen. */
  function botMd(text) {
    const inline = (s) => esc(s)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([A-Z]\d{4,})\]/g, '<span class="pid">[$1]</span>');
    const out = [];
    let list = null;
    const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
    for (const raw of String(text).split('\n')) {
      const line = raw.trimEnd();
      let m;
      if (!line.trim()) { close(); continue; }
      if ((m = line.match(/^#{1,4}\s+(.*)/))) { close(); out.push(`<h3>${inline(m[1])}</h3>`); continue; }
      if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
      if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); continue; }
      close();
      out.push(`<p>${inline(line)}</p>`);
    }
    close();
    return out.join('');
  }

  const botCard = (p) => `
    <a class="bot-card" href="${esc(p.url)}" target="_blank" rel="noopener">
      ${p.afbeelding ? `<img src="${esc(p.afbeelding)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <div><div class="n">${esc(p.naam)}</div>
        <div class="p">${p.prijs != null ? euro.format(p.prijs) : ''}${p.club_karwei_prijs ? ` <span class="c">· ${euro.format(p.club_karwei_prijs)} met Club Karwei</span>` : ''}</div></div>
    </a>`;

  function botAdd(cls, html) {
    if (cls === 'user') $('bot-welcome')?.remove();
    const el = document.createElement('div');
    el.className = 'bot-msg ' + cls;
    el.innerHTML = html;
    botMsgs.appendChild(el);
    botMsgs.scrollTop = botMsgs.scrollHeight;
    return el;
  }

  function botAutosize() {
    botInput.style.height = 'auto';
    botInput.style.height = Math.min(botInput.scrollHeight, 120) + 'px';
    botInput.style.overflowY = botInput.scrollHeight > 120 ? 'auto' : 'hidden';
  }

  /* Eén statusmelding bovenaan; wordt bij elke controle vervangen of weggehaald. */
  function botStatus(html) {
    let el = $('bot-status');
    if (!html) { el?.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'bot-status';
      el.className = 'bot-msg err';
      botMsgs.prepend(el);
    }
    el.innerHTML = html;
  }

  async function botCheck() {
    if (botChecked) return;
    try {
      const r = await fetch('/api/klusbot/status');
      const s = await r.json();
      if (!r.ok) throw new Error(s.detail);
      botChecked = true;
      $('bot-sub').textContent = `${s.producten.toLocaleString('nl-NL')} producten`;
      botStatus((s.klaar ?? s.api_sleutel) ? '' :esc(s.melding || 'Het taalmodel van de Klusbot is nog niet klaar.'));
    } catch (e) {
      $('bot-sub').textContent = 'Niet verbonden';
      botStatus(esc(e.message || 'De Klusbot draait niet. Start alles met start.bat in de map karwei-scraper.'));
    }
  }

  function botToggle(open = botEl.hidden) {
    botEl.hidden = !open;
    $('bot-fab').setAttribute('aria-expanded', String(open));
    $('bot-fab').setAttribute('aria-label', open ? 'Sluit de Klusbot' : 'Open de Klusbot');
    if (open) { botCheck(); botInput.focus(); }
  }

  async function botSend(text) {
    text = text.trim();
    if (!text || botBusy) return;
    botBusy = true;
    $('bot-send').disabled = true;
    botAdd('user', esc(text).replace(/\n/g, '<br>'));
    botInput.value = '';
    botAutosize();
    const typing = botAdd('bot', '<span class="bot-typing" aria-label="Klusbot denkt na"><span></span><span></span><span></span></span>');
    try {
      const r = await fetch('/api/klusbot/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, thread_id: botThread }),
      });
      const data = await r.json();
      typing.remove();
      if (r.status === 503 && data.offline) botChecked = false; // bij volgende keer openen opnieuw controleren
      if (!r.ok) throw new Error(data.detail || 'Er ging iets mis.');
      botThread = data.thread_id;
      try { sessionStorage.setItem('klusbot-thread', botThread); } catch {}
      botAdd('bot', botMd(data.antwoord) + (data.producten?.length ? `<div class="bot-cards">${data.producten.map(botCard).join('')}</div>` : ''));
    } catch (e) {
      typing.remove();
      botAdd('err', esc(e.message || 'Kon de Klusbot niet bereiken.'));
    } finally {
      botBusy = false;
      $('bot-send').disabled = false;
      botInput.focus();
    }
  }

  $('bot-fab').addEventListener('click', () => botToggle());
  $('bot-close').addEventListener('click', () => { botToggle(false); $('bot-fab').focus(); });
  $('bot-new').addEventListener('click', () => {
    botThread = null;
    try { sessionStorage.removeItem('klusbot-thread'); } catch {}
    botMsgs.innerHTML = '<div class="bot-msg bot">Nieuw gesprek. Welke klus ga je doen?</div>';
    botInput.focus();
  });
  $('bot-form').addEventListener('submit', (e) => { e.preventDefault(); botSend(botInput.value); });
  botInput.addEventListener('input', botAutosize);
  botInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); botSend(botInput.value); }
  });
  botMsgs.addEventListener('click', (e) => { const c = e.target.closest('.bot-chip'); if (c) botSend(c.textContent); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !botEl.hidden && !dlg.open) botToggle(false); });

  setupBookmarklet();
  load();
})();
