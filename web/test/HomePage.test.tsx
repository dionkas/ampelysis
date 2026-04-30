import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { vi } from "vitest";

import HomePage from "@/app/page";

const mockListRegions = vi.fn();
const mockCreateRegion = vi.fn();
const mockCreateAnalysisJob = vi.fn();
const mockGetAnalysisJob = vi.fn();
const mockGetAnalysisResult = vi.fn();
const mockCreateBacktest = vi.fn();
const mockGetBacktestJob = vi.fn();
const mockGetBacktestResult = vi.fn();

vi.mock("@/lib/api", () => ({
  listRegions: mockListRegions,
  createRegion: mockCreateRegion,
  createAnalysisJob: mockCreateAnalysisJob,
  getAnalysisJob: mockGetAnalysisJob,
  getAnalysisResult: mockGetAnalysisResult,
  createBacktest: mockCreateBacktest,
  getBacktestJob: mockGetBacktestJob,
  getBacktestResult: mockGetBacktestResult,
}));

vi.mock("@/components/VineyardMap", () => ({
  default: ({ onPolygonChange }: { onPolygonChange: (p: [number, number][]) => void }) => (
    <button
      data-testid="mock-map-draw"
      onClick={() =>
        onPolygonChange([
          [22.649, 37.796],
          [22.653, 37.796],
          [22.653, 37.799],
          [22.649, 37.799],
          [22.649, 37.796],
        ])
      }
    >
      Draw polygon
    </button>
  ),
}));

describe("HomePage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();

    mockListRegions.mockResolvedValue([]);
    mockCreateRegion.mockResolvedValue({
      id: "reg_1",
      name: "Vineyard Block",
      polygon: [
        [22.649, 37.796],
        [22.653, 37.796],
        [22.653, 37.799],
        [22.649, 37.799],
        [22.649, 37.796],
      ],
      metadata: {},
      created_at: "2026-01-01T00:00:00",
    });
  });

  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("saves a region after drawing polygon", async () => {
    render(<HomePage />);

    fireEvent.click(screen.getByTestId("mock-map-draw"));
    fireEvent.click(screen.getByText("Save Region"));

    await waitFor(() => {
      expect(mockCreateRegion).toHaveBeenCalledTimes(1);
    });
  });

  it("submits analysis job and renders result card", async () => {
    mockListRegions.mockResolvedValue([
      {
        id: "reg_1",
        name: "Region One",
        polygon: [[22.649, 37.796], [22.653, 37.796], [22.653, 37.799], [22.649, 37.799]],
        metadata: {},
        created_at: "2026-01-01T00:00:00",
      },
    ]);

    mockCreateAnalysisJob.mockResolvedValue({
      id: "aj_1",
      region_id: "reg_1",
      status: "queued",
      progress: 0,
      created_at: "x",
      updated_at: "x",
    });

    mockGetAnalysisJob.mockResolvedValue({
      id: "aj_1",
      region_id: "reg_1",
      status: "completed",
      progress: 1,
      created_at: "x",
      updated_at: "x",
    });

    mockGetAnalysisResult.mockResolvedValue({
      job: {
        id: "aj_1",
        region_id: "reg_1",
        status: "completed",
        progress: 1,
        created_at: "x",
        updated_at: "x",
      },
      result: {
        indicators: {
          ripening_pace_shift: "increase",
          acidity_pressure: "moderate",
          phenolic_maturity_risk: "moderate",
          disease_pressure_proxy: "low",
          style_drift_direction: "riper",
        },
        forecast_profile: {
          summary: "Expected warmer vintage profile.",
          key_drivers: ["heat"],
          management_considerations: ["sampling"],
        },
        confidence: {
          band: "medium",
          value: 0.62,
          rationale: "Signal coherence across climate and spectral features.",
        },
        caveats: ["Cloud contamination possible."],
        data_quality: { score: 0.7, caveats: ["Cloud contamination possible."] },
        advisory_disclaimer: "Advisory only.",
        features: {
          area_ha: 20,
          shadow_stress: 0.3,
          climate: { avg_temp_c: 24, precipitation_mm: 120, heat_stress_days: 14 },
        },
      },
    });

    render(<HomePage />);

    await waitFor(() => {
      expect(screen.getByText("Submit Analysis Job")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Submit Analysis Job"));

    await vi.advanceTimersByTimeAsync(1500);

    await waitFor(() => {
      expect(screen.getByText("Expected warmer vintage profile.")).toBeInTheDocument();
      expect(screen.getByText("Cloud contamination possible.")).toBeInTheDocument();
    });
  });
});
