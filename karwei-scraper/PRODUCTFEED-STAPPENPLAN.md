# Stappenplan: alle Karwei-producten via een productfeed

Doel: een officieel productbestand (feed) met het hele Karwei-assortiment, dat je
importeert met de knop **Feed importeren** in het dashboard.

## Eerst: de stand van zaken (gecontroleerd op 30 november 2026)

- **TradeTracker:** het affiliate-overzicht van affi.io vermeldt een Karwei.nl-programma
  op TradeTracker (Nederland, 30 dagen cookie), maar met de status **gesloten**.
  Bron: https://affi.io/m/karwei-nl
  Deze pagina kan verouderd zijn; alleen TradeTracker zelf weet de actuele status.
- **Daisycon:** bij het zoeken vond ik **geen** Karwei-campagne in de campagnelijst van
  Daisycon (wel andere klus- en tuinwinkels, zoals Fixami en Voordeelmarkt).
  Bron: zoekresultaten op daisycon.com, bijv. https://daisycon.com/nl/campagnes/20758-voordeelmarkt-nl
- **Awin:** geen Karwei-programma gevonden.

Kortom: het is **niet zeker** dat je de Karwei-feed kunt krijgen. Probeer het met de
stappen hieronder; lukt het niet, kijk dan bij "Als het niet lukt".

## Stappen

1. **Account aanmaken bij TradeTracker** als publisher (gratis): https://tradetracker.com
   Je hebt hiervoor een eigen website of project nodig om op te geven; je schoolproject
   kan dat zijn, vermeld eerlijk waarvoor je het gebruikt.
2. Zoek na goedkeuring van je account in de lijst met campagnes naar **Karwei**.
   - Staat de campagne open: vraag deelname aan en wacht op goedkeuring door Karwei.
   - Staat hij gesloten of ontbreekt hij: ga naar "Als het niet lukt".
3. Open bij de goedgekeurde campagne het onderdeel **productfeed** en kopieer de
   downloadlink (XML of CSV).
4. Start de scraper (`start.bat`), klik op **Feed importeren** → tabblad **Downloadlink**,
   plak de link en klik **Importeren**. Een gedownload bestand kan ook (tabblad **Bestand**).
5. Importeer de feed af en toe opnieuw om prijzen bij te werken; prijswijzigingen worden
   per product bijgehouden.

## Als het niet lukt

- **Vraag het Karwei zelf**: leg uit dat het voor een schoolproject is en vraag of je
  een productbestand mag gebruiken. Gebruik daarvoor het contactformulier of de
  klantenservice op karwei.nl.
- **Zelf aanvullen met de bookmarklet**: open de categoriepagina's die je nodig hebt en
  klik op de bladwijzer *Karwei → Scraper*. Elke klik voegt de producten van die pagina toe.
- Voor een schoolproject is een goed gevulde selectie (de huidige ruim 500 producten in
  28 categorieën) meestal genoeg om alle functies te laten zien.
