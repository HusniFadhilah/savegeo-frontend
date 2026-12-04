import { useEffect, useRef, useState } from "react";
import { GeoJSON, TileLayer, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import { nativeZoomForResolution, HIGH_DETAIL_MAX_ZOOM } from "@/config/mapZoom";
import MapView from "@/components/map/MapView";
import MapCursorPosition from "@/components/map/MapCursorPosition";
import BasemapSwitcher from "@/components/map/BasemapSwitcher";
import LayerOpacityControl from "@/components/map/LayerOpacityControl";
import MapLegend from "@/components/map/MapLegend";
import RetryProgressButton from "@/components/ui/RetryProgressButton";
import SwipeCompareMap, { type SwipeOrientation } from "@/components/map/SwipeCompareMap";
import { identifyLandCoverPoint } from "../api";
import type { AoiFeature, MapLegendEntry } from "@/types/map";
import type { ChangeMapMode, LcChangeMapResponse, LcDataset, LcIdentifyResponse, LcYearResult } from "../types";
import { translateLulcClass } from "../utils";
import { RESULT_PANE } from "@/config/mapPanes";
import { formatNumber, useI18nStore } from "@/hooks/useI18nStore";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";

type ViewMode = "split" | "swipe";

const AOI_STYLE = { color: "#ef4444", weight: 2, fillOpacity: 0.06 };

function translateQualityNote(note: string, language: string, t: (key: string, params?: Record<string, string | number>) => string) {
  if (language !== "en") return note;
  return note
    .replace(
      "Classifier dilatih dari label referensi 30 m; akurasi independen 10 m belum tersedia.",
      t("lc.quality.classifier"),
    )
    .replace(
      "Tiga classifier (gabungan, optik, SAR) dilatih dari sampel referensi 30 m yang sama; akurasi independen belum tersedia.",
      t("lc.quality.fusion"),
    )
    .replace(
      "Validasi lokal independen belum tersedia.",
      t("lc.quality.noLocalValidation"),
    )
    .replace(
      /Statistik AOI besar dihitung pada grid (\d+) m; peta tetap memakai resolusi sumber (\d+) m\./g,
      (_match, scale: string, nativeScale: string) => t("lc.quality.largeAoiGrid", { scale, nativeScale }),
    );
}

function FitToAoi({ aoi }: { aoi: AoiFeature | null }) {
  const map = useMap();
  useEffect(() => {
    if (!aoi) return;
    const bounds = L.geoJSON(aoi as GeoJSON.Feature).getBounds();
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [28, 28], maxZoom: 12 });
  }, [aoi, map]);
  return null;
}

function MapClickInspector({ onClick }: { onClick: (latitude: number, longitude: number) => void }) {
  useMapEvents({
    click: (event) => onClick(event.latlng.lat, event.latlng.lng),
  });
  return null;
}

function classLegend(classes: LcYearResult["classes"] | undefined): MapLegendEntry[] {
  if (!classes) return [];
  return Object.entries(classes)
    .sort((a, b) => (b[1].percentage || 0) - (a[1].percentage || 0))
    .map(([name, cls]) => ({
      color: cls.color,
      label: translateLulcClass(name),
      value: `${cls.percentage.toFixed(1)}%`,
    }));
}

interface Props {
  aoi: AoiFeature | null;
  dataset: LcDataset;
  yearA: number | null;
  yearB: number | null;
  yearData: Record<number, LcYearResult>;
  mode: ChangeMapMode;
  onModeChange: (m: ChangeMapMode) => void;
  changeMapData: LcChangeMapResponse | null;
  changeMapLoading: boolean;
  changeMapError: string | null;
  onRetryChangeMap?: () => Promise<boolean | void>;
  startMonth?: number;
  endMonth?: number;
  startDateA?: string;
  endDateA?: string;
  startDateB?: string;
  endDateB?: string;
  dwProbabilityThreshold?: number;
}

/**
 * Two side-by-side Leaflet maps (before = yearA, after = yearB), each its
 * own MapView instance per the app's shared map primitives. AOI editing now
 * happens in the module-level AOI modal; these maps focus on preview/results.
 */
export default function BeforeAfterMaps({
  aoi,
  dataset,
  yearA,
  yearB,
  yearData,
  mode,
  onModeChange,
  changeMapData,
  changeMapLoading,
  changeMapError,
  onRetryChangeMap,
  startMonth = 1,
  endMonth = 12,
  startDateA,
  endDateA,
  startDateB,
  endDateB,
  dwProbabilityThreshold,
}: Props) {
  const { t, language } = useI18nStore();
  const c = useBilingualCopy();
  const beforeTile = (yearA != null ? yearData[yearA]?.tile_url : null) ?? changeMapData?.from_tile_url ?? null;
  const afterRawTile = (yearB != null ? yearData[yearB]?.tile_url : null) ?? changeMapData?.to_tile_url ?? null;
  const afterTile = mode === "destination" ? changeMapData?.destination_tile_url ?? afterRawTile : afterRawTile;
  const swipeAfterTile = mode === "changed" ? changeMapData?.changed_tile_url ?? afterTile : afterTile;

  const beforeNativeZoom = nativeZoomForResolution(Number.parseFloat(String(yearA != null ? yearData[yearA]?.resolution ?? changeMapData?.resolution : changeMapData?.resolution)));
  const afterNativeZoom = nativeZoomForResolution(Number.parseFloat(String(yearB != null ? yearData[yearB]?.resolution ?? changeMapData?.resolution : changeMapData?.resolution)));

  const beforeLegend = classLegend(yearA != null ? yearData[yearA]?.classes : undefined);
  const afterLegend = classLegend(yearB != null ? yearData[yearB]?.classes : undefined);

  const [view, setView] = useState<ViewMode>("swipe");
  const [swipeOrientation, setSwipeOrientation] = useState<SwipeOrientation>("vertical");
  const [opacity, setOpacity] = useState(0.88);
  const [inspectResults, setInspectResults] = useState<LcIdentifyResponse[]>([]);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const inspectRequestRef = useRef(0);

  const handleMapClick = async (latitude: number, longitude: number) => {
    if (!aoi || yearA == null || yearB == null) return;
    const requestId = ++inspectRequestRef.current;
    setInspectLoading(true);
    setInspectError(null);
    try {
      const base = {
        aoi: { geojson: aoi as GeoJSON.Feature },
        dataset,
        latitude,
        longitude,
        start_month: startMonth,
        end_month: endMonth,
        ...(dwProbabilityThreshold != null ? { dw_probability_threshold: dwProbabilityThreshold } : {}),
      };
      const results = await Promise.all([
        identifyLandCoverPoint({
          ...base,
          year: yearA,
          ...(startDateA && endDateA ? { start_date: startDateA, end_date: endDateA } : {}),
        }),
        identifyLandCoverPoint({
          ...base,
          year: yearB,
          ...(startDateB && endDateB ? { start_date: startDateB, end_date: endDateB } : {}),
        }),
      ]);
      if (requestId === inspectRequestRef.current) setInspectResults(results);
    } catch (error) {
      if (requestId === inspectRequestRef.current) {
        setInspectResults([]);
        setInspectError(error instanceof Error ? error.message : t("lc.inspectError"));
      }
    } finally {
      if (requestId === inspectRequestRef.current) setInspectLoading(false);
    }
  };

  const formatArea = (value: number | null) =>
    value == null ? "-" : `${formatNumber(value, language, { maximumFractionDigits: 2 })} ha`;

  return (
    <div>
      {[yearA, yearB].map((year) => year != null && yearData[year]?.quality_note ? <p className="alert alert-info py-2 small" key={year}>{year}: {translateQualityNote(yearData[year].quality_note!, language, t)} · {yearData[year].model_version}</p> : null)}
      <div className="d-flex align-items-center gap-2 flex-wrap mb-2">
        <p className="text-muted mb-0 me-auto" style={{ fontSize: ".8rem" }}>
          <i className="fas fa-info-circle" /> {view === "split" ? t("lc.left") : t("lc.before")} = {t("lc.startYear")} (
          {yearA ?? "-"}) · {view === "split" ? t("lc.right") : t("lc.after")} = {t("lc.endYear")} ({yearB ?? "-"})
        </p>
        <div className="btn-group btn-group-sm" role="group" aria-label={t("lc.mapDisplay")}>
          <button
            type="button"
            className={`btn btn-outline-secondary ${view === "split" ? "active" : ""}`}
            onClick={() => setView("split")}
          >
            <i className="fas fa-columns" /> {t("lc.sideBySide")}
          </button>
          <button
            type="button"
            className={`btn btn-outline-secondary ${view === "swipe" ? "active" : ""}`}
            onClick={() => setView("swipe")}
          >
            <i className="fas fa-arrows-alt-h" /> {t("lc.rangeSlider")}
          </button>
        </div>
        <div className="btn-group btn-group-sm" role="group" aria-label={t("lc.changeMapMode")}>
          <button
            type="button"
            className={`btn btn-outline-success ${mode === "normal" ? "active" : ""}`}
            onClick={() => onModeChange("normal")}
          >
            <i className="fas fa-map" /> {t("lc.yearClasses")}
          </button>
          <button
            type="button"
            className={`btn btn-outline-success ${mode === "changed" ? "active" : ""}`}
            onClick={() => onModeChange("changed")}
          >
            <i className="fas fa-highlighter" /> {t("lc.changedArea")}
          </button>
          <button
            type="button"
            className={`btn btn-outline-success ${mode === "destination" ? "active" : ""}`}
            onClick={() => onModeChange("destination")}
          >
            <i className="fas fa-layer-group" /> {t("lc.destinationClasses")}
          </button>
        </div>
      </div>

      {changeMapLoading && (
        <div className="alert alert-info py-2 mb-2" style={{ fontSize: ".82rem" }}>
          <i className="fas fa-spinner fa-spin" /> {c(`Memuat peta perubahan ${yearA}–${yearB}…`, `Loading the ${yearA}–${yearB} change map…`)}
        </div>
      )}
      {changeMapError && (
        <div className="alert alert-warning py-2 mb-2 d-flex align-items-center justify-content-between gap-2" style={{ fontSize: ".82rem" }} role="alert">
          <span>{changeMapError}</span>
          {onRetryChangeMap && <RetryProgressButton className="btn btn-sm btn-outline-warning text-nowrap" disabled={changeMapLoading} onRetry={onRetryChangeMap} label={t("admin.retry")} title={c("Coba lagi memuat peta perubahan", "Retry loading the change map")} successLabel={c("Selesai", "Done")} failureLabel={c("Gagal", "Failed")} estimateLabel={c("perkiraan", "estimate")} />}
        </div>
      )}
      {(inspectLoading || inspectError || inspectResults.length > 0) && (
        <div className="lc-map-inspector mb-2" role="status">
          <div className="lc-map-inspector-heading">
            <strong><i className="fas fa-location-dot" /> {t("lc.inspectorTitle")}</strong>
            {inspectLoading && <span><i className="fas fa-spinner fa-spin" /> {t("lc.readingClass")}</span>}
          </div>
          {inspectError && <div className="text-danger small">{inspectError}</div>}
          {!inspectLoading && !inspectError && (
            <div className="row g-2">
              {inspectResults.map((result) => (
                <div className="col-md-6" key={result.year}>
                  <div className="lc-map-inspector-result">
                    <span className="lc-map-inspector-year">{result.year}</span>
                    <strong>
                      {result.class_name ? translateLulcClass(result.class_name) : t("lc.noDataAtPoint")}
                    </strong>
                    <small>
                      {result.percentage != null
                        ? `${result.percentage.toFixed(1)}% dari 100% luas AOI · ${formatArea(result.area_ha)}`
                        : t("lc.pointOutsideAoi")}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {!changeMapLoading && !changeMapError && changeMapData && (
        <div className="alert alert-success py-2 mb-2" style={{ fontSize: ".82rem" }}>
          <i className="fas fa-check-circle" /> {t("lc.changedSummary")}:{" "}
          <strong>{formatNumber(Number(changeMapData.changed_area_ha || 0), language)} ha</strong> (
          {Number(changeMapData.changed_percentage || 0).toFixed(2)}%)
          <small className="d-block mt-1">
            {t("lc.comparisonGridHint", { resolution: changeMapData.resolution })}
          </small>
        </div>
      )}

      {view === "split" && (
        <div className="row g-2">
          <div className="col-md-6">
            <MapView id="lcChangeBeforeMap" showGlobeControl historicalDate={endDateA ?? (yearA != null ? `${yearA}-12-31` : undefined)}>
              <MapCursorPosition />
              <BasemapSwitcher />
              <LayerOpacityControl opacity={opacity} onChange={setOpacity} label={t("lc.mapOpacity")} />
              <MapClickInspector onClick={handleMapClick} />
              {aoi && <GeoJSON key={JSON.stringify(aoi.geometry)} data={aoi as GeoJSON.Feature} style={AOI_STYLE} />}
              {beforeTile && <TileLayer url={beforeTile}
                  maxNativeZoom={beforeNativeZoom} maxZoom={HIGH_DETAIL_MAX_ZOOM} opacity={opacity} attribution="Google Earth Engine" pane={RESULT_PANE} />}
              <FitToAoi aoi={aoi} />
            </MapView>
            <MapLegend title={t("lc.landCoverYear", { year: yearA ?? "" })} entries={beforeLegend} />
          </div>
          <div className="col-md-6">
            <MapView id="lcChangeAfterMap" showGlobeControl={false} historicalDate={endDateB ?? (yearB != null ? `${yearB}-12-31` : undefined)}>
              <MapCursorPosition />
              <BasemapSwitcher />
              <LayerOpacityControl opacity={opacity} onChange={setOpacity} label={t("lc.mapOpacity")} />
              <MapClickInspector onClick={handleMapClick} />
              {aoi && <GeoJSON key={JSON.stringify(aoi.geometry)} data={aoi as GeoJSON.Feature} style={AOI_STYLE} />}
              {afterTile && (
                <TileLayer
                  key={`${mode}-${afterTile}`}
                  url={afterTile}
                  maxNativeZoom={afterNativeZoom} maxZoom={HIGH_DETAIL_MAX_ZOOM}
                  opacity={opacity * (mode === "destination" ? 0.9 : 0.88)}
                  attribution="Google Earth Engine"
                  pane={RESULT_PANE}
                />
              )}
              {mode === "changed" && changeMapData?.changed_tile_url && (
                <TileLayer
                  key={`changed-${changeMapData.changed_tile_url}`}
                  url={changeMapData.changed_tile_url}
                  maxNativeZoom={afterNativeZoom} maxZoom={HIGH_DETAIL_MAX_ZOOM}
                  opacity={opacity * 0.78}
                  attribution="Google Earth Engine"
                  pane={RESULT_PANE}
                />
              )}
              <FitToAoi aoi={aoi} />
            </MapView>
            <MapLegend
              title={mode === "destination" ? `Kelas tujuan pada piksel berubah` : `Tutupan lahan ${yearB ?? ""}`}
              entries={mode === "changed" ? [{ color: "#ff1744", label: "Area berubah" }] : afterLegend}
            />
          </div>
        </div>
      )}

      {view === "swipe" && (
        <div>
          <SwipeCompareMap
            id="lcChangeSwipeMap"
            beforeUrl={beforeTile}
            afterUrl={swipeAfterTile}
            beforeLabel={`Tutupan lahan ${yearA ?? "-"}`}
            afterLabel={mode === "changed" ? "Area berubah" : mode === "destination" ? "Kelas tujuan" : `Tutupan lahan ${yearB ?? "-"}`}
            beforeMaxNativeZoom={beforeNativeZoom}
            afterMaxNativeZoom={afterNativeZoom}
            orientation={swipeOrientation}
            onOrientationChange={setSwipeOrientation}
            opacity={opacity}
            historicalDate={endDateB ?? endDateA ?? (yearB != null ? `${yearB}-12-31` : yearA != null ? `${yearA}-12-31` : undefined)}
            bounds={aoi ? L.geoJSON(aoi as GeoJSON.Feature).getBounds() : undefined}
            clipGeometry={aoi as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null}
          >
            <MapCursorPosition />
            <LayerOpacityControl opacity={opacity} onChange={setOpacity} label={t("lc.mapOpacity")} />
            <MapClickInspector onClick={handleMapClick} />
            {aoi && <GeoJSON key={JSON.stringify(aoi.geometry)} data={aoi as GeoJSON.Feature} style={AOI_STYLE} />}
            <FitToAoi aoi={aoi} />
          </SwipeCompareMap>
          <div className="row g-2 mt-1">
            <div className="col-md-6">
              <MapLegend title={`Tutupan lahan ${yearA ?? ""}`} entries={beforeLegend} />
            </div>
            <div className="col-md-6">
              <MapLegend
                title={mode === "destination" ? `Kelas tujuan pada piksel berubah` : `Tutupan lahan ${yearB ?? ""}`}
                entries={mode === "changed" ? [{ color: "#ff1744", label: "Area berubah" }] : afterLegend}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
