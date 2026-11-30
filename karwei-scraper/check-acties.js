/*
 * Actiecontrole los uitvoeren, bijv. elke maandag via Windows Taakplanner.
 *
 *   node check-acties.js
 *
 * Draait de scraper-server, dan vraagt dit script de server om te controleren (zodat de
 * server geen oude gegevens terugschrijft). Draait hij niet, dan past het script het
 * databestand zelf aan. Het verslag staat daarna in het dashboard.
 */
const fs = require('fs');
const path = require('path');
const { controleerActies } = require('./acties');

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, 'data'), 'products.json');

function samenvatting(v) {
  return `Actiecontrole ${new Date(v.t).toLocaleString('nl-NL')}: ${v.metActie} acties, ` +
    `${v.verlopen.length} verlopen (verwijderd), ${v.onzeker.length} al 7+ dagen niet gecontroleerd` +
    (v.paginas.length ? `, ${v.paginas.length} pagina('s) om opnieuw te bekijken` : '');
}

async function main() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/api/acties/controleer`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
    });
    if (r.ok) {
      console.log(samenvatting(await r.json()) + ' (via de draaiende server)');
      return;
    }
  } catch {
    /* server draait niet: zelf het bestand aanpassen */
  }
  if (!fs.existsSync(DATA_FILE)) {
    console.log('Nog geen productdata gevonden; niets te controleren.');
    return;
  }
  const db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  db.products = db.products || {};
  const v = controleerActies(db);
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, DATA_FILE);
  console.log(samenvatting(v));
}

main().catch((e) => {
  console.error('Actiecontrole mislukt:', e.message);
  process.exit(1);
});
