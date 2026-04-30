from __future__ import annotations

import json
from pathlib import Path

from .models import AnalysisResult, BacktestResult


REPO_ROOT = Path(__file__).resolve().parents[3]
RUNS_ROOT = REPO_ROOT / "data" / "runs"


def _safe_run_dir(run_id: str) -> Path:
    """Resolve the output directory for *run_id* and assert it stays inside RUNS_ROOT."""
    runs_root = RUNS_ROOT.resolve()
    run_dir = (runs_root / run_id).resolve()
    try:
        run_dir.relative_to(runs_root)
    except ValueError:
        raise ValueError(f"run_id {run_id!r} resolves outside RUNS_ROOT")
    return run_dir


def persist_analysis_result(run_id: str, result: AnalysisResult) -> Path:
    run_dir = _safe_run_dir(run_id)
    run_dir.mkdir(parents=True, exist_ok=True)
    out = run_dir / "analysis_result.json"
    out.write_text(json.dumps(result.model_dump(mode="json"), indent=2))
    return out


def persist_backtest_result(run_id: str, result: BacktestResult) -> Path:
    run_dir = _safe_run_dir(run_id)
    run_dir.mkdir(parents=True, exist_ok=True)
    out = run_dir / "backtest_result.json"
    out.write_text(json.dumps(result.model_dump(mode="json"), indent=2))
    return out
