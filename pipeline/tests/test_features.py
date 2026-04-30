from __future__ import annotations

from datetime import date

from vineyard_pipeline.features import build_features, compute_shadow_stress
from vineyard_pipeline.models import RegionInput, SeasonWindow
from vineyard_pipeline.providers import build_provider_bundle


def test_compute_shadow_stress_range() -> None:
    value = compute_shadow_stress(0.2, 10.0, 0.2, 26.0)
    assert 0.0 <= value <= 1.0


def test_build_features_output() -> None:
    region = RegionInput(
        id="r1",
        name="Region",
        polygon=[
            (22.6490, 37.7965),
            (22.6532, 37.7965),
            (22.6532, 37.7994),
            (22.6490, 37.7994),
        ],
    )
    season = SeasonWindow(start_date=date(2025, 4, 1), end_date=date(2025, 9, 30))
    features = build_features(region, season, build_provider_bundle(), 1.0, 3000.0)
    assert features.area_ha > 1.0
    assert -180 <= features.centroid_lon <= 180
