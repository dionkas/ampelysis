from __future__ import annotations

import argparse
import json
from datetime import date

from .models import RegionInput, SeasonWindow
from .orchestrator import run_backtest, run_region_analysis


def _default_region() -> RegionInput:
    return RegionInput(
        id="demo-nemea-01",
        name="Demo Vineyard Region",
        polygon=[
            (22.6490, 37.7965),
            (22.6532, 37.7965),
            (22.6532, 37.7994),
            (22.6490, 37.7994),
            (22.6490, 37.7965),
        ],
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Vineyard pipeline orchestrator")
    parser.add_argument("command", choices=["run", "backtest"])
    parser.add_argument("--config", dest="config_path")
    parser.add_argument("--run-id", default="manual-run")
    parser.add_argument("--region-json", help="Path to RegionInput JSON")
    parser.add_argument("--start-date", default="2025-04-01")
    parser.add_argument("--end-date", default="2025-09-30")
    parser.add_argument("--baseline-season", type=int, default=2025)
    args = parser.parse_args()

    region = _default_region()
    if args.region_json:
        with open(args.region_json, "r", encoding="utf-8") as f:
            region = RegionInput.model_validate(json.load(f))

    if args.command == "run":
        season = SeasonWindow(
            start_date=date.fromisoformat(args.start_date),
            end_date=date.fromisoformat(args.end_date),
        )
        result = run_region_analysis(
            region=region,
            season=season,
            run_id=args.run_id,
            config_path=args.config_path,
            persist=True,
        )
        print(json.dumps(result.model_dump(mode="json"), indent=2))
        return

    result = run_backtest(
        region=region,
        baseline_season=args.baseline_season,
        run_id=args.run_id,
        config_path=args.config_path,
        persist=True,
    )
    print(json.dumps(result.model_dump(mode="json"), indent=2))


if __name__ == "__main__":
    main()
