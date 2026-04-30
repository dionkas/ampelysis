from __future__ import annotations

import pytest

from vineyard_pipeline.geo import PolygonValidationError, normalize_ring, ring_area_ha, validate_region_area


VALID_POLYGON = [
    (22.6490, 37.7965),
    (22.6532, 37.7965),
    (22.6532, 37.7994),
    (22.6490, 37.7994),
]


def test_normalize_ring_closes_polygon() -> None:
    ring = normalize_ring(VALID_POLYGON)
    assert ring[0] == ring[-1]
    assert len(ring) == 5


def test_ring_area_is_positive() -> None:
    area = ring_area_ha(VALID_POLYGON)
    assert area > 1.0


def test_validate_region_area_bounds() -> None:
    with pytest.raises(PolygonValidationError):
        validate_region_area(VALID_POLYGON, min_area_ha=1000, max_area_ha=3000)
