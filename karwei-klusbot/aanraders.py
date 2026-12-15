"""Pro-actieve aanraders: wat je bij een product of klus vaak vergeet.

Voorbeeld: wie gaat schilderen, krijgt er ook ontvetter en schuurpapier bij aangeboden;
wie een barbecue kiest, houtskool en een hoes; bij een boormachine boren en pluggen.

Het werkt voor alles wat te koop is:
- op de woorden in de vraag ("ik wil mijn schutting ..."), en
- als de vraag geen klus noemt: op de categorie van elk product dat op de boodschappenlijst komt.

De regels staan in karwei-scraper/public/aanraders.json, zodat het dashboard en de Klusbot
dezelfde lijst gebruiken. Elke categorie in de winkel valt onder een regel of staat bewust
onder "zonderAanraders"; test_klusbot.py controleert dat.

Dit is bewust code en geen taalmodel: zo wordt het nooit vergeten en kost het geen extra
rekentijd.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

import products

DEFAULT_FILE = Path(__file__).resolve().parent.parent / "karwei-scraper" / "public" / "aanraders.json"
AANRADERS_FILE = Path(os.getenv("AANRADERS_FILE", DEFAULT_FILE))

_cache: dict = {"mtime": None, "data": {}}


def _data() -> dict:
    """De regels; herlaadt het bestand als het veranderd is."""
    try:
        mtime = AANRADERS_FILE.stat().st_mtime
    except FileNotFoundError:
        return {}
    if _cache["mtime"] != mtime:
        _cache.update(mtime=mtime, data=json.loads(AANRADERS_FILE.read_text(encoding="utf-8")))
    return _cache["data"]


def klussen() -> list[dict]:
    return _data().get("klussen", [])


def zonder_aanraders() -> list[dict]:
    return _data().get("zonderAanraders", [])


def klussen_voor_tekst(tekst: str) -> list[dict]:
    tekst = (tekst or "").lower()
    return [k for k in klussen() if any(re.search(w, tekst) for w in k.get("woorden", []))]


def klussen_voor_categorie(categorie: str) -> list[dict]:
    return [k for k in klussen() if categorie and any(categorie.startswith(c) for c in k.get("categorieen", []))]


def herken_klussen(tekst: str = "", categorieen: list[str] | None = None) -> list[dict]:
    """De klussen die bij de vraag horen.

    Noemt de klant zelf een klus ("plank ophangen", "schilderen"), dan tellen alleen die.
    Pas als de vraag geen klus herkent, kijken we naar de categorieën van de gekozen producten.
    Zo loopt een verkeerde productkeuze van het taalmodel (bijv. een tuinplank bij een
    wandplank) niet door in de aanraders (geen tuinbalken en worteldoek bij een wandplank).
    """
    uit = klussen_voor_tekst(tekst)
    if uit:
        return uit
    for c in categorieen or []:
        uit += [k for k in klussen_voor_categorie(c) if k not in uit]
    return uit


def kies_product(aanrader: dict) -> dict | None:
    """Het best beoordeelde product uit de categorie van de aanrader (zelfde keuze als het
    dashboard): naam bevat de zoekterm, veel goede reviews eerst, bij gelijkspel de goedkoopste."""
    zoekterm = aanrader.get("zoekterm", "").lower()
    kandidaten = [
        p for p in products.load_products()
        if p.get("price") is not None
        and (p.get("category") or "").startswith(aanrader["categorie"])
        and zoekterm in f" {p.get('name', '').lower()} "
    ]
    if not kandidaten:
        return None
    beste = min(kandidaten, key=lambda p: (-(p.get("rating") or 0) * min(p.get("reviews") or 0, 20), p["price"]))
    return products.public(beste)


def _al_op_de_lijst(a: dict, gekozen_tekst: str, gekozen_categorieen: list[str]) -> bool:
    """Staat dit al op de lijst? Bijv. 'ontvetter' zit in 'HG verfontvetter', of er is al een
    product uit dezelfde categorie gekozen."""
    namen = [a["naam"].lower()] + ([a["zoekterm"].strip().lower()] if a.get("zoekterm") else [])
    if any(n and n in gekozen_tekst for n in namen):
        return True
    zelfde_categorie = any(c.startswith(a["categorie"]) for c in gekozen_categorieen)
    # Uit dezelfde categorie en lijkt erop ("alles in 1 mortel" telt als "Metselmortel",
    # "schroef universeel" als "Schroeven").
    naam = a["naam"].lower()
    return zelfde_categorie and (not a.get("zoekterm") or naam[:6] in gekozen_tekst or naam[-6:] in gekozen_tekst)


def aanraders_voor(tekst: str = "", al_gekozen: list[str] | None = None,
                   gekozen_categorieen: list[str] | None = None, max_aantal: int = 6) -> list[dict]:
    """Geeft per vergeten onderdeel één product: {'naam', 'waarom', 'klus', 'product'}.

    tekst: de vraag van de klant.
    al_gekozen: namen van onderdelen en producten die al op de lijst staan.
    gekozen_categorieen: categorieën van de gekozen producten; ook die leveren aanraders op.
    """
    gekozen_tekst = " ".join(al_gekozen or []).lower()
    gekozen_categorieen = gekozen_categorieen or []
    uit, gehad = [], set()
    for klus in herken_klussen(tekst, gekozen_categorieen):
        for a in klus["aanraders"]:
            if a["naam"] in gehad or _al_op_de_lijst(a, gekozen_tekst, gekozen_categorieen):
                continue
            gehad.add(a["naam"])
            product = kies_product(a)
            if product:
                uit.append({"naam": a["naam"], "waarom": a["waarom"], "klus": klus["klus"], "product": product})
            if len(uit) >= max_aantal:
                return uit
    return uit


def tip_tekst(tekst: str) -> str:
    """Korte zin voor als de bot eerst vragen stelt: 'Ga je schilderen? Dan heb je ook ... nodig.'"""
    for klus in klussen_voor_tekst(tekst):
        namen = [a["naam"].lower() for a in klus["aanraders"]]
        lijst = ", ".join(namen[:-1]) + " en " + namen[-1] if len(namen) > 1 else namen[0]
        return f"{klus['titel']} Dan heb je meestal ook {lijst} nodig. Die zet ik straks op je lijst."
    return ""


def dekking() -> dict:
    """Voor de tests: welke categorieën vallen nergens onder, en welke aanraders vinden geen product."""
    categorieen = {p.get("category") for p in products.load_products() if p.get("category")}
    zonder = [z["categorie"] for z in zonder_aanraders()]
    niet_gedekt = sorted(c for c in categorieen
                         if not klussen_voor_categorie(c) and not any(c.startswith(z) for z in zonder))
    zonder_product = [f"{k['klus']}: {a['naam']}" for k in klussen() for a in k["aanraders"] if not kies_product(a)]
    return {"niet_gedekt": niet_gedekt, "zonder_product": zonder_product}
