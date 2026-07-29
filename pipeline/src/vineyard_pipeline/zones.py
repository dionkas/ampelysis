from __future__ import annotations

from dataclasses import dataclass

from .geo import normalize_ring
from .llm import classify_vineyard_zones
from .models import RegionInput, SatelliteFeatures, SeasonWindow, VineyardZone
from .providers import ProviderBundle
from .utils import clamp


ZonePolygon = list[tuple[float, float]]

# ---------------------------------------------------------------------------
# Feature normalisation ranges
# ---------------------------------------------------------------------------
_NDVI_NORM_BASE = 0.3
_NDVI_NORM_RANGE = 0.5
_NDMI_NORM_BASE = -0.1
_NDMI_NORM_RANGE = 0.5
_RADAR_NORM_BASE = -18.0
_RADAR_NORM_RANGE = 12.0
_BRIGHTNESS_NORM_BASE = 0.5
_BRIGHTNESS_NORM_RANGE = 0.4
_DARK_NORM_BASE = 0.22
_DARK_NORM_RANGE = 0.4

# ---------------------------------------------------------------------------
# Zone likelihood scoring weights (positive weights sum to 1.0)
# ---------------------------------------------------------------------------
_VIGOR_WEIGHT = 0.48
_MOISTURE_WEIGHT = 0.20
_STRUCTURE_WEIGHT = 0.18
_BRIGHTNESS_PENALTY_WEIGHT = 0.09
_DARK_PENALTY_WEIGHT = 0.05

# ---------------------------------------------------------------------------
# Classification thresholds
# ---------------------------------------------------------------------------
_LIKELY_VINEYARD_THRESHOLD = 0.62
_UNLIKELY_VINEYARD_THRESHOLD = 0.35


@dataclass
class ZoneRuleScore:
    zone_id: str
    polygon: ZonePolygon
    likelihood: float
    classification: str
    rationale: str
    evidence: list[str]


def _point_in_polygon(point: tuple[float, float], polygon: ZonePolygon) -> bool:
    x, y = point
    ring = normalize_ring(polygon)
    inside = False
    for i in range(len(ring) - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        intersects = ((y1 > y) != (y2 > y)) and (
            x < (x2 - x1) * (y - y1) / ((y2 - y1) + 1e-12) + x1
        )
        if intersects:
            inside = not inside
    return inside


def _grid_zones(
    polygon: ZonePolygon, rows: int = 3, cols: int = 3, max_zones: int = 7
) -> list[ZonePolygon]:
    ring = normalize_ring(polygon)
    lons = [p[0] for p in ring[:-1]]
    lats = [p[1] for p in ring[:-1]]
    min_lon, max_lon = min(lons), max(lons)
    min_lat, max_lat = min(lats), max(lats)
    if max_lon <= min_lon or max_lat <= min_lat:
        return []

    zones: list[ZonePolygon] = []
    lon_step = (max_lon - min_lon) / cols
    lat_step = (max_lat - min_lat) / rows

    for r in range(rows):
        for c in range(cols):
            lon0 = min_lon + lon_step * c
            lon1 = min_lon + lon_step * (c + 1)
            lat0 = min_lat + lat_step * r
            lat1 = min_lat + lat_step * (r + 1)
            center = ((lon0 + lon1) / 2.0, (lat0 + lat1) / 2.0)
            if not _point_in_polygon(center, ring):
                continue
            zones.append([(lon0, lat0), (lon1, lat0), (lon1, lat1), (lon0, lat1), (lon0, lat0)])
            if len(zones) >= max_zones:
                return zones
    return zones


def _rules_from_satellite(zone_id: str, polygon: ZonePolygon, sat: SatelliteFeatures) -> ZoneRuleScore:
    vigor = clamp((sat.ndvi_mean - _NDVI_NORM_BASE) / _NDVI_NORM_RANGE)
    moisture = clamp((sat.ndmi_mean - _NDMI_NORM_BASE) / _NDMI_NORM_RANGE)
    structure = clamp((sat.radar_backscatter_vv - _RADAR_NORM_BASE) / _RADAR_NORM_RANGE)
    brightness_penalty = clamp((sat.brightness_mean - _BRIGHTNESS_NORM_BASE) / _BRIGHTNESS_NORM_RANGE)
    dark_penalty = clamp((sat.dark_pixel_ratio - _DARK_NORM_BASE) / _DARK_NORM_RANGE)

    likelihood = clamp(
        _VIGOR_WEIGHT * vigor
        + _MOISTURE_WEIGHT * moisture
        + _STRUCTURE_WEIGHT * structure
        - _BRIGHTNESS_PENALTY_WEIGHT * brightness_penalty
        - _DARK_PENALTY_WEIGHT * dark_penalty
    )

    if likelihood >= _LIKELY_VINEYARD_THRESHOLD:
        classification = "likely_vineyard"
    elif likelihood <= _UNLIKELY_VINEYARD_THRESHOLD:
        classification = "unlikely_vineyard"
    else:
        classification = "uncertain"

    evidence = [
        f"NDVI={sat.ndvi_mean:.3f}",
        f"NDMI={sat.ndmi_mean:.3f}",
        f"Brightness={sat.brightness_mean:.3f}",
        f"RadarVV={sat.radar_backscatter_vv:.2f} dB",
        f"DarkPixelRatio={sat.dark_pixel_ratio:.3f}",
    ]
    rationale = (
        "Rule-based zoning using vegetation vigor, moisture proxy, radar texture, and dark/brightness penalties."
    )
    return ZoneRuleScore(
        zone_id=zone_id,
        polygon=polygon,
        likelihood=round(likelihood, 3),
        classification=classification,
        rationale=rationale,
        evidence=evidence,
    )


def infer_vineyard_zones(
    *,
    region: RegionInput,
    season: SeasonWindow,
    providers: ProviderBundle,
    model: str,
    openai_key_override: str | None = None,
    ollama_url_override: str | None = None,
    ollama_model_override: str | None = None,
    provider_override: str | None = None,
) -> tuple[list[VineyardZone], list[str]]:
    zone_polygons = _grid_zones(region.polygon, rows=3, cols=3, max_zones=7)
    if not zone_polygons:
        return [], ["Zone inference skipped: polygon grid generation returned no valid interior cells."]

    zone_satellite = providers.satellite.fetch_zone_metrics(
        region,
        season.start_date,
        season.end_date,
        zone_polygons,
    )
    if len(zone_satellite) != len(zone_polygons):
        return [], ["Zone inference skipped: per-zone satellite feature count mismatch."]

    rules: list[ZoneRuleScore] = []
    llm_candidates: list[dict] = []
    for idx, (polygon, sat) in enumerate(zip(zone_polygons, zone_satellite)):
        zone_id = f"zone_{idx + 1:02d}"
        rule = _rules_from_satellite(zone_id, polygon, sat)
        rules.append(rule)
        llm_candidates.append(
            {
                "zone_id": rule.zone_id,
                "rule_likelihood": rule.likelihood,
                "rule_classification": rule.classification,
                "metrics": {
                    "ndvi_mean": sat.ndvi_mean,
                    "ndmi_mean": sat.ndmi_mean,
                    "brightness_mean": sat.brightness_mean,
                    "radar_backscatter_vv": sat.radar_backscatter_vv,
                    "dark_pixel_ratio": sat.dark_pixel_ratio,
                },
            }
        )

    llm_by_zone, llm_caveats, llm_used = classify_vineyard_zones(
        llm_candidates,
        model=model,
        openai_key_override=openai_key_override,
        ollama_url_override=ollama_url_override,
        ollama_model_override=ollama_model_override,
        provider_override=provider_override,
    )

    zones: list[VineyardZone] = []
    for rule in rules:
        llm_row = llm_by_zone.get(rule.zone_id)
        if llm_row:
            zones.append(
                VineyardZone(
                    id=rule.zone_id,
                    polygon=rule.polygon,
                    vineyard_likelihood=float(llm_row["vineyard_likelihood"]),
                    classification=str(llm_row["classification"]),
                    rationale=str(llm_row["rationale"]),
                    evidence=[str(item) for item in llm_row.get("evidence", [])][:6],
                    source="llm",
                )
            )
            continue

        zones.append(
            VineyardZone(
                id=rule.zone_id,
                polygon=rule.polygon,
                vineyard_likelihood=rule.likelihood,
                classification=rule.classification,
                rationale=rule.rationale,
                evidence=rule.evidence,
                source="rules_fallback",
            )
        )

    zones.sort(key=lambda z: z.vineyard_likelihood, reverse=True)
    caveats = list(llm_caveats)
    if not llm_used:
        caveats.append(
            "Zone classification used rules fallback (LLM unavailable or invalid zone response)."
        )
    return zones, caveats
