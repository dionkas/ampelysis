from __future__ import annotations

import logging
import os
from datetime import date

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware

from .db import init_db
from .config import settings
from .geo import validate_polygon_or_422
from .jobs import submit_analysis_job, submit_backtest_job
from .repository import (
    create_analysis_job,
    create_backtest_job,
    create_region,
    get_analysis_job,
    get_backtest_job,
    get_region,
    list_analysis_jobs,
    list_regions,
)
from .schemas import (
    AnalysisAgentChatRequest,
    AnalysisAgentChatResponse,
    AnalysisJobCreateRequest,
    AnalysisJobSummary,
    AnalysisResultEnvelope,
    BacktestCreateRequest,
    BacktestJobStatusResponse,
    BacktestResultEnvelope,
    JobStatusResponse,
    LLMModelsResponse,
    RegionCreateRequest,
    RegionResponse,
    SystemStatusResponse,
)
from .system_status import build_system_status, list_llm_models
from vineyard_pipeline.config import load_config
from vineyard_pipeline.llm import chat_about_analysis_data
from vineyard_pipeline.models import RegionInput, RegionMetadata, SeasonWindow
from vineyard_pipeline.providers import build_provider_bundle

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


def _extract_byok(request: Request) -> dict:
    """Extract BYOK credentials and routing overrides from custom headers.

    `provider` lets the dashboard pin one run to local or OpenAI without
    changing LLM_PROVIDER on the server. Anything other than the three known
    values is dropped so a stale header cannot break routing.
    """
    provider = (request.headers.get("X-LLM-Provider") or "").strip().lower()
    return {
        k: v for k, v in {
            "openai_key":   request.headers.get("X-OpenAI-Key"),
            "ollama_url":   request.headers.get("X-Ollama-Url"),
            "ollama_model": request.headers.get("X-Ollama-Model"),
            "provider":     provider if provider in {"auto", "local", "openai"} else None,
        }.items() if v
    }


app = FastAPI(title="Vineyard Region Intelligence API", version="0.1.0")

# CORS origins can be restricted via the CORS_ORIGINS environment variable.
# Accepts a comma-separated list, e.g. "http://localhost:3000,https://example.com".
# Defaults to "*" for local development only.
_raw_origins = os.getenv("CORS_ORIGINS", "*")
_cors_origins = [o.strip() for o in _raw_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    logger.info("Database initialised. CORS origins: %s", _cors_origins)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/v1/system-status", response_model=SystemStatusResponse)
def system_status_endpoint(request: Request) -> SystemStatusResponse:
    byok = _extract_byok(request)
    return build_system_status(
        openai_key_override=byok.get("openai_key"),
        ollama_url_override=byok.get("ollama_url"),
        ollama_model_override=byok.get("ollama_model"),
        provider_override=byok.get("provider"),
    )


@app.get("/api/v1/llm-models", response_model=LLMModelsResponse)
def llm_models_endpoint(request: Request) -> LLMModelsResponse:
    """Models the dashboard can offer in its selector."""
    byok = _extract_byok(request)
    return list_llm_models(
        ollama_url_override=byok.get("ollama_url"),
        openai_key_override=byok.get("openai_key"),
    )


@app.post("/api/v1/regions", response_model=RegionResponse)
def create_region_endpoint(payload: RegionCreateRequest) -> RegionResponse:
    validate_polygon_or_422(payload.polygon)
    region = create_region(
        name=payload.name,
        polygon=payload.polygon,
        metadata=payload.metadata.model_dump(mode="json"),
    )
    return RegionResponse.model_validate(region)


@app.get("/api/v1/regions", response_model=list[RegionResponse])
def list_regions_endpoint() -> list[RegionResponse]:
    return [RegionResponse.model_validate(region) for region in list_regions()]


@app.post("/api/v1/analysis-jobs", response_model=JobStatusResponse)
def create_analysis_job_endpoint(request: Request, payload: AnalysisJobCreateRequest) -> JobStatusResponse:
    region = get_region(payload.region_id)
    if not region:
        raise HTTPException(status_code=404, detail="Region not found")

    options = {**payload.options, "_byok": _extract_byok(request)}
    job = create_analysis_job(
        region_id=payload.region_id,
        start_date=payload.start_date.isoformat(),
        end_date=payload.end_date.isoformat(),
        options=options,
    )
    submit_analysis_job(job["id"])
    logger.info("Analysis job %s submitted for region %s", job["id"], payload.region_id)
    return JobStatusResponse.model_validate(job)


@app.get("/api/v1/analysis-jobs", response_model=list[AnalysisJobSummary])
def list_analysis_jobs_endpoint() -> list[AnalysisJobSummary]:
    return [AnalysisJobSummary.model_validate(j) for j in list_analysis_jobs()]


@app.get("/api/v1/analysis-jobs/{job_id}", response_model=JobStatusResponse)
def get_analysis_job_endpoint(job_id: str) -> JobStatusResponse:
    job = get_analysis_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Analysis job not found")
    return JobStatusResponse.model_validate(job)


@app.get("/api/v1/analysis-jobs/{job_id}/results", response_model=AnalysisResultEnvelope)
def get_analysis_result_endpoint(job_id: str) -> AnalysisResultEnvelope:
    job = get_analysis_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Analysis job not found")
    if job["status"] != "completed":
        raise HTTPException(status_code=409, detail=f"Job status is {job['status']}")
    return AnalysisResultEnvelope(
        job=JobStatusResponse.model_validate(job),
        result=job["result"],
    )


@app.get("/api/v1/analysis-jobs/{job_id}/timeline")
def get_analysis_timeline(job_id: str) -> list[dict]:
    job = get_analysis_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Analysis job not found")
    if job["status"] != "completed":
        raise HTTPException(status_code=409, detail=f"Job status is {job['status']}")

    region_record = get_region(job["region_id"])
    if not region_record:
        raise HTTPException(status_code=404, detail="Region not found")

    region = RegionInput(
        id=region_record["id"],
        name=region_record["name"],
        polygon=[tuple(pair) for pair in region_record["polygon"]],
        metadata=RegionMetadata.model_validate(region_record["metadata"]),
    )
    season = SeasonWindow(
        start_date=date.fromisoformat(job["start_date"]),
        end_date=date.fromisoformat(job["end_date"]),
    )

    providers = build_provider_bundle()
    return providers.satellite.fetch_monthly_snapshots(region, season)


@app.post("/api/v1/analysis-jobs/{job_id}/agent-chat", response_model=AnalysisAgentChatResponse)
def analysis_agent_chat_endpoint(request: Request, job_id: str, payload: AnalysisAgentChatRequest) -> AnalysisAgentChatResponse:
    job = get_analysis_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Analysis job not found")
    if job["status"] != "completed":
        raise HTTPException(status_code=409, detail=f"Job status is {job['status']}")
    if not job["result"]:
        raise HTTPException(status_code=409, detail="Analysis result is missing")

    byok = _extract_byok(request)
    # load_config is lru_cache'd, so this is effectively free after the first call.
    config = load_config(str(settings.config_path))
    response, caveats, _used_llm, provider = chat_about_analysis_data(
        message=payload.message,
        analysis_result=job["result"],
        history=[item.model_dump(mode="json") for item in payload.history],
        model=config.llm.model,
        openai_key_override=byok.get("openai_key"),
        ollama_url_override=byok.get("ollama_url"),
        ollama_model_override=byok.get("ollama_model"),
        provider_override=byok.get("provider"),
    )
    return AnalysisAgentChatResponse(
        answer=response.answer,
        data_points_used=response.data_points_used,
        confidence=response.confidence,
        caveats=list(dict.fromkeys(caveats)),
        provider=provider,
    )


@app.post("/api/v1/backtests", response_model=BacktestJobStatusResponse)
def create_backtest_endpoint(request: Request, payload: BacktestCreateRequest) -> BacktestJobStatusResponse:
    region = get_region(payload.region_id)
    if not region:
        raise HTTPException(status_code=404, detail="Region not found")

    options = {**payload.options, "_byok": _extract_byok(request)}
    job = create_backtest_job(
        region_id=payload.region_id,
        baseline_season=payload.baseline_season,
        options=options,
    )
    submit_backtest_job(job["id"])
    logger.info("Backtest job %s submitted for region %s", job["id"], payload.region_id)
    return BacktestJobStatusResponse.model_validate(job)


@app.get("/api/v1/backtests/{job_id}", response_model=BacktestJobStatusResponse)
def get_backtest_endpoint(job_id: str) -> BacktestJobStatusResponse:
    job = get_backtest_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Backtest job not found")
    return BacktestJobStatusResponse.model_validate(job)


@app.get("/api/v1/backtests/{job_id}/results", response_model=BacktestResultEnvelope)
def get_backtest_results_endpoint(job_id: str) -> BacktestResultEnvelope:
    job = get_backtest_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Backtest job not found")
    if job["status"] != "completed":
        raise HTTPException(status_code=409, detail=f"Job status is {job['status']}")
    return BacktestResultEnvelope(
        job=BacktestJobStatusResponse.model_validate(job),
        result=job["result"],
    )
