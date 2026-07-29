from __future__ import annotations

from vineyard_pipeline.llm import generate_forecast_profile
from vineyard_pipeline.models import (
    ClimateFeatures,
    SatelliteFeatures,
    TerrainFeatures,
    VineyardFeatures,
    VineyardIndicators,
)


def _features() -> VineyardFeatures:
    return VineyardFeatures(
        area_ha=30.0,
        centroid_lon=22.5,
        centroid_lat=37.7,
        shadow_stress=0.42,
        satellite=SatelliteFeatures(
            ndvi_mean=0.54,
            ndre_mean=0.41,
            ndmi_mean=0.18,
            brightness_mean=0.28,
            radar_backscatter_vv=-11.2,
            dark_pixel_ratio=0.17,
        ),
        climate=ClimateFeatures(
            gdd=1600,
            precipitation_mm=100,
            avg_temp_c=25.2,
            min_temp_c=14.8,
            diurnal_temp_range_c=10.4,
            heat_stress_days=22,
            rainy_days=28,
            consec_humid_days=5,
            humidity_index=0.52,
        ),
        terrain=TerrainFeatures(
            elevation_mean_m=240,
            slope_mean_deg=7.0,
            aspect_southness=0.1,
        ),
    )


def test_llm_fallback_when_no_key(monkeypatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    indicators = VineyardIndicators(
        ripening_pace_shift="increase",
        acidity_pressure="moderate",
        phenolic_maturity_risk="moderate",
        disease_pressure_proxy="low",
        style_drift_direction="riper",
    )
    profile, caveats, llm_used, provider = generate_forecast_profile(indicators, _features())

    assert llm_used is False
    assert provider == "fallback"
    assert profile.summary
    assert len(caveats) >= 1


def test_llm_schema_validation_fallback(monkeypatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "fake-key")
    monkeypatch.setattr(
        "vineyard_pipeline.llm._call_openai",
        lambda payload, api_key: {"output_text": "{\"wrong\":\"shape\"}"},
    )
    indicators = VineyardIndicators(
        ripening_pace_shift="stable",
        acidity_pressure="moderate",
        phenolic_maturity_risk="low",
        disease_pressure_proxy="low",
        style_drift_direction="balanced",
    )
    profile, caveats, llm_used, provider = generate_forecast_profile(indicators, _features())
    assert llm_used is False
    assert provider == "fallback"
    assert "fallback" in caveats[0].lower()
    assert profile.summary


def test_local_llm_success_path(monkeypatch) -> None:
    monkeypatch.setenv("LLM_PROVIDER", "local")
    monkeypatch.setenv("LOCAL_LLM_MODEL", "qwen2.5:7b-instruct")
    monkeypatch.setattr(
        "vineyard_pipeline.llm._call_ollama",
        lambda **kwargs: {
            "forecast_profile": {
                "summary": "Local model indicates warmer ripening dynamics.",
                "key_drivers": ["Heat stress days", "GDD elevation", "Moderate shadow stress"],
                "management_considerations": [
                    "Track ripening spread by block.",
                    "Confirm with berry sampling cadence.",
                    "Adjust irrigation timing around peak heat windows.",
                ],
            },
            "caveats": ["Local model inference can vary by quantization and prompt stability."],
        },
    )
    indicators = VineyardIndicators(
        ripening_pace_shift="increase",
        acidity_pressure="moderate",
        phenolic_maturity_risk="moderate",
        disease_pressure_proxy="low",
        style_drift_direction="riper",
    )
    profile, caveats, llm_used, provider = generate_forecast_profile(indicators, _features())
    assert llm_used is True
    assert provider == "local:qwen2.5:7b-instruct"
    assert "Local model indicates warmer ripening dynamics." in profile.summary
    assert any("local model" in c.lower() for c in caveats)
