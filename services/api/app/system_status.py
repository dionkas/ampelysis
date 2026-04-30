from __future__ import annotations

import functools
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from urllib import request

from .schemas import SystemComponentStatus, SystemStatusResponse


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _live_data_mode() -> str:
    mode = os.getenv("LIVE_DATA_MODE", "auto").strip().lower()
    if mode not in {"off", "auto", "on"}:
        return "auto"
    return mode


def _status(status: str, detail: str) -> SystemComponentStatus:
    return SystemComponentStatus(status=status, detail=detail)


def _check_local_llm(base_url: str, model: str) -> SystemComponentStatus:
    url = f"{base_url.rstrip('/')}/api/tags"
    try:
        req = request.Request(url=url, method="GET")
        with request.urlopen(req, timeout=2.5) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        names = {str(item.get("name", "")) for item in payload.get("models", [])}
        if model in names:
            return _status("ok", f"Ollama reachable and model '{model}' is available.")
        if names:
            return _status(
                "warn",
                f"Ollama reachable but model '{model}' is not pulled. Available models: {', '.join(sorted(names))}.",
            )
        return _status("warn", f"Ollama reachable but no models are listed. Pull '{model}'.")
    except Exception as exc:  # noqa: BLE001
        return _status("error", f"Ollama unreachable at {url} ({str(exc)[:120]}).")


def _check_openai(api_key: str | None) -> SystemComponentStatus:
    if api_key:
        return _status("ok", "OPENAI_API_KEY is configured.")
    return _status("warn", "OPENAI_API_KEY is not configured.")


@functools.lru_cache(maxsize=4)
def _check_gee_cached(live_mode: str, gee_project: str | None) -> SystemComponentStatus:
    """Run GEE initialization once per unique (live_mode, gee_project) pair.

    Cached so the 45-second polling loop on the frontend does not re-initialise
    Earth Engine on every request.
    """
    if live_mode == "off":
        return _status("disabled", "LIVE_DATA_MODE=off. Satellite live data checks are disabled.")
    if not gee_project:
        return _status("warn", "GEE_PROJECT is not configured. Satellite will use fallback/simulated mode.")

    try:
        import ee  # type: ignore
    except Exception as exc:  # noqa: BLE001
        return _status("warn", f"earthengine-api not installed/importable ({str(exc)[:120]}).")

    svc_account = os.getenv("GEE_SERVICE_ACCOUNT", "").strip()
    svc_key_path = os.getenv("GEE_SERVICE_ACCOUNT_KEY_PATH", "").strip()

    try:
        if svc_account and svc_key_path:
            key_file = Path(svc_key_path)
            if not key_file.exists():
                return _status("error", f"GEE service account key file not found: {svc_key_path}")
            credentials = ee.ServiceAccountCredentials(svc_account, svc_key_path)
            ee.Initialize(credentials=credentials, project=gee_project)
        else:
            ee.Initialize(project=gee_project)
        return _status("ok", f"Earth Engine initialized for project '{gee_project}'.")
    except Exception as exc:  # noqa: BLE001
        return _status("error", f"Earth Engine initialization failed ({str(exc)[:140]}).")


def build_system_status() -> SystemStatusResponse:
    live_mode = _live_data_mode()
    llm_provider = os.getenv("LLM_PROVIDER", "auto").strip().lower()
    if llm_provider not in {"auto", "local", "openai"}:
        llm_provider = "auto"
    local_model = os.getenv("LOCAL_LLM_MODEL", "qwen2.5:7b-instruct")
    local_base_url = os.getenv("LOCAL_LLM_BASE_URL", "http://localhost:11434")
    gee_project = os.getenv("GEE_PROJECT", "").strip() or None
    api_key = os.getenv("OPENAI_API_KEY")

    if llm_provider == "local":
        llm_status = _check_local_llm(local_base_url, local_model)
    elif llm_provider == "openai":
        llm_status = _check_openai(api_key)
    else:
        local = _check_local_llm(local_base_url, local_model)
        if local.status == "ok":
            llm_status = _status("ok", f"Auto mode prefers local: {local.detail}")
        else:
            openai_status = _check_openai(api_key)
            if openai_status.status == "ok":
                llm_status = _status(
                    "warn",
                    f"Local not ready ({local.detail}) but OpenAI key is configured.",
                )
            else:
                llm_status = _status(
                    "error",
                    f"Neither local nor OpenAI is ready. Local: {local.detail} OpenAI: {openai_status.detail}",
                )

    gee_status = _check_gee_cached(live_mode, gee_project)
    if live_mode == "off":
        climate_status = _status("disabled", "LIVE_DATA_MODE=off. Climate provider uses simulated values.")
        terrain_status = _status("disabled", "LIVE_DATA_MODE=off. Terrain provider uses simulated values.")
    else:
        climate_status = _status("warn", "Climate uses live Open-Meteo when reachable, otherwise fallback.")
        terrain_status = _status("warn", "Terrain uses live Open-Meteo elevation when reachable, otherwise fallback.")

    return SystemStatusResponse(
        checked_at=_now_iso(),
        live_data_mode=live_mode,  # type: ignore[arg-type]
        llm_provider=llm_provider,  # type: ignore[arg-type]
        llm_model=local_model,
        llm=llm_status,
        gee_project=gee_project,
        gee=gee_status,
        climate=climate_status,
        terrain=terrain_status,
    )
