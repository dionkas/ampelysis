"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import VineyardMap from "@/components/VineyardMap";
import {
  chatWithAnalysisJob,
  createAnalysisJob,
  createBacktest,
  createRegion,
  getAnalysisJob,
  getAnalysisResult,
  getAnalysisTimeline,
  getBacktestJob,
  getBacktestResult,
  getSystemStatus,
  listAnalysisJobs,
  listRegions,
} from "@/lib/api";
import { PRESET_REGIONS } from "@/lib/presets";
import type {
  AnalysisAgentChatTurn,
  AnalysisJobSummary,
  AnalysisResultEnvelope,
  BacktestJobStatus,
  BacktestResultEnvelope,
  DataSources,
  JobStatus,
  LonLat,
  Region,
  SourceKey,
  SourceMode,
  SystemStatusResponse,
  TimelineSnapshot,
} from "@/lib/types";
import {
  INDICATOR_LABELS,
  translateIndicator,
  trafficLight,
  harvestTiming,
} from "@/lib/translate";

// ─── Types ────────────────────────────────────────────────────────────────────

type View =
  | "overview"
  | "map"
  | "analysis"
  | "history"
  | "backtest"
  | "agent"
  | "inspector"
  | "docs"
  | "setup"
  | "keys"
  | "glossary";

interface AgentMessage {
  role: "user" | "assistant";
  content: string;
  meta?: {
    confidence: "low" | "medium" | "high";
    provider: string;
    data_points_used: string[];
    caveats: string[];
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmt(v: number, d = 1) {
  return v.toFixed(d);
}
function pct(v: number) {
  return `${Math.round(v * 100)}%`;
}
function ts(v?: string) {
  if (!v) return "n/a";
  const d = new Date(v);
  return isNaN(d.getTime())
    ? v
    : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function riskBadge(value: string): ReactNode {
  const v = value.toLowerCase();
  let cls = "badge badge-neutral";
  if (v === "high") cls = "badge badge-high";
  else if (v === "moderate") cls = "badge badge-moderate";
  else if (v === "low") cls = "badge badge-low";
  else if (v === "stable") cls = "badge badge-stable";
  else if (v === "increase") cls = "badge badge-increase";
  else if (v === "decrease") cls = "badge badge-decrease";
  else if (v === "riper") cls = "badge badge-riper";
  else if (v === "leaner") cls = "badge badge-leaner";
  else if (v === "balanced") cls = "badge badge-balanced";
  return <span className={cls}>{value}</span>;
}

function confBadge(band: "low" | "medium" | "high"): ReactNode {
  const cls =
    band === "high"
      ? "badge badge-low"
      : band === "medium"
        ? "badge badge-moderate"
        : "badge badge-high";
  return <span className={cls}>{band.toUpperCase()}</span>;
}

function modePill(mode: SourceMode): ReactNode {
  const cls =
    mode === "live"
      ? "mode-live"
      : mode === "simulated"
        ? "mode-simulated"
        : "mode-fallback";
  return <span className={cls}>{mode}</span>;
}

const SOURCE_KEYS: SourceKey[] = ["satellite", "climate", "terrain"];

const SOURCE_LABELS: Record<SourceKey, string> = {
  satellite: "Satellite",
  climate: "Climate",
  terrain: "Terrain",
};

/**
 * Provenance banner shown above the Overview.
 *
 * The indicator tiles read as authoritative whether the underlying numbers came
 * from Sentinel-2 or from a seeded RNG, so state it up front rather than leaving
 * it inside the collapsed Technical panel. `details` carries the actionable
 * reason ("GEE_PROJECT not set"), so it is one click away.
 */
function DataProvenanceBanner({ sources }: { sources: DataSources }) {
  const [open, setOpen] = useState(false);

  const entries = SOURCE_KEYS.map((key) => ({ key, ...sources[key] }));
  const notLive = entries.filter((e) => e.mode !== "live");

  if (notLive.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
        <span aria-hidden="true">●</span>
        <span className="font-semibold">Live data:</span>
        <span className="text-emerald-700">
          satellite, climate and terrain all came from real sources for this
          run.
        </span>
      </div>
    );
  }

  const allSimulated = notLive.length === entries.length;
  const names = notLive.map((e) => SOURCE_LABELS[e.key].toLowerCase());
  const listed =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-xs text-sky-900"
      >
        <span aria-hidden="true">◐</span>
        <span className="font-semibold">
          {allSimulated ? "Simulated data:" : "Partly simulated data:"}
        </span>
        <span className="flex-1 text-sky-800">
          {listed} {names.length === 1 ? "is" : "are"} not live. Numbers below
          are illustrative, not measurements of this vineyard.
        </span>
        <span className="flex-shrink-0 font-semibold text-sky-700">
          {open ? "Hide ▲" : "Why? ▼"}
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-sky-200 px-4 pb-3 pt-3">
          {entries.map((e) => (
            <div key={e.key} className="flex items-start gap-2 text-xs">
              <span className="w-16 flex-shrink-0 font-semibold text-slate-600">
                {SOURCE_LABELS[e.key]}
              </span>
              <span className="flex-shrink-0">{modePill(e.mode)}</span>
              <span className="text-slate-600">{e.details}</span>
            </div>
          ))}
          <p className="pt-1 text-[11px] text-slate-500">
            Simulated values are deterministic: the same region and season
            always produce the same numbers. See the README for how to enable
            live sources.
          </p>
        </div>
      )}
    </div>
  );
}

function ProgressBar({
  value,
  color = "green",
}: {
  value: number;
  color?: "green" | "amber" | "red";
}) {
  const fill =
    color === "amber"
      ? "progress-fill-amber"
      : color === "red"
        ? "progress-fill-red"
        : "progress-fill-green";
  return (
    <div className="progress-track">
      <div className={fill} style={{ width: pct(Math.min(value, 1)) }} />
    </div>
  );
}

function DataRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="data-row">
      <span className="data-row-label">{label}</span>
      <span className="data-row-value">{value}</span>
    </div>
  );
}

// ─── SVG Backtest Bar Chart ────────────────────────────────────────────────

function BacktestBars({
  seasons,
}: {
  seasons: Array<{
    year: number;
    confidence_value: number;
    indicators: { style_drift_direction: string };
  }>;
}) {
  if (!seasons.length) return null;
  const W = 280;
  const H = 100;
  const barW = Math.min(44, W / seasons.length - 8);
  const gap = W / seasons.length;

  return (
    <svg
      viewBox={`0 0 ${W} ${H + 28}`}
      className="w-full"
      style={{ maxWidth: W }}
    >
      {seasons.map((s, i) => {
        const barH = Math.max(4, s.confidence_value * H);
        const x = i * gap + gap / 2 - barW / 2;
        const y = H - barH;
        const fill =
          s.confidence_value >= 0.75
            ? "#3a6647"
            : s.confidence_value >= 0.5
              ? "#d4a017"
              : "#ef4444";
        return (
          <g key={s.year}>
            <rect
              x={x}
              y={y}
              width={barW}
              height={barH}
              rx={4}
              fill={fill}
              opacity={0.9}
            />
            <text
              x={x + barW / 2}
              y={y - 4}
              textAnchor="middle"
              fontSize={9}
              fill="#64748b"
            >
              {pct(s.confidence_value)}
            </text>
            <text
              x={x + barW / 2}
              y={H + 14}
              textAnchor="middle"
              fontSize={10}
              fontWeight="600"
              fill="#475569"
            >
              {s.year}
            </text>
            <text
              x={x + barW / 2}
              y={H + 26}
              textAnchor="middle"
              fontSize={8}
              fill="#94a3b8"
            >
              {s.indicators.style_drift_direction}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ─── Confidence Arc ────────────────────────────────────────────────────────

function ConfidenceArc({
  value,
  band,
}: {
  value: number;
  band: "low" | "medium" | "high";
}) {
  const r = 38;
  const cx = 52;
  const cy = 52;
  const circumference = Math.PI * r; // half circle
  const arc = value * circumference;
  const color =
    band === "high" ? "#3a6647" : band === "medium" ? "#d4a017" : "#ef4444";

  const describeArc = (cx: number, cy: number, r: number) => {
    const startX = cx - r;
    const endX = cx + r;
    return `M ${startX} ${cy} A ${r} ${r} 0 0 1 ${endX} ${cy}`;
  };

  return (
    <svg viewBox="0 0 104 60" className="w-28">
      <path
        d={describeArc(cx, cy, r)}
        fill="none"
        stroke="#e2e8f0"
        strokeWidth={8}
        strokeLinecap="round"
      />
      <path
        d={describeArc(cx, cy, r)}
        fill="none"
        stroke={color}
        strokeWidth={8}
        strokeLinecap="round"
        strokeDasharray={`${arc} ${circumference}`}
      />
      <text
        x={cx}
        y={cy - 4}
        textAnchor="middle"
        fontSize={18}
        fontWeight="800"
        fill={color}
      >
        {pct(value)}
      </text>
      <text
        x={cx}
        y={cy + 10}
        textAnchor="middle"
        fontSize={9}
        fontWeight="700"
        fill="#94a3b8"
      >
        {band.toUpperCase()}
      </text>
    </svg>
  );
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────

const NAV_WORKSPACE: { id: View; icon: string; label: string }[] = [
  { id: "overview", icon: "⬡", label: "Overview" },
  { id: "map", icon: "◎", label: "Map & Region" },
  { id: "analysis", icon: "◈", label: "Analysis" },
  { id: "history", icon: "◷", label: "History" },
  { id: "backtest", icon: "◷", label: "Backtest" },
  { id: "agent", icon: "◉", label: "AI Agent" },
  { id: "inspector", icon: "◫", label: "Inspector" },
];

const NAV_HELP: { id: View; icon: string; label: string }[] = [
  { id: "glossary", icon: "◉", label: "Glossary" },
  { id: "keys", icon: "🔑", label: "API Keys" },
  { id: "docs", icon: "◧", label: "Documentation" },
  { id: "setup", icon: "⚙", label: "Setup Guide" },
];

function Sidebar({
  active,
  onNav,
  systemStatus,
  analysisJob,
}: {
  active: View;
  onNav: (v: View) => void;
  systemStatus: SystemStatusResponse | null;
  analysisJob: JobStatus | null;
}) {
  const dotColor = (s?: SystemStatusResponse["llm"]["status"]) =>
    s === "ok"
      ? "bg-emerald-400"
      : s === "warn"
        ? "bg-amber-400"
        : s === "error"
          ? "bg-red-400"
          : "bg-slate-500";

  return (
    <aside className="sidebar">
      {/* Logo */}
      <div className="sidebar-logo">
        <div className="sidebar-logo-icon">🍇</div>
        <div>
          <p className="sidebar-logo-text">Ampelysis</p>
          <p className="sidebar-logo-sub">Satellite Intelligence</p>
        </div>
      </div>

      {/* Main navigation */}
      <div className="sidebar-section flex-1">
        <p className="sidebar-section-label">Workspace</p>
        {NAV_WORKSPACE.map(({ id, icon, label }) => (
          <button
            key={id}
            className={`nav-item ${active === id ? "nav-item-active" : "nav-item-inactive"}`}
            onClick={() => onNav(id)}
          >
            <span className="nav-item-icon">{icon}</span>
            {label}
            {id === "analysis" &&
              analysisJob &&
              ["queued", "running"].includes(analysisJob.status) && (
                <span className="ml-auto h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />
              )}
          </button>
        ))}

        <p className="sidebar-section-label mt-4">Help</p>
        {NAV_HELP.map(({ id, icon, label }) => (
          <button
            key={id}
            className={`nav-item ${active === id ? "nav-item-active" : "nav-item-inactive"}`}
            onClick={() => onNav(id)}
          >
            <span className="nav-item-icon">{icon}</span>
            {label}
          </button>
        ))}
      </div>

      {/* System status footer */}
      <div className="sidebar-footer space-y-1.5">
        <p className="sidebar-section-label">System</p>
        {systemStatus ? (
          <>
            <div className="sys-status-row">
              <span className="text-white/50">LLM</span>
              <span className="flex items-center gap-1 text-white/70">
                <span
                  className={`status-dot ${dotColor(systemStatus.llm.status)}`}
                />
                {systemStatus.llm_provider}
              </span>
            </div>
            <div className="sys-status-row">
              <span className="text-white/50">Satellite</span>
              <span className="flex items-center gap-1 text-white/70">
                <span
                  className={`status-dot ${dotColor(systemStatus.gee.status)}`}
                />
                {systemStatus.live_data_mode}
              </span>
            </div>
            <div className="sys-status-row">
              <span className="text-white/50">Climate</span>
              <span className="flex items-center gap-1 text-white/70">
                <span
                  className={`status-dot ${dotColor(systemStatus.climate.status)}`}
                />
                open-meteo
              </span>
            </div>
          </>
        ) : (
          <p className="text-[11px] text-white/35">Connecting…</p>
        )}
      </div>
    </aside>
  );
}

// ─── Status Banner ────────────────────────────────────────────────────────────

type ServiceStatus = "ok" | "warn" | "error" | "disabled" | "unknown";

function statusDot(s: ServiceStatus) {
  const cls =
    s === "ok"
      ? "bg-emerald-400"
      : s === "warn"
        ? "bg-amber-400"
        : s === "error"
          ? "bg-red-500"
          : s === "disabled"
            ? "bg-slate-400"
            : "bg-slate-300";
  return (
    <span
      className={`inline-block h-2 w-2 flex-shrink-0 rounded-full ${cls}`}
    />
  );
}

function statusText(s: ServiceStatus) {
  return s === "ok"
    ? "text-emerald-700"
    : s === "warn"
      ? "text-amber-700"
      : s === "error"
        ? "text-red-700"
        : "text-slate-500";
}

function StatusBanner({
  status,
  reachable,
}: {
  status: SystemStatusResponse | null;
  reachable: boolean | null;
}) {
  if (reachable === null) {
    return (
      <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-2 text-[11px] text-slate-400">
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-slate-300" />
        Checking service health…
      </div>
    );
  }

  if (reachable === false) {
    return (
      <div className="flex items-center gap-2 border-b border-red-200 bg-red-50 px-6 py-2 text-[11px]">
        <span className="inline-block h-2 w-2 flex-shrink-0 rounded-full bg-red-500" />
        <span className="font-semibold text-red-700">API unreachable:</span>
        <span className="text-red-500">
          backend at{" "}
          {process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000"} did
          not respond
        </span>
      </div>
    );
  }

  if (!status) return null;

  const services: Array<{ label: string; s: ServiceStatus; detail: string }> = [
    {
      label: "LLM",
      s: status.llm.status,
      detail: `${status.llm_provider === "auto" ? "auto" : status.llm_provider} · ${status.llm_model}`,
    },
    {
      label: "Satellite (GEE)",
      s: status.gee.status,
      detail: status.gee.detail,
    },
    {
      label: "Climate",
      s: status.climate.status,
      detail: status.climate.detail,
    },
    {
      label: "Terrain",
      s: status.terrain.status,
      detail: status.terrain.detail,
    },
  ];

  const hasIssue = services.some((x) => x.s === "error" || x.s === "warn");
  const allOk = services.every((x) => x.s === "ok");

  return (
    <div
      className={`flex items-center gap-6 border-b px-6 py-2 text-[11px] ${
        hasIssue
          ? "border-amber-200 bg-amber-50"
          : "border-slate-100 bg-slate-50"
      }`}
    >
      {/* Overall pill */}
      <span
        className={`flex items-center gap-1.5 font-semibold ${
          allOk
            ? "text-emerald-700"
            : hasIssue
              ? "text-amber-700"
              : "text-slate-500"
        }`}
      >
        {statusDot(allOk ? "ok" : hasIssue ? "warn" : "unknown")}
        {allOk ? "All systems operational" : "Degraded services"}
      </span>

      <span className="h-3 w-px bg-slate-200" />

      {/* Per-service chips */}
      {services.map(({ label, s, detail }) => (
        <span key={label} className="flex items-center gap-1.5" title={detail}>
          {statusDot(s)}
          <span className={`font-medium ${statusText(s)}`}>{label}</span>
          <span className="text-slate-400">
            {s === "ok" ? "OK" : s === "disabled" ? "off" : s}
          </span>
        </span>
      ))}

      {/* Mode + last checked */}
      <span className="ml-auto flex items-center gap-3 text-slate-400">
        <span>
          data&nbsp;
          <span
            className={`font-semibold ${
              status.live_data_mode === "on"
                ? "text-emerald-600"
                : status.live_data_mode === "auto"
                  ? "text-sky-600"
                  : "text-slate-500"
            }`}
          >
            {status.live_data_mode}
          </span>
        </span>
        <span>checked {ts(status.checked_at)}</span>
      </span>
    </div>
  );
}

// ─── Topbar ────────────────────────────────────────────────────────────────

function Topbar({
  view,
  regionName,
  analysisJob,
  onExport,
  analysis,
}: {
  view: View;
  regionName: string;
  analysisJob: JobStatus | null;
  onExport: () => void;
  analysis: AnalysisResultEnvelope["result"] | null;
}) {
  const VIEW_LABELS: Record<View, string> = {
    overview: "Overview",
    map: "Map & Region",
    analysis: "Analysis",
    history: "History",
    backtest: "Backtest",
    agent: "AI Agent",
    inspector: "Data Inspector",
    docs: "Documentation",
    setup: "Setup Guide",
    keys: "API Keys & Credentials",
    glossary: "Vineyard Glossary",
  };

  const statusColor = !analysisJob
    ? "text-slate-400"
    : analysisJob.status === "completed"
      ? "text-emerald-600"
      : analysisJob.status === "running"
        ? "text-amber-600"
        : analysisJob.status === "failed"
          ? "text-red-600"
          : "text-slate-500";

  return (
    <header className="topbar">
      <div className="flex-1">
        <p className="topbar-title">{VIEW_LABELS[view]}</p>
        <p className="topbar-sub">{regionName}</p>
      </div>

      {analysisJob && (
        <span className={`text-xs font-semibold ${statusColor}`}>
          {analysisJob.status === "running"
            ? `⟳ Running ${pct(analysisJob.progress)}`
            : `● ${analysisJob.status}`}
        </span>
      )}

      {analysis && (
        <button className="btn-secondary btn-sm" onClick={onExport}>
          ↓ Export JSON
        </button>
      )}
    </header>
  );
}

// ─── Overview View ────────────────────────────────────────────────────────────

// ─── Vine Health Line Chart (SVG) ─────────────────────────────────────────────

function VineHealthChart({ data }: { data: TimelineSnapshot[] }) {
  if (!data.length) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-400">
        No live satellite data available for this season.
      </div>
    );
  }

  const W = 360;
  const H = 140;
  const pad = { top: 16, right: 16, bottom: 28, left: 38 };
  const cw = W - pad.left - pad.right;
  const ch = H - pad.top - pad.bottom;

  const yMin = 0;
  const yMax = Math.max(0.8, ...data.map((d) => d.ndvi)) * 1.1;
  const x = (i: number) => pad.left + (i / (data.length - 1 || 1)) * cw;
  const y = (v: number) => pad.top + ch - ((v - yMin) / (yMax - yMin)) * ch;

  const line = data
    .map(
      (d, i) =>
        `${i === 0 ? "M" : "L"} ${x(i).toFixed(1)} ${y(d.ndvi).toFixed(1)}`,
    )
    .join(" ");
  const healthyBandTop = y(0.6);
  const healthyBandBottom = y(0.35);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      <rect
        x={pad.left}
        y={healthyBandTop}
        width={cw}
        height={healthyBandBottom - healthyBandTop}
        fill="#3a6647"
        opacity={0.08}
        rx={3}
      />
      <text
        x={pad.left + 3}
        y={healthyBandTop + 10}
        fontSize={7}
        fill="#3a6647"
        opacity={0.5}
      >
        Healthy range
      </text>

      {[0, 0.2, 0.4, 0.6, 0.8]
        .filter((v) => v <= yMax)
        .map((v) => (
          <g key={v}>
            <line
              x1={pad.left}
              y1={y(v)}
              x2={W - pad.right}
              y2={y(v)}
              stroke="#e2e8f0"
              strokeWidth={0.5}
            />
            <text
              x={pad.left - 4}
              y={y(v) + 3}
              textAnchor="end"
              fontSize={8}
              fill="#94a3b8"
            >
              {v.toFixed(1)}
            </text>
          </g>
        ))}

      <path
        d={line}
        fill="none"
        stroke="#3a6647"
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {data.map((d, i) => (
        <circle
          key={d.month}
          cx={x(i)}
          cy={y(d.ndvi)}
          r={3.5}
          fill="#3a6647"
          stroke="white"
          strokeWidth={1.5}
        />
      ))}

      {data.map((d, i) => (
        <text
          key={d.month}
          x={x(i)}
          y={H - 4}
          textAnchor="middle"
          fontSize={8}
          fill="#64748b"
        >
          {new Date(d.month + "-01").toLocaleString("default", {
            month: "short",
          })}
        </text>
      ))}
    </svg>
  );
}

// ─── Traffic Light Dot ────────────────────────────────────────────────────────

function TrafficDot({
  color,
}: {
  color: "green" | "amber" | "red" | "neutral";
}) {
  const cls =
    color === "green"
      ? "bg-emerald-500"
      : color === "amber"
        ? "bg-amber-500"
        : color === "red"
          ? "bg-red-500"
          : "bg-slate-400";
  return <span className={`inline-block h-3 w-3 rounded-full ${cls}`} />;
}

// ─── Overview View (Owner Cockpit) ───────────────────────────────────────────

function OverviewView({
  analysis,
  timeline,
  regions,
}: {
  analysis: AnalysisResultEnvelope["result"] | null;
  timeline: TimelineSnapshot[];
  regions: Region[];
}) {
  const [showTechnical, setShowTechnical] = useState(false);
  const [showZones, setShowZones] = useState(false);

  if (!analysis) {
    return (
      <div className="section-empty mt-12">
        <div className="section-empty-icon">⬡</div>
        <p className="section-empty-text">
          Run an analysis to see your vineyard overview.
        </p>
        <p className="mt-2 text-sm text-slate-400">
          Go to Analysis in the sidebar, pick a region and click Run Analysis.
        </p>
      </div>
    );
  }

  const harvest = harvestTiming(analysis.indicators.ripening_pace_shift);
  const diseaseColor = trafficLight(analysis.indicators.disease_pressure_proxy);
  const diseaseLabel = translateIndicator(
    "disease_pressure_proxy",
    analysis.indicators.disease_pressure_proxy,
  );
  const styleLabel = translateIndicator(
    "style_drift_direction",
    analysis.indicators.style_drift_direction,
  );
  const vineHealth = Math.round(
    Math.min(1, analysis.features.satellite.ndvi_mean / 0.7) * 100,
  );
  const vineHealthColor =
    vineHealth >= 70 ? "green" : vineHealth >= 45 ? "amber" : "red";

  const indicators = Object.entries(analysis.indicators) as [string, string][];

  return (
    <div className="space-y-6">
      {/* Where the numbers came from, stated before the numbers themselves */}
      {analysis.data_sources && (
        <DataProvenanceBanner sources={analysis.data_sources} />
      )}

      {/* Season summary: large narrative */}
      <div className="card">
        <div className="card-body">
          <p className="text-lg leading-relaxed text-slate-800">
            {analysis.forecast_profile.summary}
          </p>
          <div className="mt-3 flex items-center gap-3">
            <ConfidenceArc
              value={analysis.confidence.value}
              band={analysis.confidence.band}
            />
            <div>
              <p className="text-xs font-semibold text-slate-500">
                Confidence: {analysis.confidence.band.toUpperCase()}
              </p>
              <p className="text-xs text-slate-400">
                {analysis.confidence.rationale}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 4 KPI tiles */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="metric-card">
          <p className="metric-label">Harvest Timing</p>
          <p className="metric-value text-2xl">{harvest.icon}</p>
          <p className="mt-1 text-sm font-semibold text-slate-700">
            {harvest.label}
          </p>
          <p className="text-xs text-slate-400">{harvest.detail}</p>
        </div>
        <div className="metric-card">
          <p className="metric-label">Disease Risk</p>
          <div className="mt-1 flex items-center gap-2">
            <TrafficDot color={diseaseColor} />
            <span className="text-sm font-semibold text-slate-700">
              {analysis.indicators.disease_pressure_proxy === "high"
                ? "High"
                : analysis.indicators.disease_pressure_proxy === "moderate"
                  ? "Moderate"
                  : "Low"}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">{diseaseLabel}</p>
        </div>
        <div className="metric-card">
          <p className="metric-label">Wine Style</p>
          <p className="mt-1 text-sm font-semibold text-slate-700">
            {analysis.indicators.style_drift_direction === "riper"
              ? "Riper"
              : analysis.indicators.style_drift_direction === "leaner"
                ? "Leaner"
                : "Balanced"}
          </p>
          <p className="mt-1 text-xs text-slate-400">{styleLabel}</p>
        </div>
        <div className="metric-card">
          <p className="metric-label">Vine Health</p>
          <p className="metric-value">{vineHealth}%</p>
          <ProgressBar value={vineHealth / 100} color={vineHealthColor} />
          <p className="mt-1 text-xs text-slate-400">
            Based on canopy greenness
          </p>
        </div>
      </div>

      {/* Vine health chart + What to do now */}
      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <div className="card">
          <div className="card-header">
            <p className="card-title">Vine Health Over the Season</p>
            <span className="text-[10px] text-slate-400">
              NDVI: canopy greenness index
            </span>
          </div>
          <div className="card-body" style={{ minHeight: 160 }}>
            <VineHealthChart data={timeline} />
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <p className="card-title">What To Do Now</p>
          </div>
          <div className="card-body space-y-2">
            {analysis.forecast_profile.management_considerations.length > 0 ? (
              analysis.forecast_profile.management_considerations.map(
                (action) => (
                  <div
                    key={action}
                    className="flex gap-2 rounded-lg border border-slate-100 p-2.5 text-sm text-slate-700"
                  >
                    <span className="mt-0.5 flex-shrink-0 text-[#d4a017]">
                      &#9654;
                    </span>
                    {action}
                  </div>
                ),
              )
            ) : (
              <p className="text-sm text-slate-400">
                No specific actions recommended at this time.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Key drivers */}
      {analysis.forecast_profile.key_drivers.length > 0 && (
        <div className="card">
          <div className="card-header">
            <p className="card-title">Key Drivers This Season</p>
          </div>
          <div className="card-body">
            <ul className="space-y-1.5">
              {analysis.forecast_profile.key_drivers.map((d) => (
                <li key={d} className="flex gap-2 text-sm text-slate-700">
                  <span className="mt-0.5 text-[#3a6647]">&#9656;</span> {d}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Collapsible zones */}
      {analysis.vineyard_zones && analysis.vineyard_zones.length > 0 && (
        <div className="card">
          <button
            className="card-header w-full cursor-pointer select-none"
            onClick={() => setShowZones(!showZones)}
          >
            <p className="card-title">Vineyard Zones</p>
            <span className="text-xs text-slate-400">
              {analysis.vineyard_zones.length} zones {showZones ? "▲" : "▼"}
            </span>
          </button>
          {showZones && (
            <div className="card-body space-y-2">
              {analysis.vineyard_zones.map((z) => {
                const zoneColor =
                  z.classification === "likely_vineyard"
                    ? "green"
                    : z.classification === "uncertain"
                      ? "amber"
                      : "red";
                const zoneLabel =
                  z.classification === "likely_vineyard"
                    ? "Healthy"
                    : z.classification === "uncertain"
                      ? "Needs attention"
                      : "Possible stress";
                return (
                  <div
                    key={z.id}
                    className="flex items-center gap-3 rounded-lg border border-slate-100 p-2.5"
                  >
                    <TrafficDot color={zoneColor} />
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-700">
                          {z.id}
                        </span>
                        <span className="text-xs text-slate-400">
                          {zoneLabel}
                        </span>
                        <span className="ml-auto text-xs text-slate-400">
                          {z.source === "llm" ? "AI" : "Rules"}
                        </span>
                      </div>
                      <ProgressBar
                        value={z.vineyard_likelihood}
                        color={zoneColor}
                      />
                    </div>
                    <span className="text-sm font-bold text-slate-700">
                      {pct(z.vineyard_likelihood)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Caveats */}
      {analysis.caveats.length > 0 && (
        <div className="card">
          <div className="card-header">
            <p className="card-title">Things to Keep in Mind</p>
            <span className="badge badge-neutral">
              {analysis.caveats.length}
            </span>
          </div>
          <div className="card-body">
            <ul className="space-y-1.5">
              {analysis.caveats.map((c) => (
                <li key={c} className="flex gap-2 text-sm text-slate-600">
                  <span className="mt-0.5 flex-shrink-0 text-amber-500">
                    &#9888;
                  </span>{" "}
                  {c}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Collapsible technical details */}
      <div className="card">
        <button
          className="card-header w-full cursor-pointer select-none"
          onClick={() => setShowTechnical(!showTechnical)}
        >
          <p className="card-title">Technical Details</p>
          <span className="text-xs text-slate-400">
            {showTechnical ? "Hide ▲" : "Show ▼"}
          </span>
        </button>
        {showTechnical && (
          <div className="card-body space-y-5">
            {/* Indicators with plain translations */}
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Indicators
              </p>
              {indicators.map(([key, value]) => (
                <div
                  key={key}
                  className="flex items-center justify-between border-b border-slate-50 py-1.5 last:border-0"
                >
                  <span className="text-sm text-slate-600">
                    {INDICATOR_LABELS[key] ?? key}
                  </span>
                  <div className="flex items-center gap-2">
                    <TrafficDot color={trafficLight(value)} />
                    <span className="text-xs text-slate-500">
                      {translateIndicator(key, value)}
                    </span>
                    {riskBadge(value)}
                  </div>
                </div>
              ))}
            </div>

            {/* Satellite signals */}
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Satellite
              </p>
              <DataRow
                label="NDVI (canopy vigor)"
                value={fmt(analysis.features.satellite.ndvi_mean, 3)}
              />
              <DataRow
                label="NDRE (stress sensitivity)"
                value={fmt(analysis.features.satellite.ndre_mean, 3)}
              />
              <DataRow
                label="NDMI (moisture)"
                value={fmt(analysis.features.satellite.ndmi_mean, 3)}
              />
              <DataRow
                label="Radar VV"
                value={`${fmt(analysis.features.satellite.radar_backscatter_vv, 1)} dB`}
              />
            </div>

            {/* Climate */}
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Climate
              </p>
              <DataRow
                label="Season Heat (GDD)"
                value={`${fmt(analysis.features.climate.gdd, 0)} °C·days`}
              />
              <DataRow
                label="Avg Temperature"
                value={`${fmt(analysis.features.climate.avg_temp_c, 1)} °C`}
              />
              <DataRow
                label="Min Temperature"
                value={`${fmt(analysis.features.climate.min_temp_c, 1)} °C`}
              />
              <DataRow
                label="Diurnal Range"
                value={`${fmt(analysis.features.climate.diurnal_temp_range_c, 1)} °C`}
              />
              <DataRow
                label="Rainfall"
                value={`${fmt(analysis.features.climate.precipitation_mm, 0)} mm`}
              />
              <DataRow
                label="Rainy Days"
                value={analysis.features.climate.rainy_days}
              />
              <DataRow
                label="Hot Days (>35°C)"
                value={analysis.features.climate.heat_stress_days}
              />
              <DataRow
                label="Wet Spell (consec. humid)"
                value={analysis.features.climate.consec_humid_days}
              />
            </div>

            {/* Terrain */}
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Terrain
              </p>
              <DataRow
                label="Elevation"
                value={`${fmt(analysis.features.terrain.elevation_mean_m, 0)} m`}
              />
              <DataRow
                label="Slope"
                value={`${fmt(analysis.features.terrain.slope_mean_deg, 1)}°`}
              />
              <DataRow
                label="Aspect (southness)"
                value={fmt(analysis.features.terrain.aspect_southness, 2)}
              />
            </div>

            {/* Data sources */}
            {analysis.data_sources && (
              <div>
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Data Sources
                </p>
                {SOURCE_KEYS.map((key) => {
                  const s = analysis.data_sources![key];
                  return (
                    <div key={key}>
                      <DataRow
                        label={SOURCE_LABELS[key]}
                        value={
                          <>
                            {modePill(s.mode)}{" "}
                            <span className="ml-1 text-xs text-slate-400">
                              {s.provider}
                            </span>
                          </>
                        }
                      />
                      <p className="-mt-1 pb-1 text-[11px] leading-snug text-slate-400">
                        {s.details}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Confidence & quality */}
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Quality
              </p>
              <DataRow
                label="Confidence"
                value={
                  <>
                    {pct(analysis.confidence.value)}{" "}
                    {confBadge(analysis.confidence.band)}
                  </>
                }
              />
              <DataRow
                label="Data Quality"
                value={pct(analysis.data_quality.score)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Portfolio summary */}
      {regions.length > 1 && (
        <div className="card">
          <div className="card-header">
            <p className="card-title">Your Regions</p>
            <span className="text-[10px] text-slate-400">
              {regions.length} saved
            </span>
          </div>
          <div className="card-body">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {regions.map((r) => (
                <div
                  key={r.id}
                  className="rounded-lg border border-slate-100 p-3"
                >
                  <p className="text-sm font-semibold text-slate-800">
                    {r.name}
                  </p>
                  {r.metadata.cultivar && (
                    <p className="text-xs text-slate-500">
                      {r.metadata.cultivar}
                    </p>
                  )}
                  <p className="mt-1 text-[10px] text-slate-400">
                    {ts(r.created_at)}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Disclaimer */}
      <p className="text-center text-[10px] text-slate-400">
        {analysis.advisory_disclaimer}
      </p>
    </div>
  );
}

// ─── Map View ─────────────────────────────────────────────────────────────────

/** Generate YYYY-MM-DD strings for the 1st of each month, last 13 months → today */
function timelineMonths(): { label: string; date: string }[] {
  const months: { label: string; date: string }[] = [];
  const now = new Date();
  for (let i = 12; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({
      label: d.toLocaleString("default", { month: "short", year: "2-digit" }),
      date: d.toISOString().slice(0, 10),
    });
  }
  return months;
}

function MapView({
  regions,
  polygon,
  selectedRegionId,
  selectedPresetId,
  inferredZones,
  mapStyle,
  name,
  cultivar,
  irrigation,
  notes,
  setName,
  setCultivar,
  setIrrigation,
  setNotes,
  setMapStyle,
  onPresetPick,
  onPolygonChange,
  onSaveRegion,
  error,
}: {
  regions: Region[];
  polygon: LonLat[];
  selectedRegionId: string | null;
  selectedPresetId: string;
  inferredZones: AnalysisResultEnvelope["result"]["vineyard_zones"];
  mapStyle: "satellite" | "light";
  name: string;
  cultivar: string;
  irrigation: string;
  notes: string;
  setName: (v: string) => void;
  setCultivar: (v: string) => void;
  setIrrigation: (v: string) => void;
  setNotes: (v: string) => void;
  setMapStyle: (v: "satellite" | "light") => void;
  onPresetPick: (id: string) => void;
  onPolygonChange: (p: LonLat[]) => void;
  onSaveRegion: () => void;
  error: string | null;
}) {
  const [timelineEnabled, setTimelineEnabled] = useState(false);
  const [timelineIdx, setTimelineIdx] = useState(0);
  const [timelineMode, setTimelineMode] = useState<
    "true-colour" | "vegetation"
  >("true-colour");
  const months = useMemo(timelineMonths, []);
  const timelineDate = timelineEnabled
    ? (months[timelineIdx]?.date ?? null)
    : null;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      {/* Map */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <label className="field-label">Preset region</label>
            <select
              className="field-input w-52"
              value={selectedPresetId}
              onChange={(e) => onPresetPick(e.target.value)}
            >
              {PRESET_REGIONS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.country})
                </option>
              ))}
            </select>
          </div>
          <div className="tab-bar">
            <button
              className={`tab ${mapStyle === "satellite" ? "tab-active" : "tab-inactive"}`}
              onClick={() => setMapStyle("satellite")}
            >
              Satellite
            </button>
            <button
              className={`tab ${mapStyle === "light" ? "tab-active" : "tab-inactive"}`}
              onClick={() => setMapStyle("light")}
            >
              Streets
            </button>
          </div>
        </div>

        <VineyardMap
          regions={regions}
          selectedRegionId={selectedRegionId}
          activePolygon={polygon}
          inferredZones={inferredZones ?? []}
          mapStyle={mapStyle}
          presetRegions={PRESET_REGIONS}
          selectedPresetId={selectedPresetId}
          onPresetPick={onPresetPick}
          onPolygonChange={onPolygonChange}
          timelineDate={timelineDate}
          timelineMode={timelineMode}
        />

        {/* Satellite timeline controls */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setTimelineEnabled((v) => !v)}
                className={`relative inline-flex h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${timelineEnabled ? "bg-[#3a6647]" : "bg-slate-200"}`}
              >
                <span
                  className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow ring-0 transition-transform ${timelineEnabled ? "translate-x-4" : "translate-x-0"}`}
                />
              </button>
              <span className="text-xs font-semibold text-slate-700">
                Satellite Timeline
              </span>
              <span className="text-[10px] text-slate-400">
                NASA MODIS · last 12 months
              </span>
            </div>
            {timelineEnabled && (
              <div className="tab-bar">
                <button
                  className={`tab ${timelineMode === "true-colour" ? "tab-active" : "tab-inactive"}`}
                  onClick={() => setTimelineMode("true-colour")}
                >
                  True colour
                </button>
                <button
                  className={`tab ${timelineMode === "vegetation" ? "tab-active" : "tab-inactive"}`}
                  onClick={() => setTimelineMode("vegetation")}
                >
                  Vegetation
                </button>
              </div>
            )}
          </div>

          {timelineEnabled && (
            <div className="space-y-1">
              <input
                type="range"
                min={0}
                max={months.length - 1}
                value={timelineIdx}
                onChange={(e) => setTimelineIdx(Number(e.target.value))}
                className="w-full accent-[#3a6647]"
              />
              <div className="flex justify-between text-[10px] text-slate-400">
                {months.map((m, i) => (
                  <span
                    key={m.date}
                    className={
                      i === timelineIdx ? "font-bold text-[#3a6647]" : ""
                    }
                  >
                    {m.label}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <p className="text-xs text-slate-400">
          Click a preset polygon on the map or use the draw tool (top-left) to
          define a custom region.
        </p>
      </div>

      {/* Region form */}
      <div className="card">
        <div className="card-header">
          <p className="card-title">Region Setup</p>
        </div>
        <div className="card-body space-y-3">
          <div>
            <label className="field-label">Name *</label>
            <input
              className="field-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="field-label">Cultivar</label>
              <input
                className="field-input"
                placeholder="e.g. Assyrtiko"
                value={cultivar}
                onChange={(e) => setCultivar(e.target.value)}
              />
            </div>
            <div>
              <label className="field-label">Irrigation</label>
              <input
                className="field-input"
                placeholder="drip / none"
                value={irrigation}
                onChange={(e) => setIrrigation(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="field-label">Notes</label>
            <textarea
              className="field-input min-h-[70px] resize-none"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {error && <p className="alert-error">{error}</p>}

          <button className="btn-primary w-full" onClick={onSaveRegion}>
            Save Region
          </button>

          <div className="divider" />

          {/* Saved regions */}
          {regions.length > 0 && (
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Saved Regions ({regions.length})
              </p>
              <div className="max-h-48 space-y-1 overflow-y-auto">
                {regions.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center gap-2 rounded-lg border border-slate-100 px-3 py-2 text-sm"
                  >
                    <span className="flex-1 font-medium text-slate-700">
                      {r.name}
                    </span>
                    {r.metadata.cultivar && (
                      <span className="text-xs text-slate-400">
                        {r.metadata.cultivar}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Analysis View ────────────────────────────────────────────────────────────

function AnalysisView({
  regions,
  selectedRegionId,
  setSelectedRegionId,
  setPolygon,
  startDate,
  endDate,
  setStartDate,
  setEndDate,
  analysisJob,
  analysis,
  error,
  onLaunch,
}: {
  regions: Region[];
  selectedRegionId: string | null;
  setSelectedRegionId: (id: string | null) => void;
  setPolygon: (p: LonLat[]) => void;
  startDate: string;
  endDate: string;
  setStartDate: (v: string) => void;
  setEndDate: (v: string) => void;
  analysisJob: JobStatus | null;
  analysis: AnalysisResultEnvelope["result"] | null;
  error: string | null;
  onLaunch: () => void;
}) {
  const isRunning =
    analysisJob && ["queued", "running"].includes(analysisJob.status);

  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      {/* Controls */}
      <div className="card self-start">
        <div className="card-header">
          <p className="card-title">Run Analysis</p>
        </div>
        <div className="card-body space-y-3">
          <div>
            <label className="field-label">Region</label>
            <select
              className="field-input"
              value={selectedRegionId ?? ""}
              onChange={(e) => {
                const id = e.target.value || null;
                setSelectedRegionId(id);
                const r = regions.find((x) => x.id === id);
                if (r) setPolygon(r.polygon);
              }}
            >
              <option value="">Select a region…</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="field-label">Season Start</label>
              <input
                type="date"
                className="field-input"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div>
              <label className="field-label">Season End</label>
              <input
                type="date"
                className="field-input"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>

          {error && <p className="alert-error">{error}</p>}

          <button
            className="btn-accent w-full"
            onClick={onLaunch}
            disabled={!!isRunning}
          >
            {isRunning
              ? `⟳ Running ${pct(analysisJob.progress)}`
              : "▶ Submit Analysis"}
          </button>

          {analysisJob && (
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs space-y-1">
              <DataRow label="Job ID" value={analysisJob.id} />
              <DataRow label="Status" value={analysisJob.status} />
              <DataRow label="Started" value={ts(analysisJob.created_at)} />
              <DataRow label="Updated" value={ts(analysisJob.updated_at)} />
              <ProgressBar
                value={analysisJob.progress}
                color={
                  analysisJob.status === "failed"
                    ? "red"
                    : analysisJob.status === "completed"
                      ? "green"
                      : "amber"
                }
              />
            </div>
          )}
        </div>
      </div>

      {/* Results */}
      <div className="space-y-5">
        {!analysis ? (
          <div className="section-empty">
            <div className="section-empty-icon">◈</div>
            <p className="section-empty-text">
              {isRunning
                ? "Analysis running. Results will appear here when complete."
                : "Submit an analysis to see results."}
            </p>
          </div>
        ) : (
          <>
            {/* Season + area */}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="metric-card">
                <p className="metric-label">Area</p>
                <p className="metric-value">
                  {fmt(analysis.features.area_ha)} ha
                </p>
              </div>
              <div className="metric-card">
                <p className="metric-label">Season</p>
                <p className="metric-value text-base">
                  {analysis.season_window.start_date}
                </p>
                <p className="metric-sub">
                  → {analysis.season_window.end_date}
                </p>
              </div>
              <div className="metric-card">
                <p className="metric-label">GDD</p>
                <p className="metric-value">
                  {fmt(analysis.features.climate.gdd, 0)}
                </p>
                <p className="metric-sub">Cap 26°C</p>
              </div>
              <div className="metric-card">
                <p className="metric-label">Avg Temp</p>
                <p className="metric-value">
                  {fmt(analysis.features.climate.avg_temp_c, 1)}°C
                </p>
                <p className="metric-sub">
                  Min{" "}
                  {fmt((analysis.features.climate as any).min_temp_c ?? 0, 1)}°C
                </p>
              </div>
            </div>

            {/* Indicators */}
            <div className="card">
              <div className="card-header">
                <p className="card-title">Viticultural Indicators</p>
              </div>
              <div className="card-body grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {(
                  [
                    [
                      "Ripening Pace",
                      analysis.indicators.ripening_pace_shift,
                      "Grape maturation speed based on thermal accumulation (GDD) and average temperature, penalised by shadow stress.",
                    ],
                    [
                      "Acidity Pressure",
                      analysis.indicators.acidity_pressure,
                      "Risk of losing natural acidity. Heat degrades malic acid; cool nights (high diurnal range) partially compensate.",
                    ],
                    [
                      "Phenolic Risk",
                      analysis.indicators.phenolic_maturity_risk,
                      "Risk of uneven tannin and colour development. Driven by canopy stress (NDRE), heat stress days and shadow stress.",
                    ],
                    [
                      "Disease Pressure",
                      analysis.indicators.disease_pressure_proxy,
                      "Fungal disease risk driven by consecutive humid days (RH ≥ 70%), total precipitation and canopy moisture (NDMI).",
                    ],
                    [
                      "Style Drift",
                      analysis.indicators.style_drift_direction,
                      "Vintage character shift. Higher GDD and temperature push toward riper, fuller wines; cooler seasons trend leaner.",
                    ],
                  ] as [string, string, string][]
                ).map(([label, val, desc]) => (
                  <div
                    key={label}
                    className="rounded-xl border border-slate-100 bg-slate-50 p-3"
                  >
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {label}
                    </p>
                    <div className="mt-2">{riskBadge(val)}</div>
                    <p className="mt-1.5 text-[10px] leading-snug text-slate-400">
                      {desc}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Climate detail */}
            <div className="card">
              <div className="card-header">
                <p className="card-title">Climate Detail</p>
              </div>
              <div className="card-body grid gap-x-8 gap-y-0.5 sm:grid-cols-2">
                <DataRow
                  label="GDD (26°C cap)"
                  value={`${fmt(analysis.features.climate.gdd, 0)} °C·day`}
                />
                <DataRow
                  label="Avg Temperature"
                  value={`${fmt(analysis.features.climate.avg_temp_c, 1)} °C`}
                />
                <DataRow
                  label="Min Temperature (night)"
                  value={`${fmt((analysis.features.climate as any).min_temp_c ?? 0, 1)} °C`}
                />
                <DataRow
                  label="Diurnal Range"
                  value={`${fmt((analysis.features.climate as any).diurnal_temp_range_c ?? 0, 1)} °C`}
                />
                <DataRow
                  label="Precipitation"
                  value={`${fmt(analysis.features.climate.precipitation_mm, 0)} mm`}
                />
                <DataRow
                  label="Rainy Days"
                  value={(analysis.features.climate as any).rainy_days ?? "n/a"}
                />
                <DataRow
                  label="Heat Stress Days"
                  value={analysis.features.climate.heat_stress_days}
                />
                <DataRow
                  label="Consec. Humid Days"
                  value={
                    (analysis.features.climate as any).consec_humid_days ?? "n/a"
                  }
                />
                <DataRow
                  label="Humidity Index"
                  value={fmt(analysis.features.climate.humidity_index, 3)}
                />
              </div>
            </div>

            {/* Satellite detail */}
            <div className="card">
              <div className="card-header">
                <p className="card-title">Satellite Signals</p>
              </div>
              <div className="card-body grid gap-x-8 gap-y-0.5 sm:grid-cols-2">
                <DataRow
                  label="NDVI (canopy vigor)"
                  value={fmt(analysis.features.satellite.ndvi_mean, 3)}
                />
                <DataRow
                  label="NDRE (red-edge stress)"
                  value={fmt(
                    (analysis.features.satellite as any).ndre_mean ?? 0,
                    3,
                  )}
                />
                <DataRow
                  label="NDMI (moisture)"
                  value={fmt(analysis.features.satellite.ndmi_mean, 3)}
                />
                <DataRow
                  label="Brightness"
                  value={fmt(analysis.features.satellite.brightness_mean, 3)}
                />
                <DataRow
                  label="Radar VV"
                  value={`${fmt(analysis.features.satellite.radar_backscatter_vv, 1)} dB`}
                />
                <DataRow
                  label="Dark Pixel Ratio"
                  value={pct(analysis.features.satellite.dark_pixel_ratio)}
                />
                <DataRow
                  label="Shadow Stress"
                  value={pct(analysis.features.shadow_stress)}
                />
              </div>
            </div>

            {/* Data sources */}
            {analysis.data_sources && (
              <div className="card">
                <div className="card-header">
                  <p className="card-title">Data Sources</p>
                </div>
                <div className="card-body space-y-3">
                  {(["satellite", "climate", "terrain"] as const).map((src) => {
                    const s = analysis.data_sources![src];
                    return (
                      <div
                        key={src}
                        className="flex items-start gap-3 rounded-lg border border-slate-100 p-3"
                      >
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                              {src}
                            </span>
                            {modePill(s.mode)}
                          </div>
                          <p className="mt-1 text-xs text-slate-500">
                            {s.details}
                          </p>
                        </div>
                        <span className="text-[10px] text-slate-400">
                          {s.provider}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <p className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs text-slate-500">
              {analysis.advisory_disclaimer}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

// ─── History View ────────────────────────────────────────────────────────────

function HistoryView({ onLoad }: { onLoad: (jobId: string) => void }) {
  const [jobs, setJobs] = useState<AnalysisJobSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    listAnalysisJobs()
      .then(setJobs)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const statusIcon = (s: string) =>
    s === "completed"
      ? "✓"
      : s === "failed"
        ? "✗"
        : s === "running"
          ? "⟳"
          : "·";
  const statusColor = (s: string) =>
    s === "completed"
      ? "text-emerald-600"
      : s === "failed"
        ? "text-red-500"
        : s === "running"
          ? "text-amber-500"
          : "text-slate-400";

  return (
    <div className="card">
      <div className="card-header">
        <p className="card-title">Analysis History</p>
      </div>
      <div className="card-body">
        {loading ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : jobs.length === 0 ? (
          <p className="text-sm text-slate-400">
            No analyses yet. Run one from the Analysis tab.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-left text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <th className="pb-2 pr-3">Status</th>
                  <th className="pb-2 pr-3">Region</th>
                  <th className="pb-2 pr-3">Season</th>
                  <th className="pb-2 pr-3">Created</th>
                  <th className="pb-2"></th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr
                    key={job.id}
                    className="border-b border-slate-50 hover:bg-slate-50"
                  >
                    <td
                      className={`py-2 pr-3 font-semibold ${statusColor(job.status)}`}
                    >
                      {statusIcon(job.status)} {job.status}
                    </td>
                    <td className="py-2 pr-3 text-slate-700">
                      {job.region_name ?? job.region_id}
                    </td>
                    <td className="py-2 pr-3 text-slate-500">
                      {job.start_date} → {job.end_date}
                    </td>
                    <td className="py-2 pr-3 text-slate-400">
                      {new Date(job.created_at).toLocaleDateString()}
                    </td>
                    <td className="py-2">
                      {job.status === "completed" && (
                        <button
                          className="rounded-lg bg-[#3a6647] px-3 py-1 text-[10px] font-semibold text-white hover:bg-[#2e5239]"
                          onClick={() => onLoad(job.id)}
                        >
                          Load
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Backtest View ────────────────────────────────────────────────────────────

function BacktestView({
  regions,
  selectedRegionId,
  setSelectedRegionId,
  setPolygon,
  baselineSeason,
  setBaselineSeason,
  backtestJob,
  backtest,
  error,
  onLaunch,
}: {
  regions: Region[];
  selectedRegionId: string | null;
  setSelectedRegionId: (id: string | null) => void;
  setPolygon: (p: LonLat[]) => void;
  baselineSeason: number;
  setBaselineSeason: (v: number) => void;
  backtestJob: BacktestJobStatus | null;
  backtest: BacktestResultEnvelope["result"] | null;
  error: string | null;
  onLaunch: () => void;
}) {
  const isRunning =
    backtestJob && ["queued", "running"].includes(backtestJob.status);

  return (
    <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
      {/* Controls */}
      <div className="card self-start">
        <div className="card-header">
          <p className="card-title">Run Backtest</p>
        </div>
        <div className="card-body space-y-3">
          <div>
            <label className="field-label">Region</label>
            <select
              className="field-input"
              value={selectedRegionId ?? ""}
              onChange={(e) => {
                const id = e.target.value || null;
                setSelectedRegionId(id);
                const r = regions.find((x) => x.id === id);
                if (r) setPolygon(r.polygon);
              }}
            >
              <option value="">Select…</option>
              {regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label">Baseline Season</label>
            <input
              type="number"
              className="field-input"
              value={baselineSeason}
              onChange={(e) => setBaselineSeason(Number(e.target.value))}
            />
          </div>
          {error && <p className="alert-error">{error}</p>}
          <button
            className="btn-secondary w-full"
            onClick={onLaunch}
            disabled={!!isRunning}
          >
            {isRunning
              ? `⟳ Running ${pct(backtestJob.progress)}`
              : "▶ Run Backtest"}
          </button>
          {backtestJob && (
            <div className="text-xs space-y-1">
              <DataRow label="Status" value={backtestJob.status} />
              <ProgressBar
                value={backtestJob.progress}
                color={backtestJob.status === "failed" ? "red" : "green"}
              />
            </div>
          )}
        </div>
      </div>

      {/* Results */}
      <div className="space-y-5">
        {!backtest ? (
          <div className="section-empty">
            <div className="section-empty-icon">◷</div>
            <p className="section-empty-text">
              Run a backtest to compare historical seasons side-by-side.
            </p>
          </div>
        ) : (
          <>
            <div className="card">
              <div className="card-header">
                <p className="card-title">Season Confidence Trajectory</p>
                <span className="text-[10px] text-slate-400">
                  Baseline {backtest.baseline_season}
                </span>
              </div>
              <div className="card-body flex items-end gap-8">
                <BacktestBars seasons={backtest.seasons} />
                <div className="flex-1 space-y-2">
                  {backtest.seasons.map((s) => (
                    <div
                      key={s.year}
                      className="rounded-lg border border-slate-100 p-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-slate-700">
                          {s.year}
                        </span>
                        <div className="flex items-center gap-2">
                          {riskBadge(s.indicators.style_drift_direction)}
                          <span className="text-sm font-semibold text-slate-700">
                            {pct(s.confidence_value)}
                          </span>
                        </div>
                      </div>
                      <ProgressBar
                        value={s.confidence_value}
                        color={
                          s.confidence_value >= 0.75
                            ? "green"
                            : s.confidence_value >= 0.5
                              ? "amber"
                              : "red"
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <p className="card-title">Trend Summary</p>
              </div>
              <div className="card-body">
                <p className="text-sm text-slate-700">
                  {backtest.trend_summary}
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ─── Agent View ────────────────────────────────────────────────────────────────

function AgentView({
  analysisResult,
  agentMessages,
  agentInput,
  agentBusy,
  setAgentInput,
  onSend,
}: {
  analysisResult: AnalysisResultEnvelope | null;
  agentMessages: AgentMessage[];
  agentInput: string;
  agentBusy: boolean;
  setAgentInput: (v: string) => void;
  onSend: (override?: string) => void;
}) {
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [agentMessages]);

  if (!analysisResult) {
    return (
      <div className="section-empty mt-12">
        <div className="section-empty-icon">◉</div>
        <p className="section-empty-text">
          Complete an analysis first to enable the AI Agent.
        </p>
      </div>
    );
  }

  const PROMPTS = [
    "Which zones show highest vineyard likelihood and why?",
    "What is the primary disease risk driver this season?",
    "How should I adjust irrigation given these indicators?",
    "Explain the confidence level and what limits it.",
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="card">
        <div className="card-header">
          <p className="card-title">AI Agent: Grounded to Current Analysis</p>
          <span className="text-[10px] text-slate-400">
            {analysisResult.job.id}
          </span>
        </div>
        <div className="card-body space-y-4">
          {/* Prompt chips */}
          <div className="flex flex-wrap gap-2">
            {PROMPTS.map((p) => (
              <button
                key={p}
                className="btn-ghost btn-sm rounded-full border border-slate-200"
                onClick={() => onSend(p)}
                disabled={agentBusy}
              >
                {p}
              </button>
            ))}
          </div>

          {/* Chat messages */}
          <div className="chat-scroll">
            {agentMessages.map((msg, i) => (
              <div
                key={i}
                className={
                  msg.role === "user"
                    ? "flex justify-end"
                    : "flex justify-start"
                }
              >
                <div
                  className={
                    msg.role === "user"
                      ? "chat-bubble-user"
                      : "chat-bubble-agent"
                  }
                >
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                  {msg.meta && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      <span className="chat-meta-pill">
                        conf: {msg.meta.confidence}
                      </span>
                      <span className="chat-meta-pill">
                        via {msg.meta.provider}
                      </span>
                      {msg.meta.data_points_used.slice(0, 3).map((d) => (
                        <span key={d} className="chat-meta-pill">
                          {d}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {agentBusy && (
              <div className="flex justify-start">
                <div className="chat-bubble-agent text-slate-400">
                  Thinking…
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Input */}
          <div className="flex gap-2">
            <input
              className="field-input"
              placeholder="Ask about zones, caveats, climate metrics, confidence…"
              value={agentInput}
              onChange={(e) => setAgentInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  onSend();
                }
              }}
              disabled={agentBusy}
            />
            <button
              className="btn-primary flex-shrink-0"
              onClick={() => onSend()}
              disabled={agentBusy || !agentInput.trim()}
            >
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Inspector View ───────────────────────────────────────────────────────────

function InspectorView({
  analysis,
}: {
  analysis: AnalysisResultEnvelope["result"] | null;
}) {
  if (!analysis) {
    return (
      <div className="section-empty mt-12">
        <div className="section-empty-icon">◫</div>
        <p className="section-empty-text">
          Run an analysis to inspect the raw data payload.
        </p>
      </div>
    );
  }

  const payload = JSON.stringify(
    {
      season_window: analysis.season_window,
      indicators: analysis.indicators,
      features: analysis.features,
      data_sources: analysis.data_sources,
      vineyard_zones: analysis.vineyard_zones,
    },
    null,
    2,
  );

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="metric-card">
          <p className="metric-label">Generated</p>
          <p className="text-sm font-semibold text-slate-700">
            {ts(analysis.generated_at)}
          </p>
        </div>
        <div className="metric-card">
          <p className="metric-label">Region</p>
          <p className="text-sm font-semibold text-slate-700">
            {analysis.region_id}
          </p>
        </div>
        <div className="metric-card">
          <p className="metric-label">Centroid</p>
          <p className="text-sm font-semibold text-slate-700">
            {fmt(analysis.features.centroid_lat, 4)}°,{" "}
            {fmt(analysis.features.centroid_lon, 4)}°
          </p>
        </div>
        <div className="metric-card">
          <p className="metric-label">Area</p>
          <p className="text-sm font-semibold text-slate-700">
            {fmt(analysis.features.area_ha)} ha
          </p>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <p className="card-title">LLM Input Payload (JSON)</p>
        </div>
        <div className="p-4">
          <div className="json-viewer">
            <pre className="whitespace-pre-wrap break-words">{payload}</pre>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Docs View ────────────────────────────────────────────────────────────────

function DocSection({
  icon,
  title,
  children,
}: {
  icon: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="card">
      <div className="card-header">
        <p className="card-title flex items-center gap-2">
          <span>{icon}</span>
          {title}
        </p>
      </div>
      <div className="card-body space-y-3 text-sm text-slate-700 leading-relaxed">
        {children}
      </div>
    </div>
  );
}

function DocStep({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[#3a6647] text-[11px] font-bold text-white">
        {n}
      </span>
      <div>
        <p className="font-semibold text-slate-800">{title}</p>
        <p className="text-slate-600">{children}</p>
      </div>
    </div>
  );
}

function DocsView() {
  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-12">
      {/* Hero */}
      <div className="rounded-2xl border border-[#3a6647]/20 bg-gradient-to-br from-[#e8f2ec] to-white p-8">
        <div className="mb-2 text-3xl">🍇</div>
        <h1 className="text-2xl font-bold tracking-tight text-[#1b2f24]">
          Welcome to Ampelysis
        </h1>
        <p className="mt-2 max-w-2xl text-slate-600">
          Ampelysis uses satellite images, weather data and AI to help you
          understand your vineyard better: when to harvest, whether disease is
          likely and how this season compares to past years. No technical
          expertise required.
        </p>
      </div>

      {/* What you can do */}
      <DocSection icon="▶" title="Your First Analysis, Step by Step">
        <DocStep n={1} title="Find your vineyard on the map">
          Click <strong>Map &amp; Region</strong> in the sidebar. You can pick
          one of the preset vineyards (covering major wine regions worldwide),
          or use the draw tool to outline your own vineyard block on the
          satellite map. Give it a name and click <em>Save Region</em>.
        </DocStep>
        <DocStep n={2} title="Set the season dates">
          Go to <strong>Analysis</strong>. Choose your saved region and set the
          time window you want to analyse, typically from the start of the
          growing season (around April) to harvest (around September or
          October).
        </DocStep>
        <DocStep n={3} title="Run the analysis">
          Click <em>Run Analysis</em>. Ampelysis will gather satellite imagery
          and weather data for your vineyard, then calculate health scores and
          generate an AI forecast. This usually takes 30–60 seconds. You can
          watch the progress in the top bar.
        </DocStep>
        <DocStep n={4} title="Read your results">
          Go to <strong>Overview</strong> to see everything at a glance, including your
          harvest timing, disease risk, wine style prediction and a
          plain-English summary written by the AI. The traffic lights
          (green/amber/red) tell you at a glance what needs attention.
        </DocStep>
        <DocStep n={5} title="Ask questions">
          Open <strong>AI Agent</strong> and ask anything about your results in
          plain English. For example:{" "}
          <em>&quot;When should I harvest?&quot;</em> or{" "}
          <em>&quot;Do I need to spray this week?&quot;</em>
        </DocStep>
        <DocStep n={6} title="Revisit past analyses">
          Open <strong>History</strong> to see all your previous analysis runs.
          Click <em>Load</em> on any completed job to restore its full results
          into the Analysis, Overview, Agent and Inspector tabs.
        </DocStep>
      </DocSection>

      {/* What do the results mean */}
      <DocSection icon="◈" title="Understanding Your Dashboard">
        <p className="font-semibold text-slate-800">The four key indicators</p>
        <p className="text-slate-600 mb-3">
          After an analysis, your Overview shows four main readings. Each one
          uses a traffic light (green = good, amber = watch closely, red = take
          action):
        </p>
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
            <p className="font-semibold text-slate-800">Harvest Timing</p>
            <p className="text-slate-600">
              Is your fruit ripening faster or slower than normal? An upward
              arrow means you may need to harvest earlier than usual. A downward
              arrow means ripening is behind schedule. Stable means everything
              is on track.
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
            <p className="font-semibold text-slate-800">Disease Risk</p>
            <p className="text-slate-600">
              Based on how many consecutive humid days your vineyard has
              experienced. This is the biggest driver of fungal disease (like
              downy mildew and botrytis). High risk means you should consider a
              preventive spray.
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
            <p className="font-semibold text-slate-800">Wine Acidity Outlook</p>
            <p className="text-slate-600">
              Hot weather breaks down the natural acids in grapes. If pressure
              is high, your wine may end up flat and lacking freshness. Cool
              nights help preserve acidity, and the system factors that in.
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
            <p className="font-semibold text-slate-800">Wine Style</p>
            <p className="text-slate-600">
              Is this season producing a leaner, more acidic wine, or a fuller,
              riper one? This helps with early blending decisions and
              communicating vintage character to buyers.
            </p>
          </div>
        </div>
      </DocSection>

      {/* Satellite timeline */}
      <DocSection
        icon="◎"
        title="Satellite Timeline: See Your Vineyard Change"
      >
        <p>
          In the <strong>Map &amp; Region</strong> view, turn on the{" "}
          <strong>Satellite Timeline</strong> toggle below the map. This
          overlays NASA satellite imagery from the last 12 months on top of your
          map. Use the slider to scrub through the months and see how your
          vineyard&apos;s vegetation has changed.
        </p>
        <div className="mt-2 space-y-2">
          <div className="flex items-start gap-3">
            <span className="mt-1 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded bg-emerald-100 text-[10px] font-bold text-emerald-700">
              TC
            </span>
            <p className="text-slate-600">
              <strong>True colour</strong> shows the vineyard as your eyes
              would see it from space. Useful for spotting bare patches,
              irrigation differences or harvest progress.
            </p>
          </div>
          <div className="flex items-start gap-3">
            <span className="mt-1 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded bg-red-100 text-[10px] font-bold text-red-700">
              VG
            </span>
            <p className="text-slate-600">
              <strong>Vegetation</strong> is a false-colour view where red/pink
              areas indicate healthy vegetation. Helps you see canopy density
              and stress that is not visible to the naked eye.
            </p>
          </div>
        </div>
      </DocSection>

      {/* Backtest */}
      <DocSection icon="◷" title="Backtest: Compare This Season to Past Years">
        <p>
          The <strong>Backtest</strong> view runs the same analysis for up to 5
          past seasons (e.g. 2020–2024) and shows them side by side. This helps
          you answer:
        </p>
        <ul className="ml-4 list-disc space-y-1 text-slate-600">
          <li>Is this year warmer or cooler than my best recent vintage?</li>
          <li>How does disease risk compare to a year where I had problems?</li>
          <li>
            Is the wine style trending differently from my last 3 harvests?
          </li>
        </ul>
        <p>
          Each bar in the chart represents one season. The colour shows the wine
          style (leaner, balanced or riper) and the height shows data
          confidence.
        </p>
      </DocSection>

      {/* AI Agent */}
      <DocSection icon="◉" title="Ask the AI: Your Vineyard Assistant">
        <p>
          The <strong>AI Agent</strong> reads all the data from your most recent
          analysis and answers questions in plain English. It will tell you
          which data points it used and flag anything it is uncertain about.
        </p>
        <p className="font-semibold text-slate-800 mt-3">Things you can ask:</p>
        <div className="space-y-1.5">
          {[
            "When should I plan the harvest this year?",
            "Is disease risk high enough to justify spraying this week?",
            "How does this season compare to last year?",
            "What should I be doing in the vineyard right now?",
            "Summarise the key risks in three bullet points.",
            "My buyer wants to know the vintage character. What should I tell them?",
          ].map((q) => (
            <div
              key={q}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700"
            >
              {q}
            </div>
          ))}
        </div>
      </DocSection>

      {/* Data trust */}
      <DocSection icon="◧" title="Where Does the Data Come From?">
        <p>
          Ampelysis combines three types of data, all from trusted open-source
          providers:
        </p>
        <div className="mt-2 space-y-3">
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
            <p className="font-semibold text-slate-800">Satellite images</p>
            <p className="text-slate-600">
              From the European Space Agency&apos;s Sentinel satellites,
              accessed through Google Earth Engine. These satellites photograph
              your vineyard every few days and measure how green, moist, and
              stressed your vines are, even things you cannot see from the
              ground.
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
            <p className="font-semibold text-slate-800">Weather data</p>
            <p className="text-slate-600">
              Historical and recent temperature, rainfall and humidity from
              Open-Meteo, a free, high-quality weather data service. This
              drives the harvest timing, disease risk and acidity calculations.
            </p>
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3">
            <p className="font-semibold text-slate-800">Terrain</p>
            <p className="text-slate-600">
              Elevation, slope and sun exposure for your vineyard, from
              NASA&apos;s global elevation model. South-facing slopes get more
              sun, which affects ripening speed and disease pressure.
            </p>
          </div>
        </div>
        <p className="mt-3">
          The status banner at the top of the screen shows whether each data
          source is using real data (<span className="mode-live">LIVE</span>),
          estimated data (<span className="mode-fallback">FALLBACK</span>), or
          demo data (<span className="mode-simulated">SIMULATED</span>). The
          system works in all three modes, and simulated mode is perfect for
          learning the platform.
        </p>
      </DocSection>

      {/* Confidence */}
      <DocSection icon="◉" title="How Reliable Are the Results?">
        <p>
          Every analysis shows a <strong>confidence score</strong> (shown as a
          percentage and a green/amber/red arc on the Overview). This tells you
          how good the underlying data was:
        </p>
        <ul className="ml-4 list-disc space-y-1 text-slate-600">
          <li>
            <strong>High (&gt;75%)</strong> means good satellite coverage, stable
            weather data. Results are reliable.
          </li>
          <li>
            <strong>Medium (45–75%)</strong> means some cloud cover or a small
            vineyard block. Treat results as directional.
          </li>
          <li>
            <strong>Low (&lt;45%)</strong> means significant data gaps. Use results
            as a starting point, not a final answer.
          </li>
        </ul>
        <p className="mt-2">
          Always check the <strong>Caveats</strong> section below the dashboard
          It flags specific issues like &quot;cloudy satellite images&quot; or
          &quot;very small vineyard area&quot; that affected the score.
        </p>
      </DocSection>

      {/* FAQ */}
      <DocSection icon="◧" title="Frequently Asked Questions">
        <div className="space-y-3">
          {[
            {
              q: "Do I need any accounts or API keys to try this?",
              a: "No. Ampelysis works out of the box in demo mode with realistic simulated data. For real satellite data, you need a free Google Earth Engine account. For AI forecasts, you can run a free local model (Ollama) or bring your own OpenAI key.",
            },
            {
              q: "How accurate is the harvest timing prediction?",
              a: "It uses the same Growing Degree Day calculations that viticulturists have relied on for decades, enhanced with satellite vegetation data. It is directional, so always confirm with field sampling (Brix, pH, sensory).",
            },
            {
              q: "Can I use this on my phone?",
              a: "The dashboard is responsive but works best on a tablet or desktop. Drawing polygons on a small screen is tricky, so we recommend using a computer for that step.",
            },
            {
              q: "What does 'Disease Risk: High' actually mean?",
              a: "It means your vineyard has experienced a long stretch of humid weather (7+ days above 70% relative humidity), the conditions where fungal diseases like downy mildew and botrytis thrive. Consider consulting your agronomist about preventive treatment.",
            },
            {
              q: "Why does my confidence score change between runs?",
              a: "It depends on satellite image quality. Cloud cover, shadows and the time of year all affect how much useful data the satellite captured. A winter run will typically score lower than a mid-summer run.",
            },
            {
              q: "Can I analyse a vineyard in any country?",
              a: "Yes. Sentinel satellite data and Open-Meteo weather data are global. The preset regions cover major wine regions across Europe, the Americas, Australia, New Zealand and South Africa, but you can draw a polygon anywhere. Southern Hemisphere vineyards work too. Just adjust your season dates (October to March).",
            },
          ].map(({ q, a }) => (
            <div
              key={q}
              className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3"
            >
              <p className="font-semibold text-slate-800">{q}</p>
              <p className="mt-1 text-slate-600">{a}</p>
            </div>
          ))}
        </div>
      </DocSection>

      {/* Disclaimer */}
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-800">
        <p className="font-semibold">Important note</p>
        <p className="mt-1">
          Ampelysis is a decision-support tool. It helps you see trends and
          spot risks earlier. It does not replace walking your vineyard, tasting
          your grapes or talking to your agronomist. Always ground-truth the
          results with field observations before making spray, harvest, or
          commercial decisions.
        </p>
      </div>
    </div>
  );
}

// ─── Keys View ────────────────────────────────────────────────────────────────

function KeysView() {
  const [openaiKey, setOpenaiKey] = useState(() => {
    try {
      return localStorage.getItem("byok_openai_key") ?? "";
    } catch {
      return "";
    }
  });
  const [ollamaUrl, setOllamaUrl] = useState(() => {
    try {
      return localStorage.getItem("byok_ollama_url") ?? "";
    } catch {
      return "";
    }
  });
  const [ollamaModel, setOllamaModel] = useState(() => {
    try {
      return localStorage.getItem("byok_ollama_model") ?? "";
    } catch {
      return "";
    }
  });
  const [saved, setSaved] = useState(false);

  function handleSave() {
    try {
      if (openaiKey) localStorage.setItem("byok_openai_key", openaiKey);
      else localStorage.removeItem("byok_openai_key");
      if (ollamaUrl) localStorage.setItem("byok_ollama_url", ollamaUrl);
      else localStorage.removeItem("byok_ollama_url");
      if (ollamaModel) localStorage.setItem("byok_ollama_model", ollamaModel);
      else localStorage.removeItem("byok_ollama_model");
    } catch {
      /* localStorage unavailable */
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-12">
      {/* Hero */}
      <div className="rounded-2xl border border-[#1b2f24]/20 bg-gradient-to-br from-[#1b2f24] to-[#2d5238] p-8 text-white">
        <div className="mb-2 text-3xl">🔑</div>
        <h1 className="text-2xl font-bold tracking-tight">
          API Keys &amp; Credentials
        </h1>
        <p className="mt-2 text-white/70">
          Bring your own LLM keys. Keys are stored only in your browser and sent
          over HTTPS to your local backend.
        </p>
      </div>

      <DocSection icon="◎" title="LLM Provider Priority">
        <p>
          <strong>Ollama (local)</strong> is always tried first. Your OpenAI key
          is only used if Ollama is unavailable or returns an error. If neither
          is reachable, the pipeline falls back to a deterministic rule-based
          response.
        </p>
      </DocSection>

      <DocSection icon="🔑" title="Credentials">
        <div className="space-y-4">
          <div className="space-y-1">
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              OpenAI API Key
            </label>
            <input
              type="password"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-800 placeholder-slate-400 focus:border-[#3a6647] focus:outline-none focus:ring-1 focus:ring-[#3a6647]"
              placeholder="sk-..."
              value={openaiKey}
              onChange={(e) => setOpenaiKey(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Ollama Base URL
            </label>
            <input
              type="text"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-800 placeholder-slate-400 focus:border-[#3a6647] focus:outline-none focus:ring-1 focus:ring-[#3a6647]"
              placeholder="http://localhost:11434"
              value={ollamaUrl}
              onChange={(e) => setOllamaUrl(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Ollama Model
            </label>
            <input
              type="text"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-800 placeholder-slate-400 focus:border-[#3a6647] focus:outline-none focus:ring-1 focus:ring-[#3a6647]"
              placeholder="qwen2.5:7b-instruct"
              value={ollamaModel}
              onChange={(e) => setOllamaModel(e.target.value)}
            />
          </div>

          <button className="btn-primary" onClick={handleSave}>
            {saved ? "Saved ✓" : "Save"}
          </button>
        </div>
      </DocSection>

      <DocSection icon="◉" title="Security Note">
        <p>
          Keys are stored in your browser&apos;s{" "}
          <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs">
            localStorage
          </code>{" "}
          and are never sent to any third-party server. They are transmitted
          only over HTTPS to your local Ampelysis backend, which uses them on
          your behalf when calling LLM APIs.
        </p>
        <p>
          Leave fields empty to rely on environment variables configured on the
          backend (
          <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs">
            OPENAI_API_KEY
          </code>
          ,{" "}
          <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs">
            LOCAL_LLM_BASE_URL
          </code>
          ,{" "}
          <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-xs">
            LOCAL_LLM_MODEL
          </code>
          ).
        </p>
      </DocSection>
    </div>
  );
}

// ─── Setup View ───────────────────────────────────────────────────────────────

function SetupStep({
  n,
  title,
  code,
  children,
}: {
  n: number;
  title: string;
  code?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex gap-4">
      <span className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-[#1b2f24] text-[11px] font-bold text-white">
        {n}
      </span>
      <div className="flex-1 space-y-2">
        <p className="font-semibold text-slate-800">{title}</p>
        <div className="text-sm text-slate-600">{children}</div>
        {code && (
          <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 px-4 py-3 text-xs text-slate-300 whitespace-pre">
            {code}
          </pre>
        )}
      </div>
    </div>
  );
}

function SetupSection({
  icon,
  title,
  children,
}: {
  icon: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="card">
      <div className="card-header">
        <p className="card-title flex items-center gap-2">
          <span>{icon}</span>
          {title}
        </p>
      </div>
      <div className="card-body space-y-5">{children}</div>
    </div>
  );
}

function SetupView() {
  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-12">
      {/* Hero */}
      <div className="rounded-2xl border border-[#1b2f24]/20 bg-gradient-to-br from-[#1b2f24] to-[#2d5238] p-8 text-white">
        <div className="mb-2 text-3xl">⚙</div>
        <h1 className="text-2xl font-bold tracking-tight">
          Getting Ampelysis Running
        </h1>
        <p className="mt-2 text-white/70">
          Full-stack setup: Python pipeline + FastAPI backend + Next.js frontend
          + local or cloud LLM. You can run everything on a laptop, with no cloud
          account required in simulated mode.
        </p>
      </div>

      {/* Prerequisites */}
      <SetupSection icon="◎" title="Prerequisites">
        <div className="space-y-2 text-sm text-slate-600">
          {[
            [
              "Python 3.11+",
              "The pipeline and API are written in Python. Use pyenv or system Python.",
            ],
            [
              "Node.js 18+",
              "Required for the Next.js frontend. Install via nvm or the official installer.",
            ],
            [
              "uv (recommended)",
              "Fast Python package manager. Install: curl -Ls https://astral.sh/uv/install.sh | sh",
            ],
            [
              "Ollama (optional)",
              "Run LLMs locally, no API key needed. Download from ollama.com",
            ],
            [
              "Google Earth Engine account (optional)",
              "Required for live satellite data. Free for researchers at earthengine.google.com",
            ],
          ].map(([name, desc]) => (
            <div
              key={name as string}
              className="flex gap-3 rounded-lg border border-slate-100 bg-slate-50 px-4 py-2.5"
            >
              <span className="font-semibold text-slate-800 w-48 flex-shrink-0">
                {name}
              </span>
              <span>{desc}</span>
            </div>
          ))}
        </div>
      </SetupSection>

      {/* Clone */}
      <SetupSection icon="◧" title="1. Clone the Repository">
        <SetupStep
          n={1}
          title="Clone and enter the project"
          code={`git clone git@github.com:dionkas/ampelysis.git
cd ampelysis`}
        >
          {null}
        </SetupStep>
      </SetupSection>

      {/* Pipeline */}
      <SetupSection icon="◈" title="2. Python Pipeline & API">
        <SetupStep
          n={1}
          title="Create a virtual environment and install dependencies"
          code={`python3 -m venv .venv && source .venv/bin/activate
pip install -e "pipeline[dev]" -e "services/api[dev]"`}
        >
          Run from the project root. This installs both the pipeline and the API
          in editable mode.
        </SetupStep>

        <SetupStep
          n={2}
          title="Configure environment variables"
          code={`cd services/api
# Edit .env: set LLM_PROVIDER, OPENAI_API_KEY, GEE credentials, etc.`}
        >
          The defaults work out-of-the-box in <strong>simulated mode</strong>{" "}
          with no API keys.
        </SetupStep>

        <SetupStep
          n={3}
          title="Start the FastAPI server"
          code={`cd services/api
set -a && source .env && set +a
uvicorn app.main:app --reload --port 8000`}
        >
          The{" "}
          <code className="rounded bg-slate-100 px-1 text-[12px]">
            source .env
          </code>{" "}
          step is required because the server reads environment variables, not the
          .env file directly. Open{" "}
          <code className="rounded bg-slate-100 px-1 text-[12px]">
            http://localhost:8000/docs
          </code>{" "}
          to browse the Swagger UI.
        </SetupStep>

        <SetupStep
          n={4}
          title="Verify the backend is running"
          code={`curl http://localhost:8000/api/v1/system-status`}
        >
          You should see a JSON response showing the status of each provider. If
          no external credentials are configured, satellite data will be
          simulated. After changing{" "}
          <code className="rounded bg-slate-100 px-1 text-[12px]">.env</code>,
          you must stop the server, re-source and restart.
        </SetupStep>
      </SetupSection>

      {/* Frontend */}
      <SetupSection icon="⬡" title="3. Frontend (this app)">
        <SetupStep
          n={1}
          title="Install dependencies"
          code={`cd web
yarn install        # or: npm install`}
        >
          Installs Next.js, MapLibre GL, deck.gl, Tailwind and testing
          dependencies.
        </SetupStep>

        <SetupStep
          n={2}
          title="Configure the API base URL (optional)"
          code={`# web/.env.local
NEXT_PUBLIC_API_BASE_URL=http://localhost:8000`}
        >
          Only needed if your backend runs on a different host or port. Defaults
          to{" "}
          <code className="rounded bg-slate-100 px-1 text-[12px]">
            localhost:8000
          </code>
          .
        </SetupStep>

        <SetupStep
          n={3}
          title="Start the dev server"
          code={`yarn dev        # or: npm run dev`}
        >
          The app runs at{" "}
          <code className="rounded bg-slate-100 px-1 text-[12px]">
            http://localhost:3000
          </code>
          . Hot-reload is enabled, so changes to{" "}
          <code className="rounded bg-slate-100 px-1 text-[12px]">
            page.tsx
          </code>{" "}
          and{" "}
          <code className="rounded bg-slate-100 px-1 text-[12px]">
            globals.css
          </code>{" "}
          apply instantly.
        </SetupStep>
      </SetupSection>

      {/* LLM */}
      <SetupSection icon="◉" title="4. LLM Setup">
        <div className="space-y-4">
          <div>
            <p className="mb-2 font-semibold text-slate-800">
              Option A: Ollama (local, free, no internet required)
            </p>
            <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 px-4 py-3 text-xs text-slate-300 whitespace-pre">{`# Install Ollama from https://ollama.com, then:
ollama pull qwen2.5:7b-instruct   # default model (~6 GB)
ollama serve                       # starts on http://localhost:11434`}</pre>
            <p className="mt-2 text-sm text-slate-600">
              Set{" "}
              <code className="rounded bg-slate-100 px-1 text-[12px]">
                LLM_PROVIDER=auto
              </code>{" "}
              (or{" "}
              <code className="rounded bg-slate-100 px-1 text-[12px]">
                local
              </code>
              ) in{" "}
              <code className="rounded bg-slate-100 px-1 text-[12px]">
                services/api/.env
              </code>
              . To use a different model, set{" "}
              <code className="rounded bg-slate-100 px-1 text-[12px]">
                LOCAL_LLM_MODEL=llama3.1
              </code>
              .
            </p>
          </div>

          <div>
            <p className="mb-2 font-semibold text-slate-800">
              Option B: OpenAI API
            </p>
            <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 px-4 py-3 text-xs text-slate-300 whitespace-pre">{`# In services/api/.env:
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini`}</pre>
            <p className="mt-2 text-sm text-slate-600">
              Or enter your key in the <strong>API Keys</strong> tab (stored in
              browser localStorage, overrides server config).
            </p>
          </div>
        </div>
      </SetupSection>

      {/* GEE */}
      <SetupSection
        icon="◷"
        title="5. Google Earth Engine (live satellite data)"
      >
        <SetupStep
          n={1}
          title="Create a GEE service account"
          code={`# 1. Sign up at earthengine.google.com
# 2. Create a Cloud project with Earth Engine API enabled
# 3. Create a service account and download the JSON key`}
        >
          Requires a free GEE account. The service account key file is used for
          server-side authentication.
        </SetupStep>

        <SetupStep
          n={2}
          title="Configure GEE credentials in .env"
          code={`# services/api/.env
GEE_PROJECT=your-project-id
GEE_SERVICE_ACCOUNT=sa@your-project.iam.gserviceaccount.com
GEE_SERVICE_ACCOUNT_KEY_PATH=/path/to/key.json
LIVE_DATA_MODE=auto`}
        >
          With{" "}
          <code className="rounded bg-slate-100 px-1 text-[12px]">
            LIVE_DATA_MODE=auto
          </code>{" "}
          the pipeline uses real data when GEE is reachable and falls back to
          simulated data if not.
        </SetupStep>
      </SetupSection>

      {/* Run tests */}
      <SetupSection icon="◫" title="6. Run the Test Suites">
        <SetupStep
          n={1}
          title="Python tests (pytest)"
          code={`cd pipeline
pytest -q`}
        >
          Covers rules engine, providers, models and API routes. All tests pass
          with no external credentials.
        </SetupStep>

        <SetupStep
          n={2}
          title="Frontend tests (vitest)"
          code={`cd web
yarn test`}
        >
          Component tests for the main page flows using React Testing Library
          and JSDOM.
        </SetupStep>
      </SetupSection>

      {/* Env summary */}
      <SetupSection icon="⚙" title="Environment Variable Reference">
        <div className="space-y-1 text-sm">
          {[
            [
              "NEXT_PUBLIC_API_BASE_URL",
              "Frontend",
              "Base URL of the FastAPI backend (default: http://localhost:8000)",
            ],
            [
              "LLM_PROVIDER",
              "Backend",
              "LLM routing: auto (default) | local | openai",
            ],
            [
              "OPENAI_API_KEY",
              "Backend",
              "OpenAI API key, only needed if LLM_PROVIDER is auto or openai",
            ],
            [
              "LOCAL_LLM_MODEL",
              "Backend",
              "Ollama model name (default: qwen2.5:7b-instruct)",
            ],
            [
              "GEE_PROJECT",
              "Backend",
              "Google Earth Engine project ID for live satellite data",
            ],
            [
              "LIVE_DATA_MODE",
              "Backend",
              "Data mode: auto (default) | on | off",
            ],
            [
              "CORS_ORIGINS",
              "Backend",
              "Comma-separated allowed origins for CORS (default: *)",
            ],
          ].map(([name, scope, desc]) => (
            <div key={name as string} className="data-row items-start">
              <span className="flex flex-col">
                <code className="font-mono text-[12px] font-semibold text-slate-800">
                  {name}
                </code>
                <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {scope}
                </span>
              </span>
              <span className="max-w-[55%] text-right text-slate-600">
                {desc}
              </span>
            </div>
          ))}
        </div>
      </SetupSection>

      {/* Troubleshooting */}
      <SetupSection icon="◉" title="Troubleshooting">
        <div className="space-y-3 text-sm text-slate-600">
          {[
            {
              q: 'Status banner shows "API unreachable"',
              a: "The FastAPI server is not running or is on a different port. Start it with uvicorn and check NEXT_PUBLIC_API_BASE_URL.",
            },
            {
              q: "LLM status is ✕ error",
              a: "If using Ollama, make sure it is running (ollama serve) and the model is pulled. If using OpenAI, check OPENAI_API_KEY is set.",
            },
            {
              q: "Satellite mode shows SIMULATED after setting GEE credentials",
              a: "Confirm GEE_PROJECT, GEE_SERVICE_ACCOUNT and GEE_SERVICE_ACCOUNT_KEY_PATH are set in services/api/.env. Stop the server, re-source the .env and restart. Check the API logs for the exact GEE error.",
            },
            {
              q: "Map shows a blank tile or fails to load",
              a: "MapLibre uses public tile URLs. Check your browser console for CORS or network errors. The satellite basemap requires an internet connection.",
            },
            {
              q: ".env changes not taking effect",
              a: "The server does not auto-reload .env. Stop the server, re-source (set -a && source .env && set +a) and restart uvicorn.",
            },
            {
              q: "Analysis job stays at queued indefinitely",
              a: "The backend job worker is single-threaded. Check the uvicorn terminal for Python exceptions in the pipeline run.",
            },
          ].map(({ q, a }) => (
            <div
              key={q}
              className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3"
            >
              <p className="font-semibold text-slate-800">Q: {q}</p>
              <p className="mt-1">A: {a}</p>
            </div>
          ))}
        </div>
      </SetupSection>
    </div>
  );
}

// ─── Glossary View ────────────────────────────────────────────────────────────

const GLOSSARY_TERMS = [
  {
    id: "ndvi",
    name: "Vine Greenness",
    abbr: "NDVI",
    category: "Satellite",
    plain:
      "How lush and dense your vine canopy is right now. Higher is healthier.",
    range:
      "0 (bare soil) → 1 (full dense canopy). Healthy vines in summer: 0.5–0.8",
    science:
      "Normalized Difference Vegetation Index. Computed from near-infrared (B8) and red (B4) Sentinel-2 bands: (B8−B4)/(B8+B4). Chlorophyll absorbs red light and reflects NIR strongly when healthy.",
    watch:
      "Values dropping mid-season can indicate drought stress, disease or pest pressure.",
  },
  {
    id: "ndre",
    name: "Vine Stress Sensitivity",
    abbr: "NDRE",
    category: "Satellite",
    plain:
      "An early-warning signal for vine stress. Catches problems before NDVI shows them.",
    range: "0.1–0.6. High stress typically shows values below 0.25.",
    science:
      "Normalized Difference Red Edge. Uses red-edge band (B5, 705nm) and red (B4): (B5−B4)/(B5+B4). Red-edge reflectance is more sensitive to chlorophyll changes than standard NIR.",
    watch:
      "Drops in NDRE before NDVI indicate early canopy stress, often 2–4 weeks earlier than visible symptoms.",
  },
  {
    id: "ndmi",
    name: "Canopy Moisture",
    abbr: "NDMI",
    category: "Satellite",
    plain: "How much water your vines are holding in their leaves and wood.",
    range:
      "−1 to +1. Well-watered vines: 0.1–0.4. Stressed vines can drop below 0.",
    science:
      "Normalized Difference Moisture Index. Uses NIR (B8) and short-wave infrared (B11): (B8−B11)/(B8+B11). SWIR is absorbed by liquid water in plant tissue.",
    watch:
      "Low NDMI during flowering or veraison can reduce berry set and sugar accumulation.",
  },
  {
    id: "gdd",
    name: "Season Heat",
    abbr: "GDD",
    category: "Climate",
    plain:
      "How much warmth your vines have accumulated since the start of the season. More heat = faster ripening.",
    range:
      "800–1200 GDD for cool climate varieties. 1400–1800 for warm-climate Grenache or Shiraz.",
    science:
      "Growing Degree Days with 10°C base and 26°C upper cap (standard viticulture). Each day: max(min(Tmax+Tmin)/2 − 10, 0) capped at 16°C contribution. The 26°C cap prevents overestimating heat impact during extreme heat events.",
    watch:
      "Compare to your variety's historical GDD requirements to estimate harvest date.",
  },
  {
    id: "dtr",
    name: "Day-Night Temperature Swing",
    abbr: "DTR",
    category: "Climate",
    plain:
      "How much temperatures drop overnight. Larger swings = better acidity and colour in the wine.",
    range:
      "8–12°C is ideal for most varieties. Below 6°C reduces aromatic complexity.",
    science:
      "Diurnal Temperature Range: mean daily (Tmax − Tmin). Cool nights slow malic acid degradation and promote anthocyanin synthesis. Used in the acidity pressure model with a relief weight of 0.20.",
    watch: "Low DTR during ripening is a red flag for flat, low-acid wines.",
  },
  {
    id: "consec_humid",
    name: "Wet Spell",
    abbr: "Consec. Humid Days",
    category: "Climate",
    plain:
      "The longest stretch of humid days in a row. This is the main driver of fungal disease risk.",
    range:
      "0–5 days: low risk. 6–10 days: moderate. 10+ days: high risk period.",
    science:
      "Longest consecutive run of days with relative humidity ≥ 70%. This is the primary disease pressure signal because fungal spores (Botrytis, downy mildew) require sustained humidity for germination and infection cycles.",
    watch:
      "If this exceeds 7 days during flowering or bunch closure, consider a preventive spray.",
  },
  {
    id: "heat_stress",
    name: "Hot Days",
    abbr: "Heat Stress Days",
    category: "Climate",
    plain:
      "Number of days the temperature exceeded 35°C. Extreme heat can burn berries and stall ripening.",
    range: "0–5 days: manageable. 10+ days: significant quality impact likely.",
    science:
      "Count of days with maximum temperature ≥ 35°C. Above this threshold, photosynthesis shuts down, sugar accumulation stalls and berry desiccation risk increases. Used as a phenolic maturity risk factor.",
    watch:
      "Back-to-back heat stress days around veraison are particularly damaging to colour and aroma.",
  },
  {
    id: "shadow_stress",
    name: "Shade Stress",
    abbr: "Shadow Stress",
    category: "Satellite",
    plain:
      "How much of your vineyard is shaded by terrain or canopy. Too much shade slows ripening.",
    range: "0 (no shade) → 1 (heavily shaded). Above 0.4 is a concern.",
    science:
      "Composite index derived from dark pixel ratio, slope, aspect southness and temperature deviation. South-facing slopes with high dark pixel ratios receive less direct radiation, reducing canopy photosynthetic capacity.",
    watch:
      "High shadow stress on north-facing blocks during a cool year may require earlier canopy management.",
  },
  {
    id: "acidity",
    name: "Wine Acidity Outlook",
    abbr: "Acidity Pressure",
    category: "Viticulture",
    plain:
      "Whether your wine is likely to be high or low in natural acidity at harvest.",
    range:
      "Low pressure = good acidity. High pressure = flat, low-acid wine likely.",
    science:
      "Modelled from heat accumulation (driving malic acid degradation), heat stress days and diurnal temperature range (cool nights slow acid loss). Score = heat term + heat_stress_days factor − DTR relief (weight 0.20).",
    watch:
      "High acidity pressure in a hot year means harvesting a few days earlier can preserve freshness.",
  },
  {
    id: "phenolic",
    name: "Grape Ripeness Quality",
    abbr: "Phenolic Maturity Risk",
    category: "Viticulture",
    plain:
      "Whether your grape skins and seeds will be fully ripe when sugars reach picking level. Unripe tannins make harsh wine.",
    range:
      "Low = tannins and sugars ripening together. High = sugars outpacing skin maturity.",
    science:
      "Weighted sum: NDRE stress signal (0.40 weight) + heat stress days (0.35) + shadow stress (0.25). NDRE is preferred over NDVI here because it detects subtle chloroplast degradation in skins and seeds earlier.",
    watch:
      "High phenolic risk suggests physiological ripeness (tannin) is lagging behind sugar ripeness, so extend hang time cautiously.",
  },
  {
    id: "style",
    name: "This Season's Style",
    abbr: "Style Drift",
    category: "Viticulture",
    plain:
      "Whether this vintage is trending toward a fuller, riper wine or a leaner, more acidic one compared to a typical year.",
    range: "Leaner / Balanced / Riper",
    science:
      "Style drift index = GDD deviation from 1500 baseline / 500 range + temperature deviation from 22°C / 5°C range − shadow stress × 0.4. Thresholds: below −0.1 = leaner, above 0.45 = riper.",
    watch:
      "Use this to guide blending decisions and communicate vintage character to buyers early.",
  },
  {
    id: "confidence",
    name: "Confidence Score",
    abbr: "Confidence",
    category: "Quality",
    plain:
      "How reliable the analysis results are. Higher confidence means better satellite and climate data was available.",
    range: "Low (<45%) / Medium (45–75%) / High (>75%)",
    science:
      "Derived from the data quality score which penalises: high dark-pixel ratio (−0.10), small polygon area <2 ha (−0.20), steep terrain >18° (−0.08). Confidence band maps directly to quality score.",
    watch: "Always check the caveats panel if confidence is below 60%.",
  },
  {
    id: "data_quality",
    name: "Data Quality Score",
    abbr: "Data Quality",
    category: "Quality",
    plain:
      "How clean the satellite imagery and climate data were for this analysis period.",
    range:
      "0.2 (poor) → 0.9 (excellent). Below 0.5 treat results with caution.",
    science:
      "Starts at 0.9 and is penalised for: cloud/shadow contamination (dark pixel ratio > 0.23), small polygon <2 ha, steep terrain >18°, >30 heat stress days or extended humid window ≥10 days.",
    watch:
      "Low scores often occur in cloudy spring periods. Try shifting your season window to avoid peak cloud months.",
  },
];

type GlossaryCategory =
  | "All"
  | "Satellite"
  | "Climate"
  | "Viticulture"
  | "Quality";

const CATEGORY_BADGE_CLASS: Record<string, string> = {
  Satellite: "badge badge-stable",
  Climate: "badge badge-moderate",
  Viticulture: "badge badge-low",
  Quality: "badge badge-neutral",
};

function GlossaryView() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<GlossaryCategory>("All");
  const [expanded, setExpanded] = useState<string | null>(null);

  const categories: GlossaryCategory[] = [
    "All",
    "Satellite",
    "Climate",
    "Viticulture",
    "Quality",
  ];

  const filtered = GLOSSARY_TERMS.filter((t) => {
    const matchesCategory = category === "All" || t.category === category;
    const q = search.toLowerCase();
    const matchesSearch =
      !q ||
      t.name.toLowerCase().includes(q) ||
      t.abbr.toLowerCase().includes(q);
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-12">
      {/* Search + filters */}
      <div className="card">
        <div className="card-body space-y-3">
          <input
            type="search"
            className="field-input"
            placeholder="Search terms…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <button
                key={c}
                onClick={() => setCategory(c)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  category === c
                    ? "border-[#3a6647] bg-[#3a6647] text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Term grid */}
      {filtered.length === 0 ? (
        <div className="section-empty">
          <div className="section-empty-icon">◎</div>
          <p className="section-empty-text">No terms match your search.</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {filtered.map((term) => {
            const isOpen = expanded === term.id;
            return (
              <div key={term.id} className="card">
                <div className="card-header">
                  <div className="flex flex-col gap-0.5">
                    <p className="text-sm font-bold text-slate-800">
                      {term.name}
                    </p>
                    <p className="font-mono text-[11px] text-slate-400">
                      {term.abbr}
                    </p>
                  </div>
                  <span
                    className={
                      CATEGORY_BADGE_CLASS[term.category] ??
                      "badge badge-neutral"
                    }
                  >
                    {term.category}
                  </span>
                </div>
                <div className="card-body space-y-3">
                  {/* Plain English definition, always visible */}
                  <p className="text-sm leading-relaxed text-slate-700">
                    {term.plain}
                  </p>

                  {/* Range */}
                  <div className="flex gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <span className="flex-shrink-0 font-bold text-slate-400">
                      Range
                    </span>
                    <span>{term.range}</span>
                  </div>

                  {/* Expandable science detail */}
                  <button
                    className="flex items-center gap-1 text-xs font-semibold text-[#3a6647] transition hover:text-[#2d5238]"
                    onClick={() => setExpanded(isOpen ? null : term.id)}
                  >
                    {isOpen ? "▲ Hide detail" : "▼ Science detail"}
                  </button>

                  {isOpen && (
                    <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50 p-3">
                      <p className="text-xs leading-relaxed text-slate-700">
                        {term.science}
                      </p>
                      <div className="flex gap-2 border-t border-slate-200 pt-2 text-xs text-slate-600">
                        <span className="flex-shrink-0 font-bold text-amber-500">
                          ⚠ Watch
                        </span>
                        <span>{term.watch}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Main Component ────────────────────────────────────────────────────────────

export default function HomePage() {
  const [view, setView] = useState<View>("overview");
  const [regions, setRegions] = useState<Region[]>([]);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    PRESET_REGIONS[0].id,
  );
  const [polygon, setPolygon] = useState<LonLat[]>([]);
  const [mapStyle, setMapStyle] = useState<"satellite" | "light">("satellite");

  const [name, setName] = useState("Vineyard Block");
  const [cultivar, setCultivar] = useState("");
  const [irrigation, setIrrigation] = useState("");
  const [notes, setNotes] = useState("");

  const [startDate, setStartDate] = useState("2025-04-01");
  const [endDate, setEndDate] = useState("2025-09-30");
  const [baselineSeason, setBaselineSeason] = useState(2025);

  const [analysisJob, setAnalysisJob] = useState<JobStatus | null>(null);
  const [backtestJob, setBacktestJob] = useState<BacktestJobStatus | null>(
    null,
  );
  const [analysisResult, setAnalysisResult] =
    useState<AnalysisResultEnvelope | null>(null);
  const [backtestResult, setBacktestResult] =
    useState<BacktestResultEnvelope | null>(null);
  const [agentMessages, setAgentMessages] = useState<AgentMessage[]>([]);
  const [agentInput, setAgentInput] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(
    null,
  );
  const [statusReachable, setStatusReachable] = useState<boolean | null>(null);
  const [timeline, setTimeline] = useState<TimelineSnapshot[]>([]);
  const [error, setError] = useState<string | null>(null);

  const selectedRegion = useMemo(
    () => regions.find((r) => r.id === selectedRegionId) ?? null,
    [regions, selectedRegionId],
  );
  const selectedPreset = useMemo(
    () =>
      PRESET_REGIONS.find((p) => p.id === selectedPresetId) ??
      PRESET_REGIONS[0],
    [selectedPresetId],
  );
  const analysis = analysisResult?.result ?? null;
  const backtest = backtestResult?.result ?? null;
  const inferredZones = analysis?.vineyard_zones ?? [];
  const analysisRegionName = analysis
    ? regions.find((r) => r.id === analysis.region_id)?.name
    : null;
  const regionName =
    analysisRegionName ?? selectedRegion?.name ?? selectedPreset.name;

  // ── Bootstrap ──────────────────────────────────────────────────────────────

  function applyPreset(id: string) {
    const p = PRESET_REGIONS.find((x) => x.id === id);
    if (!p) return;
    setSelectedPresetId(p.id);
    setPolygon(p.polygon);
    setName(p.name);
    setCultivar(p.cultivarHint);
    setNotes(p.notes);
    setSelectedRegionId(null);
  }

  async function refreshStatus() {
    try {
      const s = await getSystemStatus();
      setSystemStatus(s);
      setStatusReachable(true);
    } catch {
      setStatusReachable(false);
    }
  }

  async function refreshRegions() {
    const data = await listRegions();
    setRegions(data);
    if (!selectedRegionId && data.length > 0) {
      setSelectedRegionId(data[0].id);
      setPolygon(data[0].polygon);
    } else if (data.length === 0) {
      applyPreset(selectedPresetId);
    }
  }

  useEffect(() => {
    refreshStatus();
    refreshRegions().catch(() => {});
  }, []);

  useEffect(() => {
    const h = setInterval(refreshStatus, 45_000);
    return () => clearInterval(h);
  }, []);

  // ── Analysis polling ───────────────────────────────────────────────────────

  useEffect(() => {
    if (!analysisJob || !["queued", "running"].includes(analysisJob.status))
      return;
    const h = setInterval(async () => {
      const status = await getAnalysisJob(analysisJob.id);
      setAnalysisJob(status);
      if (status.status === "completed") {
        setAnalysisResult(await getAnalysisResult(status.id));
        clearInterval(h);
      }
      if (status.status === "failed") clearInterval(h);
    }, 1500);
    return () => clearInterval(h);
  }, [analysisJob?.id, analysisJob?.status]);

  // ── Backtest polling ───────────────────────────────────────────────────────

  useEffect(() => {
    if (!backtestJob || !["queued", "running"].includes(backtestJob.status))
      return;
    const h = setInterval(async () => {
      const status = await getBacktestJob(backtestJob.id);
      setBacktestJob(status);
      if (status.status === "completed") {
        setBacktestResult(await getBacktestResult(status.id));
        clearInterval(h);
      }
      if (status.status === "failed") clearInterval(h);
    }, 1500);
    return () => clearInterval(h);
  }, [backtestJob?.id, backtestJob?.status]);

  // ── Reset agent + fetch timeline on new result ─────────────────────────────

  useEffect(() => {
    if (!analysisResult) {
      setAgentMessages([]);
      setTimeline([]);
      return;
    }
    setAgentMessages([
      {
        role: "assistant",
        content:
          "Agent is ready. Ask about confidence, zones, disease risk, climate signals or management actions.",
      },
    ]);
    getAnalysisTimeline(analysisResult.job.id)
      .then(setTimeline)
      .catch(() => setTimeline([]));
  }, [analysisResult?.job.id]);

  // ── Actions ────────────────────────────────────────────────────────────────

  async function saveRegion() {
    setError(null);
    if (polygon.length < 4) {
      setError("Draw a valid polygon before saving.");
      return;
    }
    try {
      const r = await createRegion({
        name,
        polygon,
        metadata: {
          cultivar: cultivar || undefined,
          irrigation: irrigation || undefined,
          notes: notes || undefined,
        },
      });
      await refreshRegions();
      setSelectedRegionId(r.id);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function ensureRegion(): Promise<string> {
    if (selectedRegionId) return selectedRegionId;
    if (polygon.length < 4)
      throw new Error("Select a saved region or draw a valid polygon first.");
    const r = await createRegion({
      name: name || selectedPreset.name,
      polygon,
      metadata: { cultivar: cultivar || undefined },
    });
    await refreshRegions();
    setSelectedRegionId(r.id);
    return r.id;
  }

  async function launchAnalysis() {
    setError(null);
    try {
      const regionId = await ensureRegion();
      const job = await createAnalysisJob({
        region_id: regionId,
        start_date: startDate,
        end_date: endDate,
      });
      setAnalysisResult(null);
      setAnalysisJob(job);
      setView("analysis");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function launchBacktest() {
    setError(null);
    try {
      const regionId = await ensureRegion();
      const job = await createBacktest({
        region_id: regionId,
        baseline_season: baselineSeason,
      });
      setBacktestResult(null);
      setBacktestJob(job);
      setView("backtest");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function sendAgent(override?: string) {
    if (!analysisResult) return;
    const q = (override ?? agentInput).trim();
    if (!q || agentBusy) return;
    setError(null);
    setAgentInput("");
    const next = [...agentMessages, { role: "user" as const, content: q }];
    setAgentMessages(next);
    setAgentBusy(true);
    try {
      const history: AnalysisAgentChatTurn[] = next
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));
      const res = await chatWithAnalysisJob(analysisResult.job.id, {
        message: q,
        history,
      });
      setAgentMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.answer,
          meta: {
            confidence: res.confidence,
            provider: res.provider,
            data_points_used: res.data_points_used,
            caveats: res.caveats,
          },
        },
      ]);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      setAgentMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: `Agent call failed: ${msg}`,
          meta: {
            confidence: "low",
            provider: "error",
            data_points_used: [],
            caveats: [],
          },
        },
      ]);
    } finally {
      setAgentBusy(false);
    }
  }

  async function loadHistoricJob(jobId: string) {
    setError(null);
    try {
      const result = await getAnalysisResult(jobId);
      setAnalysisJob(result.job);
      setAnalysisResult(result);
      const region = regions.find((r) => r.id === result.job.region_id);
      if (region) {
        setSelectedRegionId(region.id);
        setPolygon(region.polygon);
      }
      setView("analysis");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function exportJSON() {
    if (!analysis) return;
    const blob = new Blob([JSON.stringify(analysis, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ampelysis-${analysis.region_id}-${analysis.season_window.start_date}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="app-layout">
      <Sidebar
        active={view}
        onNav={setView}
        systemStatus={systemStatus}
        analysisJob={analysisJob}
      />

      <div className="main-content">
        <Topbar
          view={view}
          regionName={regionName}
          analysisJob={analysisJob}
          onExport={exportJSON}
          analysis={analysis}
        />
        <StatusBanner status={systemStatus} reachable={statusReachable} />

        <div className="content-scroll">
          {error && view !== "map" && view !== "analysis" && (
            <div className="alert-error mb-5">{error}</div>
          )}

          {view === "overview" && (
            <OverviewView
              analysis={analysis}
              timeline={timeline}
              regions={regions}
            />
          )}

          {view === "map" && (
            <MapView
              regions={regions}
              polygon={polygon}
              selectedRegionId={selectedRegionId}
              selectedPresetId={selectedPresetId}
              inferredZones={inferredZones}
              mapStyle={mapStyle}
              name={name}
              cultivar={cultivar}
              irrigation={irrigation}
              notes={notes}
              setName={setName}
              setCultivar={setCultivar}
              setIrrigation={setIrrigation}
              setNotes={setNotes}
              setMapStyle={setMapStyle}
              onPresetPick={applyPreset}
              onPolygonChange={setPolygon}
              onSaveRegion={saveRegion}
              error={error}
            />
          )}

          {view === "analysis" && (
            <AnalysisView
              regions={regions}
              selectedRegionId={selectedRegionId}
              setSelectedRegionId={setSelectedRegionId}
              setPolygon={setPolygon}
              startDate={startDate}
              endDate={endDate}
              setStartDate={setStartDate}
              setEndDate={setEndDate}
              analysisJob={analysisJob}
              analysis={analysis}
              error={error}
              onLaunch={launchAnalysis}
            />
          )}

          {view === "history" && <HistoryView onLoad={loadHistoricJob} />}

          {view === "backtest" && (
            <BacktestView
              regions={regions}
              selectedRegionId={selectedRegionId}
              setSelectedRegionId={setSelectedRegionId}
              setPolygon={setPolygon}
              baselineSeason={baselineSeason}
              setBaselineSeason={setBaselineSeason}
              backtestJob={backtestJob}
              backtest={backtest}
              error={error}
              onLaunch={launchBacktest}
            />
          )}

          {view === "agent" && (
            <AgentView
              analysisResult={analysisResult}
              agentMessages={agentMessages}
              agentInput={agentInput}
              agentBusy={agentBusy}
              setAgentInput={setAgentInput}
              onSend={sendAgent}
            />
          )}

          {view === "inspector" && <InspectorView analysis={analysis} />}

          {view === "docs" && <DocsView />}
          {view === "setup" && <SetupView />}
          {view === "keys" && <KeysView />}
          {view === "glossary" && <GlossaryView />}
        </div>
      </div>
    </div>
  );
}
