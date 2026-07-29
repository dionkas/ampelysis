from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import settings
from app.db import init_db
from app.main import app


def _sample_polygon() -> list[list[float]]:
    return [
        [22.6490, 37.7965],
        [22.6532, 37.7965],
        [22.6532, 37.7994],
        [22.6490, 37.7994],
        [22.6490, 37.7965],
    ]


def _wait_for_job(client: TestClient, url: str) -> dict:
    # Generous headroom: conftest pins providers offline, so a run is normally
    # sub-second, but CI machines under load are slower than laptops.
    for _ in range(150):
        resp = client.get(url)
        assert resp.status_code == 200
        payload = resp.json()
        if payload["status"] in {"completed", "failed"}:
            return payload
        time.sleep(0.1)
    raise AssertionError("Job did not finish in time")


def test_region_create_and_list(tmp_path: Path) -> None:
    settings.database_path = tmp_path / "api-test.db"
    init_db()

    client = TestClient(app)
    create = client.post(
        "/api/v1/regions",
        json={
            "name": "Nemea Block",
            "polygon": _sample_polygon(),
            "metadata": {"cultivar": "Agiorgitiko"},
        },
    )
    assert create.status_code == 200
    region = create.json()
    assert region["id"].startswith("reg_")

    listed = client.get("/api/v1/regions")
    assert listed.status_code == 200
    rows = listed.json()
    assert len(rows) >= 1


def test_system_status_endpoint(monkeypatch) -> None:
    monkeypatch.setenv("LIVE_DATA_MODE", "off")
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    client = TestClient(app)
    resp = client.get("/api/v1/system-status")
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["live_data_mode"] == "off"
    assert payload["llm_provider"] == "openai"
    assert "llm" in payload and "status" in payload["llm"]
    assert "gee" in payload and "status" in payload["gee"]


def test_analysis_job_and_results(tmp_path: Path) -> None:
    settings.database_path = tmp_path / "api-test-analysis.db"
    init_db()

    client = TestClient(app)
    region = client.post(
        "/api/v1/regions",
        json={"name": "Crete Vineyard", "polygon": _sample_polygon(), "metadata": {}},
    ).json()

    created = client.post(
        "/api/v1/analysis-jobs",
        json={
            "region_id": region["id"],
            "start_date": "2025-04-01",
            "end_date": "2025-09-30",
            "options": {},
        },
    )
    assert created.status_code == 200
    job_id = created.json()["id"]

    final = _wait_for_job(client, f"/api/v1/analysis-jobs/{job_id}")
    assert final["status"] == "completed"

    result_resp = client.get(f"/api/v1/analysis-jobs/{job_id}/results")
    assert result_resp.status_code == 200
    result = result_resp.json()["result"]
    assert "indicators" in result
    assert "confidence" in result
    assert "caveats" in result


def test_analysis_agent_chat(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)

    settings.database_path = tmp_path / "api-test-agent-chat.db"
    init_db()

    client = TestClient(app)
    region = client.post(
        "/api/v1/regions",
        json={"name": "Agent Mode Region", "polygon": _sample_polygon(), "metadata": {}},
    ).json()

    created = client.post(
        "/api/v1/analysis-jobs",
        json={
            "region_id": region["id"],
            "start_date": "2025-04-01",
            "end_date": "2025-09-30",
            "options": {},
        },
    )
    assert created.status_code == 200
    job_id = created.json()["id"]

    final = _wait_for_job(client, f"/api/v1/analysis-jobs/{job_id}")
    assert final["status"] == "completed"

    chat_resp = client.post(
        f"/api/v1/analysis-jobs/{job_id}/agent-chat",
        json={
            "message": "What is the forecast confidence and what data supports it?",
            "history": [{"role": "user", "content": "Give me a quick overview."}],
        },
    )
    assert chat_resp.status_code == 200
    payload = chat_resp.json()
    assert "answer" in payload and payload["answer"]
    assert payload["confidence"] in {"low", "medium", "high"}
    assert "provider" in payload


def test_invalid_polygon_rejected(tmp_path: Path) -> None:
    settings.database_path = tmp_path / "api-test-invalid.db"
    init_db()

    client = TestClient(app)
    resp = client.post(
        "/api/v1/regions",
        json={
            "name": "Too Small",
            "polygon": [[22.65, 37.79], [22.6501, 37.79], [22.6501, 37.7901]],
            "metadata": {},
        },
    )
    assert resp.status_code == 422


def test_backtest_job_and_results(tmp_path: Path) -> None:
    settings.database_path = tmp_path / "api-test-backtest.db"
    init_db()

    client = TestClient(app)
    region = client.post(
        "/api/v1/regions",
        json={"name": "Peloponnese Vineyard", "polygon": _sample_polygon(), "metadata": {}},
    ).json()

    created = client.post(
        "/api/v1/backtests",
        json={"region_id": region["id"], "baseline_season": 2025, "options": {}},
    )
    assert created.status_code == 200
    job_id = created.json()["id"]

    final = _wait_for_job(client, f"/api/v1/backtests/{job_id}")
    assert final["status"] == "completed"

    result_resp = client.get(f"/api/v1/backtests/{job_id}/results")
    assert result_resp.status_code == 200
    result = result_resp.json()["result"]
    assert "seasons" in result
