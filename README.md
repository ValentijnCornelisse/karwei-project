# Karwei-project: scraper + Klusbot

Schoolproject. Het bestaat uit twee delen die samenwerken:

| Map | Wat | Techniek |
|---|---|---|
| [`karwei-scraper`](karwei-scraper/README.md) | Lokaal dashboard dat producten, prijzen en acties van karwei.nl verzamelt en bijhoudt | Node.js (zonder dependencies), HTML/CSS/JS, bookmarklet |
| [`karwei-klusbot`](karwei-klusbot/README.md) | AI-chatbot die bij een klus de juiste producten uit de scraper aanraadt | Python, LangGraph, LangChain, FastAPI, Llama 3.1 via Ollama |

## Wat het kan

- **Producten verzamelen** met een bookmarklet in je eigen browser. Karwei blokkeert
  geautomatiseerde verzoeken, dus de tool leest alleen de pagina's die jij opent.
- **Dashboard** met zoeken, filters, prijsgeschiedenis per product en export naar CSV.
- **Productfeed importeren** (XML, CSV, JSON, gzip), met automatische kolomherkenning.
- **Actiecontrole elke maandag** via een Windows-taak. Verlopen acties worden
  gemarkeerd en acties die lang niet gecontroleerd zijn, worden gemeld.
- **Pro-actief "Niet vergeten"** voor alles wat te koop is: bij verf ook ontvetter en
  schuurpapier, bij een barbecue houtskool, bij een boormachine boren en pluggen, bij een
  deur een klink. Elke categorie in de winkel heeft een regel; een test bewaakt dat.
- **Organische, rustige vormgeving**: zachte vormen, warme kleuren en vloeiende animaties.
- **Klusbot** in een chatvenster rechtsonder in het dashboard. Het taalmodel bedenkt de
  onderdelen van een klus en kiest producten. Prijzen en totalen rekent de code uit de
  data, zodat het model geen prijzen kan verzinnen.

## Starten

Nodig: Node.js 18+, Python 3 (getest met 3.14) en [Ollama](https://ollama.com) met het
model `llama3.1:8b` (`ollama pull llama3.1:8b`).

1. Dubbelklik `karwei-scraper\start.bat`. De eerste keer installeert die de
   Python-pakketten van de Klusbot.
2. Het dashboard opent op http://127.0.0.1:3000.

De verzamelde productdata (`karwei-scraper/data/`) staat niet in deze repository. Het
dashboard begint dus leeg: vul het met de bookmarklet (zie de README van de scraper).

## Testen

```bash
cd karwei-klusbot
.venv\Scripts\python test_klusbot.py
```

## Let op

Dit is een leerproject en heeft niets met Karwei zelf te maken. Gebruik het voor
persoonlijk gebruik en houd rekening met de voorwaarden van karwei.nl.
