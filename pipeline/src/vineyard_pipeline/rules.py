from __future__ import annotations

from .models import Confidence, DataQuality, VineyardFeatures, VineyardIndicators

# ---------------------------------------------------------------------------
# Ripening pace thresholds
# ---------------------------------------------------------------------------
_GDD_BASELINE = 1200.0          # GDD below which ripening pace is suppressed
_GDD_RANGE = 800.0              # GDD range normalising the baseline signal
_TEMP_RIPENING_BASELINE = 20.0  # °C midpoint for thermal ripening contribution
_TEMP_RIPENING_RANGE = 8.0      # °C range normaliser
_SHADOW_RIPENING_WEIGHT = 0.6   # Weight of shadow stress on ripening score
_RIPENING_DECREASE_THRESHOLD = 0.2
_RIPENING_INCREASE_THRESHOLD = 0.8

# ---------------------------------------------------------------------------
# Acidity pressure
# Acidity is driven by heat accumulation but partially preserved by cool nights
# (high diurnal temperature range slows malic acid degradation).
# ---------------------------------------------------------------------------
_TEMP_ACIDITY_BASELINE = 21.0   # °C above which acidity risk rises
_TEMP_ACIDITY_RANGE = 8.0
_HEAT_STRESS_ACIDITY_DAYS = 45.0  # Normalising divisor for heat stress days
_HEAT_STRESS_ACIDITY_WEIGHT = 0.45
_DTR_ACIDITY_RELIEF_WEIGHT = 0.20  # High DTR partially offsets heat-driven acidity loss
_DTR_NORMALISER = 15.0             # °C full-range DTR

# ---------------------------------------------------------------------------
# Phenolic maturity risk weights (must sum to 1.0)
# NDRE is a better canopy stress indicator than NDVI for this purpose.
# ---------------------------------------------------------------------------
_NDRE_PHENOLIC_WEIGHT = 0.40
_HEAT_STRESS_PHENOLIC_WEIGHT = 0.35
_HEAT_STRESS_PHENOLIC_DAYS = 40.0  # Normalising divisor
_SHADOW_PHENOLIC_WEIGHT = 0.25

# ---------------------------------------------------------------------------
# Disease pressure proxy
# Temporal window (consecutive humid days) is the primary infection driver;
# total precipitation and mean humidity are secondary.
# ---------------------------------------------------------------------------
_CONSEC_HUMID_WEIGHT = 0.45    # Consecutive days RH ≥ 70%
_CONSEC_HUMID_MAX_DAYS = 14.0  # Normalising cap (14-day max window)
_HUMIDITY_DISEASE_WEIGHT = 0.30
_PRECIP_DISEASE_WEIGHT = 0.15
_PRECIP_DISEASE_MM = 250.0     # Precipitation normalising cap (mm)
_NDMI_DISEASE_WEIGHT = 0.10

# ---------------------------------------------------------------------------
# Style drift index
# ---------------------------------------------------------------------------
_GDD_STYLE_BASELINE = 1500.0
_GDD_STYLE_RANGE = 500.0
_TEMP_STYLE_BASELINE = 22.0
_TEMP_STYLE_RANGE = 5.0
_SHADOW_STYLE_WEIGHT = 0.4
_STYLE_LEAN_THRESHOLD = -0.1   # Below → "leaner"
_STYLE_RIPE_THRESHOLD = 0.45   # Above → "riper"

# ---------------------------------------------------------------------------
# Data quality scoring
# ---------------------------------------------------------------------------
_DQ_DARK_PIXEL_THRESHOLD = 0.23
_DQ_SMALL_AREA_HA = 2.0
_DQ_STEEP_SLOPE_DEG = 18
_DQ_HIGH_HEAT_DAYS = 30
_DQ_LONG_HUMID_WINDOW = 10    # ≥10 consec humid days = data-quality caveat note


def _risk_from_score(score: float) -> str:
    if score < 0.33:
        return "low"
    if score < 0.67:
        return "moderate"
    return "high"


def infer_indicators(features: VineyardFeatures) -> VineyardIndicators:
    ripening_score = (
        (features.climate.gdd - _GDD_BASELINE) / _GDD_RANGE
        + (features.climate.avg_temp_c - _TEMP_RIPENING_BASELINE) / _TEMP_RIPENING_RANGE
        - features.shadow_stress * _SHADOW_RIPENING_WEIGHT
    )

    if ripening_score < _RIPENING_DECREASE_THRESHOLD:
        ripening_shift = "decrease"
    elif ripening_score > _RIPENING_INCREASE_THRESHOLD:
        ripening_shift = "increase"
    else:
        ripening_shift = "stable"

    # Acidity: heat drives malic acid loss; cool nights (high DTR) partially compensate.
    dtr_relief = clamp01((features.climate.diurnal_temp_range_c / _DTR_NORMALISER))
    acidity_risk_value = clamp01(
        (features.climate.avg_temp_c - _TEMP_ACIDITY_BASELINE) / _TEMP_ACIDITY_RANGE
        + (features.climate.heat_stress_days / _HEAT_STRESS_ACIDITY_DAYS) * _HEAT_STRESS_ACIDITY_WEIGHT
        - dtr_relief * _DTR_ACIDITY_RELIEF_WEIGHT
    )

    # Phenolic risk: use NDRE (red-edge) as the primary canopy stress signal.
    phenolic_risk_value = clamp01(
        _NDRE_PHENOLIC_WEIGHT * (1.0 - features.satellite.ndre_mean)
        + _HEAT_STRESS_PHENOLIC_WEIGHT * (features.climate.heat_stress_days / _HEAT_STRESS_PHENOLIC_DAYS)
        + _SHADOW_PHENOLIC_WEIGHT * features.shadow_stress
    )

    # Disease: consecutive humid days dominate; precipitation and NDMI are secondary.
    disease_risk_value = clamp01(
        _CONSEC_HUMID_WEIGHT * min(features.climate.consec_humid_days / _CONSEC_HUMID_MAX_DAYS, 1.0)
        + _HUMIDITY_DISEASE_WEIGHT * features.climate.humidity_index
        + _PRECIP_DISEASE_WEIGHT * min(features.climate.precipitation_mm / _PRECIP_DISEASE_MM, 1.0)
        + _NDMI_DISEASE_WEIGHT * features.satellite.ndmi_mean
    )

    style_index = (
        (features.climate.gdd - _GDD_STYLE_BASELINE) / _GDD_STYLE_RANGE
        + (features.climate.avg_temp_c - _TEMP_STYLE_BASELINE) / _TEMP_STYLE_RANGE
        - _SHADOW_STYLE_WEIGHT * features.shadow_stress
    )
    if style_index < _STYLE_LEAN_THRESHOLD:
        style = "leaner"
    elif style_index > _STYLE_RIPE_THRESHOLD:
        style = "riper"
    else:
        style = "balanced"

    return VineyardIndicators(
        ripening_pace_shift=ripening_shift,
        acidity_pressure=_risk_from_score(acidity_risk_value),
        phenolic_maturity_risk=_risk_from_score(phenolic_risk_value),
        disease_pressure_proxy=_risk_from_score(disease_risk_value),
        style_drift_direction=style,
    )


def clamp01(value: float) -> float:
    return max(0.0, min(1.0, value))


def infer_data_quality(features: VineyardFeatures) -> DataQuality:
    caveats: list[str] = []

    score = 0.9
    if features.satellite.dark_pixel_ratio > _DQ_DARK_PIXEL_THRESHOLD:
        score -= 0.1
        caveats.append("High dark-pixel ratio may indicate shadow or cloud contamination.")
    if features.area_ha < _DQ_SMALL_AREA_HA:
        score -= 0.2
        caveats.append("Small polygon area can increase edge-pixel noise.")
    if features.terrain.slope_mean_deg > _DQ_STEEP_SLOPE_DEG:
        score -= 0.08
        caveats.append("Steep terrain increases local microclimate heterogeneity.")
    if features.climate.heat_stress_days > _DQ_HIGH_HEAT_DAYS:
        caveats.append("Heat extremes may dominate quality outcomes beyond satellite proxies.")
    if features.climate.consec_humid_days >= _DQ_LONG_HUMID_WINDOW:
        caveats.append(
            f"Extended humid window ({features.climate.consec_humid_days} consecutive days ≥70% RH) "
            "elevates disease risk confidence but may mask satellite signal quality."
        )

    score = max(0.2, min(1.0, round(score, 3)))
    if not caveats:
        caveats.append("No major acquisition caveats detected in current inputs.")

    return DataQuality(score=score, caveats=caveats)


def infer_confidence(data_quality: DataQuality) -> Confidence:
    value = data_quality.score
    if value < 0.45:
        band = "low"
    elif value < 0.75:
        band = "medium"
    else:
        band = "high"

    return Confidence(
        band=band,
        value=round(value, 3),
        rationale="Confidence is derived from data quality, polygon stability, and signal consistency.",
    )
