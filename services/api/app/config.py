from __future__ import annotations

import os
from pathlib import Path


ROOT = Path(__file__).resolve().parents[3]


def _resolve(path_value: str, fallback: Path) -> Path:
    path = Path(path_value)
    if path.is_absolute():
        return path
    return (Path(__file__).resolve().parents[1] / path).resolve() if path_value else fallback


class Settings:
    def __init__(self) -> None:
        self.database_path = _resolve(
            os.getenv("DATABASE_PATH", "../../data/app.db"),
            ROOT / "data" / "app.db",
        )
        self.config_path = _resolve(
            os.getenv("CONFIG_PATH", "../../config/default_experiment.yaml"),
            ROOT / "config" / "default_experiment.yaml",
        )


settings = Settings()
