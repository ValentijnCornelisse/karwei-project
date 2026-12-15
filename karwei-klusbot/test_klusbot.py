"""Tests voor de Klusbot.

1. Zonder taalmodel: nepversies van "plannen" en "kiezen" doorlopen de hele LangGraph-flow
   (plannen -> zoeken -> kiezen -> opmaken), plus de web-API en de rekenlogica.
2. Met het echte Llama-model (gratis, lokaal via Ollama), als dat gedownload is:
   een klusvraag met een kwaliteitscontrole op verzonnen producten en prijzen.

Draaien:  .venv\\Scripts\\python test_klusbot.py
"""

import os
import re
import time

from fastapi.testclient import TestClient

import agent
import app as webapp
import products


def nep_graph(product_id):
    plannen = iter([
        agent.Plan(onderdelen=[{"naam": "planken", "zoekterm": "tuinplank"}, {"naam": "iets raars", "zoekterm": "xyzqqq"}], vragen=[]),
        agent.Plan(onderdelen=[], vragen=["Hoe lang wordt de schutting?"]),
    ])
    tweede = [p["product_id"] for p in agent.zoek_producten.invoke({"zoekterm": "tuinplank"}) if p["product_id"] != product_id][0]
    keuzes = iter([
        agent.Afronding(
            regels=[{"product_id": f"[{product_id}]", "aantal": 3, "reden": "stevig"},
                    {"product_id": tweede, "aantal": 2, "reden": "tweede variant, moet wegvallen"},
                    {"product_id": "BESTAATNIET", "aantal": 1}],
            ontbreekt=["B999999", "planken", "iets raars"],
            kluswijzers=["Meet eerst goed op."],
        ),
    ])
    gezien = []

    def kiezer(tekst):
        gezien.append(tekst)
        return next(keuzes)

    g = agent.build_graph(planner=lambda _t: next(plannen), kiezer=kiezer)
    g.gezien = gezien
    return g


def test_search():
    assert len(products.load_products()) > 0, "geen productdata gevonden"
    r = products.search("tuinplank", limit=3)
    assert r and all("tuinplank" in x["naam"].lower() for x in r), r
    assert products.search("schroeven"), "meervoud/enkelvoud (schroef) niet gevonden"
    assert agent.zoek_producten.invoke({"zoekterm": "grenen tuinplank"}), "zoektool vindt niets"
    assert agent.zoek_producten.invoke({"zoekterm": "schuttingpaal"}), "samengesteld woord niet opgesplitst"
    print("ok  zoeken in", len(products.load_products()), "producten")
    return r[0]["id"]


def test_graph(product_id):
    p = products.get(product_id)
    g = nep_graph(product_id)
    cfg = {"configurable": {"thread_id": "t1"}}
    out = g.invoke({"messages": [("user", "Ik wil een schutting van 5 meter")]}, cfg)
    tekst = out["messages"][-1].text
    assert product_id in g.gezien[0], "zoekresultaten niet aan het model gegeven"
    assert product_id in tekst and "Totaal" in tekst
    assert agent.euro(p["prijs"] * 3) in tekst, "subtotaal niet uit de data berekend"
    assert "weggelaten" in tekst, "onbestaand product niet gemeld"
    assert "iets raars" in tekst, "onderdeel zonder zoekresultaat niet gemeld"
    assert "moet wegvallen" not in tekst, "tweede product voor hetzelfde onderdeel niet weggefilterd"
    niet_gevonden = tekst.split("Niet in de verzamelde producten gevonden:")[1].split("\n")[0]
    assert "B999999" not in niet_gevonden and "planken" not in niet_gevonden, f"'ontbreekt' niet gefilterd: {niet_gevonden}"
    # Tweede beurt: geheugen bewaard, en bij een vage vraag komen er vragen terug.
    out2 = g.invoke({"messages": [("user", "En wat nog meer?")]}, cfg)
    assert len(out2["messages"]) == len(out["messages"]) + 2, "gespreksgeheugen werkt niet"
    assert out2["messages"][-1].text.startswith("Om je goed te helpen")
    print("ok  LangGraph: plannen -> zoeken -> kiezen -> opmaken, prijzen uit de data, geheugen, vragen")


def test_api(product_id):
    webapp._graph = nep_graph(product_id)
    c = TestClient(webapp.app)
    assert c.get("/").status_code == 200
    s = c.get("/api/status").json()
    assert s["producten"] > 0 and s["model"] == agent.MODEL and "klaar" in s
    r = c.post("/api/chat", json={"message": "Ik wil een schutting van 5 meter"}).json()
    assert r["thread_id"] and product_id in r["antwoord"]
    assert [p["id"] for p in r["producten"]][0] == product_id, "productkaart ontbreekt"
    assert c.post("/api/chat", json={"message": ""}).status_code == 422
    print("ok  web-API: /, /api/status, /api/chat met productkaarten")


def test_aanraders():
    """Pro-actief: wie gaat schilderen, krijgt ontvetter en schuurpapier aangeboden."""
    import aanraders

    verf = agent.zoek_producten.invoke({"zoekterm": "muurverf"})[0]["product_id"]
    schuur = agent.zoek_producten.invoke({"zoekterm": "schuurpapier"})[0]["product_id"]
    plannen = iter([
        agent.Plan(onderdelen=[{"naam": "muurverf", "zoekterm": "muurverf"}], vragen=[]),
        agent.Plan(onderdelen=[{"naam": "muurverf", "zoekterm": "muurverf"}, {"naam": "schuurpapier", "zoekterm": "schuurpapier"}], vragen=[]),
        agent.Plan(onderdelen=[], vragen=["Hoeveel m² muur is het?"]),
    ])
    keuzes = iter([
        agent.Afronding(regels=[{"product_id": verf, "aantal": 2}], ontbreekt=[], kluswijzers=[]),
        agent.Afronding(regels=[{"product_id": verf, "aantal": 2}, {"product_id": schuur, "aantal": 1}], ontbreekt=[], kluswijzers=[]),
    ])
    g = agent.build_graph(planner=lambda _t: next(plannen), kiezer=lambda _t: next(keuzes))

    tekst = g.invoke({"messages": [("user", "Ik wil mijn woonkamer schilderen, 40 m² muur")]},
                     {"configurable": {"thread_id": "a1"}})["messages"][-1].text
    blok = tekst.split("## Niet vergeten")[1]
    for naam in ("Ontvetter", "Schuurpapier", "Schilderstape", "Afdekfolie"):
        assert f"**{naam}**" in blok, f"{naam} niet aangeboden"
    ids = re.findall(r"\[([A-Z]\d{4,})\]", blok)
    assert ids and all(products.get(i) for i in ids), "aanrader zonder echt product"
    assert "Totaal met deze aanraders" in blok

    # Staat schuurpapier al op de lijst, dan wordt het niet nog eens aangeraden.
    tekst = g.invoke({"messages": [("user", "Ik wil een deur lakken")]},
                     {"configurable": {"thread_id": "a2"}})["messages"][-1].text
    assert "**Schuurpapier**" not in tekst.split("## Niet vergeten")[1] and "**Ontvetter**" in tekst

    # Ook bij een vage vraag komt de tip al mee.
    tekst = g.invoke({"messages": [("user", "Ik wil gaan verven")]},
                     {"configurable": {"thread_id": "a3"}})["messages"][-1].text
    assert "ontvetter" in tekst and "schuurpapier" in tekst, tekst

    # Het geldt voor alles wat te koop is: ook zonder klus-woorden in de vraag levert de
    # categorie van het gekozen product aanraders op.
    for zoek, verwacht in [("barbecue", {"Houtskool", "Aanmaakblokjes"}),
                           ("accuboormachine", {"Boren", "Pluggen"}),
                           ("binnendeur", {"Deurklink", "Scharnieren"})]:
        p = agent.zoek_producten.invoke({"zoekterm": zoek})[0]
        cat = products.get(p["product_id"])["categorie"]
        namen = {a["naam"] for a in aanraders.aanraders_voor("Wat heb ik nodig?", [p["naam"]], [cat])}
        assert verwacht <= namen, f"{zoek}: verwacht {verwacht}, kreeg {namen}"
    # Kiest het taalmodel een verkeerd product (tuinplank bij een wandplank), dan volgen de
    # aanraders de vraag van de klant en niet die verkeerde keuze.
    fout = [p for p in (products.get("B222609"), products.get("B772556")) if p]
    namen = {a["naam"] for a in aanraders.aanraders_voor(
        "Ik wil een plank aan de muur hangen. Wat heb ik nodig?",
        [p["naam"] for p in fout], [p["categorie"] for p in fout])}
    assert {"Boren", "Pluggen"} <= namen, namen
    assert not namen & {"Tuinbalken", "Worteldoek", "Buitenbeits"}, namen
    for k in aanraders.klussen():
        for w in k["woorden"]:
            re.compile(w)

    # Dekking: elke categorie in de winkel valt onder een regel (of staat bewust zonder),
    # en elke aanrader vindt een echt product.
    d = aanraders.dekking()
    assert not d["niet_gedekt"], f"categorieën zonder aanraders-regel: {d['niet_gedekt']}"
    assert not d["zonder_product"], f"aanraders zonder product: {d['zonder_product']}"
    print("ok  pro-actief: schilderen, barbecue, boren, deuren ...; alle", len({p.get('category') for p in products.load_products()}),
          "categorieën gedekt; geen dubbele; tip bij vragen")


def test_llama_config():
    from langchain_ollama import ChatOllama

    llm = agent.make_llm()
    assert agent.PROVIDER == "ollama" and isinstance(llm, ChatOllama), "standaard is niet Ollama"
    assert llm.model == agent.MODEL == "llama3.1:8b"
    print(f"ok  Llama-instelling: {agent.MODEL} via Ollama")


def test_bereken(product_id):
    p = products.get(product_id)
    uit = agent.bereken([{"product_id": f"[{product_id}]", "aantal": 3}, {"product_id": product_id, "aantal": 1},
                         {"product_id": "BESTAATNIET", "aantal": 1}])
    assert len(uit["regels"]) == 1 and uit["regels"][0]["aantal"] == 4, "dubbel product niet samengevoegd"
    assert uit["totaal"] == round(p["prijs"] * 4, 2)
    assert uit["onbekend"] == ["BESTAATNIET"]
    assert agent.euro(1234.5) == "€ 1.234,50"
    assert agent.verpakkingen("Schroef verzinkt 3x25 mm 50 stuks", 50) == 1
    assert agent.verpakkingen("Schroef verzinkt 3x25 mm 50 stuks", 120) == 3
    assert agent.verpakkingen("Schroef verzinkt 3x25 mm 50 stuks", 2) == 2
    assert agent.verpakkingen("Tuinpaal 6 x 100 cm", 4) == 4
    print("ok  rekenen: prijzen uit de data, dubbele samengevoegd, onbekende weggelaten, verpakkingen omgerekend")


def test_claude_request():
    os.environ.setdefault("ANTHROPIC_API_KEY", "test-niet-echt")
    body = agent.make_claude()._get_request_payload([("user", "hoi")])
    assert body["model"] == "claude-opus-5-5"
    assert "temperature" not in body and "thinking" not in body
    assert body.get("fallbacks") == "default" and "server-side-fallback-2026-07-01" in body.get("betas", [])
    print("ok  Claude-optie: claude-opus-5-5, fallback aan (niet echt verstuurd)")


def test_llama_echt(vraag="Ik wil een schutting van 5 meter plaatsen. Welke producten heb ik nodig?"):
    """Echte test met Llama (gratis, lokaal). Geeft None als Llama niet beschikbaar is."""
    import httpx

    try:
        names = {m["name"] for m in httpx.get(f"{agent.OLLAMA_URL}/api/tags", timeout=3).json()["models"]}
    except httpx.HTTPError:
        print("--  echte Llama-test overgeslagen: Ollama draait niet")
        return None
    if agent.MODEL not in names:
        print(f"--  echte Llama-test overgeslagen: {agent.MODEL} niet gedownload")
        return None
    start = time.time()
    out = agent.build_graph().invoke({"messages": [("user", vraag)]}, {"configurable": {"thread_id": "echt"}})
    duur = time.time() - start
    antwoord = out["messages"][-1].text
    ids = set(re.findall(r"\[([A-Z]\d{4,})\]", antwoord))
    onbestaand = [i for i in ids if not products.get(i)]
    onderdelen = [o["zoekterm"] for o in (out.get("plan") or {}).get("onderdelen", [])]
    print(f"    vraag: {vraag}")
    print(f"    duur: {duur:.0f} s, gezochte onderdelen: {onderdelen}, producten in lijst: {len(ids)}, niet bestaand: {onbestaand or 'geen'}")
    print("\n--- antwoord van Llama ---\n" + antwoord[:2500] + "\n--------------------------")
    goed = "Boodschappenlijst" in antwoord and len(ids) >= 2 and not onbestaand
    print(("ok " if goed else "NIET OK") + "  echte Llama-test")
    return goed


if __name__ == "__main__":
    pid = test_search()
    test_graph(pid)
    test_api(pid)
    test_aanraders()
    test_llama_config()
    test_bereken(pid)
    test_claude_request()
    echt = test_llama_echt()
    if echt is False:
        print("\nTechnische tests geslaagd, maar de KWALITEITSCONTROLE van het echte Llama-antwoord faalde.")
        raise SystemExit(1)
    print("\nAlle tests geslaagd.")
