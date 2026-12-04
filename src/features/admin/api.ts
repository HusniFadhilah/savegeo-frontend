import { apiClient } from "@/services/apiClient";
import type { HealthStatus } from "@/types/api";
import type {
  GeeCredential,
  ArcgisStatusInfo,
  MlModel,
  ModelEvaluationResult,
  AdminConfigCategories,
  KeyPoolStatus,
  OllamaCatalog,
  OpenRouterModelInfo,
  CompanyBoundaryFull,
  AdminUserRow,
  AdminRole,
  SatelliteProviderRow,
  ImageryProviderAdminRow,
  DisasterEvent,
  DisasterEventDetail,
  DisasterAoi,
  SatelliteImagery,
  ImageryPhase,
  DisasterModelRegistryEntry,
  AnalysisRun,
  AnalysisRunWithResult,
  AnalysisResult,
  DisasterQcStatus,
  Hotspot,
  DisasterAuditLogEntry,
  CarbonCalibrationDataset,
  CarbonCalibrationFile,
  ViewerFeatureSettingsResponse,
} from "./types";

/**
 * All admin API callers. Paths and payload/response shapes are ported 1:1 from
 * frontend-nextjs2/public/admin-scripts.js's `api()` calls — do not rename
 * fields or change paths without checking that file + savegeo/backend first.
 * Every call passes `{ auth: true }` so apiClient attaches the bearer token.
 *
 * Company-boundary admin CRUD, the OpenRouter model-list proxy, and the
 * key-pool status endpoint were added to savegeo/backend to close the 404s
 * these callers used to hit - all three are live now. Import-from-OSM/GFW
 * are not ported yet (external Overpass/CARTO integration, lower priority
 * than the CRUD itself) - those two calls will still 404 until that lands.
 */

// ── Health / EE ────────────────────────────────────────────────
export const getHealth = () => apiClient.get<HealthStatus>("/health", { auth: true });

export const reinitEE = () =>
  apiClient.post<{ success: boolean; message: string }>("/admin/gee/reinitialize", undefined, { auth: true });

// ── GEE credentials ────────────────────────────────────────────
export const getGeeStatus = () =>
  apiClient.get<{ ee_initialized: boolean; active_credential: GeeCredential | null }>("/admin/gee/status", {
    auth: true,
  });

export const listGeeCredentials = () =>
  apiClient.get<{ credentials: GeeCredential[] }>("/admin/gee/credentials", { auth: true });

export const uploadGeeCredential = (file: File, label: string, notes: string, activate: boolean) => {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("label", label);
  fd.append("notes", notes);
  fd.append("activate", activate ? "true" : "false");
  return apiClient.upload<{ message: string; credential: GeeCredential; activation_error?: string }>("/admin/gee/credentials", fd, {
    auth: true,
  });
};

export const activateGeeCredential = (id: number) =>
  apiClient.post<{ message: string; gee_initialized: boolean }>(`/admin/gee/credentials/${id}/activate`, undefined, {
    auth: true,
  });

export const probeGeeCredential = (id: number) =>
  apiClient.post<{ ok: boolean; code: string; checked_at: string }>(`/admin/gee/credentials/${id}/probe`, {}, { auth: true });

export const deleteGeeCredential = (id: number) =>
  apiClient.delete<{ message: string }>(`/admin/gee/credentials/${id}`, { auth: true });

// ── ArcGIS ──────────────────────────────────────────────────────
export const getArcgisStatus = () => apiClient.get<ArcgisStatusInfo>("/admin/arcgis/status", { auth: true });

export const saveArcgisConfig = (payload: {
  enabled: boolean;
  portal_url: string;
  auth_mode: "none" | "api_key";
  api_key?: string;
  request_timeout: number;
}) => apiClient.put<{ message: string; status: ArcgisStatusInfo }>("/admin/arcgis/config", payload, { auth: true });

// ── ML models ───────────────────────────────────────────────────
export const listModels = (modelType?: string) =>
  apiClient.get<{ models: MlModel[] }>(`/admin/models${modelType ? `?model_type=${modelType}` : ""}`, {
    auth: true,
  });

export const uploadModel = (payload: {
  file: File;
  releaseManifestFile?: File | null;
  name: string;
  display_name: string;
  model_type: string;
  algorithm: string;
  version: string;
  featureNames: string[];
}) => {
  const fd = new FormData();
  fd.append("file", payload.file);
  if (payload.releaseManifestFile) fd.append("release_manifest_file", payload.releaseManifestFile);
  fd.append("name", payload.name);
  fd.append("display_name", payload.display_name);
  fd.append("model_type", payload.model_type);
  fd.append("algorithm", payload.algorithm);
  fd.append("version", payload.version);
  fd.append("feature_names", JSON.stringify(payload.featureNames));
  fd.append("set_default", "false");
  return apiClient.upload<{ message: string; model: MlModel }>("/admin/models/upload", fd, { auth: true });
};

export const evaluateModel = (id: number, payload: {
  file: File;
  datasetName: string;
  targetColumn: string;
  targetUnit: string;
  groupColumn: string;
  trainingGroups: string[];
  splitMethod: string;
  datasetSource?: string;
}) => {
  const fd = new FormData();
  fd.append("file", payload.file);
  fd.append("dataset_name", payload.datasetName);
  fd.append("target_column", payload.targetColumn);
  fd.append("target_unit", payload.targetUnit);
  fd.append("group_column", payload.groupColumn);
  fd.append("training_groups_json", JSON.stringify(payload.trainingGroups));
  fd.append("split_method", payload.splitMethod);
  if (payload.datasetSource) fd.append("dataset_source", payload.datasetSource);
  return apiClient.upload<ModelEvaluationResult>(`/admin/models/${id}/evaluations`, fd, { auth: true });
};

export const getModelLifecycle = (id: number) =>
  apiClient.get<{
    model: MlModel;
    evaluations: Array<{ id: number; dataset_name: string; dataset_sha256: string; artifact_sha256: string; dataset_source?: string | null; manifest: Record<string, unknown>; metrics: ModelEvaluationResult["metrics"]; evaluated_by?: number | null; created_at: string }>;
    reviews: Array<{ id: number; evaluation_id: number; artifact_sha256: string; decision: string; reason: string; reviewer_id?: number | null; created_at: string }>;
  }>(`/admin/models/${id}/lifecycle`, { auth: true });

export const requestModelReview = (id: number) =>
  apiClient.post<{ message: string; lifecycle_state: string }>(`/admin/models/${id}/request-review`, undefined, { auth: true });

export const reviewModel = (id: number, decision: "approved" | "rejected", reason: string) =>
  apiClient.post<{ message: string; model: MlModel }>(`/admin/models/${id}/review`, { decision, reason }, { auth: true });

export const activateModel = (id: number) =>
  apiClient.post<{ message: string; model: MlModel }>(`/admin/models/${id}/activate`, undefined, { auth: true });

export const setDefaultModel = (id: number) =>
  apiClient.post<{ message: string }>(`/admin/models/${id}/set-default`, undefined, { auth: true });

export const deleteModel = (id: number) =>
  apiClient.delete<{ message: string }>(`/admin/models/${id}`, { auth: true });

// ── System config ───────────────────────────────────────────────
export const getConfig = () => apiClient.get<{ config: AdminConfigCategories }>("/admin/config", { auth: true });

/** PUT /admin/config always replies `{message, updated: string[], errors: {key,error}[]}` -
 * per-key failures land in `errors`, not a top-level `error` string. */
export const saveConfig = (updates: { key: string; value: string }[]) =>
  apiClient.put<{ message: string; updated: string[]; errors: { key: string; error: string }[] }>(
    "/admin/config",
    { updates },
    { auth: true },
  );

/** Used by the key-pool textarea save — sends `{ [key]: value }` directly, distinct shape from saveConfig's `{updates:[...]}`. Matches legacy `_saveKPKeys` exactly. Same response shape as saveConfig (same endpoint). */
export const saveConfigKey = (key: string, value: string) =>
  apiClient.put<{ message: string; updated: string[]; errors: { key: string; error: string }[] }>(
    "/admin/config",
    { [key]: value },
    { auth: true },
  );

export const resetAllConfig = () =>
  apiClient.post<{ message: string }>("/admin/config/reset", {}, { auth: true });

export const getOpenRouterModels = () =>
  apiClient.get<{ models: OpenRouterModelInfo[]; error?: string }>("/admin/openrouter/models", { auth: true });

export const getOllamaModels = () =>
  apiClient.get<OllamaCatalog>("/admin/ollama/models", { auth: true });

export const getKeyPoolStatus = () => apiClient.get<KeyPoolStatus>("/admin/key-pool/status", { auth: true });

export const deleteAiPrimarySecret = (key: string) =>
  apiClient.delete<{ message: string; key: string; is_configured: boolean }>(
    `/admin/config/ai-secret/${encodeURIComponent(key)}`,
    { auth: true },
  );

export const deleteBackupKey = (provider: string, index: number) =>
  apiClient.delete<{ message: string; provider: string }>(
    `/admin/key-pool/${encodeURIComponent(provider)}/${index}`,
    { auth: true },
  );

export const clearBackupKeys = (provider: string) =>
  apiClient.delete<{ message: string }>(`/admin/key-pool/${encodeURIComponent(provider)}`, { auth: true });

// ── Carbon calibration ─────────────────────────────────────────────────────
export const listCarbonCalibrationDatasets = () =>
  apiClient.get<{ datasets: CarbonCalibrationDataset[] }>("/admin/carbon-calibration/datasets", { auth: true });

export const getCarbonCalibrationDataset = (datasetId: string) =>
  apiClient.get<CarbonCalibrationDataset & { files?: CarbonCalibrationFile[] }>(`/admin/carbon-calibration/datasets/${encodeURIComponent(datasetId)}`, { auth: true });

export const createCarbonCalibrationDataset = (payload: Record<string, unknown>) =>
  apiClient.post<CarbonCalibrationDataset>("/admin/carbon-calibration/datasets", payload, { auth: true });

export const createUndipCarbonReferenceDataset = () =>
  createCarbonCalibrationDataset({
    dataset_id: "undip_carbon_reference_2026",
    name: "UNDIP Carbon Stock Reference 2026",
    site: "Multi-campus Universitas Diponegoro",
    location: "Pekalongan, Batang, Teluk Awur, Rembang, Tembalang, KHDTK, Pleburan",
    crs: "EPSG:4326",
    survey_year: 2026,
    ecosystem: "mixed_campus_landscapes",
    species: [],
    sampling_design: "purposive_multi_site",
    plot_count: 0,
    plot_size_m: [],
    sample_area_ha: 0,
    mapped_area_ha: 320.39,
    target_pools: ["aboveground_biomass_carbon", "soil_organic_carbon"],
    carbon_fraction: 0.47,
    field_reference_type: "source_report_and_workbooks_requires_qa",
    access: "restricted",
    status: "draft",
    soil_depth_cm: [0, 30],
    source_reference_only: true,
    source_references: [
      {
        label: "Laporan capaian carbon offset UNDIP 2026 (PDF)",
        url: "https://drive.google.com/file/d/1yjT3k2Prt6zBr4536Eqz6oDfN1EZrNc9/view",
      },
      {
        label: "Data Survei Carbon.xlsx",
        url: "https://docs.google.com/spreadsheets/d/1Woq1AfB-qsEezr-6kmPhQv25beisfiv_/edit?gid=1711374899#gid=1711374899",
      },
      {
        label: "2026 OLAH DATA CARBON (REVISI).xlsx",
        url: "https://docs.google.com/spreadsheets/d/1ml2cFL62vuyLocQQ8HelvcZ-c50DRNNh/edit?rtpof=true",
      },
    ],
    reported_2026_summary: {
      vegetation_area_ha_pdf: 320.39,
      agb_ton_c_workbook: 23712.345478627954,
      agb_ton_c_pdf_table: 23712.35,
      agb_ton_c_pdf_narrative: 23721.25,
      soc_ton_c_workbook: 1623742.6671532108,
      soc_ton_c_pdf_table: 1729329.77,
      soc_ton_c_pdf_narrative: 1139921.61,
      soc_difference_ton_c: 105587.10284678917,
      summary_use: "context_only_not_training_labels",
    },
    calibration_readiness: {
      plot_observations_imported: false,
      plot_area_confirmed: false,
      coordinate_review_required: true,
      soc_totals_reconciled: false,
      unsupported_pools: ["belowground_biomass_carbon", "litter_carbon", "deadwood_carbon"],
    },
  });

export const uploadCarbonCalibrationFile = (datasetId: string, file: File) => {
  const form = new FormData();
  form.append("file", file);
  return apiClient.upload<CarbonCalibrationFile>(`/admin/carbon-calibration/datasets/${encodeURIComponent(datasetId)}/files`, form, { auth: true });
};

export const validateCarbonCalibrationDataset = (datasetId: string) =>
  apiClient.post<Record<string, unknown>>(`/admin/carbon-calibration/datasets/${encodeURIComponent(datasetId)}/validate`, undefined, { auth: true });

export const extractCarbonCalibrationDataset = (datasetId: string) =>
  apiClient.post<{ job_id: string; status: string }>(`/admin/carbon-calibration/datasets/${encodeURIComponent(datasetId)}/extract`, undefined, { auth: true });

export const validateCarbonCalibrationSpatial = (datasetId: string) =>
  apiClient.post<Record<string, unknown>>(`/admin/carbon-calibration/datasets/${encodeURIComponent(datasetId)}/validate-spatial`, undefined, { auth: true });

export const extractCarbonCalibrationFeatures = (datasetId: string) =>
  apiClient.post<Record<string, unknown>>(`/admin/carbon-calibration/datasets/${encodeURIComponent(datasetId)}/extract-features`, undefined, { auth: true });

export const importCarbonCalibrationSources = (revised: File, previous?: File | null, dem?: File | null) => {
  const form = new FormData();
  form.append("revised_workbook", revised);
  if (previous) form.append("previous_workbook", previous);
  if (dem) form.append("dem", dem);
  return apiClient.upload<{ datasets: Array<Record<string, unknown>> }>("/admin/carbon-calibration/datasets/import", form, { auth: true });
};

// ── Admin users ──────────────────────────────────────────────────
export const getCurrentAdminUser = () => apiClient.get<AdminUserRow>("/admin/auth/me", { auth: true });

export const updateAdminProfile = (payload: { username: string; email: string | null; full_name: string }) =>
  apiClient.put<{ message: string; user: AdminUserRow }>("/admin/auth/profile", payload, { auth: true });

export const updateAdminName = (fullName: string) =>
  apiClient.put<{ message: string; user: AdminUserRow }>("/admin/auth/name", { full_name: fullName.trim() }, { auth: "admin" });

export const changePassword = (oldPassword: string, newPassword: string) =>
  apiClient.put<{ message: string }>(
    "/admin/auth/change-password",
    { old_password: oldPassword, new_password: newPassword },
    { auth: true },
  );

export const listRoles = () => apiClient.get<{ roles: AdminRole[] }>("/admin/roles", { auth: true });

export const getViewerFeatureSettings = () =>
  apiClient.get<ViewerFeatureSettingsResponse>("/admin/roles/viewer-features", { auth: true });

export const saveViewerFeatureSettings = (enabledFeatures: string[]) =>
  apiClient.put<ViewerFeatureSettingsResponse>("/admin/roles/viewer-features", {
    enabled_features: enabledFeatures,
  }, { auth: true });

export const createAdminUser = (payload: {
  is_superuser?: boolean;
  full_name?: string | null;
  username: string;
  password: string;
  email?: string | null;
  role_id?: number | null;
  is_active?: boolean;
  mfa_required?: boolean;
}) => apiClient.post<{ message: string; user: AdminUserRow }>("/admin/users", payload, { auth: true });

export const updateAdminUser = (
  id: number,
  payload: { is_superuser?: boolean; full_name?: string | null; email?: string | null; is_active?: boolean; role_id?: number | null; mfa_required?: boolean; new_password?: string },
) => apiClient.put<{ message: string; user: AdminUserRow }>(`/admin/users/${id}`, payload, { auth: true });

export const deleteAdminUser = (id: number) =>
  apiClient.delete<{ message: string }>(`/admin/users/${id}`, { auth: true });

// ── Company boundaries ────────────────────────────────────────────
export const listCompanies = () =>
  apiClient.get<{ companies: CompanyBoundaryFull[] }>("/admin/companies", { auth: true });

export const saveCompany = (payload: {
  name: string;
  company_name: string;
  industry_type: string;
  sub_type: string;
  province: string;
  district: string;
  description: string;
  geojsonFile?: File | null;
  geojsonText?: string;
}) => {
  const fd = new FormData();
  fd.append("name", payload.name);
  fd.append("company_name", payload.company_name);
  fd.append("industry_type", payload.industry_type);
  fd.append("sub_type", payload.sub_type);
  fd.append("province", payload.province);
  fd.append("district", payload.district);
  fd.append("description", payload.description);
  if (payload.geojsonFile) {
    fd.append("geojson_file", payload.geojsonFile);
  } else {
    fd.append("geojson_text", payload.geojsonText ?? "");
  }
  return apiClient.upload<{ company?: CompanyBoundaryFull; error?: string }>("/admin/companies", fd, {
    auth: true,
  });
};

export const toggleCompanyActive = (id: number, isActive: boolean) =>
  apiClient.put<{ error?: string }>(`/admin/companies/${id}`, { is_active: !isActive }, { auth: true });

export const deleteCompany = (id: number) =>
  apiClient.delete<{ error?: string }>(`/admin/companies/${id}`, { auth: true });

export interface CompanyImportJob {
  job_id: string;
  type: "osm";
  status: "queued" | "running" | "completed" | "failed";
  status_url?: string;
  message?: string;
  result?: { imported: number; skipped: number; errors?: string[]; warnings?: string[]; failed_types?: string[] };
  error?: string;
}

export const importCompaniesFromOSM = (industryTypes: string[]) =>
  apiClient.post<CompanyImportJob>(
    "/admin/companies/import/osm",
    { industry_types: industryTypes },
    { auth: true },
  );

export const getCompanyImportJob = (jobId: string) =>
  apiClient.get<CompanyImportJob>(`/admin/companies/import/jobs/${encodeURIComponent(jobId)}`, { auth: true });

// ── Satellite providers (overlay on app/registries/satellite_provider_registry.py) ──
export const listSatelliteProvidersAdmin = () =>
  apiClient.get<{ satellites: SatelliteProviderRow[] }>("/admin/satellite-providers", { auth: true });

export const saveSatelliteProvider = (key: string, patch: Partial<SatelliteProviderRow>) =>
  apiClient.put<{ message: string; provider: SatelliteProviderRow }>(
    `/admin/satellite-providers/${encodeURIComponent(key)}`,
    patch,
    { auth: true },
  );

/** Removes the DB override row - the provider reverts to its static registry default. */
export const resetSatelliteProvider = (key: string) =>
  apiClient.delete<{ message: string }>(`/admin/satellite-providers/${encodeURIComponent(key)}`, { auth: true });

export const listImageryProvidersAdmin = () =>
  apiClient.get<{ providers: ImageryProviderAdminRow[] }>("/admin/imagery-providers", { auth: true });

export const saveImageryProvider = (key: string, patch: Partial<ImageryProviderAdminRow>) =>
  apiClient.put<{ message: string; provider: ImageryProviderAdminRow }>(
    `/admin/imagery-providers/${encodeURIComponent(key)}`,
    patch,
    { auth: true },
  );

export const saveImageryProviderConnection = (
  key: string,
  payload: { fields?: Record<string, string>; credential?: string; clear_credential?: boolean },
) =>
  apiClient.put<{ message: string; connection: ImageryProviderAdminRow["connection"] }>(
    `/admin/imagery-providers/${encodeURIComponent(key)}/connection`,
    payload,
    { auth: true },
  );

export const resetImageryProvider = (key: string) =>
  apiClient.delete<{ message: string }>(`/admin/imagery-providers/${encodeURIComponent(key)}`, { auth: true });

// ── Disaster Intelligence Dashboard (Admin) ─────────────────────────
// Every function follows the shapes documented in
// savegeo/backend/docs/disaster-redesign-contract.md section A - the
// admin_disaster.py router this codes against was being built in parallel,
// so match the doc, not any particular route file's current state.

export const createDisasterEvent = (payload: {
  name: string;
  disaster_type: string;
  location_name?: string;
  province?: string[];
  district?: string[];
  event_date?: string;
  start_date?: string;
  end_date?: string;
  severity?: string;
  description?: string;
  source?: string;
  thumbnail?: string;
  slug?: string;
  short_title?: string;
  monitoring_from?: string;
  monitoring_to?: string;
  methodology?: string;
  limitations?: string[];
}) => apiClient.post<DisasterEvent>("/admin/disasters", payload, { auth: true });

export const listDisasterEvents = (params?: {
  status?: string;
  disaster_type?: string;
  severity?: string;
  year?: string | number;
  search?: string;
  page?: number;
  page_size?: number;
}) => {
  const qs = new URLSearchParams();
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    }
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiClient.get<{ events: DisasterEvent[]; page?: number; page_size?: number; total?: number; has_more?: boolean }>(`/admin/disasters${suffix}`, { auth: true });
};

export const getDisasterEvent = (id: number) =>
  apiClient.get<DisasterEventDetail>(`/admin/disasters/${id}`, { auth: true });

export const updateDisasterEvent = (
  id: number,
  payload: Partial<{
    name: string;
    disaster_type: string;
    location_name: string;
    province: string[];
    district: string[];
    event_date: string;
    start_date: string;
    end_date: string;
    status: string;
    severity: string;
    description: string;
    source: string;
    thumbnail: string;
    slug: string;
    short_title: string;
    monitoring_from: string;
    monitoring_to: string;
    methodology: string;
    limitations: string[];
  }>,
) => apiClient.patch<DisasterEvent>(`/admin/disasters/${id}`, payload, { auth: true });

export const deleteDisasterEvent = (id: number) =>
  apiClient.delete<{ message: string }>(`/admin/disasters/${id}`, { auth: true });

export const createDisasterAoi = (id: number, payload: { geojson: Record<string, unknown>; source?: string }) =>
  apiClient.post<DisasterAoi>(`/admin/disasters/${id}/aoi`, payload, { auth: true });

export const listDisasterImagery = (id: number, phase?: ImageryPhase) =>
  apiClient.get<{ imagery: SatelliteImagery[] }>(
    `/admin/disasters/${id}/imagery${phase ? `?phase=${phase}` : ""}`,
    { auth: true },
  );

export const createDisasterImagery = (
  id: number,
  payload: {
    phase: ImageryPhase;
    satellite: string;
    acquisition_date: string;
    sensor?: string;
    resolution_m?: number;
    cloud_coverage_pct?: number;
    data_source?: string;
    is_primary?: boolean;
  },
) => apiClient.post<SatelliteImagery>(`/admin/disasters/${id}/imagery`, payload, { auth: true });

export const uploadDisasterImageryGeoTiff = (
  id: number,
  payload: {
    file: File;
    phase: ImageryPhase;
    satellite: string;
    acquisition_date: string;
    sensor?: string;
    resolution_m?: number;
    cloud_coverage_pct?: number;
    data_source?: string;
    is_primary?: boolean;
  },
) => {
  const fd = new FormData();
  fd.append("file", payload.file);
  fd.append("phase", payload.phase);
  fd.append("satellite", payload.satellite);
  fd.append("acquisition_date", payload.acquisition_date);
  if (payload.sensor) fd.append("sensor", payload.sensor);
  if (payload.resolution_m != null) fd.append("resolution_m", String(payload.resolution_m));
  if (payload.cloud_coverage_pct != null) fd.append("cloud_coverage_pct", String(payload.cloud_coverage_pct));
  if (payload.data_source) fd.append("data_source", payload.data_source);
  fd.append("is_primary", payload.is_primary ? "true" : "false");
  return apiClient.upload<SatelliteImagery>(`/admin/disasters/${id}/imagery/upload`, fd, {
    auth: true,
    timeoutMs: 30 * 60 * 1000,
  });
};

export const setPrimaryImagery = (id: number, imageryId: number) =>
  apiClient.post<SatelliteImagery>(`/admin/disasters/${id}/imagery/${imageryId}/primary`, undefined, {
    auth: true,
  });

export const listDisasterModels = (eventId?: number) =>
  apiClient.get<{ models: DisasterModelRegistryEntry[] }>(`/admin/disasters/models${eventId ? `?event_id=${eventId}` : ""}`, { auth: true });

export const createAnalysisRun = (
  id: number,
  payload: { model_id: string; aoi_id: number; pre_imagery_id?: number; post_imagery_id?: number; parameters?: Record<string, unknown> },
) => apiClient.post<AnalysisRun>(`/admin/disasters/${id}/analyses`, payload, { auth: true });

export const listAnalysisRuns = (id: number) =>
  apiClient.get<{ runs: AnalysisRunWithResult[] }>(`/admin/disasters/${id}/analyses`, { auth: true });

export const runAnalysis = (runId: number, force = false) =>
  apiClient.post<{ run: AnalysisRun; result: AnalysisResult }>(`/admin/analyses/${runId}/run${force ? "?force=true" : ""}`, undefined, {
    auth: true,
  });

export const updateAnalysisStatus = (runId: number, status: string) =>
  apiClient.patch<AnalysisRun>(`/admin/analyses/${runId}/status`, { status }, { auth: true });

export const publishAnalysis = (runId: number) =>
  apiClient.post<AnalysisResult>(`/admin/analyses/${runId}/publish`, undefined, { auth: true });

export const unpublishAnalysis = (runId: number) =>
  apiClient.post<AnalysisResult>(`/admin/analyses/${runId}/unpublish`, undefined, { auth: true });

export const updateAnalysisResult = (
  runId: number,
  payload: Partial<{
    statistics: Record<string, unknown>;
    legend: { label: string; color: string }[];
    confidence_summary: Record<string, unknown>;
  }>,
) => apiClient.patch<AnalysisResult>(`/admin/analyses/${runId}/result`, payload, { auth: true });

export const deleteAnalysisResult = (runId: number) =>
  apiClient.delete<{ message: string }>(`/admin/analyses/${runId}/result`, { auth: true });

export const getDisasterQc = (id: number) =>
  apiClient.get<DisasterQcStatus>(`/admin/disasters/${id}/qc`, { auth: true });

export const listHotspots = (id: number) =>
  apiClient.get<{ hotspots: Hotspot[] }>(`/admin/disasters/${id}/hotspots`, { auth: true });

export const createHotspot = (
  id: number,
  payload: {
    name: string;
    impact_level: string;
    geojson: Record<string, unknown>;
    analysis_result_id?: number;
    stats?: Record<string, unknown>;
    is_published?: boolean;
  },
) => apiClient.post<Hotspot>(`/admin/disasters/${id}/hotspots`, payload, { auth: true });

export const updateHotspot = (
  hotspotId: number,
  payload: Partial<{
    name: string;
    impact_level: string;
    geojson: Record<string, unknown>;
    stats: Record<string, unknown>;
    is_published: boolean;
  }>,
) => apiClient.patch<Hotspot>(`/admin/hotspots/${hotspotId}`, payload, { auth: true });

export const deleteHotspot = (hotspotId: number) =>
  apiClient.delete<{ message: string }>(`/admin/hotspots/${hotspotId}`, { auth: true });

export const getDisasterAudit = (id: number) =>
  apiClient.get<{ logs: DisasterAuditLogEntry[] }>(`/admin/disasters/${id}/audit`, { auth: true });
