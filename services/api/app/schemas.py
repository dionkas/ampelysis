from __future__ import annotations

from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator


class RegionMetadataInput(BaseModel):
    cultivar: str | None = None
    irrigation: str | None = None
    notes: str | None = None


class RegionCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    polygon: list[tuple[float, float]]
    metadata: RegionMetadataInput = Field(default_factory=RegionMetadataInput)


class RegionResponse(BaseModel):
    id: str
    name: str
    polygon: list[tuple[float, float]]
    metadata: RegionMetadataInput
    created_at: str


class AnalysisJobCreateRequest(BaseModel):
    region_id: str
    start_date: date
    end_date: date
    options: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def check_date_order(self) -> "AnalysisJobCreateRequest":
        if self.start_date >= self.end_date:
            raise ValueError("start_date must be strictly before end_date")
        return self


class JobStatusResponse(BaseModel):
    id: str
    region_id: str
    status: str
    progress: float
    error: str | None = None
    created_at: str
    updated_at: str


class AnalysisJobSummary(BaseModel):
    id: str
    region_id: str
    region_name: str | None = None
    status: str
    progress: float
    error: str | None = None
    start_date: str
    end_date: str
    created_at: str
    updated_at: str


class AnalysisResultEnvelope(BaseModel):
    job: JobStatusResponse
    result: dict[str, Any]


class AgentChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class AnalysisAgentChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: list[AgentChatTurn] = Field(default_factory=list)


class AnalysisAgentChatResponse(BaseModel):
    answer: str
    data_points_used: list[str]
    confidence: Literal["low", "medium", "high"]
    caveats: list[str]
    provider: str


class SystemComponentStatus(BaseModel):
    status: Literal["ok", "warn", "error", "disabled", "unknown"]
    detail: str


class SystemStatusResponse(BaseModel):
    checked_at: str
    live_data_mode: Literal["off", "auto", "on"]
    llm_provider: Literal["auto", "local", "openai"]
    llm_model: str
    llm: SystemComponentStatus
    gee_project: str | None = None
    gee: SystemComponentStatus
    climate: SystemComponentStatus
    terrain: SystemComponentStatus


class BacktestCreateRequest(BaseModel):
    region_id: str
    baseline_season: int = Field(ge=2000, le=2100)
    options: dict[str, Any] = Field(default_factory=dict)


class BacktestJobStatusResponse(BaseModel):
    id: str
    region_id: str
    status: str
    progress: float
    error: str | None = None
    baseline_season: int
    created_at: str
    updated_at: str


class BacktestResultEnvelope(BaseModel):
    job: BacktestJobStatusResponse
    result: dict[str, Any]


class LocalModelInfo(BaseModel):
    name: str
    size_gb: float | None = None
    parameter_size: str | None = None


class LLMModelsResponse(BaseModel):
    """What the user can actually pick from, for the model selector in the UI."""

    default_provider: Literal["auto", "local", "openai"]
    local_base_url: str
    local_reachable: bool
    local_error: str | None = None
    local_models: list[LocalModelInfo] = Field(default_factory=list)
    local_default_model: str
    #: A key is present. Says nothing about whether it works.
    openai_configured: bool
    #: True verified, False rejected, None unknown (no key, offline, rate-limited).
    openai_valid: bool | None = None
    openai_detail: str = ""
    openai_model: str
