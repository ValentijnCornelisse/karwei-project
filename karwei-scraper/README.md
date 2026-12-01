# Karwei Scraper

Lokaal dashboard + bookmarklet om producten en prijzen van karwei.nl te verzamelen,
doorzoeken en te volgen in de tijd.

Karwei blokkeert geautomatiseerde verzoeken (Vercel Security Checkpoint). Daarom
scrapet deze tool niet zelf op de achtergrond: jij bezoekt de site gewoon in je
eigen browser en de bookmarklet leest de producten uit die op je scherm staan.

## Starten

Dubbelklik **`start.bat`**: die start de scraper én de Klusbot (map `..\karwei-klusbot`)
en opent http://127.0.0.1:3000. Alleen de scraper starten kan ook:

```bash
npm start
```

Er zijn geen dependencies; Node 18+ is genoeg.

## Klusbot (AI-chat)

Rechtsonder in het dashboard zit een ronde chatknop. Die opent een chatvenstertje met
de **Klusbot**, die bij je klus de juiste producten uit deze scraper aanraadt. De scraper
geeft de chat door via `/api/klusbot/*` naar de Klusbot op poort 8000. De AI is
Llama 3.1 8B, lokaal via Ollama: gratis en zonder API-sleutel. Zie
`..\karwei-klusbot\README.md`.

## Gebruik

1. Sleep de oranje knop **Karwei → Scraper** van het dashboard naar je bladwijzerbalk.
2. Open op karwei.nl een zoekresultaat- of categoriepagina (bijv. `/assortiment/l/...`).
3. Scroll naar beneden zodat alle producten geladen zijn en klik op de bladwijzer.
4. Een pop-up slaat de producten op; het dashboard ververst automatisch.

Klik later opnieuw op dezelfde pagina om prijzen bij te werken. Prijswijzigingen
worden per product bijgehouden (zie "Prijsgeschiedenis" op een kaart).

## Niet vergeten (pro-actieve aanraders)

Bij alles wat te koop is, laat het dashboard zien wat je vaak vergeet. Een paar voorbeelden:

| Je bekijkt | Niet vergeten |
|---|---|
| verf | ontvetter, schuurpapier, kwast, schilderstape, afdekfolie |
| barbecue | houtskool, aanmaakblokjes, hoes, barbecuehandschoen |
| boormachine, schroeven | boren, pluggen, bits, waterpas |
| binnendeur | deurklink, scharnieren, rolmaat |
| laminaat, PVC | ondervloer, plinten, rolmaat |
| kerstverlichting | verlengsnoer, batterijen |

- **Bovenaan de resultaten** staat bij een zoekopdracht of categorie "Ga je …? Niet vergeten:"
  met per aanrader een echt product, de prijs en waarom je het nodig hebt.
- **Op elke productkaart** staan knopjes "Niet vergeten". Een klik toont die hele categorie
  (bijv. alle boren); het groene label erboven haalt dat filter weer weg.
- **"Vraag de Klusbot"** opent de chat met je klus al ingevuld.

De regels staan in `public/aanraders.json` en gelden ook voor de Klusbot. **Elke** categorie
in de winkel valt onder een regel, of staat bewust onder `zonderAanraders` met een reden
(bijv. een elektrische kachel hoort niet aan een verlengsnoer). De tests van de Klusbot
controleren dat, en dat elke aanrader een echt product vindt. Verzamel je een nieuwe
categorie, dan meldt de test welke regel er nog bij moet.

## Volledig assortiment via een productfeed

Let op: het Karwei-affiliateprogramma (TradeTracker) staat volgens een
affiliate-overzicht mogelijk **gesloten** (https://affi.io/m/karwei-nl); bij Daisycon
is geen Karwei-campagne gevonden. Zie `PRODUCTFEED-STAPPENPLAN.md` voor de actuele
stand, bronnen en alternatieven. Lukt het wel om een feed te krijgen:

1. Kies bij het programma "Productfeed" en kopieer de downloadlink of download het bestand.
2. Klik in het dashboard op **Feed importeren** en kies het bestand of plak de link.

Ondersteund: XML, CSV/TSV (elk scheidingsteken), JSON en gzip (`.gz`). ZIP eerst
uitpakken. De kolommen (naam, prijs, oude prijs, link, afbeelding, merk, categorie,
EAN) worden automatisch herkend; na de import zie je welke kolommen gebruikt zijn.
Affiliate-links worden waar mogelijk terugvertaald naar de gewone karwei.nl-link,
zodat producten uit de feed en uit de bookmarklet niet dubbel voorkomen.

Importeer dezelfde feed later opnieuw om prijswijzigingen bij te houden.

## Actiecontrole (elke maandag)

Kloppen de acties nog? Elke maandag om 09:00 draait de Windows-taak
**"Karwei acties controleren"** (`check-acties.bat`). Staat je laptop dan uit, dan doet
de server het zodra hij weer start. Je kunt ook in het dashboard op **Nu controleren** klikken.

- Acties met een verstreken einddatum ("t/m 22-11-2026", "alleen vandaag", "nog 3 dagen")
  worden als verlopen gemarkeerd: de actieprijs verdwijnt, de normale prijs blijft.
- Acties die 7 dagen of langer niet opnieuw op karwei.nl gezien zijn, worden gemeld met
  de pagina's die je opnieuw kunt bekijken met de bookmarklet.
- De controle haalt zelf niets van karwei.nl op (Karwei blokkeert dat); opnieuw bekijken
  doe je met de bookmarklet.
- Verslag: bovenaan het dashboard en in `data\actiecontrole.log`.
- Taak verwijderen: `schtasks /Delete /TN "Karwei acties controleren" /F`

## Wat wordt opgeslagen

Naam, link, afbeelding, merk, categorie, EAN, prijs, oude prijs, Club Karwei-prijs,
kortingspercentage/actie, beoordeling, aantal reviews en beschikbaarheid, plus
een prijsgeschiedenis. Alles staat in `data/products.json` en is te exporteren
als CSV (puntkomma-gescheiden, opent direct goed in Nederlandse Excel).

## Bestanden

- `server.js` – Node-server (API + statische bestanden), luistert alleen op 127.0.0.1
- `feed.js` – leest productfeeds (XML, CSV, JSON, gzip) en herkent de kolommen
- `acties.js` – de actiecontrole (verlopen en lang niet gecontroleerde acties)
- `check-acties.js`, `check-acties.bat` – draaien de actiecontrole los (Windows-taak)
- `start.bat` – start de scraper en de Klusbot samen
- `public/bookmarklet.src.js` – de scraper die in je browser op karwei.nl draait
- `public/import.html` – pop-up die de data van de bookmarklet ontvangt
- `public/index.html`, `app.js`, `style.css` – het dashboard (organische stijl: zachte
  vormen, warme kleuren en rustige animaties; minder beweging als je systeem dat vraagt)
- `public/aanraders.json` – welke producten je bij welke klus niet moet vergeten

Gebruik het voor persoonlijk gebruik en houd rekening met de voorwaarden van Karwei.
