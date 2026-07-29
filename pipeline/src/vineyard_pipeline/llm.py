from __future__ import annotations

import json
import logging
import os
from typing import Literal
from urllib import request

from pydantic import BaseModel, Field, ValidationError

from .models import ForecastProfile, VineyardFeatures, VineyardIndicators

logger = logging.getLogger(__name__)

DEFAULT_OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4o-mini")


class LLMStructuredResponse(BaseModel):
    forecast_profile: ForecastProfile
    caveats: list[str]


class VineyardZoneRow(BaseModel):
    zone_id: str
    classification: Literal["likely_vineyard", "uncertain", "unlikely_vineyard"]
    vineyard_likelihood: float = Field(ge=0.0, le=1.0)
    rationale: str
    evidence: list[str]


class VineyardZoneResponse(BaseModel):
    zones: list[VineyardZoneRow]
    caveats: list[str]


class RegionChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class RegionAgentResponse(BaseModel):
    answer: str
    data_points_used: list[str]
    confidence: Literal["low", "medium", "high"]
    caveats: list[str]


def _response_schema() -> dict:
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "forecast_profile": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "summary": {"type": "string"},
                    "key_drivers": {
                        "type": "array",
                        "items": {"type": "string"},
                        "minItems": 3,
                    },
                    "management_considerations": {
                        "type": "array",
                        "items": {"type": "string"},
                        "minItems": 3,
                    },
                },
                "required": [
                    "summary",
                    "key_drivers",
                    "management_considerations",
                ],
            },
            "caveats": {
                "type": "array",
                "items": {"type": "string"},
                "minItems": 1,
            },
        },
        "required": ["forecast_profile", "caveats"],
    }


def _zone_response_schema() -> dict:
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "zones": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "zone_id": {"type": "string"},
                        "classification": {
                            "type": "string",
                            "enum": ["likely_vineyard", "uncertain", "unlikely_vineyard"],
                        },
                        "vineyard_likelihood": {"type": "number", "minimum": 0, "maximum": 1},
                        "rationale": {"type": "string"},
                        "evidence": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": [
                        "zone_id",
                        "classification",
                        "vineyard_likelihood",
                        "rationale",
                        "evidence",
                    ],
                },
                "minItems": 1,
            },
            "caveats": {"type": "array", "items": {"type": "string"}, "minItems": 1},
        },
        "required": ["zones", "caveats"],
    }


def _agent_response_schema() -> dict:
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": {
            "answer": {"type": "string"},
            "data_points_used": {
                "type": "array",
                "items": {"type": "string"},
            },
            "confidence": {"type": "string", "enum": ["low", "medium", "high"]},
            "caveats": {
                "type": "array",
                "items": {"type": "string"},
                "minItems": 1,
            },
        },
        "required": ["answer", "data_points_used", "confidence", "caveats"],
    }


def _system_prompt() -> str:
    return (
        "You are a viticulture analyst. Use provided indicators and features only. "
        "Do not provide operational directives as certainties. "
        "Return JSON only and match the schema exactly."
    )


def _agent_system_prompt() -> str:
    return (
        "You are a vineyard analytics assistant. "
        "Answer ONLY from the provided analysis data snapshot and conversation history. "
        "If data is missing, explicitly say it is unavailable. "
        "Do not invent measurements. Return strict JSON."
    )


def _zone_system_prompt() -> str:
    return (
        "You are a vineyard remote-sensing analyst. "
        "Classify each zone as likely_vineyard, uncertain, or unlikely_vineyard "
        "using only provided metrics. Return strict JSON."
    )


def _agent_user_payload(
    *,
    message: str,
    analysis_result: dict,
    history: list[RegionChatTurn],
) -> str:
    return json.dumps(
        {
            "task": (
                "Answer the user's question using only this analysis snapshot. "
                "Reference data fields in `data_points_used`."
            ),
            "question": message,
            "history": [turn.model_dump(mode="json") for turn in history[-12:]],
            "analysis_snapshot": analysis_result,
        }
    )


def _user_payload(indicators: VineyardIndicators, features: VineyardFeatures) -> str:
    return json.dumps(
        {
            "indicators": indicators.model_dump(mode="json"),
            "features": features.model_dump(mode="json"),
            "task": "Generate season-to-harvest vineyard impact profile with explicit caveats.",
        }
    )


def _zone_user_payload(zones: list[dict]) -> str:
    return json.dumps(
        {
            "zones": zones,
            "task": (
                "Classify vineyard likelihood per zone using spectral/radar metrics. "
                "Preserve zone_id exactly and provide evidence strings."
            ),
        }
    )


def _fallback_profile(indicators: VineyardIndicators, features: VineyardFeatures) -> ForecastProfile:
    return ForecastProfile(
        summary=(
            "Rule-driven forecast: combine thermal load, moisture state, and canopy vigor "
            "to estimate season-to-harvest style pressure."
        ),
        key_drivers=[
            f"Ripening pace trend: {indicators.ripening_pace_shift}",
            f"Heat stress days: {features.climate.heat_stress_days}",
            f"Shadow stress index: {features.shadow_stress}",
        ],
        management_considerations=[
            "Track block-level ripening spread to avoid uneven phenolic maturity.",
            "Reassess irrigation cadence during heat events and high VPD periods.",
            "Validate this regional signal with ground sampling before harvest decisions.",
        ],
    )


def _openai_payload(
    *,
    model: str,
    indicators: VineyardIndicators,
    features: VineyardFeatures,
) -> dict:
    return {
        "model": model,
        "input": [
            {"role": "system", "content": _system_prompt()},
            {"role": "user", "content": _user_payload(indicators, features)},
        ],
        "text": {
            "format": {
                "type": "json_schema",
                "name": "vineyard_forecast_response",
                "schema": _response_schema(),
                "strict": True,
            }
        },
    }


def _openai_zone_payload(*, model: str, zones: list[dict]) -> dict:
    return {
        "model": model,
        "input": [
            {"role": "system", "content": _zone_system_prompt()},
            {"role": "user", "content": _zone_user_payload(zones)},
        ],
        "text": {
            "format": {
                "type": "json_schema",
                "name": "vineyard_zone_classification_response",
                "schema": _zone_response_schema(),
                "strict": True,
            }
        },
    }


def _openai_agent_payload(
    *,
    model: str,
    message: str,
    analysis_result: dict,
    history: list[RegionChatTurn],
) -> dict:
    return {
        "model": model,
        "input": [
            {"role": "system", "content": _agent_system_prompt()},
            {
                "role": "user",
                "content": _agent_user_payload(
                    message=message,
                    analysis_result=analysis_result,
                    history=history,
                ),
            },
        ],
        "text": {
            "format": {
                "type": "json_schema",
                "name": "vineyard_analysis_agent_response",
                "schema": _agent_response_schema(),
                "strict": True,
            }
        },
    }


def _call_json(
    *,
    url: str,
    payload: dict,
    timeout_seconds: int,
    headers: dict[str, str] | None = None,
) -> dict:
    req = request.Request(
        url=url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **(headers or {})},
        method="POST",
    )
    with request.urlopen(req, timeout=timeout_seconds) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _call_openai(payload: dict, api_key: str) -> dict:
    return _call_json(
        url="https://api.openai.com/v1/responses",
        payload=payload,
        timeout_seconds=45,
        headers={"Authorization": f"Bearer {api_key}"},
    )


def _extract_json_from_openai_response(data: dict) -> dict:
    output_text = data.get("output_text")
    if output_text:
        return json.loads(output_text)

    outputs = data.get("output", [])
    for item in outputs:
        content = item.get("content", [])
        for part in content:
            if part.get("type") == "output_text" and part.get("text"):
                return json.loads(part["text"])
    raise ValueError("OpenAI response did not include parseable JSON output")


def _call_ollama(
    *,
    base_url: str,
    model: str,
    schema: dict,
    messages: list[dict],
    timeout_seconds: int = 180,
) -> dict:
    """Single generic Ollama chat call. Returns the parsed JSON content dict."""
    payload = {
        "model": model,
        "stream": False,
        "format": schema,
        "options": {"temperature": 0.1},
        "messages": messages,
    }
    url = f"{base_url.rstrip('/')}/api/chat"
    raw = _call_json(url=url, payload=payload, timeout_seconds=timeout_seconds)
    content = raw.get("message", {}).get("content", "")
    if not content:
        raise ValueError("Local LLM returned empty content")
    return json.loads(content)


def _read_llm_env(
    *,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
    provider_override: str | None = None,
) -> tuple[str, str, str, str | None]:
    """Return (provider, local_model, local_base_url, openai_api_key).

    provider_override comes from the dashboard and wins over LLM_PROVIDER, so a
    user can pin one run to local or OpenAI without touching server config.
    """
    provider = (provider_override or os.getenv("LLM_PROVIDER", "auto")).strip().lower()
    if provider not in {"auto", "local", "openai"}:
        provider = "auto"
    local_model = ollama_model_override or os.getenv("LOCAL_LLM_MODEL", "qwen2.5:7b-instruct")
    local_base_url = ollama_url_override or os.getenv("LOCAL_LLM_BASE_URL", "http://localhost:11434")
    openai_key = openai_key_override or os.getenv("OPENAI_API_KEY")
    return provider, local_model, local_base_url, openai_key


def generate_forecast_profile(
    indicators: VineyardIndicators,
    features: VineyardFeatures,
    model: str = DEFAULT_OPENAI_MODEL,
    *,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
    provider_override: str | None = None,
) -> tuple[ForecastProfile, list[str], bool, str]:
    """Returns (profile, caveats, llm_used, provider).

    `provider` is 'local:<model>', 'openai:<model>' or 'fallback', matching the
    marker chat_about_analysis_data returns, so callers can report exactly which
    model produced a narrative instead of inferring it from caveat text.
    """
    provider, local_model, local_base_url, api_key = _read_llm_env(
        openai_key_override=openai_key_override,
        ollama_url_override=ollama_url_override,
        ollama_model_override=ollama_model_override,
        provider_override=provider_override,
    )
    local_error: Exception | None = None

    if provider in {"auto", "local"}:
        try:
            parsed_dict = _call_ollama(
                base_url=local_base_url,
                model=local_model,
                schema=_response_schema(),
                messages=[
                    {"role": "system", "content": _system_prompt()},
                    {"role": "user", "content": _user_payload(indicators, features)},
                ],
            )
            parsed = LLMStructuredResponse.model_validate(parsed_dict)
            caveats = [
                *parsed.caveats,
                f"Inference provider: local model '{local_model}'.",
            ]
            return parsed.forecast_profile, caveats, True, f"local:{local_model}"
        except (ValidationError, ValueError, OSError, TimeoutError, json.JSONDecodeError) as exc:
            local_error = exc
            logger.warning("Local LLM forecast call failed: %s", exc)
            if provider == "local":
                return (
                    _fallback_profile(indicators, features),
                    [
                        f"Local LLM call failed or returned invalid JSON ({str(exc)[:180]}); returned deterministic fallback narrative.",
                    ],
                    False,
                    "fallback",
                )

    if provider in {"auto", "openai"} and api_key:
        payload = _openai_payload(model=model, indicators=indicators, features=features)
        try:
            raw = _call_openai(payload, api_key)
            parsed_dict = _extract_json_from_openai_response(raw)
            parsed = LLMStructuredResponse.model_validate(parsed_dict)
            caveats = [
                *parsed.caveats,
                f"Inference provider: OpenAI model '{model}'.",
            ]
            return parsed.forecast_profile, caveats, True, f"openai:{model}"
        except (ValidationError, ValueError, OSError, TimeoutError, json.JSONDecodeError) as exc:
            logger.warning("OpenAI forecast call failed: %s", exc)
            return (
                _fallback_profile(indicators, features),
                [
                    "OpenAI response validation failed; returned deterministic fallback narrative.",
                ],
                False,
                "fallback",
            )

    if provider == "openai" and not api_key:
        return (
            _fallback_profile(indicators, features),
            ["LLM fallback mode: LLM_PROVIDER=openai but OPENAI_API_KEY is not configured."],
            False,
            "fallback",
        )

    return (
        _fallback_profile(indicators, features),
        [
            (
                f"LLM fallback mode: local model unavailable ({str(local_error)[:180]}), and no OpenAI API key configured."
                if local_error
                else "LLM fallback mode: no reachable local model and no OpenAI API key configured."
            ),
        ],
        False,
        "fallback",
    )


def classify_vineyard_zones(
    zones: list[dict],
    model: str = DEFAULT_OPENAI_MODEL,
    *,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
    provider_override: str | None = None,
) -> tuple[dict[str, dict], list[str], bool]:
    if not zones:
        return {}, ["No zones were provided for vineyard classification."], False

    provider, local_model, local_base_url, api_key = _read_llm_env(
        openai_key_override=openai_key_override,
        ollama_url_override=ollama_url_override,
        ollama_model_override=ollama_model_override,
        provider_override=provider_override,
    )
    local_error: Exception | None = None

    if provider in {"auto", "local"}:
        try:
            parsed_dict = _call_ollama(
                base_url=local_base_url,
                model=local_model,
                schema=_zone_response_schema(),
                messages=[
                    {"role": "system", "content": _zone_system_prompt()},
                    {"role": "user", "content": _zone_user_payload(zones)},
                ],
            )
            parsed = VineyardZoneResponse.model_validate(parsed_dict)
            out = {
                row.zone_id: {
                    "classification": row.classification,
                    "vineyard_likelihood": row.vineyard_likelihood,
                    "rationale": row.rationale,
                    "evidence": row.evidence,
                }
                for row in parsed.zones
            }
            caveats = [*parsed.caveats, f"Zone inference provider: local model '{local_model}'."]
            return out, caveats, True
        except (ValidationError, ValueError, OSError, TimeoutError, json.JSONDecodeError) as exc:
            local_error = exc
            logger.warning("Local LLM zone classification failed: %s", exc)
            if provider == "local":
                return (
                    {},
                    [f"Local zone-classifier failed ({str(exc)[:180]}). Falling back to rule-based zones."],
                    False,
                )

    if provider in {"auto", "openai"} and api_key:
        payload = _openai_zone_payload(model=model, zones=zones)
        try:
            raw = _call_openai(payload, api_key)
            parsed_dict = _extract_json_from_openai_response(raw)
            parsed = VineyardZoneResponse.model_validate(parsed_dict)
            out = {
                row.zone_id: {
                    "classification": row.classification,
                    "vineyard_likelihood": row.vineyard_likelihood,
                    "rationale": row.rationale,
                    "evidence": row.evidence,
                }
                for row in parsed.zones
            }
            return out, parsed.caveats, True
        except (ValidationError, ValueError, OSError, TimeoutError, json.JSONDecodeError) as exc:
            logger.warning("OpenAI zone classification failed: %s", exc)
            return {}, ["OpenAI zone classification validation failed. Falling back to rules."], False

    if provider == "openai" and not api_key:
        return (
            {},
            ["LLM zone fallback: LLM_PROVIDER=openai but OPENAI_API_KEY is not configured."],
            False,
        )

    return (
        {},
        [
            (
                f"LLM zone fallback: local model unavailable ({str(local_error)[:180]}), and no OpenAI API key configured."
                if local_error
                else "LLM zone fallback: no reachable local model and no OpenAI API key configured."
            ),
        ],
        False,
    )


def _fallback_agent_response(message: str, analysis_result: dict) -> RegionAgentResponse:
    top_level = sorted(analysis_result.keys())
    question = message.strip() or "your request"
    return RegionAgentResponse(
        answer=(
            "I could not reach a chat-capable LLM provider, so this is a deterministic fallback. "
            f"I can confirm the analysis snapshot is available with fields: {', '.join(top_level)}. "
            f"For '{question}', I can only rely on these existing fields."
        ),
        data_points_used=top_level[:8],
        confidence="low",
        caveats=[
            "Agent fallback mode: no valid chat model response was available.",
        ],
    )


def chat_about_analysis_data(
    *,
    message: str,
    analysis_result: dict,
    history: list[dict] | None = None,
    model: str = DEFAULT_OPENAI_MODEL,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
    provider_override: str | None = None,
) -> tuple[RegionAgentResponse, list[str], bool, str]:
    provider, local_model, local_base_url, api_key = _read_llm_env(
        openai_key_override=openai_key_override,
        ollama_url_override=ollama_url_override,
        ollama_model_override=ollama_model_override,
        provider_override=provider_override,
    )

    history_items: list[RegionChatTurn] = []
    for item in history or []:
        try:
            history_items.append(RegionChatTurn.model_validate(item))
        except ValidationError:
            continue
    history_items = history_items[-12:]

    local_error: Exception | None = None

    if provider in {"auto", "local"}:
        try:
            raw = _call_ollama(
                base_url=local_base_url,
                model=local_model,
                schema=_agent_response_schema(),
                messages=[
                    {"role": "system", "content": _agent_system_prompt()},
                    {
                        "role": "user",
                        "content": _agent_user_payload(
                            message=message,
                            analysis_result=analysis_result,
                            history=history_items,
                        ),
                    },
                ],
            )
            parsed = RegionAgentResponse.model_validate(raw)
            caveats = [*parsed.caveats, f"Agent provider: local model '{local_model}'."]
            return parsed, caveats, True, f"local:{local_model}"
        except (ValidationError, ValueError, OSError, TimeoutError, json.JSONDecodeError) as exc:
            local_error = exc
            logger.warning("Local LLM agent call failed: %s", exc)
            if provider == "local":
                fallback = _fallback_agent_response(message, analysis_result)
                caveats = [*fallback.caveats, f"Local agent call failed ({str(exc)[:180]})."]
                return fallback, caveats, False, "fallback"

    if provider in {"auto", "openai"} and api_key:
        payload = _openai_agent_payload(
            model=model,
            message=message,
            analysis_result=analysis_result,
            history=history_items,
        )
        try:
            raw = _call_openai(payload, api_key)
            parsed_dict = _extract_json_from_openai_response(raw)
            parsed = RegionAgentResponse.model_validate(parsed_dict)
            return parsed, parsed.caveats, True, f"openai:{model}"
        except (ValidationError, ValueError, OSError, TimeoutError, json.JSONDecodeError) as exc:
            logger.warning("OpenAI agent call failed: %s", exc)
            fallback = _fallback_agent_response(message, analysis_result)
            caveats = [*fallback.caveats, "OpenAI agent response validation failed."]
            return fallback, caveats, False, "fallback"

    fallback = _fallback_agent_response(message, analysis_result)
    if provider == "openai" and not api_key:
        caveats = [*fallback.caveats, "OPENAI_API_KEY is not configured for openai provider."]
        return fallback, caveats, False, "fallback"
    if local_error:
        caveats = [
            *fallback.caveats,
            f"Local agent unavailable ({str(local_error)[:180]}), and no OpenAI key configured.",
        ]
        return fallback, caveats, False, "fallback"
    return fallback, fallback.caveats, False, "fallback"
