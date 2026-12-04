import { useCallback, useEffect, useState } from "react";
import { GeoJSON, TileLayer, WMSTileLayer, useMap } from "react-leaflet";
import L from "leaflet";
import MapView from "@/components/map/MapView";
import BasemapSwitcher from "@/components/map/BasemapSwitcher";
import AoiDrawingTools from "@/components/map/AoiDrawingTools";
import { useAoiStore } from "@/hooks/useAoiStore";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";
import RetryProgressButton from "@/components/ui/RetryProgressButton";
import { areaKm2, boundsFromGeoJSON } from "@/features/carbon/lib/geo";
import MapLegend from "@/components/map/MapLegend";
import { ApiError } from "@/services/apiClient";
import type { AoiFeature } from "@/types/map";
import { RESULT_PANE } from "@/config/mapPanes";
import {
  analyzeDisasterEvent,
  analyzeDemSlope,
  fetchBmkgAlerts,
  fetchDisasterSources,
} from "./api";
import type {
  BmkgAlert,
  DemSlopeResult,
  DisasterSourcesMap,
  DisasterEventMapResponse,
} from "./types";
import { toAoiPayload } from "./utils";
import { registerUiCommands } from "@/features/chatbot/uiCommandBus";
import AoiStatusCard from "./components/AoiStatusCard";
import SourceStatusPanel from "./components/SourceStatusPanel";
import BmkgAlerts from "./components/BmkgAlerts";
import DemSlopeControls from "./components/DemSlopeControls";

const SOURCE_OPACITY: Record<string, number> = {
  inarisk: 0.62,
  demnas: 0.48,
};

function FitToAoi({ aoi }: { aoi: AoiFeature | null }) {
  const map = useMap();
  useEffect(() => {
    if (!aoi) return;
    const bounds = L.geoJSON(aoi as unknown as GeoJSON.Feature).getBounds();
    if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 11 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aoi]);
  return null;
}

/**
 * Legacy "Additional Sources" module-tab entry point - still wired into
 * `pages/DashboardPage.tsx`'s module-tab system (`disaster` key), which is
 * out of this feature's file boundary and left untouched, so this component
 * must keep existing as the default export of this file.
 *
 * The full Disaster Intelligence Dashboard redesign now lives at the
 * dedicated `/pemetaan-bencana` route (`DisasterListPage.tsx` /
 * `DisasterDashboard.tsx`), which is now the home for the complete
 * per-event workflow. The 2026 Kalimantan fire panel uses the restored
 * `analyzeDisasterEvent` / `POST /disaster/event-map` flow for on-demand
 * dNBR, imagery, area, and hotspot analysis. What's left here is the 3
 * still-standalone sub-features (official
 * source status, BMKG alerts, DEM/slope) against a locally-drawn AOI, now
 * calling the same `/disaster/*` endpoints as user-authenticated requests
 * (see `api.ts` - the backend now gates them behind `get_current_user`).
 */
export default function DisasterModule() {
  const c = useBilingualCopy();
  const aoi = useAoiStore((s) => s.aoi?.feature ?? null);
  const aoiName = useAoiStore((s) => s.aoi?.name);
  const setAoi = useCallback((feature: AoiFeature | null) => {
    const bounds = feature ? boundsFromGeoJSON(feature) : null;
    useAoiStore
      .getState()
      .setAoi(
        feature
          ? {
              source: "drawn",
              name: "Poligon Kustom",
              feature,
              bounds,
              areaKm2: areaKm2(feature, bounds),
            }
          : null,
      );
  }, []);

  const [sources, setSources] = useState<DisasterSourcesMap | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesError, setSourcesError] = useState<string | null>(null);

  const [alerts, setAlerts] = useState<BmkgAlert[] | null>(null);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);

  const [eventResult, setEventResult] = useState<DisasterEventMapResponse | null>(null);
  const [eventLoading, setEventLoading] = useState(false);
  const [eventError, setEventError] = useState<string | null>(null);
  const [retryEventRequest, setRetryEventRequest] = useState<Parameters<typeof analyzeDisasterEvent>[0] | null>(null);
  const [lastAnalysis, setLastAnalysis] = useState<"dem" | "event">("dem");
  const [eventPeriod, setEventPeriod] = useState<Record<string, string> | null>(null);
  const [demResult, setDemResult] = useState<DemSlopeResult | null>(null);
  const [demLoading, setDemLoading] = useState(false);
  const [demError, setDemError] = useState<string | null>(null);

  useEffect(() => {
    setDemResult(null);
    setEventResult(null);
    setDemError(null);
    setEventError(null);
    setRetryEventRequest(null);
  }, [aoi]);

  function errorMessage(err: unknown, fallback: string): string {
    if (err instanceof ApiError) return err.message;
    return fallback;
  }

  async function handleLoadSources(retrying = false): Promise<boolean> {
    setSourcesLoading(true);
    if (!retrying) setSourcesError(null);
    try {
      const res = await fetchDisasterSources();
      setSources(res);
      if (retrying) window.setTimeout(() => setSourcesError(null), 1800);
      return true;
    } catch (err) {
      setSourcesError(errorMessage(err, "Terjadi kesalahan jaringan saat memuat sumber resmi."));
      return false;
    } finally {
      setSourcesLoading(false);
    }
  }

  async function handleLoadBmkg(retrying = false): Promise<boolean> {
    setAlertsLoading(true);
    if (!retrying) setAlertsError(null);
    try {
      const res = await fetchBmkgAlerts(20);
      setAlerts(res.alerts ?? []);
      if (retrying) window.setTimeout(() => setAlertsError(null), 1800);
      return true;
    } catch (err) {
      setAlertsError(errorMessage(err, "Terjadi kesalahan jaringan saat memuat peringatan BMKG."));
      return false;
    } finally {
      setAlertsLoading(false);
    }
  }

  async function handleLoadDem(retrying = false): Promise<boolean> {
    if (!aoi) {
      setDemError("Gambar AOI (poligon/kotak) di peta sebelum memuat DEM.");
      return false;
    }
    setLastAnalysis("dem");
    setEventResult(null);
    setDemLoading(true);
    if (!retrying) setDemError(null);
    try {
      const res = await analyzeDemSlope({ aoi: toAoiPayload(aoi), scale: 90 });
      setDemResult(res);
      if (retrying) window.setTimeout(() => setDemError(null), 1800);
      return true;
    } catch (err) {
      setDemError(errorMessage(err, "Terjadi kesalahan jaringan saat memuat DEM."));
      return false;
    } finally {
      setDemLoading(false);
    }
  }

  async function handleRetryEvent(retrying = false): Promise<boolean> {
    const request = retryEventRequest;
    if (!request || eventLoading) return false;
    setEventLoading(true);
    if (!retrying) setEventError(null);
    try {
      const res = await analyzeDisasterEvent(request);
      if (!res.success || !res.tile_url) throw new Error("Backend tidak menyediakan layer hasil analisis.");
      setEventResult(res);
      if (retrying) window.setTimeout(() => setEventError(null), 1800);
      return true;
    } catch (error) {
      setEventError(errorMessage(error, "Analisis bencana gagal. Periksa tanggal dan ketersediaan data."));
      return false;
    } finally {
      setEventLoading(false);
    }
  }

  useEffect(() =>
    registerUiCommands("disaster", {
      read: () => ({
        aoiExists: Boolean(aoi),
        sourcesLoaded: Boolean(sources),
        alertsLoaded: Boolean(alerts),
        hasResult:
          lastAnalysis === "event"
            ? Boolean(eventResult?.success && eventResult.tile_url)
            : Boolean(demResult),
        running: sourcesLoading || alertsLoading || demLoading || eventLoading,
        eventPeriod,
        error: lastAnalysis === "event" ? eventError : demError,
        result: { sources, alerts, dem: demResult, event: eventResult },
      }),
      execute: async ({ action, target, parameters }) => {
        if (action === "load_disaster_sources" && target === "disaster.sources") {
          if (sourcesLoading) throw new Error("Sumber bencana masih dimuat.");
          await handleLoadSources();
        } else if (action === "load_disaster_alerts" && target === "disaster.alerts") {
          if (alertsLoading) throw new Error("Peringatan BMKG masih dimuat.");
          await handleLoadBmkg();
        } else if (action === "run_analysis" && target === "disaster.event") {
          if (!aoi) throw new Error("AOI diperlukan untuk analisis bencana.");
          if (eventLoading || demLoading) throw new Error("Analisis bencana masih berjalan.");
          const params = parameters ?? {};
          const eventType = params.event_type;
          const keys = ["before_start", "before_end", "after_start", "after_end"] as const;
          const dates = keys.map((k) => params[k]);
          if (
            !["flood", "fire", "landslide"].includes(String(eventType)) ||
            !dates.every(
              (d) =>
                typeof d === "string" &&
                /^\d{4}-\d{2}-\d{2}$/.test(d) &&
                new Date(d).toISOString().slice(0, 10) === d,
            ) ||
            !(
              String(dates[0]) < String(dates[1]) &&
              String(dates[1]) <= String(dates[2]) &&
              String(dates[2]) < String(dates[3])
            )
          ) {
            throw new Error(
              "Pilih jenis bencana serta rentang tanggal sebelum dan sesudah kejadian.",
            );
          }
          setDemResult(null);
        setLastAnalysis("event");
          setEventLoading(true);
          setEventError(null);
          setEventResult(null);
          setEventPeriod(Object.fromEntries(keys.map((k) => [k, String(params[k])])));
          const eventRequest: Parameters<typeof analyzeDisasterEvent>[0] = {
            aoi: toAoiPayload(aoi),
            event_type: eventType as "fire" | "flood" | "landslide",
            before_start: String(dates[0]),
            before_end: String(dates[1]),
            after_start: String(dates[2]),
            after_end: String(dates[3]),
          };
          setRetryEventRequest(eventRequest);
          try {
            const res = await analyzeDisasterEvent(eventRequest);
            if (!res.success || !res.tile_url)
              throw new Error("Backend tidak menyediakan layer hasil analisis.");
            setEventResult(res);
          } catch (error) {
            setEventError(
              errorMessage(error, "Analisis bencana gagal. Periksa tanggal dan ketersediaan data."),
            );
            throw error;
          } finally {
            setEventLoading(false);
          }
        } else if (action === "run_analysis" && target === "disaster.dem") {
          setLastAnalysis("dem");
          if (!aoi) throw new Error("AOI diperlukan untuk analisis DEM dan kemiringan.");
          if (demLoading) throw new Error("Analisis DEM masih berjalan.");
          await handleLoadDem();
        } else {
          throw new Error(`Perintah ${action} untuk ${target} tidak didukung.`);
        }
      },
    }),
  );

  const anyLoading = sourcesLoading || alertsLoading || demLoading || eventLoading;
  const configuredSources = sources
    ? Object.values(sources).filter((item) => item.configured).length
    : 0;

  return (
    <div className="analysis-page analysis-page-disaster">
      <section className="analysis-hero analysis-hero-disaster" aria-labelledby="disasterHeroTitle">
        <div className="analysis-hero-main">
          <span className="analysis-eyebrow">{c("Pemetaan bencana", "Disaster mapping")}</span>
          <h1 id="disasterHeroTitle">{c("Pemetaan risiko bencana dan sumber resmi", "Disaster risk mapping and official sources")}</h1>
          <p>
            {c("Gabungkan AOI, peringatan BMKG, sumber resmi, dan layer kemiringan DEM untuk memahami konteks risiko wilayah dengan cepat.", "Combine an AOI, BMKG alerts, official sources, and a DEM slope layer to quickly understand local risk context.")}
          </p>
        </div>
        <div className="analysis-hero-status">
          <div className="analysis-status-card">
            <i className="bi bi-bounding-box" />
            <div>
              <span>AOI</span>
              <strong>{aoiName || (aoi ? aoi.geometry.type : c("Belum digambar", "Not drawn yet"))}</strong>
            </div>
          </div>
          <div className="analysis-status-card">
            <i className="bi bi-database-check" />
            <div>
              <span>{c("Sumber", "Sources")}</span>
              <strong>{sources ? c(`${configuredSources} aktif`, `${configuredSources} active`) : c("Belum dimuat", "Not loaded")}</strong>
            </div>
          </div>
          <div className="analysis-status-card">
            <i className="bi bi-cloud-lightning-rain" />
            <div>
              <span>BMKG</span>
              <strong>{alerts ? c(`${alerts.length} peringatan`, `${alerts.length} alerts`) : c("Belum dimuat", "Not loaded")}</strong>
            </div>
          </div>
        </div>
      </section>

      <div className="row g-3">
        <div className="col-lg-3">
          <div className="sidebar h-100">
            <h5 className="mb-3">
              <i className="bi bi-sliders" /> {c("Sumber tambahan", "Additional sources")}
            </h5>
            <AoiStatusCard aoi={aoi} />
            <button
              className="btn btn-outline-primary w-100 mt-2"
              onClick={() => void handleLoadSources()}
              disabled={anyLoading}
            >
              <i className="bi bi-database-fill" /> {c("Muat sumber resmi", "Load official sources")}
            </button>
            <button
              className="btn btn-outline-info w-100 mt-2"
              onClick={() => void handleLoadBmkg()}
              disabled={anyLoading}
            >
              <i className="bi bi-cloud-rain-heavy-fill" /> {c("Peringatan BMKG", "BMKG alerts")}
            </button>
            <button
              className="btn btn-outline-secondary w-100 mt-2"
              onClick={() => void handleLoadDem()}
              disabled={anyLoading}
            >
              <i className="bi bi-triangle-fill" /> {c("Layer kemiringan DEM", "DEM slope layer")}
            </button>
            <div className="alert alert-secondary py-2 mt-3 mb-0" style={{ fontSize: ".78rem" }}>
              {c("Untuk dashboard intelijen bencana lengkap (analisis per kejadian, statistik, dan hotspot), buka", "For the full disaster intelligence dashboard (event analysis, statistics, and hotspots), open")} <strong>{c("Pemetaan Bencana", "Disaster Mapping")}</strong> <code>/pemetaan-bencana</code>.
            </div>
          </div>
        </div>

        <div className="col-lg-9">
          <SourceStatusPanel loading={sourcesLoading} error={sourcesError} sources={sources} onRetry={() => handleLoadSources(true)} />
          <BmkgAlerts loading={alertsLoading} error={alertsError} alerts={alerts} onRetry={() => handleLoadBmkg(true)} />
          <DemSlopeControls loading={demLoading} error={demError} result={demResult} onRetry={() => handleLoadDem(true)} />

          {eventLoading && <p role="status">{c("Analisis bencana sedang diproses oleh backend.", "The backend is processing the disaster analysis.")}</p>}
          {eventError && (
            <p role="alert" className="text-danger d-flex align-items-center gap-2">
              <span>{eventError}</span>
              {retryEventRequest && <RetryProgressButton className="btn btn-sm btn-outline-danger" disabled={eventLoading} onRetry={() => handleRetryEvent(true)} label={c("Coba lagi", "Try again")} title={c("Coba lagi analisis bencana", "Retry the disaster analysis")} successLabel={c("Selesai", "Done")} failureLabel={c("Gagal", "Failed")} estimateLabel={c("perkiraan", "estimate")} />}
            </p>
          )}
          {eventResult && (
            <section className="card card-body mb-3" aria-label={c("Hasil analisis bencana", "Disaster analysis results")}>
              <h5>{eventResult.title}</h5>
              <p>
                {eventResult.area_ha.toLocaleString("id-ID")} ha · {eventResult.source}
              </p>
              <p>
                {eventResult.before_period.start}?{eventResult.before_period.end} /{" "}
                {eventResult.after_period.start}?{eventResult.after_period.end}
              </p>
              <p className="small mb-0">{eventResult.method_note}</p>
            </section>
          )}
          <MapView id="disasterMap" center={[-6.9667, 110.4167]} zoom={9}>
            <BasemapSwitcher />
            <AoiDrawingTools onChange={setAoi} />

            {aoi && (
              <GeoJSON
                key={JSON.stringify(aoi.geometry)}
                data={aoi as unknown as GeoJSON.Feature}
                style={{ color: "#1565c0", weight: 2, fill: false }}
              />
            )}

            {sources &&
              Object.entries(sources).map(([key, item]) => {
                if (!item.configured) return null;
                const opacity = SOURCE_OPACITY[key] ?? 0.55;
                if (item.tile_url) {
                  return (
                    <TileLayer
                      key={key}
                      url={item.tile_url}
                      opacity={opacity}
                      attribution={item.name}
                      pane={RESULT_PANE}
                    />
                  );
                }
                if (item.wms_url && item.layers) {
                  return (
                    <WMSTileLayer
                      key={key}
                      url={item.wms_url}
                      layers={item.layers}
                      format="image/png"
                      transparent
                      opacity={opacity}
                      attribution={item.name}
                      pane={RESULT_PANE}
                    />
                  );
                }
                return null;
              })}

            {demResult?.tile_url && (
              <TileLayer
                url={demResult.tile_url}
                opacity={0.58}
                attribution={demResult.is_official_demnas ? "BIG DEMNAS" : "USGS SRTM fallback"}
                pane={RESULT_PANE}
              />
            )}

            {eventResult?.tile_url && (
              <TileLayer
                url={eventResult.tile_url}
                opacity={0.8}
                attribution={eventResult.source}
                pane={RESULT_PANE}
              />
            )}
            <FitToAoi aoi={aoi} />
          </MapView>
          <div className="mt-2">
            <MapLegend entries={eventResult?.legend ?? demResult?.legend ?? []} />
          </div>
        </div>
      </div>
    </div>
  );
}
