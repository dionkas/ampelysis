import type { LonLat } from "./types";

export interface PresetRegion {
  id: string;
  name: string;
  country: string;
  cultivarHint: string;
  notes: string;
  polygon: LonLat[];
}

export const PRESET_REGIONS: PresetRegion[] = [
  {
    id: "preset-nemea",
    name: "Nemea Hills",
    country: "Greece",
    cultivarHint: "Agiorgitiko",
    notes: "Warm Mediterranean site with variable slope exposure.",
    polygon: [
      [22.675, 37.815],
      [22.705, 37.815],
      [22.705, 37.842],
      [22.675, 37.842],
      [22.675, 37.815],
    ],
  },
  {
    id: "preset-chianti",
    name: "Chianti Classico",
    country: "Italy",
    cultivarHint: "Sangiovese",
    notes: "Rolling terrain and mixed aspect exposures.",
    polygon: [
      [11.225, 43.432],
      [11.285, 43.432],
      [11.285, 43.478],
      [11.225, 43.478],
      [11.225, 43.432],
    ],
  },
  {
    id: "preset-rioja",
    name: "Rioja Alta",
    country: "Spain",
    cultivarHint: "Tempranillo",
    notes: "Atlantic-Mediterranean transition with strong seasonal variation.",
    polygon: [
      [-2.83, 42.42],
      [-2.71, 42.42],
      [-2.71, 42.49],
      [-2.83, 42.49],
      [-2.83, 42.42],
    ],
  },
  {
    id: "preset-languedoc",
    name: "Languedoc Plains",
    country: "France",
    cultivarHint: "Grenache",
    notes: "Lowland Mediterranean pattern with heat pressure sensitivity.",
    polygon: [
      [3.01, 43.51],
      [3.11, 43.51],
      [3.11, 43.57],
      [3.01, 43.57],
      [3.01, 43.51],
    ],
  },
];
