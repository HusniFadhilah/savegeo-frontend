/** AoiState/AoiSource moved to @/hooks/useAoiStore (shared cross-module store,
 * mirrors legacy `currentAOI` from main.js) - re-exported here so existing
 * `from "@/features/carbon/types"` imports keep working. */
export type { AoiState, AoiSource } from "@/hooks/useAoiStore";

export type AnalysisType = "landcover" | "vegetation" | "carbon" | "combined" | "bluecarbon" | "green_rankings" | "productivity";

export type ClipMode = "clipped" | "full";

export interface CarbonReferenceDatasetOption {
  value: string;
  label: string;
  group: string;
  description: string;
  year?: number | string | null;
  yearRange?: number[] | string | null;
  availableYears?: number[] | null;
  selectionYear?: number | null;
  yearSelectable?: boolean;
  deprecated?: boolean;
  replacementKey?: string | null;
  compatibleModelCount?: number;
  isConfigured?: boolean;
  requiresConfiguration?: boolean;
  availabilityError?: string | null;
  ingestionMethod?: string | null;
  referenceOnlyCapable?: boolean;
  source?: "api" | "fallback";
  unit?: string | null;
  targetPool?: string | null;
  quantity?: string | null;
  depthCm?: number[] | null;
  sourcePeriod?: string | null;
  periods?: Record<string, number[]> | null;
}

export interface CarbonModelCvMetrics {
  n_folds?: number;
  cv_folds?: number;
  rmse_mean?: number;
  rmse_std?: number;
  r2_mean?: number;
  r2_std?: number;
  mae_mean?: number;
  mae_std?: number;
}

export interface CarbonModelValidationMetrics {
  r2?: number;
  rmse?: number;
  mae?: number;
}

/** Per-run data-quality/uncertainty signal (P0), distinct from the model's own
 * training-time cv_metrics: this describes *this specific* AOI/date-range
 * composite, not the model in general. See backend carbon_service.analyze_carbon. */
export interface CarbonDataQuality {
  valid_pixel_pct: number | null;
  gap_filled: boolean | null;
  images_used: number | null;
  /** Spatial variability inside the AOI (std_dev/mean * 100), not a formal
   * confidence interval - imagery pixels are spatially correlated, so a CI
   * assuming independent samples would overstate precision. */
  coefficient_of_variation_pct: number | null;
  model_r2: number | null;
  model_rmse: number | null;
  analysis_year_partial?: boolean;
  source_provenance?: CarbonSourceProvenance[];
  cloud_mask_technique?: string | null;
}

export interface CarbonSourceProvenance {
  provider?: string;
  collection_id?: string;
  start_date_inclusive?: string;
  end_date_exclusive?: string;
  cloud_threshold_pct_used?: number;
  scene_count?: number;
  scene_manifest_truncated?: boolean;
  aerosol_handling?: string;
  scenes?: {
    scene_id?: string;
    acquired_at_utc?: string | null;
    cloudy_pixel_percentage?: number | null;
    mgrs_tile?: string;
    processing_baseline?: string;
    aot_retrieval_accuracy?: number | string;
  }[];
}

export interface CarbonModelMeta {
  builtin?: boolean;
  time_series_supported?: boolean;
  provider?: string;
  gee_deployable?: boolean;
  gee_algorithm_type?: string;
  preliminary?: boolean;
  algorithm?: string;
  trained_at?: string;
  n_samples?: number;
  cv_metrics?: CarbonModelCvMetrics;
  spatial_cv_metrics?: CarbonModelCvMetrics;
  validation_metrics?: CarbonModelValidationMetrics;
  validation_type?: string;
  validation_samples?: number;
  feature_importance?: Record<string, number>;
  [key: string]: unknown;
}

export interface CarbonModelListItem {
  name: string;
  version?: string;
  display_name?: string;
  description?: string;
  algorithm?: string;
  uploaded_at?: string;
  metrics?: {
    cv_metrics?: CarbonModelCvMetrics;
    validation_metrics?: CarbonModelValidationMetrics;
    r2_mean?: number;
  };
  metadata_json?: CarbonModelMeta;
}

export interface CarbonModelInfo {
  name?: string;
  algorithm?: string;
  version?: string;
  trained_at?: string;
  n_samples?: number;
  cv_metrics?: CarbonModelCvMetrics;
  spatial_cv_metrics?: CarbonModelCvMetrics;
  validation_metrics?: CarbonModelValidationMetrics;
  validation_type?: string;
  validation_samples?: number;
  metrics?: {
    cv_metrics?: CarbonModelCvMetrics;
    validation_metrics?: CarbonModelValidationMetrics;
    n_samples?: number;
    trained_at?: string;
  };
  metadata_json?: CarbonModelMeta;
  feature_importance?: Record<string, number>;
}

export interface CarbonParams {
  simpleMode?: boolean;
  scale?: number;
  year: number;
  startMonth: number;
  endMonth: number;
  cloudThreshold: number;
  clipMode: ClipMode;
  referenceDataset: string;
  datasetYear: number;
  modelName: string | null;
  /** Explicit local calibration version. Null keeps the base model output. */
  calibrationModelId?: number | null;
  showReference: boolean;
  /** "scl" | "qa60" | "s2cloudless" - see GET /vegetation/cloud-mask-techniques (shared catalog). */
  cloudMaskTechnique: string;
  /** Run the selected reference directly, without a trained model. */
  referenceOnly: boolean;
  /** Load the selected reference layer only; skip statistics, area, and model inference. */
  loadOnly: boolean;
}

export interface CarbonStats {
  min?: number;
  mean?: number;
  max?: number;
  std_dev?: number;
  histogram?: {
    bucket_means: number[];
    counts: number[];
    pixel_count?: number;
    sampled?: boolean;
    scale_m?: number;
  };
  percentiles?: {
    p2?: number | null;
    p5?: number | null;
    p25?: number | null;
    median?: number | null;
    p75?: number | null;
    p95?: number | null;
    p98?: number | null;
  };
}

export interface CarbonLayerResult {
  tile_url?: string;
  statistics?: CarbonStats | null;
  unit?: string;
  target_pool?: string;
  quantity?: string;
  depth_cm?: number[];
  source_period?: string;
  description?: string;
  vis_params?: {
    min?: number;
    max?: number;
    palette?: string[];
  };
  inference_mode?: string;
}

export interface CarbonReferenceInfo {
  name?: string;
  full_name?: string;
  resolution?: number;
  year?: number | string;
  tile_url?: string;
  /** Registry notes - for several datasets (e.g. ESA_CCI) this is the only
   * place the AGB→carbon conversion factor (×0.47) is documented; the
   * backend has always sent it, the UI just never rendered it. */
  description?: string;
}

export interface CarbonAreaInfo {
  area_ha?: number | null;
  calculation_area_ha?: number | null;
  filtering_area_ha?: number | null;
  total_carbon_tons?: number | null;
  carbon_dioxide_equivalent_tons?: number | null;
  description?: string;
}

export interface CarbonModelRunInfo {
  calibration?: {
    status?: "applied" | "not_applied" | string;
    model_id?: number;
    model_version?: string;
    artifact_sha256?: string;
    reason?: string;
    application_mode?: string;
    warning?: string;
    note?: string;
    [key: string]: unknown;
  };
  source_data_kind?: string;
  /** How values should be interpreted: field observation, imputed, modelled or derived. */
  data_value_kind?: "measured" | "imputed" | "modeled" | "derived" | string;
  source_url?: string;
  extension_payload?: { extension: string; extension_settings: Record<string, unknown> };
  large_aoi_baseline?: boolean;
  provider?: string;
  calculation_mode?: string;
  display_mode?: string;
  visualization_mode?: CarbonVisualizationStretch;
  scale?: number;
  /** Pixel scale used to calculate summary statistics; does not describe the map grid. */
  summary_scale_m?: number;
  /** Pixel spacing of the rendered model layer; may differ from summary scale. */
  map_resolution_m?: number;
  /** Whether the displayed layer follows an administrator-selected grid or the source grid. */
  map_resolution_mode?: "configured" | "reference" | string;
  /** CRS used for the displayed map grid, when known. */
  map_resolution_crs?: string | null;
  /** Spatial support of the reference labels used to train this map. */
  reference_support_m?: number | null;
  predictor_gap_fill?: string | null;
  display_mask?: string | null;
  reference_dataset?: string;
  reference_dataset_year?: number | string;
  model_name?: string;
  load_only?: boolean;
  statistics_available?: boolean;
  model_version?: string | null;
  target_pool?: string;
  cv_metrics?: CarbonModelCvMetrics;
  images_used?: number | null;
  /** Satellite-imagery year the model ran inference on - distinct from
   * `carbon_reference.year`, the (usually much older) vintage of the
   * biomass ground-truth dataset the model was trained against. */
  analysis_year?: number | string;
  requested_analysis_year?: number | string;
  analysis_year_partial?: boolean;
  analysis_year_mode?: "annual_covariate_inference" | "static_reference";
  temporal_extrapolation?: boolean;
  temporal_validation_status?: "not_temporally_validated" | "reference_year_spatial_holdout_only" | string;
  year_composite_status?: "partial_until_calendar_year_complete" | "reference_year_composite" | string;
  annual_summary_source?: "database" | "computed";
  annual_summary_persisted?: boolean;
  annual_summary_key?: string;
  observed_through?: string;
  reference_year?: number | string;
  depth_cm?: number[];
  source_period?: string;
  method_description?: string;
  validation_note?: string;
  validation_type?: string;
  n_samples?: number;
  validation_samples?: number;
  validation_metrics?: { rmse?: number | null; mae?: number | null; bias?: number | null; r2?: number | null };
}

export interface CarbonResult {
  carbon_estimated: CarbonLayerResult;
  carbon_uncertainty?: CarbonLayerResult;
  carbon_reference?: CarbonLayerResult & CarbonReferenceInfo;
  area_info: CarbonAreaInfo;
  model_info: CarbonModelRunInfo;
  /** @deprecated never actually populated by the backend (verified against
   * app/services/carbon_service.py's real return shape) - R²/RMSE live under
   * `model_info.cv_metrics` instead. Kept only so old cached report exports
   * embedding this shape don't break the type; do not read this at a new
   * call site, read `data_quality`/`model_info.cv_metrics`. */
  model_performance?: { rmse?: number; r2_score?: number; cv_folds?: number; rmse_std?: number };
  data_quality?: CarbonDataQuality;
  processing_time?: string;
  analysis_snapshot_id?: string;
}

export type CarbonPoolKey = "agb" | "bgb" | "soc" | "litter" | "deadwood";
export type CarbonVisualizationStretch = "admin" | "p2_98" | "p5_95" | "min_max";

export type CarbonPoolResults = Partial<Record<CarbonPoolKey, CarbonResult>>;

export interface AnalysisProcessingTimes {
  vegetation?: string;
  landcover?: string;
  carbon?: string;
  total?: string;
}

export interface CarbonDeltaSeriesPoint {
  year: number;
  mean_density: number;
  std_dev: number;
  min: number;
  max: number;
  area_ha: number;
  total_carbon_tons: number;
  carbon_dioxide_equivalent_tons: number;
  /** Only present when the request set include_tiles:true (timelapse playback). */
  tile_url: string | null;
  /** Data quality for THIS year's composite specifically - use this before reading a
   * year-over-year swing as real biomass change (see analyze_carbon_delta docs). */
  images_used: number | null;
  valid_pixel_pct: number | null;
  gap_filled: boolean | null;
}

export interface CarbonDeltaEntry {
  from_year: number;
  to_year: number;
  delta_total_carbon_tons: number;
  delta_mean_density: number;
  delta_co2e_tons: number;
  delta_total_carbon_percent: number;
  direction: "increase" | "decrease" | "stable";
}

/** POST /analyze/carbon-delta response - multi-year carbon time series + year-over-year deltas. */
export interface CarbonDeltaResponse {
  series: CarbonDeltaSeriesPoint[];
  deltas: CarbonDeltaEntry[];
  summary: {
    start_year: number;
    end_year: number;
    start_total_carbon_tons: number;
    end_total_carbon_tons: number;
    net_delta_total_carbon_tons: number;
    net_delta_co2e_tons: number;
  };
  parameters: { start_month: number; end_month: number; cloud_threshold: number; scale: number; interval: number };
  /** Exact visualization parameters used to create all timelapse tiles. */
  visualization?: { min: number; max: number; palette: string[]; legend_bins: number };
  model_info: { model_name: string; algorithm?: string; scale: number };
}

export interface CompanyBoundary {
  id: string;
  name: string;
  company_name?: string;
  industry_type: "mining" | "forestry" | "plantation" | "energy" | string;
  sub_type?: string;
  province?: string;
  district?: string;
  area_ha?: number;
}
