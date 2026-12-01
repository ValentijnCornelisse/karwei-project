# Karwei Klusbot

Een AI-chatbot (LangGraph + LangChain) die bij jouw klus de juiste producten
aanraadt. Standaard gebruikt hij **Llama 3.1 8B**, lokaal op je eigen computer via
**Ollama**: gratis en zonder API-sleutel. De producten komen uit de **Karwei Scraper**
(`..\karwei-scraper\data\products.json`); verzamel je daar meer producten, dan ziet
de bot die meteen.

## Starten

1. Zorg dat **Ollama** draait (lama-icoon in het systeemvak; anders starten via het Startmenu).
2. Download het model één keer:

   ```bash
   ollama pull llama3.1:8b
   ```

3. Dubbelklik `start.bat` in de map **`karwei-scraper`**: die start de scraper én de
   Klusbot. De chat zit rechtsonder in het dashboard (ronde oranje knop).
   Alleen de Klusbot los starten kan met `start.bat` in deze map (http://127.0.0.1:8000).

Op een laptop zonder losse videokaart rekent Llama op de processor: een antwoord kan
daardoor een halve tot enkele minuten duren. Wil je het sneller (maar minder slim),
zet dan in `.env`: `KLUSBOT_MODEL=llama3.2:3b` en voer `ollama pull llama3.2:3b` uit.

## Hoe het werkt

```
START ──> plannen ──(klus vaag?)── ja ──> vragen stellen ──> END
             │ nee
             v
          zoeken   (code zoekt ELK onderdeel op met de tool zoek_producten)
             v
          kiezen   (taalmodel kiest per onderdeel één product + aantal)
             v
          opmaken  (code: namen, prijzen, Club Karwei-prijzen en totaal uit de data) ──> END
```

- **`agent.py`** – de LangGraph-graaf (`StateGraph` met een eigen `KlusState`):
  - `plannen`: het taalmodel bedenkt de onderdelen met een zoekterm (gestructureerde
    JSON via `with_structured_output`), of stelt vragen als de klus vaag is. Het krijgt
    de categorieën uit de data mee, zodat het woorden kiest die de winkel gebruikt.
  - `zoeken`: de code roept de LangChain-tool `zoek_producten` aan voor elk onderdeel
  - `kiezen`: het taalmodel kiest per onderdeel één product en het aantal (JSON)
  - opmaken in code: prijzen en totaal komen uit de data, dus het model kan geen
    prijzen of producten verzinnen; onbekende ID's, dubbele keuzes per onderdeel en
    "50 × een doos van 50 stuks" worden automatisch gecorrigeerd
  - `MemorySaver` onthoudt elk gesprek per `thread_id`, zodat je kunt doorvragen
- **`aanraders.py`** – pro-actief, voor alles wat te koop is: onder de lijst komt een blok
  **"Niet vergeten"** met wat je vaak vergeet, met echte producten en prijzen. Dat werkt op
  de woorden in de vraag (schilderen → ontvetter en schuurpapier) én op de categorie van
  elk gekozen product (barbecue → houtskool, boormachine → boren en pluggen, binnendeur →
  klink en scharnieren). Wat al op de lijst staat, wordt niet dubbel aangeraden. Stelt de
  bot eerst vragen, dan noemt hij deze spullen alvast. De regels staan in
  `..\karwei-scraper\public\aanraders.json`, zodat het dashboard dezelfde lijst gebruikt.
  Dit is code, geen taalmodel: zo wordt het nooit vergeten en kost het geen rekentijd.
- **Waarom deze opzet?** Een klein model als Llama 8B roept tools onbetrouwbaar aan en
  verzint prijzen. Daarom doet het model hier alleen het denkwerk; zoeken en rekenen
  doet de code.
- **Beperking:** het advies (welke producten, hoeveel stuks) blijft het werk van een
  klein AI-model en kan fouten bevatten. Controleer maten en aantallen altijd zelf.
- **`products.py`** – leest en doorzoekt de scraperdata (ook enkelvoud/meervoud en
  samengestelde woorden: "plank" vindt "tuinplanken", "schroeven" vindt "schroef").
- **`app.py`** – FastAPI-server met `/api/status`, `/api/chat` en de chatpagina
  (`static/index.html`). Product-ID's die de bot noemt (bijv. `[B123456]`) worden als
  productkaart getoond. Draait Ollama niet of ontbreekt het model, dan zegt de chat dat.

## Testen

```bash
.venv\Scripts\python test_klusbot.py
```

Test de zoekfunctie, de LangGraph-flow (met een nepmodel, inclusief geheugen), de
web-API en de instellingen. Is Llama gedownload, dan volgt ook een **echte test** met
Llama (gratis, lokaal): een klusvraag waarbij de bot moet zoeken en antwoorden.

## Instellingen (`.env`, optioneel)

Kopieer `.env.example` naar `.env` om iets te wijzigen.

| Variabele | Standaard | Betekenis |
|---|---|---|
| `KLUSBOT_PROVIDER` | `ollama` | `ollama` (Llama, gratis) of `anthropic` (Claude, betaald) |
| `KLUSBOT_MODEL` | `llama3.1:8b` | ander model, bijv. `llama3.2:3b` |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | adres van Ollama |
| `ANTHROPIC_API_KEY` | – | alleen nodig bij `KLUSBOT_PROVIDER=anthropic` |
| `PRODUCTS_FILE` | `..\karwei-scraper\data\products.json` | ander productbestand |
| `PORT` | `8000` | poort van de website |
