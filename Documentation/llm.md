# LLM Contract Specification

Last updated: July 29, 2026

This document defines the **stable contract** between:
- pipeline feature/rules output
- LLM provider adapters (OpenAI/Ollama/local)
- downstream API/UI consumers

If you swap models or providers, keep this contract unchanged and the rest of the app will continue to work.

## 1) Contract Scope

The project currently uses 3 structured LLM contracts:

1. `Forecast Profile Contract`
   - Input: region-level indicators + features.
   - Output: `forecast_profile` narrative fields + `caveats`.

2. `Vineyard Zone Classification Contract`
   - Input: per-zone spectral/radar metrics.
   - Output: zone classifications with likelihood + rationale + caveats.

3. `Analysis Agent Chat Contract`
   - Input: user question + recent chat history + full analysis snapshot.
   - Output: grounded answer + data points used + confidence + caveats.

All three contracts are strict JSON and validated with Pydantic.

## 2) Canonical Implementation Points

Source files (repo-relative):
- [`pipeline/src/vineyard_pipeline/llm.py`](../pipeline/src/vineyard_pipeline/llm.py): schemas, prompts, transport, routing
- [`pipeline/src/vineyard_pipeline/models.py`](../pipeline/src/vineyard_pipeline/models.py): domain models fed into the payloads
- [`pipeline/src/vineyard_pipeline/orchestrator.py`](../pipeline/src/vineyard_pipeline/orchestrator.py): merges LLM output and caveats into `AnalysisResult`
- [`pipeline/src/vineyard_pipeline/zones.py`](../pipeline/src/vineyard_pipeline/zones.py): builds the zone payload and applies the rules fallback

Validation/enforcement:
- JSON schema definitions in `_response_schema()`, `_zone_response_schema()` and `_agent_response_schema()`
- Pydantic validation in:
  - `LLMStructuredResponse`
  - `VineyardZoneResponse`
  - `RegionAgentResponse`

## 3) Forecast Profile Contract

### 3.1 Input Sent To LLM

System instruction:
- "You are a viticulture analyst. Use provided indicators and features only. Do not provide operational directives as certainties. Return JSON only and match the schema exactly."

User payload JSON:

```json
{
  "indicators": {
    "ripening_pace_shift": "decrease|stable|increase",
    "acidity_pressure": "low|moderate|high",
    "phenolic_maturity_risk": "low|moderate|high",
    "disease_pressure_proxy": "low|moderate|high",
    "style_drift_direction": "leaner|balanced|riper"
  },
  "features": {
    "area_ha": 0.0,
    "centroid_lon": 0.0,
    "centroid_lat": 0.0,
    "shadow_stress": 0.0,
    "satellite": {
      "ndvi_mean": 0.0,
      "ndre_mean": 0.0,
      "ndmi_mean": 0.0,
      "brightness_mean": 0.0,
      "radar_backscatter_vv": 0.0,
      "dark_pixel_ratio": 0.0
    },
    "climate": {
      "gdd": 0.0,
      "precipitation_mm": 0.0,
      "avg_temp_c": 0.0,
      "min_temp_c": 0.0,
      "diurnal_temp_range_c": 0.0,
      "heat_stress_days": 0,
      "rainy_days": 0,
      "consec_humid_days": 0,
      "humidity_index": 0.0
    },
    "terrain": {
      "elevation_mean_m": 0.0,
      "slope_mean_deg": 0.0,
      "aspect_southness": 0.0
    }
  },
  "task": "Generate season-to-harvest vineyard impact profile with explicit caveats."
}
```

> **This block is illustrative, not authoritative.** `_user_payload()` serialises
> `indicators.model_dump()` and `features.model_dump()` wholesale, so the real payload is
> always exactly whatever `VineyardIndicators` and `VineyardFeatures` currently declare in
> [`models.py`](../pipeline/src/vineyard_pipeline/models.py). Adding a feature field changes
> the prompt automatically. No edit here is required for the code to stay correct, but this
> sample should be refreshed so it does not mislead.

### 3.2 Required LLM Response Shape

```json
{
  "forecast_profile": {
    "summary": "string",
    "key_drivers": ["string", "string", "string"],
    "management_considerations": ["string", "string", "string"]
  },
  "caveats": ["string"]
}
```

Rules:
- No extra top-level keys (`additionalProperties=false`)
- `key_drivers` minimum 3 entries
- `management_considerations` minimum 3 entries
- `caveats` minimum 1 entry

## 4) Vineyard Zone Classification Contract

### 4.1 Input Sent To LLM

System instruction:
- "You are a vineyard remote-sensing analyst. Classify each zone as likely_vineyard, uncertain, or unlikely_vineyard using only provided metrics. Return strict JSON."

User payload JSON:

```json
{
  "zones": [
    {
      "zone_id": "zone_01",
      "rule_likelihood": 0.71,
      "rule_classification": "likely_vineyard",
      "metrics": {
        "ndvi_mean": 0.62,
        "ndmi_mean": 0.21,
        "brightness_mean": 0.27,
        "radar_backscatter_vv": -10.5,
        "dark_pixel_ratio": 0.11
      }
    }
  ],
  "task": "Classify vineyard likelihood per zone using spectral/radar metrics. Preserve zone_id exactly and provide evidence strings."
}
```

### 4.2 Required LLM Response Shape

```json
{
  "zones": [
    {
      "zone_id": "zone_01",
      "classification": "likely_vineyard",
      "vineyard_likelihood": 0.74,
      "rationale": "string",
      "evidence": ["string"]
    }
  ],
  "caveats": ["string"]
}
```

Rules:
- `classification` must be one of `likely_vineyard | uncertain | unlikely_vineyard`
- `vineyard_likelihood` must be in `[0.0, 1.0]`
- No extra fields

## 5) Python Contract Types (Canonical)

```python
from typing import Literal
from pydantic import BaseModel, Field

class ForecastProfile(BaseModel):
    summary: str
    key_drivers: list[str]
    management_considerations: list[str]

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
```

LLM entrypoints. `DEFAULT_OPENAI_MODEL` reads the `OPENAI_MODEL` environment variable and
falls back to `gpt-4o-mini`. The three `*_override` arguments carry BYOK credentials supplied
per-request by the client and take precedence over environment configuration:

```python
DEFAULT_OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4o-mini")

def generate_forecast_profile(
    indicators: VineyardIndicators,
    features: VineyardFeatures,
    model: str = DEFAULT_OPENAI_MODEL,
    *,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
) -> tuple[ForecastProfile, list[str], bool, str]: ...
    # 4th element is the provider marker: 'local:<model>', 'openai:<model>'
    # or 'fallback'. Surfaced on AnalysisResult.forecast_provider so the UI can
    # state which model wrote a narrative.

def classify_vineyard_zones(
    zones: list[dict],
    model: str = DEFAULT_OPENAI_MODEL,
    *,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
) -> tuple[dict[str, dict], list[str], bool]: ...
```

Note that `model` only applies to the OpenAI path. The Ollama path uses `LOCAL_LLM_MODEL`
(or `ollama_model_override`), resolved in `_read_llm_env()`.

## 6) TypeScript Consumer Interfaces

Use these as stable app-level interfaces when changing provider internals.

```ts
export interface ForecastProfile {
  summary: string;
  key_drivers: string[];
  management_considerations: string[];
}

export interface ForecastLLMResponse {
  forecast_profile: ForecastProfile;
  caveats: string[];
}

export interface VineyardZoneLLMRow {
  zone_id: string;
  classification: "likely_vineyard" | "uncertain" | "unlikely_vineyard";
  vineyard_likelihood: number; // 0..1
  rationale: string;
  evidence: string[];
}

export interface ZoneLLMResponse {
  zones: VineyardZoneLLMRow[];
  caveats: string[];
}
```

## 7) Provider Transport Mapping

Both transports go through `_call_json()`, a plain `urllib.request` POST. There is no vendor
SDK dependency in the pipeline.

### OpenAI
- Endpoint: `POST https://api.openai.com/v1/responses`
- Auth: `Authorization: Bearer {api_key}`
- Timeout: 45 s
- Uses `text.format = { type: "json_schema", strict: true }` with a per-contract schema `name`:
  - `vineyard_forecast_response`
  - `vineyard_zone_classification_response`
  - `vineyard_analysis_agent_response`
- Prompts go in `input` (not `messages`) as system + user roles
- Response is parsed by `_extract_json_from_openai_response()`, which tries `output_text`
  first, then walks `output[].content[]` for the first `output_text` part

### Local Ollama
- Endpoint: `POST {LOCAL_LLM_BASE_URL}/api/chat`
- Timeout: 180 s (local models are slower; sized for CPU inference)
- Uses:
  - `messages` (system + user)
  - `format` = JSON schema
  - `options.temperature = 0.1`
  - `stream = false`
- Response body is parsed from `message.content` as JSON; empty content raises

## 8) Fallback + Error Semantics

### Forecast generation fallback
- Local failure in `LLM_PROVIDER=local` -> deterministic fallback narrative
- OpenAI schema/validation failure -> deterministic fallback narrative
- No available provider -> deterministic fallback narrative

### Zone classification fallback
- If zone LLM response invalid/unavailable:
  - falls back to rule-based zone classifications
  - zone `source` becomes `rules_fallback`

These caveats are merged by orchestrator into final `result.caveats`.

## 9) Full Analysis Result Fields Impacted By LLM Contract

Current analysis result includes:
- `forecast_profile`
- `caveats`
- `forecast_provider` (`local:<model>` | `openai:<model>` | `fallback`, defaults to `unknown` on results persisted before the field existed)
- `vineyard_zones[]` (with source `llm|rules_fallback`)
- `data_sources` (provenance for satellite/climate/terrain providers)

Frontend usage:
- map overlays for `vineyard_zones`
- dashboard cards for LLM/rules outputs
- "Written by" badge on the Overview summary, from `forecast_provider`
- raw JSON block in "Data Used In This LLM Pass"

## 10) How To Swap LLM Provider Safely

Required invariants:
1. Keep both response schemas unchanged.
2. Keep strict validation before returning to orchestrator.
3. Keep fallback behavior and caveat propagation.
4. Preserve `vineyard_likelihood` numeric range and zone classification enum.

Practical adapter checklist:
1. Implement transport call.
2. Feed the same system/user payload contract.
3. Parse JSON.
4. Validate with existing Pydantic models.
5. Return typed tuple signatures unchanged.

If these 5 hold, model/provider changes should be low-risk for API/UI.

## 11) Analysis Agent Chat Contract

### 11.1 Input Sent To LLM

System instruction:
- "You are a vineyard analytics assistant. Answer ONLY from the provided analysis data snapshot and conversation history. If data is missing, explicitly say it is unavailable. Do not invent measurements. Return strict JSON."

User payload shape:

```json
{
  "task": "Answer the user's question using only this analysis snapshot. Reference data fields in `data_points_used`.",
  "question": "What does this run say about confidence?",
  "history": [
    {"role": "user", "content": "Summarize this run."},
    {"role": "assistant", "content": "Summary..."}
  ],
  "analysis_snapshot": { }
}
```

`analysis_snapshot` is the **entire** persisted `AnalysisResult` JSON, passed through
unfiltered: `region_id`, `generated_at`, `season_window`, `indicators`, `forecast_profile`,
`confidence`, `caveats`, `data_quality`, `features`, `vineyard_zones`, `data_sources`, and
`advisory_disclaimer`. Any field the agent cites in `data_points_used` is therefore
addressable by its dotted path in the result, e.g. `features.shadow_stress`.

### 11.2 Required LLM Response Shape

```json
{
  "answer": "string",
  "data_points_used": ["features.shadow_stress", "confidence.value"],
  "confidence": "low|medium|high",
  "caveats": ["string"]
}
```

### 11.3 Python Interface

```python
def chat_about_analysis_data(
    *,
    message: str,
    analysis_result: dict,
    history: list[dict] | None = None,
    model: str = DEFAULT_OPENAI_MODEL,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
) -> tuple[RegionAgentResponse, list[str], bool, str]: ...
```

History handling: each item is validated into a `RegionChatTurn`, malformed turns are
silently dropped, and the list is truncated to the **last 12 turns** before being sent.

Returned tuple:
- `RegionAgentResponse`: structured answer
- `list[str]`: merged caveats
- `bool`: whether LLM was used successfully
- `str`: provider marker (`local:...`, `openai:...` or `fallback`)

### 11.4 API Interface

Endpoint:
- `POST /api/v1/analysis-jobs/{job_id}/agent-chat`

Request:

```ts
interface AnalysisAgentChatRequest {
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
}
```

Response:

```ts
interface AnalysisAgentChatResponse {
  answer: string;
  data_points_used: string[];
  confidence: "low" | "medium" | "high";
  caveats: string[];
  provider: string;
}
```
