# LLM Contract Specification

Last updated: April 11, 2026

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

Both contracts are strict JSON and validated with Pydantic.

## 2) Canonical Implementation Points

Source files:
- `/Users/dionysiskastellanis/Workspace/side-projects/satellite-image-analysis/pipeline/src/vineyard_pipeline/llm.py`
- `/Users/dionysiskastellanis/Workspace/side-projects/satellite-image-analysis/pipeline/src/vineyard_pipeline/models.py`
- `/Users/dionysiskastellanis/Workspace/side-projects/satellite-image-analysis/pipeline/src/vineyard_pipeline/orchestrator.py`

Validation/enforcement:
- JSON schema definition in `_response_schema()` and `_zone_response_schema()`
- Pydantic validation in:
  - `LLMStructuredResponse`
  - `VineyardZoneResponse`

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
      "ndmi_mean": 0.0,
      "brightness_mean": 0.0,
      "radar_backscatter_vv": 0.0,
      "dark_pixel_ratio": 0.0
    },
    "climate": {
      "gdd": 0.0,
      "precipitation_mm": 0.0,
      "avg_temp_c": 0.0,
      "heat_stress_days": 0,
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
```

LLM entrypoints:

```python
def generate_forecast_profile(
    indicators: VineyardIndicators,
    features: VineyardFeatures,
    model: str = "gpt-5-mini",
) -> tuple[ForecastProfile, list[str], bool]: ...

def classify_vineyard_zones(
    zones: list[dict],
    model: str = "gpt-5-mini",
) -> tuple[dict[str, dict], list[str], bool]: ...
```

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

### OpenAI
- Endpoint: `POST https://api.openai.com/v1/responses`
- Uses `text.format = { type: "json_schema", strict: true }`
- Same schemas as above are supplied directly

### Local Ollama
- Endpoint: `POST {LOCAL_LLM_BASE_URL}/api/chat`
- Uses:
  - `messages` (system + user)
  - `format` = JSON schema
  - `stream=false`
- Response body is parsed from `message.content` as JSON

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
- `vineyard_zones[]` (with source `llm|rules_fallback`)
- `data_sources` (provenance for satellite/climate/terrain providers)

Frontend usage:
- map overlays for `vineyard_zones`
- dashboard cards for LLM/rules outputs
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
  "analysis_snapshot": {
    "region_id": "reg_...",
    "features": {},
    "indicators": {},
    "confidence": {},
    "caveats": [],
    "data_sources": {},
    "vineyard_zones": []
  }
}
```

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
    model: str = "gpt-5-mini",
) -> tuple[RegionAgentResponse, list[str], bool, str]: ...
```

Returned tuple:
- `RegionAgentResponse`: structured answer
- `list[str]`: merged caveats
- `bool`: whether LLM was used successfully
- `str`: provider marker (`local:...`, `openai:...`, or `fallback`)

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
