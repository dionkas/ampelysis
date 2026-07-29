# Ampelysis

Satellite imagery, climate data and terrain analysis for season-level vineyard diagnostics. Covers harvest timing, disease risk, vine health trends and wine style forecasts. An LLM layer turns the numbers into plain-English recommendations.

**Runs with zero credentials.** Without API keys the app falls back to deterministic simulated data, so you can clone it and see the full dashboard in about two minutes.

---

## Table of Contents

- [Features](#features)
- [Quick Start](#quick-start)
- [Architecture](#architecture)
- [How Analysis Works](#how-analysis-works)
- [Code Map](#code-map)
- [Data Model](#data-model)
- [LLM Layer](#llm-layer)
- [Data Modes](#data-modes)
- [Frontend Tour](#frontend-tour)
- [Configuration](#configuration)
- [Google Earth Engine Setup](#google-earth-engine-setup)
- [API Reference](#api-reference)
- [CLI](#cli)
- [Tests](#tests)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Features

- **Satellite health monitoring**: NDVI, NDRE, NDMI from Sentinel-2; radar backscatter from Sentinel-1
- **Climate integration**: Growing degree days, heat stress, humidity index, diurnal range via Open-Meteo ERA5
- **Terrain context**: Elevation, slope and aspect from the Open-Meteo elevation API, used in microclimate scoring
- **LLM forecasting**: Season narratives, harvest timing, disease risk and management actions
- **Zone classification**: Sub-polygon segmentation with likelihood scoring (LLM or rule-based fallback)
- **Historical backtesting**: Compare indicator trajectories across multiple seasons
- **Conversational agent**: Q&A grounded in completed analysis runs
- **Satellite timeline**: NASA GIBS imagery overlay with date scrubbing (true-colour and vegetation false-colour)
- **BYOK**: Bring your own OpenAI key or Ollama endpoint via the UI
- **Simulated mode**: Runs without any external credentials using deterministic sample data

---

## Quick Start

```bash
git clone git@github.com:dionkas/ampelysis.git
cd ampelysis

python3 -m venv .venv && source .venv/bin/activate
pip install -e "pipeline[dev]" -e "services/api[dev]"
```

Then start both services. Use the script, or run them by hand. The two are equivalent.

### Option A: one command (recommended)

```bash
./scripts/start.sh
```

Starts the backend and frontend together and waits until both answer. **Press Ctrl-C to stop both.**

On first run it creates `services/api/.env` from the template and runs `yarn install` for you.

To run it in the background instead:

```bash
./scripts/start.sh -d     # detached
./scripts/stop.sh         # stop it again
```

| Command | What it does |
| --- | --- |
| `./scripts/start.sh` | Foreground. Ctrl-C stops both services. |
| `./scripts/start.sh -d` | Detached. Returns your shell; stop with `stop.sh`. |
| `./scripts/stop.sh` | Stops whatever `start.sh -d` left running. Safe to run twice. |
| `API_PORT=8001 WEB_PORT=3001 ./scripts/start.sh` | Use different ports. |
| `tail -f .run/logs/api.log` | Follow backend logs (detached mode). |
| `tail -f .run/logs/web.log` | Follow frontend logs. |

In detached mode, output goes to `.run/logs/` rather than your terminal, and PIDs are recorded in `.run/` so `stop.sh` can find them. That directory is gitignored.

If a port is already busy, `start.sh` says so and exits rather than half-starting. Run `./scripts/stop.sh` and try again.

### Option B: manually, in two terminals

Useful when you want the two logs separated, or you're only working on one side.

```bash
# Terminal 1: backend
source .venv/bin/activate
cd services/api
cp .env.example .env             # first run only; defaults work as-is
set -a && source .env && set +a  # the server does not read .env by itself
uvicorn app.main:app --reload --port 8000
```

```bash
# Terminal 2: frontend
cd web && yarn install && yarn dev
```

Stop each with Ctrl-C in its own terminal.

There are also single-service wrappers that handle the venv and `.env` sourcing for you: [`scripts/run_api.sh`](scripts/run_api.sh) and [`scripts/run_web.sh`](scripts/run_web.sh).

### Once it's up

| | URL |
| --- | --- |
| Frontend dashboard | <http://localhost:3000> |
| API (Swagger UI) | <http://localhost:8000/docs> |
| Health check | <http://localhost:8000/health> |

The app runs in **simulated mode** by default. No API keys required.

**First run:** open the dashboard → **Map** tab → pick a preset region (Nemea, Chianti and others ship in [`web/lib/presets.ts`](web/lib/presets.ts)) or draw your own polygon → **Analysis** tab → run. Results land in ~2–5 seconds without an LLM, or 10–60 seconds with one.

Or drive it headlessly. With the backend running, [`scripts/run_demo_analysis.sh`](scripts/run_demo_analysis.sh) creates a region, runs an analysis and prints the result.

---

## Architecture

Three deployable pieces with a strictly one-way dependency arrow. The pipeline is a plain Python library that knows nothing about HTTP; the API is a thin wrapper around it; the web app only talks REST.

```mermaid
flowchart TB
    subgraph browser["Browser"]
        WEB["<b>web/</b><br/>Next.js 14 · React 18<br/>MapLibre GL + deck.gl<br/>Tailwind CSS"]
    end

    subgraph server["Python backend"]
        API["<b>services/api/</b><br/>FastAPI · REST endpoints<br/>ThreadPoolExecutor job queue<br/>SQLite persistence"]
        PIPE["<b>pipeline/</b><br/>providers · features<br/>rules · zones · llm<br/>pure library, no web deps"]
    end

    subgraph external["External services, all optional"]
        GEE["Google Earth Engine<br/>Sentinel-2 / Sentinel-1"]
        OM["Open-Meteo<br/>ERA5 climate + elevation"]
        LLM["Ollama / OpenAI"]
        GIBS["NASA GIBS<br/>imagery tiles"]
    end

    DB[("data/app.db<br/>SQLite + WAL")]
    RUNS[("data/runs/<br/>JSON artifacts")]

    WEB -->|"REST + BYOK headers"| API
    WEB -.->|"tile requests"| GIBS
    API --> PIPE
    API <--> DB
    PIPE --> RUNS
    PIPE -.-> GEE
    PIPE -.-> OM
    PIPE -.-> LLM

    style WEB fill:#1e3a5f,stroke:#4a90d9,color:#fff
    style API fill:#2d4a2b,stroke:#6aa84f,color:#fff
    style PIPE fill:#2d4a2b,stroke:#6aa84f,color:#fff
```

Solid arrows are required, dotted arrows are optional. Every dotted dependency has a deterministic fallback.

### Repository layout

```
ampelysis/
├── pipeline/                       # Python library: the domain core
│   └── src/vineyard_pipeline/
│       ├── providers.py            # Satellite / climate / terrain adapters (live + mock)
│       ├── features.py             # Fan out to providers, compute shadow_stress
│       ├── rules.py                # Deterministic indicator engine + data quality
│       ├── zones.py                # 3x3 sub-polygon grid + likelihood scoring
│       ├── llm.py                  # 3 structured LLM contracts + provider routing
│       ├── orchestrator.py         # Wires the stages together; run + backtest
│       ├── models.py               # Pydantic domain models (single source of truth)
│       ├── geo.py                  # Polygon area, centroid, ring normalisation
│       ├── config.py               # YAML config loader (lru_cache'd)
│       ├── persistence.py          # Write run artifacts to data/runs/
│       └── cli.py                  # Headless runner, no API server needed
│
├── services/api/app/
│   ├── main.py                     # FastAPI app + all endpoints
│   ├── jobs.py                     # Background job execution (thread pool)
│   ├── repository.py               # SQLite CRUD
│   ├── db.py                       # Schema + connection
│   ├── schemas.py                  # Request/response models
│   ├── system_status.py            # Readiness probes for LLM / GEE / climate
│   └── geo.py                      # Polygon validation → HTTP 422
│
├── web/
│   ├── app/page.tsx                # Dashboard: all views, ~4k lines
│   ├── components/VineyardMap.tsx  # MapLibre + deck.gl + draw controls
│   └── lib/
│       ├── api.ts                  # Typed fetch client, injects BYOK headers
│       ├── types.ts                # Mirrors the Pydantic models
│       ├── presets.ts              # Real vineyard polygons for demos
│       └── translate.ts            # Machine labels → grower language
│
├── config/default_experiment.yaml  # Season window, backtest years, constraints
├── data/                           # app.db + runs/ + cache/
├── docs/                           # API.md + Postman collection
└── scripts/
    ├── start.sh                    # start backend + frontend together
    ├── stop.sh                     # stop what start.sh -d left running
    ├── run_api.sh                  # backend only
    ├── run_web.sh                  # frontend only
    ├── run_demo_analysis.sh        # end-to-end smoke test via the API
    ├── start_ollama_docker.sh      # pull a model and run Ollama in Docker
    └── check_local_llm.sh          # is the local model ready?
```

**Stack:** Python 3.11+ · FastAPI · Pydantic v2 · Google Earth Engine · Open-Meteo · Ollama/OpenAI · Next.js 14 · MapLibre GL · deck.gl · Tailwind CSS

---

## How Analysis Works

### Request lifecycle

Analysis is asynchronous. `POST` returns immediately with a job ID; the browser polls until the job reaches `completed`.

```mermaid
sequenceDiagram
    participant U as Browser
    participant A as FastAPI
    participant D as SQLite
    participant W as Worker thread
    participant P as Pipeline

    U->>A: POST /analysis-jobs<br/>region_id, dates, X-OpenAI-Key
    A->>A: Extract BYOK headers into options._byok
    A->>D: INSERT job (status=queued, progress=0)
    A->>W: executor.submit(...)
    A-->>U: 200 job_id, status=queued

    W->>D: UPDATE status=running, progress=0.15
    W->>P: run_region_analysis(region, season, byok)
    Note over P: providers → features → rules<br/>→ zones → LLM forecast
    P-->>W: AnalysisResult
    W->>D: UPDATE status=completed, progress=1.0, result_json

    loop every 1.5s
        U->>A: GET /analysis-jobs/{id}
        A->>D: SELECT
        A-->>U: status + progress
    end

    U->>A: GET /analysis-jobs/{id}/results
    A-->>U: full AnalysisResult
```

If the job fails, the exception message is stored on the job row and surfaced in the UI. The worker never crashes the server ([`jobs.py:68`](services/api/app/jobs.py#L68)).

### Pipeline stages

```mermaid
flowchart LR
    R["RegionInput<br/>polygon + metadata"] --> F
    S["SeasonWindow<br/>start / end date"] --> F

    subgraph F["1. build_features"]
        direction TB
        SAT["Satellite provider<br/>NDVI · NDRE · NDMI<br/>brightness · radar VV<br/>dark pixel ratio"]
        CLI["Climate provider<br/>GDD · precip · temps<br/>diurnal range<br/>heat stress · humidity"]
        TER["Terrain provider<br/>elevation · slope<br/>aspect southness"]
        SAT --> SS["shadow_stress<br/>derived index"]
        CLI --> SS
        TER --> SS
    end

    F --> RU["2. rules engine<br/><i>always deterministic</i>"]
    F --> ZO["3. zone grid<br/>3x3 sub-polygons"]

    RU --> IND["5 indicators<br/>+ data_quality<br/>+ confidence"]
    ZO --> ZS["per-zone likelihood<br/>rule score"]

    IND --> LL["4. LLM layer<br/><i>optional</i>"]
    ZS --> LL

    LL --> OUT["AnalysisResult"]
    IND -.->|"LLM unavailable"| OUT
    ZS -.->|"LLM unavailable"| OUT

    style RU fill:#2d4a2b,stroke:#6aa84f,color:#fff
    style LL fill:#4a3b2b,stroke:#d9a04a,color:#fff
    style OUT fill:#1e3a5f,stroke:#4a90d9,color:#fff
```

The green stage always runs. The amber stage is optional. Everything downstream of it has a deterministic path.

### 1. Data collection

Three providers are called from [`build_features`](pipeline/src/vineyard_pipeline/features.py#L20).

| Source | Provider | What it collects |
| --- | --- | --- |
| **Satellite** | Google Earth Engine (Sentinel-2 & Sentinel-1) | NDVI (canopy vigor), NDRE (canopy stress), NDMI (moisture), brightness, radar backscatter, dark pixel ratio. Cloud-masked median composite over the season window. Per-zone metrics for a 3×3 grid. |
| **Climate** | Open-Meteo ERA5 archive | Growing degree days (10 °C base, 26 °C cap), precipitation, avg/min temperature, diurnal range, heat stress days (≥35 °C), rainy days (≥1 mm), consecutive humid days (RH ≥70 %), humidity index. |
| **Terrain** | Open-Meteo elevation API (9-point grid) | Mean elevation, slope gradient, aspect southness (−1 to +1). |

A derived `shadow_stress` index blends dark pixel ratio, slope, aspect and temperature:

```
shadow_stress = 0.55·dark_pixels + 0.30·terrain_shading + 0.15·heat_component
```

**Graceful degradation is built into each provider, not bolted on.** `build_provider_bundle()` always constructs the *live* providers; each one wraps a mock instance and falls back to it internally when credentials are missing or a network call fails, updating its own `DataSourceStatus` so the UI can show exactly which sources were live ([`providers.py:378`](pipeline/src/vineyard_pipeline/providers.py#L378)).

Mock providers derive values from a **seeded RNG keyed on the region's coordinates**, so a simulated run is reproducible: the same polygon always yields the same numbers. That is what makes the no-credentials demo mode useful rather than noise.

### 2. Rule engine

Five indicators, always computed deterministically in [`rules.py`](pipeline/src/vineyard_pipeline/rules.py). Every threshold is a named module-level constant with a viticulture rationale in a comment, so the file reads as a documented domain model rather than magic numbers.

| Indicator | What it measures | Primary signals | Values |
| --- | --- | --- | --- |
| **Ripening pace shift** | Thermal accumulation trend | GDD, avg temp, shadow stress | decrease · stable · increase |
| **Acidity pressure** | Heat load offset by cool nights | avg temp, heat stress days, diurnal range | low · moderate · high |
| **Phenolic maturity risk** | Canopy stress vs. heat load | NDRE (0.40), heat stress (0.35), shadow (0.25) | low · moderate · high |
| **Disease pressure proxy** | Infection-window persistence | consecutive humid days (0.45), humidity (0.30), precip (0.15), NDMI (0.10) | low · moderate · high |
| **Style drift direction** | Overall vintage character | GDD, avg temp, shadow stress | leaner · balanced · riper |

Two design choices worth noting:

- **NDRE over NDVI for phenolics.** Red-edge reflectance saturates later than NDVI in dense canopy, making it the better stress discriminator at the growth stages that matter for tannin development.
- **Consecutive humid days dominate disease risk.** Total rainfall is a weak predictor; what drives downy and powdery mildew is an uninterrupted infection window, so the longest run of RH ≥70 % days carries triple the weight of precipitation.

The same module derives `data_quality` (a 0–1 score plus human-readable caveats) and `confidence` directly from it, so there is no separate confidence model. Small polygons, steep slopes and high dark-pixel ratios each subtract from the score and add an explanatory caveat.

### 3. Zone classification

[`zones.py`](pipeline/src/vineyard_pipeline/zones.py) splits the region polygon into a 3×3 grid (max 7 interior cells), fetches per-zone satellite metrics and scores each cell:

```
likelihood = 0.48·vigor + 0.20·moisture + 0.18·structure
           − 0.09·brightness_penalty − 0.05·dark_penalty
```

Thresholds: `≥0.62` → `likely_vineyard`, `≤0.35` → `unlikely_vineyard`, else `uncertain`.

The rule score is **always computed first** and then passed to the LLM as `rule_likelihood`, so the model refines a grounded estimate rather than inventing one. If the LLM is unavailable or returns invalid JSON, the rule score is used verbatim and the zone is tagged `source: "rules_fallback"`, visible per zone in the UI.

### 4. LLM layer (optional)

If a model is reachable, it receives the full feature set and rule-engine indicators as JSON and produces:

- **Forecast profile**: narrative summary of season-to-harvest impact, 3+ key drivers, 3+ management recommendations
- **Zone classification**: likelihood, classification and rationale per zone

Both outputs follow strict JSON schemas validated with Pydantic. The system prompt constrains the model to the provided data only.

Without an LLM, the forecast uses a templated summary built from rule-engine outputs, and zoning uses the weighted formula above. **A run never fails because the LLM is unavailable**. It degrades and appends a caveat explaining what happened.

### 5. Agent chat

After analysis completes, the **AI Agent** tab accepts natural-language questions. The full analysis result is passed as context along with up to 12 turns of chat history. Responses carry a confidence level, the specific data points referenced and caveats, so an answer can always be traced back to a number in the result.

### Backtesting

[`run_backtest`](pipeline/src/vineyard_pipeline/orchestrator.py#L97) loops `run_region_analysis` over each year in `config.experiment.backtest_years` (default `[2022, 2023, 2024]`), using an April 1 – September 30 window per season, and returns the indicator set and confidence value for each year for trajectory comparison.

---

## Code Map

Common changes and the files they touch.

| Task | Where to look |
| --- | --- |
| Add a new data source | [`providers.py`](pipeline/src/vineyard_pipeline/providers.py): implement the ABC, add a mock, register in `build_provider_bundle()` |
| Change how an indicator is scored | [`rules.py`](pipeline/src/vineyard_pipeline/rules.py): every threshold is a named constant at the top |
| Add a new indicator | [`models.py`](pipeline/src/vineyard_pipeline/models.py) → [`rules.py`](pipeline/src/vineyard_pipeline/rules.py) → [`types.ts`](web/lib/types.ts) → [`translate.ts`](web/lib/translate.ts) |
| Change LLM prompts or schemas | [`llm.py`](pipeline/src/vineyard_pipeline/llm.py): `_system_prompt()`, `_response_schema()` and friends |
| Add an API endpoint | [`main.py`](services/api/app/main.py) + [`schemas.py`](services/api/app/schemas.py) + [`repository.py`](services/api/app/repository.py) |
| Change zone geometry or weights | [`zones.py`](pipeline/src/vineyard_pipeline/zones.py): `_grid_zones()` and the weight constants |
| Reword the UI for growers | [`translate.ts`](web/lib/translate.ts) |
| Add a demo region | [`presets.ts`](web/lib/presets.ts) |

### Module notes

**[`providers.py`](pipeline/src/vineyard_pipeline/providers.py)** (720 lines, the largest module) has three ABCs, each with a live and a mock implementation. `GeeSatelliteProvider` lazily initialises the Earth Engine client once and caches the result; `Era5ClimateProvider` and `TerrainRasterProvider` hit Open-Meteo, which needs no credentials. All three expose `source_status()`, aggregated into the result's `data_sources` map.

**[`orchestrator.py`](pipeline/src/vineyard_pipeline/orchestrator.py)** (145 lines) is the seam. Read this file first; it wires every stage together in visible order and is where BYOK overrides thread down to the LLM calls.

**[`main.py`](services/api/app/main.py)** (248 lines) is deliberately flat. No routers, no service layer: endpoints call the repository directly. Jobs are fire-and-forget onto a 4-worker `ThreadPoolExecutor`.

**[`repository.py`](services/api/app/repository.py)** is plain `sqlite3` with JSON columns for polygons, options and results. No ORM.

---

## Data Model

[`models.py`](pipeline/src/vineyard_pipeline/models.py) is the single source of truth. [`web/lib/types.ts`](web/lib/types.ts) mirrors it on the frontend; keep them in sync when you add fields.

```mermaid
classDiagram
    class AnalysisResult {
        region_id: str
        generated_at: datetime
        confidence: Confidence
        caveats: list~str~
        advisory_disclaimer: str
    }
    class VineyardFeatures {
        area_ha: float
        centroid_lon: float
        centroid_lat: float
        shadow_stress: float
    }
    class SatelliteFeatures {
        ndvi_mean: float
        ndre_mean: float
        ndmi_mean: float
        brightness_mean: float
        radar_backscatter_vv: float
        dark_pixel_ratio: float
    }
    class ClimateFeatures {
        gdd: float
        precipitation_mm: float
        avg_temp_c: float
        min_temp_c: float
        diurnal_temp_range_c: float
        heat_stress_days: int
        rainy_days: int
        consec_humid_days: int
        humidity_index: float
    }
    class TerrainFeatures {
        elevation_mean_m
        slope_mean_deg
        aspect_southness
    }
    class VineyardIndicators {
        ripening_pace_shift
        acidity_pressure
        phenolic_maturity_risk
        disease_pressure_proxy
        style_drift_direction
    }
    class ForecastProfile {
        summary: str
        key_drivers: list~str~
        management_considerations: list~str~
    }
    class VineyardZone {
        id · polygon
        vineyard_likelihood: float
        classification
        rationale · evidence
        source: llm | rules_fallback
    }
    class DataQuality {
        score: float
        caveats: list~str~
    }
    class DataSourceStatus {
        provider: str
        mode: live | fallback | simulated
        details: str
    }

    AnalysisResult *-- VineyardFeatures
    AnalysisResult *-- VineyardIndicators
    AnalysisResult *-- ForecastProfile
    AnalysisResult *-- DataQuality
    AnalysisResult *-- "0..7" VineyardZone
    AnalysisResult *-- "3" DataSourceStatus
    VineyardFeatures *-- SatelliteFeatures
    VineyardFeatures *-- ClimateFeatures
    VineyardFeatures *-- TerrainFeatures
```

### Persistence

SQLite with WAL journaling ([`db.py`](services/api/app/db.py)). Three tables, JSON blobs for structured payloads:

```mermaid
erDiagram
    regions ||--o{ analysis_jobs : "has"
    regions ||--o{ backtest_jobs : "has"

    regions {
        TEXT id PK
        TEXT name
        TEXT polygon_json
        TEXT metadata_json
        TEXT created_at
    }
    analysis_jobs {
        TEXT id PK
        TEXT region_id FK
        TEXT status "queued|running|completed|failed"
        REAL progress
        TEXT error
        TEXT start_date
        TEXT end_date
        TEXT options_json "includes _byok"
        TEXT result_json
    }
    backtest_jobs {
        TEXT id PK
        TEXT region_id FK
        TEXT status
        REAL progress
        TEXT error
        INTEGER baseline_season
        TEXT options_json
        TEXT result_json
    }
```

Completed runs are additionally written to `data/runs/<run_id>/analysis_result.json` when `outputs.persist_artifacts` is enabled in the config.

---

## LLM Layer

### Provider routing

Routing is resolved per call in [`_read_llm_env`](pipeline/src/vineyard_pipeline/llm.py#L363), with BYOK overrides taking precedence over environment variables.

```mermaid
flowchart TD
    START([LLM call]) --> P{LLM_PROVIDER}

    P -->|auto| L1[Try Ollama]
    P -->|local| L2[Try Ollama]
    P -->|openai| O1{API key set?}

    L1 -->|ok| OK([Structured result<br/>+ provider caveat])
    L1 -->|fail| O2{API key set?}
    O2 -->|yes| OA[Try OpenAI]
    O2 -->|no| FB([Deterministic fallback<br/>+ explanatory caveat])

    L2 -->|ok| OK
    L2 -->|fail| FB

    O1 -->|yes| OA
    O1 -->|no| FB

    OA -->|ok| OK
    OA -->|invalid JSON<br/>or error| FB

    style OK fill:#2d4a2b,stroke:#6aa84f,color:#fff
    style FB fill:#4a3b2b,stroke:#d9a04a,color:#fff
```

Every terminal state returns a usable result. The difference between success and fallback shows up as a caveat string in the result, never as an error.

### The three contracts

| Contract | Input | Output | Schema fn |
| --- | --- | --- | --- |
| **Forecast profile** | Region indicators + features | `forecast_profile` + caveats | `_response_schema()` |
| **Zone classification** | Per-zone spectral/radar metrics + rule score | Per-zone likelihood, classification, rationale | `_zone_response_schema()` |
| **Agent chat** | Question + ≤12 history turns + full analysis snapshot | Grounded answer, data points used, confidence, caveats | `_agent_response_schema()` |

All three are strict JSON, validated with Pydantic. See [`Documentation/llm.md`](Documentation/llm.md) for the full contract specification. Keep it stable and you can swap models or providers without touching the rest of the app.

### Ollama (local, free)

Any Ollama-compatible model works. Ampelysis auto-detects it at `http://localhost:11434`:

```bash
ollama pull qwen2.5:7b-instruct
ollama serve
```

| Model | Size | Quality | Speed | Best for |
| --- | --- | --- | --- | --- |
| `qwen2.5:3b-instruct` | ~1.9 GB | Good | Fastest | Laptops, iterating on the app |
| `qwen2.5:7b-instruct` (default) | ~4.7 GB | Better | Moderate | Balanced quality and resource use |
| `llama3.1:8b` | ~4.9 GB | Better | Moderate | Alternative to qwen at the same size |
| `llama3.1:70b` | ~40 GB | Best | Slow | Dedicated GPU servers, highest accuracy |

**Model size dominates run time.** Every analysis makes two calls (forecast and zone classification), and a backtest makes six. On a laptop an 8B model can take about a minute *per call*, so a single analysis runs a couple of minutes while a 3B model finishes in well under one. For structured extraction against a fixed schema, the smaller instruct models are usually enough.

### Choosing at runtime

The dashboard's **Model & Keys** view has a model selector, backed by `GET /api/v1/llm-models`, which lists whatever Ollama currently has installed:

| Choice | Behaviour |
| --- | --- |
| **Auto** (default) | Follows the server's `LLM_PROVIDER`. Local first, then OpenAI, then rule-based |
| **Local only** | Pins to Ollama. Never calls OpenAI, so no credits are spent. Degrades to rule-based on failure |
| **OpenAI only** | Pins to OpenAI. Disabled when no key is configured |

The dropdown also picks which installed local model to use. **Rescan** re-reads the list, so a model you just pulled appears without restarting anything.

Choices are stored in the browser and sent as request headers (`X-LLM-Provider`, `X-Ollama-Model`), so they apply per browser and never change server config or affect anyone else. Until something is chosen, `services/api/.env` remains authoritative.

To change the server-wide default instead, set `LOCAL_LLM_MODEL` in `services/api/.env`.

Docker alternative:

```bash
docker run -d --name ollama -p 11434:11434 -v ollama:/root/.ollama ollama/ollama
docker exec -it ollama ollama pull qwen2.5:7b-instruct
```

### OpenAI

```bash
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini
```

### BYOK (bring your own key)

Keys entered in the dashboard's **Model & Keys** view are stored in browser `localStorage` and sent as custom headers on every request:

```mermaid
flowchart LR
    LS["localStorage<br/>byok_openai_key<br/>byok_ollama_url<br/>byok_ollama_model"]
    H["request headers<br/>X-OpenAI-Key<br/>X-Ollama-Url<br/>X-Ollama-Model"]
    EX["_extract_byok<br/>main.py"]
    OPT["options._byok<br/>stored on the job row"]
    ORC["orchestrator<br/>per-run override"]
    CALL["LLM call<br/>overrides env vars"]

    LS --> H
    H --> EX
    EX --> OPT
    OPT --> ORC
    ORC --> CALL
```

Client-supplied keys override server configuration for that run only.

---

## Data Modes

This is the part of the system most worth understanding, because **the app never refuses to produce a result**. It substitutes simulated data and tells you it did. Knowing how to read that signal is the difference between a demo and a measurement.

### The three modes

Mode is reported **per provider**, not globally. A single run can mix live climate with simulated satellite.

| Mode | Meaning | When you get it |
| --- | --- | --- |
| **`live`** | Real measurements from the external source | Credentials present and the call succeeded |
| **`fallback`** | The source *should* have been live but wasn't; mock values substituted | Missing credentials, import failure, network error, API error |
| **`simulated`** | Deliberately synthetic, no attempt was made to go live | `LIVE_DATA_MODE=off`, or a provider with no live implementation |

The distinction that matters: **`fallback` is a problem, `simulated` is a choice.** `fallback` means something you configured is broken. Both produce identical mock numbers, so the mode label is the only way to tell them apart.

### How env vars decide the mode

Two variables do the work, and they compose:

```mermaid
flowchart TD
    START([Provider fetch]) --> OFF{"LIVE_DATA_MODE"}
    OFF -->|off| SIM["mode = simulated<br/>no external call attempted"]
    OFF -->|"auto / on"| CRED{"Credentials present?"}

    CRED -->|"satellite: GEE_PROJECT set?"| G{" "}
    CRED -->|"climate / terrain: none needed"| CALL

    G -->|no| FB1["mode = fallback<br/>'GEE_PROJECT not set'"]
    G -->|yes| CALL["Attempt live call"]

    CALL -->|success| LIVE["mode = live"]
    CALL -->|"network / API error"| FB2["mode = fallback<br/>error text in details"]

    style LIVE fill:#2d4a2b,stroke:#6aa84f,color:#fff
    style SIM fill:#1e3a5f,stroke:#4a90d9,color:#fff
    style FB1 fill:#4a3b2b,stroke:#d9a04a,color:#fff
    style FB2 fill:#4a3b2b,stroke:#d9a04a,color:#fff
```

Concretely, from a clean `.env`:

| `.env` state | Satellite | Climate | Terrain |
| --- | --- | --- | --- |
| Untouched defaults (`LIVE_DATA_MODE=auto`, no `GEE_PROJECT`) | `fallback` | `live` | `live` |
| `LIVE_DATA_MODE=off` | `simulated` | `simulated` | `simulated` |
| `GEE_PROJECT` + service account set, `auto` | `live` | `live` | `live` |
| `auto`, GEE configured but offline | `fallback` | `fallback` | `fallback` |

**Climate and terrain are live out of the box.** Open-Meteo needs no key, so a default clone already gives you real weather and elevation for your polygon. Only the satellite layer is synthetic. That surprises people who assume "no credentials" means "nothing is real".

To get a fully offline, fully deterministic run, useful for demos, tests and screenshots, set `LIVE_DATA_MODE=off`. Simulated values are seeded from the region ID and season window, so the same polygon always yields the same numbers.

### How the UI tells you

Provenance surfaces in four places, from coarse to precise:

| Where | What it shows | Source |
| --- | --- | --- |
| **Status banner** (top of every page) | Effective `LIVE_DATA_MODE` and LLM readiness. *Configuration*, before any run | `GET /api/v1/system-status` |
| **Overview banner** (above the numbers) | Whether *this run's* data was live, and which sources weren't. Expandable for the reason | `result.data_sources` |
| **Overview → Technical** | Per-source mode pill, provider class name and `details` | `result.data_sources` |
| **Inspector** | Same, plus the raw JSON payload | `result.data_sources` |

The top banner reflects **config**; the Overview banner reflects **what actually happened during that run**. They can disagree: `LIVE_DATA_MODE=auto` looks healthy up top while an individual run still fell back because Earth Engine timed out. Trust the Overview banner for any given result.

Every non-live source carries a `details` string naming the cause, which the UI shows verbatim:

```text
GEE_PROJECT not set. Using mock satellite provider.
Earth Engine init failed (…). Using mock satellite provider.
Open-Meteo climate fetch failed (…). Using mock climate provider.
LIVE_DATA_MODE=off. Using mock satellite provider.
```

That string is the fastest way to diagnose a disappointing run. It names the exact env var or failure.

> **Note on confidence.** `confidence` and `data_quality` score the *signal*, not its provenance. A fully simulated run can still report high confidence, because the mock values are internally consistent. Read the provenance banner and the confidence arc together; neither implies the other.

`GET /api/v1/system-status` returns a readiness probe per component ([`system_status.py`](services/api/app/system_status.py)); `result.data_sources` records what each provider actually did ([`providers.py`](pipeline/src/vineyard_pipeline/providers.py)).

---

## Frontend Tour

[`web/app/page.tsx`](web/app/page.tsx) is a single client component (~4,000 lines) holding every view, plus hand-rolled SVG charts (`VineHealthChart`, `ConfidenceArc`, `BacktestBars`) with no charting dependency.

| View | What it does |
| --- | --- |
| **Overview** | Data-provenance banner, indicator cards, confidence arc, forecast narrative, optional technical/zone detail |
| **Map** | MapLibre + deck.gl. Draw polygons, pick presets, toggle satellite/light basemaps, scrub the NASA GIBS timeline in true-colour or vegetation false-colour |
| **Analysis** | Configure and launch a run; live progress |
| **History** | Previous analysis jobs, reloadable into the dashboard |
| **Backtest** | Multi-season indicator trajectories |
| **AI Agent** | Chat grounded in the completed run, with confidence and cited data points |
| **Inspector** | Raw feature values and JSON payload |
| **Docs / Setup / Glossary** | In-app onboarding and terminology |
| **Model & Keys** | Model selector, OpenAI verification and BYOK entry, stored in `localStorage` |

The supporting `lib/` files are small and focused. [`translate.ts`](web/lib/translate.ts) is the one that makes the product legible to a non-specialist. It maps machine labels to grower language:

| Machine | Displayed |
| --- | --- |
| `phenolic_maturity_risk` | Grape Ripeness Quality |
| `phenolic_maturity_risk: high` | Tannin development may lag sugars |
| `ripening_pace_shift: stable` | On track, normal pace |
| `acidity_pressure: high` | Low acidity expected, harvest earlier |

---

## Configuration

### Experiment config: `config/default_experiment.yaml`

```yaml
experiment:
  season_window:
    start_date: 2025-04-01
    end_date: 2025-09-30
  backtest_years: [2022, 2023, 2024]
  constraints:
    min_area_ha: 1.0        # smaller polygons rejected: edge-pixel noise
    max_area_ha: 3000.0
processing:
  sentinel2:
    cloud_max_pct: 25
llm:
  model: gpt-4o-mini        # OPENAI_MODEL in .env overrides this when set
  temperature: 0.1          # low: this is extraction, not creative writing
  max_output_tokens: 1200
outputs:
  persist_artifacts: true   # write data/runs/<run_id>/analysis_result.json
  include_debug_payload: true
```

Loaded via an `lru_cache`'d loader, so repeated reads are free.

### Backend: `services/api/.env`

Not present on a fresh clone, because `.env` is gitignored. Copy the committed template first:

```bash
cd services/api && cp .env.example .env
```

Every value has a working default, so the API starts with no edits at all.

> **The server does not read `.env` automatically.** Source it before starting:
> `set -a && source .env && set +a`. `scripts/start.sh` does this for you.

#### Paths

| Variable | Default | What it does |
| --- | --- | --- |
| `DATABASE_PATH` | `../../data/app.db` | SQLite file for regions and jobs. Relative paths resolve from `services/api/`. Created on first run |
| `CONFIG_PATH` | `../../config/default_experiment.yaml` | Experiment config: season window, backtest years, area constraints, LLM temperature |

#### Data providers

| Variable | Default | What it does |
| --- | --- | --- |
| `LIVE_DATA_MODE` | `auto` | `auto` goes live where possible and mocks otherwise. `on` behaves the same as auto. `off` forces `simulated` everywhere, with no external calls. See [Data Modes](#data-modes) |
| `GEE_PROJECT` | *(empty)* | Google Earth Engine Cloud project ID. **Empty is the single reason satellite shows `fallback` on a default install.** Without it, no GEE call is attempted |
| `GEE_SERVICE_ACCOUNT` | *(empty)* | Service account email. Set together with the key path for headless auth; omit both to use application-default credentials |
| `GEE_SERVICE_ACCOUNT_KEY_PATH` | *(empty)* | Absolute path to the service account JSON key |
| `SENTINEL2_CLOUD_MAX_PCT` | `30` | Scenes above this cloud percentage are excluded from the composite. Lower = cleaner pixels but fewer scenes; too low over a cloudy season yields no imagery at all |

Climate and terrain (Open-Meteo) have **no variables**. They need no credentials and are live by default.

#### LLM

| Variable | Default | What it does |
| --- | --- | --- |
| `LLM_PROVIDER` | `auto` | `auto` tries Ollama, then OpenAI, then rule-based. `local` is Ollama only. `openai` is OpenAI only. Invalid values silently become `auto` |
| `LOCAL_LLM_BASE_URL` | `http://localhost:11434` | Ollama endpoint. Change for Ollama in Docker on another host |
| `LOCAL_LLM_MODEL` | `qwen2.5:7b-instruct` | Ollama model tag. Must already be pulled. A missing model is a failed call, then fallback |
| `OPENAI_API_KEY` | *(empty)* | Enables the OpenAI path. Empty + `LLM_PROVIDER=openai` means every run falls back |
| `OPENAI_MODEL` | `gpt-4o-mini` | OpenAI model. Overrides `llm.model` in the experiment config when set. Applies to the OpenAI path only; the Ollama path uses `LOCAL_LLM_MODEL` |

All five are overridable per-request via BYOK headers, which take precedence. See [BYOK](#byok-bring-your-own-key).

#### Security

| Variable | Default | What it does |
| --- | --- | --- |
| `CORS_ORIGINS` | `*` | Comma-separated allowed origins, e.g. `http://localhost:3000,https://example.com`. `*` is local-development only. Narrow it before exposing the API |

#### Host and port

Not set in `.env`. They come from the uvicorn command line:

```bash
uvicorn app.main:app --port 8000        # manual
API_PORT=8001 ./scripts/start.sh        # script: shell variable, not .env
```

### Frontend: `web/.env.local`

Optional, because [`lib/api.ts`](web/lib/api.ts) already defaults to `http://localhost:8000`. Template: `web/.env.local.example`.

| Variable | Default | What it does |
| --- | --- | --- |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:8000` | Backend origin the browser calls. `NEXT_PUBLIC_` prefix means it is **inlined into the client bundle at build time**, so changing it requires a restart in dev and a rebuild in production. Never put a secret here |

BYOK keys are deliberately *not* environment variables on the frontend. They live in `localStorage` and travel as request headers, so they never enter the bundle.

---

## Google Earth Engine Setup

Required only for live Sentinel-2/Sentinel-1 data. Everything else works without it.

1. Sign up at [earthengine.google.com](https://earthengine.google.com/)
2. Create a Cloud project with the Earth Engine API enabled
3. Create a service account and download the JSON key
4. Install the extra: `pip install -e "pipeline[geo]"`
5. Configure in `services/api/.env`:

```bash
GEE_PROJECT=your-project-id
GEE_SERVICE_ACCOUNT=sa@your-project.iam.gserviceaccount.com
GEE_SERVICE_ACCOUNT_KEY_PATH=/path/to/key.json
```

Verify with `GET /api/v1/system-status`. The `gee` component reports `ok` once initialisation succeeds.

---

## API Reference

Swagger UI at http://localhost:8000/docs when running. Full reference: [docs/API.md](docs/API.md). Postman collection: [docs/postman/](docs/postman/).

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness probe |
| `GET` | `/api/v1/system-status` | LLM, GEE, climate, terrain readiness |
| `POST` | `/api/v1/regions` | Create a region (polygon + metadata); validates ring geometry and a 1 ha floor |
| `GET` | `/api/v1/regions` | List regions |
| `POST` | `/api/v1/analysis-jobs` | Queue analysis for a region + season window |
| `GET` | `/api/v1/analysis-jobs` | List all analysis jobs |
| `GET` | `/api/v1/analysis-jobs/{id}` | Job status + progress |
| `GET` | `/api/v1/analysis-jobs/{id}/results` | Full result (409 unless `completed`) |
| `GET` | `/api/v1/analysis-jobs/{id}/timeline` | Monthly NDVI/NDRE/NDMI snapshots |
| `POST` | `/api/v1/analysis-jobs/{id}/agent-chat` | Grounded Q&A against the result |
| `POST` | `/api/v1/backtests` | Queue multi-season historical comparison |
| `GET` | `/api/v1/backtests/{id}` | Backtest job status |
| `GET` | `/api/v1/backtests/{id}/results` | Backtest result |

**Optional headers on any request:** `X-OpenAI-Key`, `X-Ollama-Url`, `X-Ollama-Model`.

**Status codes:** `404` unknown region or job · `409` result requested before the job completed · `422` polygon fails ring validation or is under 1 ha.

Note that the two area checks live in different places: `POST /regions` enforces a hardcoded 1 ha floor ([`geo.py`](services/api/app/geo.py)), while the config's `min_area_ha`/`max_area_ha` are enforced during the run and surface as a **failed job**, not a rejected region.

---

## CLI

The pipeline runs headless, without the API server or database, which is useful for batch work and debugging:

```bash
source .venv/bin/activate

# Single-season run against the built-in demo region
python -m vineyard_pipeline run --run-id my-run

# Custom region and window
python -m vineyard_pipeline run \
  --region-json my-region.json \
  --start-date 2025-04-01 --end-date 2025-09-30 \
  --run-id nemea-2025

# Multi-season backtest
python -m vineyard_pipeline backtest --baseline-season 2025 --run-id nemea-bt
```

Results print as JSON to stdout and persist to `data/runs/<run_id>/`.

---

## Tests

```bash
source .venv/bin/activate
cd pipeline && pytest -q          # domain logic
cd services/api && pytest -q      # endpoints (httpx TestClient)
cd web && yarn test               # vitest + Testing Library
```

A production build is also a useful check, since it typechecks the whole frontend:

```bash
cd web && yarn build
```

### Current state

| Suite | State |
| --- | --- |
| `pipeline` | **11 passed** |
| `services/api` | **6 passed** |
| `web` (`yarn build`) | **passes** |
| `web` (`yarn test`) | **fails to collect** |

**`web`: vitest hoisting bug.** `test/HomePage.test.tsx` fails before any test runs:

```text
Cannot access 'mockListRegions' before initialization
```

`vi.mock()` is hoisted above the file's top-level `const` declarations, so the factory closes over bindings that do not exist yet. Fix is to define the mocks inside the factory, or use `vi.hoisted()`. This is a test-harness fault, not application code, and `yarn build` covers the same files via typecheck in the meantime.

**`services/api` is environment-sensitive.** `_wait_for_job` allows 4 seconds, which is not enough if your shell has a live `.env` sourced and a local LLM configured: a backtest then makes six real model calls. Run it with `LLM_PROVIDER=openai` and no key, or in a shell without `.env`, to keep it deterministic.

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `ModuleNotFoundError` on startup | Activate the venv and run `pip install -e "pipeline[dev]" -e "services/api[dev]"` |
| `start.sh`: "Port 8000 is already in use" | A previous run is still up. `./scripts/stop.sh`, then start again |
| `start.sh`: "No virtualenv at …" | Create it first: `python3 -m venv .venv && source .venv/bin/activate && pip install -e "pipeline[dev]" -e "services/api[dev]"` |
| `start.sh` reports a service didn't come up | Read `.run/logs/api.log` or `.run/logs/web.log`. The underlying error is there |
| `stop.sh` says "nothing was running" but a port is busy | Something outside the script owns it. `lsof -ti tcp:8000` to find the PID |
| Frontend shows "API unreachable" | Backend not running on port 8000, or `NEXT_PUBLIC_API_BASE_URL` misconfigured |
| "LLM unavailable" in forecast | Start Ollama (`ollama serve`) or set `OPENAI_API_KEY` |
| Ollama running but not detected | Check `LLM_PROVIDER` is `auto` or `local`; verify the model is pulled (`ollama list`) |
| Results show SIMULATED | Expected without GEE credentials. Configure GEE for live satellite data |
| Zones all say `rules_fallback` | The LLM was unreachable or returned invalid JSON. Check the run's caveats for the reason |
| `.env` changes not taking effect | The server does not auto-reload `.env`. Stop it, re-source (`set -a && source .env && set +a`), restart |
| `422` when creating a region | Polygon has fewer than 3 points, out-of-range lon/lat, a degenerate ring or an area under 1 ha |
| Job fails with "Polygon area … below minimum" | Region creation only enforces a 1 ha floor. The config's `min_area_ha`/`max_area_ha` are checked later, during the run. Widen them in `config/default_experiment.yaml` |
| Job stuck at `running` | Only 4 worker threads. A live GEE run can take a minute; check server logs for provider timeouts |

---

## License

Decision-support tooling only. Outputs do not replace field sampling, lab analysis or professional agronomic advice.
