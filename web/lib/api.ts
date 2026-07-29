import type {
  AnalysisAgentChatResponse,
  AnalysisAgentChatTurn,
  AnalysisJobSummary,
  AnalysisResultEnvelope,
  BacktestJobStatus,
  BacktestResultEnvelope,
  JobStatus,
  LLMModelsResponse,
  LonLat,
  Region,
  RegionMetadata,
  SystemStatusResponse,
  TimelineSnapshot,
} from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000";

/** localStorage keys backing the BYOK panel and the model selector. */
export const LLM_PROVIDER_KEY = "byok_llm_provider";
export const OLLAMA_MODEL_KEY = "byok_ollama_model";

function byokHeaders(): Record<string, string> {
  try {
    const headers: Record<string, string> = {};
    const openaiKey = localStorage.getItem("byok_openai_key");
    const ollamaUrl = localStorage.getItem("byok_ollama_url");
    const ollamaModel = localStorage.getItem(OLLAMA_MODEL_KEY);
    const provider = localStorage.getItem(LLM_PROVIDER_KEY);
    if (openaiKey)   headers["X-OpenAI-Key"]   = openaiKey;
    if (ollamaUrl)   headers["X-Ollama-Url"]   = ollamaUrl;
    if (ollamaModel) headers["X-Ollama-Model"] = ollamaModel;
    // "auto" is the absence of a choice, so it is not sent. That keeps the
    // server's LLM_PROVIDER authoritative until the user picks something.
    if (provider && provider !== "auto") headers["X-LLM-Provider"] = provider;
    return headers;
  } catch {
    return {}; // localStorage unavailable (SSR)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...byokHeaders(),
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`API ${response.status}: ${text}`);
  }
  return (await response.json()) as T;
}

export async function listRegions(): Promise<Region[]> {
  return call<Region[]>("/api/v1/regions");
}

export async function getSystemStatus(): Promise<SystemStatusResponse> {
  return call<SystemStatusResponse>("/api/v1/system-status");
}

export async function getLlmModels(): Promise<LLMModelsResponse> {
  return call<LLMModelsResponse>("/api/v1/llm-models");
}

export async function createRegion(input: {
  name: string;
  polygon: LonLat[];
  metadata: RegionMetadata;
}): Promise<Region> {
  return call<Region>("/api/v1/regions", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function createAnalysisJob(input: {
  region_id: string;
  start_date: string;
  end_date: string;
  options?: Record<string, unknown>;
}): Promise<JobStatus> {
  return call<JobStatus>("/api/v1/analysis-jobs", {
    method: "POST",
    body: JSON.stringify({ ...input, options: input.options ?? {} }),
  });
}

export async function getAnalysisJob(jobId: string): Promise<JobStatus> {
  return call<JobStatus>(`/api/v1/analysis-jobs/${jobId}`);
}

export async function getAnalysisResult(jobId: string): Promise<AnalysisResultEnvelope> {
  return call<AnalysisResultEnvelope>(`/api/v1/analysis-jobs/${jobId}/results`);
}

export async function chatWithAnalysisJob(
  jobId: string,
  input: {
    message: string;
    history: AnalysisAgentChatTurn[];
  },
): Promise<AnalysisAgentChatResponse> {
  return call<AnalysisAgentChatResponse>(`/api/v1/analysis-jobs/${jobId}/agent-chat`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function createBacktest(input: {
  region_id: string;
  baseline_season: number;
  options?: Record<string, unknown>;
}): Promise<BacktestJobStatus> {
  return call<BacktestJobStatus>("/api/v1/backtests", {
    method: "POST",
    body: JSON.stringify({ ...input, options: input.options ?? {} }),
  });
}

export async function getBacktestJob(jobId: string): Promise<BacktestJobStatus> {
  return call<BacktestJobStatus>(`/api/v1/backtests/${jobId}`);
}

export async function getBacktestResult(jobId: string): Promise<BacktestResultEnvelope> {
  return call<BacktestResultEnvelope>(`/api/v1/backtests/${jobId}/results`);
}

export async function getAnalysisTimeline(jobId: string): Promise<TimelineSnapshot[]> {
  return call<TimelineSnapshot[]>(`/api/v1/analysis-jobs/${jobId}/timeline`);
}

export async function listAnalysisJobs(): Promise<AnalysisJobSummary[]> {
  return call<AnalysisJobSummary[]>("/api/v1/analysis-jobs");
}
