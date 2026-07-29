export type LonLat = [number, number];

export interface RegionMetadata {
  cultivar?: string;
  irrigation?: string;
  notes?: string;
}

export interface Region {
  id: string;
  name: string;
  polygon: LonLat[];
  metadata: RegionMetadata;
  created_at: string;
}

export interface JobStatus {
  id: string;
  region_id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  error?: string | null;
  start_date?: string;
  end_date?: string;
  options?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface AnalysisJobSummary {
  id: string;
  region_id: string;
  region_name: string | null;
  status: "queued" | "running" | "completed" | "failed";
  progress: number;
  error?: string | null;
  start_date: string;
  end_date: string;
  created_at: string;
  updated_at: string;
}

export interface BacktestJobStatus extends JobStatus {
  baseline_season: number;
}

/** How a single provider resolved for one run. Mirrors DataSourceStatus in models.py. */
export type SourceMode = "live" | "fallback" | "simulated";

export interface DataSourceStatus {
  provider: string;
  mode: SourceMode;
  /** Human-readable reason. For non-live modes this says what to fix. */
  details: string;
}

export type SourceKey = "satellite" | "climate" | "terrain";

export type DataSources = Record<SourceKey, DataSourceStatus>;

export interface AnalysisResultEnvelope {
  job: JobStatus;
  result: {
    region_id: string;
    generated_at: string;
    season_window: {
      start_date: string;
      end_date: string;
    };
    indicators: {
      ripening_pace_shift: string;
      acidity_pressure: string;
      phenolic_maturity_risk: string;
      disease_pressure_proxy: string;
      style_drift_direction: string;
    };
    forecast_profile: {
      summary: string;
      key_drivers: string[];
      management_considerations: string[];
    };
    confidence: {
      band: "low" | "medium" | "high";
      value: number;
      rationale: string;
    };
    caveats: string[];
    data_quality: {
      score: number;
      caveats: string[];
    };
    data_sources?: DataSources;
    /**
     * What generated the forecast narrative: "local:<model>", "openai:<model>"
     * or "fallback". Absent on runs persisted before the field was added.
     */
    forecast_provider?: string;
    advisory_disclaimer: string;
    vineyard_zones?: Array<{
      id: string;
      polygon: LonLat[];
      vineyard_likelihood: number;
      classification: "likely_vineyard" | "uncertain" | "unlikely_vineyard";
      rationale: string;
      evidence: string[];
      source: "llm" | "rules_fallback";
    }>;
    features: {
      area_ha: number;
      centroid_lon: number;
      centroid_lat: number;
      shadow_stress: number;
      satellite: {
        ndvi_mean: number;
        ndre_mean: number;
        ndmi_mean: number;
        brightness_mean: number;
        radar_backscatter_vv: number;
        dark_pixel_ratio: number;
      };
      climate: {
        gdd: number;
        avg_temp_c: number;
        min_temp_c: number;
        diurnal_temp_range_c: number;
        precipitation_mm: number;
        heat_stress_days: number;
        rainy_days: number;
        consec_humid_days: number;
        humidity_index: number;
      };
      terrain: {
        elevation_mean_m: number;
        slope_mean_deg: number;
        aspect_southness: number;
      };
    };
  };
}

export interface BacktestResultEnvelope {
  job: BacktestJobStatus;
  result: {
    baseline_season: number;
    seasons: Array<{
      year: number;
      indicators: {
        style_drift_direction: string;
      };
      confidence_value: number;
    }>;
    trend_summary: string;
  };
}

export interface TimelineSnapshot {
  month: string;
  ndvi: number;
  ndre: number;
  ndmi: number;
}

export interface AnalysisAgentChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AnalysisAgentChatResponse {
  answer: string;
  data_points_used: string[];
  confidence: "low" | "medium" | "high";
  caveats: string[];
  provider: string;
}

export interface SystemComponentStatus {
  status: "ok" | "warn" | "error" | "disabled" | "unknown";
  detail: string;
}

export interface SystemStatusResponse {
  checked_at: string;
  live_data_mode: "off" | "auto" | "on";
  llm_provider: "auto" | "local" | "openai";
  llm_model: string;
  llm: SystemComponentStatus;
  gee_project?: string | null;
  gee: SystemComponentStatus;
  climate: SystemComponentStatus;
  terrain: SystemComponentStatus;
}

export interface LocalModelInfo {
  name: string;
  size_gb: number | null;
  parameter_size: string | null;
}

/** Options for the model selector, from GET /api/v1/llm-models. */
export interface LLMModelsResponse {
  default_provider: "auto" | "local" | "openai";
  local_base_url: string;
  local_reachable: boolean;
  local_error: string | null;
  local_models: LocalModelInfo[];
  local_default_model: string;
  /** A key is present. Says nothing about whether it works. */
  openai_configured: boolean;
  /** true verified, false rejected, null unknown (no key, offline, rate-limited). */
  openai_valid: boolean | null;
  openai_detail: string;
  openai_model: string;
}

/** What the user picked in the dashboard. "auto" defers to server config. */
export interface LLMChoice {
  provider: "auto" | "local" | "openai";
  /** Only meaningful when provider is "local". */
  model: string | null;
}
