"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import MapboxDraw from "@mapbox/mapbox-gl-draw";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { PolygonLayer, ScatterplotLayer } from "@deck.gl/layers";
import type { Feature, Polygon } from "geojson";

import type { PresetRegion } from "@/lib/presets";
import type { LonLat, Region } from "@/lib/types";

type MapStyleMode = "satellite" | "light";
type TimelineMode = "true-colour" | "vegetation";

interface VineyardMapProps {
  regions: Region[];
  selectedRegionId: string | null;
  activePolygon: LonLat[];
  inferredZones: Array<{
    id: string;
    polygon: LonLat[];
    vineyard_likelihood: number;
    classification: "likely_vineyard" | "uncertain" | "unlikely_vineyard";
    source: "llm" | "rules_fallback";
  }>;
  mapStyle: MapStyleMode;
  presetRegions: PresetRegion[];
  selectedPresetId: string | null;
  onPresetPick: (presetId: string) => void;
  onPolygonChange: (polygon: LonLat[]) => void;
  /** ISO date string (YYYY-MM-DD) for the NASA GIBS overlay, or null to hide */
  timelineDate?: string | null;
  timelineMode?: TimelineMode;
}

interface RegionPoint {
  id: string;
  name: string;
  position: [number, number];
  selected: boolean;
}

interface PresetPolygon {
  id: string;
  polygon: LonLat[];
  selected: boolean;
}

const LIGHT_STYLE = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
const SATELLITE_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    satellite: {
      type: "raster",
      tiles: ["https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      attribution: "Source: Esri World Imagery",
    },
  },
  layers: [
    {
      id: "satellite",
      type: "raster",
      source: "satellite",
    },
  ],
};

function centroid(polygon: LonLat[]): [number, number] {
  const total = polygon.reduce(
    (acc, point) => {
      acc[0] += point[0];
      acc[1] += point[1];
      return acc;
    },
    [0, 0],
  );
  return [total[0] / polygon.length, total[1] / polygon.length];
}

function asDrawFeature(polygon: LonLat[]): Feature<Polygon> {
  const coordinates = polygon.length > 0 ? [...polygon] : [];
  if (coordinates.length > 0 && (coordinates[0][0] !== coordinates.at(-1)?.[0] || coordinates[0][1] !== coordinates.at(-1)?.[1])) {
    coordinates.push(coordinates[0]);
  }
  return {
    id: "active-polygon",
    type: "Feature",
    geometry: {
      type: "Polygon",
      coordinates: [coordinates],
    },
    properties: {},
  };
}

const GIBS_SOURCE_ID = "gibs-timeline";
const GIBS_LAYER_ID  = "gibs-timeline";

/**
 * Deck.gl overlay ids, in render order (bottom to top).
 *
 * The overlay is interleaved, so these become real MapLibre layers. Without an
 * explicit beforeId they land on top of the whole stack and the region polygons
 * cover roads and place names. Everything is anchored below the first symbol
 * layer instead, which keeps basemap labels legible through the translucent fill.
 */
const DECK_LAYER_IDS = [
  "region-points",
  "active-polygon-overlay",
  "preset-regions-overlay",
  "inferred-vineyard-zones-overlay",
] as const;

/** Id of the first symbol (label) layer, or undefined for label-less styles. */
function firstSymbolLayerId(map: maplibregl.Map): string | undefined {
  return map.getStyle().layers?.find((l) => l.type === "symbol")?.id;
}

/**
 * MapboxOverlay reads `beforeId` off each layer at runtime (LayerOverlayProps
 * in @deck.gl/mapbox) but the type is not re-exported and is absent from the
 * layer prop types, so it is spread in from a typed local instead of cast.
 */
type LayerAnchor = { beforeId?: string };

/**
 * Where the GIBS raster belongs: under the deck vectors when they exist, so a
 * timeline change cannot re-insert the raster on top of the region polygons.
 */
function gibsBeforeId(map: maplibregl.Map): string | undefined {
  const firstDeck = DECK_LAYER_IDS.find((id) => map.getLayer(id));
  return firstDeck ?? firstSymbolLayerId(map);
}

function gibsTileUrl(date: string, mode: TimelineMode): string {
  // NASA GIBS WMTS: free, no API key, daily coverage
  const layer =
    mode === "vegetation"
      ? "MODIS_Terra_CorrectedReflectance_Bands721"   // false-colour: vegetation shows red
      : "MODIS_Terra_CorrectedReflectance_TrueColor"; // natural colour
  return `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/${date}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`;
}

export default function VineyardMap({
  regions,
  selectedRegionId,
  activePolygon,
  inferredZones,
  mapStyle,
  presetRegions,
  selectedPresetId,
  onPresetPick,
  onPolygonChange,
  timelineDate = null,
  timelineMode = "true-colour",
}: VineyardMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const drawRef = useRef<MapboxDraw | null>(null);
  const drawReadyRef = useRef(false);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  // Layer ids are only queryable once the style has loaded, and the map is
  // rebuilt whenever mapStyle changes, so this resets with it.
  const [styleReady, setStyleReady] = useState(false);

  const regionPoints = useMemo<RegionPoint[]>(
    () =>
      regions
        .filter((region) => region.polygon.length > 0)
        .map((region) => ({
          id: region.id,
          name: region.name,
          position: centroid(region.polygon),
          selected: region.id === selectedRegionId,
        })),
    [regions, selectedRegionId],
  );

  const presetPolygons = useMemo<PresetPolygon[]>(
    () =>
      presetRegions.map((preset) => ({
        id: preset.id,
        polygon: preset.polygon,
        selected: preset.id === selectedPresetId,
      })),
    [presetRegions, selectedPresetId],
  );

  useEffect(() => {
    if (!containerRef.current || mapRef.current) {
      return;
    }

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: mapStyle === "satellite" ? SATELLITE_STYLE : LIGHT_STYLE,
      center: [14.5, 41.9],
      zoom: 4,
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

    const draw = new MapboxDraw({
      displayControlsDefault: false,
      controls: {
        polygon: true,
        trash: true,
      },
      defaultMode: "draw_polygon",
    });

    map.on("load", () => {
      map.addControl(draw as unknown as maplibregl.IControl, "top-left");
      drawRef.current = draw;
      drawReadyRef.current = true;
      setStyleReady(true);

      const updateSelection = () => {
        if (!drawReadyRef.current) {
          return;
        }
        const all = draw.getAll();
        const feature = all.features[0];
        if (!feature || feature.geometry.type !== "Polygon") {
          onPolygonChange([]);
          return;
        }
        const polygon = feature.geometry.coordinates[0].map((coord) => [coord[0], coord[1]] as LonLat);
        onPolygonChange(polygon);
      };

      map.on("draw.create", updateSelection);
      map.on("draw.update", updateSelection);
      map.on("draw.delete", () => onPolygonChange([]));
    });

    const overlay = new MapboxOverlay({
      interleaved: true,
      layers: [],
    });
    map.addControl(overlay as unknown as maplibregl.IControl);

    mapRef.current = map;
    overlayRef.current = overlay;

    return () => {
      drawReadyRef.current = false;
      setStyleReady(false);
      overlay.finalize();
      map.remove();
      mapRef.current = null;
      drawRef.current = null;
      overlayRef.current = null;
    };
  }, [mapStyle, onPolygonChange]);

  useEffect(() => {
    const draw = drawRef.current;
    if (!draw || !drawReadyRef.current) {
      return;
    }

    const all = draw.getAll();
    for (const feature of all.features) {
      if (feature.id) {
        draw.delete(String(feature.id));
      }
    }

    if (activePolygon.length >= 3) {
      draw.add(asDrawFeature(activePolygon));
    }
  }, [activePolygon]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || activePolygon.length < 3) {
      return;
    }

    const lons = activePolygon.map((p) => p[0]);
    const lats = activePolygon.map((p) => p[1]);
    const bounds = new maplibregl.LngLatBounds(
      [Math.min(...lons), Math.min(...lats)],
      [Math.max(...lons), Math.max(...lats)],
    );
    map.fitBounds(bounds, { padding: 40, duration: 600, maxZoom: 13 });
  }, [activePolygon]);

  // ── NASA GIBS timeline overlay ───────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    function applyGibs() {
      if (!map) return;
      if (map.getLayer(GIBS_LAYER_ID))  map.removeLayer(GIBS_LAYER_ID);
      if (map.getSource(GIBS_SOURCE_ID)) map.removeSource(GIBS_SOURCE_ID);
      if (!timelineDate) return;

      map.addSource(GIBS_SOURCE_ID, {
        type: "raster",
        tiles: [gibsTileUrl(timelineDate, timelineMode)],
        tileSize: 256,
        attribution: "Imagery: NASA GIBS / Terra MODIS",
      });
      map.addLayer(
        { id: GIBS_LAYER_ID, type: "raster", source: GIBS_SOURCE_ID,
          paint: { "raster-opacity": 0.82 } },
        // Below the region polygons, and below labels so they stay on top.
        gibsBeforeId(map),
      );
    }

    if (map.isStyleLoaded()) {
      applyGibs();
    } else {
      map.once("load", applyGibs);
    }

    return () => {
      const m = mapRef.current;
      if (!m) return;
      if (m.getLayer(GIBS_LAYER_ID))  m.removeLayer(GIBS_LAYER_ID);
      if (m.getSource(GIBS_SOURCE_ID)) m.removeSource(GIBS_SOURCE_ID);
    };
  }, [timelineDate, timelineMode]);

  // ── Deck.gl vector overlays ───────────────────────────────────────────────
  useEffect(() => {
    const overlay = overlayRef.current;
    const map = mapRef.current;
    if (!overlay || !map || !styleReady) {
      return;
    }

    // Undefined on the satellite style, which has no symbol layers. Deck then
    // falls back to appending on top, which is correct when there is nothing
    // to sit beneath.
    const anchor: LayerAnchor = { beforeId: firstSymbolLayerId(map) };

    const layers = [
      new ScatterplotLayer<RegionPoint>({
        id: "region-points",
        ...anchor,
        data: regionPoints,
        pickable: false,
        radiusMinPixels: 5,
        radiusMaxPixels: 18,
        getPosition: (d) => d.position,
        getFillColor: (d) => (d.selected ? [68, 98, 74, 240] : [230, 168, 59, 220]),
        getLineColor: [50, 50, 50, 200],
        getLineWidth: 1,
      }),
      new PolygonLayer<LonLat[]>({
        id: "active-polygon-overlay",
        ...anchor,
        data: activePolygon.length >= 3 ? [activePolygon] : [],
        getPolygon: (d) => d,
        stroked: true,
        filled: true,
        getLineColor: [68, 98, 74, 255],
        getFillColor: [68, 98, 74, 55],
        lineWidthMinPixels: 2,
      }),
      new PolygonLayer<PresetPolygon>({
        id: "preset-regions-overlay",
        ...anchor,
        data: presetPolygons,
        pickable: true,
        getPolygon: (d) => d.polygon,
        stroked: true,
        filled: true,
        getLineColor: (d) => (d.selected ? [230, 168, 59, 255] : [255, 255, 255, 180]),
        getFillColor: (d) => (d.selected ? [230, 168, 59, 90] : [255, 255, 255, 30]),
        lineWidthMinPixels: 2,
        onClick: (info) => {
          if (info.object) {
            onPresetPick(info.object.id);
          }
        },
      }),
      new PolygonLayer<VineyardMapProps["inferredZones"][number]>({
        id: "inferred-vineyard-zones-overlay",
        ...anchor,
        data: inferredZones,
        pickable: false,
        stroked: true,
        filled: true,
        getPolygon: (d) => d.polygon,
        getLineColor: (d) =>
          d.classification === "likely_vineyard"
            ? [20, 125, 80, 255]
            : d.classification === "uncertain"
              ? [194, 118, 26, 255]
              : [160, 50, 50, 220],
        getFillColor: (d) =>
          d.classification === "likely_vineyard"
            ? [20, 125, 80, 70]
            : d.classification === "uncertain"
              ? [194, 118, 26, 58]
              : [160, 50, 50, 45],
        lineWidthMinPixels: 2,
      }),
    ];

    overlay.setProps({ layers });
  }, [
    regionPoints,
    activePolygon,
    presetPolygons,
    inferredZones,
    onPresetPick,
    styleReady,
  ]);

  return (
    <div className="map-shell">
      <div ref={containerRef} className="h-full w-full" />
      <div className="map-hint">
        Click a preset polygon or use the draw tool to define your own region.
      </div>
      <div className="map-legend">
        <div className="font-semibold uppercase tracking-wide text-slate-600">Inferred vineyard zones</div>
        <div className="mt-1 flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-full bg-emerald-700" />
          Likely
          <span className="inline-block h-2 w-2 rounded-full bg-amber-700" />
          Uncertain
          <span className="inline-block h-2 w-2 rounded-full bg-red-700" />
          Low likelihood
        </div>
      </div>
    </div>
  );
}
