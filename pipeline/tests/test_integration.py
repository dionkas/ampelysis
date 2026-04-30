from __future__ import annotations

from datetime import date

from vineyard_pipeline.models import RegionInput, SeasonWindow
from vineyard_pipeline.orchestrator import run_backtest, run_region_analysis


def _region() -> RegionInput:
    return RegionInput(
        id="integration-region",
        name="Integration Region",
        polygon=[
            (22.6490, 37.7965),
            (22.6532, 37.7965),
            (22.6532, 37.7994),
            (22.6490, 37.7994),
        ],
    )


def test_run_region_analysis() -> None:
    result = run_region_analysis(
        region=_region(),
        season=SeasonWindow(start_date=date(2025, 4, 1), end_date=date(2025, 9, 30)),
        run_id="test-analysis",
        persist=False,
    )
    assert result.region_id == "integration-region"
    assert result.confidence.value >= 0


def test_run_backtest() -> None:
    result = run_backtest(
        region=_region(),
        baseline_season=2025,
        run_id="test-backtest",
        persist=False,
    )
    assert len(result.seasons) >= 1
