from __future__ import annotations

from datetime import UTC, date, datetime

from .config import load_config
from .features import build_features
from .llm import generate_forecast_profile
from .models import (
    AnalysisResult,
    BacktestResult,
    BacktestSeasonResult,
    RegionInput,
    SeasonWindow,
)
from .persistence import persist_analysis_result, persist_backtest_result
from .providers import build_provider_bundle
from .rules import infer_confidence, infer_data_quality, infer_indicators
from .zones import infer_vineyard_zones


DISCLAIMER = (
    "Advisory research output only. Not agronomic, financial, or operational advice. "
    "Always validate with ground observations and domain experts."
)


def run_region_analysis(
    *,
    region: RegionInput,
    season: SeasonWindow,
    run_id: str,
    config_path: str | None = None,
    persist: bool = True,
    byok: dict | None = None,
) -> AnalysisResult:
    config = load_config(config_path)
    providers = build_provider_bundle()

    byok = byok or {}
    openai_key_override = byok.get("openai_key") or None
    ollama_url_override = byok.get("ollama_url") or None
    ollama_model_override = byok.get("ollama_model") or None
    provider_override = byok.get("provider") or None

    features = build_features(
        region=region,
        season=season,
        providers=providers,
        min_area_ha=config.experiment.constraints.min_area_ha,
        max_area_ha=config.experiment.constraints.max_area_ha,
    )

    indicators = infer_indicators(features)
    data_quality = infer_data_quality(features)
    confidence = infer_confidence(data_quality)
    vineyard_zones, zone_caveats = infer_vineyard_zones(
        region=region,
        season=season,
        providers=providers,
        model=config.llm.model,
        openai_key_override=openai_key_override,
        ollama_url_override=ollama_url_override,
        ollama_model_override=ollama_model_override,
        provider_override=provider_override,
    )

    forecast_profile, llm_caveats, _llm_used, forecast_provider = generate_forecast_profile(
        indicators,
        features,
        model=config.llm.model,
        openai_key_override=openai_key_override,
        ollama_url_override=ollama_url_override,
        ollama_model_override=ollama_model_override,
        provider_override=provider_override,
    )

    caveats = list(dict.fromkeys([*data_quality.caveats, *llm_caveats, *zone_caveats]))

    result = AnalysisResult(
        region_id=region.id,
        generated_at=datetime.now(UTC),
        season_window=season,
        indicators=indicators,
        forecast_profile=forecast_profile,
        confidence=confidence,
        caveats=caveats,
        data_quality=data_quality,
        features=features,
        vineyard_zones=vineyard_zones,
        data_sources=providers.source_summary(),
        forecast_provider=forecast_provider,
        advisory_disclaimer=DISCLAIMER,
    )

    if persist and config.outputs.persist_artifacts:
        persist_analysis_result(run_id=run_id, result=result)

    return result


def run_backtest(
    *,
    region: RegionInput,
    baseline_season: int,
    run_id: str,
    config_path: str | None = None,
    persist: bool = True,
    byok: dict | None = None,
) -> BacktestResult:
    config = load_config(config_path)
    seasons: list[BacktestSeasonResult] = []

    for year in config.experiment.backtest_years:
        season = SeasonWindow(
            start_date=date(year, 4, 1),
            end_date=date(year, 9, 30),
        )
        analysis = run_region_analysis(
            region=region,
            season=season,
            run_id=f"{run_id}-bt-{year}",
            config_path=config_path,
            persist=persist,
            byok=byok,
        )
        seasons.append(
            BacktestSeasonResult(
                year=year,
                indicators=analysis.indicators,
                confidence_value=analysis.confidence.value,
            )
        )

    trend_summary = (
        "Backtest compares historical seasonal indicator states and confidence trajectories "
        "for directional consistency."
    )
    result = BacktestResult(
        region_id=region.id,
        generated_at=datetime.now(UTC),
        baseline_season=baseline_season,
        seasons=seasons,
        trend_summary=trend_summary,
    )

    if persist and config.outputs.persist_artifacts:
        persist_backtest_result(run_id=run_id, result=result)

    return result
