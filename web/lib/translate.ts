// ─── Indicator name translations ──────────────────────────────────────────────

export const INDICATOR_LABELS: Record<string, string> = {
  ripening_pace_shift:    "Harvest Timing",
  acidity_pressure:       "Wine Acidity Outlook",
  phenolic_maturity_risk: "Grape Ripeness Quality",
  disease_pressure_proxy: "Disease Risk",
  style_drift_direction:  "This Season's Style",
};

// ─── Value translations per indicator ─────────────────────────────────────────

const TRANSLATIONS: Record<string, Record<string, string>> = {
  ripening_pace_shift: {
    increase: "Ripening faster than usual",
    decrease: "Ripening slower than normal",
    stable:   "On track — normal pace",
  },
  acidity_pressure: {
    high:     "Low acidity expected — harvest earlier",
    moderate: "Moderate acidity — watch temperature swings",
    low:      "Good acidity retention",
  },
  phenolic_maturity_risk: {
    high:     "Tannin development may lag sugars",
    moderate: "Phenolic development on track",
    low:      "Good phenolic maturity expected",
  },
  disease_pressure_proxy: {
    high:     "High fungal risk — act now",
    moderate: "Moderate disease risk — monitor closely",
    low:      "Low disease pressure",
  },
  style_drift_direction: {
    riper:    "Fuller, warmer vintage character",
    leaner:   "Leaner, higher-acid vintage",
    balanced: "Balanced vintage — typical character",
  },
};

export function translateIndicator(key: string, value: string): string {
  return TRANSLATIONS[key]?.[value] ?? value;
}

// ─── Traffic light colour per risk/signal value ───────────────────────────────

export function trafficLight(value: string): "green" | "amber" | "red" | "neutral" {
  switch (value) {
    case "low":
    case "stable":
    case "balanced":
    case "decrease":
      return "green";
    case "moderate":
    case "increase":
      return "amber";
    case "high":
      return "red";
    case "leaner":
    case "riper":
      return "neutral";
    default:
      return "neutral";
  }
}

// ─── Plain KPI label translations ─────────────────────────────────────────────

export const KPI_LABELS: Record<string, string> = {
  gdd:               "Season Heat",
  heat_stress_days:  "Hot Days (>35°C)",
  consec_humid_days: "Wet Spell (days)",
  precipitation_mm:  "Rainfall (mm)",
  avg_temp_c:        "Avg Temperature",
};

// ─── Harvest timing description ───────────────────────────────────────────────

export function harvestTiming(shift: string): { icon: string; label: string; detail: string } {
  if (shift === "increase") {
    return { icon: "▲", label: "Earlier than usual", detail: "Vines are ripening ahead of schedule" };
  }
  if (shift === "decrease") {
    return { icon: "▼", label: "Later than usual", detail: "Ripening is running behind normal pace" };
  }
  return { icon: "●", label: "On track", detail: "Ripening is following a normal seasonal pattern" };
}
