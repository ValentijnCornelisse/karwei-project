"""De Klusbot: een LangGraph-agent die bij een klus de juiste Karwei-producten zoekt.

Graaf (plannen -> zoeken -> kiezen -> opmaken):

    START ──> plannen ──(klus vaag?)── ja ──> vragen stellen ──> END
                 │ nee
                 v
              zoeken  (code zoekt ELK onderdeel op met de tool zoek_producten)
                 │
                 v
              kiezen  (taalmodel kiest per onderdeel één product + aantal)
                 │
                 v
              opmaken (code: namen, prijzen, Club Karwei-prijzen en totaal uit de data) ──> END

Waarom zo? Kleine modellen zoals Llama 8B vergeten vaak om (vaak genoeg) te zoeken en
verzinnen prijzen. Hier doet het model alleen het denkwerk (welke onderdelen, welke keuze,
hoeveel stuks), en geeft dat als gestructureerde JSON. Zoeken en rekenen doet de code.

Een MemorySaver-checkpointer onthoudt het gesprek per thread_id, zodat je kunt doorvragen.
"""

from __future__ import annotations

import math
import os
import re
from typing import Optional

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_core.tools import tool
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from pydantic import BaseModel, Field

import aanraders
import products

# Standaard: Llama, lokaal via Ollama (gratis, geen API-sleutel nodig).
# Met KLUSBOT_PROVIDER=anthropic in .env gebruik je Claude (betaald, sleutel nodig).
PROVIDER = os.getenv("KLUSBOT_PROVIDER", "ollama").lower()
MODEL = os.getenv("KLUSBOT_MODEL", "llama3.1:8b" if PROVIDER == "ollama" else "claude-opus-5-5")
OLLAMA_URL = os.getenv("OLLAMA_HOST", "http://127.0.0.1:11434")

PLAN_PROMPT = """Je bent een ervaren klusadviseur van een bouwmarkt. Je krijgt het gesprek
met de KLANT. Maak een plan in JSON.

- Is de klus te vaag om producten te kiezen (geen maten of aantallen, of onduidelijk wat de
  klant wil)? Zet dan 1 tot 3 korte vragen in "vragen" en laat "onderdelen" leeg.
- Anders: zet in "onderdelen" 3 tot 6 dingen die de klant moet kopen. Denk aan het
  hoofdmateriaal, de bevestiging (bijv. palen, schroeven, beslag), de afwerking (bijv. verf
  of beits) en eventueel gereedschap. Geef per onderdeel:
  - naam: wat het is, in gewone woorden
  - zoekterm: 1 of 2 woorden om het in de winkel te vinden (enkelvoud). Gebruik waar het
    kan een woord uit de CATEGORIEËN IN DE WINKEL, bijvoorbeeld "vlonderplank" of "tuinpaal".
"""

KIES_PROMPT = """Je bent een ervaren klusadviseur van een bouwmarkt. Je krijgt de vraag van
de KLANT en per onderdeel de producten die de winkel heeft. Maak de boodschappenlijst in JSON.

- regels: kies per onderdeel precies ÉÉN product dat er echt bij past, met het aantal en
  een korte reden (max. 10 woorden). Past niets bij een onderdeel, sla het dan over en zet
  het in "ontbreekt". Kies een product alleen voor het onderdeel waar het onder staat.
- Bereken het aantal met de maten uit de productnaam en de vraag van de klant. Voorbeeld:
  5 meter schutting met schermen van 180 cm breed: 5 / 1,8 = 2,8, dus 3 schermen; palen
  komen tussen en naast elk scherm: 3 schermen = 4 palen.
- Palen moeten ongeveer 60 tot 90 cm langer zijn dan de schutting hoog is (dat deel gaat
  de grond in). Kies dus geen korte palen voor een hoge schutting.
- Staat er in de naam een verpakking (bijv. "50 stuks"), dan is het aantal het aantal
  verpakkingen, niet het aantal losse schroeven.
- Gebruik alleen product_id's uit de lijst. Verzin niets.
- kluswijzers: 2 of 3 korte, praktische tips voor deze klus.
"""


# ---------------------------------------------------------------------------
# De zoektool (LangChain-tool; wordt door de zoek-node voor elk onderdeel aangeroepen)
# ---------------------------------------------------------------------------

def compact(p: dict) -> dict:
    """Alleen wat het model nodig heeft: kortere invoer = veel sneller op een laptop-processor.
    Links en afbeeldingen voor de productkaarten komen later rechtstreeks uit de data."""
    uit = {"product_id": p["id"], "naam": p["naam"], "prijs": p.get("prijs")}
    if p.get("club_karwei_prijs"):
        uit["club_karwei_prijs"] = p["club_karwei_prijs"]
    return uit


def schoon_id(product_id: str) -> str:
    """'[B176216]' of ' b176216 ' -> 'B176216' (modellen nemen soms de haken mee)."""
    return "".join(c for c in str(product_id) if c.isalnum()).upper()


@tool
def zoek_producten(zoekterm: str) -> list[dict]:
    """Zoek producten in het assortiment. Geeft de best passende producten.

    Args:
        zoekterm: Korte zoekterm in het Nederlands van 1 of 2 woorden, bijv. "schutting" of "paal".
    """
    gevonden = products.search(zoekterm, limit=6)
    woorden = [w for w in zoekterm.lower().split() if not w.isdigit()]
    if not gevonden and len(woorden) > 1:
        # Niets met twee woorden? Probeer het belangrijkste (laatste) woord.
        gevonden = products.search(woorden[-1], limit=6)
    if not gevonden and woorden:
        # Samengesteld woord: "schuttingpaal" -> "paal", "houtschroef" -> "schroef".
        woord = woorden[-1]
        for i in range(2, len(woord) - 3):
            gevonden = products.search(woord[i:], limit=6)
            if gevonden:
                break
    return [compact(p) for p in gevonden]


TOOLS = [zoek_producten]


# ---------------------------------------------------------------------------
# Gestructureerde uitvoer van het model
# ---------------------------------------------------------------------------

class Onderdeel(BaseModel):
    naam: str = Field(description="Wat het is, in gewone woorden.")
    zoekterm: str = Field(description="1 of 2 woorden om het te vinden, enkelvoud.")


# Velden zonder standaardwaarde zijn VERPLICHT in het JSON-schema. Dat is nodig: met
# optionele velden laat Llama de belangrijkste lijst soms gewoon weg.
class Plan(BaseModel):
    onderdelen: list[Onderdeel] = Field(description="3 tot 6 onderdelen; leeg als je vragen stelt.")
    vragen: list[str] = Field(description="Vragen als de klus te vaag is; anders leeg.")


class LijstRegel(BaseModel):
    product_id: str = Field(description="De product_id uit de lijst.")
    aantal: int = Field(ge=1, le=1000, description="Hoeveel stuks de klant nodig heeft.")
    reden: str = Field(default="", description="Korte reden, max. 10 woorden.")


class Afronding(BaseModel):
    regels: list[LijstRegel] = Field(description="Per onderdeel één gekozen product met aantal.")
    ontbreekt: list[str] = Field(description="Onderdelen waarvoor niets past; anders leeg.")
    kluswijzers: list[str] = Field(description="2 of 3 korte tips.")


class KlusState(MessagesState):
    plan: Optional[dict]
    resultaten: Optional[list]


# ---------------------------------------------------------------------------
# Rekenen en opmaken (code, niet het model)
# ---------------------------------------------------------------------------

def euro(bedrag: float) -> str:
    """12345.5 -> '€ 12.345,50'"""
    return "€ " + f"{bedrag:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def verpakkingen(naam: str, aantal: int) -> int:
    """Kleine modellen vragen vaak '50 x' een doos van 50 stuks. Is het aantal minstens
    zo groot als de verpakking, dan rekenen we het om naar aantal verpakkingen."""
    m = re.search(r"(\d+)\s*(?:stuks|st\.|stuk)\b", naam.lower())
    if m and int(m.group(1)) > 1 and aantal >= int(m.group(1)):
        return math.ceil(aantal / int(m.group(1)))
    return aantal


def bereken(regels: list[LijstRegel | dict]) -> dict:
    """Rekent de boodschappenlijst uit met prijzen uit de data. Onbekende ID's vallen weg,
    en hetzelfde product twee keer wordt samengevoegd."""
    per_id: dict[str, dict] = {}
    onbekend = []
    for r in regels:
        r = r if isinstance(r, LijstRegel) else LijstRegel(**r)
        p = products.get(schoon_id(r.product_id))
        if not p or p.get("prijs") is None:
            onbekend.append(r.product_id)
            continue
        aantal = verpakkingen(p["naam"], r.aantal)
        if p["id"] in per_id:
            per_id[p["id"]]["aantal"] += aantal
        else:
            per_id[p["id"]] = {"product": p, "aantal": aantal, "reden": r.reden.strip()}
    lijst, totaal, totaal_club = [], 0.0, 0.0
    for regel in per_id.values():
        p, n = regel["product"], regel["aantal"]
        regel["subtotaal"] = round(p["prijs"] * n, 2)
        if p.get("club_karwei_prijs"):
            regel["club_subtotaal"] = round(p["club_karwei_prijs"] * n, 2)
        totaal += regel["subtotaal"]
        totaal_club += regel.get("club_subtotaal", regel["subtotaal"])
        lijst.append(regel)
    return {"regels": lijst, "totaal": round(totaal, 2), "totaal_club": round(totaal_club, 2), "onbekend": onbekend}


def opmaak_aanraders(extra: list[dict], totaal: float | None = None) -> list[str]:
    """Het blok 'Niet vergeten': pro-actieve aanraders (bijv. ontvetter bij schilderen)."""
    if not extra:
        return []
    uit = ["\n## Niet vergeten"]
    for a in extra:
        p = a["product"]
        uit.append(f"- **{a['naam']}**: {p['naam']} [{p['id']}], {euro(p['prijs'])}\n  {a['waarom']}")
    if totaal is not None:
        uit.append(f"\nTotaal met deze aanraders: {euro(totaal + sum(a['product']['prijs'] for a in extra))}")
    return uit


def opmaak(afronding: Afronding, ontbreekt_extra: list[str] | None = None, extra: list[dict] | None = None) -> str:
    """Maakt het eindantwoord. Alle namen en bedragen komen uit de data, niet uit het model.
    extra: pro-actieve aanraders uit aanraders.py (worden apart getoond, 1 stuk per stuk)."""
    lijst = bereken(afronding.regels)
    ontbreekt = list(dict.fromkeys([*(ontbreekt_extra or []), *afronding.ontbreekt]))
    if not lijst["regels"]:
        tekst = "Sorry, ik vond in de verzamelde producten niets dat bij deze klus past."
        if ontbreekt:
            tekst += " Niet gevonden: " + ", ".join(ontbreekt) + "."
        tekst += " Kun je de klus iets anders omschrijven?"
        return "\n".join([tekst, *opmaak_aanraders(extra or [])])
    uit = ["## Boodschappenlijst"]
    for r in lijst["regels"]:
        p = r["product"]
        regel = f"- **{r['aantal']} × {p['naam']}** [{p['id']}]: {euro(p['prijs'])} per stuk = {euro(r['subtotaal'])}"
        if "club_subtotaal" in r:
            regel += f" (met Club Karwei {euro(r['club_subtotaal'])})"
        if r["reden"]:
            regel += f"\n  {r['reden']}"
        uit.append(regel)
    uit.append(f"\n**Totaal: {euro(lijst['totaal'])}**")
    if lijst["totaal_club"] < lijst["totaal"]:
        uit.append(f"Met Club Karwei: {euro(lijst['totaal_club'])}")
    if ontbreekt:
        uit.append("\nNiet in de verzamelde producten gevonden: " + ", ".join(ontbreekt) + ".")
    if lijst["onbekend"]:
        uit.append(f"\nLet op: {len(lijst['onbekend'])} gekozen product(en) bestaan niet in de data en zijn weggelaten.")
    uit += opmaak_aanraders(extra or [], lijst["totaal"])
    if afronding.kluswijzers:
        uit.append("\n## Kluswijzers")
        uit += [f"- {k}" for k in afronding.kluswijzers[:4]]
    uit.append("\nControleer maten en aantallen zelf: dit advies is gemaakt door een AI-model.")
    return "\n".join(uit)


def gesprek_als_tekst(berichten, max_berichten: int = 12) -> str:
    """Het gesprek als overzichtelijke tekst; kleine modellen begrijpen dat beter."""
    regels = []
    for m in berichten[-max_berichten:]:
        if m.type == "human":
            regels.append(f"KLANT: {m.text}")
        elif m.type == "ai" and m.text.strip():
            regels.append(f"ADVISEUR: {m.text.strip()[:800]}")
    return "\n".join(regels)


def klant_tekst(berichten) -> str:
    """Alleen wat de klant zelf schreef (om de klus te herkennen voor de aanraders)."""
    return " ".join(m.text for m in berichten if m.type == "human")


# ---------------------------------------------------------------------------
# Taalmodel
# ---------------------------------------------------------------------------

def make_llm():
    """Het taalmodel: Llama via Ollama (standaard) of Claude via Anthropic."""
    if PROVIDER == "ollama":
        from langchain_ollama import ChatOllama

        # Lage temperature: een adviseur moet feitelijk blijven.
        # num_ctx 8192: ruimte voor het gesprek en de zoekresultaten.
        return ChatOllama(model=MODEL, base_url=OLLAMA_URL, temperature=0.2, num_ctx=8192)
    return make_claude()


def make_claude():
    """Claude via langchain-anthropic (optie, betaald).

    - Server-side fallback staat aan: weigert het model een verzoek (stop_reason "refusal"),
      dan probeert de API het automatisch met een geschikt ander model.
    - Geen temperature of thinking-instellingen: Claude Opus 5.5 denkt altijd adaptief en
      weigert sampling-parameters.
    """
    from langchain_anthropic import ChatAnthropic

    return ChatAnthropic(
        model=MODEL if PROVIDER == "anthropic" else "claude-opus-5-5",
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        model_kwargs={"fallbacks": "default"},
    )


# ---------------------------------------------------------------------------
# De graaf
# ---------------------------------------------------------------------------

def build_graph(llm=None, checkpointer=None, planner=None, kiezer=None):
    """planner(tekst) -> Plan en kiezer(tekst) -> Afronding. Standaard het taalmodel met
    gestructureerde uitvoer (json_schema); in de tests nepversies."""
    if planner is None or kiezer is None:
        llm = llm or make_llm()
        plan_model = llm.with_structured_output(Plan, method="json_schema")
        kies_model = llm.with_structured_output(Afronding, method="json_schema")
        planner = planner or (lambda t: plan_model.invoke([SystemMessage(PLAN_PROMPT), HumanMessage(t)]))
        kiezer = kiezer or (lambda t: kies_model.invoke([SystemMessage(KIES_PROMPT), HumanMessage(t)]))

    def plannen(state: KlusState):
        # De categorieën uit de data helpen het model zoektermen te kiezen die de winkel
        # echt gebruikt ("vlonderplank" in plaats van "houten planken").
        categorieen = sorted({c["categorie"].split("/")[-1] for c in products.categories()})
        tekst = gesprek_als_tekst(state["messages"]) + "\n\nCATEGORIEËN IN DE WINKEL: " + ", ".join(categorieen)
        plan = planner(tekst)
        plan = plan if isinstance(plan, Plan) else Plan(**plan)
        if plan.vragen and not plan.onderdelen:
            vragen = "\n".join(f"{i}. {v}" for i, v in enumerate(plan.vragen[:3], 1))
            tekst = "Om je goed te helpen heb ik nog een paar vragen:\n" + vragen
            # Pro-actief: ook als de klus nog vaag is, noemen we alvast wat je vaak vergeet.
            tip = aanraders.tip_tekst(klant_tekst(state["messages"]))
            if tip:
                tekst += "\n\n" + tip
            return {"plan": plan.model_dump(), "messages": [AIMessage(tekst)]}
        return {"plan": plan.model_dump()}

    def na_plannen(state: KlusState):
        return "zoeken" if (state.get("plan") or {}).get("onderdelen") else END

    def zoeken(state: KlusState):
        resultaten = []
        for o in state["plan"]["onderdelen"][:6]:
            resultaten.append({"onderdeel": o["naam"], "zoekterm": o["zoekterm"],
                               "producten": zoek_producten.invoke({"zoekterm": o["zoekterm"]})})
        return {"resultaten": resultaten}

    def kiezen(state: KlusState):
        regels = [gesprek_als_tekst(state["messages"]), "", "ONDERDELEN EN PRODUCTEN IN DE WINKEL:"]
        for r in state["resultaten"]:
            regels.append(f"### {r['onderdeel']}")
            regels += [f"- {p['product_id']}: {p['naam']} (€ {p['prijs']})" for p in r["producten"]] or ["- (niets gevonden)"]
        keuze = kiezer("\n".join(regels))
        keuze = keuze if isinstance(keuze, Afronding) else Afronding(**keuze)
        # Per onderdeel maar één product: het model kiest soms twee varianten van hetzelfde.
        onderdeel_van = {p["product_id"]: i for i, r in enumerate(state["resultaten"]) for p in r["producten"]}
        gehad, gefilterd = set(), []
        for regel in keuze.regels:
            o = onderdeel_van.get(schoon_id(regel.product_id), f"los-{regel.product_id}")
            if o not in gehad:
                gehad.add(o)
                gefilterd.append(regel)
        keuze.regels = gefilterd
        # "ontbreekt" mag alleen onderdeelnamen bevatten (Llama zet er soms product-ID's in),
        # en alleen onderdelen waarvoor geen product is gekozen.
        namen = {r["onderdeel"].lower(): r["onderdeel"] for r in state["resultaten"]}
        gekozen_onderdelen = {state["resultaten"][o]["onderdeel"] for o in gehad if isinstance(o, int)}
        keuze.ontbreekt = [namen[o.lower()] for o in keuze.ontbreekt
                           if o.lower() in namen and namen[o.lower()] not in gekozen_onderdelen]
        leeg = [r["onderdeel"] for r in state["resultaten"] if not r["producten"]]
        # Pro-actief: wat de klant bij deze klus vaak vergeet (bijv. ontvetter en schuurpapier
        # bij schilderen). Wat al op de lijst staat, slaan we over.
        # Dat werkt voor alles wat te koop is: op de woorden in de vraag én op de categorie
        # van elk gekozen product (barbecue -> houtskool, boormachine -> boren en pluggen).
        gekozen = [p for p in (products.get(schoon_id(x.product_id)) for x in keuze.regels) if p]
        al_gekozen = [r["onderdeel"] for r in state["resultaten"]] + [o["zoekterm"] for o in state["plan"]["onderdelen"]]
        al_gekozen += [p["naam"] for p in gekozen]
        extra = aanraders.aanraders_voor(klant_tekst(state["messages"]), al_gekozen,
                                         [p.get("categorie") or "" for p in gekozen])
        return {"messages": [AIMessage(opmaak(keuze, leeg, extra))]}

    graaf = StateGraph(KlusState)
    graaf.add_node("plannen", plannen)
    graaf.add_node("zoeken", zoeken)
    graaf.add_node("kiezen", kiezen)
    graaf.add_edge(START, "plannen")
    graaf.add_conditional_edges("plannen", na_plannen, {"zoeken": "zoeken", END: END})
    graaf.add_edge("zoeken", "kiezen")
    graaf.add_edge("kiezen", END)
    return graaf.compile(checkpointer=checkpointer or MemorySaver())
