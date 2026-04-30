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
    // Centered on the Koutsi vineyard plateau SW of Ancient Nemea (~500m elevation)
    polygon: [
      [22.645, 37.793],
      [22.680, 37.793],
      [22.680, 37.820],
      [22.645, 37.820],
      [22.645, 37.793],
    ],
  },
  {
    id: "preset-chianti",
    name: "Chianti Classico",
    country: "Italy",
    cultivarHint: "Sangiovese",
    notes: "Rolling terrain and mixed aspect exposures.",
    // Centered on the Conca d'Oro slopes between Panzano and Greve in Chianti
    polygon: [
      [11.155, 43.510],
      [11.200, 43.510],
      [11.200, 43.545],
      [11.155, 43.545],
      [11.155, 43.510],
    ],
  },
  {
    id: "preset-rioja",
    name: "Rioja Alta",
    country: "Spain",
    cultivarHint: "Tempranillo",
    notes: "Atlantic-Mediterranean transition with strong seasonal variation.",
    // Centered on vineyard slopes between San Vicente de la Sonsierra and Labastida
    polygon: [
      [-2.765, 42.545],
      [-2.725, 42.545],
      [-2.725, 42.575],
      [-2.765, 42.575],
      [-2.765, 42.545],
    ],
  },
  {
    id: "preset-languedoc",
    name: "Languedoc Plains",
    country: "France",
    cultivarHint: "Grenache",
    notes: "Lowland Mediterranean pattern with heat pressure sensitivity.",
    // Centered on the vineyard plains around Pézenas (dense Grenache area)
    polygon: [
      [3.400, 43.445],
      [3.445, 43.445],
      [3.445, 43.475],
      [3.400, 43.475],
      [3.400, 43.445],
    ],
  },
  {
    id: "preset-bordeaux",
    name: "Saint-Émilion",
    country: "France",
    cultivarHint: "Merlot",
    notes: "Right Bank limestone plateau with oceanic climate influence.",
    // Centered on the limestone plateau west of Saint-Émilion village
    polygon: [
      [-0.175, 44.885],
      [-0.130, 44.885],
      [-0.130, 44.910],
      [-0.175, 44.910],
      [-0.175, 44.885],
    ],
  },
  {
    id: "preset-burgundy",
    name: "Côte de Nuits",
    country: "France",
    cultivarHint: "Pinot Noir",
    notes: "East-facing limestone slopes with continental climate.",
    // Centered on the Grand Cru slopes: Clos de Vougeot, Vosne-Romanée, Flagey-Echézeaux
    polygon: [
      [4.945, 47.165],
      [4.980, 47.165],
      [4.980, 47.195],
      [4.945, 47.195],
      [4.945, 47.165],
    ],
  },
  {
    id: "preset-mosel",
    name: "Mosel Valley",
    country: "Germany",
    cultivarHint: "Riesling",
    notes: "Steep slate slopes along the river with cool-climate viticulture.",
    // Centered on the Middle Mosel around Bernkastel-Kues / Wehlen steep vineyards
    polygon: [
      [6.975, 49.855],
      [7.020, 49.855],
      [7.020, 49.885],
      [6.975, 49.885],
      [6.975, 49.855],
    ],
  },
  {
    id: "preset-douro",
    name: "Douro Valley",
    country: "Portugal",
    cultivarHint: "Touriga Nacional",
    notes: "Terraced schist hillsides with hot, dry summers.",
    // Centered on the Cima Corgo terraced vineyards around Pinhão
    polygon: [
      [-7.570, 41.175],
      [-7.520, 41.175],
      [-7.520, 41.210],
      [-7.570, 41.210],
      [-7.570, 41.175],
    ],
  },
  {
    id: "preset-santorini",
    name: "Santorini",
    country: "Greece",
    cultivarHint: "Assyrtiko",
    notes: "Volcanic soil with extreme wind exposure and arid conditions.",
    // Centered on the vineyard plateau around Megalochori / Pyrgos (south-central Santorini)
    polygon: [
      [25.415, 36.360],
      [25.450, 36.360],
      [25.450, 36.390],
      [25.415, 36.390],
      [25.415, 36.360],
    ],
  },
  {
    id: "preset-barossa",
    name: "Barossa Valley",
    country: "Australia",
    cultivarHint: "Shiraz",
    notes: "Warm continental climate with old-vine heritage.",
    // Centered on the valley floor vineyards around Tanunda / Marananga
    polygon: [
      [138.920, -34.555],
      [138.965, -34.555],
      [138.965, -34.520],
      [138.920, -34.520],
      [138.920, -34.555],
    ],
  },
  {
    id: "preset-marlborough",
    name: "Marlborough",
    country: "New Zealand",
    cultivarHint: "Sauvignon Blanc",
    notes: "Cool maritime climate with high UV and diurnal range.",
    // Centered on the Wairau Valley vineyards around Renwick
    polygon: [
      [173.800, -41.525],
      [173.850, -41.525],
      [173.850, -41.495],
      [173.800, -41.495],
      [173.800, -41.525],
    ],
  },
  {
    id: "preset-napa",
    name: "Napa Valley",
    country: "USA",
    cultivarHint: "Cabernet Sauvignon",
    notes: "Mediterranean climate with fog influence from San Pablo Bay.",
    // Centered on the Oakville / Rutherford bench (prime Cabernet Sauvignon terroir)
    polygon: [
      [-122.430, 38.445],
      [-122.385, 38.445],
      [-122.385, 38.478],
      [-122.430, 38.478],
      [-122.430, 38.445],
    ],
  },
  {
    id: "preset-mendoza",
    name: "Mendoza – Luján de Cuyo",
    country: "Argentina",
    cultivarHint: "Malbec",
    notes: "High-altitude desert viticulture with Andean snowmelt irrigation.",
    // Centered on the Agrelo / Perdriel vineyard zone (~950m elevation)
    polygon: [
      [-68.920, -33.085],
      [-68.875, -33.085],
      [-68.875, -33.050],
      [-68.920, -33.050],
      [-68.920, -33.085],
    ],
  },
  {
    id: "preset-stellenbosch",
    name: "Stellenbosch",
    country: "South Africa",
    cultivarHint: "Cabernet Sauvignon",
    notes: "Mountain slopes with maritime cooling from False Bay.",
    // Centered on the Helderberg / Stellenbosch Mountain vineyard slopes
    polygon: [
      [18.840, -33.955],
      [18.890, -33.955],
      [18.890, -33.920],
      [18.840, -33.920],
      [18.840, -33.955],
    ],
  },
  {
    id: "preset-colchagua",
    name: "Colchagua Valley",
    country: "Chile",
    cultivarHint: "Carmenère",
    notes: "Coastal range influence with warm days and cool Pacific nights.",
    // Centered on the vineyard area around Santa Cruz / Apalta (prime Carmenère terroir)
    polygon: [
      [-71.390, -34.645],
      [-71.340, -34.645],
      [-71.340, -34.610],
      [-71.390, -34.610],
      [-71.390, -34.645],
    ],
  },
  {
    id: "preset-wachau",
    name: "Wachau",
    country: "Austria",
    cultivarHint: "Grüner Veltliner",
    notes: "Danube terraces with steep primary rock soils and Pannonian warmth.",
    // Centered on the terraced vineyards between Spitz and Dürnstein (north bank of Danube)
    polygon: [
      [15.415, 48.375],
      [15.460, 48.375],
      [15.460, 48.400],
      [15.415, 48.400],
      [15.415, 48.375],
    ],
  },
  {
    id: "preset-tokaj",
    name: "Tokaj",
    country: "Hungary",
    cultivarHint: "Furmint",
    notes: "Volcanic soils with botrytis-friendly autumn fog from river confluence.",
    // Centered on the vineyard slopes around Mád and Tarcal (heart of Tokaj)
    polygon: [
      [21.290, 48.180],
      [21.340, 48.180],
      [21.340, 48.210],
      [21.290, 48.210],
      [21.290, 48.180],
    ],
  },
];
