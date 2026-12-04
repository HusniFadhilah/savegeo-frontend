import { useEffect, useRef, useState } from "react";
import { useAoiStore } from "@/hooks/useAoiStore";
import { useFieldStore } from "@/hooks/useFieldStore";
import { useI18nStore } from "@/hooks/useI18nStore";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";
import RetryProgressButton from "@/components/ui/RetryProgressButton";
import { ApiError } from "@/services/apiClient";
import { retryAnalysisJob } from "@/services/analysisJobs";
import { getCropMonitoringCommodities, getWeatherProviders, runCropMonitoring } from "./api";
import { DEFAULT_SUB_ANALYSES, type Commodity, type CropMonitoringPeriodInput, type CropMonitoringPeriodMode, type CropMonitoringRequest, type CropMonitoringResult, type FloodResult, type SubAnalysisKey, type TimeseriesResult, type WeatherProvider } from "./types";
import { fmtNum, fmtPct, styleFor, HEALTH_LABEL_STYLE, RISK_LEVEL_STYLE, WATER_STRESS_STYLE, localizeCropLabel, localizeCropMessage, localizeCropReason, localizeCropSubAnalysis, localizeGrowthStage } from "./utils";
import { parseQuery, updateUrlFromState } from "./lib/cropMonitoringQueryState";
import { progressiveRun } from "./lib/progressiveRun";
import { registerUiCommands } from "@/features/chatbot/uiCommandBus";

import CropPanelAccordion from "./components/CropPanelAccordion";
import FieldPanel from "./components/FieldPanel";
import CropInfoPanel from "./components/CropInfoPanel";
import MonitoringPeriodPanel from "./components/MonitoringPeriodPanel";
import DataSourceTogglesPanel from "./components/DataSourceTogglesPanel";
import CropHealthCard from "./components/CropHealthCard";
import VegetationTimeSeriesChart from "./components/VegetationTimeSeriesChart";
import CropAnomalyMap from "./components/CropAnomalyMap";
import GrowthStagePanel from "./components/GrowthStagePanel";
import WaterMoisturePanel from "./components/WaterMoisturePanel";
import WeatherPanel from "./components/WeatherPanel";
import FloodImpactPanel from "./components/FloodImpactPanel";
import ProductivityZonesPanel from "./components/ProductivityZonesPanel";
import HistoricalComparisonPanel from "./components/HistoricalComparisonPanel";
import CropRiskScoreCard from "./components/CropRiskScoreCard";
import CropMonitoringResultsMapPanel from "./components/CropMonitoringResultsMapPanel";
import ModisProductivityPanel from "./components/ModisProductivityPanel";
import type { CarbonResult } from "@/features/carbon/types";

const CURRENT_YEAR = new Date().getFullYear();

function sanitizeExportData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeExportData);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !/(tile.?url|download.?url|access.?token|authorization|password)/i.test(key))
      .map(([key, item]) => [key, sanitizeExportData(item)]),
  );
}

function flattenExportData(value: unknown, prefix = "", rows: Array<[string, unknown]> = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => flattenExportData(item, `${prefix}[${index}]`, rows));
  } else if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) rows.push([prefix, ""]);
    else entries.forEach(([key, item]) => flattenExportData(item, prefix ? `${prefix}.${key}` : key, rows));
  } else {
    rows.push([prefix, value ?? ""]);
  }
  return rows;
}

function csvCell(value: unknown) {
  const text = typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadTextFile(content: string, mimeType: string, filename: string) {
  const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: mimeType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Top-level Crop Monitoring module: a left workflow panel (Field ->
 * Crop Info -> Monitoring Period -> Data Sources -> Run) and a right results
 * panel (summary stat cards, then one card per sub-analysis, then a shared
 * tile-layer map). Shares `useAoiStore` for AOI draw/upload the same way
 * Carbon/LC-Change do, and its own `useFieldStore` for the Field registry
 * layered on top.
 */
export default function CropMonitoringModule() {
  const t = useI18nStore((state) => state.t);
  const c = useBilingualCopy();
  const [query] = useState(() => parseQuery(typeof window !== "undefined" ? window.location.search : ""));
  const aoi = useAoiStore((s) => s.aoi);
  const selectedField = useFieldStore((s) => s.selectedField);
  const runGeneration = useRef(0);
  const [progress, setProgress] = useState("");

  const [commodities, setCommodities] = useState<Commodity[]>([]);
  const [weatherProviders, setWeatherProviders] = useState<Record<string, WeatherProvider>>({});

  useEffect(() => {
    void getCropMonitoringCommodities()
      .then((res) => setCommodities(res.commodities))
      .catch(() => setCommodities([]));
    void getWeatherProviders()
      .then((res) => {
        setWeatherProviders(res.providers);
        setWeatherSource(res.default);
      })
      .catch(() => setWeatherProviders({}));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Monitoring period
  const [periodMode, setPeriodMode] = useState<CropMonitoringPeriodMode>(query.startDate && query.endDate ? "custom" : "current_season");
  const [customStart, setCustomStart] = useState(query.startDate ?? "");
  const [customEnd, setCustomEnd] = useState(query.endDate ?? "");
  const [compareSeasonEnabled, setCompareSeasonEnabled] = useState(false);
  const [compareYears, setCompareYears] = useState<number[]>([CURRENT_YEAR, CURRENT_YEAR - 1, CURRENT_YEAR - 2]);

  // Data sources / sub-analyses
  const [sentinel1Enabled, setSentinel1Enabled] = useState(true);
  const [sentinel2Enabled, setSentinel2Enabled] = useState(true);
  const [weatherSource, setWeatherSource] = useState("gee");
  const [subAnalyses, setSubAnalyses] = useState<SubAnalysisKey[]>(DEFAULT_SUB_ANALYSES);
  const [modisProductivityEnabled, setModisProductivityEnabled] = useState(false);
  const [modisProductivityResults, setModisProductivityResults] = useState<Record<string, CarbonResult>>({});

  // Timeseries index (sub-analysis B), kept here so its value survives a
  // scoped re-run from VegetationTimeSeriesChart's own index selector.
  const [timeseriesIndex, setTimeseriesIndex] = useState((query.index ?? "ndvi").toUpperCase());

  useEffect(() => {
    if (typeof window === "undefined" || window.location.pathname !== "/crop-monitoring") return;
    updateUrlFromState({ ...query, analysis: query.analysis ?? "health", index: timeseriesIndex.toLowerCase(), startDate: customStart || query.startDate, endDate: customEnd || query.endDate });
  }, [query, timeseriesIndex, customStart, customEnd]);

  // Run state
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [failedSections, setFailedSections] = useState<SubAnalysisKey[]>([]);
  const [failedJobIds, setFailedJobIds] = useState<Partial<Record<SubAnalysisKey, string>>>({});
  const [retryPayload, setRetryPayload] = useState<CropMonitoringRequest | null>(null);
  const [result, setResult] = useState<CropMonitoringResult | null>(null);
  const [lastPeriod, setLastPeriod] = useState<CropMonitoringPeriodInput | undefined>(undefined);

  const geometrySignature = JSON.stringify(aoi?.feature.geometry ?? null);
  useEffect(() => {
    runGeneration.current += 1;
    setResult(null);
    setRunning(false);
    setProgress("");
    setRunError(null);
    setFailedSections([]);
    setFailedJobIds({});
    setRetryPayload(null);
    setModisProductivityResults({});
    const field = useFieldStore.getState().selectedField;
    if (field && JSON.stringify(field.geojson) !== geometrySignature) useFieldStore.getState().clearSelection();
  }, [geometrySignature, selectedField?.id]);

  useEffect(() => () => { runGeneration.current += 1; }, []);

  function buildPeriod(): CropMonitoringPeriodInput | null {
    if (periodMode !== "custom") return { mode: periodMode };
    if (!customStart || !customEnd) return null;
    return { mode: "custom", start_date: customStart, end_date: customEnd };
  }

  async function handleRun() {
    if (!selectedField) {
      setRunError(t("crop.selectField"));
      return;
    }
    const period = buildPeriod();
    if (!period) {
      setRunError(t("crop.customDatesRequired"));
      return;
    }

    const subs = [...subAnalyses];
    if (compareSeasonEnabled && !subs.includes("historical_comparison")) subs.push("historical_comparison");

    if (!subs.some((key) => key !== "flood")) {
      setRunError(t("crop.selectAnalysis"));
      return;
    }
    const generation = ++runGeneration.current;
    const fieldId = selectedField.id;
    const current = () => runGeneration.current === generation && useFieldStore.getState().selectedField?.id === fieldId;
    setRunning(true);
    setRunError(null);
    setFailedSections([]);
    setFailedJobIds({});
    setResult(null);
    setProgress(t("crop.progress.loading"));
    setLastPeriod(period);
    const payload: CropMonitoringRequest = {
      field_id: fieldId, period, sub_analyses: subs,
      weather_source: weatherSource as "gee" | "openmeteo",
      timeseries_index: timeseriesIndex, scale: 10,
      data_sources: { sentinel1: sentinel1Enabled },
      ...(compareSeasonEnabled ? { compare_years: compareYears } : {}),
    };
    setRetryPayload(payload);
    try {
      await progressiveRun(payload, runCropMonitoring, setResult,
      (finished, total) => setProgress(t("crop.progress.completed", { finished, total })),
      (sections, err) => {
        const message = err instanceof ApiError ? localizeCropMessage(err.message, t) ?? err.message : t("crop.runFailed");
        setFailedSections((current) => [...new Set([...current, ...sections])]);
        const jobId = err instanceof ApiError && err.payload && typeof err.payload === "object"
          ? (err.payload as { job_id?: unknown }).job_id
          : undefined;
        if (typeof jobId === "string" && err instanceof ApiError && (err.status === 0 || err.status >= 500 || [408, 425, 429].includes(err.status))) {
          setFailedJobIds((current) => ({ ...current, ...Object.fromEntries(sections.map((section) => [section, jobId])) }));
        }
        setRunError((previous) => [previous, `${sections.map((section) => localizeCropSubAnalysis(section, t)).join(", ")}: ${message}`].filter(Boolean).join("; "));
      }, current);
    } finally {
      if (current()) setRunning(false);
    }
  }

  async function handleRetryFailedSections(reportProgress: (percent: number) => void): Promise<boolean> {
    const payload = retryPayload;
    const sections = [...failedSections];
    const fieldId = selectedField?.id;
    if (!payload || !sections.length || fieldId == null || running) return false;
    const generation = ++runGeneration.current;
    const current = () => runGeneration.current === generation && useFieldStore.getState().selectedField?.id === fieldId;
    setRunning(true);
    setProgress(t("crop.progress.loading"));
    let retryFailed = false;
    const retryFailedSections: SubAnalysisKey[] = [];
    const retryMessages: string[] = [];
    try {
      await progressiveRun(
        { ...payload, sub_analyses: sections },
        async (request) => {
          if (request.sub_analyses?.includes("risk_score")) {
            return runCropMonitoring({ ...request, sub_analyses: ["risk_score"] });
          }
          const ids = [...new Set((request.sub_analyses ?? []).map((section) => failedJobIds[section]).filter((id): id is string => Boolean(id)))];
          const allSectionsHaveSameJob = Boolean(request.sub_analyses?.length) && request.sub_analyses?.every((section) => failedJobIds[section] === ids[0]);
          return ids.length === 1 && allSectionsHaveSameJob
            ? retryAnalysisJob<CropMonitoringResult>(ids[0], {
                timeoutMs: 650_000,
                onProgress: (value) => {
                  const percent = value.percent ?? (value.total && value.completed != null ? value.completed / value.total * 100 : undefined);
                  if (percent != null) reportProgress(percent);
                },
              })
            : runCropMonitoring(request);
        },
        setResult,
        (finished, total) => {
          setProgress(t("crop.progress.completed", { finished, total }));
          if (total) reportProgress(finished / total * 100);
        },
        (retrySections, err) => {
          retryFailed = true;
          retryFailedSections.push(...retrySections);
          const message = err instanceof ApiError ? localizeCropMessage(err.message, t) ?? err.message : t("crop.runFailed");
          retryMessages.push(`${retrySections.map((section) => localizeCropSubAnalysis(section, t)).join(", ")}: ${message}`);
          const jobId = err instanceof ApiError && err.payload && typeof err.payload === "object"
            ? (err.payload as { job_id?: unknown }).job_id
            : undefined;
          if (typeof jobId === "string" && err instanceof ApiError && (err.status === 0 || err.status >= 500 || [408, 425, 429].includes(err.status))) {
            setFailedJobIds((current) => ({ ...current, ...Object.fromEntries(retrySections.map((section) => [section, jobId])) }));
          }
        },
        current,
        result,
      );
      if (!current()) return false;
      if (retryFailed) {
        const failed = [...new Set(retryFailedSections)];
        setFailedSections(failed);
        setFailedJobIds((previous) => Object.fromEntries(Object.entries(previous).filter(([section]) => failed.includes(section as SubAnalysisKey))));
        setRunError(retryMessages.join("; "));
      } else {
        window.setTimeout(() => {
          setFailedSections([]);
          setFailedJobIds({});
          setRunError(null);
        }, 1800);
      }
      return !retryFailed;
    } finally {
      if (current()) setRunning(false);
    }
  }

  useEffect(() => registerUiCommands("crop", {
    read: () => ({
      fieldId: selectedField?.id ?? null,
      availableFieldIds: useFieldStore.getState().fields.map(f => f.id),
      fields: useFieldStore.getState().fields.map(f => ({ id: f.id, name: f.name, commodity: f.commodity })),
      commodities: commodities.map(c => ({ ...c })),
      commodity: selectedField?.commodity ?? null,
      periodMode,
      startDate: customStart || null,
      endDate: customEnd || null,
      index: timeseriesIndex,
      availableIndices: ["NDVI", "EVI", "SAVI", "NDMI", "NDRE", "GNDVI"],
      running,
      hasResult: Boolean(result),
      result,
      error: runError,
    }),
    execute: async ({ action, target, parameters }) => {
      const value = parameters?.value;
      if (action === "select_field" && target === "crop.field") {
        const id = parameters?.field_id;
        if (typeof id !== "number" || !useFieldStore.getState().fields.some(f => f.id === id)) throw new Error(t("crop.chat.fieldUnavailable"));
        await useFieldStore.getState().selectField(id);
      } else if (action === "set_parameter" && target === "crop.index") {
        if (typeof value !== "string" || !["NDVI", "EVI", "SAVI", "NDMI", "NDRE", "GNDVI"].includes(value)) throw new Error(t("crop.chat.indexUnavailable"));
        setTimeseriesIndex(value);
      } else if (action === "set_parameter" && target === "crop.periodMode") {
        if (!["current_season", "30d", "90d", "custom"].includes(String(value))) throw new Error(t("crop.chat.periodInvalid"));
        setPeriodMode(value as CropMonitoringPeriodMode);
      } else if (action === "set_date_range" && target === "crop.dateRange") {
        const start = parameters?.start;
        const end = parameters?.end;
        const validDate = (date: unknown) => typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date));
        if (!validDate(start) || !validDate(end) || (start as string) > (end as string)) throw new Error(t("crop.chat.dateRangeInvalid"));
        setCustomStart(start as string);
        setCustomEnd(end as string);
        setPeriodMode("custom");
      } else if (action === "run_analysis" && target === "crop.analysis") {
        if (!selectedField) throw new Error(t("crop.selectField"));
        if (running) throw new Error(t("crop.chat.analysisRunning"));
        await handleRun();
      } else {
        throw new Error(`Perintah ${action} untuk ${target} tidak didukung.`);
      }
    },
  }));

  function handleTimeseriesResult(index: string, timeseries: TimeseriesResult) {
    setTimeseriesIndex(index);
    setResult((prev) => (prev ? { ...prev, sub_analyses: { ...prev.sub_analyses, timeseries } } : prev));
  }

  function handleFloodResult(flood: FloodResult) {
    setResult((prev) => (prev ? { ...prev, sub_analyses: { ...prev.sub_analyses, flood } } : prev));
  }

  function exportCropResults(format: "json" | "csv") {
    if (!result) return;
    const exportedAt = new Date().toISOString();
    const payload = sanitizeExportData({
      application: "SAVEGEO Crop Monitoring",
      exported_at: exportedAt,
      parameters: {
        field_id: result.field.id,
        field_name: result.field.name,
        period: result.period,
        index: timeseriesIndex,
        sub_analyses: subAnalyses,
        sentinel1_enabled: sentinel1Enabled,
        sentinel2_enabled: sentinel2Enabled,
        weather_source: weatherSource,
      },
      result,
    });
    const basename = `savegeo_crop_${(result.field.name || "field").normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "field"}_${exportedAt.slice(0, 10)}`;
    if (format === "json") {
      downloadTextFile(JSON.stringify(payload, null, 2), "application/json;charset=utf-8", `${basename}.json`);
      return;
    }
    const rows = flattenExportData(payload);
    downloadTextFile(
      ["parameter,nilai", ...rows.map(([key, value]) => `${csvCell(key)},${csvCell(value)}`)].join("\r\n"),
      "text/csv;charset=utf-8",
      `${basename}.csv`,
    );
  }

  const sub = result?.sub_analyses;
  const activeCommodity = commodities.find((c) => c.key === selectedField?.commodity);
  const fieldFeature = aoi?.feature ?? null;
  const activePeriodLabel =
    periodMode === "current_season"
      ? t("crop.period.currentSeason")
      : periodMode === "30d"
        ? t("crop.period.last30")
      : periodMode === "90d"
        ? t("crop.period.last90")
      : customStart && customEnd
            ? `${customStart} - ${customEnd}`
            : t("crop.period.custom");

  return (
    <div className="cm-page">
      <div className="cm-hero">
        <div className="cm-hero-main">
          <span className="cm-eyebrow">{t("crop.eyebrow")}</span>
          <h1>{t("crop.title")}</h1>
          <p>
            {t("crop.description")}
          </p>
        </div>
        <div className="cm-hero-status">
          <div className="cm-status-card">
            <i className="bi bi-bounding-box-circles" />
            <div>
              <span>{t("crop.activeField")}</span>
              <strong>{selectedField?.name ?? t("crop.notSelected")}</strong>
            </div>
          </div>
          <div className="cm-status-card">
            <i className="bi bi-flower2" />
            <div>
              <span>{t("crop.commodity")}</span>
              <strong>{activeCommodity ? localizeCropLabel(activeCommodity.label, t) : localizeCropLabel(selectedField?.commodity, t)}</strong>
            </div>
          </div>
          <div className="cm-status-card">
            <i className="bi bi-calendar2-week" />
            <div>
              <span>{t("crop.period.label")}</span>
              <strong>{activePeriodLabel}</strong>
            </div>
          </div>
        </div>
      </div>

      <div className="row g-3">
      <div className="col-lg-3">
        <div className="sidebar cm-workflow">
          <div className="cm-workflow-title">
            <span>
              <i className="bi bi-sliders2-vertical" />
            </span>
            <div>
              <h5>{t("crop.panel.title")}</h5>
              <p>{t("crop.panel.description")}</p>
            </div>
          </div>

          <FieldPanel commodities={commodities} />
          <CropInfoPanel commodities={commodities} field={selectedField} />
          <MonitoringPeriodPanel
            mode={periodMode}
            onModeChange={setPeriodMode}
            customStart={customStart}
            customEnd={customEnd}
            onCustomStartChange={setCustomStart}
            onCustomEndChange={setCustomEnd}
            compareSeasonEnabled={compareSeasonEnabled}
            onCompareSeasonChange={setCompareSeasonEnabled}
            compareYears={compareYears}
            onCompareYearsChange={setCompareYears}
          />
          <DataSourceTogglesPanel
            sentinel1Enabled={sentinel1Enabled}
            onSentinel1Change={setSentinel1Enabled}
            sentinel2Enabled={sentinel2Enabled}
            onSentinel2Change={setSentinel2Enabled}
            weatherProviders={weatherProviders}
            weatherSource={weatherSource}
            onWeatherSourceChange={setWeatherSource}
            subAnalyses={subAnalyses}
            onSubAnalysesChange={setSubAnalyses}
            modisProductivityEnabled={modisProductivityEnabled}
            onModisProductivityChange={setModisProductivityEnabled}
          />

          <button className="btn btn-primary w-100 mt-1" onClick={handleRun} disabled={running || !selectedField}>
            {running ? (
              <>
                <span className="spinner-border spinner-border-sm me-1" /> {t("crop.analyzing")}
              </>
            ) : (
              <>
                <i className="bi bi-play-fill me-1" /> {t("crop.run")}
              </>
            )}
          </button>
          {!selectedField && (
            <small className="text-muted d-block mt-2">{t("crop.selectFieldHint")}</small>
          )}
          {runError && (
            <div className="alert alert-warning py-2 mt-2 small mb-0 d-flex align-items-start justify-content-between gap-2" role="alert">
              <span>{runError}</span>
              {failedSections.length > 0 && (
                <RetryProgressButton
                  className="btn btn-sm btn-outline-warning text-nowrap"
                  onRetry={handleRetryFailedSections}
                  disabled={running}
                  label={t("admin.retry")}
                  title={t("admin.retry")}
                  successLabel={c("Selesai", "Done")}
                  failureLabel={c("Gagal", "Failed")}
                  estimateLabel={c("perkiraan", "estimate")}
                />
              )}
            </div>
          )}
        </div>
      </div>

      <div className="col-lg-9">
        {running && <div className="alert alert-info" role="status"><span className="spinner-border spinner-border-sm me-2" />{progress}</div>}
        {/* Flood needs its own pre/post-date trigger (never auto-included
            server-side), so it's available as soon as a Field is selected,
            independent of whether the main "Run" has completed yet. */}
        {selectedField && subAnalyses.includes("flood") && (
          <FloodImpactPanel fieldId={selectedField.id} flood={sub?.flood} onResult={handleFloodResult} />
        )}
        {selectedField && modisProductivityEnabled && (
          <ModisProductivityPanel
            aoi={aoi?.feature ? { geojson: aoi.feature } : null}
            fieldName={selectedField.name}
            results={modisProductivityResults}
            onResult={(key, value) => setModisProductivityResults((current) => ({ ...current, [key]: value }))}
          />
        )}

        {result && sub && (
          <>
            <CropPanelAccordion
              title={t("crop.summary")}
              icon="bi-speedometer2"
              className="cm-summary-card"
              defaultOpen
              headerTrailing={
                <span className="btn-group btn-group-sm" role="group" aria-label={t("crop.exportResults")}>
                  <button type="button" className="btn btn-outline-light cm-export-button" onClick={(event) => {
                    event.preventDefault();
                    exportCropResults("json");
                  }}>
                    <i className="bi bi-filetype-json me-1" aria-hidden="true" /> JSON
                  </button>
                  <button type="button" className="btn btn-outline-light cm-export-button" onClick={(event) => {
                    event.preventDefault();
                    exportCropResults("csv");
                  }}>
                    <i className="bi bi-filetype-csv me-1" aria-hidden="true" /> CSV
                  </button>
                </span>
              }
            >
              <div className="cm-summary-grid">
                <div className="cm-summary-tile">
                  <i className="bi bi-heart-pulse" />
                  <div>
                    <span>{t("crop.health")}</span>
                    <strong className={sub.health?.available ? styleFor(HEALTH_LABEL_STYLE, sub.health.health_label).className : "text-muted"}>
                      {sub.health?.available ? localizeCropLabel(styleFor(HEALTH_LABEL_STYLE, sub.health.health_label).label, t) : "-"}
                    </strong>
                  </div>
                </div>
                <div className="cm-summary-tile">
                  <i className="bi bi-activity" />
                  <div>
                    <span>NDVI</span>
                    <strong>{sub.health?.available ? fmtNum(sub.health.ndvi_mean, 3) : "-"}</strong>
                  </div>
                </div>
                <div className="cm-summary-tile">
                  <i className="bi bi-graph-up-arrow" />
                  <div>
                      <span>{t("crop.change")}</span>
                    <strong>
                      {sub.health?.available && sub.health.change_vs_previous_month_pct != null
                        ? `${sub.health.change_vs_previous_month_pct > 0 ? "+" : ""}${fmtPct(sub.health.change_vs_previous_month_pct)}`
                        : "-"}
                    </strong>
                  </div>
                </div>
                <div className="cm-summary-tile">
                  <i className="bi bi-droplet-half" />
                  <div>
                    <span>{t("crop.moisture")}</span>
                    <strong className={sub.water_moisture?.available ? styleFor(WATER_STRESS_STYLE, sub.water_moisture.water_stress_label).className : "text-muted"}>
                      {sub.water_moisture?.available ? localizeCropLabel(styleFor(WATER_STRESS_STYLE, sub.water_moisture.water_stress_label).label, t) : "-"}
                    </strong>
                  </div>
                </div>
                <div className="cm-summary-tile">
                  <i className="bi bi-flower2" />
                  <div>
                    <span>{t("crop.growthStage")}</span>
                    <strong>{sub.growth_stage?.available ? localizeGrowthStage(sub.growth_stage.stage_key, sub.growth_stage.stage, t) : "-"}</strong>
                  </div>
                </div>
                <div className="cm-summary-tile">
                  <i className="bi bi-shield-exclamation" />
                  <div>
                    <span>{t("crop.risk")}</span>
                    <strong className={sub.risk_score?.available ? styleFor(RISK_LEVEL_STYLE, sub.risk_score.level).className : "text-muted"}>
                      {sub.risk_score?.available ? `${sub.risk_score.score} (${localizeCropLabel(styleFor(RISK_LEVEL_STYLE, sub.risk_score.level).label, t)})` : "-"}
                    </strong>
                  </div>
                </div>
              </div>
              {result.skipped.length > 0 && (
                <small className="text-muted d-block mt-2">
                  {t("crop.skipped")}: {result.skipped.map((s) => `${localizeCropSubAnalysis(s.sub_analysis, t)} (${localizeCropReason(s.reason, t) ?? s.reason})`).join("; ")}
                </small>
              )}
            </CropPanelAccordion>

            <p className="small text-muted">{t("crop.results.gridSummary", { scale: result.scale, year: result.period.resolved_year_month_range.year, startMonth: result.period.resolved_year_month_range.start_month, endMonth: result.period.resolved_year_month_range.end_month })}</p>
            {sub.landcover && (
              <CropPanelAccordion title={t("crop.results.landcoverTitle")} icon="bi-layers">
                {sub.landcover.available ? (
                  <>
                    {t("crop.results.landcoverPrefix", { year: sub.landcover.year })} <strong>{fmtNum(sub.landcover.cropland_area_ha, 2)} ha ({fmtPct(sub.landcover.cropland_percentage)})</strong>. {t("crop.results.healthCoverageNote")}
                  </>
                ) : localizeCropReason(sub.landcover.reason, t) ?? t("crop.results.landcoverUnavailable")}
              </CropPanelAccordion>
            )}
            <CropMonitoringResultsMapPanel
              fieldFeature={fieldFeature}
              subAnalyses={sub}
              analysisDate={result.period.end || customEnd || customStart || undefined}
              productivityResults={modisProductivityResults}
            />
            {sub.health && <CropHealthCard health={sub.health} />}
            {(sub.timeseries || subAnalyses.includes("timeseries")) && <VegetationTimeSeriesChart
              fieldId={result.field.id}
              period={lastPeriod}
              timeseries={sub.timeseries}
              index={timeseriesIndex}
              onResult={handleTimeseriesResult}
            />}
            {sub.anomaly && <CropAnomalyMap anomaly={sub.anomaly} />}
            {sub.growth_stage && <GrowthStagePanel growthStage={sub.growth_stage} commodity={activeCommodity} />}
            {sub.water_moisture && <WaterMoisturePanel waterMoisture={sub.water_moisture} />}
            {sub.weather && <WeatherPanel weather={sub.weather} />}
            {sub.productivity_zones && <ProductivityZonesPanel productivityZones={sub.productivity_zones} />}
            {sub.historical_comparison && <HistoricalComparisonPanel historicalComparison={sub.historical_comparison} />}
            {sub.risk_score && <CropRiskScoreCard riskScore={sub.risk_score} />}


          </>
        )}

        {!result && Object.keys(modisProductivityResults).length > 0 && (
          <CropMonitoringResultsMapPanel
            fieldFeature={fieldFeature}
            subAnalyses={{}}
            productivityResults={modisProductivityResults}
          />
        )}

        {!result && (
          <div className="cm-empty-state">
            <div className="cm-empty-icon">
              <i className="bi bi-radar" />
            </div>
            <div>
              <span className="cm-eyebrow">{t("crop.ready")}</span>
              <h2>{t("crop.emptyTitle")}</h2>
              <p>
                {t("crop.emptyDescription")}
              </p>
            </div>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
