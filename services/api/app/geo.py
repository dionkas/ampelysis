from __future__ import annotations

from fastapi import HTTPException

from . import bootstrap  # noqa: F401
from vineyard_pipeline.geo import normalize_ring, ring_area_ha


def validate_polygon_or_422(polygon: list[tuple[float, float]]) -> None:
    try:
        normalized = normalize_ring(polygon)
        area = ring_area_ha(normalized)
        if area < 1.0:
            raise ValueError("Polygon area must be at least 1 hectare")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=422, detail=f"Invalid polygon: {exc}") from exc
