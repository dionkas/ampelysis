from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def deterministic_providers(monkeypatch: pytest.MonkeyPatch) -> None:
    """Pin every test to offline, deterministic providers.

    These tests exercise API plumbing (job lifecycle, status codes, payload
    shape), not the providers themselves. Without this they inherit whatever the
    developer's shell happens to export: a sourced .env pointed at a live
    Open-Meteo and a running Ollama turns a 4-second job poll into six real
    network round-trips, and the suite fails for reasons unrelated to the code
    under test.
    """
    monkeypatch.setenv("LIVE_DATA_MODE", "off")
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
