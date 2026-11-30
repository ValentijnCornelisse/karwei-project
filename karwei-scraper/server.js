/*
 * Karwei Scraper — lokale server
 * Slaat producten op die de bookmarklet vanaf karwei.nl doorstuurt en
 * serveert het dashboard. Geen externe dependencies nodig.
 *
 * Starten:  node server.js        (daarna http://localhost:3000)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { parseFeed } = require('./feed');
const { controleerActies, controleNodig } = require('./acties');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'products.json');
const MAX_BODY = 5 * 1024 * 1024;
const MAX_PRODUCTS_PER_IMPORT = 2000;
const MAX_FEED_BYTES = 600 * 1024 * 1024;
const MAX_FEED_PRODUCTS = 250000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

/* ---------- opslag ---------- */

function loadDb() {
  try {
    const db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return { products: db.products || {}, imports: db.imports || [], actiecontrole: db.actiecontrole || null };
  } catch {
    return { products: {}, imports: [] };
  }
}

let db = loadDb();

function saveDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, DATA_FILE);
}

/* ---------- validatie ---------- */

const str = (v, max = 300) =>
  typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null;

const num = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) && n >= 0 && n < 1e7 ? Math.round(n * 100) / 100 : null;
};

const karweiUrl = (v) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && /(^|\.)karwei\.nl$/.test(u.hostname) ? u.origin + u.pathname : null;
  } catch {
    return null;
  }
};

const httpsUrl = (v) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.href.slice(0, 500) : null;
  } catch {
    return null;
  }
};

const httpsOrHttpUrl = (v) => {
  try {
    const u = new URL(v);
    return /^https?:$/.test(u.protocol) ? u.href.slice(0, 1000) : null;
  } catch {
    return null;
  }
};

/* "2026-11-22" (geldige datum) of null */
const isoDatum = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v + 'T00:00:00Z');
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
};

function cleanProduct(p,{ anyUrl = false } = {}) {
  if (!p || typeof p !== 'object') return null;
  // Bookmarklet-data moet van karwei.nl komen; feeds bevatten vaak affiliate-links.
  const url = karweiUrl(p.url) || (anyUrl ? httpsOrHttpUrl(p.url) : null);
  const id = str(p.id, 40) || (url && (url.match(/\/p\/([A-Za-z0-9]+)/) || [])[1]);
  const name = str(p.name, 300);
  if (!id || !name || !url) return null;
  return {
    id,
    name,
    url,
    image: httpsUrl(p.image),
    brand: str(p.brand, 80),
    category: str(p.category, 200),
    ean: str(p.ean, 20),
    price: num(p.price),
    oldPrice: num(p.oldPrice),
    clubPrice: num(p.clubPrice),
    discountPct: num(p.discountPct),
    promo: str(p.promo, 80),
    actieTot: isoDatum(p.actieTot),
    fromPrice: !!p.fromPrice,
    rating: num(p.rating),
    reviews: num(p.reviews),
    availability: str(p.availability, 60),
  };
}

/* ---------- import ---------- */

function importProducts(payload, { fromFeed = false } = {}) {
  const list = Array.isArray(payload && payload.products) ? payload.products : [];
  if (!list.length) throw new Error('Geen producten ontvangen.');
  if (list.length > (fromFeed ? MAX_FEED_PRODUCTS : MAX_PRODUCTS_PER_IMPORT)) throw new Error('Te veel producten in één keer.');

  const now = new Date().toISOString();
  const stats = { received: list.length, added: 0, updated: 0, priceChanges: 0, skipped: 0 };
  // De Karwei-pagina waarop het product gezien is: nodig om acties later opnieuw te controleren.
  const bron = !fromFeed ? karweiUrl(payload.source && payload.source.url) : null;

  for (const raw of list) {
    const p = cleanProduct(raw, { anyUrl: fromFeed });
    if (!p) {
      stats.skipped++;
      continue;
    }
    if (bron) p.bron = bron;
    const existing = db.products[p.id];
    if (!existing) {
      db.products[p.id] = {
        ...p,
        ...(fromFeed ? {} : { actieGecontroleerd: now }),
        firstSeen: now,
        lastSeen: now,
        history: [{ t: now, price: p.price, clubPrice: p.clubPrice }],
      };
      stats.added++;
      continue;
    }
    // Nieuwe waarden overschrijven oude, maar lege velden wissen bestaande data niet.
    for (const [k, v] of Object.entries(p)) {
      if (v !== null && v !== undefined) existing[k] = v;
    }
    // De bookmarklet ziet de actuele acties; een feed kent geen Club Karwei-prijzen,
    // dus alleen bij bookmarklet-imports mogen acties ook verdwijnen.
    if (!fromFeed) {
      existing.fromPrice = p.fromPrice;
      existing.oldPrice = p.oldPrice;
      existing.discountPct = p.discountPct;
      existing.promo = p.promo;
      existing.clubPrice = p.clubPrice;
      existing.actieTot = p.actieTot;
      existing.actieGecontroleerd = now; // net op de site gezien, dus actueel
      delete existing.actieVerlopenOp;
    }
    existing.lastSeen = now;
    const last = existing.history[existing.history.length - 1] || {};
    const club = fromFeed ? existing.clubPrice ?? null : p.clubPrice;
    if (p.price !== null && (last.price !== p.price || (last.clubPrice ?? null) !== club)) {
      existing.history.push({ t: now, price: p.price, clubPrice: club });
      if (existing.history.length > 200) existing.history.shift();
      stats.priceChanges++;
    }
    stats.updated++;
  }

  const source = payload.source || {};
  db.imports.unshift({
    t: now,
    url: karweiUrl(source.url) || (fromFeed ? httpsOrHttpUrl(source.url) : null),
    title: str(source.title, 200),
    ...stats,
  });
  db.imports = db.imports.slice(0, 50);
  saveDb();
  return stats;
}

/* ---------- productfeed ---------- */

/*
 * Twee manieren:
 *  - bestand uploaden: ruwe body, bestandsnaam in de header X-Filename
 *  - downloadlink:     JSON-body { "url": "https://..." } — de server haalt de feed op
 */
async function importFeed(req) {
  let buffer;
  let sourceUrl = null;
  let sourceTitle;
  if ((req.headers['content-type'] || '').startsWith('application/json')) {
    const { url } = JSON.parse(await readBody(req));
    sourceUrl = httpsOrHttpUrl(url);
    if (!sourceUrl) throw new Error('Ongeldige feed-URL.');
    const r = await fetch(sourceUrl, { redirect: 'follow', signal: AbortSignal.timeout(5 * 60 * 1000) });
    if (!r.ok) throw new Error(`Feed downloaden mislukt (HTTP ${r.status}).`);
    if (Number(r.headers.get('content-length')) > MAX_FEED_BYTES) throw new Error('Feed is groter dan 600 MB.');
    buffer = Buffer.from(await r.arrayBuffer());
    sourceTitle = 'Productfeed (link)';
  } else {
    buffer = await readBody(req, MAX_FEED_BYTES, true);
    sourceTitle = 'Productfeed: ' + (str(decodeURIComponent(req.headers['x-filename'] || ''), 120) || 'bestand');
  }
  if (!buffer.length) throw new Error('Leeg bestand.');

  const feed = parseFeed(buffer);
  const stats = importProducts(
    { source: { url: sourceUrl, title: sourceTitle }, products: feed.products },
    { fromFeed: true },
  );
  return { ...stats, format: feed.format, mapping: feed.mapping };
}

/* ---------- CSV ---------- */

function toCsv() {
  const cols = [
    'id', 'name', 'brand', 'category', 'price', 'oldPrice', 'clubPrice', 'discountPct', 'promo',
    'fromPrice', 'rating', 'reviews', 'ean', 'availability', 'url', 'image', 'firstSeen', 'lastSeen',
  ];
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    // Voorkom formule-injectie in Excel en escape quotes/scheidingstekens.
    const safe = /^[=+\-@]/.test(s) && typeof v !== 'number' ? "'" + s : s;
    return /[";\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
  };
  const rows = Object.values(db.products).map((p) =>
    cols.map((c) => (typeof p[c] === 'number' ? String(p[c]).replace('.', ',') : esc(p[c]))).join(';'),
  );
  return '﻿' + [cols.join(';'), ...rows].join('\r\n');
}

/* ---------- HTTP ---------- */

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, limit = MAX_BODY, asBuffer = false) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Body te groot.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      resolve(asBuffer ? buf : buf.toString('utf8'));
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'Verboden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'Niet gevonden' });
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  });
}

/* ---------- Klusbot (AI-chat) doorgeven ---------- */

// De Klusbot (Python, map karwei-klusbot) draait op een eigen poort. Het dashboard praat
// via deze server met de bot, zodat alles op één adres staat.
const KLUSBOT_URL = (process.env.KLUSBOT_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

async function proxyKlusbot(req, res, route) {
  const isChat = route === 'chat';
  if (isChat ? req.method !== 'POST' : req.method !== 'GET') return send(res, 405, { error: 'Methode niet toegestaan' });
  try {
    const r = await fetch(`${KLUSBOT_URL}/api/${route}`, {
      method: req.method,
      headers: isChat ? { 'Content-Type': 'application/json' } : undefined,
      body: isChat ? await readBody(req, 64 * 1024) : undefined,
      signal: AbortSignal.timeout(isChat ? 10 * 60 * 1000 : 3000),
    });
    send(res, r.status, await r.text());
  } catch {
    send(res, 503, {
      detail: 'De Klusbot draait niet. Start alles met start.bat in de map karwei-scraper.',
      offline: true,
    });
  }
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  try {
    // Alleen verzoeken vanaf het eigen dashboard mogen data wijzigen.
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return send(res, 403, { error: 'Onbekende origin' });
      }
    }

    if (pathname === '/api/acties' && req.method === 'GET') {
      return send(res, 200, db.actiecontrole || {});
    }
    if (pathname === '/api/acties/controleer' && req.method === 'POST') {
      const verslag = controleerActies(db);
      saveDb();
      return send(res, 200, verslag);
    }
    if (pathname === '/api/products' && req.method === 'GET') {
      return send(res, 200, { products: Object.values(db.products), imports: db.imports });
    }
    if (pathname === '/api/import' && req.method === 'POST') {
      const stats = importProducts(JSON.parse(await readBody(req)));
      return send(res, 200, stats);
    }
    if (pathname === '/api/feed' && req.method === 'POST') {
      return send(res, 200, await importFeed(req));
    }
    if (pathname === '/api/products' && req.method === 'DELETE') {
      db = { products: {}, imports: [], actiecontrole: null };
      saveDb();
      return send(res, 200, { ok: true });
    }
    const del = pathname.match(/^\/api\/products\/([A-Za-z0-9]+)$/);
    if (del && req.method === 'DELETE') {
      delete db.products[del[1]];
      saveDb();
      return send(res, 200, { ok: true });
    }
    if (pathname === '/api/export.csv' && req.method === 'GET') {
      const date = new Date().toISOString().slice(0, 10);
      return send(res, 200, toCsv(), 'text/csv; charset=utf-8', {
        'Content-Disposition': `attachment; filename="karwei-producten-${date}.csv"`,
      });
    }
    const bot = pathname.match(/^\/api\/klusbot\/(status|chat)$/);
    if (bot) return proxyKlusbot(req, res, bot[1]);
    if (pathname.startsWith('/api/')) return send(res, 404, { error: 'Onbekende route' });
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, pathname);
    send(res, 405, { error: 'Methode niet toegestaan' });
  } catch (e) {
    send(res, 400, { error: e.message || 'Fout' });
  }
});

/* ---------- automatische actiecontrole (elke maandag) ---------- */

function actiecontroleAlsNodig() {
  try {
    if (!controleNodig(db)) return;
    const v = controleerActies(db);
    saveDb();
    console.log(`Actiecontrole: ${v.verlopen.length} verlopen, ${v.onzeker.length} onzeker (${v.metActie} acties)`);
  } catch (e) {
    console.error('Actiecontrole mislukt:', e.message);
  }
}

server.listen(PORT, HOST, () => {
  console.log(`Karwei Scraper draait op http://localhost:${PORT}`);
  actiecontroleAlsNodig();
  setInterval(actiecontroleAlsNodig, 60 * 60 * 1000); // elk uur kijken of het maandag is
});
