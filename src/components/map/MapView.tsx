import { registerVisibleMap } from "@/features/chatbot/mapActions";
import { MapActivityContext } from "./MapActivityContext";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MapContainer, Pane, TileLayer, useMap } from "react-leaflet";
import type { Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import "@tomickigrzegorz/leaflet-rotate";
import "@tomickigrzegorz/leaflet-rotate/css";
import { useBasemaps } from "@/hooks/useBasemaps";
import FullscreenControl from "@/components/map/FullscreenControl";
import RotationCompassControl from "@/components/map/RotationCompassControl";
import MapHeightResizeHandle from "@/components/map/MapHeightResizeHandle";
import ImageryAttribution from "@/components/map/ImageryAttribution";
import HistoricalImageryControl, { HistoricalAoiClipController } from "./HistoricalImageryControl";
import ZoomScaleControl from "@/components/map/ZoomScaleControl";
import MapExportControl from "@/components/map/MapExportControl";
import type { MapExportAction } from "@/components/map/MapExportControl";
import { BasemapContext } from "@/components/map/BasemapContext";
import {
  BASEMAP_REFERENCE_PANE,
  BASEMAP_REFERENCE_PANE_Z_INDEX,
  RESULT_PANE,
  RESULT_PANE_Z_INDEX,
} from "@/config/mapPanes";
import { HIGH_DETAIL_MAX_ZOOM } from "@/config/mapZoom";
import { SATELLITE_BASEMAP_IDS } from "@/config/satelliteBasemapGroups";
import { safeMapCenter, safeMapZoom, safeTileSize, safeZoomOffset } from "./mapViewValidation";
import { createBasemapMapKitLayer, isMapKitBasemap } from "@/services/appleMapKit";
import type { BasemapDefinition } from "@/types/map";

import GlobeView, { type GlobeLayer } from "./GlobeView";
import { GlobeLayerBridge, LeafletUserLocation } from "./GlobeLayerBridge";
import UserLocationControl from "./UserLocationControl";
import { useGlobeQuery, writeGlobeQuery } from "./globe3d/query";
import { useI18nStore } from "@/hooks/useI18nStore";
import "./globe3d/globe.css";

const INDONESIA_CENTER: [number, number] = [-2.5, 118];
const INDONESIA_ZOOM = 5;

interface Props {
  id: string;
  children?: ReactNode;
  onMapReady?: (map: LeafletMap) => void;
  center?: [number, number];
  zoom?: number;
  maxZoom?: number;
  className?: string;
  /** Optional ancestor to fullscreen when sibling overlays must stay visible. */
  fullscreenTarget?: () => HTMLElement | null;
  /** Render the shared 3D/globe shortcut for this map instance. */
  showGlobeControl?: boolean;
  /** Analysis date used to select an Esri Wayback snapshot for the basemap. */
  historicalDate?: string;
  /** Optional AOI used to clip the historical basemap to the selected area. */
  historicalAoi?: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
  /** Use Leaflet's canvas renderer for dense point layers such as hotspots. */
  preferCanvas?: boolean;
  /** Restrict map export actions when only selected formats apply to this layer. */
  exportActions?: MapExportAction[];
}

/** Default basemap drawn by Apple MapKit JS (no tile URL). */
function MapKitBasemap({ basemap }: { basemap: BasemapDefinition }) {
  const map = useMap();
  const language = useI18nStore((s) => s.language);
  useEffect(() => {
    const layer = createBasemapMapKitLayer(basemap, "savegeo-basemap-layer savegeo-satellite-imagery-layer", language).addTo(map);
    return () => { if (map.hasLayer(layer)) map.removeLayer(layer); };
  }, [basemap, language, map]);
  return null;
}

function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(el);
    // Also invalidate once after mount - tab/module switches can render the
    // map while its container is display:none, which freezes tile sizing.
    const t = setTimeout(() => map.invalidateSize(), 150);
    return () => {
      observer.disconnect();
      clearTimeout(t);
    };
  }, [map]);
  return null;
}

function ChatMapRegistration() {
  const map = useMap();
  const active = useContext(MapActivityContext);
  useEffect(() => registerVisibleMap(map, active), [map, active]);
  return null;
}

function ReadyNotifier({ onMapReady }: { onMapReady?: (map: LeafletMap) => void }) {
  const map = useMap();
  const firedRef = useRef(false);
  useEffect(() => {
    if (firedRef.current) return;
    firedRef.current = true;
    onMapReady?.(map);
  }, [map, onMapReady]);
  return null;
}

/**
 * Creates the dedicated result-tile pane once per map, before any child can
 * try to render into it - see config/mapPanes.ts for why this exists.
 */
function ResultPaneSetup() {
  const map = useMap();
  useEffect(() => {
    if (!map.getPane(RESULT_PANE)) {
      const pane = map.createPane(RESULT_PANE);
      pane.style.zIndex = String(RESULT_PANE_Z_INDEX);
      pane.style.pointerEvents = "none";
    }
  }, [map]);
  return null;
}

/**
 * Shared Leaflet shell used by every module (AOI picker, result map,
 * disaster map, LC-change before/after maps). Satellite is always the
 * default base layer - see BasemapSwitcher / config/basemaps.ts.
 */
export default function MapView({ id, children, onMapReady, center, zoom, maxZoom, className, fullscreenTarget, showGlobeControl = true, historicalDate, historicalAoi, preferCanvas = false, exportActions }: Props) {
  const mapShellRef = useRef<HTMLDivElement>(null);
  const t = useI18nStore((state) => state.t);
  const { basemaps } = useBasemaps();
  const query = useGlobeQuery();
  const active = useContext(MapActivityContext);
  const globe = active && (query.get("view") === "3d" || query.get("view") === "globe");
  const [globeLayers, setGlobeLayers] = useState<GlobeLayer[]>([]);
  const globeAoi = globeLayers.find((layer) => layer.type === "geojson" && layer.data.type === "Feature" && ["Polygon", "MultiPolygon"].includes(layer.data.geometry.type));
  const analysisLayers = useMemo(() => globeLayers.filter(layer => layer !== globeAoi), [globeLayers, globeAoi]);
  const defaultBasemap = basemaps.find(b => b.id === query.get("basemap")) ?? basemaps.find((b) => b.isDefault) ?? basemaps[0];
  const zoomCeilings = [maxZoom, defaultBasemap?.maxZoom]
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0);
  const effectiveMaxZoom = Math.min(22, Math.max(HIGH_DETAIL_MAX_ZOOM, ...zoomCeilings));
  const defaultMaxNativeZoom = safeMapZoom(defaultBasemap?.maxNativeZoom ?? defaultBasemap?.maxZoom, effectiveMaxZoom, effectiveMaxZoom);
  const defaultTileSize = safeTileSize(defaultBasemap?.tileSize);
  const defaultZoomOffset = safeZoomOffset(defaultBasemap?.zoomOffset);
  const safeCenter = safeMapCenter(center, INDONESIA_CENTER);
  const safeZoom = safeMapZoom(zoom, effectiveMaxZoom, INDONESIA_ZOOM);

  // Tracks which basemap this map instance is showing, for ImageryAttribution
  // (satellite capture-date lookup) - defaults to whatever's actually
  // rendered below even when no <BasemapSwitcher/> child is present to write
  // it explicitly (e.g. SwipeCompareMap never renders one).
  const [activeBasemapId, setActiveBasemapId] = useState<string | null>(null);
  const [historicalImageryDate, setHistoricalImageryDate] = useState<string | null>(null);
  useEffect(() => {
    if (defaultBasemap && activeBasemapId === null) setActiveBasemapId(defaultBasemap.id);
  }, [defaultBasemap, activeBasemapId]);

  return (
    <div ref={mapShellRef} className="map-view-shell"><div className={globe ? "map-flat-hidden" : ""}><BasemapContext.Provider value={{ activeBasemapId, setActiveBasemapId, historicalImageryDate, setHistoricalImageryDate }}>
      <MapContainer
        id={id}
        center={safeCenter}
        zoom={safeZoom}
        maxZoom={effectiveMaxZoom}
        rotate
        bearing={0}
        dragRotate
        touchRotate
        shiftKeyRotate
        rotateClockwise
        preferCanvas={preferCanvas}
        className={className ?? "savegeo-map"}
      >
        <Pane name={BASEMAP_REFERENCE_PANE} style={{ zIndex: BASEMAP_REFERENCE_PANE_Z_INDEX, pointerEvents: "none" }} />
        {defaultBasemap && isMapKitBasemap(defaultBasemap) && <MapKitBasemap basemap={defaultBasemap} />}
        {defaultBasemap && !isMapKitBasemap(defaultBasemap) && (
          <>
            <TileLayer
              url={defaultBasemap.url}
              attribution={defaultBasemap.attribution}
              tileSize={defaultTileSize}
              zoomOffset={defaultZoomOffset}
              maxNativeZoom={defaultMaxNativeZoom}
              maxZoom={effectiveMaxZoom}
              className={`savegeo-basemap-layer${SATELLITE_BASEMAP_IDS.has(defaultBasemap.id) ? " savegeo-satellite-imagery-layer" : ""}`}
            />
            {defaultBasemap.overlayUrl && (
              <TileLayer
                url={defaultBasemap.overlayUrl}
                attribution={defaultBasemap.overlayAttribution}
                maxNativeZoom={safeMapZoom(defaultBasemap.overlayMaxNativeZoom ?? defaultMaxNativeZoom, effectiveMaxZoom, effectiveMaxZoom)}
                maxZoom={effectiveMaxZoom}
                className="savegeo-basemap-layer"
                pane={BASEMAP_REFERENCE_PANE}
              />
            )}
          </>
        )}
        <GlobeLayerBridge enabled={globe} onLayers={setGlobeLayers} />
        {active && <LeafletUserLocation active={!globe} />}
        <InvalidateOnResize />
        <ReadyNotifier onMapReady={onMapReady} />
        <ResultPaneSetup />
        <ChatMapRegistration />
        <Pane name="historical-imagery" style={{ zIndex: 250, pointerEvents: "none" }} />
        <FullscreenControl fullscreenTarget={fullscreenTarget} />
        <RotationCompassControl />
        <ZoomScaleControl />
        <MapExportControl mapTitle={id} enabled={active && !globe} actions={exportActions} />
        <ImageryAttribution />
        <HistoricalImageryControl enabled={active && !globe} targetDate={historicalDate} />
        {historicalAoi && <HistoricalAoiClipController aoi={historicalAoi} />}
        {children}
      </MapContainer>
    </BasemapContext.Provider></div>
    {globe ? <div className="map-globe-overlay"><GlobeView id={`${id}-globe`} basemapId={activeBasemapId ?? undefined} center={center} zoom={zoom} aoi={globeAoi?.type === "geojson" && globeAoi.data.type === "Feature" ? globeAoi.data : null} layers={analysisLayers} onViewChange={() => writeGlobeQuery({ view: "single" })} onBasemapChange={setActiveBasemapId} /></div> :
      active && <div className="map-flat-controls">{showGlobeControl && <button type="button" onClick={() => writeGlobeQuery({ view: "3d" }, true)} aria-label={t("map.switchToGlobe")} title={t("map.switchToGlobe")}>3D</button>}<UserLocationControl /></div>}
      <MapHeightResizeHandle mapShellRef={mapShellRef} />
    </div>
  );
}
