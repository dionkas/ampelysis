from __future__ import annotations

import functools
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from urllib import error, request

from .schemas import (
    LLMModelsResponse,
    LocalModelInfo,
    SystemComponentStatus,
    SystemStatusResponse,
)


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


@functools.lru_cache(maxsize=4)
def _verify_openai_key(api_key: str) -> tuple[bool | None, str]:
    """Check the key actually authenticates. Returns (valid, detail).

    GET /v1/models is an auth check that consumes no tokens, so this costs
    nothing. `valid` is None when the answer is genuinely unknown (offline,
    rate-limited, server error), which must not be reported as a bad key.

    Cached because the dashboard polls status every 45 seconds.
    """
    req = request.Request(
        url="https://api.openai.com/v1/models",
        headers={"Authorization": f"Bearer {api_key}"},
        method="GET",
    )
    try:
        with request.urlopen(req, timeout=5) as resp:
            resp.read(1)
        return True, "API key verified against the OpenAI API."
    except error.HTTPError as exc:
        if exc.code in (401, 403):
            return False, f"OpenAI rejected the API key (HTTP {exc.code}). It may be revoked or mistyped."
        if exc.code == 429:
            return None, "OpenAI rate-limited the check. The key is probably fine."
        return None, f"Could not verify the key (HTTP {exc.code})."
    except Exception as exc:  # noqa: BLE001
        return None, f"Could not reach the OpenAI API to verify the key ({str(exc)[:100]})."


def _check_openai(api_key: str | None) -> SystemComponentStatus:
    if not api_key:
        return _status("warn", "OPENAI_API_KEY is not configured.")
    valid, detail = _verify_openai_key(api_key)
    if valid is True:
        return _status("ok", detail)
    if valid is False:
        return _status("error", detail)
    return _status("warn", f"OPENAI_API_KEY is set but unverified. {detail}")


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


def build_system_status(
    *,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
    provider_override: str | None = None,
) -> SystemStatusResponse:
    """Readiness for the caller's *effective* configuration.

    The overrides come from the caller's BYOK headers, so the status bar
    reports the model that browser will actually use rather than the server
    default. Without this the banner keeps showing LOCAL_LLM_MODEL after the
    user picks something else, and probes a model they are not using.
    """
    live_mode = _live_data_mode()
    llm_provider = (provider_override or os.getenv("LLM_PROVIDER", "auto")).strip().lower()
    if llm_provider not in {"auto", "local", "openai"}:
        llm_provider = "auto"
    local_model = ollama_model_override or os.getenv("LOCAL_LLM_MODEL", "qwen2.5:7b-instruct")
    local_base_url = ollama_url_override or os.getenv(
        "LOCAL_LLM_BASE_URL", "http://localhost:11434"
    )
    gee_project = os.getenv("GEE_PROJECT", "").strip() or None
    api_key = openai_key_override or os.getenv("OPENAI_API_KEY")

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
        # Open-Meteo needs no credentials, so these are ready by default. They
        # fall back to mock values per-run if a call fails, and that shows up in
        # the result's data_sources rather than here. Reporting a standing
        # "warn" for a component that is working trains users to ignore the
        # banner entirely.
        climate_status = _status(
            "ok",
            "Open-Meteo climate archive needs no credentials. "
            "Individual runs fall back to simulated values if a request fails.",
        )
        terrain_status = _status(
            "ok",
            "Open-Meteo elevation API needs no credentials. "
            "Individual runs fall back to simulated values if a request fails.",
        )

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


def _effective_openai_model() -> str:
    """The model a run will actually use, not merely what the env says.

    Resolution is OPENAI_MODEL, then config llm.model, then the built-in
    default. Reading the config here keeps the selector honest if the YAML is
    edited without touching the environment.
    """
    try:
        from vineyard_pipeline.config import load_config

        from .config import settings

        return load_config(str(settings.config_path)).llm.model
    except Exception:  # noqa: BLE001
        return os.getenv("OPENAI_MODEL", "gpt-4o-mini")


def list_llm_models(
    *,
    ollama_url_override: str | None = None,
    openai_key_override: str | None = None,
) -> LLMModelsResponse:
    """Enumerate what the user can pick in the model selector.

    Deliberately uncached: the point is to reflect a model the user just pulled
    without restarting anything.
    """
    base_url = (
        ollama_url_override
        or os.getenv("LOCAL_LLM_BASE_URL", "http://localhost:11434")
    ).rstrip("/")
    default_model = os.getenv("LOCAL_LLM_MODEL", "qwen2.5:7b-instruct")
    provider = os.getenv("LLM_PROVIDER", "auto").strip().lower()
    if provider not in {"auto", "local", "openai"}:
        provider = "auto"

    models: list[LocalModelInfo] = []
    reachable = False
    error: str | None = None
    try:
        req = request.Request(url=f"{base_url}/api/tags", method="GET")
        with request.urlopen(req, timeout=2.5) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        reachable = True
        for item in payload.get("models", []):
            name = str(item.get("name", "")).strip()
            if not name:
                continue
            size = item.get("size")
            details = item.get("details") or {}
            models.append(
                LocalModelInfo(
                    name=name,
                    size_gb=round(size / 1_000_000_000, 1) if isinstance(size, (int, float)) else None,
                    parameter_size=details.get("parameter_size"),
                )
            )
        models.sort(key=lambda m: m.name)
    except Exception as exc:  # noqa: BLE001
        error = f"Ollama not reachable at {base_url} ({str(exc)[:120]})."

    openai_key = openai_key_override or os.getenv("OPENAI_API_KEY")
    if openai_key:
        openai_valid, openai_detail = _verify_openai_key(openai_key)
    else:
        openai_valid, openai_detail = None, "No OpenAI key configured."

    return LLMModelsResponse(
        default_provider=provider,  # type: ignore[arg-type]
        local_base_url=base_url,
        local_reachable=reachable,
        local_error=error,
        local_models=models,
        local_default_model=default_model,
        openai_configured=bool(openai_key),
        openai_valid=openai_valid,
        openai_detail=openai_detail,
        openai_model=_effective_openai_model(),
    )
