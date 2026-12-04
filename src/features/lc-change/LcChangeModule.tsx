import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AoiFeature } from "@/types/map";
import { useI18nStore } from "@/hooks/useI18nStore";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";
import { useUiStore } from "@/hooks/useUiStore";
import { useAoiStore } from "@/hooks/useAoiStore";
import { ApiError } from "@/services/apiClient";
import { retryAnalysisJob } from "@/services/analysisJobs";
import SearchableSelect from "@/components/ui/SearchableSelect";
import InfoTip from "@/components/ui/InfoTip";
import RetryProgressButton from "@/components/ui/RetryProgressButton";
import AoiPickerModal from "@/components/map/AoiPickerModal";
import { analyzeLandCoverChangeMap, analyzeLandCoverYear, analyzeLandCoverTransition } from "./api";
import { fetchLandCoverDatasets } from "@/features/landcover/api";
import {
  canonicalLandCoverKey,
  isPrimaryLandCover,
  landCoverChoices,
  PRIMARY_LULC_DATASETS,
} from "@/features/landcover/catalog";
import { DATASET_NOTES } from "./utils";
import type {
  ChangeMapMode,
  LcChangeMapResponse,
  LcDataset,
  LcYearResult,
  TransitionData,
} from "./types";
import type { LandCoverDatasetCatalog } from "@/features/landcover/types";
import YearSelector from "./components/YearSelector";
import TransitionMatrixTable from "./components/TransitionMatrixTable";
import NetChangeChart from "./components/NetChangeChart";
import TimeSeriesChart from "./components/TimeSeriesChart";
import SummaryPanel from "./components/SummaryPanel";
import BeforeAfterMaps from "./components/BeforeAfterMaps";
import HotspotPanel from "./components/HotspotPanel";
import FusionPanel from "./components/FusionPanel";
import { parseQuery, updateUrlFromState } from "./lib/lcChangeQueryState";
import { registerUiCommands } from "@/features/chatbot/uiCommandBus";
import { useChatContextStore } from "@/features/chatbot/chatContextStore";
import "./lc-change.css";

type Tab = "matrix" | "netchange" | "timeseries" | "maps" | "hotspot" | "fusion";

/** Soft warning threshold - see same constant in carbon/components/AoiPanel.tsx for rationale. */
const AOI_TIMEOUT_RISK_KM2 = 500;

async function waitForRetryCompletion(readBusy: () => boolean, readError: () => string | null, previousError: string | null) {
  let sawBusy = false;
  const startedAt = Date.now();
  while (Date.now() - startedAt < 10 * 60_000) {
    await new Promise((resolve) => setTimeout(resolve, 120));
    sawBusy ||= readBusy();
    if (sawBusy && !readBusy()) {
      const currentError = readError();
      return currentError === previousError || !currentError;
    }
    if (!sawBusy && Date.now() - startedAt > 1_500) return false;
  }
  return false;
}

/**
 * "Mode Tanggal Analisis" (Tahun/Bulan/Tanggal) - 3 mockups the user provided.
 * Only Dynamic World actually honors partial date windows on the backend
 * (analyze_landcover: every other dataset ignores start_month/end_month and
 * start_date/end_date, always using the full calendar year - see the "Berlaku
 * untuk Dynamic World" note already on the month range control). "Tahun" =
 * full Jan-Dec (no extra params beyond `year`); "Bulan" = existing month-range
 * selects; "Tanggal" = absolute start/end dates clipped to each selected year.
 */
type DateMode = "year" | "month" | "date";

/** Dynamic World's first available image in GOOGLE/DYNAMICWORLD/V1. */
const DYNAMIC_WORLD_START_DATE = "2015-06-27";
const DYNAMIC_WORLD_COMPATIBLE_DATASETS = new Set([
  "Dynamic_World",
  "GeoSave_Copernicus_DynamicWorld",
]);

function localDateIso(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Clip a selected absolute date range to one calendar year. */
function dateRangeForYear(
  year: number,
  start: string,
  end: string,
): { start: string; end: string } | null {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const clippedStart = start > yearStart ? start : yearStart;
  const clippedEnd = end < yearEnd ? end : yearEnd;
  return clippedStart <= clippedEnd ? { start: clippedStart, end: clippedEnd } : null;
}

/**
 * Land Cover Change module - before/after year comparison with a transition
 * matrix. Full port of `frontend-nextjs2` LCChange (main.js) +
 * module-lc-change.html, adapted to this app's foundation:
 *  - AOI: legacy reused the Carbon module's global `currentAOI`. This app
 *    now shares AOI across modules via `useAoiStore` (see @/hooks/useAoiStore) -
 *    an AOI set in the Carbon module's AoiPanel (admin/coordinate/draw/upload/
 *    company tabs) shows up here too. LC-Change can still (re)draw/clear the
 *    AOI via its AOI modal, which writes back to the same shared store.
 *  - Charts: legacy used Plotly (Sankey/heatmap/bar/stacked-area), which
 *    isn't installed here (only chart.js/react-chartjs-2). The transition
 *    matrix is a color-scaled HTML table instead of a Plotly heatmap; net
 *    change and time series use chart.js. The Sankey diagram has no
 *    equivalent without adding a new dependency (chartjs-chart-sankey isn't
 *    installed) and is deferred - the matrix table + net-change chart cover
 *    the same information.
 *  - Change map: legacy had one shared Leaflet map with a 4-way mode toggle
 *    (changed/destination/before/after) plus a *separate* "Peta Tahunan"
 *    tab. This port uses the two always-visible before/after MapView
 *    instances mandated by the module foundation: the before/after split is
 *    already the before/after toggle, so the mode toggle only adds an
 *    overlay to the after panel (normal/changed/destination). This also
 *    subsumes the legacy "Peta Tahunan" tab (each panel already shows a
 *    single year's raw classification).
 */
export default function LcChangeModule() {
  const t = useI18nStore((state) => state.t);
  const language = useI18nStore((state) => state.language);
  const copy = useBilingualCopy();
  const query = useMemo(
    () => parseQuery(typeof window !== "undefined" ? window.location.search : ""),
    [],
  );
  const { showLoading, setLoadingProgress, hideLoading } = useUiStore();

  const maxYear = new Date().getFullYear();
  const minYear = 1985;
  const initialYearFrom = Math.max(minYear, Math.min(query.yearFrom ?? maxYear - 1, maxYear - 1));
  const initialYearTo = Math.max(initialYearFrom + 1, Math.min(query.yearTo ?? maxYear, maxYear));

  const aoiState = useAoiStore((s) => s.aoi);
  const setAoiState = useAoiStore((s) => s.setAoi);
  const aoi: AoiFeature | null = aoiState?.feature ?? null;
  // Memoized: AoiDrawingTools' effect depends on this `onChange` identity to
  // decide whether to tear down/recreate its Leaflet FeatureGroup - an inline
  // function here would get a new identity every render (tab switch, dataset
  // fetch, etc.), churning that effect and wiping the just-synced AOI layer
  // (SyncAoiToGroup won't redraw it since none of *its* deps changed).
  const [dataset, setDataset] = useState<LcDataset>(
    canonicalLandCoverKey(query.dataset || "Dynamic_World"),
  );
  const [years, setYears] = useState<number[]>([initialYearFrom, initialYearTo]);
  // Default to Dynamic World's complete available date coverage, clipped to
  // each selected year (full historical years plus the current YTD window).
  const [startMonth, setStartMonth] = useState(query.monthFrom ?? 1);
  const [endMonth, setEndMonth] = useState(query.monthTo ?? 12);
  const [dateMode, setDateMode] = useState<DateMode>("date");
  const [tanggalStart, setTanggalStart] = useState(DYNAMIC_WORLD_START_DATE);
  const [tanggalEnd, setTanggalEnd] = useState(() => localDateIso());
  const todayDate = localDateIso();
  // Dynamic World per-pixel confidence threshold (audit #8) - undefined = no
  // threshold (backend still returns confidence stats using its own 0.5
  // diagnostic default; this only controls whether low-confidence pixels get
  // masked out of the classification itself).
  const [dwThresholdEnabled, setDwThresholdEnabled] = useState(false);
  const [dwProbabilityThreshold, setDwProbabilityThreshold] = useState(
    query.dwProbabilityThreshold ?? 0.5,
  );
  const [aoiModalOpen, setAoiModalOpen] = useState(false);

  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [retryYears, setRetryYears] = useState<number[]>([]);
  const [retryJobIds, setRetryJobIds] = useState<Record<number, string>>({});
  const [yearData, setYearData] = useState<Record<number, LcYearResult>>({});
  const [completedAnalysisSignature, setCompletedAnalysisSignature] = useState<string | null>(null);
  const [activeYears, setActiveYears] = useState<number[]>([]);
  const [periodFromYear, setPeriodFromYear] = useState<number | null>(null);
  const [periodToYear, setPeriodToYear] = useState<number | null>(null);

  const [mode, setMode] = useState<ChangeMapMode>((query.changeMode as ChangeMapMode) || "normal");
  const [changeMapCache, setChangeMapCache] = useState<Record<string, LcChangeMapResponse>>({});
  const [changeMapLoading, setChangeMapLoading] = useState(false);
  const [changeMapError, setChangeMapError] = useState<string | null>(null);
  const [changeMapRetryCount, setChangeMapRetryCount] = useState(0);
  const [tab, setTab] = useState<Tab>("matrix");
  const [trans, setTrans] = useState<TransitionData | null>(null);
  const [transitionLoading, setTransitionLoading] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [transitionRetryCount, setTransitionRetryCount] = useState(0);
  const transitionRetryRef = useRef(transitionRetryCount);
  const changeMapLoadingRef = useRef(changeMapLoading);
  const changeMapErrorRef = useRef(changeMapError);
  const transitionLoadingRef = useRef(transitionLoading);
  const transitionErrorRef = useRef(transitionError);
  changeMapLoadingRef.current = changeMapLoading;
  changeMapErrorRef.current = changeMapError;
  transitionLoadingRef.current = transitionLoading;
  transitionErrorRef.current = transitionError;
  const runGeneration = useRef(0);

  async function retryTransition() {
    const previousError = transitionErrorRef.current;
    setTransitionRetryCount((count) => count + 1);
    return waitForRetryCompletion(() => transitionLoadingRef.current, () => transitionErrorRef.current, previousError);
  }

  async function retryChangeMap() {
    const previousError = changeMapErrorRef.current;
    setChangeMapRetryCount((count) => count + 1);
    return waitForRetryCompletion(() => changeMapLoadingRef.current, () => changeMapErrorRef.current, previousError);
  }

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !["/land-cover-change", "/lc-change"].includes(window.location.pathname)
    )
      return;
    updateUrlFromState({
      ...query,
      dataset,
      yearFrom: years[0],
      yearTo: years[1],
      monthFrom: startMonth,
      monthTo: endMonth,
      dwProbabilityThreshold,
      changeMode: mode,
    });
  }, [query, dataset, years, startMonth, endMonth, dwProbabilityThreshold, mode]);

  // Share the canonical curated catalog and primary fallback with land cover.
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [datasetDocs, setDatasetDocs] = useState<LandCoverDatasetCatalog>({});
  const advancedSources = useMemo(
    () =>
      landCoverChoices(Object.values(datasetDocs), true, true).filter(
        (source) => !isPrimaryLandCover(source),
      ),
    [datasetDocs],
  );
  const hasAdvancedSelection = advancedSources.some((source) => source.key === dataset);
  const showAdvancedToggle = advancedSources.length > 0;
  const datasetOptions = useMemo(() => {
    const entries = Object.values(datasetDocs);
    return landCoverChoices(
      entries.length ? entries : PRIMARY_LULC_DATASETS,
      showAdvanced || hasAdvancedSelection,
      true,
    ).map((source) => ({ value: source.key, label: `${source.name} (${source.resolution})` }));
  }, [datasetDocs, showAdvanced, hasAdvancedSelection]);
  useEffect(() => {
    let cancelled = false;
    fetchLandCoverDatasets()
      .then((catalog) => {
        if (cancelled || !catalog) return;
        const entries = Object.values(catalog);
        if (!entries.length) return;
        setDatasetDocs(catalog);
      })
      .catch(() => {
        /* keep static fallback options */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedDatasetDoc = datasetDocs[dataset];
  const datasetSummary = selectedDatasetDoc
    ? [
        selectedDatasetDoc.year_min || selectedDatasetDoc.year_max
          ? `${selectedDatasetDoc.year_min ?? "-"}–${selectedDatasetDoc.year_max ?? "-"}`
          : "",
        selectedDatasetDoc.class_count
          ? `${selectedDatasetDoc.class_count} ${language === "id" ? "kelas" : "classes"}`
          : "",
        selectedDatasetDoc.collection_version,
        selectedDatasetDoc.resolution,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const datasetInfoContent = selectedDatasetDoc ? (
    <div className="d-grid gap-1">
      <strong>{selectedDatasetDoc.name}</strong>
      {datasetSummary && <span>{datasetSummary}</span>}
      {selectedDatasetDoc.description && <span>{selectedDatasetDoc.description}</span>}
      {selectedDatasetDoc.accuracy && (
        <span>
          <strong>{language === "id" ? "Akurasi:" : "Accuracy:"}</strong>{" "}
          {selectedDatasetDoc.accuracy}
        </span>
      )}
      {!!selectedDatasetDoc.limitations?.length && (
        <span>
          <strong>{language === "id" ? "Catatan:" : "Notes:"}</strong>{" "}
          {selectedDatasetDoc.limitations.join(" ")}
        </span>
      )}
    </div>
  ) : (
    DATASET_NOTES[dataset] ||
    (language === "id"
      ? "Informasi dataset tidak tersedia."
      : "Dataset information is unavailable.")
  );
  const isDynamicWorldCompatible =
    DYNAMIC_WORLD_COMPATIBLE_DATASETS.has(dataset) || datasetDocs[dataset]?.monthly === true;
  const hasConfidence = isDynamicWorldCompatible || dataset === "AlphaEarth_RF";
  const supportedYears = datasetDocs[dataset]?.supported_years;
  useEffect(() => {
    if (!supportedYears?.length) return;
    setYears((previous) => {
      const valid = previous.filter((year) => supportedYears.includes(year));
      if (valid.length === previous.length) return previous;
      return valid.length >= 2 ? valid : supportedYears.slice(-2);
    });
  }, [supportedYears]);
  const dateModeHelp =
    dateMode === "year"
      ? t("lc.fullYearHint")
      : isDynamicWorldCompatible
        ? t("lc.partialDateHint")
        : t("lc.datasetFullYearHint");

  const periodYears = useMemo(() => {
    if (activeYears.length < 2) return { yearA: null, yearB: null };

    const firstYear = activeYears[0];
    const lastYear = activeYears[activeYears.length - 1];
    let fromYear =
      periodFromYear != null && activeYears.includes(periodFromYear) ? periodFromYear : firstYear;
    let toYear =
      periodToYear != null && activeYears.includes(periodToYear) ? periodToYear : lastYear;

    if (fromYear === toYear) {
      toYear =
        activeYears.find((year) => year > fromYear) ??
        activeYears.find((year) => year < fromYear) ??
        toYear;
    }
    if (fromYear > toYear) [fromYear, toYear] = [toYear, fromYear];

    return { yearA: fromYear, yearB: toYear };
  }, [activeYears, periodFromYear, periodToYear]);
  const { yearA, yearB } = periodYears;

  // Mirror AOI + transition summary for the SaveGeo Assistant's grounding context
  // (pageContext.ts buildGeoAiContext()) through the typed chat-context store.
  useEffect(() => {
    useChatContextStore.getState().setLcChange({
      aoi: aoi ? (aoi as unknown as GeoJSON.GeoJSON) : null,
      dataset,
      from_year: yearA,
      to_year: yearB,
      transition: trans
        ? {
            dataset,
            from_year: yearA,
            to_year: yearB,
            gains: trans.gains,
            losses: trans.losses,
            matrix: trans.matrix,
          }
        : null,
    });
    return () => useChatContextStore.getState().setLcChange(null);
  }, [aoi, dataset, yearA, yearB, trans]);

  const changeMapCacheKey =
    yearA != null && yearB != null
      ? `${dataset}:${yearA}:${yearB}:${dateMode}:${startMonth}:${endMonth}:${tanggalStart}:${tanggalEnd}`
      : null;
  const changeMapData = changeMapCacheKey ? (changeMapCache[changeMapCacheKey] ?? null) : null;
  const dateRangeA =
    dateMode === "date" && isDynamicWorldCompatible && yearA != null
      ? dateRangeForYear(yearA, tanggalStart, tanggalEnd)
      : null;
  const dateRangeB =
    dateMode === "date" && isDynamicWorldCompatible && yearB != null
      ? dateRangeForYear(yearB, tanggalStart, tanggalEnd)
      : null;
  const analysisSignature = JSON.stringify({
    aoi,
    years,
    dataset,
    dateMode,
    startMonth,
    endMonth,
    tanggalStart,
    tanggalEnd,
    dwThresholdEnabled,
    dwProbabilityThreshold,
  });

  const transitionRequestKey = JSON.stringify({
    aoi,
    dataset,
    yearA,
    yearB,
    dateMode,
    startMonth,
    endMonth,
    dateRangeA,
    dateRangeB,
    threshold: hasConfidence && dwThresholdEnabled ? dwProbabilityThreshold : undefined,
  });
  useEffect(() => {
    let cancelled = false;
    const isRetry = transitionRetryRef.current !== transitionRetryCount;
    transitionRetryRef.current = transitionRetryCount;
    if (!isRetry) {
      setTrans(null);
      setTransitionError(null);
    }
    setTransitionLoading(false);
    if (
      completedAnalysisSignature !== analysisSignature ||
      !aoi ||
      yearA == null ||
      yearB == null ||
      !yearData[yearA] ||
      !yearData[yearB]
    )
      return;
    setTransitionLoading(true);
    analyzeLandCoverTransition({
      aoi: { geojson: aoi },
      dataset,
      from_year: yearA,
      to_year: yearB,
      start_month: dateMode === "year" ? 1 : startMonth,
      end_month: dateMode === "year" ? 12 : endMonth,
      ...(dateRangeA && dateRangeB
        ? {
            from_start_date: dateRangeA.start,
            from_end_date: dateRangeA.end,
            to_start_date: dateRangeB.start,
            to_end_date: dateRangeB.end,
          }
        : {}),
      ...(hasConfidence && dwThresholdEnabled
        ? { dw_probability_threshold: dwProbabilityThreshold }
        : {}),
    })
      .then((result) => {
        if (!cancelled) {
          setTrans(result);
          if (isRetry) window.setTimeout(() => setTransitionError(null), 1800);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setTransitionError(
            error instanceof Error ? error.message : "Gagal menghitung transisi piksel.",
          );
      })
      .finally(() => {
        if (!cancelled) setTransitionLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // The serialized request covers AOI, periods, source, and threshold.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transitionRequestKey, yearData, completedAnalysisSignature, analysisSignature, transitionRetryCount]);

  // Fetch the changed-pixel map for the current pair whenever it's needed
  // (matrix/netchange/timeseries tabs don't need it - only fetch lazily when
  // the maps tab is active or already cached, mirroring legacy's on-demand load).
  useEffect(() => {
    if (
      completedAnalysisSignature !== analysisSignature ||
      !aoi ||
      !changeMapCacheKey ||
      tab !== "maps" ||
      changeMapCache[changeMapCacheKey] ||
      yearA == null ||
      yearB == null ||
      (dateMode === "date" && isDynamicWorldCompatible && (!dateRangeA || !dateRangeB))
    ) {
      return;
    }
    let cancelled = false;
    setChangeMapLoading(true);
    analyzeLandCoverChangeMap({
      aoi: { geojson: aoi },
      dataset,
      from_year: yearA,
      to_year: yearB,
      start_month: dateMode === "year" ? 1 : startMonth,
      end_month: dateMode === "year" ? 12 : endMonth,
      // Dynamic World dates are clipped to each comparison year, so a
      // historical full year can be compared with the current YTD window.
      ...(dateRangeA && dateRangeB
        ? {
            from_start_date: dateRangeA.start,
            from_end_date: dateRangeA.end,
            to_start_date: dateRangeB.start,
            to_end_date: dateRangeB.end,
          }
        : {}),
      ...(hasConfidence && dwThresholdEnabled
        ? { dw_probability_threshold: dwProbabilityThreshold }
        : {}),
    })
      .then((data) => {
        if (cancelled) return;
        setChangeMapCache((prev) => ({ ...prev, [changeMapCacheKey]: data }));
        window.setTimeout(() => setChangeMapError(null), 1800);
      })
      .catch((err) => {
        if (cancelled) return;
        setChangeMapError(err instanceof ApiError ? err.message : "Gagal memuat peta perubahan.");
      })
      .finally(() => {
        if (!cancelled) setChangeMapLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aoi, changeMapCacheKey, tab, completedAnalysisSignature, analysisSignature, changeMapRetryCount]);

  const onDatasetChange = (value: LcDataset) => {
    value = canonicalLandCoverKey(value);
    setDataset(value);
    if (datasetDocs[value]?.monthly !== true && !DYNAMIC_WORLD_COMPATIBLE_DATASETS.has(value))
      setDateMode("year");
  };

  /** Per-year request params for the current dateMode (see DateMode above). */
  const dateParamsForYear = useCallback(
    (
      year: number,
    ): {
      start_month: number;
      end_month: number;
      start_date?: string;
      end_date?: string;
    } | null => {
      if (dateMode === "year") return { start_month: 1, end_month: 12 };
      if (dateMode === "date" && isDynamicWorldCompatible) {
        const range = dateRangeForYear(year, tanggalStart, tanggalEnd);
        if (!range) return null;
        return {
          start_month: Number(range.start.slice(5, 7)),
          end_month: Number(range.end.slice(5, 7)),
          start_date: range.start,
          end_date: range.end,
        };
      }
      if (dateMode === "date") return { start_month: 1, end_month: 12 };
      return { start_month: startMonth, end_month: endMonth };
    },
    [dateMode, isDynamicWorldCompatible, tanggalStart, tanggalEnd, startMonth, endMonth],
  );

  useEffect(() => {
    runGeneration.current += 1;
    setYearData({});
    setActiveYears([]);
    setChangeMapCache({});
    setRunError(null);
    setRetryYears([]);
    setRetryJobIds({});
  }, [
    aoi,
    years,
    dataset,
    dateMode,
    startMonth,
    endMonth,
    tanggalStart,
    tanggalEnd,
    dwThresholdEnabled,
    dwProbabilityThreshold,
  ]);

  const runAnalysis = useCallback(async (onlyFailedYears = false, reportProgress?: (percent: number) => void) => {
    const generation = runGeneration.current;
    if (!aoi) {
      setRunError(t("lc.run.drawAoiFirst"));
      return false;
    }
    const uniqueYears = [...new Set(years)]
      .sort((a, b) => a - b)
      .filter(
        (year) =>
          dateMode !== "date" || !isDynamicWorldCompatible || dateParamsForYear(year) != null,
      );
    if (uniqueYears.length < 2) {
      setRunError(
        dateMode === "date" && isDynamicWorldCompatible
          ? t("lc.run.dateRangeNeedsTwoYears")
          : t("lc.run.selectTwoYears"),
      );
      return false;
    }

    const yearsToRun = onlyFailedYears
      ? retryYears.filter((year) => uniqueYears.includes(year))
      : uniqueYears;
    if (!yearsToRun.length) return false;

    if (!onlyFailedYears) setRunError(null);
    setRunning(true);
    if (!onlyFailedYears) setRetryYears([]);
    if (!onlyFailedYears) setChangeMapCache({});
    setChangeMapError(null);
    if (!onlyFailedYears) {
      setYearData({});
      setActiveYears([]);
    }
    const collected: Record<number, LcYearResult> = onlyFailedYears ? { ...yearData } : {};
    const failedYears: Array<{ year: number; message: string; jobId?: string }> = [];

    showLoading(t("lc.analysisProgress.title"), t("lc.analysisProgress.yearsProcessed", { processed: 0, total: yearsToRun.length }));
    let processedYears = 0;
    // The analysis worker pool is small. Run two yearly summaries in parallel
    // to use it efficiently without flooding the job queue for long ranges.
    for (let i = 0; i < yearsToRun.length; i += 2) {
      if (generation !== runGeneration.current) break;
      const batch = yearsToRun.slice(i, i + 2);
      await Promise.all(
        batch.map(async (year) => {
          try {
            const request: Parameters<typeof analyzeLandCoverYear>[0] = {
              aoi: { geojson: aoi },
              year,
              datasets: [dataset],
              ...(dateParamsForYear(year) ?? { start_month: 1, end_month: 12 }),
              ...(hasConfidence && dwThresholdEnabled
                ? { dw_probability_threshold: dwProbabilityThreshold }
                : {}),
            };
            const savedJobId = onlyFailedYears ? retryJobIds[year] : undefined;
            const res = savedJobId
              ? await retryAnalysisJob<Awaited<ReturnType<typeof analyzeLandCoverYear>>>(savedJobId, {
                  timeoutMs: 650_000,
                  onProgress: (progress) => {
                    const percent = progress.percent ?? (progress.total && progress.completed != null ? progress.completed / progress.total * 100 : undefined);
                    if (percent != null) reportProgress?.((processedYears + percent / 100) / yearsToRun.length * 100);
                  },
                })
              : await analyzeLandCoverYear(request);
            const bucket = res[dataset];
            if (bucket?.classes) {
              collected[year] = bucket;
            } else {
              failedYears.push({ year, message: "Backend tidak mengembalikan kelas land cover." });
            }
          } catch (err) {
            console.error(`LC-change: gagal memuat tahun ${year}`, err);
            const jobId = err instanceof ApiError && err.payload && typeof err.payload === "object"
              ? (err.payload as { job_id?: unknown }).job_id
              : undefined;
            failedYears.push({
              year,
              message:
                err instanceof ApiError ? err.message : "Kesalahan saat memproses Dynamic World.",
            });
            if (typeof jobId === "string" && err instanceof ApiError && (err.status === 0 || err.status >= 500 || [408, 425, 429].includes(err.status))) {
              failedYears[failedYears.length - 1] = { ...failedYears[failedYears.length - 1], jobId };
            }
          } finally {
            if (generation === runGeneration.current) {
              processedYears += 1;
              setLoadingProgress(
                Math.round((processedYears / yearsToRun.length) * 85) + 5,
                t("lc.analysisProgress.yearsProcessed", { processed: processedYears, total: yearsToRun.length }),
              );
              reportProgress?.(processedYears / yearsToRun.length * 100);
            }
          }
        }),
      );
    }
    hideLoading();
    setRunning(false);
    if (generation !== runGeneration.current) return false;

    const successYears = Object.keys(collected)
      .map(Number)
      .sort((a, b) => a - b);
    failedYears.sort((a, b) => a.year - b.year);
    setYearData(collected);
    if (failedYears.length) setRetryYears(failedYears.map(({ year }) => year));
    else if (onlyFailedYears) window.setTimeout(() => setRetryYears([]), 1800);
    else setRetryYears([]);
    setRetryJobIds(Object.fromEntries(failedYears.flatMap(({ year, jobId }) => jobId ? [[year, jobId] as const] : [])));
    if (successYears.length < 2) {
      const detail = failedYears.map(({ year, message }) => `${year}: ${message}`).join(" | ");
      setRunError(
        detail
          ? `Minimal 2 tahun harus berhasil. ${detail}`
          : "Data tidak cukup (minimal 2 tahun berhasil). Coba ubah parameter.",
      );
      return false;
    }
    if (failedYears.length) {
      const detail = failedYears.map(({ year, message }) => `${year}: ${message}`).join(" | ");
      setRunError(`Sebagian tahun berhasil, tetapi ${detail}`);
    } else if (onlyFailedYears) {
      window.setTimeout(() => setRunError(null), 1800);
    }
    setCompletedAnalysisSignature(analysisSignature);
    setActiveYears(successYears);
    setPeriodFromYear(successYears[0]);
    setPeriodToYear(successYears[successYears.length - 1]);
    setTab("matrix");
    return failedYears.length === 0;
  }, [
    analysisSignature,
    aoi,
    years,
    retryYears,
    retryJobIds,
    yearData,
    dataset,
    dateMode,
    isDynamicWorldCompatible,
    dateParamsForYear,
    hasConfidence,
    dwThresholdEnabled,
    dwProbabilityThreshold,
    showLoading,
    setLoadingProgress,
    hideLoading,
    t,
  ]);

  useEffect(
    () =>
      registerUiCommands("lc_change", {
        read: () => ({
          dataset,
          availableDatasets: datasetOptions.map((item) => item.value),
          fromYear: years[0] ?? null,
          toYear: years[years.length - 1] ?? null,
          startMonth,
          endMonth,
          aoiExists: Boolean(aoi),
          running,
          error: runError,
          hasResult: activeYears.length >= 2,
        }),
        execute: async ({ action, target, parameters }) => {
          const value = parameters?.value;
          if (action === "run_analysis" && target === "lc_change.analysis") {
            if (!aoi) throw new Error(t("lc.action.aoiRequired"));
            if (running) throw new Error(t("lc.action.analysisRunning"));
            if (years.length < 2 || years[0] >= years[years.length - 1])
              throw new Error(t("lc.action.yearOrder"));
            await runAnalysis();
            return;
          }
          if (action !== "set_parameter")
              throw new Error(t("lc.action.unsupportedCommand", { action }));
          if (target === "lc_change.dataset") {
            if (
              typeof value !== "string" ||
              !datasetOptions.some((item) => item.value === canonicalLandCoverKey(value))
            )
              throw new Error(t("lc.action.datasetUnavailable"));
            setDataset(canonicalLandCoverKey(value));
          } else if (target === "lc_change.fromYear" || target === "lc_change.toYear") {
            if (
              !Number.isInteger(value) ||
              (value as number) < minYear ||
              (value as number) > maxYear
            )
              throw new Error(t("lc.action.yearOutOfRange"));
            const from = target === "lc_change.fromYear" ? (value as number) : years[0];
            const to = target === "lc_change.toYear" ? (value as number) : years[years.length - 1];
            if (from >= to) throw new Error(t("lc.action.yearOrder"));
            const doc = datasetDocs[dataset];
            if (
              doc &&
              ((doc.year_min && from < doc.year_min) || (doc.year_max && to > doc.year_max))
            )
              throw new Error(t("lc.action.yearUnavailable"));
            setYears([from, to]);
          } else if (target === "lc_change.startMonth" || target === "lc_change.endMonth") {
            if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > 12)
              throw new Error(t("lc.action.monthRange"));
            const from = target === "lc_change.startMonth" ? (value as number) : startMonth;
            const to = target === "lc_change.endMonth" ? (value as number) : endMonth;
            if (from > to) throw new Error(t("lc.action.monthOrder"));
            if (!isDynamicWorldCompatible)
              throw new Error(t("lc.action.monthDynamicWorldOnly"));
            setDateMode("month");
            if (target === "lc_change.startMonth") setStartMonth(from);
            else setEndMonth(to);
          } else {
            throw new Error(t("lc.action.unsupportedTarget", { target }));
          }
        },
      }),
    [
      dataset,
      years,
      startMonth,
      endMonth,
      aoi,
      running,
      runError,
      activeYears,
      datasetOptions,
      datasetDocs,
      minYear,
      maxYear,
      isDynamicWorldCompatible,
      runAnalysis,
      t,
    ],
  );

  const downloadData = () => {
    const payload = {
      export_date: new Date().toISOString(),
      dataset,
      aoi_name: aoi ? "AOI tergambar" : "unknown",
      years_analyzed: activeYears,
      year_data: yearData,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lc_change_${dataset}_${activeYears.join("-")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasResults = activeYears.length >= 2 && trans != null && yearA != null && yearB != null;
  const selectedYearRange = [...new Set(years)].sort((a, b) => a - b);
  const yearRangeLabel = selectedYearRange.length
    ? `${selectedYearRange[0]}-${selectedYearRange[selectedYearRange.length - 1]}`
    : "-";
  const periodFromOptions = activeYears.slice(0, -1).map((year) => ({
    value: String(year),
    label: String(year),
  }));
  const periodToOptions = activeYears
    .filter((year) => yearA == null || year > yearA)
    .map((year) => ({ value: String(year), label: String(year) }));

  const handlePeriodFromChange = (value: string) => {
    const nextFromYear = Number(value);
    setPeriodFromYear(nextFromYear);
    if (yearB == null || nextFromYear >= yearB) {
      setPeriodToYear(activeYears.find((year) => year > nextFromYear) ?? null);
    }
  };

  const handlePeriodToChange = (value: string) => {
    setPeriodToYear(Number(value));
  };

  const monthOptions = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "Mei",
    "Jun",
    "Jul",
    "Agt",
    "Sep",
    "Okt",
    "Nov",
    "Des",
  ];

  return (
    <div className="analysis-page analysis-page-lc">
      <section className="analysis-hero analysis-hero-lc" aria-labelledby="lcChangeHeroTitle">
        <div className="analysis-hero-main">
          <span className="analysis-eyebrow">{t("lc.eyebrow")}</span>
          <h1 id="lcChangeHeroTitle">{t("lc.title")}</h1>
          <p>{t("lc.description")}</p>
        </div>
        <div className="analysis-hero-status">
          <div className="analysis-status-card">
            <i className="bi bi-vector-pen" />
            <div>
              <span>AOI</span>
              <strong>
                {aoiState?.areaKm2 != null
                  ? `${aoiState.areaKm2.toFixed(2)} km2`
                  : t("lc.notDrawn")}
              </strong>
            </div>
          </div>
          <div className="analysis-status-card">
            <i className="bi bi-layers" />
            <div>
              <span>{t("lc.dataset")}</span>
              <strong>{dataset.replace(/_/g, " ")}</strong>
            </div>
          </div>
          <div className="analysis-status-card">
            <i className="bi bi-calendar-range" />
            <div>
              <span>{t("lc.year")}</span>
              <strong>{yearRangeLabel}</strong>
            </div>
          </div>
        </div>
      </section>

      <div className="row g-3">
        {/* Control panel */}
        <div className="col-lg-3">
          <div className="sidebar">
            <h5 className="mb-3">
              <i className="fas fa-cog" /> {t("lc.settings")}
            </h5>

            <div className="mb-3">
              <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
                <label className="form-label fw-bold mb-0">
                  <i className="fas fa-map-marker-alt" /> {t("lc.aoi")}
                </label>
                <div className="d-flex align-items-center gap-2">
                  {!aoi && <small className="text-warning">{t("lc.aoiMissing")}</small>}
                  {aoiState?.areaKm2 != null && aoiState.areaKm2 >= AOI_TIMEOUT_RISK_KM2 && (
                    <small className="text-warning">
                      <i className="fas fa-triangle-exclamation" /> {t("lc.largeAoiShort")}
                    </small>
                  )}
                  <InfoTip
                    label={t("lc.moreInfo")}
                    content={
                      !aoi
                        ? t("lc.chooseAoi")
                        : aoiState?.areaKm2 != null && aoiState.areaKm2 >= AOI_TIMEOUT_RISK_KM2
                          ? t("lc.aoiLargeHint", { area: aoiState.areaKm2.toFixed(0) })
                          : t("lc.aoiHelp")
                    }
                  />
                </div>
              </div>
              {aoi ? (
                <div className="alert alert-success py-2 mb-0" style={{ fontSize: ".8rem" }}>
                  <i className="fas fa-check-circle" /> {t("lc.aoiDrawn")} ({aoi.geometry.type})
                  {aoiState?.areaKm2 != null && <> &middot; {aoiState.areaKm2.toFixed(2)} km²</>}
                </div>
              ) : null}
              <button
                type="button"
                className="btn btn-sm btn-outline-success w-100 mt-2"
                onClick={() => setAoiModalOpen(true)}
              >
                <i className="bi bi-bounding-box-circles" /> {t("lc.selectDrawAoi")}
              </button>
              {aoi && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary w-100 mt-2"
                  onClick={() => setAoiState(null)}
                >
                  <i className="fas fa-eraser" /> {t("lc.removeAoi")}
                </button>
              )}
            </div>

            <hr />

            <div className="mb-3">
              <div className="d-flex align-items-center gap-2 mb-1">
                <label className="form-label fw-bold mb-0" htmlFor="lcChangeDataset">
                  <i className="fas fa-database" /> {t("lc.datasetLulc")}
                </label>
                <InfoTip label={t("lc.moreInfo")} content={datasetInfoContent} />
              </div>
              {showAdvancedToggle && (
                <div className="form-check form-switch d-flex align-items-center gap-2 mb-2">
                  <input
                    id="lc-change-advanced"
                    type="checkbox"
                    className="form-check-input mt-0"
                    checked={showAdvanced || hasAdvancedSelection}
                    disabled={hasAdvancedSelection}
                    onChange={(event) => setShowAdvanced(event.target.checked)}
                  />
                  <label htmlFor="lc-change-advanced" className="form-check-label small">
                    {language === "id" ? "Dataset lanjutan" : "Advanced datasets"}
                  </label>
                  <InfoTip
                    label={t("lc.moreInfo")}
                    content={
                      language === "id"
                        ? "Menampilkan dataset khusus dan model eksperimental yang tersedia. Model RF belum memiliki validasi lokal independen."
                        : "Show available specialist datasets and experimental models. The RF model has not been independently validated locally."
                    }
                  />
                </div>
              )}
              <SearchableSelect
                id="lcChangeDataset"
                value={dataset}
                onChange={(v) => onDatasetChange(v as LcDataset)}
                options={datasetOptions.map((d) => ({ value: d.value, label: d.label }))}
              />
            </div>

            <div className="mb-3">
              <div className="d-flex align-items-center gap-2 mb-1">
                <label className="form-label fw-bold mb-0">
                  <i className="fas fa-calendar-alt" /> {t("lc.analysisYears")}
                </label>
                <InfoTip label={t("lc.moreInfo")} content={t("lc.yearsHelp")} />
              </div>
              <YearSelector
                years={years}
                minYear={datasetDocs[dataset]?.year_min ?? minYear}
                maxYear={datasetDocs[dataset]?.year_max ?? maxYear}
                supportedYears={supportedYears}
                onChange={setYears}
              />
            </div>

            <div className="mb-3">
              <div className="d-flex align-items-center gap-2 mb-1">
                <label className="form-label fw-bold mb-0">
                  <i className="fas fa-calendar" /> {t("lc.dateMode")}
                </label>
                <InfoTip label={t("lc.moreInfo")} content={dateModeHelp} />
              </div>
              <div className="btn-group w-100" role="group">
                <button
                  type="button"
                  className={`btn btn-sm ${dateMode === "year" ? "btn-warning" : "btn-outline-secondary"}`}
                  onClick={() => setDateMode("year")}
                >
                  {t("lc.yearMode")}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${dateMode === "month" ? "btn-warning" : "btn-outline-secondary"}`}
                  onClick={() => setDateMode("month")}
                >
                  {t("lc.monthMode")}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${dateMode === "date" ? "btn-warning" : "btn-outline-secondary"}`}
                  onClick={() => setDateMode("date")}
                >
                  {t("lc.dateModeShort")}
                </button>
              </div>

              {dateMode === "month" && (
                <div className="mt-2">
                  <div className="d-flex align-items-center gap-2">
                    <select
                      className="form-select form-select-sm"
                      value={startMonth}
                      onChange={(e) => setStartMonth(Number(e.target.value))}
                    >
                      {monthOptions.map((m, i) => (
                        <option key={m} value={i + 1}>
                          {m}
                        </option>
                      ))}
                    </select>
                    <span className="text-muted">–</span>
                    <select
                      className="form-select form-select-sm"
                      value={endMonth}
                      onChange={(e) => setEndMonth(Number(e.target.value))}
                    >
                      {monthOptions.map((m, i) => (
                        <option key={m} value={i + 1}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {dateMode === "date" && (
                <div className="mt-2">
                  <div className="d-flex align-items-center gap-2 lc-date-range-controls">
                    <input
                      type="date"
                      className="form-control form-control-sm lc-date-range-input"
                      min={DYNAMIC_WORLD_START_DATE}
                      max={tanggalEnd || todayDate}
                      value={tanggalStart}
                      onChange={(e) => {
                        if (e.target.value) setTanggalStart(e.target.value);
                      }}
                    />
                    <span className="text-muted">–</span>
                    <input
                      type="date"
                      className="form-control form-control-sm lc-date-range-input"
                      min={tanggalStart || DYNAMIC_WORLD_START_DATE}
                      max={todayDate}
                      value={tanggalEnd}
                      onChange={(e) => {
                        if (e.target.value) setTanggalEnd(e.target.value);
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {hasConfidence && (
              <div className="mb-3">
                <div className="d-flex align-items-center justify-content-between gap-2 mb-1">
                  <div className="form-check form-switch mb-0">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      id="lcDwThresholdSwitch"
                      checked={dwThresholdEnabled}
                      onChange={(e) => setDwThresholdEnabled(e.target.checked)}
                    />
                    <label className="form-check-label fw-bold" htmlFor="lcDwThresholdSwitch">
                      <i className="fas fa-shield-halved" /> {t("lc.confidenceThreshold")}
                    </label>
                  </div>
                  <InfoTip
                    label={t("lc.moreInfo")}
                    content={t(
                      dwThresholdEnabled ? "lc.confidenceMaskHint" : "lc.confidenceDisabledHint",
                    )}
                  />
                </div>
                {dwThresholdEnabled && (
                  <>
                    <div className="d-flex align-items-center gap-2">
                      <input
                        type="range"
                        className="form-range"
                        min={0.1}
                        max={0.9}
                        step={0.05}
                        value={dwProbabilityThreshold}
                        onChange={(e) => setDwProbabilityThreshold(Number(e.target.value))}
                      />
                      <span className="badge bg-secondary" style={{ minWidth: 48 }}>
                        {Math.round(dwProbabilityThreshold * 100)}%
                      </span>
                    </div>
                  </>
                )}
              </div>
            )}

            <hr />

            {runError && (
              <div className="alert alert-danger py-2 mb-2 d-flex align-items-start justify-content-between gap-2" style={{ fontSize: ".8rem" }} role="alert">
                <span>{runError}</span>
                {retryYears.length > 0 && (
                  <RetryProgressButton className="btn btn-sm btn-outline-danger text-nowrap" disabled={running} onRetry={(reportProgress) => runAnalysis(true, reportProgress)} label={t("admin.retry")} title={copy("Coba ulang hanya tahun yang gagal", "Retry only the failed years")} successLabel={copy("Selesai", "Done")} failureLabel={copy("Gagal", "Failed")} estimateLabel={copy("perkiraan", "estimate")} />
                )}
              </div>
            )}

            <div className="d-flex align-items-center gap-2">
              <button
                className="btn btn-warning flex-grow-1 fw-bold"
                disabled={running}
                onClick={() => void runAnalysis()}
              >
                {running ? (
                  <>
                    <i className="fas fa-spinner fa-spin" /> {t("lc.analysisProgress.button")}
                  </>
                ) : (
                  <>
                    <i className="fas fa-play" /> {t("lc.run")}
                  </>
                )}
              </button>
              <InfoTip
                label={t("lc.moreInfo")}
                content={
                  <>
                    {t("lc.processingTime")}
                    <br />
                    {t("lc.requestPerYear")}
                  </>
                }
              />
            </div>
          </div>
        </div>

        {/* Results panel */}
        <div className="col-lg-9">
          {!hasResults && (
            <div className="card text-center py-5 border-dashed">
              <div className="card-body">
                <i className="bi bi-arrow-left-right text-muted" style={{ fontSize: "3.5rem" }} />
                <h5 className="mt-3 text-muted">{t("lc.noResults")}</h5>
                <p className="text-muted mb-4">
                  {t("lc.noResultsHint")} <strong>{t("lc.run")}</strong>
                </p>
              </div>
            </div>
          )}

          <div className="alert alert-info d-flex align-items-start gap-2 mb-3">
            <i className="fas fa-info-circle mt-1 flex-shrink-0" />
            <div style={{ fontSize: ".875rem" }}>
              <strong>{t("lc.methodologyTitle")}</strong> {t("lc.methodologyText")}
            </div>
          </div>

          {hasResults && (
            <>
              <div className="card mb-3">
                <div className="card-body py-2 d-flex align-items-center gap-3 flex-wrap">
                  <span className="fw-bold text-muted flex-shrink-0">
                    <i className="fas fa-exchange-alt" /> {t("lc.period")}:
                  </span>
                  <div className="d-flex align-items-center gap-2 flex-wrap">
                    <div style={{ width: 96 }}>
                      <SearchableSelect
                        value={String(yearA)}
                        onChange={handlePeriodFromChange}
                        options={periodFromOptions}
                      />
                    </div>
                    <span className="text-muted fw-semibold">-&gt;</span>
                    <div style={{ width: 96 }}>
                      <SearchableSelect
                        value={String(yearB)}
                        onChange={handlePeriodToChange}
                        options={periodToOptions}
                      />
                    </div>
                    <span className="text-muted small">{t("lc.freeComparison")}</span>
                  </div>
                  <span className="badge bg-secondary">
                    {activeYears.length} {t("lc.yearsAnalyzed")}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary ms-auto"
                    onClick={downloadData}
                  >
                    <i className="fas fa-download" /> {t("lc.exportJson")}
                  </button>
                </div>
              </div>

              {(() => {
                const badges: JSX.Element[] = [];
                for (const [label, y] of [
                  ["A", yearA],
                  ["B", yearB],
                ] as const) {
                  const r = y != null ? yearData[y] : undefined;
                  if (!r) continue;
                  if (r.coverage_note) {
                    badges.push(
                      <div
                        key={`coverage-${label}`}
                        className="alert alert-info py-2 mb-2 d-flex align-items-start gap-2"
                      >
                        <i className="fas fa-circle-info mt-1 flex-shrink-0" />
                        <div style={{ fontSize: ".8rem" }}>
                          <strong>
                            {copy(`Tahun ${label} (${r.year})`, `Year ${label} (${r.year})`)}:
                          </strong>{" "}
                          {r.coverage_note}
                        </div>
                      </div>,
                    );
                  }
                  if (r.requested_year != null && r.requested_year !== r.year) {
                    badges.push(
                      <div
                        key={`fallback-${label}`}
                        className="alert alert-warning py-2 mb-2 d-flex align-items-start gap-2"
                      >
                        <i className="fas fa-triangle-exclamation mt-1 flex-shrink-0" />
                        <div style={{ fontSize: ".8rem" }}>
                          <strong>
                            {copy(`Tahun ${label} (${r.requested_year})`, `Year ${label} (${r.requested_year})`)}:
                          </strong>{" "}
                          {copy("data tidak tersedia untuk tahun yang diminta — menampilkan", "data is unavailable for the requested year; showing")} {" "}
                          <strong>{r.year}</strong> {copy("sebagai gantinya", "instead")}
                          {r.fallback_reason ? ` (${r.fallback_reason})` : ""}.
                        </div>
                      </div>,
                    );
                  }
                  if (r.confidence) {
                    const c = r.confidence;
                    const low = c.low_confidence_pixel_pct ?? 0;
                    const warn = low >= 15;
                    badges.push(
                      <div
                        key={`conf-${label}`}
                        className={`alert ${warn ? "alert-warning" : "alert-secondary"} py-2 mb-2 d-flex align-items-start gap-2`}
                      >
                        <i
                          className={`fas ${warn ? "fa-triangle-exclamation" : "fa-shield-halved"} mt-1 flex-shrink-0`}
                        />
                        <div style={{ fontSize: ".8rem" }}>
                          <strong>
                            {copy(`Keyakinan Dynamic World, tahun ${label} (${r.year})`, `Dynamic World confidence, year ${label} (${r.year})`)}:
                          </strong>{" "}
                          {copy("rata-rata", "mean")}{" "}
                          {c.mean_confidence != null
                            ? `${Math.round(c.mean_confidence * 100)}%`
                            : "-"}
                          , min{" "}
                          {c.min_confidence != null
                            ? `${Math.round(c.min_confidence * 100)}%`
                            : "-"}{" "}
                          -{" "}
                          {c.low_confidence_pixel_pct != null
                            ? `${c.low_confidence_pixel_pct}%`
                            : "-"}{" "}
                          {copy("piksel di bawah ambang", "pixels below threshold")} {Math.round(c.low_confidence_threshold * 100)}%
                          {r.dw_probability_threshold
                            ? copy(" (piksel ini sudah disamarkan dari hasil)", " (these pixels are masked from the result)")
                            : ""}
                          .
                        </div>
                      </div>,
                    );
                  }
                }
                return badges.length ? <div className="mb-3">{badges}</div> : null;
              })()}

              <div className="card mb-3 lc-results-tabs-card">
                <div className="card-header lc-results-tabs-header">
                  <ul className="nav nav-tabs card-header-tabs lc-results-tabs-nav">
                    <li className="nav-item">
                      <button
                        className={`nav-link ${tab === "matrix" ? "active" : ""}`}
                        onClick={() => setTab("matrix")}
                      >
                        <i className="fas fa-th" /> {t("lc.tab.matrix")}
                      </button>
                    </li>
                    <li className="nav-item">
                      <button
                        className={`nav-link ${tab === "netchange" ? "active" : ""}`}
                        onClick={() => setTab("netchange")}
                      >
                        <i className="fas fa-balance-scale" /> {t("lc.tab.netChange")}
                      </button>
                    </li>
                    <li className="nav-item">
                      <button
                        className={`nav-link ${tab === "timeseries" ? "active" : ""}`}
                        onClick={() => setTab("timeseries")}
                      >
                        <i className="fas fa-chart-area" /> {t("lc.tab.timeSeries")}
                      </button>
                    </li>
                    <li className="nav-item">
                      <button
                        className={`nav-link ${tab === "maps" ? "active" : ""}`}
                        onClick={() => setTab("maps")}
                      >
                        <i className="fas fa-map-location-dot" /> {t("lc.tab.changeMap")}
                      </button>
                    </li>
                    <li className="nav-item">
                      <button
                        className={`nav-link ${tab === "hotspot" ? "active" : ""}`}
                        onClick={() => setTab("hotspot")}
                      >
                        <i className="fas fa-map-pin" /> {t("lc.tab.hotspot")}
                      </button>
                    </li>
                    <li className="nav-item">
                      <button
                        className={`nav-link ${tab === "fusion" ? "active" : ""}`}
                        onClick={() => setTab("fusion")}
                      >
                        <i className="fas fa-layer-group" /> {t("lc.tab.fusion")}
                      </button>
                    </li>
                  </ul>
                </div>
                <div className="card-body lc-results-tabs-content">
                  {transitionLoading && (
                    <p role="status" className="text-muted">
                      {t("lc.change.calculatingTransitions")}
                    </p>
                  )}
                  {transitionError && (
                    <div role="alert" className="alert alert-danger d-flex align-items-center justify-content-between gap-2">
                      <span>{transitionError}</span>
                      <RetryProgressButton className="btn btn-sm btn-outline-danger text-nowrap" disabled={transitionLoading} onRetry={retryTransition} label={t("admin.retry")} title={copy("Coba lagi menghitung transisi", "Retry transition calculation")} successLabel={copy("Selesai", "Done")} failureLabel={copy("Gagal", "Failed")} estimateLabel={copy("perkiraan", "estimate")} />
                    </div>
                  )}
                  {tab === "matrix" && trans && (
                    <TransitionMatrixTable trans={trans} yearA={yearA!} yearB={yearB!} />
                  )}
                  {tab === "netchange" && (
                    <NetChangeChart
                      trans={trans}
                      clsA={yearData[yearA!]?.classes || {}}
                      clsB={yearData[yearB!]?.classes || {}}
                    />
                  )}
                  {tab === "timeseries" && (
                    <TimeSeriesChart years={activeYears} yearData={yearData} dataset={dataset} />
                  )}
                  {tab === "maps" && (
                    <BeforeAfterMaps
                      aoi={aoi}
                      dataset={dataset}
                      yearA={yearA}
                      yearB={yearB}
                      yearData={yearData}
                      mode={mode}
                      onModeChange={setMode}
                      changeMapData={changeMapData}
                      changeMapLoading={changeMapLoading}
                      changeMapError={changeMapError}
                      onRetryChangeMap={retryChangeMap}
                      startMonth={dateMode === "year" ? 1 : startMonth}
                      endMonth={dateMode === "year" ? 12 : endMonth}
                      startDateA={dateRangeA?.start}
                      endDateA={dateRangeA?.end}
                      startDateB={dateRangeB?.start}
                      endDateB={dateRangeB?.end}
                      dwProbabilityThreshold={
                        hasConfidence && dwThresholdEnabled ? dwProbabilityThreshold : undefined
                      }
                    />
                  )}
                  {tab === "hotspot" && (
                    <HotspotPanel
                      nativeScale={Number.parseFloat(
                        yearA != null ? (yearData[yearA]?.resolution ?? "10") : "10",
                      )}
                      aoi={aoi}
                      dataset={dataset}
                      yearA={yearA}
                      yearB={yearB}
                      startMonth={dateMode === "year" ? 1 : startMonth}
                      endMonth={dateMode === "year" ? 12 : endMonth}
                      startDateA={dateRangeA?.start}
                      endDateA={dateRangeA?.end}
                      startDateB={dateRangeB?.start}
                      endDateB={dateRangeB?.end}
                      dwProbabilityThreshold={
                        hasConfidence && dwThresholdEnabled ? dwProbabilityThreshold : undefined
                      }
                    />
                  )}
                  {tab === "fusion" && (
                    <FusionPanel
                      aoi={aoi}
                      yearA={yearA}
                      yearB={yearB}
                      startMonth={dateMode === "year" ? 1 : startMonth}
                      endMonth={dateMode === "year" ? 12 : endMonth}
                      startDateA={dateRangeA?.start}
                      endDateA={dateRangeA?.end}
                      startDateB={dateRangeB?.start}
                      endDateB={dateRangeB?.end}
                    />
                  )}
                </div>
              </div>

              <div className="card">
                <div className="card-header d-flex justify-content-between align-items-center">
                  <span>
                    <i className="fas fa-table" /> {t("lc.change.summaryHeading")}
                  </span>
                  <span className="badge bg-secondary">
                    {yearA} → {yearB}
                  </span>
                </div>
                <div className="card-body">
                  {trans && (
                    <SummaryPanel
                      trans={trans}
                      clsA={yearData[yearA!]?.classes || {}}
                      dataset={dataset}
                      yearData={yearData}
                    />
                  )}
                </div>
              </div>
            </>
          )}

          {!hasResults && (
            <BeforeAfterMaps
              aoi={aoi}
              dataset={dataset}
              yearA={null}
              yearB={null}
              yearData={yearData}
              mode={mode}
              onModeChange={setMode}
              changeMapData={null}
              changeMapLoading={false}
              changeMapError={null}
              startMonth={startMonth}
              endMonth={endMonth}
            />
          )}
        </div>
      </div>
      <AoiPickerModal
        open={aoiModalOpen}
        id="lcChangeAoiModalMap"
        title={t("lc.aoiModalTitle")}
        description={t("imagery.aoiPickerDescription")}
        aoi={aoiState}
        onAoiChange={setAoiState}
        onClose={() => setAoiModalOpen(false)}
      />
    </div>
  );
}
