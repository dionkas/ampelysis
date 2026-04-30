from __future__ import annotations

import json
import sqlite3
from uuid import uuid4

from .db import get_connection, now_iso


def create_region(name: str, polygon: list[tuple[float, float]], metadata: dict) -> dict:
    region_id = f"reg_{uuid4().hex[:12]}"
    created_at = now_iso()
    conn = get_connection()
    try:
        conn.execute(
            "INSERT INTO regions (id, name, polygon_json, metadata_json, created_at) VALUES (?, ?, ?, ?, ?)",
            (region_id, name, json.dumps(polygon), json.dumps(metadata), created_at),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "id": region_id,
        "name": name,
        "polygon": polygon,
        "metadata": metadata,
        "created_at": created_at,
    }


def list_regions() -> list[dict]:
    conn = get_connection()
    try:
        rows = conn.execute(
            "SELECT id, name, polygon_json, metadata_json, created_at FROM regions ORDER BY created_at DESC"
        ).fetchall()
    finally:
        conn.close()

    out = []
    for row in rows:
        out.append(
            {
                "id": row["id"],
                "name": row["name"],
                "polygon": json.loads(row["polygon_json"]),
                "metadata": json.loads(row["metadata_json"]),
                "created_at": row["created_at"],
            }
        )
    return out


def get_region(region_id: str) -> dict | None:
    conn = get_connection()
    try:
        row = conn.execute(
            "SELECT id, name, polygon_json, metadata_json, created_at FROM regions WHERE id = ?",
            (region_id,),
        ).fetchone()
    finally:
        conn.close()

    if row is None:
        return None

    return {
        "id": row["id"],
        "name": row["name"],
        "polygon": json.loads(row["polygon_json"]),
        "metadata": json.loads(row["metadata_json"]),
        "created_at": row["created_at"],
    }


def list_analysis_jobs() -> list[dict]:
    conn = get_connection()
    try:
        rows = conn.execute(
            """
            SELECT aj.id, aj.region_id, aj.status, aj.progress, aj.error,
                   aj.start_date, aj.end_date, aj.created_at, aj.updated_at,
                   r.name AS region_name
            FROM analysis_jobs aj
            LEFT JOIN regions r ON r.id = aj.region_id
            ORDER BY aj.created_at DESC
            """
        ).fetchall()
    finally:
        conn.close()

    return [
        {
            "id": row["id"],
            "region_id": row["region_id"],
            "region_name": row["region_name"],
            "status": row["status"],
            "progress": row["progress"],
            "error": row["error"],
            "start_date": row["start_date"],
            "end_date": row["end_date"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
        for row in rows
    ]


def create_analysis_job(
    region_id: str,
    start_date: str,
    end_date: str,
    options: dict,
) -> dict:
    job_id = f"aj_{uuid4().hex[:12]}"
    ts = now_iso()
    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO analysis_jobs
            (id, region_id, status, progress, error, start_date, end_date, options_json, result_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (job_id, region_id, "queued", 0.0, None, start_date, end_date, json.dumps(options), None, ts, ts),
        )
        conn.commit()
    finally:
        conn.close()

    return get_analysis_job(job_id)


def update_analysis_job(
    job_id: str,
    *,
    status: str,
    progress: float,
    error: str | None = None,
    result: dict | None = None,
) -> None:
    conn = get_connection()
    try:
        conn.execute(
            """
            UPDATE analysis_jobs
            SET status = ?, progress = ?, error = ?, result_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (status, progress, error, json.dumps(result) if result is not None else None, now_iso(), job_id),
        )
        conn.commit()
    finally:
        conn.close()


def get_analysis_job(job_id: str) -> dict | None:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM analysis_jobs WHERE id = ?", (job_id,)).fetchone()
    finally:
        conn.close()

    if row is None:
        return None

    return {
        "id": row["id"],
        "region_id": row["region_id"],
        "status": row["status"],
        "progress": row["progress"],
        "error": row["error"],
        "start_date": row["start_date"],
        "end_date": row["end_date"],
        "options": json.loads(row["options_json"]),
        "result": json.loads(row["result_json"]) if row["result_json"] else None,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def create_backtest_job(region_id: str, baseline_season: int, options: dict) -> dict:
    job_id = f"bt_{uuid4().hex[:12]}"
    ts = now_iso()
    conn = get_connection()
    try:
        conn.execute(
            """
            INSERT INTO backtest_jobs
            (id, region_id, status, progress, error, baseline_season, options_json, result_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (job_id, region_id, "queued", 0.0, None, baseline_season, json.dumps(options), None, ts, ts),
        )
        conn.commit()
    finally:
        conn.close()

    return get_backtest_job(job_id)


def update_backtest_job(
    job_id: str,
    *,
    status: str,
    progress: float,
    error: str | None = None,
    result: dict | None = None,
) -> None:
    conn = get_connection()
    try:
        conn.execute(
            """
            UPDATE backtest_jobs
            SET status = ?, progress = ?, error = ?, result_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (status, progress, error, json.dumps(result) if result is not None else None, now_iso(), job_id),
        )
        conn.commit()
    finally:
        conn.close()


def get_backtest_job(job_id: str) -> dict | None:
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM backtest_jobs WHERE id = ?", (job_id,)).fetchone()
    finally:
        conn.close()

    if row is None:
        return None

    return {
        "id": row["id"],
        "region_id": row["region_id"],
        "status": row["status"],
        "progress": row["progress"],
        "error": row["error"],
        "baseline_season": row["baseline_season"],
        "options": json.loads(row["options_json"]),
        "result": json.loads(row["result_json"]) if row["result_json"] else None,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
