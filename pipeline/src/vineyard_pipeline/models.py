from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class RegionMetadata(BaseModel):
    cultivar: str | None = None
    irrigation: str | None = None
    notes: str | None = None


class RegionInput(BaseModel):
    id: str
    name: str
    polygon: list[tuple[float, float]] = Field(
        ..., description="List of (lon, lat) points in EPSG:4326, closed or open ring"
    )
    metadata: RegionMetadata = Field(default_factory=RegionMetadata)


class SeasonWindow(BaseModel):
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def check_date_order(self) -> "SeasonWindow":
        if self.start_date >= self.end_date:
            raise ValueError("start_date must be strictly before end_date")
        return self


class SatelliteFeatures(BaseModel):
    ndvi_mean: float
    ndre_mean: float = Field(description="Normalized Difference Red Edge (B5/B4) — superior canopy stress indicator")
    ndmi_mean: float
    brightness_mean: float
    radar_backscatter_vv: float
    dark_pixel_ratio: float


class ClimateFeatures(BaseModel):
    gdd: float = Field(description="Growing degree days with 10°C base and 26°C upper cap (standard viticulture)")
    precipitation_mm: float
    avg_temp_c: float
    min_temp_c: float = Field(description="Mean of daily minimum temperatures — proxy for cool-night acidity preservation")
    diurnal_temp_range_c: float = Field(description="Mean daily temperature range (max-min) — drives anthocyanin and acidity balance")
    heat_stress_days: int
    rainy_days: int = Field(description="Days with ≥1 mm precipitation — disease-pressure event counter")
    consec_humid_days: int = Field(description="Longest run of consecutive days with RH ≥ 70% — critical disease incubation window")
    humidity_index: float


class TerrainFeatures(BaseModel):
    elevation_mean_m: float
    slope_mean_deg: float
    aspect_southness: float = Field(description="[-1,1], where +1 is south-facing")


class VineyardFeatures(BaseModel):
    area_ha: float
    centroid_lon: float
    centroid_lat: float
    shadow_stress: float
    satellite: SatelliteFeatures
    climate: ClimateFeatures
    terrain: TerrainFeatures


SignalDirection = Literal["decrease", "stable", "increase"]
RiskLevel = Literal["low", "moderate", "high"]


class VineyardIndicators(BaseModel):
    ripening_pace_shift: SignalDirection
    acidity_pressure: RiskLevel
    phenolic_maturity_risk: RiskLevel
    disease_pressure_proxy: RiskLevel
    style_drift_direction: Literal["leaner", "balanced", "riper"]


class ForecastProfile(BaseModel):
    summary: str
    key_drivers: list[str]
    management_considerations: list[str]


class DataQuality(BaseModel):
    score: float = Field(ge=0.0, le=1.0)
    caveats: list[str]


class Confidence(BaseModel):
    band: Literal["low", "medium", "high"]
    value: float = Field(ge=0.0, le=1.0)
    rationale: str


class DataSourceStatus(BaseModel):
    provider: str
    mode: Literal["live", "fallback", "simulated"]
    details: str


class VineyardZone(BaseModel):
    id: str
    polygon: list[tuple[float, float]] = Field(
        ..., description="List of (lon, lat) points in EPSG:4326"
    )
    vineyard_likelihood: float = Field(ge=0.0, le=1.0)
    classification: Literal["likely_vineyard", "uncertain", "unlikely_vineyard"]
    rationale: str
    evidence: list[str]
    source: Literal["llm", "rules_fallback"]


class AnalysisResult(BaseModel):
    region_id: str
    generated_at: datetime
    season_window: SeasonWindow
    indicators: VineyardIndicators
    forecast_profile: ForecastProfile
    confidence: Confidence
    caveats: list[str]
    data_quality: DataQuality
    features: VineyardFeatures
    vineyard_zones: list[VineyardZone] = Field(default_factory=list)
    data_sources: dict[str, DataSourceStatus] = Field(default_factory=dict)
    forecast_provider: str = Field(
        default="unknown",
        description=(
            "What produced the forecast narrative: 'local:<model>', "
            "'openai:<model>' or 'fallback'. Defaults to 'unknown' so results "
            "persisted before this field existed still load."
        ),
    )
    advisory_disclaimer: str


class BacktestSeasonResult(BaseModel):
    year: int
    indicators: VineyardIndicators
    confidence_value: float


class BacktestResult(BaseModel):
    region_id: str
    generated_at: datetime
    baseline_season: int
    seasons: list[BacktestSeasonResult]
    trend_summary: str
