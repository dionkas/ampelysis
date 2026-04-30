from __future__ import annotations

import math


EARTH_RADIUS_M = 6_371_008.8


class PolygonValidationError(ValueError):
    pass


def normalize_ring(polygon: list[tuple[float, float]]) -> list[tuple[float, float]]:
    if len(polygon) < 3:
        raise PolygonValidationError("Polygon must include at least 3 points")

    ring = list(polygon)
    for lon, lat in ring:
        if not -180.0 <= lon <= 180.0:
            raise PolygonValidationError(f"Longitude out of bounds: {lon}")
        if not -90.0 <= lat <= 90.0:
            raise PolygonValidationError(f"Latitude out of bounds: {lat}")

    if ring[0] != ring[-1]:
        ring.append(ring[0])
    if len(ring) < 4:
        raise PolygonValidationError("Polygon ring is degenerate")
    return ring


def ring_area_ha(polygon: list[tuple[float, float]]) -> float:
    ring = normalize_ring(polygon)
    lat_ref = math.radians(sum(lat for _, lat in ring[:-1]) / (len(ring) - 1))

    points_xy = []
    for lon, lat in ring:
        x = math.radians(lon) * EARTH_RADIUS_M * math.cos(lat_ref)
        y = math.radians(lat) * EARTH_RADIUS_M
        points_xy.append((x, y))

    shoelace = 0.0
    for i in range(len(points_xy) - 1):
        x1, y1 = points_xy[i]
        x2, y2 = points_xy[i + 1]
        shoelace += x1 * y2 - x2 * y1
    area_m2 = abs(shoelace) * 0.5
    return area_m2 / 10_000.0


def centroid(polygon: list[tuple[float, float]]) -> tuple[float, float]:
    ring = normalize_ring(polygon)
    lon = sum(pt[0] for pt in ring[:-1]) / (len(ring) - 1)
    lat = sum(pt[1] for pt in ring[:-1]) / (len(ring) - 1)
    return lon, lat


def validate_region_area(
    polygon: list[tuple[float, float]], min_area_ha: float, max_area_ha: float
) -> float:
    area_ha = ring_area_ha(polygon)
    if area_ha < min_area_ha:
        raise PolygonValidationError(
            f"Polygon area {area_ha:.3f} ha is below minimum {min_area_ha:.3f} ha"
        )
    if area_ha > max_area_ha:
        raise PolygonValidationError(
            f"Polygon area {area_ha:.3f} ha exceeds maximum {max_area_ha:.3f} ha"
        )
    return area_ha
