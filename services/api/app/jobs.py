from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date

from . import bootstrap  # noqa: F401
from .config import settings
from .repository import (
    get_analysis_job,
    get_backtest_job,
    get_region,
    update_analysis_job,
    update_backtest_job,
)

from vineyard_pipeline.models import RegionInput, RegionMetadata, SeasonWindow
from vineyard_pipeline.orchestrator import run_backtest, run_region_analysis


executor = ThreadPoolExecutor(max_workers=4)


def _region_input_from_record(region: dict) -> RegionInput:
    return RegionInput(
        id=region["id"],
        name=region["name"],
        polygon=[tuple(pair) for pair in region["polygon"]],
        metadata=RegionMetadata.model_validate(region["metadata"]),
    )


def _run_analysis_job(job_id: str) -> None:
    update_analysis_job(job_id, status="running", progress=0.15)

    job = get_analysis_job(job_id)
    if not job:
        return

    region_record = get_region(job["region_id"])
    if not region_record:
        update_analysis_job(job_id, status="failed", progress=1.0, error="Region not found")
        return

    byok = job.get("options", {}).get("_byok") or {}

    try:
        region = _region_input_from_record(region_record)
        season = SeasonWindow(
            start_date=date.fromisoformat(job["start_date"]),
            end_date=date.fromisoformat(job["end_date"]),
        )

        update_analysis_job(job_id, status="running", progress=0.55)
        result = run_region_analysis(
            region=region,
            season=season,
            run_id=job_id,
            config_path=str(settings.config_path),
            persist=True,
            byok=byok,
        )
        update_analysis_job(
            job_id,
            status="completed",
            progress=1.0,
            result=result.model_dump(mode="json"),
        )
    except Exception as exc:  # noqa: BLE001
        update_analysis_job(job_id, status="failed", progress=1.0, error=str(exc))


def submit_analysis_job(job_id: str) -> None:
    executor.submit(_run_analysis_job, job_id)


def _run_backtest_job(job_id: str) -> None:
    update_backtest_job(job_id, status="running", progress=0.15)

    job = get_backtest_job(job_id)
    if not job:
        return

    region_record = get_region(job["region_id"])
    if not region_record:
        update_backtest_job(job_id, status="failed", progress=1.0, error="Region not found")
        return

    byok = job.get("options", {}).get("_byok") or {}

    try:
        region = _region_input_from_record(region_record)
        update_backtest_job(job_id, status="running", progress=0.5)
        result = run_backtest(
            region=region,
            baseline_season=job["baseline_season"],
            run_id=job_id,
            config_path=str(settings.config_path),
            persist=True,
            byok=byok,
        )
        update_backtest_job(
            job_id,
            status="completed",
            progress=1.0,
            result=result.model_dump(mode="json"),
        )
    except Exception as exc:  # noqa: BLE001
        update_backtest_job(job_id, status="failed", progress=1.0, error=str(exc))


def submit_backtest_job(job_id: str) -> None:
    executor.submit(_run_backtest_job, job_id)
