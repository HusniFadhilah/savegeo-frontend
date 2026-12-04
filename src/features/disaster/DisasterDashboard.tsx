import AnalysisCompleteness from "./components/AnalysisCompleteness";
import { useEffect, useRef, useState } from "react";
import RetryProgressButton from "@/components/ui/RetryProgressButton";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "@/services/apiClient";
import type { AoiFeature } from "@/types/map";
import {
  analyzeDemSlope,
  fetchBmkgAlerts,
  fetchDisasterEvent,
  fetchDisasterHotspots,
  fetchDisasterLayers,
  fetchDisasterSources,
  fetchDisasterStatistics,
} from "./api";
import {
  EVENT_DISASTER_TYPE_LABELS,
  SEVERITY_LABELS,
  type BmkgAlert,
  type DemSlopeResult,
  type DisasterEventDetailResponse,
  type DisasterLayersResponse,
  type DisasterSourcesMap,
  type DisasterStatisticsResponse,
  type EventDisasterType,
  type EventSeverity,
  type HotspotRecord,
  type FirmsLayerState,
  type FirmsHotspotFeature,
  isKarhutlaDisasterType,
} from "./types";
import SatelliteViewer from "./components/SatelliteViewer";
import LayerPanel from "./components/LayerPanel";
import KpiTiles from "./components/KpiTiles";
import StatisticsPanel from "./components/StatisticsPanel";
import HotspotPanel from "./components/HotspotPanel";
import SourceStatusPanel from "./components/SourceStatusPanel";
import BmkgAlerts from "./components/BmkgAlerts";
import DemSlopeControls from "./components/DemSlopeControls";
import FirmsHotspotPanel from "./components/FirmsHotspotPanel";
import SamGeoSegmentationPanel from "./components/SamGeoSegmentationPanel";
import { clearFirmsQuery } from "./lib/firmsQueryState";
import { useI18nStore } from "@/hooks/useI18nStore";
import InfoTip from "@/components/ui/InfoTip";

function splitFirstSentence(value: string): { first: string; rest: string } {
  const match = value.trim().match(/^[\s\S]*?[.!?](?=\s|$)/);
  if (!match) return { first: value.trim(), rest: "" };
  return { first: match[0].trim(), rest: value.trim().slice(match[0].length).trim() };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

function severityBadgeClass(severity: string | null): string {
  switch (severity) {
    case "critical":
      return "bg-danger";
    case "high":
      return "bg-warning text-dark";
    case "medium":
      return "bg-info text-dark";
    default:
      return "bg-secondary";
  }
}

function typeIcon(type: string): string {
  switch (type) {
    case "flood":
      return "bi-water";
    case "earthquake":
      return "bi-activity";
    case "landslide":
      return "bi-triangle";
    case "wildfire":
      return "bi-fire";
    default:
      return "bi-exclamation-triangle";
  }
}

const EMPTY_FIRMS_LAYER: FirmsLayerState = {
  enabled: false,
  result: null,
  features: [],
  showLabels: false,
  cluster: true,
};

/**
 * Item D.14/D.48 of the redesign spec: single event view. Assembled from the
 * `GET /disasters/{id}` confirms the event first. Its layers, statistics,
 * and hotspots then load independently so one slow/broken section never
 * blocks the rest of the page, matching the pattern already used across
 * this app's other multi-section modules (carbon/lc-change).
 */
export default function DisasterDashboard() {
  const { t, language } = useI18nStore();
  const { eventId } = useParams<{ eventId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [detail, setDetail] = useState<DisasterEventDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailRetryCount, setDetailRetryCount] = useState(0);
  const detailLoadingRef = useRef(detailLoading);
  const detailErrorRef = useRef(detailError);
  detailLoadingRef.current = detailLoading;
  detailErrorRef.current = detailError;

  const [layers, setLayers] = useState<DisasterLayersResponse | null>(null);
  const [layersError, setLayersError] = useState<string | null>(null);
  const [layersRetrying, setLayersRetrying] = useState(false);

  const [statistics, setStatistics] = useState<DisasterStatisticsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState<string | null>(null);

  const [hotspots, setHotspots] = useState<HotspotRecord[]>([]);
  const [hotspotsLoading, setHotspotsLoading] = useState(true);
  const [hotspotsError, setHotspotsError] = useState<string | null>(null);

  const [checkedAnalyses, setCheckedAnalyses] = useState<Set<string>>(new Set());
  const [showSatellite, setShowSatellite] = useState(false);
  const [enhanceSatelliteImagery, setEnhanceSatelliteImagery] = useState(false);
  const [showAoi, setShowAoi] = useState(true);
  const [showHotspots, setShowHotspots] = useState(true);
  const [highlightedHotspotId, setHighlightedHotspotId] = useState<number | null>(null);
  const [focusFeature, setFocusFeature] = useState<GeoJSON.Feature | GeoJSON.Geometry | GeoJSON.FeatureCollection | null>(null);
  const [focusSignal, setFocusSignal] = useState(0);
  const [firmsLayer, setFirmsLayer] = useState<FirmsLayerState>(EMPTY_FIRMS_LAYER);
  const tileRefreshInFlight = useRef(false);
  const refreshedTileResults = useRef(new Set<string>());

  // Only load event subresources after the event itself has been confirmed.
  // This prevents stale, unpublished, or mistyped IDs from generating a
  // cascade of expected 404s for layers/statistics/hotspots.
  const readyEventId = detail && String(detail.event.id) === String(eventId)
    ? detail.event.id
    : null;

  useEffect(() => {
    tileRefreshInFlight.current = false;
    refreshedTileResults.current.clear();
  }, [readyEventId]);

  const refreshFailedAnalysisTiles = (modelId: string, runId?: number) => {
    if (readyEventId == null || tileRefreshInFlight.current) return;
    const resultKey = `${readyEventId}:${modelId}:${runId ?? "latest"}`;
    if (refreshedTileResults.current.has(resultKey)) return;
    refreshedTileResults.current.add(resultKey);
    tileRefreshInFlight.current = true;
    fetchDisasterLayers(readyEventId, true)
      .then((response) => setLayers(response))
      .catch(() => {
        // The viewer keeps its tile error message if refresh itself is unavailable.
      })
      .finally(() => {
        tileRefreshInFlight.current = false;
      });
  };

  useEffect(() => {
    setEnhanceSatelliteImagery(false);
  }, [eventId]);

  const [additionalSourcesOpen, setAdditionalSourcesOpen] = useState(false);
  const [sources, setSources] = useState<DisasterSourcesMap | null>(null);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<BmkgAlert[] | null>(null);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [demResult, setDemResult] = useState<DemSlopeResult | null>(null);
  const [demLoading, setDemLoading] = useState(false);
  const [demError, setDemError] = useState<string | null>(null);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    setDetail(null);
    setFirmsLayer(EMPTY_FIRMS_LAYER);
    setDetailLoading(true);
    fetchDisasterEvent(eventId)
      .then((res) => {
        if (cancelled) return;
        if (isKarhutlaDisasterType(res.event.disaster_type) && res.event.slug) {
          navigate(`/pemetaan-bencana/karhutla/${encodeURIComponent(res.event.slug)}`, { replace: true });
          return;
        }
        setDetail(res);
        setDetailError(null);
        if (res.aoi?.geojson) {
          setFocusFeature(res.aoi.geojson);
          setFocusSignal((n) => n + 1);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setDetailError(
          errorMessage(err, t("disaster.detail.loadFailed")),
        );
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [eventId, navigate, t, detailRetryCount]);

  // FIRMS is a wildfire-only layer. Reset local state and remove stale URL
  // controls when the selected event is a flood, earthquake, or another type.
  const isKarhutla = isKarhutlaDisasterType(detail?.event.disaster_type);
  useEffect(() => {
    if (!detail || isKarhutla) return;
    setFirmsLayer(EMPTY_FIRMS_LAYER);
    const next = clearFirmsQuery(searchParams);
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [detail, isKarhutla, searchParams, setSearchParams]);

  useEffect(() => {
    if (readyEventId == null) {
      setLayers(null);
      setLayersError(null);
      setCheckedAnalyses(new Set());
      return;
    }
    let cancelled = false;
    setLayersError(null);
    fetchDisasterLayers(readyEventId)
      .then((res) => {
        if (cancelled) return;
        setLayers(res);
        setCheckedAnalyses(new Set(res.analyses.filter((a) => a.available).map((a) => a.model_id)));
      })
      .catch((err) => {
        if (cancelled) return;
        setLayersError(errorMessage(err, t("disaster.detail.layersFailed")));
      });
    return () => {
      cancelled = true;
    };
  }, [readyEventId, t]);

  useEffect(() => {
    if (readyEventId == null) {
      setStatistics(null);
      setStatsError(null);
      setStatsLoading(false);
      return;
    }
    let cancelled = false;
    setStatsLoading(true);
    setStatsError(null);
    fetchDisasterStatistics(readyEventId)
      .then((res) => {
        if (!cancelled) setStatistics(res);
      })
      .catch((err) => {
        if (!cancelled)
          setStatsError(errorMessage(err, t("disaster.detail.statsFailed")));
      })
      .finally(() => {
        if (!cancelled) setStatsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [readyEventId, t]);

  useEffect(() => {
    if (readyEventId == null) {
      setHotspots([]);
      setHotspotsError(null);
      setHotspotsLoading(false);
      return;
    }
    let cancelled = false;
    setHotspotsLoading(true);
    setHotspotsError(null);
    fetchDisasterHotspots(readyEventId)
      .then((res) => {
        if (!cancelled) setHotspots(res.hotspots ?? []);
      })
      .catch((err) => {
        if (!cancelled)
          setHotspotsError(errorMessage(err, t("disaster.detail.hotspotsFailed")));
      })
      .finally(() => {
        if (!cancelled) setHotspotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [readyEventId, t]);

  const toggleAnalysis = (modelId: string) => {
    setCheckedAnalyses((prev) => {
      const next = new Set(prev);
      if (next.has(modelId)) next.delete(modelId);
      else next.add(modelId);
      return next;
    });
  };

  const handleHotspotZoom = (hotspot: HotspotRecord) => {
    setShowHotspots(true);
    setHighlightedHotspotId(hotspot.id);
    setFocusFeature(hotspot.geojson);
    setFocusSignal((n) => n + 1);
  };

  const handleHotspotHighlight = (hotspotId: number) => {
    setHighlightedHotspotId((prev) => (prev === hotspotId ? null : hotspotId));
  };

  const handleFirmsZoom = (features: FirmsHotspotFeature[]) => {
    if (!features.length) return;
    setFocusFeature({ type: "FeatureCollection", features });
    setFocusSignal((n) => n + 1);
  };

  async function handleLoadSources(retrying = false): Promise<boolean> {
    setSourcesLoading(true);
    if (!retrying) setSourcesError(null);
    try {
      setSources(await fetchDisasterSources());
      if (retrying) window.setTimeout(() => setSourcesError(null), 1800);
      return true;
    } catch (err) {
      setSourcesError(errorMessage(err, t("disaster.detail.sourcesFailed")));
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
      setAlertsError(errorMessage(err, t("disaster.detail.bmkgFailed")));
      return false;
    } finally {
      setAlertsLoading(false);
    }
  }

  async function handleLoadDem(retrying = false): Promise<boolean> {
    if (!detail?.aoi?.geojson) {
      setDemError(t("disaster.detail.noAoi"));
      return false;
    }
    setDemLoading(true);
    if (!retrying) setDemError(null);
    try {
      const res = await analyzeDemSlope({
        aoi: { geojson: detail.aoi.geojson as AoiFeature },
        scale: 90,
      });
      setDemResult(res);
      if (retrying) window.setTimeout(() => setDemError(null), 1800);
      return true;
    } catch (err) {
      setDemError(errorMessage(err, t("disaster.detail.demFailed")));
      return false;
    } finally {
      setDemLoading(false);
    }
  }

  async function retryLayers(): Promise<boolean> {
    if (readyEventId == null) return false;
    setLayersRetrying(true);
    try {
      const res = await fetchDisasterLayers(readyEventId);
      setLayers(res);
      setCheckedAnalyses(new Set(res.analyses.filter((analysis) => analysis.available).map((analysis) => analysis.model_id)));
      window.setTimeout(() => setLayersError(null), 1800);
      return true;
    } catch (err) {
      setLayersError(errorMessage(err, t("disaster.detail.layersFailed")));
      return false;
    } finally {
      setLayersRetrying(false);
    }
  }

  async function retryStatistics(): Promise<boolean> {
    if (readyEventId == null) return false;
    setStatsLoading(true);
    try {
      setStatistics(await fetchDisasterStatistics(readyEventId));
      window.setTimeout(() => setStatsError(null), 1800);
      return true;
    } catch (err) {
      setStatsError(errorMessage(err, t("disaster.detail.statsFailed")));
      return false;
    } finally {
      setStatsLoading(false);
    }
  }

  async function retryHotspots(): Promise<boolean> {
    if (readyEventId == null) return false;
    setHotspotsLoading(true);
    try {
      const res = await fetchDisasterHotspots(readyEventId);
      setHotspots(res.hotspots ?? []);
      window.setTimeout(() => setHotspotsError(null), 1800);
      return true;
    } catch (err) {
      setHotspotsError(errorMessage(err, t("disaster.detail.hotspotsFailed")));
      return false;
    } finally {
      setHotspotsLoading(false);
    }
  }

  async function retryDetail(): Promise<boolean> {
    setDetailRetryCount((count) => count + 1);
    let sawLoading = false;
    const startedAt = Date.now();
    while (Date.now() - startedAt < 650_000) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      sawLoading ||= detailLoadingRef.current;
      if (sawLoading && !detailLoadingRef.current) return !detailErrorRef.current;
      if (!sawLoading && Date.now() - startedAt > 1_500) return false;
    }
    return false;
  }

  if (detailLoading && !detailError) {
    return (
      <div className="container-fluid py-4">
        <div className="alert alert-info py-2">
          <span
            className="spinner-border spinner-border-sm me-2"
            role="status"
            aria-hidden="true"
          />
          {t("disaster.detail.loading")}
        </div>
      </div>
    );
  }

  if (detailError || !detail) {
    return (
      <div className="container-fluid py-4">
        <div className="alert alert-danger py-2 d-flex align-items-center justify-content-between gap-2" role="alert">
          <span>{detailError || t("disaster.detail.notFound")}</span>
          {detailError && <RetryProgressButton className="btn btn-sm btn-outline-danger text-nowrap" disabled={detailLoading} onRetry={retryDetail} label={t("admin.retry")} title={t("admin.retry")} successLabel="Selesai" failureLabel="Gagal" estimateLabel="perkiraan" />}
        </div>
        <Link to="/pemetaan-bencana" className="btn btn-sm btn-outline-secondary">
          <i className="bi bi-arrow-left" /> {t("disaster.detail.backToList")}
        </Link>
      </div>
    );
  }

  const { event, aoi, imagery, primary_imagery } = detail;
  const analyses = layers?.analyses ?? [];
  const satellite = layers?.satellite ?? null;
  const availableAnalyses = analyses.filter((entry) => entry.available).length;
  const totalImagery = imagery.pre.length + imagery.post.length;
  const eventDescription = event.description ? splitFirstSentence(event.description) : null;

  return (
    <div className="disaster-shell disaster-detail-shell">
      {/* 1. Header */}
      <section className="disaster-detail-hero">
        <div className="disaster-detail-title">
          <div className="disaster-card-badges">
            <span className="badge text-bg-primary">
              <i className={`bi ${typeIcon(event.disaster_type)}`} />{" "}
              {EVENT_DISASTER_TYPE_LABELS[event.disaster_type as EventDisasterType] ||
                event.disaster_type}
            </span>
            {event.severity && (
              <span className={`badge ${severityBadgeClass(event.severity)}`}>
                {SEVERITY_LABELS[event.severity as EventSeverity]}
              </span>
            )}
            <span className="disaster-muted-chip">
              <i className="bi bi-calendar3" /> {event.event_date || "-"}
            </span>
          </div>
          <h1>{event.name}</h1>
          <p className="disaster-detail-location">
            <i className="bi bi-geo-alt" />{" "}
            {[event.location_name, event.province?.join(", "), event.district?.join(", ")]
              .filter(Boolean)
              .join(" - ")}
          </p>
          {eventDescription?.first && (
            eventDescription.rest ? (
              <details className="disaster-detail-description-toggle">
                <summary>
                  <span className="disaster-detail-description-toggle__text">{eventDescription.first}</span>{" "}
                  <span className="disaster-detail-description-toggle__label disaster-detail-description-toggle__more">
                    {language === "id" ? "Selengkapnya" : "Read more"}
                  </span>
                  <span className="disaster-detail-description-toggle__label disaster-detail-description-toggle__less">
                    {language === "id" ? "Ringkas" : "Show less"}
                  </span>
                </summary>
                <p>{eventDescription.rest}</p>
              </details>
            ) : <p className="disaster-detail-description">{eventDescription.first}</p>
          )}
        </div>
        <div className="disaster-detail-facts">
          <div>
            <i className="bi bi-bounding-box-circles" />
            <span>{t("disaster.detail.aoi")}</span>
            <strong>
              {aoi?.area_ha != null
                ? `${aoi.area_ha.toLocaleString("id-ID", { maximumFractionDigits: 1 })} ha`
                : "-"}
            </strong>
          </div>
          <div>
            <i className="bi bi-images" />
            <span>{t("disaster.detail.imagery")}</span>
            <strong>{totalImagery}</strong>
          </div>
          <div>
            <i className="bi bi-diagram-3" />
            <span>{t("disaster.detail.analysis")}</span>
            <strong>{availableAnalyses}</strong>
          </div>
        </div>
      </section>

      {layersError && <div className="alert alert-warning py-2 mb-3 d-flex align-items-center justify-content-between gap-2" role="alert"><span>{layersError}</span><RetryProgressButton className="btn btn-sm btn-outline-warning text-nowrap" disabled={layersRetrying} onRetry={retryLayers} label={t("admin.retry")} title={t("admin.retry")} successLabel="Selesai" failureLabel="Gagal" estimateLabel="perkiraan" /></div>}
      {analyses.some((entry) => !entry.available) && (
        <div className="disaster-unavailable-summary mb-3">
          <i className="bi bi-info-circle" aria-hidden="true" />
          <span>{language === "id" ? "Beberapa analisis belum tersedia" : "Some analyses are unavailable"}</span>
          <InfoTip
            label={language === "id" ? "Detail analisis yang belum tersedia" : "Unavailable analysis details"}
            content={(
              <>
                <p>{language === "id"
                  ? "Analisis ini belum kompatibel atau belum memiliki hasil yang dipublikasikan, jadi tidak ditampilkan sebagai layer valid."
                  : "These analyses are incompatible or have no published results, so they are not shown as valid layers."}</p>
                <ul className="mb-0 ps-3">
                  {analyses.filter((entry) => !entry.available).map((entry) => (
                    <li key={entry.model_id}>
                      <strong>{entry.user_label}</strong>
                      {entry.availability_reason?.length ? `: ${entry.availability_reason.join("; ")}` : ""}
                    </li>
                  ))}
                </ul>
              </>
            )}
          />
        </div>
      )}

      <section className="disaster-workspace">
        {/* Layer panel and the single satellite viewer share this row. */}
        <aside className="disaster-side-rail">
          <LayerPanel
            satellite={satellite}
            analyses={analyses}
            checkedAnalyses={checkedAnalyses}
            onToggleAnalysis={toggleAnalysis}
            showSatellite={showSatellite}
            onToggleSatellite={() => setShowSatellite((v) => !v)}
            enhanceSatelliteImagery={enhanceSatelliteImagery}
            onToggleSatelliteEnhancement={() => setEnhanceSatelliteImagery((value) => !value)}
            showAoi={showAoi}
            onToggleAoi={() => setShowAoi((v) => !v)}
            showHotspots={showHotspots}
            onToggleHotspots={() => setShowHotspots((v) => !v)}
          />
          <HotspotPanel
            hotspots={hotspots}
            highlightedHotspotId={highlightedHotspotId}
            onZoom={handleHotspotZoom}
            onHighlight={handleHotspotHighlight}
          />
          {isKarhutla && (
            <FirmsHotspotPanel aoi={aoi} onChange={setFirmsLayer} onZoom={handleFirmsZoom} />
          )}
          {hotspotsLoading && <div className="text-muted small mb-3">{t("disaster.detail.hotspotsLoading")}</div>}
          {hotspotsError && <div className="alert alert-warning py-2 mb-3 d-flex align-items-center justify-content-between gap-2" role="alert"><span>{hotspotsError}</span><RetryProgressButton className="btn btn-sm btn-outline-warning text-nowrap" onRetry={retryHotspots} label={t("admin.retry")} title={t("admin.retry")} successLabel="Selesai" failureLabel="Gagal" estimateLabel="perkiraan" /></div>}
        </aside>

        {/* Imagery and analysis outputs use the same comparison viewer. */}
        <div className="disaster-map-column">
          <SatelliteViewer
            event={event}
            aoi={aoi}
            imagery={imagery}
            primaryImagery={primary_imagery}
            satellite={satellite}
            showSatellite={showSatellite}
            enhanceSatelliteImagery={enhanceSatelliteImagery}
            analyses={analyses}
            checkedAnalyses={checkedAnalyses}
            onAnalysisTileError={refreshFailedAnalysisTiles}
            showGlobeControl
            showAoi={showAoi}
            hotspots={hotspots}
            showHotspots={showHotspots}
            highlightedHotspotId={highlightedHotspotId}
            onHotspotClick={handleHotspotHighlight}
            firmsFeatures={isKarhutla && firmsLayer.enabled ? firmsLayer.features : []}
            firmsShowLabels={isKarhutla && firmsLayer.showLabels}
            firmsCluster={isKarhutla ? firmsLayer.cluster : true}
            focusFeature={focusFeature}
            focusSignal={focusSignal}
          />
        </div>
      </section>

      {/* 4. KPI tiles */}
      <div className="disaster-section-heading">
        <div>
          <span>{t("disaster.detail.analysisResults")}</span>
          <h2>{t("disaster.detail.impactStats")}</h2>
        </div>
        <i className="bi bi-bar-chart-fill" />
      </div>
      {statsLoading && !statsError ? (
        <div className="alert alert-info py-2">
          <span
            className="spinner-border spinner-border-sm me-2"
            role="status"
            aria-hidden="true"
          />
          {t("disaster.detail.statsLoading")}
        </div>
      ) : statsError ? (
        <div className="alert alert-warning py-2 d-flex align-items-center justify-content-between gap-2" role="alert"><span>{statsError}</span><RetryProgressButton className="btn btn-sm btn-outline-warning text-nowrap" disabled={statsLoading} onRetry={retryStatistics} label={t("admin.retry")} title={t("admin.retry")} successLabel="Selesai" failureLabel="Gagal" estimateLabel="perkiraan" /></div>
      ) : statistics ? (
        <>
          {statistics.event && (
            <div className="disaster-stats-context">
              <i className="bi bi-patch-check-fill" aria-hidden="true" />
              <span>{language === "id" ? "Hasil terpublikasi" : "Published results"}</span>
              <InfoTip label={language === "id" ? "Info hasil statistik" : "Statistics details"} content={language === "id"
                ? <>Hasil untuk kejadian <strong>{EVENT_DISASTER_TYPE_LABELS[statistics.event.disaster_type as EventDisasterType] ?? statistics.event.disaster_type} · {statistics.event.name}</strong>. Angka di bawah berasal dari analisis yang telah dipublikasikan; batas interpretasi dijelaskan pada detail tiap analisis.</>
                : <>Results for <strong>{EVENT_DISASTER_TYPE_LABELS[statistics.event.disaster_type as EventDisasterType] ?? statistics.event.disaster_type} · {statistics.event.name}</strong>. Values come from published analyses; interpretation limits are available in each analysis detail.</>} />
            </div>
          )}
          <KpiTiles kpis={statistics.kpis} analyses={analyses} />
          {statistics.completeness && <AnalysisCompleteness report={statistics.completeness} />}

          {/* 9. Cross-layer stat card - only rendered if the backend actually returned entries */}
          {statistics.cross_layer.length > 0 && (
            <div className="card mb-3 disaster-modern-card">
              <div className="card-header py-2 disaster-soft-header">
                <i className="bi bi-intersect" /> {t("disaster.detail.crossLayer")}
              </div>
              <div className="card-body">
                {statistics.cross_layer.map((stat, idx) => (
                  <div key={idx} className="mb-2">
                    <div className="fw-semibold small">{stat.label}</div>
                    <div className="small text-muted">
                      {Object.entries(stat)
                        .filter(([key]) => key !== "layers" && key !== "label")
                        .map(([key, value]) => `${key}: ${value}`)
                        .join(" - ")}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 7. Statistics charts */}
          <StatisticsPanel kpis={statistics.kpis} analyses={analyses} />
        </>
      ) : null}

      {/* Additional Sources - legacy BMKG/InaRISK/DEMNAS panels, collapsed */}
      <div className="card mt-3 disaster-modern-card">
        <button
          type="button"
          className="card-header py-2 d-flex align-items-center justify-content-between w-100 border-0 bg-transparent text-start disaster-soft-header"
          onClick={() => setAdditionalSourcesOpen((v) => !v)}
        >
          <span>
            <i className="bi bi-database-fill" /> {t("disaster.detail.additionalSources")}
          </span>
          <i className={`bi ${additionalSourcesOpen ? "bi-chevron-up" : "bi-chevron-down"}`} />
        </button>
        {additionalSourcesOpen && (
          <div className="card-body">
            <div className="d-flex gap-2 flex-wrap mb-3">
              <button
                type="button"
                className="btn btn-sm btn-outline-primary"
                onClick={() => void handleLoadSources()}
                disabled={sourcesLoading}
              >
                <i className="bi bi-database-fill" /> {t("disaster.detail.loadOfficial")}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-info"
                onClick={() => void handleLoadBmkg()}
                disabled={alertsLoading}
              >
                <i className="bi bi-cloud-rain-heavy-fill" /> {t("disaster.detail.bmkgAlerts")}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => void handleLoadDem()}
                disabled={demLoading}
              >
                <i className="bi bi-triangle-fill" /> {t("disaster.detail.demSlope")}
              </button>
            </div>
            <SourceStatusPanel loading={sourcesLoading} error={sourcesError} sources={sources} onRetry={() => handleLoadSources(true)} />
            <BmkgAlerts loading={alertsLoading} error={alertsError} alerts={alerts} onRetry={() => handleLoadBmkg(true)} />
            <DemSlopeControls loading={demLoading} error={demError} result={demResult} onRetry={() => handleLoadDem(true)} />
          </div>
        )}
      </div>
      <SamGeoSegmentationPanel eventId={detail.event.id} aoi={aoi} imagery={imagery} />
    </div>
  );
}
