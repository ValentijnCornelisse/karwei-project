"""Web-app voor de Klusbot (FastAPI).

Starten:  .venv\\Scripts\\python app.py     (daarna http://127.0.0.1:8000)
"""

from __future__ import annotations

import os
import re
import uuid
from pathlib import Path

import anthropic
import httpx
import ollama
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).with_name(".env"))

import agent  # noqa: E402  (na load_dotenv, zodat KLUSBOT_MODEL uit .env werkt)
import products  # noqa: E402

app = FastAPI(title="Karwei Klusbot")
STATIC = Path(__file__).with_name("static")
_graph = None


def graph():
    global _graph
    if _graph is None:
        _graph = agent.build_graph()
    return _graph


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    thread_id: str | None = None


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


def _has_key() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN"))


OLLAMA_OFFLINE = "Ollama draait niet. Start Ollama (het lama-icoon in het Startmenu) en probeer het opnieuw."


def _model_missing() -> str:
    return f"Het model {agent.MODEL} is nog niet gedownload. Voer in een terminal uit: ollama pull {agent.MODEL}"


def _ready() -> tuple[bool, str]:
    """Is het taalmodel klaar voor gebruik? Geeft (klaar, melding)."""
    if agent.PROVIDER == "ollama":
        try:
            tags = httpx.get(f"{agent.OLLAMA_URL}/api/tags", timeout=3).json()
        except httpx.HTTPError:
            return False, OLLAMA_OFFLINE
        names = {m.get("name") for m in tags.get("models", [])}
        wanted = agent.MODEL if ":" in agent.MODEL else agent.MODEL + ":latest"
        return (True, "") if wanted in names else (False, _model_missing())
    if not _has_key():
        return False, "Er is nog geen Anthropic API-sleutel ingesteld. Zet ANTHROPIC_API_KEY in het .env-bestand en start opnieuw."
    return True, ""


@app.get("/api/status")
def status():
    klaar, melding = _ready()
    return {
        "producten": len(products.load_products()),
        "provider": agent.PROVIDER,
        "model": agent.MODEL,
        "klaar": klaar,
        "melding": melding,
        "api_sleutel": klaar,  # oude naam, voor bestaande pagina's
    }


@app.post("/api/chat")
def chat(body: ChatIn):
    thread_id = body.thread_id or uuid.uuid4().hex
    try:
        result = graph().invoke(
            {"messages": [("user", body.message)]},
            config={"configurable": {"thread_id": thread_id}},
        )
    # --- Llama via Ollama ---
    except httpx.ConnectError:
        raise HTTPException(503, OLLAMA_OFFLINE)
    except ollama.ResponseError as e:
        if e.status_code == 404:
            raise HTTPException(503, _model_missing())
        raise HTTPException(502, f"Ollama gaf een fout: {e.error}")
    # --- Claude via Anthropic ---
    except anthropic.AuthenticationError:
        raise HTTPException(401, "De Anthropic API-sleutel ontbreekt of is ongeldig. Zet ANTHROPIC_API_KEY in het .env-bestand.")
    except anthropic.RateLimitError:
        raise HTTPException(429, "Te veel verzoeken tegelijk. Probeer het over een minuut opnieuw.")
    except anthropic.APIStatusError as e:
        raise HTTPException(502, f"De AI-dienst gaf een fout ({e.status_code}). Probeer het opnieuw.")
    except anthropic.APIConnectionError:
        if not _has_key():
            raise HTTPException(401, "Er is geen Anthropic API-sleutel ingesteld. Zet ANTHROPIC_API_KEY in het .env-bestand en start de Klusbot opnieuw.")
        raise HTTPException(503, "Kan de AI-dienst niet bereiken. Controleer je internetverbinding.")

    reply = result["messages"][-1]
    text = reply.text if hasattr(reply, "text") else str(reply.content)
    # Productkaarten voor elk product-ID dat de bot in zijn antwoord noemt.
    ids = list(dict.fromkeys(re.findall(r"\[([A-Z]\d{4,})\]", text)))
    kaarten = [p for p in (products.get(i) for i in ids) if p]
    return {"thread_id": thread_id, "antwoord": text, "producten": kaarten}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("PORT", "8000")))
