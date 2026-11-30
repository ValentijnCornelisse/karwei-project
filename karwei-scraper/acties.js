/*
 * Actiecontrole: kloppen de acties (korting, Club Karwei-prijs, oude prijs) nog?
 *
 * Wat het WEL doet (zonder karwei.nl te benaderen):
 *  - Acties met een einddatum ("t/m 22-11-2026") die voorbij is, worden als verlopen
 *    gemarkeerd: de actieprijs verdwijnt en de normale prijs blijft over.
 *  - Acties die al 7 dagen of langer niet opnieuw op de site zijn gezien, worden als
 *    "onzeker" gemeld, met de Karwei-pagina's die je opnieuw kunt bekijken.
 *
 * Wat het NIET doet: zelf karwei.nl ophalen. Karwei blokkeert geautomatiseerde verzoeken;
 * opnieuw bekijken doe je met de bookmarklet op de genoemde pagina's.
 */

const ONZEKER_NA_DAGEN = 7;

const heeftActie = (p) => !!(p.promo || p.clubPrice || p.oldPrice || p.discountPct);

const dagenTussen = (vanIso, tot) => Math.floor((tot - new Date(vanIso)) / 86400000);

/**
 * Controleert alle acties in db.products en schrijft het verslag in db.actiecontrole.
 * Past db aan (verlopen acties worden gewist) en geeft het verslag terug.
 */
function controleerActies(db, nu = new Date()) {
  const vandaag = nu.toISOString().slice(0, 10);
  const verslag = { t: nu.toISOString(), metActie: 0, verlopen: [], onzeker: [], paginas: [] };

  for (const p of Object.values(db.products)) {
    if (!heeftActie(p)) continue;
    verslag.metActie++;

    if (p.actieTot && p.actieTot < vandaag) {
      p.verlopenActie = {
        promo: p.promo, clubPrice: p.clubPrice, oldPrice: p.oldPrice,
        discountPct: p.discountPct, actieTot: p.actieTot,
      };
      p.promo = p.clubPrice = p.oldPrice = p.discountPct = null;
      p.actieVerlopenOp = vandaag;
      verslag.verlopen.push({ id: p.id, naam: p.name, actieTot: p.actieTot });
      continue;
    }

    const laatst = p.actieGecontroleerd || p.lastSeen || p.firstSeen;
    const dagen = laatst ? dagenTussen(laatst, nu) : Infinity;
    if (dagen >= ONZEKER_NA_DAGEN) {
      verslag.onzeker.push({ id: p.id, naam: p.name, bron: p.bron || null, dagen, actieTot: p.actieTot || null });
    }
  }

  // Welke Karwei-pagina's moet je opnieuw bekijken (met de bookmarklet)?
  const perPagina = new Map();
  for (const o of verslag.onzeker) {
    if (!o.bron) continue;
    perPagina.set(o.bron, (perPagina.get(o.bron) || 0) + 1);
  }
  verslag.paginas = [...perPagina].map(([url, aantal]) => ({ url, aantal })).sort((a, b) => b.aantal - a.aantal);
  verslag.zonderPagina = verslag.onzeker.filter((o) => !o.bron).length;

  db.actiecontrole = verslag;
  return verslag;
}

/** Moet er vandaag gecontroleerd worden? Elke maandag, of als de vorige controle >7 dagen oud is. */
function controleNodig(db, nu = new Date()) {
  const vorige = db.actiecontrole && db.actiecontrole.t;
  if (!vorige) return true;
  if (vorige.slice(0, 10) === nu.toISOString().slice(0, 10)) return false; // vandaag al gedaan
  return nu.getDay() === 1 || dagenTussen(vorige, nu) >= 7; // 1 = maandag
}

module.exports = { controleerActies, controleNodig, heeftActie, ONZEKER_NA_DAGEN };
