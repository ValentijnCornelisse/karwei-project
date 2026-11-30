/* Karwei Scraper bookmarklet.
   Leest de producttegels op de huidige karwei.nl-pagina uit en stuurt ze via
   een pop-up naar het lokale dashboard. __BASE__ wordt vervangen door het
   adres van het dashboard. Let op: alleen blokcommentaar en expliciete
   puntkomma's, zodat de code ook werkt als een browser de regeleinden weghaalt. */
(function () {
  var BASE = '__BASE__';
  if (!/(^|\.)karwei\.nl$/.test(location.hostname)) {
    alert('Karwei Scraper: open eerst een pagina op karwei.nl.');
    return;
  }

  function num(s) {
    if (s === null || s === undefined) return null;
    s = String(s).replace(/[^\d.,]/g, '');
    if (!s) return null;
    var i = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    var r = i >= 0 && s.length - i - 1 !== 3 ?s.slice(0, i).replace(/[.,]/g, '') + '.' + s.slice(i + 1) : s.replace(/[.,]/g, '');
    var n = parseFloat(r);
    return isNaN(n) ? null : n;
  }
  /* Eerste bedrag in een tekst. Karwei toont bedragen soms dubbel ("129.99129.99") of
     met een spatie na de punt ("129. 99"); num() op de hele tekst geeft dan onzin. */
  function firstPrice(s) {
    if (!s) return null;
    s = String(s).replace(/(\d)[.,]\s+(\d{2})/g, '$1.$2');
    var m = s.match(/\d{1,3}(?:\.\d{3})+,\d{2}|\d+[.,]\d{2}|\d+/);
    return m ? num(m[0]) : null;
  }
  function isoDag(d) {
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function txt(el) {
    return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  function pick(re, s) {
    var m = s.match(re);
    return m ? m[1] : null;
  }

  var pageCategory = txt(document.querySelector('h1')) || document.title;
  var tiles = [];
  var links = document.querySelectorAll('a[href*="/p/"]');
  for (var i = 0; i < links.length; i++) {
    var art = links[i].closest('article, [itemtype*="schema.org/Product"]');
    if (art && tiles.indexOf(art) < 0) tiles.push(art);
  }

  var products = [];
  var seen = {};
  tiles.forEach(function (el) {
    var a = el.querySelector('a[href*="/p/"]');
    var url = new URL(a.getAttribute('href'), location.href);
    url = url.origin + url.pathname;
    var id = pick(/\/p\/([A-Za-z0-9]+)/, url) || el.getAttribute('data-objectid');
    if (!id || seen[id]) return;
    /* Reclametegels ("... bekeken in de bouwmarkt?") hebben geen prijs: overslaan. */
    if (!el.querySelector('meta[itemprop="price"]') && !/Prijs:|met Club Karwei|met korting|\d+[.,]\d{2}/.test(el.textContent || '')) return;
    seen[id] = 1;

    var sr = Array.prototype.map.call(el.querySelectorAll('.sr-only'), txt).join(' | ');
    var all = (el.innerText || el.textContent || '').replace(/\s+/g, ' ');
    var both = sr + ' | ' + all;

    var name = txt(el.querySelector('[itemprop="name"]')) || txt(el.querySelector('h3')) || txt(a);
    var priceMeta = el.querySelector('meta[itemprop="price"]');
    var price = priceMeta ? num(priceMeta.getAttribute('content')) : null;
    if (price === null) price = num(pick(/\bPrijs:\s*([\d.,]+)/i, sr));

    var oldEl = el.querySelector('s, del, [class*="old-price"], [class*="price-old"], [class*="strike"], [class*="line-through"]');
    var oldPrice = num(pick(/(?:oude prijs|van)[:\s]*€?\s*([\d.,]+)\s*(?:euro)?\s*voor/i, sr)) || (oldEl ? firstPrice(txt(oldEl)) : null);
    if (oldPrice !== null && price !== null && oldPrice <= price) oldPrice = null;

    var clubPrice = num(pick(/voordeelprijs:\s*([\d.,]+)/i, sr)) || num(pick(/([\d]+[.,]\d{2})\s*met Club Karwei/i, all));
    /* Lijstpagina's zetten bij Club Karwei-acties de clubprijs in de meta-prijs
       en de normale prijs in een "price-old"-blok: draai dat dan om. */
    if (clubPrice !== null && oldPrice !== null && price !== null && Math.abs(price - clubPrice) < 0.005) {
      price = oldPrice;
      oldPrice = null;
    }
    /* Sommige tegels tonen een prijs per m² naast een pakprijs; die door elkaar
       gelezen bedragen zijn onbetrouwbaar, dus gooi onlogische waarden weg. */
    if (oldPrice !== null && price !== null && oldPrice > price * 10) oldPrice = null;
    if (clubPrice !== null && price !== null && clubPrice >= price) clubPrice = null;
    /* Laatste vangnet: een prijs die meer dan 10x de clubprijs is, is een leesfout. */
    if (clubPrice !== null && price !== null && price > clubPrice * 10) { price = null; clubPrice = null; }
    var discountPct = num(pick(/(\d{1,2})\s*%\s*korting/i, both));
    /* Een "oude prijs" die veel hoger is dan bij de korting past, is meestal een pakprijs
       naast een prijs per m² (vloeren, wandpanelen), geen korting. */
    var maxFactor = discountPct ? 1.15 / (1 - Math.min(discountPct, 90) / 100) : 2.5;
    if (oldPrice !== null && price !== null && oldPrice > price * maxFactor) oldPrice = null;
    var promo = pick(/(\d+\s*\+\s*\d+\s*gratis|\d+e\s+(?:halve prijs|gratis)|\d{1,2}\s*%\s*korting)/i, both);

    /* Einddatum van de actie. Karwei schrijft o.a. "Aanbieding t/m 22-11-2026",
       "t/m 7 december", "Aanbieding alleen vandaag nog geldig" of "nog 3 dagen geldig". */
    var actieTot = null;
    var heeftActie = promo || clubPrice !== null || oldPrice !== null || discountPct !== null || /actie|aanbieding/i.test(both);
    var maanden = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
    var vandaag = new Date();
    var tm = both.match(/(?:t\/m|tot en met|geldig tot|tot)\s*(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/i);
    var tmNaam = both.match(/(?:t\/m|tot en met|geldig tot)\s*(\d{1,2})\s+(januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)(?:\s+(\d{4}))?/i);
    var nogDagen = both.match(/nog\s+(\d{1,2})\s+dag(?:en)?\s+geldig/i);
    if (heeftActie) {
      if (tm) {
        var jaar = tm[3].length === 2 ? '20' + tm[3] : tm[3];
        actieTot = jaar + '-' + ('0' + tm[2]).slice(-2) + '-' + ('0' + tm[1]).slice(-2);
      } else if (tmNaam) {
        var m = maanden.indexOf(tmNaam[2].toLowerCase());
        var j = tmNaam[3] ? +tmNaam[3] : vandaag.getFullYear();
        var d = new Date(j, m, +tmNaam[1]);
        if (!tmNaam[3] && d < new Date(vandaag.getFullYear(), vandaag.getMonth(), vandaag.getDate() - 7)) d.setFullYear(j + 1);
        actieTot = isoDag(d);
      } else if (/alleen vandaag/i.test(both)) {
        actieTot = isoDag(vandaag);
      } else if (nogDagen) {
        actieTot = isoDag(new Date(vandaag.getFullYear(), vandaag.getMonth(), vandaag.getDate() + (+nogDagen[1])));
      }
    }

    var ratingMeta = el.querySelector('[itemprop="ratingValue"]');
    var rating = ratingMeta ? num(ratingMeta.getAttribute('content') || txt(ratingMeta)) : num(pick(/Beoordeeld met ([\d.]+) van de 5/i, both));
    if (rating !== null && rating > 5) rating = null;
    var countMeta = el.querySelector('[itemprop="ratingCount"]');
    var reviews = countMeta ? num(countMeta.getAttribute('content') || txt(countMeta)) : num(pick(/(\d+)\s*klantreviews/i, both));

    /* Afbeeldingen buiten beeld zijn nog een placeholder (lazy loading); de echte
       URL staat dan in data-product-image of data-src. */
    var img = el.querySelector('img');
    var holder = el.querySelector('[data-product-image]');
    var image = (holder && holder.getAttribute('data-product-image')) ||
      (img && (img.getAttribute('data-src') || img.currentSrc || img.src)) || null;
    if (image && (/^data:/.test(image) || /placeholder/i.test(image))) image = null;

    products.push({
      id: id,
      name: name,
      url: url,
      image: image ? new URL(image, location.href).href : null,
      brand: el.getAttribute('data-brand'),
      category: el.getAttribute('data-category') || pageCategory,
      ean: el.getAttribute('data-ean'),
      price: price,
      oldPrice: oldPrice,
      clubPrice: clubPrice,
      discountPct: discountPct,
      promo: promo,
      actieTot: actieTot,
      fromPrice: /\bvanaf\b/i.test(sr),
      rating: rating,
      reviews: reviews,
      availability: el.getAttribute('data-state')
    });
  });

  if (!products.length) {
    alert('Karwei Scraper: geen producten gevonden op deze pagina.\nOpen een zoekresultaat- of categoriepagina met producten.');
    return;
  }

  var payload = {
    source: { url: location.href, title: document.title, scrapedAt: new Date().toISOString() },
    products: products
  };
  var w = window.open(BASE + '/import.html', 'karweiScraperImport', 'width=460,height=520');
  if (!w) {
    alert('Karwei Scraper: de pop-up werd geblokkeerd. Sta pop-ups toe voor karwei.nl en probeer opnieuw.');
    return;
  }
  var sent = false;
  function onMsg(e) {
    if (e.origin !== BASE || e.data !== 'karwei-scraper-ready' || sent) return;
    sent = true;
    w.postMessage({ type: 'karwei-scraper-import', payload: payload }, BASE);
    window.removeEventListener('message', onMsg);
  }
  window.addEventListener('message', onMsg);
})();
