import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConfigStore } from "@/hooks/useConfigStore";
import { useUiStore } from "@/hooks/useUiStore";
import { useAoiStore } from "@/hooks/useAoiStore";
import { useI18nStore } from "@/hooks/useI18nStore";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";
import { isViewerRole } from "@/auth/access";
import { useAuthStore } from "@/hooks/useAuthStore";
import { useUserAuthStore } from "@/hooks/useUserAuthStore";
import { useViewerFeatures } from "@/hooks/useViewerFeatures";
import { getAllowedCarbonModes } from "@/auth/viewerFeatures";
import InfoTip from "@/components/ui/InfoTip";
import RetryProgressButton from "@/components/ui/RetryProgressButton";
import { ApiError } from "@/services/apiClient";
import AoiPanel from "./components/AoiPanel";
import AnalysisTypeSelector from "./components/AnalysisTypeSelector";
import CarbonParamsPanel from "./components/CarbonParamsPanel";
import ResultsMapPanel from "./components/ResultsMapPanel";
import StatsCards from "./components/StatsCards";
import CarbonStatsPanel from "./components/CarbonStatsPanel";
import CarbonPoolsSummary from "./components/CarbonPoolsSummary";
import ExportPanel from "./components/ExportPanel";
import GreenRankingsPanel from "./components/GreenRankingsPanel";
import BlueCarbonCatalogPanel from "./components/BlueCarbonCatalogPanel";
import VegetationParamsPanel from "@/features/vegetation/components/VegetationParamsPanel";
import VegStatsTable from "@/features/vegetation/components/VegStatsTable";
import LandCoverParamsPanel from "@/features/landcover/components/LandCoverParamsPanel";
import LandCoverResultTables from "@/features/landcover/components/LandCoverResultTables";
import { HIGH_DETAIL_MAX_ZOOM } from "@/config/mapZoom";
import { analyzeVegetation, analyzeVegetationTimeSeries, getVegetationCatalog, getVegetationSatellites } from "@/features/vegetation/api";
import VegetationTimeSeriesPanel from "@/features/vegetation/components/VegetationTimeSeriesPanel";
import { analyzeLandCover, fetchLandCoverDatasets } from "@/features/landcover/api";
import { analyzeCarbon, analyzeCarbonDelta, listCarbonDatasets, listCarbonModels, loadDirectCarbonReferenceLayer, loadDirectLandCoverReferenceLayer, type AnalyzeCarbonArgs } from "@/features/carbon/api";
import CarbonTimeSeriesPanel from "./components/CarbonTimeSeriesPanel";
import { DEFAULT_VEGETATION_INDICES, VEGETATION_INDICES } from "@/features/vegetation/indices";
import {
  DEFAULT_CARBON_REFERENCE_DATASET,
  CARBON_DATASET_YEARS,
  carbonDatasetYearOptions,
} from "@/features/carbon/referenceDatasets";
import { areaKm2, boundsFromGeoJSON, boundsToPayload, recommendedAoiZoom } from "@/features/carbon/lib/geo";
import { getAoiRegionSelection, loadAoiRegionSelection, normalizeAoiRegionGeoJson, parseAoiRegionSelection, withAoiRegionSelection } from "@/features/carbon/lib/aoiRegionState";
import { buildBasicCarbonPlan, simpleCarbonSummaryScale } from "@/features/carbon/lib/basicCarbonPlan";
import type { AoiPayload } from "@/features/carbon/lib/geo";
import type {
  AnalysisType,
  CarbonParams,
  CarbonModelListItem,
  CarbonPoolResults,
  CarbonPoolKey,
  CarbonResult,
  CarbonVisualizationStretch,
  CarbonDeltaResponse,
  AnalysisProcessingTimes,
} from "@/features/carbon/types";
import type { VegetationParams, VegetationResult, VegetationTimeSeriesResponse } from "@/features/vegetation/types";
import type { LandCoverParams, LandCoverResult } from "@/features/landcover/types";
import { parseCarbonQuery, serializeCarbonQuery } from "./lib/carbonQueryState";
import { registerUiCommands, type UiCommandOutcome } from "@/features/chatbot/uiCommandBus";
import { useChatContextStore } from "@/features/chatbot/chatContextStore";
import type { AnalysisResultsBundle, ReportContext } from "@/features/reports/export";
import { useAnalysisJobStore } from "@/services/analysisJobStore";
import { retryAnalysisJob } from "@/services/analysisJobs";

type CarbonPartial = Omit<CarbonParams, "year">;

function analysisJobIdFromError(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || !error.payload || typeof error.payload !== "object") return undefined;
  if (error.status > 0 && error.status < 500 && ![408, 425, 429].includes(error.status)) return undefined;
  const jobId = (error.payload as { job_id?: unknown }).job_id;
  return typeof jobId === "string" ? jobId : undefined;
}

function canRetryAnalysisError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.status === 0 || error.status >= 500 || [408, 425, 429].includes(error.status);
}

type AnalysisFailure = {
  key: string;
  label: string;
  message: string;
  jobId?: string;
  poolKey?: CarbonPoolKey;
  retryRequest?: () => Promise<unknown>;
};

const VEGETATION_SERIES_BANDS = [
  { code: "B2", label: "Blue" },
  { code: "B3", label: "Green" },
  { code: "B4", label: "Red" },
  { code: "B5", label: "Red Edge 1" },
  { code: "B6", label: "Red Edge 2" },
  { code: "B7", label: "Red Edge 3" },
  { code: "B8", label: "NIR" },
  { code: "B8A", label: "NIR Narrow" },
  { code: "B11", label: "SWIR 1" },
  { code: "B12", label: "SWIR 2" },
];

function restyleGraniteResult(
  result: AnalysisResultsBundle["carbon"],
  stretch: CarbonVisualizationStretch,
  request: AnalyzeCarbonArgs,
) {
  const tileUrlValue = result?.carbon_estimated?.tile_url;
  if (!result || !tileUrlValue) return result;
  const layer = result.carbon_estimated;
  const stats = layer.statistics;
  const percentiles = stats?.percentiles;
  const finite = (value: number | undefined | null): value is number => typeof value === "number" && Number.isFinite(value);
  const fallbackMin = finite(layer.vis_params?.min) ? layer.vis_params.min : finite(stats?.min) ? stats.min : request.visMin;
  const fallbackMax = finite(layer.vis_params?.max) ? layer.vis_params.max : finite(stats?.max) ? stats.max : request.visMax;
  const bounds = stretch === "admin"
    ? [request.visMin, request.visMax]
    : stretch === "min_max"
      ? [stats?.min, stats?.max]
      : stretch === "p5_95"
        ? [percentiles?.p5, percentiles?.p95]
        : [percentiles?.p2, percentiles?.p98];
  const min = finite(bounds[0]) ? bounds[0] : fallbackMin;
  const requestedMax = finite(bounds[1]) ? bounds[1] : fallbackMax;
  const max = requestedMax > min ? requestedMax : min + 1;
  const palette = layer.vis_params?.palette?.length ? layer.vis_params.palette : request.visPalette;
  const [tilePath, rawQuery = ""] = tileUrlValue.split("?", 2);
  const tileQuery = new URLSearchParams(rawQuery);
  tileQuery.set("min", String(min));
  tileQuery.set("max", String(max));
  if (palette.length) tileQuery.set("palette", palette.join(","));
  return {
    ...result,
    carbon_estimated: {
      ...layer,
      tile_url: `${tilePath}?${tileQuery.toString()}`,
      vis_params: { ...layer.vis_params, min, max, palette },
    },
    model_info: { ...result.model_info, visualization_mode: stretch },
  };
}

/**
 * Full port of module-carbon.html + main.js's carbon/vegetation/landcover
 * analysisType logic: one module, one AOI, one Analysis Type selector
 * (Land Cover / Vegetation Indices / Carbon Stock / Combined) - matching
 * the legacy app's structure exactly (there was never a separate
 * vegetation/land-cover tab in the sidebar).
 */
export default function CarbonModule() {
  const t = useI18nStore((s) => s.t);
  const c = useBilingualCopy();
  const configReady = useConfigStore((s) => s.ready);
  const configLoad = useConfigStore((s) => s.load);
  const getInt = useConfigStore((s) => s.getInt);
  const getArray = useConfigStore((s) => s.getArray);
  const showLoading = useUiStore((s) => s.showLoading);
  const setLoadingProgress = useUiStore((s) => s.setLoadingProgress);
  const hideLoading = useUiStore((s) => s.hideLoading);
  const adminAccount = useAuthStore((state) => state.user);
  const isUserAuthenticated = useUserAuthStore((state) => state.isAuthenticated);
  const viewerFeatures = useViewerFeatures((state) => state.features);
  const isViewerPrincipal = isUserAuthenticated || isViewerRole(adminAccount);
  const availableAnalysisTypes: AnalysisType[] = useMemo(
    () => {
      const allowed = getAllowedCarbonModes(isViewerPrincipal ? viewerFeatures : null);
      return allowed.includes("carbon") ? [...allowed, "bluecarbon", "green_rankings", "productivity"] as AnalysisType[] : allowed;
    },
    [isViewerPrincipal, viewerFeatures],
  );

  useEffect(() => {
    if (!configReady) void configLoad();
  }, [configReady, configLoad]);

  const yearMin = getInt("year.min", 2015);
  const yearMax = getInt("year.max", new Date().getFullYear());
  const currentMonth = new Date().getMonth() + 1;
  const visMin = getInt("carbon.vis_min", 0);
  const visMax = getInt("carbon.vis_max", 200);
  const visPalette = getArray("carbon.vis_palette");
  const carbonLegendBins = getInt("carbon.legend_bins", 6);

  const initialQuery = useMemo(() => typeof window !== "undefined" ? parseCarbonQuery(window.location.search) : { mode: "carbon" as const }, []);
  const requestedType: AnalysisType = initialQuery.mode === "landcover_change" ? "landcover" : initialQuery.mode;
  const initialType = availableAnalysisTypes.includes(requestedType) ? requestedType : (availableAnalysisTypes[0] ?? "carbon");
  const [year, setYear] = useState(initialQuery.year ?? yearMax);
  const [zoom, setZoom] = useState(10);
  const [settingsCollapsed, setSettingsCollapsed] = useState(false);
  const aoi = useAoiStore((s) => s.aoi);
  const setAoi = useAoiStore((s) => s.setAoi);
  const initialAoiAtMount = useRef(aoi);
  const [aoiUrlReady, setAoiUrlReady] = useState(() => !initialQuery.aoiRegion && !initialQuery.aoiGeoJson);
  const aoiUrlRestoreStarted = useRef(false);
  const aoiUrlRestoreFailed = useRef(false);
  const [analysisType, setAnalysisType] = useState<AnalysisType>(initialType);
  const [carbonUiMode, setCarbonUiMode] = useState<"basic" | "advanced">("basic");

  useEffect(() => {
    if (!aoi?.bounds) {
      setZoom(10);
      return;
    }

    const viewportWidth = typeof window === "undefined" ? 1100 : Math.min(1600, Math.max(320, window.innerWidth * 0.72));
    setZoom(recommendedAoiZoom(aoi.bounds, viewportWidth, 600, 5, HIGH_DETAIL_MAX_ZOOM));
  }, [aoi]);

  useEffect(() => {
    if (availableAnalysisTypes.length && !availableAnalysisTypes.includes(analysisType)) {
      setAnalysisType(availableAnalysisTypes[0]);
    }
  }, [analysisType, availableAnalysisTypes]);

  useEffect(() => {
    if (aoiUrlReady || aoiUrlRestoreStarted.current) return;
    aoiUrlRestoreStarted.current = true;
    let cancelled = false;

    async function restoreAoiFromUrl() {
      try {
        const region = parseAoiRegionSelection(initialQuery.aoiRegion);
        let feature = region ? withAoiRegionSelection(await loadAoiRegionSelection(region), region) : null;
        if (!feature && initialQuery.aoiGeoJson) {
          const parsed = JSON.parse(initialQuery.aoiGeoJson) as GeoJSON.GeoJSON;
          feature = normalizeAoiRegionGeoJson(parsed);
          if (parsed.type === "Feature" && parsed.properties) {
            feature.properties = { ...feature.properties, ...parsed.properties };
          }
        }
        if (!feature) throw new Error("URL AOI tidak memiliki geometri yang dapat dipulihkan.");
        const bounds = boundsFromGeoJSON(feature);
        if (!bounds) throw new Error("Geometri AOI pada URL tidak valid.");
        const source = ["drawn", "upload", "admin", "coordinate", "company"].includes(initialQuery.aoiSource ?? "")
          ? initialQuery.aoiSource as "drawn" | "upload" | "admin" | "coordinate" | "company"
          : region ? "admin" : "drawn";
        const name = initialQuery.aoiName?.trim() || "AOI dari tautan";
        if (!cancelled) {
          setAoi({ source, name, feature, bounds, areaKm2: areaKm2(feature, bounds) });
        }
      } catch (error) {
        aoiUrlRestoreFailed.current = true;
        console.error("Gagal memulihkan AOI dari URL:", error);
      } finally {
        if (!cancelled) setAoiUrlReady(true);
      }
    }

    void restoreAoiFromUrl();
    return () => { cancelled = true; };
  }, [aoiUrlReady, initialQuery, setAoi]);

  const [carbonPartial, setCarbonPartial] = useState<CarbonPartial>({
    startMonth: initialQuery.monthFrom ?? 1,
    endMonth: initialQuery.monthTo ?? 12,
    cloudThreshold: initialQuery.cloudThreshold ?? 10,
    clipMode: "clipped",
    referenceDataset: DEFAULT_CARBON_REFERENCE_DATASET,
    datasetYear: CARBON_DATASET_YEARS[0],
    modelName: null,
    referenceOnly: false,
    loadOnly: false,
    showReference: initialQuery.showReference ?? false,
    cloudMaskTechnique: "scl",
  });
  const [selectedModel, setSelectedModel] = useState<CarbonModelListItem | null>(null);

  // P0 "time-series & timelapse" - carbon-only, mutually exclusive with the
  // single-year combined analysis below (only shown/usable when
  // analysisType === "carbon"). IDs on the checkbox/inputs match what
  // features/chatbot/actionExecutor.ts's carbon_delta_* cases already expect
  // (those were dead until this UI existed).
  const [deltaEnabled, setDeltaEnabled] = useState(false);
  const [deltaStartYear, setDeltaStartYear] = useState(yearMax - 4);
  const [deltaEndYear, setDeltaEndYear] = useState(yearMax);
  const [deltaInterval, setDeltaInterval] = useState(1);
  const [deltaIncludeTiles, setDeltaIncludeTiles] = useState(true);
  const [deltaResult, setDeltaResult] = useState<CarbonDeltaResponse | null>(null);
  const [deltaRunning, setDeltaRunning] = useState(false);
  const [deltaError, setDeltaError] = useState<string | null>(null);

  const [vegParams, setVegParams] = useState<VegetationParams>({
    startMonth: initialQuery.monthFrom ?? 6,
    endMonth: initialQuery.monthTo ?? 9,
    cloudThreshold: initialQuery.cloudThreshold ?? 40,
    indices: DEFAULT_VEGETATION_INDICES,
    satellite: "sentinel2",
    cloudMaskTechnique: "scl",
  });

  // P0 "time-series & timelapse" for vegetation - carbon-only-style toggle,
  // mutually exclusive with the single-year combined analysis (only usable
  // when analysisType === "vegetation", monthly series for one index/year).
  const [vegTsEnabled, setVegTsEnabled] = useState(initialQuery.timeSeries ?? false);
  const [vegTsIndices, setVegTsIndices] = useState<string[]>(() => initialQuery.indices ?? [initialQuery.index?.toUpperCase() ?? "NDVI"]);
  const [vegTsBands, setVegTsBands] = useState<string[]>(() => initialQuery.bands ?? []);
  const [vegTsIndexOptions, setVegTsIndexOptions] = useState<string[]>(VEGETATION_INDICES.map((index) => index.code));
  const [vegTsResult, setVegTsResult] = useState<VegetationTimeSeriesResponse | null>(null);
  const [vegTsRunning, setVegTsRunning] = useState(false);
  const [vegTsError, setVegTsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getVegetationCatalog()
      .then((catalog) => {
        const codes = Object.keys(catalog.indices ?? {});
        if (!cancelled && codes.length) setVegTsIndexOptions(codes);
      })
      .catch(() => {
        // Keep the bundled index list available if the catalog endpoint is offline.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const availableVegTsBands = vegParams.satellite === "sentinel2"
    ? VEGETATION_SERIES_BANDS
    : VEGETATION_SERIES_BANDS.filter(({ code }) => !["B5", "B6", "B7", "B8A"].includes(code));

  useEffect(() => {
    if (!aoiUrlReady) return;
    const isVegetation = analysisType === "vegetation";
    if (aoi && aoi !== initialAoiAtMount.current) aoiUrlRestoreFailed.current = false;
    const aoiForUrl = aoi && !(aoiUrlRestoreFailed.current && aoi === initialAoiAtMount.current) ? aoi : null;
    const regionSelection = getAoiRegionSelection(aoiForUrl?.feature);
    const regionSelectionQuery = regionSelection ? JSON.stringify(regionSelection) : undefined;
    const geoJsonQuery = aoiForUrl
      ? regionSelection ? undefined : JSON.stringify(aoiForUrl.feature)
      : aoiUrlRestoreFailed.current
        ? initialQuery.aoiGeoJson
        : undefined;
    const q = serializeCarbonQuery({
      mode: analysisType === "combined" ? "carbon" : analysisType,
      aoiId: initialQuery.aoiId,
      aoiSource: aoiForUrl?.source ?? (aoiUrlRestoreFailed.current ? initialQuery.aoiSource : undefined),
      aoiName: aoiForUrl?.name ?? (aoiUrlRestoreFailed.current ? initialQuery.aoiName : undefined),
      aoiGeoJson: geoJsonQuery,
      aoiRegion: regionSelectionQuery ?? (aoiUrlRestoreFailed.current ? initialQuery.aoiRegion : undefined),
      year,
      monthFrom: isVegetation ? vegParams.startMonth : carbonPartial.startMonth,
      monthTo: isVegetation ? vegParams.endMonth : carbonPartial.endMonth,
      cloudThreshold: isVegetation ? vegParams.cloudThreshold : carbonPartial.cloudThreshold,
      clipMode: carbonPartial.clipMode,
      showReference: carbonPartial.showReference,
      index: vegTsIndices[0],
      indices: isVegetation ? vegTsIndices : undefined,
      bands: isVegetation ? vegTsBands : undefined,
      timeSeries: isVegetation ? vegTsEnabled : false,
      view: initialQuery.view,
      orientation: initialQuery.orientation,
      opacity: initialQuery.opacity,
    });
    if (typeof window !== "undefined" && window.location.pathname === "/carbon-estimation") {
      window.history.replaceState(null, "", `/carbon-estimation?${q.toString()}`);
    }
  }, [aoi, aoiUrlReady, analysisType, year, carbonPartial.startMonth, carbonPartial.endMonth, carbonPartial.cloudThreshold, carbonPartial.clipMode, carbonPartial.showReference, vegParams.startMonth, vegParams.endMonth, vegParams.cloudThreshold, vegTsIndices, vegTsBands, vegTsEnabled, initialQuery.aoiId, initialQuery.aoiName, initialQuery.aoiRegion, initialQuery.aoiSource, initialQuery.aoiGeoJson, initialQuery.view, initialQuery.orientation, initialQuery.opacity]);

  const [lcParams, setLcParams] = useState<LandCoverParams>({
    datasets: ["Dynamic_World"],
    dwMode: "mode",
    includeImprobableClasses: false,
    dateMode: "year",
    startMonth: 1,
    endMonth: currentMonth,
    selectedMonth: currentMonth,
    startDate: `${yearMax}-01-01`,
    endDate: `${yearMax}-12-31`,
  });

  const [running, setRunning] = useState(false);
  const extraAnalysisRun = useRef<(() => Promise<boolean>) | null>(null);
  const registerExtraRun = useCallback((run: (() => Promise<boolean>) | null) => { extraAnalysisRun.current = run; }, []);
  const [runError, setRunError] = useState<string | null>(null);
  const [poolFailures, setPoolFailures] = useState<AnalysisFailure[]>([]);
  const [retryingJobIds, setRetryingJobIds] = useState<Set<string>>(() => new Set());
  const [results, setResults] = useState<AnalysisResultsBundle>({});
  const carbonPoolRequestArgs = useRef<Partial<Record<CarbonPoolKey, AnalyzeCarbonArgs>>>({});
  const primaryCarbonRequestArgs = useRef<AnalyzeCarbonArgs | null>(null);
  const [reportJobs, setReportJobs] = useState<{ job_id: string; type: string }[]>([]);
  const [processingTimes, setProcessingTimes] = useState<AnalysisProcessingTimes>({});
  const [mapKey, setMapKey] = useState(0);
  const [directLoadEnabled, setDirectLoadEnabled] = useState(false);

  const runDynamicWorldSegmentation = useCallback(async (confidenceThreshold: number): Promise<LandCoverResult> => {
    if (!aoi) throw new Error("Pilih AOI sebelum membuat peta tutupan lahan.");
    const aoiPayload: AoiPayload | null = aoi.feature
      ? { geojson: aoi.feature }
      : aoi.bounds
        ? boundsToPayload(aoi.bounds)
        : null;
    if (!aoiPayload) throw new Error("AOI tidak valid untuk pemetaan tutupan lahan.");
    return analyzeLandCover(aoiPayload, year, {
      datasets: ["Dynamic_World"],
      dwMode: "mode",
      includeImprobableClasses: false,
      dateMode: "year",
      startMonth: 1,
      endMonth: 12,
      selectedMonth: 12,
      confidenceThreshold,
    });
  }, [aoi, year]);

  const addDynamicWorldResult = useCallback((result: LandCoverResult) => {
    setResults((current) => ({
      ...current,
      landcover: { ...(current.landcover ?? {}), ...result },
    }));
    setMapKey((current) => current + 1);
  }, []);

  const carbonParams: CarbonParams = useMemo(() => ({ ...carbonPartial, year }), [carbonPartial, year]);
  const staticPoolModel = ["soil_stock_integration", "ipcc_root_to_shoot"].includes(
    String(selectedModel?.metadata_json?.method ?? ""),
  );
  const carbonDeltaUnsupported = selectedModel?.metadata_json?.time_series_supported === false || staticPoolModel;

  useEffect(() => {
    if (carbonParams.referenceOnly || directLoadEnabled || carbonDeltaUnsupported) setDeltaEnabled(false);
  }, [carbonParams.referenceOnly, directLoadEnabled, carbonDeltaUnsupported]);

  useEffect(() => {
    setResults({});
    setPoolFailures([]);
    carbonPoolRequestArgs.current = {};
    primaryCarbonRequestArgs.current = null;
    setDeltaResult(null);
    setVegTsResult(null);
    setRunError(null);
  }, [aoi?.feature]);

  function patchCarbon(patch: Partial<CarbonPartial>) {
    setCarbonPartial((p) => ({ ...p, ...patch }));
  }

  const changeAnalysisType = useCallback((nextType: AnalysisType) => {
    if (!availableAnalysisTypes.includes(nextType)) return;
    if (nextType === analysisType) return;
    setAnalysisType(nextType);
    setResults({});
    carbonPoolRequestArgs.current = {};
    primaryCarbonRequestArgs.current = null;
    setProcessingTimes({});
    setDeltaResult(null);
    setVegTsResult(null);
    setRunError(null);
    setPoolFailures([]);
    if (nextType === "vegetation" || nextType === "bluecarbon" || nextType === "green_rankings" || nextType === "productivity") {
      setDirectLoadEnabled(false);
      setCarbonPartial((previous) => ({ ...previous, referenceOnly: false, loadOnly: false }));
    }
  }, [analysisType, availableAnalysisTypes]);

  const hasResults = Object.keys(results).length > 0;
  const hasDirectResults = Boolean(results.direct?.length);

  // Publish results to the assistant's grounding context while this module is mounted.
  useEffect(() => {
    useChatContextStore.getState().setAnalysisResults(results as Record<string, unknown>);
    return () => useChatContextStore.getState().setAnalysisResults({});
  }, [results]);

  async function handleRunDelta(): Promise<UiCommandOutcome> {
    if (!aoi) {
      setRunError(t("carbon.err.selectAoi"));
      return { hasResult: false, error: t("carbon.err.selectAoi") };
    }
    const aoiPayload: AoiPayload = aoi.feature
      ? { geojson: aoi.feature }
      : aoi.bounds
        ? boundsToPayload(aoi.bounds)
        : null!;
    if (!aoiPayload) {
      setRunError(t("carbon.err.invalidAoi"));
      return { hasResult: false, error: t("carbon.err.invalidAoi") };
    }
    if (deltaStartYear >= deltaEndYear) {
      setDeltaError(t("carbon.err.startBeforeEnd"));
      return { hasResult: false, error: t("carbon.err.startBeforeEnd") };
    }

    setDeltaRunning(true);
    setDeltaError(null);
    setRunError(null);
    setResults({});
    showLoading(t("carbon.loading.deltaTitle"), `${deltaStartYear} - ${deltaEndYear}`);
    const deltaRequest = {
      aoi: aoiPayload,
      startYear: deltaStartYear,
      endYear: deltaEndYear,
      interval: deltaInterval,
      startMonth: carbonParams.startMonth,
      endMonth: carbonParams.endMonth,
      cloudThreshold: carbonParams.cloudThreshold,
      modelName: carbonParams.modelName,
      cloudMaskTechnique: carbonParams.cloudMaskTechnique,
      includeTiles: deltaIncludeTiles,
      visMin,
      visMax,
      visPalette,
    };
    let outcome: UiCommandOutcome;
    try {
      const res = await analyzeCarbonDelta(deltaRequest);
      setDeltaResult(res);
      outcome = { hasResult: true, error: null };
      setMapKey((k) => k + 1);
    } catch (err) {
      const error = err instanceof ApiError ? err.message : t("carbon.err.deltaFailed");
      setDeltaError(error);
      setPoolFailures([{
        key: "carbon-delta",
        label: c("Perubahan stok karbon", "Carbon stock change"),
        message: error,
        jobId: analysisJobIdFromError(err),
        retryRequest: canRetryAnalysisError(err) ? () => analyzeCarbonDelta(deltaRequest) : undefined,
      }]);
      outcome = { hasResult: false, error };
      setDeltaResult(null);
    } finally {
      hideLoading();
      setDeltaRunning(false);
    }
    return outcome;
  }

  async function handleRunVegTs(): Promise<UiCommandOutcome> {
    if (!aoi) {
      setRunError(t("carbon.err.selectAoi"));
      return { hasResult: false, error: t("carbon.err.selectAoi") };
    }
    const aoiPayload: AoiPayload = aoi.feature
      ? { geojson: aoi.feature }
      : aoi.bounds
        ? boundsToPayload(aoi.bounds)
        : null!;
    if (!aoiPayload) {
      setRunError(t("carbon.err.invalidAoi"));
      return { hasResult: false, error: t("carbon.err.invalidAoi") };
    }
    const selectedBands = vegTsBands.filter((band) => availableVegTsBands.some((option) => option.code === band));
    if (vegTsIndices.length === 0 && selectedBands.length === 0) {
      setVegTsError(t("carbon.err.noVegTsMetric"));
      return { hasResult: false, error: t("carbon.err.noVegTsMetric") };
    }

    setVegTsRunning(true);
    setVegTsError(null);
    setVegTsResult(null);
    setRunError(null);
    setResults({});
    showLoading(t("carbon.loading.vegTsTitle"), `${[...vegTsIndices, ...selectedBands].join(", ")} - ${year}`);
    const vegetationSeriesRequest = {
      aoi: aoiPayload,
      year,
      indices: vegTsIndices,
      bands: selectedBands,
      startMonth: vegParams.startMonth,
      endMonth: vegParams.endMonth,
      cloudThreshold: vegParams.cloudThreshold,
      satellite: vegParams.satellite,
      cloudMaskTechnique: vegParams.cloudMaskTechnique,
    };
    let outcome: UiCommandOutcome;
    try {
      const res = await analyzeVegetationTimeSeries(vegetationSeriesRequest);
      setVegTsResult(res);
      outcome = { hasResult: true, error: null };
    } catch (err) {
      const error = err instanceof ApiError ? err.message : t("carbon.err.vegTsFailed");
      setVegTsError(error);
      setPoolFailures([{
        key: "vegetation-series",
        label: c("Deret waktu indeks vegetasi", "Vegetation index time series"),
        message: error,
        jobId: analysisJobIdFromError(err),
        retryRequest: canRetryAnalysisError(err) ? () => analyzeVegetationTimeSeries(vegetationSeriesRequest) : undefined,
      }]);
      outcome = { hasResult: false, error };
      setVegTsResult(null);
    } finally {
      hideLoading();
      setVegTsRunning(false);
    }
    return outcome;
  }

  async function handleCarbonVisualizationChange(
    target: CarbonPoolKey | "primary",
    stretch: CarbonVisualizationStretch,
  ) {
    const request = target === "primary"
      ? primaryCarbonRequestArgs.current
      : carbonPoolRequestArgs.current[target];
    if (!request) throw new Error("Parameter layer karbon tidak tersedia. Jalankan analisis kembali.");

    const currentResult = target === "primary" ? results.carbon : results.carbonPools?.[target];
    if (currentResult?.model_info?.provider === "ibm_granite_hls") {
      const updated = restyleGraniteResult(currentResult, stretch, request);
      if (!updated) throw new Error("Ubin peta IBM Granite tidak tersedia untuk diatur ulang.");
      if (target === "primary") {
        setResults((current) => ({ ...current, carbon: updated }));
      } else {
        setResults((current) => ({
          ...current,
          carbonPools: { ...(current.carbonPools ?? {}), [target]: updated },
        }));
      }
      return;
    }

    const updated = await analyzeCarbon({ ...request, visualizationStretch: stretch });
    if (target === "primary") {
      setResults((current) => ({ ...current, carbon: updated }));
      return;
    }
    setResults((current) => ({
      ...current,
      carbonPools: { ...(current.carbonPools ?? {}), [target]: updated },
    }));
  }

  async function retryFailedAnalysis(failure: AnalysisFailure, reportProgress: (percent: number) => void): Promise<boolean> {
    if ((!failure.jobId && !failure.retryRequest) || (failure.jobId && retryingJobIds.has(failure.jobId))) return false;
    const retryKey = failure.jobId || failure.key;
    setRetryingJobIds((current) => new Set(current).add(retryKey));
    try {
      const value = failure.jobId
        ? await retryAnalysisJob<unknown>(failure.jobId, {
            timeoutMs: 30 * 60_000,
            onProgress: (progress) => {
              const percent = progress.percent ?? (progress.total && progress.completed != null
                ? (progress.completed / progress.total) * 100
                : undefined);
              if (percent != null) reportProgress(percent);
            },
          })
        : await failure.retryRequest!();
      if (failure.poolKey) {
        setResults((current) => ({
          ...current,
          carbonPools: { ...(current.carbonPools ?? {}), [failure.poolKey!]: value as CarbonResult },
        }));
      } else if (failure.key === "carbon-primary") {
        setResults((current) => ({ ...current, carbon: value as CarbonResult }));
      } else if (failure.key === "vegetation") {
        setResults((current) => ({ ...current, vegetation: value as VegetationResult }));
      } else if (failure.key === "landcover") {
        setResults((current) => ({ ...current, landcover: value as LandCoverResult }));
      } else if (failure.key === "carbon-delta") {
        setDeltaResult(value as CarbonDeltaResponse);
        setDeltaError(null);
      } else if (failure.key === "vegetation-series") {
        setVegTsResult(value as VegetationTimeSeriesResponse);
        setVegTsError(null);
      }
      setMapKey((current) => current + 1);
      setRunError(null);
      window.setTimeout(() => {
        setPoolFailures((current) => current.filter((item) => item.key !== failure.key || item.jobId !== failure.jobId));
      }, 1800);
      return true;
    } catch (error) {
      const message = error instanceof ApiError ? error.message : error instanceof Error ? error.message : c("Percobaan ulang gagal.", "Retry failed.");
      setPoolFailures((current) => current.map((item) =>
        item.key === failure.key && item.jobId === failure.jobId
          ? {
              ...item,
              message,
              jobId: analysisJobIdFromError(error) ?? (canRetryAnalysisError(error) ? item.jobId : undefined),
              retryRequest: canRetryAnalysisError(error) ? item.retryRequest : undefined,
            }
          : item,
      ));
      return false;
    } finally {
      setRetryingJobIds((current) => {
        const next = new Set(current);
        next.delete(retryKey);
        return next;
      });
    }
  }

  async function handleRunBasicCarbon(): Promise<UiCommandOutcome> {
    if (!aoi) {
      const error = t("carbon.err.selectAoi");
      setRunError(error);
      return { hasResult: false, error };
    }
    const aoiPayload: AoiPayload = aoi.feature
      ? { geojson: aoi.feature }
      : aoi.bounds
        ? boundsToPayload(aoi.bounds)
        : null!;
    if (!aoiPayload) {
      const error = t("carbon.err.invalidAoi");
      setRunError(error);
      return { hasResult: false, error };
    }

    setRunning(true);
    setRunError(null);
    setDeltaResult(null);
    setVegTsResult(null);
    setResults({});
    setPoolFailures([]);
    carbonPoolRequestArgs.current = {};
    primaryCarbonRequestArgs.current = null;
    showLoading(t("carbon.loading.runningTitle"), t("carbon.basic.preparing"));
    const poolResults: CarbonPoolResults = {};
    const errors: AnalysisFailure[] = [];
    const startedAt = Date.now();
    try {
      const plan = await buildBasicCarbonPlan(carbonParams.year, aoiPayload);
      let completedPools = 0;
      for (const [index, target] of plan.entries()) {
        const poolLabel = t(`carbon.basic.${target.key}`);
        setLoadingProgress(15 + Math.round((index / plan.length) * 25), `${poolLabel} (${index + 1}/${plan.length})`);
        const params: CarbonParams = {
          ...carbonParams,
          referenceDataset: target.dataset.value,
          datasetYear: target.datasetYear,
          modelName: target.model?.name ?? null,
          referenceOnly: target.referenceOnly,
          loadOnly: false,
          simpleMode: true,
          scale: target.referenceOnly ? undefined : simpleCarbonSummaryScale(aoiPayload),
          clipMode: "clipped",
        };
        try {
          const request: AnalyzeCarbonArgs = {
            aoi: aoiPayload,
            params,
            selectedModel: target.model,
            visMin,
            visMax,
            visPalette,
            visualizationStretch: "p2_98",
            ...(target.model?.metadata_json?.provider === "ibm_granite_hls" ? {
              onProgress: (progress) => {
                const fraction = Math.max(0, Math.min(100, progress.percent ?? 0)) / 100;
                setLoadingProgress(
                  Math.min(90, 40 + Math.round(((completedPools + fraction) / plan.length) * 50)),
                  progress.message || poolLabel,
                );
              },
            } : {}),
          };
          carbonPoolRequestArgs.current[target.key] = request;
          const result = await analyzeCarbon(request);
          poolResults[target.key] = result;
        } catch (err) {
          errors.push({
            key: target.key,
            label: poolLabel,
            message: err instanceof ApiError ? err.message : t("carbon.err.networkError"),
            jobId: analysisJobIdFromError(err),
            poolKey: target.key,
            retryRequest: canRetryAnalysisError(err) ? () => {
              const retryArgs = carbonPoolRequestArgs.current[target.key];
              if (!retryArgs) throw new Error("Parameter pool tidak tersedia. Jalankan analisis pool ini kembali.");
              return analyzeCarbon(retryArgs);
            } : undefined,
          });
        } finally {
          completedPools += 1;
          setLoadingProgress(40 + Math.round((completedPools / plan.length) * 50), `${poolLabel} (${completedPools}/${plan.length})`);
        }
      }

      const elapsed = ((Date.now() - startedAt) / 1000).toFixed(2);
      setResults({ carbonPools: poolResults });
      setProcessingTimes({ carbon: elapsed, total: elapsed });
      setMapKey((key) => key + 1);
      setPoolFailures(errors);
      const errorDetails = errors
        .map(({ label, message, jobId }) => `${label}: ${message}${jobId ? ` (ID: ${jobId})` : ""}`)
        .join(" ");
      if (!Object.keys(poolResults).length) {
        const error = errors.length ? c("Semua pool karbon gagal dihitung.", "All carbon pools failed to calculate.") : t("carbon.basic.noResults");
        setRunError(error);
        return { hasResult: false, error: errorDetails || error };
      }
      if (errors.length) setRunError(c("Sebagian pool karbon belum berhasil dihitung.", "Some carbon pools could not be calculated."));
      return { hasResult: true, error: errorDetails || null };
    } catch (err) {
      const error = err instanceof ApiError ? err.message : err instanceof Error ? err.message : t("carbon.basic.noResults");
      setRunError(error);
      setResults({});
      return { hasResult: false, error };
    } finally {
      hideLoading();
      setRunning(false);
    }
  }

  async function handleRunAnalysis(): Promise<UiCommandOutcome> {
    const previousJobIds = new Set(useAnalysisJobStore.getState().jobs.map((job) => job.job_id));
    setPoolFailures([]);
    setReportJobs([]);
    const captureReportJobs = () => {
      const expectedTypes = new Set(
        analysisType === "combined" ? ["carbon", "carbon_local", "vegetation", "landcover"]
          : analysisType === "carbon" ? ["carbon", "carbon_local", "carbon_delta"]
            : analysisType === "vegetation" ? ["vegetation"]
              : ["landcover"],
      );
      setReportJobs(
        useAnalysisJobStore.getState().jobs
          .filter((job) => !previousJobIds.has(job.job_id) && job.status === "succeeded" && expectedTypes.has(job.type))
          .map(({ job_id, type }) => ({ job_id, type })),
      );
    };
    if (["green_rankings", "productivity"].includes(analysisType)) {
      if (!extraAnalysisRun.current) return { hasResult: false, error: "Parameter analisis belum siap." };
      setRunning(true);
      try { const hasResult = await extraAnalysisRun.current(); return { hasResult, error: hasResult ? null : "Analisis belum menghasilkan estimasi. Periksa parameter dan pesan pada modul." }; }
      finally { setRunning(false); }
    }
    if (analysisType === "carbon" && carbonUiMode === "basic") {
      const outcome = await handleRunBasicCarbon();
      captureReportJobs();
      return outcome;
    }
    if (deltaEnabled && analysisType === "carbon") {
      const outcome = await handleRunDelta();
      captureReportJobs();
      return outcome;
    }
    if (vegTsEnabled && analysisType === "vegetation") {
      const outcome = await handleRunVegTs();
      captureReportJobs();
      return outcome;
    }
    setDeltaResult(null);
    setVegTsResult(null);

    if (directLoadEnabled) {
      if (analysisType === "vegetation") {
        const error = "Mode pemuatan langsung tersedia untuk LULC dan stok karbon, bukan indeks vegetasi.";
        setRunError(error);
        return { hasResult: false, error };
      }
      setRunning(true);
      setRunError(null);
      showLoading("Memuat dataset langsung", "Tanpa AOI dan tanpa model");
      let outcome: UiCommandOutcome;
      try {
        const directLayers = [];
        if (analysisType === "carbon" || analysisType === "combined") {
          directLayers.push({
            ...(await loadDirectCarbonReferenceLayer(carbonParams.referenceDataset, carbonParams.datasetYear, visMin, visMax)),
            analysis_kind: "carbon" as const,
          });
        }
        if (analysisType === "landcover" || analysisType === "combined") {
          const selectedDatasets = lcParams.datasets.length ? lcParams.datasets : ["Dynamic_World"];
          const loaded = await Promise.all(selectedDatasets.map((dataset) => loadDirectLandCoverReferenceLayer(dataset, year, {
            startMonth: lcParams.startMonth,
            endMonth: lcParams.endMonth,
            startDate: lcParams.dateMode === "date" ? lcParams.startDate : undefined,
            endDate: lcParams.dateMode === "date" ? lcParams.endDate : undefined,
          })));
          directLayers.push(...loaded.map((layer) => ({ ...layer, analysis_kind: "landcover" as const })));
        }
        setResults({ direct: directLayers });
        outcome = { hasResult: directLayers.length > 0, error: null };
        setProcessingTimes({ total: "direct" });
        setMapKey((k) => k + 1);
      } catch (err) {
        setResults({});
        const error = err instanceof ApiError ? err.message : "Dataset langsung tidak dapat dimuat.";
        setRunError(error);
        outcome = { hasResult: false, error };
      } finally {
        hideLoading();
        setRunning(false);
      }
      return outcome;
    }

    if (!aoi) {
      setRunError(t("carbon.err.selectAoi"));
      return { hasResult: false, error: t("carbon.err.selectAoi") };
    }
    const aoiPayload: AoiPayload = aoi.feature
      ? { geojson: aoi.feature }
      : aoi.bounds
        ? boundsToPayload(aoi.bounds)
        : null!;
    if (!aoiPayload) {
      setRunError(t("carbon.err.invalidAoi"));
      return { hasResult: false, error: t("carbon.err.invalidAoi") };
    }

    setRunning(true);
    setRunError(null);
    const newResults: AnalysisResultsBundle = {};
    const times: AnalysisProcessingTimes = {};
    const errors: string[] = [];
    const failedJobs: AnalysisFailure[] = [];
    const totalStart = Date.now();

    const runVeg = analysisType === "vegetation" || analysisType === "combined";
    const runLc = analysisType === "landcover" || analysisType === "combined";
    const runCarbon = analysisType === "carbon" || analysisType === "combined";

    showLoading(t("carbon.loading.runningTitle"), t("carbon.loading.preparing"));

    if (runVeg) {
      setLoadingProgress(15, t("carbon.loading.vegProgress"));
      const t0 = Date.now();
      try {
        newResults.vegetation = await analyzeVegetation(aoiPayload, year, vegParams);
      } catch (err) {
        const message = err instanceof ApiError ? err.message : t("carbon.err.networkError");
        errors.push(`${t("carbon.err.vegFailed")}: ${message}`);
        failedJobs.push({
          key: "vegetation",
          label: c("Indeks vegetasi", "Vegetation index"),
          message,
          jobId: analysisJobIdFromError(err),
          retryRequest: canRetryAnalysisError(err) ? () => analyzeVegetation(aoiPayload, year, vegParams) : undefined,
        });
      }
      times.vegetation = ((Date.now() - t0) / 1000).toFixed(2);
    }

    if (runLc) {
      setLoadingProgress(45, t("carbon.loading.lcProgress"));
      const t0 = Date.now();
      try {
        newResults.landcover = await analyzeLandCover(aoiPayload, year, lcParams);
      } catch (err) {
        const message = err instanceof ApiError ? err.message : t("carbon.err.networkError");
        errors.push(`${t("carbon.err.lcFailed")}: ${message}`);
        failedJobs.push({
          key: "landcover",
          label: c("Tutupan lahan", "Land cover"),
          message,
          jobId: analysisJobIdFromError(err),
          retryRequest: canRetryAnalysisError(err) ? () => analyzeLandCover(aoiPayload, year, lcParams) : undefined,
        });
      }
      times.landcover = ((Date.now() - t0) / 1000).toFixed(2);
    }

    if (runCarbon) {
      setLoadingProgress(75, t("carbon.loading.carbonProgress"));
      const t0 = Date.now();
      try {
        const primaryArgs: AnalyzeCarbonArgs = {
          aoi: aoiPayload,
          params: carbonParams,
          selectedModel,
          visMin,
          visMax,
          visPalette,
          visualizationStretch: "p2_98",
          ...(selectedModel?.metadata_json?.provider === "ibm_granite_hls" ? {
            onProgress: (progress) => {
              const fraction = Math.max(0, Math.min(100, progress.percent ?? 0)) / 100;
              setLoadingProgress(75 + Math.min(20, Math.round(fraction * 20)), progress.message || t("carbon.loading.carbonProgress"));
            },
          } : {}),
        };
        primaryCarbonRequestArgs.current = primaryArgs;
        carbonPoolRequestArgs.current = {};
        const primary = analyzeCarbon(primaryArgs);
        const detritus = Promise.all((["litter", "deadwood"] as const).map(async (pool) => {
          try {
            const request: AnalyzeCarbonArgs = {
              aoi: aoiPayload,
              params: { ...carbonParams, referenceDataset: `TROPICAL_${pool.toUpperCase()}_REFERENCE`, datasetYear: 2010, modelName: null, referenceOnly: false, loadOnly: false, simpleMode: true, scale: simpleCarbonSummaryScale(aoiPayload) },
              selectedModel: null,
              visMin,
              visMax,
              visPalette,
              visualizationStretch: "p2_98",
            };
            carbonPoolRequestArgs.current[pool] = request;
            const result = await analyzeCarbon(request);
            return { pool, result };
          } catch (err) {
            const message = err instanceof Error ? err.message : "Estimasi gagal";
            errors.push(`${pool}: ${message}`);
            failedJobs.push({
              key: pool,
              poolKey: pool,
              label: pool === "litter" ? t("carbon.basic.litter") : t("carbon.basic.deadwood"),
              message,
              jobId: analysisJobIdFromError(err),
              retryRequest: canRetryAnalysisError(err) ? () => {
                const retryArgs = carbonPoolRequestArgs.current[pool];
                if (!retryArgs) throw new Error("Parameter pool tidak tersedia. Jalankan analisis pool ini kembali.");
                return analyzeCarbon(retryArgs);
              } : undefined,
            });
            return null;
          }
        }));
        const [primaryResult, additional] = await Promise.allSettled([primary, detritus]);
        if (primaryResult.status === "fulfilled") newResults.carbon = primaryResult.value;
        else {
          const reason = primaryResult.reason;
          const message = reason instanceof Error ? reason.message : "Estimasi pool utama gagal.";
          errors.push(message);
          failedJobs.push({
            key: "carbon-primary",
            label: c("Stok karbon", "Carbon stock"),
            message,
            jobId: analysisJobIdFromError(reason),
            retryRequest: canRetryAnalysisError(reason) && primaryCarbonRequestArgs.current
              ? () => analyzeCarbon(primaryCarbonRequestArgs.current!)
              : undefined,
          });
        }
        if (additional.status === "fulfilled") newResults.carbonPools = Object.fromEntries(additional.value.filter((item) => item != null).map((item) => [item.pool, item.result]));
      } catch (err) {
        const message = err instanceof ApiError ? err.message : t("carbon.err.networkError");
        errors.push(`${t("carbon.err.carbonFailed")}: ${message}`);
        failedJobs.push({
          key: "carbon-primary",
          label: c("Stok karbon", "Carbon stock"),
          message,
          jobId: analysisJobIdFromError(err),
          retryRequest: canRetryAnalysisError(err) && primaryCarbonRequestArgs.current
            ? () => analyzeCarbon(primaryCarbonRequestArgs.current!)
            : undefined,
        });
      }
      times.carbon = ((Date.now() - t0) / 1000).toFixed(2);
    }

    times.total = ((Date.now() - totalStart) / 1000).toFixed(2);
    hideLoading();
    setRunning(false);
    setResults(newResults);
    setPoolFailures(failedJobs);
    setProcessingTimes(times);
    setMapKey((k) => k + 1);
    captureReportJobs();

    if (Object.keys(newResults).length === 0) {
      setRunError(errors.join(" ") || t("carbon.err.noResults"));
    } else if (errors.length) {
      setRunError(errors.join(" "));
    }
    return { hasResult: Object.keys(newResults).length > 0, error: errors.join(" ") || (Object.keys(newResults).length === 0 ? t("carbon.err.noResults") : null) };
  }

  const handleRunAnalysisRef = useRef(handleRunAnalysis);
  handleRunAnalysisRef.current = handleRunAnalysis;

  useEffect(() => registerUiCommands("carbon", {
    read: () => ({
      analysisType,
      analysisYear: year,
      referenceDataset: carbonPartial.referenceDataset,
      datasetYear: carbonPartial.datasetYear,
      referenceOnly: carbonPartial.referenceOnly,
      loadOnly: carbonPartial.loadOnly,
      directGlobal: directLoadEnabled,
      carbonUiMode,
      modelName: selectedModel?.name ?? null,
      startMonth: analysisType === "vegetation" ? vegParams.startMonth : analysisType === "landcover" ? lcParams.startMonth : carbonPartial.startMonth,
      endMonth: analysisType === "vegetation" ? vegParams.endMonth : analysisType === "landcover" ? lcParams.endMonth : carbonPartial.endMonth,
      cloudThreshold: analysisType === "vegetation" ? vegParams.cloudThreshold : carbonPartial.cloudThreshold,
      vegetationStartMonth: vegParams.startMonth,
      vegetationEndMonth: vegParams.endMonth,
      vegetationCloudThreshold: vegParams.cloudThreshold,
      clipMode: carbonPartial.clipMode,
      showReference: carbonPartial.showReference,
      vegetationIndices: vegParams.indices,
      vegetationSensor: vegParams.satellite,
      landcoverDatasets: lcParams.datasets,
      includeImprobableClasses: lcParams.includeImprobableClasses,
      aoiExists: Boolean(aoi),
      running: running || deltaRunning || vegTsRunning,
      error: runError || (deltaEnabled && analysisType === "carbon" ? deltaError : null) || (vegTsEnabled && analysisType === "vegetation" ? vegTsError : null),
      hasResult: analysisType === "vegetation" ? Boolean(vegTsEnabled ? vegTsResult : results.vegetation)
        : analysisType === "landcover" ? Boolean(results.landcover || (directLoadEnabled && results.direct?.length))
        : analysisType === "carbon" ? Boolean(deltaEnabled ? deltaResult : results.carbon || (results.carbonPools && Object.keys(results.carbonPools).length) || (directLoadEnabled && results.direct?.length))
        : Object.keys(results).length > 0,
    }),
    execute: async ({ action, target, parameters }) => {
      const value = parameters?.value;
      if (action === "set_analysis_type" && target === "carbon.analysisType") {
        if (!availableAnalysisTypes.includes(value as AnalysisType)) throw new Error("Jenis analisis tidak tersedia untuk akun ini.");
        changeAnalysisType(value as AnalysisType);
        return;
      }
      if (action === "run_analysis" && target === "carbon.analysis") {
        if (!aoi && !directLoadEnabled && analysisType !== "green_rankings") throw new Error("AOI diperlukan sebelum menjalankan analisis.");
        if (running || deltaRunning || vegTsRunning) throw new Error("Analisis masih berjalan.");
        return handleRunAnalysisRef.current();
      }
      if (action !== "set_parameter") throw new Error(`Perintah ${action} tidak didukung oleh modul karbon.`);
      if (target === "carbon.analysisYear") {
        if (!Number.isInteger(value) || (value as number) < yearMin || (value as number) > yearMax) throw new Error("Tahun analisis di luar rentang yang tersedia.");
        setYear(value as number);
      } else if (target === "carbon.referenceDataset") {
        if (typeof value !== "string" || !value.trim()) throw new Error("Dataset karbon wajib dipilih dari katalog.");
        const available = await listCarbonDatasets();
        if (!available.some((item) => item.value === value && item.isConfigured !== false)) throw new Error("Dataset karbon tidak tersedia atau belum dikonfigurasi.");
        patchCarbon({ referenceDataset: value });
        setSelectedModel(null);
      } else if (target === "carbon.modelName") {
        if (value === null) {
          setSelectedModel(null);
          patchCarbon({ modelName: null });
          return;
        }
        if (typeof value !== "string") throw new Error("Nama model karbon tidak valid.");
        const models = await listCarbonModels(carbonPartial.referenceDataset);
        const model = models.find((item) => item.name === value);
        if (!model) throw new Error("Model tidak tersedia atau tidak kompatibel dengan dataset karbon.");
        setSelectedModel(model);
        patchCarbon({ modelName: model.name });
      } else if (target === "carbon.datasetYear") {
        if (!Number.isInteger(value)) throw new Error("Tahun dataset harus berupa bilangan bulat.");
        const available = await listCarbonDatasets();
        const selected = available.find((item) => item.value === carbonPartial.referenceDataset);
        if (!selected || !carbonDatasetYearOptions(selected).includes(value as number)) throw new Error("Tahun tidak tersedia pada dataset karbon yang dipilih.");
        patchCarbon({ datasetYear: value as number });
      } else if (target === "carbon.referenceOnly") {
        if (typeof value !== "boolean") throw new Error("Mode referensi harus true atau false.");
        patchCarbon({ referenceOnly: value, loadOnly: value ? carbonPartial.loadOnly : false });
        if (value) setDirectLoadEnabled(false);
      } else if (target === "carbon.loadOnly") {
        if (typeof value !== "boolean") throw new Error("Mode muat layer harus true atau false.");
        patchCarbon({ loadOnly: value, referenceOnly: value || carbonPartial.referenceOnly, modelName: value ? null : carbonPartial.modelName });
        if (value) {
          setSelectedModel(null);
          setDirectLoadEnabled(false);
        }
      } else if (target === "carbon.directGlobal") {
        if (typeof value !== "boolean") throw new Error("Mode dataset langsung harus true atau false.");
        setDirectLoadEnabled(value);
        if (value) {
          patchCarbon({ referenceOnly: false, loadOnly: false });
          setDeltaEnabled(false);
          setVegTsEnabled(false);
        }
      } else if (target === "carbon.showReference") {
        if (typeof value !== "boolean") throw new Error("Visibilitas referensi harus true atau false.");
        patchCarbon({ showReference: value });
      } else if (target === "carbon.clipMode") {
        if (value !== "clipped" && value !== "full") throw new Error("Mode clip tidak valid.");
        patchCarbon({ clipMode: value });
      } else if (["carbon.startMonth", "carbon.endMonth", "carbon.cloudThreshold", "carbon.vegetationStartMonth", "carbon.vegetationEndMonth", "carbon.vegetationCloudThreshold"].includes(target)) {
        if (!Number.isInteger(value)) throw new Error("Parameter harus berupa bilangan bulat.");
        const number = value as number;
        const vegetationTarget = target.startsWith("carbon.vegetation") || analysisType === "vegetation";
        const key = target.endsWith("CloudThreshold") || target.endsWith("cloudThreshold") ? "cloudThreshold"
          : target.endsWith("StartMonth") || target.endsWith("startMonth") ? "startMonth" : "endMonth";
        const current = vegetationTarget ? vegParams : analysisType === "landcover" ? lcParams : carbonPartial;
        if (key === "cloudThreshold") {
          if (number < 0 || number > 100) throw new Error("Ambang awan harus 0 sampai 100 persen.");
          if (analysisType === "landcover" && !vegetationTarget) throw new Error("Analisis tutupan lahan tidak menyediakan ambang awan ini.");
        } else {
          if (number < 1 || number > 12) throw new Error("Bulan harus 1 sampai 12.");
          if (key === "startMonth" && number > current.endMonth) throw new Error("Bulan awal harus sebelum bulan akhir.");
          if (key === "endMonth" && number < current.startMonth) throw new Error("Bulan akhir harus setelah bulan awal.");
        }
        if (vegetationTarget) setVegParams((previous) => ({ ...previous, [key]: number }));
        else if (analysisType === "landcover") setLcParams((previous) => ({ ...previous, [key]: number }));
        else patchCarbon({ [key]: number });
      } else if (target === "carbon.vegetationIndices") {
        if (!Array.isArray(value) || !value.length || !value.every((item) => typeof item === "string" && VEGETATION_INDICES.some((idx) => idx.code === item))) throw new Error("Indeks vegetasi tidak tersedia.");
        setVegParams((prev) => ({ ...prev, indices: value as string[] }));
      } else if (target === "carbon.vegetationSensor") {
        if (typeof value !== "string") throw new Error("Sensor vegetasi tidak valid.");
        const catalog = await getVegetationSatellites();
        if (!catalog?.satellites?.[value]) throw new Error("Sensor vegetasi tidak tersedia.");
        setVegParams((prev) => ({ ...prev, satellite: value }));
      } else if (target === "carbon.landcoverDatasets") {
        if (!Array.isArray(value) || !value.length || !value.every((item) => typeof item === "string")) throw new Error("Pilih minimal satu dataset land cover.");
        const catalog = await fetchLandCoverDatasets();
        if (!catalog || !(value as string[]).every((item) => Boolean(catalog[item]))) throw new Error("Dataset land cover tidak tersedia pada katalog.");
        setLcParams((prev) => ({ ...prev, datasets: value as string[] }));
      } else if (target === "carbon.includeImprobableClasses") {
        if (typeof value !== "boolean") throw new Error("Filter kelas harus true atau false.");
        setLcParams((prev) => ({ ...prev, includeImprobableClasses: value }));
      } else {
        throw new Error(`Target ${target} tidak didukung oleh modul karbon.`);
      }
    },
  }), [analysisType, carbonUiMode, year, carbonPartial, selectedModel, vegParams, lcParams, aoi, running, runError, results, directLoadEnabled, yearMin, yearMax, viewerFeatures, isViewerPrincipal, availableAnalysisTypes, changeAnalysisType, deltaRunning, vegTsRunning, deltaEnabled, deltaError, deltaResult, vegTsEnabled, vegTsError, vegTsResult]);

  const reportContext: ReportContext | null = aoi
    ? {
        aoi,
        analysisType,
        year,
        startMonth: carbonParams.startMonth,
        endMonth: carbonParams.endMonth,
        cloudThreshold: carbonParams.cloudThreshold,
        selectedIndices: vegParams.indices,
        processingTimes,
        results,
      }
    : null;

  const aoiPayloadForExport: AoiPayload | null = aoi
    ? aoi.feature
      ? { geojson: aoi.feature }
      : aoi.bounds
        ? boundsToPayload(aoi.bounds)
        : null
    : null;
  const analysisTypeLabel = t(`carbon.statusChip.${analysisType}`);
  const carbonPeriodLabel = deltaEnabled && analysisType === "carbon"
    ? `${deltaStartYear}-${deltaEndYear}`
    : analysisType === "carbon" && (carbonParams.referenceOnly || directLoadEnabled || staticPoolModel)
      ? `dataset ${carbonParams.datasetYear}`
      : String(year);

  return (
    <div className="analysis-page analysis-page-carbon">
      <section className="analysis-hero analysis-hero-carbon" aria-labelledby="carbonHeroTitle">
        <div className="analysis-hero-main">
          <span className="analysis-eyebrow">{t("carbon.hero.eyebrow")}</span>
          <h1 id="carbonHeroTitle">{t("carbon.hero.title")}</h1>
          <p>{t("carbon.hero.subtitle")}</p>
        </div>
        <div className="analysis-hero-status">
          <div className="analysis-status-card">
            <i className="bi bi-bounding-box-circles" />
            <div>
              <span>{t("carbon.status.aoi")}</span>
              <strong>{aoi?.name ?? t("carbon.status.aoiEmpty")}</strong>
            </div>
          </div>
          <div className="analysis-status-card">
            <i className="bi bi-cpu" />
            <div>
              <span>{t("carbon.status.analysis")}</span>
              <strong>{analysisTypeLabel}</strong>
            </div>
          </div>
          <div className="analysis-status-card">
            <i className="bi bi-calendar3" />
            <div>
              <span>{t("carbon.status.period")}</span>
              <strong>{carbonPeriodLabel}</strong>
            </div>
          </div>
        </div>
      </section>

      <div className={`row g-3 align-items-start analysis-settings-layout ${settingsCollapsed ? "settings-collapsed" : ""}`}>
        {settingsCollapsed ? (
          <div className="col-lg-auto analysis-settings-rail">
            <button
              type="button"
              className="analysis-settings-expand"
              onClick={() => setSettingsCollapsed(false)}
              aria-expanded={!settingsCollapsed}
              aria-label={c("Buka panel pengaturan", "Open settings panel")}
              title={c("Buka panel pengaturan", "Open settings panel")}
            >
              <i className="bi bi-chevron-double-right" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="col-lg-3">
        <div className="sidebar analysis-settings-panel">
          <button
            type="button"
            className="analysis-settings-collapse btn-light"
            onClick={() => setSettingsCollapsed(true)}
            aria-expanded={!settingsCollapsed}
            aria-label={c("Sembunyikan panel pengaturan", "Hide settings panel")}
            title={c("Sembunyikan panel pengaturan", "Hide settings panel")}
          >
            <i className="bi bi-chevron-double-left" aria-hidden="true" />
          </button>
          <h5 className="mb-3">
            <i className="bi bi-gear-fill" aria-hidden="true" /> {t("carbon.sidebar.settings")}
          </h5>

          <AnalysisTypeSelector
            value={analysisType}
            availableTypes={availableAnalysisTypes}
            onChange={changeAnalysisType}
          />

          {(analysisType === "carbon" || analysisType === "landcover") && (
            <div className="carbon-mode-switch mb-3" role="group" aria-label={t("carbon.params.title")}>
              <button
                type="button"
                className={`btn btn-sm ${carbonUiMode === "basic" ? "btn-success" : "btn-outline-secondary"}`}
                aria-pressed={carbonUiMode === "basic"}
                onClick={() => {
                  setCarbonUiMode("basic");
                  setDeltaEnabled(false);
                  setDirectLoadEnabled(false);
                  if (analysisType === "carbon") patchCarbon({ referenceOnly: false, loadOnly: false });
                }}
              >
                <i className="bi bi-stars me-1" aria-hidden="true" />{t("carbon.mode.basic")}
              </button>
              <button
                type="button"
                className={`btn btn-sm ${carbonUiMode === "advanced" ? "btn-success" : "btn-outline-secondary"}`}
                aria-pressed={carbonUiMode === "advanced"}
                onClick={() => setCarbonUiMode("advanced")}
              >
                <i className="bi bi-sliders me-1" aria-hidden="true" />{t("carbon.mode.advanced")}
              </button>
            </div>
          )}

          {analysisType === "carbon" && carbonUiMode === "basic" && (
            <details className="carbon-basic-intro mb-3">
              <summary className="carbon-basic-intro__summary">
                <strong><i className="bi bi-lightning-charge me-1" aria-hidden="true" />{t("carbon.basic.title")}</strong>
                <i className="bi bi-chevron-down carbon-basic-intro__chevron" aria-hidden="true" />
              </summary>
              <div className="carbon-basic-intro__content">
                <p className="mb-2">{t("carbon.basic.description")}</p>
                <div className="carbon-basic-pool-tags">
                  <span><i className="bi bi-tree" aria-hidden="true" />{t("carbon.basic.agb")}</span>
                  <span><i className="bi bi-bezier2" aria-hidden="true" />{t("carbon.basic.bgb")}</span>
                  <span><i className="bi bi-layers" aria-hidden="true" />{t("carbon.basic.soc")}</span>
                </div>
                <small>{t("carbon.basic.sourceNote")}</small>
              </div>
            </details>
          )}

          {(analysisType === "combined" || (analysisType === "carbon" && carbonUiMode === "advanced")) && (
            <CarbonParamsPanel
              params={carbonParams}
              onParamsChange={patchCarbon}
              selectedModel={selectedModel}
              onModelSelect={setSelectedModel}
              directLoadEnabled={directLoadEnabled}
              hasAoi={Boolean(aoi)}
              canRunDynamicWorld={availableAnalysisTypes.includes("landcover") || availableAnalysisTypes.includes("combined")}
              onRunDynamicWorld={runDynamicWorldSegmentation}
              onLandCoverResult={addDynamicWorldResult}
              onDirectLoadChange={(enabled) => {
                setDirectLoadEnabled(enabled);
                if (enabled) {
                  setDeltaEnabled(false);
                  setVegTsEnabled(false);
                }
              }}
            />
          )}

          {analysisType === "carbon" && carbonUiMode === "advanced" && (
            <div className="form-check form-switch mb-2">
              <input
                id="enableCarbonDelta"
                className="form-check-input"
                type="checkbox"
                checked={deltaEnabled}
                disabled={carbonParams.referenceOnly || directLoadEnabled || carbonDeltaUnsupported}
                onChange={(e) => setDeltaEnabled(e.target.checked)}
              />
              <label className="form-check-label" htmlFor="enableCarbonDelta">
                <i className="bi bi-clock-history" /> {t("carbon.sidebar.deltaToggle")}
              </label>
            </div>
          )}

          {deltaEnabled && analysisType === "carbon" && carbonUiMode === "advanced" ? (
            <div className="mb-3">
              <label className="form-label">{t("carbon.sidebar.yearRange")}</label>
              <div className="d-flex gap-2 align-items-center mb-1">
                <input
                  id="carbonDeltaStartYear"
                  type="number"
                  className="form-control form-control-sm"
                  min={yearMin}
                  max={yearMax}
                  value={deltaStartYear}
                  onChange={(e) => setDeltaStartYear(Number(e.target.value))}
                />
                <span className="text-muted">–</span>
                <input
                  id="carbonDeltaEndYear"
                  type="number"
                  className="form-control form-control-sm"
                  min={yearMin}
                  max={yearMax}
                  value={deltaEndYear}
                  onChange={(e) => setDeltaEndYear(Number(e.target.value))}
                />
              </div>
              <div className="d-flex gap-2 align-items-center">
                <label className="form-label mb-0 small text-muted" htmlFor="carbonDeltaInterval">
                  {t("carbon.sidebar.interval")}
                </label>
                <input
                  id="carbonDeltaInterval"
                  type="number"
                  className="form-control form-control-sm"
                  style={{ width: 70 }}
                  min={1}
                  max={10}
                  value={deltaInterval}
                  onChange={(e) => setDeltaInterval(Math.max(1, Number(e.target.value)))}
                />
              </div>
              <div className="form-check mt-2">
                <input
                  id="carbonDeltaIncludeTiles"
                  className="form-check-input"
                  type="checkbox"
                  checked={deltaIncludeTiles}
                  onChange={(e) => setDeltaIncludeTiles(e.target.checked)}
                />
                <label className="form-check-label small" htmlFor="carbonDeltaIncludeTiles">
                  {t("carbon.sidebar.includeTiles")}
                </label>
              </div>
              {deltaError && <div className="alert alert-danger py-1 px-2 mt-2 small">{deltaError}</div>}
            </div>
          ) : !(analysisType === "carbon" && carbonUiMode === "advanced" && (carbonParams.referenceOnly || directLoadEnabled || staticPoolModel)) ? (
            <div className="mb-3">
              <label className="form-label">{t(
                analysisType === "carbon" && (carbonUiMode === "basic" || (carbonUiMode === "advanced" && selectedModel && !staticPoolModel))
                  ? "carbon.basic.agbYear"
                  : "carbon.sidebar.year",
              )}</label>
              <input
                id="yearSlider"
                type="range"
                className="form-range"
                min={yearMin}
                max={yearMax}
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
              />
              <div className="text-center">
                <strong>{year}</strong>
                <span id="yearValue" className="visually-hidden">
                  {year}
                </span>
              </div>
            </div>
          ) : null}

          <div className="mb-3">
            <label className="form-label">{t("carbon.sidebar.zoom")}</label>
            <input
              type="range"
              className="form-range"
              min={5}
              max={HIGH_DETAIL_MAX_ZOOM}
              value={zoom}
              onChange={(e) => setZoom(Number(e.target.value))}
            />
            <div className="text-center">
              <strong>{zoom}</strong>
            </div>
          </div>

          <hr />

          {(analysisType === "vegetation" || analysisType === "combined") && (
            <VegetationParamsPanel
              params={vegParams}
              onParamsChange={(patch) => setVegParams((p) => ({ ...p, ...patch }))}
            />
          )}

          {analysisType === "vegetation" && (
            <div className="form-check form-switch mb-2">
              <input
                id="enableVegTimeSeries"
                className="form-check-input"
                type="checkbox"
                checked={vegTsEnabled}
                onChange={(e) => setVegTsEnabled(e.target.checked)}
              />
              <label className="form-check-label" htmlFor="enableVegTimeSeries">
                <i className="bi bi-graph-up" /> {t("carbon.sidebar.vegTsToggle")}
              </label>
            </div>
          )}

          {vegTsEnabled && analysisType === "vegetation" && (
            <div className="mb-3">
              <div className="carbon-info-label">
                <label className="form-label">{t("carbon.sidebar.indexSingle")}</label>
                <InfoTip label={t("carbon.params.moreInfo")} content={t("carbon.sidebar.vegTsHint")} />
              </div>
              <div className="border rounded p-2 mb-2" style={{ maxHeight: 180, overflowY: "auto" }}>
                <div className="d-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: ".25rem .75rem" }}>
                  {vegTsIndexOptions.map((code) => (
                    <label key={code} className="form-check mb-0 small">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        checked={vegTsIndices.includes(code)}
                        onChange={(event) => {
                          setVegTsIndices((previous) => event.target.checked
                            ? [...new Set([...previous, code])]
                            : previous.filter((item) => item !== code));
                          setVegTsResult(null);
                          setVegTsError(null);
                        }}
                      />
                      <span className="form-check-label">{code}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div className="carbon-info-label">
                <label className="form-label">{t("carbon.sidebar.spectralBands")}</label>
                <InfoTip label={t("carbon.params.moreInfo")} content={t("carbon.sidebar.spectralBandsHint")} />
              </div>
              <div className="border rounded p-2" style={{ maxHeight: 160, overflowY: "auto" }}>
                <div className="d-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: ".25rem .75rem" }}>
                  {availableVegTsBands.map(({ code, label }) => (
                    <label key={code} className="form-check mb-0 small">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        checked={vegTsBands.includes(code)}
                        onChange={(event) => {
                          setVegTsBands((previous) => event.target.checked
                            ? [...new Set([...previous, code])]
                            : previous.filter((item) => item !== code));
                          setVegTsResult(null);
                          setVegTsError(null);
                        }}
                      />
                      <span className="form-check-label">{label} ({code})</span>
                    </label>
                  ))}
                </div>
              </div>
              {vegTsError && <div className="alert alert-danger py-1 px-2 mt-2 small">{vegTsError}</div>}
            </div>
          )}

          {(analysisType === "landcover" || analysisType === "combined") && (
            <LandCoverParamsPanel
              params={lcParams}
              year={year}
              showAdvancedOptions={analysisType !== "landcover" || carbonUiMode === "advanced"}
              onParamsChange={(patch) => setLcParams((p) => ({ ...p, ...patch }))}
            />
          )}

          {analysisType === "landcover" && carbonUiMode === "advanced" && (
            <div className="form-check form-switch mb-2">
              <input
                id="directDatasetLoad"
                className="form-check-input"
                type="checkbox"
                checked={directLoadEnabled}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setDirectLoadEnabled(enabled);
                  if (enabled) {
                    setDeltaEnabled(false);
                    setVegTsEnabled(false);
                    // Global loading is independent of AOI reference-only
                    // analysis; keeping both toggles on would be ambiguous.
                    patchCarbon({ referenceOnly: false, loadOnly: false });
                  }
                }}
              />
              <label className="form-check-label small" htmlFor="directDatasetLoad" style={{ display: "inline" }}>
                <i className="bi bi-globe2 me-1" /> {t("carbon.directLoadLabel")}
              </label>
              <span className="text-nowrap align-middle ms-1"><InfoTip label={t("carbon.params.moreInfo")} content={t("carbon.directLoadHint")} /></span>
            </div>
          )}

          {!(["bluecarbon", "productivity"].includes(analysisType)) && <button
            id="runAnalysis"
            className="btn btn-primary w-100 mt-3"
            onClick={handleRunAnalysis}
            disabled={running || deltaRunning || vegTsRunning || (!aoi && !directLoadEnabled && analysisType !== "green_rankings")}
          >
            {running || deltaRunning || vegTsRunning ? (
              <>
                <span className="spinner-border spinner-border-sm me-1" /> {t("carbon.sidebar.analyzing")}
              </>
            ) : (
              <>
                <i className={`bi ${analysisType === "carbon" && carbonUiMode === "basic" ? "bi-lightning-charge-fill" : "bi-play-fill"} me-1`} />
                {analysisType === "carbon" && carbonUiMode === "basic" ? t("carbon.basic.run") : t("carbon.sidebar.runAnalysis")}
              </>
            )}
          </button>}
        </div>
      </div>
        )}

      <div className={settingsCollapsed ? "col" : "col-lg-9"}>
        {analysisType !== "green_rankings" && analysisType !== "bluecarbon" && analysisType !== "productivity" && <AoiPanel aoi={aoi} onAoiChange={setAoi} />}

        {(runError || poolFailures.length > 0) && (
          <div className="alert alert-danger shadow-sm border-start border-2 border-danger mt-3" role="alert" aria-live="assertive">
            <div className="d-flex align-items-start gap-2">
              <i className="bi bi-exclamation-octagon-fill mt-1" aria-hidden="true" />
              <div className="flex-grow-1 min-w-0">
                <div className="fw-semibold">
                  {poolFailures.length
                    ? Object.keys(results).length
                      ? c("Sebagian analisis belum berhasil.", "Some analyses did not complete.")
                      : c("Analisis belum berhasil.", "The analysis did not complete.")
                    : c("Analisis belum berhasil.", "The analysis did not complete.")}
                </div>
                {!poolFailures.length && <div className="mt-1">{runError}</div>}
                {poolFailures.length > 0 && (
                  <>
                    <div className="small mt-1">{c("Rincian kegagalan:", "Failure details:")}</div>
                    <ul className="list-unstyled d-grid gap-2 mt-2 mb-0">
                      {poolFailures.map((failure) => (
                        <li key={`${failure.key}-${failure.jobId ?? failure.message}`} className="rounded border border-danger-subtle bg-white px-3 py-2">
                          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                            <strong>{failure.label}</strong>
                            <span className="text-break flex-grow-1">{failure.message}</span>
                            {(failure.jobId || failure.retryRequest) && (
                              <RetryProgressButton
                                className="btn btn-sm btn-outline-danger flex-shrink-0"
                                onRetry={(reportProgress) => retryFailedAnalysis(failure, reportProgress)}
                                disabled={retryingJobIds.has(failure.jobId || failure.key)}
                                label={c("Coba lagi", "Retry")}
                                title={c("Coba lagi hanya untuk bagian ini", "Retry only this part")}
                                successLabel={c("Selesai", "Done")}
                                failureLabel={c("Gagal", "Failed")}
                                estimateLabel={c("perkiraan", "estimate")}
                                showLabel={false}
                              />
                            )}
                          </div>
                          {failure.jobId && <small className="d-block text-muted mt-1">{c("ID pekerjaan:", "Job ID:")} {failure.jobId}</small>}
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {deltaResult && aoi && (
          <CarbonTimeSeriesPanel
            result={deltaResult}
            zoom={zoom}
            center={aoi.bounds ? [aoi.bounds.getCenter().lat, aoi.bounds.getCenter().lng] : [-2.5, 118]}
            visMin={visMin}
            visMax={visMax}
            visPalette={visPalette}
            legendBins={carbonLegendBins}
          />
        )}

        {vegTsResult && <VegetationTimeSeriesPanel result={vegTsResult} />}

        {analysisType === "bluecarbon" && <BlueCarbonCatalogPanel />}
        {analysisType === "productivity" && <div className="alert alert-info"><i className="bi bi-arrow-right-circle me-2" />{c("Produktivitas NPP/GPP sekarang tersedia sebagai sumber analisis di", "NPP/GPP productivity is now available as an analysis source in")} <a href="/crop-monitoring">{c("Pemantauan Tanaman", "Crop Monitoring")}</a>.</div>}
        {analysisType === "green_rankings" && <GreenRankingsPanel year={year} startMonth={carbonParams.startMonth} endMonth={carbonParams.endMonth} onRunReady={registerExtraRun} onResult={(greenRanking) => setResults({ greenRanking })} />}

        {hasResults && (aoi || results.direct?.length) && !deltaResult && !vegTsResult && analysisType !== "green_rankings" && (
          <>
            {hasDirectResults && <div className="alert alert-info small" role="status">
              {(results.direct ?? []).map((layer) => <div key={layer.dataset}>
                {layer.dataset_name}: {c("tahun dataset referensi", "reference dataset year")} <strong>{layer.effective_year ?? layer.year ?? c("tidak diketahui", "unknown")}</strong>
                {layer.requested_year != null && layer.requested_year !== (layer.effective_year ?? layer.year)
                  ? ` (${c("tahun yang diminta", "requested year")} ${layer.requested_year})` : ""}.
                {layer.target_pool === "aboveground_belowground_biomass_carbon" && ` ${c("Pool: karbon biomassa atas dan bawah tanah.", "Pool: above- and belowground biomass carbon.")}`}
                {layer.target_pool === "soil_organic_carbon" && ` ${c("Pool: karbon organik tanah.", "Pool: soil organic carbon.")}`}
                {layer.target_pool === "belowground_biomass_carbon" && ` ${c("Pool: karbon biomassa akar hidup.", "Pool: live root biomass carbon.")}`}
                {layer.depth_cm && ` ${c("Kedalaman:", "Depth:")} ${layer.depth_cm.join("–")} cm.`}
                {layer.source_period && ` ${c("Periode sumber:", "Source period:")} ${layer.source_period}.`}
                {layer.load_note ? ` ${layer.load_note}` : ""}
              </div>)}
              {c("Peta global dimuat. AOI tidak digunakan; statistik dan total tidak dihitung.", "Global map loaded. The AOI is not used, and statistics and totals are not calculated.")}
            </div>}
            <ResultsMapPanel
              aoi={aoi}
              zoom={zoom}
              results={results}
              visMin={visMin}
              visMax={visMax}
              visPalette={visPalette}
              legendBins={carbonLegendBins}
              showReference={carbonParams.showReference && !carbonParams.referenceOnly && !directLoadEnabled}
              mapKey={mapKey}
              analysisDate={`${year}-12-31`}
              onCarbonVisualizationChange={handleCarbonVisualizationChange}
            />

            {!hasDirectResults && <div className="card">
              <div className="card-header">
                <i className="bi bi-bar-chart-fill me-1" /> {t("carbon.results.statsHeader")}
              </div>
              <div className="card-body">
                <StatsCards results={results} processingTimes={processingTimes} />
                {results.vegetation && <VegStatsTable result={results.vegetation} />}
                {results.landcover && <LandCoverResultTables result={results.landcover} />}
                {results.carbonPools && <CarbonPoolsSummary results={results.carbonPools} />}
                {results.carbon && <CarbonStatsPanel result={results.carbon} />}
              </div>
            </div>}

            {reportContext && aoiPayloadForExport && (
              <ExportPanel
                reportContext={reportContext}
                aoiPayload={aoiPayloadForExport}
                modelName={carbonParams.modelName}
                reportJobs={reportJobs}
              />
            )}
          </>
        )}
        </div>
      </div>
    </div>
  );
}

