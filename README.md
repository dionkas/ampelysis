# Ampelysis — Satellite Intelligence for Your Vineyard

Ampelysis fuses satellite imagery, climate data, and terrain analysis to deliver season-level vineyard diagnostics — harvest timing, disease risk, vine health trends, and wine style forecasts. An LLM layer translates the science into actionable management recommendations.

---

## Features

- **Satellite-driven health monitoring** — NDVI, NDRE, NDMI vegetation indices from Sentinel-2; radar backscatter from Sentinel-1
- **Climate integration** — growing degree days, heat stress, humidity index, diurnal range via Open-Meteo ERA5
- **Terrain context** — elevation, slope, and aspect from SRTM, factored into microclimate scoring
- **AI-powered forecasting** — LLM generates season narratives, harvest timing, disease risk, and management actions
- **Vineyard zone classification** — sub-polygon segmentation with likelihood scoring (LLM or rule-based fallback)
- **Historical backtesting** — compare indicator trajectories across multiple seasons
- **Conversational agent** — grounded Q&A against completed analysis runs
- **Satellite timeline** — NASA GIBS imagery overlay with date scrubbing (true-colour and vegetation false-colour)
- **BYOK** — bring your own OpenAI key or Ollama endpoint via the UI, no server config needed
- **Simulated mode** — runs fully without any external credentials using deterministic sample data

## Architecture

```
ampelysis/
  pipeline/          # Data providers, feature extraction, rule engine, LLM integration
  services/api/      # FastAPI — async job queue, SQLite persistence, REST endpoints
  web/               # Next.js 14 — MapLibre + deck.gl map, dashboard, charts
  config/            # Experiment config (season windows, backtest years)
  docs/              # API reference, Postman collection
```

**Stack:** Python 3.11+ · FastAPI · Google Earth Engine · Open-Meteo · Ollama/OpenAI · Next.js · MapLibre GL · deck.gl · Tailwind CSS

---

## Quick Start

```bash
git clone git@github.com:dionkas/ampelysis.git
cd ampelysis

# Backend
python3 -m venv .venv && source .venv/bin/activate
pip install -e "pipeline[dev]" -e "services/api[dev]"
cd services/api && set -a && source .env && set +a
uvicorn app.main:app --reload --port 8000

# Frontend (new terminal)
cd web && yarn install && yarn dev
```

Backend: http://localhost:8000/docs | Frontend: http://localhost:3000

The app runs in **simulated mode** by default — no API keys required to explore the full workflow.

---

## How Analysis Works

When you submit an analysis job (region + season window), the pipeline runs three data-collection steps in parallel, then feeds everything into a rule engine and optionally an LLM.

### 1. Data collection

| Source | Provider | What it collects |
|--------|----------|-----------------|
| **Satellite** | Google Earth Engine (Sentinel-2 & Sentinel-1) | NDVI (canopy vigor), NDRE (canopy stress), NDMI (moisture), brightness, radar backscatter, dark pixel ratio. Cloud-masked median composite over the season window. Per-zone metrics for a 3×3 grid. |
| **Climate** | Open-Meteo ERA5 archive | Growing degree days (10°C base), precipitation, avg/min temperature, diurnal range, heat stress days (≥35°C), consecutive humid days (RH ≥70%), humidity index. |
| **Terrain** | Open-Meteo elevation API (9-point grid) | Mean elevation, slope gradient, aspect southness (−1 to +1). |

A derived `shadow_stress` index is computed from dark pixel ratio, slope, aspect, and temperature.

Without GEE credentials, satellite data is simulated. Climate and terrain work without credentials.

### 2. Rule engine

Five indicators are always computed deterministically from the collected features:

| Indicator | What it measures | Values |
|-----------|-----------------|--------|
| **Ripening pace shift** | Thermal accumulation trend | decrease · stable · increase |
| **Acidity pressure** | Diurnal range and heat balance | low · moderate · high |
| **Phenolic maturity risk** | Heat stress vs. canopy vigor | low · moderate · high |
| **Disease pressure proxy** | Consecutive humidity and rain days | low · moderate · high |
| **Style drift direction** | Overall vintage character shift | leaner · balanced · riper |

### 3. LLM layer (optional)

If an LLM is available (Ollama or OpenAI), it receives the full feature set and rule-engine indicators as a JSON payload. It produces:

- **Forecast profile** — a narrative summary of season-to-harvest impact, 3+ key drivers, and 3+ management recommendations.
- **Vineyard zone classification** — each zone in the 3×3 grid classified as `likely_vineyard`, `uncertain`, or `unlikely_vineyard` with a 0–1 likelihood score, rationale, and evidence.

Both outputs follow strict JSON schemas enforced by the caller. The LLM is instructed to use only the provided data and never invent measurements.

Without an LLM, the forecast falls back to a templated summary built from the rule-engine outputs, and zone classification uses a weighted formula: `0.48 × vigor + 0.20 × moisture + 0.18 × structure − penalties`.

### 4. Agent chat

After analysis completes, the AI Agent tab lets you ask natural-language questions. The full analysis result is passed as context, along with up to 12 turns of chat history. Responses include confidence level, data points referenced, and caveats.

---

## LLM Configuration

The platform uses an LLM for forecast narratives and zone classification. It works with a local model via Ollama, a cloud model via OpenAI, or no LLM at all (rule-based fallback).

### Ollama (local, free)

Any Ollama-compatible model works. Pull a model, start the server, and Ampelysis auto-detects it at `http://localhost:11434`:

```bash
ollama pull <model>
ollama serve
```

#### Choosing a local model

| Model | VRAM / RAM | Quality | Speed | Best for |
| ----- | ---------- | ------- | ----- | -------- |
| `qwen2.5:7b-instruct` (default) | ~6 GB | Good | Fast | Low-resource machines, quick iteration |
| `llama3.1` (8B) | ~8 GB | Better | Moderate | Balanced quality and resource use |
| `llama3.1:70b` | ~40 GB | Best | Slow | Dedicated GPU servers, highest accuracy |

To switch models, set `LOCAL_LLM_MODEL` in `services/api/.env`:

```bash
LOCAL_LLM_MODEL=llama3.1
```

Or pass it per-run from the dashboard via the BYOK panel (`ollama_model` field).

#### Docker alternative

```bash
docker run -d --name ollama -p 11434:11434 -v ollama:/root/.ollama ollama/ollama
docker exec -it ollama ollama pull qwen2.5:7b-instruct
```

### OpenAI

Set in `services/api/.env`:

```
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini
```

Or enter your key in the **API Keys** view in the dashboard (stored in browser localStorage, overrides server config).

### No LLM

Falls back to rule-based indicators and zone classification. Forecast narrative won't be generated.

### Routing logic

| `LLM_PROVIDER` | Behavior |
|-----------------|----------|
| `auto` (default) | Ollama → OpenAI → rule-based fallback |
| `local` | Ollama only → rule-based fallback |
| `openai` | OpenAI only (requires key) |

---

## Environment Variables

### Backend — `services/api/.env`

```bash
# Server
API_ENV=development
API_HOST=127.0.0.1
API_PORT=8000

# Paths
DATABASE_PATH=../../data/app.db
CONFIG_PATH=../../config/default_experiment.yaml

# Data providers
LIVE_DATA_MODE=auto          # auto | on | off
GEE_PROJECT=                 # Google Earth Engine project ID
GEE_SERVICE_ACCOUNT=
GEE_SERVICE_ACCOUNT_KEY_PATH=
SENTINEL2_CLOUD_MAX_PCT=30

# LLM
LLM_PROVIDER=auto            # auto | local | openai
LOCAL_LLM_BASE_URL=http://localhost:11434
LOCAL_LLM_MODEL=qwen2.5:7b-instruct
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4o-mini

# Security
CORS_ORIGINS=*
```

### Frontend — `web/.env.local`

```bash
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000
```

---

## Data Modes

Controlled by `LIVE_DATA_MODE`:

| Mode | Description |
|------|-------------|
| **LIVE** | Real data from GEE (satellite) and Open-Meteo (climate) |
| **FALLBACK** | Satellite unavailable; estimates derived from climate data |
| **SIMULATED** | Deterministic sample values based on region coordinates — no external APIs |

`auto` uses live data when credentials exist, simulated otherwise. `off` forces simulated mode.

Climate (Open-Meteo) and terrain (SRTM) work without credentials. Only satellite data requires GEE.

---

## Google Earth Engine Setup

Required only for live Sentinel-2/Sentinel-1 data:

1. Sign up at [earthengine.google.com](https://earthengine.google.com/)
2. Create a Cloud project with Earth Engine API enabled
3. Create a service account and download the JSON key
4. Configure in `.env`:

```
GEE_PROJECT=your-project-id
GEE_SERVICE_ACCOUNT=sa@your-project.iam.gserviceaccount.com
GEE_SERVICE_ACCOUNT_KEY_PATH=/path/to/key.json
```

---

## API

Swagger UI at http://localhost:8000/docs when running. Full reference: [docs/API.md](docs/API.md)

Key endpoints:

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/v1/regions` | Create a region (polygon + metadata) |
| `POST` | `/api/v1/analysis-jobs` | Queue analysis for a region + season window |
| `GET` | `/api/v1/analysis-jobs/{id}/results` | Retrieve completed analysis |
| `GET` | `/api/v1/analysis-jobs/{id}/timeline` | Monthly NDVI/NDRE/NDMI snapshots |
| `POST` | `/api/v1/analysis-jobs/{id}/agent-chat` | Conversational Q&A against results |
| `POST` | `/api/v1/backtests` | Queue multi-season historical comparison |
| `GET` | `/api/v1/system-status` | LLM, GEE, climate provider readiness |

---

## Tests

```bash
cd pipeline && pytest -q    # Python
cd web && yarn test          # Frontend
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `ModuleNotFoundError` on startup | Activate venv and run `pip install -e "pipeline[dev]" -e "services/api[dev]"` |
| Frontend shows "API unreachable" | Backend not running on port 8000, or `NEXT_PUBLIC_API_BASE_URL` misconfigured |
| "LLM unavailable" in forecast | Start Ollama (`ollama serve`) or set `OPENAI_API_KEY` |
| Ollama running but not detected | Check `LLM_PROVIDER` is `auto` or `local`; verify model is pulled (`ollama list`) |
| Results show SIMULATED | Expected without GEE credentials — configure GEE for live satellite data |
| `.env` changes not taking effect | The server does not auto-reload `.env`. Stop the server, re-source (`set -a && source .env && set +a`), and restart |

---

## License

Decision-support tooling only. Outputs do not replace field sampling, lab analysis, or professional agronomic advice.
