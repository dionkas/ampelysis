from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import random
from abc import ABC, abstractmethod
from datetime import date
from typing import Any
from urllib import parse, request

from .geo import normalize_ring
from .models import (
    ClimateFeatures,
    DataSourceStatus,
    RegionInput,
    SatelliteFeatures,
    SeasonWindow,
    TerrainFeatures,
)
from .utils import clamp

logger = logging.getLogger(__name__)


ZonePolygon = list[tuple[float, float]]


def _seeded_rng(*parts: str) -> random.Random:
    key = "::".join(parts)
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    seed = int(digest[:16], 16)
    return random.Random(seed)


def _http_get_json(url: str, timeout_seconds: int = 12) -> dict[str, Any]:
    req = request.Request(url=url, method="GET")
    with request.urlopen(req, timeout=timeout_seconds) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _centroid(polygon: ZonePolygon) -> tuple[float, float]:
    ring = normalize_ring(polygon)
    lon = sum(pt[0] for pt in ring[:-1]) / (len(ring) - 1)
    lat = sum(pt[1] for pt in ring[:-1]) / (len(ring) - 1)
    return lon, lat



def _live_data_mode() -> str:
    mode = os.getenv("LIVE_DATA_MODE", "auto").strip().lower()
    if mode not in {"off", "auto", "on"}:
        return "auto"
    return mode


def _live_disabled() -> bool:
    return _live_data_mode() == "off"


def _mock_satellite_features(rng: random.Random) -> SatelliteFeatures:
    ndvi = round(rng.uniform(0.42, 0.78), 4)
    return SatelliteFeatures(
        ndvi_mean=ndvi,
        ndre_mean=round(rng.uniform(0.15, 0.55), 4),  # Red-edge index typically lower than NDVI
        ndmi_mean=round(rng.uniform(0.08, 0.38), 4),
        brightness_mean=round(rng.uniform(0.22, 0.56), 4),
        radar_backscatter_vv=round(rng.uniform(-15.0, -7.0), 4),
        dark_pixel_ratio=round(rng.uniform(0.05, 0.26), 4),
    )


class SatelliteProvider(ABC):
    @abstractmethod
    def fetch(self, region: RegionInput, start_date: date, end_date: date) -> SatelliteFeatures:
        raise NotImplementedError

    @abstractmethod
    def fetch_zone_metrics(
        self,
        region: RegionInput,
        start_date: date,
        end_date: date,
        zones: list[ZonePolygon],
    ) -> list[SatelliteFeatures]:
        raise NotImplementedError

    @abstractmethod
    def source_status(self) -> DataSourceStatus:
        raise NotImplementedError

    def fetch_monthly_snapshots(
        self,
        region: RegionInput,
        season: SeasonWindow,
    ) -> list[dict]:
        """Return per-month NDVI/NDRE/NDMI snapshots. Base implementation returns []."""
        return []


class ClimateProvider(ABC):
    @abstractmethod
    def fetch(self, region: RegionInput, start_date: date, end_date: date) -> ClimateFeatures:
        raise NotImplementedError

    @abstractmethod
    def source_status(self) -> DataSourceStatus:
        raise NotImplementedError


class TerrainProvider(ABC):
    @abstractmethod
    def fetch(self, region: RegionInput) -> TerrainFeatures:
        raise NotImplementedError

    @abstractmethod
    def source_status(self) -> DataSourceStatus:
        raise NotImplementedError


class MockSatelliteProvider(SatelliteProvider):
    def __init__(self) -> None:
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="simulated",
            details="Deterministic mock satellite values for local development.",
        )

    def fetch(self, region: RegionInput, start_date: date, end_date: date) -> SatelliteFeatures:
        rng = _seeded_rng("satellite", region.id, str(start_date), str(end_date))
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="simulated",
            details="Mock satellite values seeded by region and season window.",
        )
        return _mock_satellite_features(rng)

    def fetch_zone_metrics(
        self,
        region: RegionInput,
        start_date: date,
        end_date: date,
        zones: list[ZonePolygon],
    ) -> list[SatelliteFeatures]:
        out: list[SatelliteFeatures] = []
        for idx, _zone in enumerate(zones):
            rng = _seeded_rng("satellite-zone", region.id, str(start_date), str(end_date), str(idx))
            out.append(_mock_satellite_features(rng))
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="simulated",
            details="Mock per-zone satellite values seeded by region, season, and zone index.",
        )
        return out

    def source_status(self) -> DataSourceStatus:
        return self._status

    def fetch_monthly_snapshots(
        self,
        region: RegionInput,
        season: SeasonWindow,
    ) -> list[dict]:
        """Return per-month NDVI/NDRE/NDMI snapshots. Mock always returns []."""
        return []


class MockClimateProvider(ClimateProvider):
    def __init__(self) -> None:
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="simulated",
            details="Deterministic mock climate values for local development.",
        )

    def fetch(self, region: RegionInput, start_date: date, end_date: date) -> ClimateFeatures:
        rng = _seeded_rng("climate", region.id, str(start_date), str(end_date))
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="simulated",
            details="Mock climate values seeded by region and season window.",
        )
        avg_temp = round(rng.uniform(18.0, 29.0), 2)
        min_temp = round(avg_temp - rng.uniform(5.0, 10.0), 2)
        return ClimateFeatures(
            gdd=round(rng.uniform(1200, 1950), 1),
            precipitation_mm=round(rng.uniform(60, 240), 1),
            avg_temp_c=avg_temp,
            min_temp_c=min_temp,
            diurnal_temp_range_c=round(rng.uniform(6.0, 16.0), 2),
            heat_stress_days=rng.randint(4, 36),
            rainy_days=rng.randint(15, 55),
            consec_humid_days=rng.randint(2, 12),
            humidity_index=round(rng.uniform(0.35, 0.85), 3),
        )

    def source_status(self) -> DataSourceStatus:
        return self._status


class MockTerrainProvider(TerrainProvider):
    def __init__(self) -> None:
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="simulated",
            details="Deterministic mock terrain values for local development.",
        )

    def fetch(self, region: RegionInput) -> TerrainFeatures:
        rng = _seeded_rng("terrain", region.id)
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="simulated",
            details="Mock terrain values seeded by region id.",
        )
        return TerrainFeatures(
            elevation_mean_m=round(rng.uniform(80, 950), 1),
            slope_mean_deg=round(rng.uniform(1.0, 22.0), 2),
            aspect_southness=round(rng.uniform(-1.0, 1.0), 3),
        )

    def source_status(self) -> DataSourceStatus:
        return self._status


class GeeSatelliteProvider(SatelliteProvider):
    def __init__(self) -> None:
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="fallback",
            details="Awaiting Earth Engine initialization.",
        )
        self._ee: Any | None = None
        self._ee_initialized = False
        self._mock = MockSatelliteProvider()

    def _ee_client(self) -> Any | None:
        if self._ee_initialized:
            return self._ee

        self._ee_initialized = True
        if _live_disabled():
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="simulated",
                details="LIVE_DATA_MODE=off. Using mock satellite provider.",
            )
            return None

        project = os.getenv("GEE_PROJECT", "").strip()
        if not project:
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="fallback",
                details="GEE_PROJECT not set. Using mock satellite provider.",
            )
            return None

        try:
            import ee  # type: ignore
        except Exception as exc:  # noqa: BLE001
            logger.warning("earthengine-api import failed: %s", exc)
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="fallback",
                details=f"earthengine-api unavailable ({str(exc)[:120]}). Using mock satellite provider.",
            )
            return None

        try:
            svc_account = os.getenv("GEE_SERVICE_ACCOUNT", "").strip()
            svc_key_path = os.getenv("GEE_SERVICE_ACCOUNT_KEY_PATH", "").strip()
            if svc_account and svc_key_path:
                credentials = ee.ServiceAccountCredentials(svc_account, svc_key_path)
                ee.Initialize(credentials=credentials, project=project)
            else:
                ee.Initialize(project=project)
            self._ee = ee
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="live",
                details=f"Connected to Google Earth Engine project '{project}'.",
            )
            return ee
        except Exception as exc:  # noqa: BLE001
            logger.warning("Earth Engine initialization failed: %s", exc)
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="fallback",
                details=f"Earth Engine init failed ({str(exc)[:140]}). Using mock satellite provider.",
            )
            return None

    def _make_geometry(self, ee: Any, polygon: ZonePolygon) -> Any:
        ring = normalize_ring(polygon)
        return ee.Geometry.Polygon([[[lon, lat] for lon, lat in ring]], proj=None, geodesic=False)

    def _extract_metrics(
        self,
        ee: Any,
        *,
        geometry: Any,
        start_date: date,
        end_date: date,
    ) -> SatelliteFeatures:
        cloud_max_pct = int(os.getenv("SENTINEL2_CLOUD_MAX_PCT", "30"))

        def mask_s2_sr(image: Any) -> Any:
            qa = image.select("QA60")
            cloud_bit_mask = 1 << 10
            cirrus_bit_mask = 1 << 11
            clear_mask = qa.bitwiseAnd(cloud_bit_mask).eq(0).And(qa.bitwiseAnd(cirrus_bit_mask).eq(0))
            # B5 = red-edge (705nm) — required for NDRE computation
            return image.updateMask(clear_mask).select(["B2", "B3", "B4", "B5", "B8", "B11"]).divide(10000)

        s2_collection = (
            ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
            .filterBounds(geometry)
            .filterDate(start_date.isoformat(), end_date.isoformat())
            .filter(ee.Filter.lte("CLOUDY_PIXEL_PERCENTAGE", cloud_max_pct))
        )

        s2_size = int(s2_collection.size().getInfo())
        if s2_size == 0:
            raise ValueError("No Sentinel-2 images for the selected polygon/date window.")

        composite = s2_collection.map(mask_s2_sr).median()
        ndvi = composite.normalizedDifference(["B8", "B4"]).rename("ndvi")
        ndre = composite.normalizedDifference(["B5", "B4"]).rename("ndre")  # Red-Edge index
        ndmi = composite.normalizedDifference(["B8", "B11"]).rename("ndmi")
        brightness = composite.select(["B2", "B3", "B4"]).reduce(ee.Reducer.mean()).rename("brightness")
        dark = brightness.lt(0.12).rename("dark")

        s1_collection = (
            ee.ImageCollection("COPERNICUS/S1_GRD")
            .filterBounds(geometry)
            .filterDate(start_date.isoformat(), end_date.isoformat())
            .filter(ee.Filter.eq("instrumentMode", "IW"))
            .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VV"))
            .select("VV")
        )
        s1_size = int(s1_collection.size().getInfo())
        if s1_size == 0:
            vv = ee.Image.constant(-12.0).rename("vv")
        else:
            vv = s1_collection.median().rename("vv")

        stats = (
            ee.Image.cat([ndvi, ndre, ndmi, brightness, dark, vv])
            .reduceRegion(
                reducer=ee.Reducer.mean(),
                geometry=geometry,
                scale=10,
                maxPixels=1_000_000_000,
                bestEffort=True,
            )
            .getInfo()
        )

        ndvi_mean = float(stats.get("ndvi", 0.55))
        ndre_mean = float(stats.get("ndre", 0.28))
        ndmi_mean = float(stats.get("ndmi", 0.18))
        brightness_mean = float(stats.get("brightness", 0.34))
        dark_pixel_ratio = float(stats.get("dark", 0.12))
        radar_backscatter_vv = float(stats.get("vv", -12.0))

        return SatelliteFeatures(
            ndvi_mean=round(clamp(ndvi_mean, -1.0, 1.0), 4),
            ndre_mean=round(clamp(ndre_mean, -1.0, 1.0), 4),
            ndmi_mean=round(clamp(ndmi_mean, -1.0, 1.0), 4),
            brightness_mean=round(clamp(brightness_mean, 0.0, 1.0), 4),
            radar_backscatter_vv=round(clamp(radar_backscatter_vv, -30.0, 5.0), 4),
            dark_pixel_ratio=round(clamp(dark_pixel_ratio, 0.0, 1.0), 4),
        )

    def fetch(self, region: RegionInput, start_date: date, end_date: date) -> SatelliteFeatures:
        ee = self._ee_client()
        if ee is None:
            return self._mock.fetch(region, start_date, end_date)

        try:
            geometry = self._make_geometry(ee, region.polygon)
            features = self._extract_metrics(ee, geometry=geometry, start_date=start_date, end_date=end_date)
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="live",
                details="Sentinel-2/Sentinel-1 metrics fetched from Google Earth Engine.",
            )
            return features
        except Exception as exc:  # noqa: BLE001
            logger.warning("Live satellite fetch failed: %s", exc)
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="fallback",
                details=f"Live satellite fetch failed ({str(exc)[:140]}). Using mock satellite provider.",
            )
            return self._mock.fetch(region, start_date, end_date)

    def fetch_zone_metrics(
        self,
        region: RegionInput,
        start_date: date,
        end_date: date,
        zones: list[ZonePolygon],
    ) -> list[SatelliteFeatures]:
        ee = self._ee_client()
        if ee is None:
            return self._mock.fetch_zone_metrics(region, start_date, end_date, zones)

        out: list[SatelliteFeatures] = []
        try:
            for zone in zones:
                geometry = self._make_geometry(ee, zone)
                out.append(
                    self._extract_metrics(
                        ee,
                        geometry=geometry,
                        start_date=start_date,
                        end_date=end_date,
                    )
                )
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="live",
                details="Per-zone Sentinel metrics fetched from Google Earth Engine.",
            )
            return out
        except Exception as exc:  # noqa: BLE001
            logger.warning("Live per-zone satellite fetch failed: %s", exc)
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="fallback",
                details=f"Live per-zone satellite fetch failed ({str(exc)[:140]}). Using mock zone metrics.",
            )
            return self._mock.fetch_zone_metrics(region, start_date, end_date, zones)

    def source_status(self) -> DataSourceStatus:
        return self._status

    def fetch_monthly_snapshots(
        self,
        region: RegionInput,
        season: SeasonWindow,
    ) -> list[dict]:
        """
        Return per-month NDVI/NDRE snapshots for the season window.
        Each entry: {"month": "YYYY-MM", "ndvi": float, "ndre": float, "ndmi": float}
        Returns [] if not in live mode or GEE call fails.
        """
        from calendar import monthrange

        ee = self._ee_client()
        if ee is None:
            return []

        snapshots: list[dict] = []
        start = season.start_date
        end = season.end_date

        # Iterate over calendar months covered by the season window
        current_year = start.year
        current_month = start.month

        while True:
            window_start = date(current_year, current_month, 1)
            last_day = monthrange(current_year, current_month)[1]
            # 28-day window capped at month end and season end
            window_end = date(current_year, current_month, min(28, last_day))

            # Only process if the window overlaps the season
            if window_start > end:
                break
            if window_end > end:
                window_end = end

            month_label = f"{current_year:04d}-{current_month:02d}"
            try:
                geometry = self._make_geometry(ee, region.polygon)
                features = self._extract_metrics(
                    ee,
                    geometry=geometry,
                    start_date=window_start,
                    end_date=window_end,
                )
                snapshots.append(
                    {
                        "month": month_label,
                        "ndvi": features.ndvi_mean,
                        "ndre": features.ndre_mean,
                        "ndmi": features.ndmi_mean,
                    }
                )
            except Exception as exc:  # noqa: BLE001
                logger.warning("Monthly snapshot fetch failed for %s: %s", month_label, exc)

            # Advance to next month
            if current_month == 12:
                current_year += 1
                current_month = 1
            else:
                current_month += 1

            if date(current_year, current_month, 1) > end:
                break

        snapshots.sort(key=lambda s: s["month"])
        return snapshots


class Era5ClimateProvider(ClimateProvider):
    def __init__(self) -> None:
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="fallback",
            details="Awaiting climate data fetch.",
        )
        self._mock = MockClimateProvider()

    def fetch(self, region: RegionInput, start_date: date, end_date: date) -> ClimateFeatures:
        if _live_disabled():
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="simulated",
                details="LIVE_DATA_MODE=off. Using mock climate provider.",
            )
            return self._mock.fetch(region, start_date, end_date)

        lon, lat = _centroid(region.polygon)
        query = parse.urlencode(
            {
                "latitude": f"{lat:.6f}",
                "longitude": f"{lon:.6f}",
                "start_date": start_date.isoformat(),
                "end_date": end_date.isoformat(),
                "daily": (
                    "temperature_2m_mean,temperature_2m_max,temperature_2m_min,"
                    "precipitation_sum,relative_humidity_2m_mean"
                ),
                "timezone": "UTC",
            }
        )
        url = f"https://archive-api.open-meteo.com/v1/archive?{query}"

        try:
            payload = _http_get_json(url, timeout_seconds=12)
            daily = payload.get("daily", {})
            t_mean = [float(v) for v in daily.get("temperature_2m_mean", []) if v is not None]
            t_max = [float(v) for v in daily.get("temperature_2m_max", []) if v is not None]
            t_min = [float(v) for v in daily.get("temperature_2m_min", []) if v is not None]
            precip = [float(v) for v in daily.get("precipitation_sum", []) if v is not None]
            rh = [float(v) for v in daily.get("relative_humidity_2m_mean", []) if v is not None]

            if not t_mean or not t_max:
                raise ValueError("Open-Meteo response missing expected daily arrays.")

            # GDD with 10°C base and 26°C upper cap (standard European viticulture)
            gdd = sum(max(min(temp, 26.0) - 10.0, 0.0) for temp in t_mean)
            precipitation_mm = sum(precip) if precip else 0.0
            avg_temp_c = sum(t_mean) / len(t_mean)
            min_temp_c = (sum(t_min) / len(t_min)) if t_min else avg_temp_c - 7.0
            diurnal_temp_range_c = (
                sum(hi - lo for hi, lo in zip(t_max, t_min)) / len(t_max)
                if t_min else 10.0
            )
            heat_stress_days = sum(1 for temp in t_max if temp >= 35.0)
            rainy_days = sum(1 for p in precip if p >= 1.0)

            # Longest consecutive run of days with RH >= 70% — disease incubation window
            consec_humid_days = 0
            current_run = 0
            for rh_val in rh:
                if rh_val >= 70.0:
                    current_run += 1
                    consec_humid_days = max(consec_humid_days, current_run)
                else:
                    current_run = 0

            humidity_index = (sum(rh) / len(rh) / 100.0) if rh else 0.5

            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="live",
                details="Climate variables fetched from Open-Meteo historical archive API.",
            )
            return ClimateFeatures(
                gdd=round(gdd, 1),
                precipitation_mm=round(precipitation_mm, 1),
                avg_temp_c=round(avg_temp_c, 2),
                min_temp_c=round(min_temp_c, 2),
                diurnal_temp_range_c=round(diurnal_temp_range_c, 2),
                heat_stress_days=int(heat_stress_days),
                rainy_days=int(rainy_days),
                consec_humid_days=int(consec_humid_days),
                humidity_index=round(clamp(humidity_index, 0.0, 1.0), 3),
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("Open-Meteo climate fetch failed: %s", exc)
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="fallback",
                details=f"Open-Meteo climate fetch failed ({str(exc)[:140]}). Using mock climate provider.",
            )
            return self._mock.fetch(region, start_date, end_date)

    def source_status(self) -> DataSourceStatus:
        return self._status


class TerrainRasterProvider(TerrainProvider):
    def __init__(self) -> None:
        self._status = DataSourceStatus(
            provider=self.__class__.__name__,
            mode="fallback",
            details="Awaiting terrain data fetch.",
        )
        self._mock = MockTerrainProvider()

    def fetch(self, region: RegionInput) -> TerrainFeatures:
        if _live_disabled():
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="simulated",
                details="LIVE_DATA_MODE=off. Using mock terrain provider.",
            )
            return self._mock.fetch(region)

        lon, lat = _centroid(region.polygon)
        delta = 0.0015
        sample_points = [
            (lat, lon - delta),  # west
            (lat, lon + delta),  # east
            (lat + delta, lon),  # north
            (lat - delta, lon),  # south
            (lat, lon),  # center
            (lat + delta, lon - delta),  # nw
            (lat + delta, lon + delta),  # ne
            (lat - delta, lon - delta),  # sw
            (lat - delta, lon + delta),  # se
        ]

        lat_csv = ",".join(f"{p[0]:.6f}" for p in sample_points)
        lon_csv = ",".join(f"{p[1]:.6f}" for p in sample_points)
        url = f"https://api.open-meteo.com/v1/elevation?latitude={lat_csv}&longitude={lon_csv}"

        try:
            payload = _http_get_json(url, timeout_seconds=10)
            elevations = payload.get("elevation")
            if not isinstance(elevations, list) or len(elevations) != len(sample_points):
                raise ValueError("Open-Meteo elevation response missing expected values.")
            values = [float(v) for v in elevations]

            west, east, north, south, center, *_rest = values
            mean_elev = sum(values) / len(values)

            meters_per_lat = 111_132.0
            meters_per_lon = 111_320.0 * math.cos(math.radians(lat))
            dx = meters_per_lon * delta
            dy = meters_per_lat * delta
            dz_dx = (east - west) / (2.0 * max(dx, 1e-6))
            dz_dy = (north - south) / (2.0 * max(dy, 1e-6))
            slope_rad = math.atan(math.sqrt(dz_dx**2 + dz_dy**2))
            slope_deg = math.degrees(slope_rad)

            # Aspect in radians from north, clockwise.
            aspect_rad = math.atan2(dz_dx, -dz_dy)
            if aspect_rad < 0:
                aspect_rad += 2.0 * math.pi
            aspect_deg = math.degrees(aspect_rad)
            aspect_southness = math.cos(math.radians(aspect_deg - 180.0))

            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="live",
                details="Terrain elevation sampled from Open-Meteo elevation API.",
            )
            return TerrainFeatures(
                elevation_mean_m=round(mean_elev, 1),
                slope_mean_deg=round(clamp(slope_deg, 0.0, 70.0), 2),
                aspect_southness=round(clamp(aspect_southness, -1.0, 1.0), 3),
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("Open-Meteo terrain fetch failed: %s", exc)
            self._status = DataSourceStatus(
                provider=self.__class__.__name__,
                mode="fallback",
                details=f"Open-Meteo terrain fetch failed ({str(exc)[:140]}). Using mock terrain provider.",
            )
            return self._mock.fetch(region)

    def source_status(self) -> DataSourceStatus:
        return self._status


class ProviderBundle:
    def __init__(
        self,
        satellite: SatelliteProvider,
        climate: ClimateProvider,
        terrain: TerrainProvider,
    ) -> None:
        self.satellite = satellite
        self.climate = climate
        self.terrain = terrain

    def source_summary(self) -> dict[str, DataSourceStatus]:
        return {
            "satellite": self.satellite.source_status(),
            "climate": self.climate.source_status(),
            "terrain": self.terrain.source_status(),
        }


def build_provider_bundle() -> ProviderBundle:
    return ProviderBundle(
        satellite=GeeSatelliteProvider(),
        climate=Era5ClimateProvider(),
        terrain=TerrainRasterProvider(),
    )
