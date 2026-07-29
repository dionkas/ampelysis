# API Reference

Base URL: `http://localhost:8000`

## Quick Run

1. Start API (from the repo root):

```bash
source .venv/bin/activate
cd services/api
cp .env.example .env            # first run only
set -a && source .env && set +a # the server does not read .env by itself
uvicorn app.main:app --reload --port 8000
```

2. Open docs:
- Swagger UI: `http://localhost:8000/docs`
- OpenAPI JSON: `http://localhost:8000/openapi.json`

3. Postman collection:
- `docs/postman/Vineyard-API.postman_collection.json`

## Endpoints

### `GET /health`
Health check.

### `GET /api/v1/system-status`
Returns startup/runtime readiness snapshot used by dashboard status banner.

Includes:
- LLM readiness (`auto|local|openai`)
- GEE connectivity/config state
- Climate/Terrain provider live-vs-fallback mode
- `LIVE_DATA_MODE` effective value

### `GET /api/v1/llm-models`
Models the caller can choose between. Backs the dashboard model selector.

Returns:
- `local_reachable`, `local_error`, `local_base_url`
- `local_models[]`: `name`, `size_gb`, `parameter_size` (live from Ollama `/api/tags`)
- `local_default_model`: the server's `LOCAL_LLM_MODEL`
- `openai_configured`, `openai_model`
- `default_provider`: the server's `LLM_PROVIDER`

Not cached, so a model pulled a moment ago appears without restarting anything.
Honours `X-Ollama-Url` and `X-OpenAI-Key` so the response reflects the caller's
own BYOK settings.

### BYOK and routing headers

Accepted on any request. All are optional and take precedence over server config
for that request only.

| Header | Effect |
| ------ | ------ |
| `X-OpenAI-Key` | Use this OpenAI key |
| `X-Ollama-Url` | Use this Ollama endpoint |
| `X-Ollama-Model` | Use this local model |
| `X-LLM-Provider` | Pin routing to `auto`, `local` or `openai`. Unrecognised values are ignored and the server's `LLM_PROVIDER` applies |

### `POST /api/v1/regions`
Create region.

Request body:
```json
{
  "name": "Nemea Demo Block",
  "polygon": [
    [22.649, 37.796],
    [22.653, 37.796],
    [22.653, 37.799],
    [22.649, 37.799],
    [22.649, 37.796]
  ],
  "metadata": {
    "cultivar": "Agiorgitiko",
    "irrigation": "drip",
    "notes": "south-facing slope"
  }
}
```

### `GET /api/v1/regions`
List saved regions.

### `POST /api/v1/analysis-jobs`
Queue analysis for a saved region.

Request body:
```json
{
  "region_id": "reg_...",
  "start_date": "2025-04-01",
  "end_date": "2025-09-30",
  "options": {}
}
```

### `GET /api/v1/analysis-jobs/{job_id}`
Get analysis job status (`queued`, `running`, `completed`, `failed`).

### `GET /api/v1/analysis-jobs/{job_id}/results`
Get analysis result after job completion.

Result payload includes:
- `features`: aggregated satellite/climate/terrain metrics
- `data_sources`: provenance per data source (`live`, `fallback`, `simulated`)
- `vineyard_zones`: inferred sub-polygons with `classification`, `vineyard_likelihood`, `source` (`llm` or `rules_fallback`)
- `indicators`, `forecast_profile`, `confidence` and `caveats`

### `POST /api/v1/analysis-jobs/{job_id}/agent-chat`
Grounded chat against one completed analysis run.

Request body:
```json
{
  "message": "Which zones are likely vineyard and why?",
  "history": [
    {"role": "user", "content": "Summarize this run first."},
    {"role": "assistant", "content": "Summary..."}
  ]
}
```

Response body:
```json
{
  "answer": "string",
  "data_points_used": ["features.shadow_stress", "confidence.value"],
  "confidence": "low|medium|high",
  "caveats": ["string"],
  "provider": "local:qwen2.5:7b-instruct|openai:gpt-4o-mini|fallback"
}
```

### `POST /api/v1/backtests`
Queue historical backtest.

Request body:
```json
{
  "region_id": "reg_...",
  "baseline_season": 2025,
  "options": {}
}
```

### `GET /api/v1/backtests/{job_id}`
Get backtest job status.

### `GET /api/v1/analysis-jobs/{job_id}/timeline`
Get monthly vegetation index snapshots for the analysis season window.

Returns an array of monthly NDVI/NDRE/NDMI values. Only populated when satellite data is live (GEE connected); returns `[]` in simulated/fallback mode.

Response body:
```json
[
  {"month": "2025-04", "ndvi": 0.31, "ndre": 0.18, "ndmi": 0.12},
  {"month": "2025-05", "ndvi": 0.52, "ndre": 0.34, "ndmi": 0.25}
]
```

### `GET /api/v1/backtests/{job_id}/results`
Get backtest result after completion.
