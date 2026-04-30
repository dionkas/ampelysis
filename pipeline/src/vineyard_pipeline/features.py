from __future__ import annotations

from .models import RegionInput, SeasonWindow, VineyardFeatures
from .providers import ProviderBundle
from .geo import centroid, validate_region_area


def compute_shadow_stress(
    dark_pixel_ratio: float,
    slope_deg: float,
    aspect_southness: float,
    avg_temp_c: float,
) -> float:
    shade_component = dark_pixel_ratio * 0.55
    terrain_component = min(slope_deg / 30.0, 1.0) * (1.0 - ((aspect_southness + 1.0) / 2.0))
    climate_component = max(0.0, min((avg_temp_c - 18.0) / 15.0, 1.0))
    return round(min(1.0, shade_component + 0.3 * terrain_component + 0.15 * climate_component), 4)


def build_features(
    region: RegionInput,
    season: SeasonWindow,
    providers: ProviderBundle,
    min_area_ha: float,
    max_area_ha: float,
) -> VineyardFeatures:
    area_ha = validate_region_area(region.polygon, min_area_ha=min_area_ha, max_area_ha=max_area_ha)
    lon, lat = centroid(region.polygon)

    satellite = providers.satellite.fetch(region, season.start_date, season.end_date)
    climate = providers.climate.fetch(region, season.start_date, season.end_date)
    terrain = providers.terrain.fetch(region)

    shadow_stress = compute_shadow_stress(
        dark_pixel_ratio=satellite.dark_pixel_ratio,
        slope_deg=terrain.slope_mean_deg,
        aspect_southness=terrain.aspect_southness,
        avg_temp_c=climate.avg_temp_c,
    )

    return VineyardFeatures(
        area_ha=round(area_ha, 3),
        centroid_lon=round(lon, 6),
        centroid_lat=round(lat, 6),
        shadow_stress=shadow_stress,
        satellite=satellite,
        climate=climate,
        terrain=terrain,
    )
