from __future__ import annotations

from vineyard_pipeline.models import (
    ClimateFeatures,
    SatelliteFeatures,
    TerrainFeatures,
    VineyardFeatures,
)
from vineyard_pipeline.rules import infer_confidence, infer_data_quality, infer_indicators


def _features() -> VineyardFeatures:
    return VineyardFeatures(
        area_ha=20.0,
        centroid_lon=22.65,
        centroid_lat=37.79,
        shadow_stress=0.35,
        satellite=SatelliteFeatures(
            ndvi_mean=0.6,
            ndre_mean=0.45,
            ndmi_mean=0.2,
            brightness_mean=0.3,
            radar_backscatter_vv=-10,
            dark_pixel_ratio=0.12,
        ),
        climate=ClimateFeatures(
            gdd=1550,
            precipitation_mm=120,
            avg_temp_c=24,
            min_temp_c=15.0,
            diurnal_temp_range_c=9.5,
            heat_stress_days=16,
            rainy_days=24,
            consec_humid_days=4,
            humidity_index=0.55,
        ),
        terrain=TerrainFeatures(
            elevation_mean_m=300,
            slope_mean_deg=8,
            aspect_southness=0.5,
        ),
    )


def test_rules_pipeline() -> None:
    features = _features()
    indicators = infer_indicators(features)
    quality = infer_data_quality(features)
    confidence = infer_confidence(quality)

    assert indicators.style_drift_direction in {"leaner", "balanced", "riper"}
    assert 0 <= quality.score <= 1
    assert 0 <= confidence.value <= 1
