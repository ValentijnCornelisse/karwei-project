/*
 * Feed-parser voor productfeeds van affiliate-netwerken (Daisycon, TradeTracker,
 * Awin, Google Shopping, ...). Herkent XML, CSV/TSV en JSON (ook gzip) en zoekt
 * zelf uit welke kolom naam, prijs, link enz. bevat.
 */
const zlib = require('zlib');

/* ---------- kolomnamen herkennen ---------- */

// Kandidaten per veld, in volgorde van voorkeur (genormaliseerd: kleine letters, alleen a-z0-9).
const FIELDS = {
  name: ['title', 'name', 'productname', 'producttitle', 'naam', 'titel', 'productnaam', 'producttitel', 'artikelnaam'],
  price: ['saleprice', 'price', 'sellingprice', 'pricenew', 'currentprice', 'prijs', 'searchprice', 'displayprice', 'priceincvat', 'priceinclvat'],
  oldPrice: ['priceold', 'oldprice', 'fromprice', 'pricefrom', 'originalprice', 'listprice', 'rrp', 'rrpprice', 'adviesprijs', 'regularprice', 'pricebefore', 'baseprice', 'price'],
  url: ['link', 'url', 'deeplink', 'producturl', 'awdeeplink', 'trackinglink', 'affiliatelink', 'merchantdeeplink'],
  image: ['imagedefault', 'imagelink', 'image', 'imageurl', 'largeimage', 'imagelarge', 'mergedimage', 'awimageurl', 'merchantimageurl', 'imagelocation', 'picture', 'afbeelding', 'afbeeldingurl', 'foto', 'location'],
  brand: ['brand', 'brandname', 'merk', 'manufacturer'],
  category: ['categorypath', 'producttype', 'category', 'categories', 'merchantcategory', 'categoryname', 'subcategory', 'googleproductcategory', 'categorie'],
  ean: ['ean', 'gtin', 'ean13', 'eancode', 'gtin13', 'barcode'],
  sku: ['sku', 'skuid', 'productid', 'id', 'aid', 'merchantproductid', 'articlenumber', 'artikelnummer', 'mpn'],
  availability: ['availability', 'instock', 'stock', 'stockstatus', 'deliverytime', 'levertijd', 'voorraad'],
  description: ['description', 'shortdescription', 'omschrijving', 'beschrijving'],
};

const norm = (k) => String(k).toLowerCase().replace(/^[a-z]+:/, '').replace(/[^a-z0-9]/g, '');

function buildMapping(keys) {
  const normalized = new Map();
  for (const k of keys) if (!normalized.has(norm(k))) normalized.set(norm(k), k);
  const mapping = {};
  const used = new Set();
  for (const [field, candidates] of Object.entries(FIELDS)) {
    for (const c of candidates) {
      const hit = normalized.get(c);
      if (hit && !used.has(hit)) {
        mapping[field] = hit;
        used.add(hit);
        break;
      }
    }
  }
  return mapping;
}

/* ---------- waarden opschonen ---------- */

function parsePrice(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[^\d.,]/g, '');
  if (!s) return null;
  const i = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  s = i >= 0 && s.length - i - 1 !== 3 ? s.slice(0, i).replace(/[.,]/g, '') + '.' + s.slice(i + 1) : s.replace(/[.,]/g, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(lt|gt|quot|apos|amp|nbsp|euro);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', nbsp: ' ', euro: '€' }[e]));
}

/* Probeer bij een affiliate-link de echte karwei.nl-URL terug te vinden. */
function resolveKarweiUrl(link) {
  if (!link) return null;
  let u;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  if (/(^|\.)karwei\.nl$/.test(u.hostname)) return u.origin + u.pathname;
  for (const [key, raw] of u.searchParams) {
    let val = raw;
    for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(val); i++) {
      try { val = decodeURIComponent(val); } catch { break; }
    }
    if (/karwei\.nl/i.test(val)) {
      const m = val.match(/https?:\/\/[^\s"'<>]*karwei\.nl[^\s"'<>]*/i);
      const candidate = m ? m[0] : 'https://' + val.replace(/^\/*/, '');
      try {
        const t = new URL(candidate);
        return t.origin + t.pathname;
      } catch { /* volgende parameter */ }
    }
    // Daisycon zet het pad zonder domein in "dl".
    if (key === 'dl' && /^\/?assortiment\//.test(val)) return 'https://www.karwei.nl/' + val.replace(/^\/+/, '').split('?')[0];
  }
  return null;
}

/* ---------- XML ---------- */

const RECORD_TAGS = ['product', 'item', 'entry', 'offer', 'artikel', 'prod', 'record', 'row'];

function parseXml(text) {
  // Kies het herhalende element dat het vaakst voorkomt.
  let best = null;
  for (const tag of RECORD_TAGS) {
    const count = (text.match(new RegExp(`<${tag}[\\s>/]`, 'gi')) || []).length;
    if (count && (!best || count > best.count)) best = { tag, count };
  }
  if (!best) throw new Error('Geen producten gevonden in de XML (geen <product>, <item> of <entry>).');

  const records = [];
  const recRe = new RegExp(`<${best.tag}(\\s[^>]*)?>([\\s\\S]*?)</${best.tag}>`, 'gi');
  let m;
  while ((m = recRe.exec(text))) {
    const rec = {};
    // Attributen op het record zelf (bijv. <product id="123">).
    if (m[1]) for (const a of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) rec[a[1]] = decodeEntities(a[2]);
    const body = m[2];
    // TradeTracker-stijl: <property name="brand"><value>X</value></property>
    for (const p of body.matchAll(/<(?:property|field|attribute|param)\s[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/(?:property|field|attribute|param)>/gi)) {
      const v = p[2].replace(/<\/?value[^>]*>/gi, '').trim();
      if (!(p[1] in rec)) rec[p[1]] = cleanText(v);
    }
    // Alle "bladeren": elementen zonder kind-elementen.
    for (const leaf of body.matchAll(/<([\w:.-]+)(\s[^>]*)?>([^<]*|<!\[CDATA\[[\s\S]*?\]\]>)<\/\1>/g)) {
      const key = leaf[1];
      const val = cleanText(leaf[3]);
      if (!val) continue;
      if (!(key in rec)) rec[key] = val;
      else if (/image|categor/i.test(key)) rec[key] += /categor/i.test(key) ? ' > ' + val : '';
    }
    // Lege elementen met een url-attribuut, bijv. <image url="..."/>
    for (const sc of body.matchAll(/<([\w:.-]*image[\w:.-]*)\s[^>]*(?:url|src|href)="([^"]+)"[^>]*\/?>/gi)) {
      if (!(sc[1] in rec)) rec[sc[1]] = decodeEntities(sc[2]);
    }
    records.push(rec);
  }
  return records;
}

function cleanText(s) {
  const cdata = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cdata ? cdata[1] : decodeEntities(s)).trim();
}

/* ---------- CSV ---------- */

function parseCsv(text) {
  const firstLine = text.slice(0, text.indexOf('\n') + 1 || text.length);
  const delim = [';', ',', '\t', '|'].reduce((a, d) => (firstLine.split(d).length > firstLine.split(a).length ? d : a), ',');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  if (rows.length < 2) throw new Error('Het CSV-bestand bevat geen productregels.');
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])));
}

/* ---------- JSON ---------- */

function parseJson(text) {
  const data = JSON.parse(text);
  // Zoek de grootste array met objecten.
  let best = null;
  const walk = (v, depth) => {
    if (depth > 5 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      if (v.length && typeof v[0] === 'object' && (!best || v.length > best.length)) best = v;
      v.slice(0, 1).forEach((x) => walk(x, depth + 1));
    } else Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  walk(data, 0);
  if (!best) throw new Error('Geen productlijst gevonden in de JSON.');
  const flat = (o, prefix = '', out = {}) => {
    for (const [k, v] of Object.entries(o)) {
      const key = prefix ? `${prefix}_${k}` : k;
      if (Array.isArray(v)) {
        if (v.length && typeof v[0] !== 'object') out[key] = v.join(/categor/i.test(k) ? ' > ' : ', ');
        else if (v.length && typeof v[0] === 'object') flat(v[0], key, out);
      } else if (v && typeof v === 'object') flat(v, key, out);
      else if (!(key in out)) out[key] = v;
      if (prefix && !(k in out) && (v === null || typeof v !== 'object')) out[k] = v;
    }
    return out;
  };
  return best.map((o) => flat(o));
}

/* ---------- hoofdfunctie ---------- */

function decode(buffer) {
  if (buffer[0] === 0x1f && buffer[1] === 0x8b) buffer = zlib.gunzipSync(buffer);
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) throw new Error('Dit is een ZIP-bestand. Pak het eerst uit en kies het bestand dat erin zit.');
  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  return text;
}

function parseFeed(buffer) {
  const text = decode(buffer);
  const start = text.trimStart()[0];
  let format;
  let records;
  if (start === '<') { format = 'XML'; records = parseXml(text); }
  else if (start === '[' || start === '{') { format = 'JSON'; records = parseJson(text); }
  else { format = 'CSV'; records = parseCsv(text); }
  if (!records.length) throw new Error('Geen producten gevonden in de feed.');

  const keys = new Set();
  records.slice(0, 50).forEach((r) => Object.keys(r).forEach((k) => keys.add(k)));
  const map = buildMapping([...keys]);
  if (!map.name) throw new Error('Kon geen kolom met productnamen vinden. Gevonden kolommen: ' + [...keys].slice(0, 30).join(', '));

  const get = (r, f) => (map[f] ? r[map[f]] : undefined);
  const products = records.map((r) => {
    const link = get(r, 'url');
    const karweiUrl = resolveKarweiUrl(link);
    const karweiId = karweiUrl && (karweiUrl.match(/\/p\/([A-Za-z0-9]+)/) || [])[1];
    const sku = get(r, 'sku');
    const ean = get(r, 'ean');
    let price = parsePrice(get(r, 'price'));
    let oldPrice = parsePrice(get(r, 'oldPrice'));
    // Sommige feeds hebben "price" = normale prijs en "sale_price" = actieprijs (al afgevangen
    // door de volgorde), andere andersom; zorg dat oldPrice altijd de hoogste is.
    // Geen actieprijs voor dit product (bijv. lege sale_price): dan is de gewone prijs de prijs.
    if (price === null && oldPrice !== null) [price, oldPrice] = [oldPrice, null];
    if (price !== null && oldPrice !== null && oldPrice < price) [price, oldPrice] = [oldPrice, price];
    if (oldPrice !== null && price !== null && oldPrice <= price) oldPrice = null;
    const image = String(get(r, 'image') || '').split(/[\s,|]+/).find((x) => /^https?:\/\//.test(x)) || null;
    return {
      id: karweiId || (sku ? 'F' + String(sku).replace(/[^A-Za-z0-9]/g, '') : ean ? 'E' + String(ean).replace(/\D/g, '') : null),
      name: get(r, 'name'),
      url: karweiUrl || link,
      image: image && image.replace(/^http:\/\//, 'https://'),
      brand: get(r, 'brand'),
      category: String(get(r, 'category') || '').replace(/\s*(>|\||\/|»)\s*/g, '/').replace(/^\/|\/$/g, '') || null,
      ean,
      price,
      oldPrice,
      discountPct: price && oldPrice ? Math.round((1 - price / oldPrice) * 100) : null,
      availability: get(r, 'availability'),
    };
  });

  return { format, total: records.length, mapping: map, products };
}

module.exports = { parseFeed, resolveKarweiUrl, parsePrice };
