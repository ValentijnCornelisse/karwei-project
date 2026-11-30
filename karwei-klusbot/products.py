"""Productcatalogus: leest de data van de Karwei Scraper en doorzoekt die.

Het bestand wordt opnieuw ingelezen zodra de scraper nieuwe producten heeft
opgeslagen, dus de bot ziet altijd de actuele data.
"""

from __future__ import annotations

import json
import os
import re
import unicodedata
from datetime import date
from pathlib import Path

DEFAULT_FILE = Path(__file__).resolve().parent.parent / "karwei-scraper" / "data" / "products.json"
PRODUCTS_FILE = Path(os.getenv("PRODUCTS_FILE", DEFAULT_FILE))

_cache: dict = {"mtime": None, "products": []}


def _normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def _stem(word: str) -> str:
    """Heel simpele Nederlandse stam: 'schroeven' -> 'schroev', 'planken' -> 'plank'."""
    for suffix in ("tjes", "jes", "en", "s", "e"):
        if len(word) > len(suffix) + 3 and word.endswith(suffix):
            return word[: -len(suffix)]
    return word


def _variants(stem: str) -> set[str]:
    """Meervoud wisselt soms v/f en z/s: 'schroeven' -> 'schroef', 'kozijnen' blijft gelijk."""
    out = {stem}
    if stem.endswith("v"):
        out.add(stem[:-1] + "f")
    if stem.endswith("z"):
        out.add(stem[:-1] + "s")
    return out


def load_products() -> list[dict]:
    """Geeft alle producten terug; herlaadt het bestand als het veranderd is."""
    try:
        mtime = PRODUCTS_FILE.stat().st_mtime
    except FileNotFoundError:
        return []
    if _cache["mtime"] != mtime:
        data = json.loads(PRODUCTS_FILE.read_text(encoding="utf-8"))
        products = list((data.get("products") or {}).values())
        for p in products:
            p["_name"] = _normalize(p.get("name", ""))
            p["_cat"] = _normalize(p.get("category", ""))
            p["_brand"] = _normalize(p.get("brand", ""))
        _cache.update(mtime=mtime, products=products)
    return _cache["products"]


def public(p: dict) -> dict:
    """Compacte weergave voor het taalmodel en de chat-UI."""
    out = {
        "id": p["id"],
        "naam": p.get("name"),
        "merk": p.get("brand"),
        "categorie": p.get("category"),
        "prijs": p.get("price"),
        "url": p.get("url"),
        "afbeelding": p.get("image"),
    }
    # Een actie met een verstreken einddatum telt niet meer mee, ook als de wekelijkse
    # actiecontrole van de scraper nog niet gedraaid heeft.
    actie_geldig = not p.get("actieTot") or p["actieTot"] >= date.today().isoformat()
    if actie_geldig and p.get("clubPrice"):
        out["club_karwei_prijs"] = p["clubPrice"]
    if actie_geldig and p.get("oldPrice"):
        out["oude_prijs"] = p["oldPrice"]
    if actie_geldig and p.get("promo"):
        out["actie"] = p["promo"]
    if actie_geldig and p.get("actieTot") and out.get("actie", out.get("club_karwei_prijs")):
        out["actie_tot"] = p["actieTot"]
    if p.get("fromPrice"):
        out["vanaf_prijs"] = True
    if p.get("rating"):
        out["beoordeling"] = round(p["rating"], 1)
        out["aantal_reviews"] = p.get("reviews")
    return {k: v for k, v in out.items() if v is not None}


def search(query: str, max_price: float | None = None, category: str | None = None, limit: int = 8) -> list[dict]:
    """Zoekt op naam, categorie en merk. Ook delen van samengestelde woorden tellen mee
    ('plank' vindt 'tuinplanken')."""
    terms = [_stem(t) for t in _normalize(query).split() if len(t) > 1]
    cat = _normalize(category) if category else None
    scored = []
    for p in load_products():
        if max_price is not None and (p.get("price") is None or p["price"] > max_price):
            continue
        if cat and cat not in p["_cat"]:
            continue
        score = 0.0
        matched = 0
        for t in terms:
            hit = 0.0
            for v in _variants(t):
                if v in p["_name"]:
                    hit = max(hit, 3 + (1 if re.search(rf"\b{re.escape(v)}", p["_name"]) else 0))
                if v in p["_cat"]:
                    hit = max(hit, 3)
                if v == p["_brand"]:
                    hit = max(hit, 1.5)
            if hit:
                matched += 1
                score += hit
        if terms and matched == 0:
            continue
        # Producten die op méér zoekwoorden passen gaan voor.
        score += 5 * matched
        # Kleine bonus voor goed beoordeelde producten, zodat die bovenaan komen bij gelijke score.
        score += (p.get("rating") or 0) / 10 + min(p.get("reviews") or 0, 100) / 1000
        scored.append((score, p))
    scored.sort(key=lambda x: x[0], reverse=True)
    return [public(p) for _, p in scored[: max(1, min(limit, 20))]]


def categories() -> list[dict]:
    counts: dict[str, int] = {}
    for p in load_products():
        c = p.get("category") or "Overig"
        counts[c] = counts.get(c, 0) + 1
    return [{"categorie": c, "aantal": n} for c, n in sorted(counts.items())]


def get(product_id: str) -> dict | None:
    for p in load_products():
        if p["id"] == product_id:
            return public(p)
    return None
