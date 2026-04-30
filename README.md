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
cd services/api && uvicorn app.main:app --reload --port 8000

# Frontend (new terminal)
cd web && yarn install && yarn dev
```

Backend: http://localhost:8000/docs | Frontend: http://localhost:3000

The app runs in **simulated mode** by default — no API keys required to explore the full workflow.

---

## LLM Configuration

The platform uses an LLM for forecast narratives and zone classification. Three options:

### Ollama (local, free)

```bash
ollama pull qwen2.5:7b-instruct
ollama serve
```

Auto-detected at `http://localhost:11434`. For better output, use `llama3.1` (16 GB RAM):

```bash
ollama pull llama3.1
# Then set LOCAL_LLM_MODEL=llama3.1 in services/api/.env
```

**Docker alternative:**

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

---

## License

Decision-support tooling only. Outputs do not replace field sampling, lab analysis, or professional agronomic advice.
