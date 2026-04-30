from __future__ import annotations

import functools
import os
from pathlib import Path

import yaml
from pydantic import BaseModel

from .models import SeasonWindow

DEFAULT_OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4o-mini")


class AreaConstraints(BaseModel):
    min_area_ha: float = 1.0
    max_area_ha: float = 3000.0


class ExperimentConfig(BaseModel):
    name: str = "mediterranean-season-forecast"
    region_scope: str = "mediterranean"
    season_window: SeasonWindow
    backtest_years: list[int] = [2022, 2023, 2024]
    constraints: AreaConstraints = AreaConstraints()


class ProcessingConfig(BaseModel):
    sentinel2_cloud_max_pct: int = 25


class LLMConfig(BaseModel):
    model: str = DEFAULT_OPENAI_MODEL
    temperature: float = 0.1
    max_output_tokens: int = 1200


class OutputConfig(BaseModel):
    persist_artifacts: bool = True
    include_debug_payload: bool = True


class AppConfig(BaseModel):
    experiment: ExperimentConfig
    processing: ProcessingConfig = ProcessingConfig()
    llm: LLMConfig = LLMConfig()
    outputs: OutputConfig = OutputConfig()


DEFAULT_CONFIG_PATH = (
    Path(__file__).resolve().parents[3] / "config" / "default_experiment.yaml"
)


@functools.lru_cache(maxsize=8)
def load_config(path: str | None = None) -> AppConfig:
    config_path = Path(path) if path else DEFAULT_CONFIG_PATH
    raw = yaml.safe_load(config_path.read_text())

    processing = raw.get("processing", {})
    llm = raw.get("llm", {})
    outputs = raw.get("outputs", {})

    parsed = {
        "experiment": raw.get("experiment", {}),
        "processing": {
            "sentinel2_cloud_max_pct": processing.get("sentinel2", {}).get(
                "cloud_max_pct", 25
            )
        },
        "llm": {
            "model": llm.get("model", DEFAULT_OPENAI_MODEL),
            "temperature": llm.get("temperature", 0.1),
            "max_output_tokens": llm.get("max_output_tokens", 1200),
        },
        "outputs": {
            "persist_artifacts": outputs.get("persist_artifacts", True),
            "include_debug_payload": outputs.get("include_debug_payload", True),
        },
    }
    return AppConfig.model_validate(parsed)
