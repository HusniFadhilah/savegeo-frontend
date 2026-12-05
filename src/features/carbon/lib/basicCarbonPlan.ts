import { listCarbonDatasets, listCarbonModels } from "@/features/carbon/api";
import { carbonDatasetYearOptions } from "@/features/carbon/referenceDatasets";
import type {
  CarbonModelListItem,
  CarbonPoolKey,
  CarbonReferenceDatasetOption,
} from "@/features/carbon/types";
import { DEFAULT_CARBON_REFERENCE_DATASET, FALLBACK_CARBON_REFERENCE_DATASETS } from "@/features/carbon/referenceDatasets";
import { boundsFromGeoJSON, calculateAreaFromGeoJSON, type AoiPayload } from "./geo";

const listSimpleCarbonModels = (dataset: string) => listCarbonModels(dataset, { includeFallback: true });

function carbonFootprint(aoi: AoiPayload) {
  const bounds = "geojson" in aoi ? boundsFromGeoJSON(aoi.geojson) : null;
  const west = bounds?.getWest() ?? ("west" in aoi ? aoi.west : 0);
  const east = bounds?.getEast() ?? ("east" in aoi ? aoi.east : 0);
  const south = bounds?.getSouth() ?? ("south" in aoi ? aoi.south : 0);
  const north = bounds?.getNorth() ?? ("north" in aoi ? aoi.north : 0);
  const width = Math.abs(east - west) * 111.32 * Math.cos((north + south) * Math.PI / 360);
  const height = Math.abs(north - south) * 111.32;
  const area = "geojson" in aoi ? (calculateAreaFromGeoJSON(aoi.geojson) ?? 0) : width * height;
  return { west, east, south, north, width, height, area };
}

export function simpleCarbonSummaryScale(aoi: AoiPayload): number {
  const { width, height } = carbonFootprint(aoi);
  return Math.max(10, Math.ceil(Math.sqrt(width * height * 1e6 / 250_000)));
}

export function needsNationalCarbonModel(aoi?: AoiPayload): boolean {
  if (!aoi) return false;
  const { width, height, area } = carbonFootprint(aoi);
  // Large regions use national reference products and a coarse summary scale;
  // the backend can fit the built-in RF from a bounded pixel sample if no
  // frozen nationwide release is available.
  return area > 10_000 || (width + 40) * (height + 40) > 80_000;
}

export interface BasicCarbonTarget {
  key: CarbonPoolKey;
  dataset: CarbonReferenceDatasetOption;
  datasetYear: number;
  model: CarbonModelListItem | null;
  referenceOnly: boolean;
}

function modelScore(model: CarbonModelListItem): number {
  return model.metrics?.cv_metrics?.r2_mean
    ?? model.metrics?.r2_mean
    ?? model.metadata_json?.cv_metrics?.r2_mean
    ?? Number.NEGATIVE_INFINITY;
}

function compareRecommendedModels(a: CarbonModelListItem, b: CarbonModelListItem): number {
  const deployable = Number(Boolean(b.metadata_json?.gee_deployable)) - Number(Boolean(a.metadata_json?.gee_deployable));
  if (deployable) return deployable;
  const established = Number(Boolean(a.metadata_json?.preliminary)) - Number(Boolean(b.metadata_json?.preliminary));
  if (established) return established;
  const priority = Number(b.metadata_json?.selection_priority ?? 0) - Number(a.metadata_json?.selection_priority ?? 0);
  if (priority) return priority;
  if (a.metadata_json?.method === "saved_reference_ensemble" && b.metadata_json?.method === "saved_reference_ensemble") {
    const area = (item: CarbonModelListItem) => {
      const bbox = item.metadata_json?.training_bbox;
      return Array.isArray(bbox) && bbox.length === 4
        ? Math.abs((Number(bbox[2]) - Number(bbox[0])) * (Number(bbox[3]) - Number(bbox[1])))
        : Number.POSITIVE_INFINITY;
    };
    const specificity = area(a) - area(b);
    if (Number.isFinite(specificity) && specificity) return specificity;
  }
  // Scores are comparable only when a reviewer declared the same evaluation.
  if (a.metadata_json?.evaluation_comparison_id
      && a.metadata_json.evaluation_comparison_id === b.metadata_json?.evaluation_comparison_id) {
    const scoreA = modelScore(a);
    const scoreB = modelScore(b);
    if (scoreA !== scoreB) return scoreB - scoreA;
  }
  return (a.display_name || a.name).localeCompare(b.display_name || b.name);
}

function modelCoversAoi(model: CarbonModelListItem, aoi?: AoiPayload): boolean {
  const bbox = model.metadata_json?.training_bbox;
  if (!Array.isArray(bbox) || bbox.length !== 4 || !aoi) return true;
  const bounds = carbonFootprint(aoi);
  const [west, south, east, north] = bbox.map(Number);
  return Number.isFinite(west) && Number.isFinite(south) && Number.isFinite(east) && Number.isFinite(north)
    && west <= bounds.west && south <= bounds.south && east >= bounds.east && north >= bounds.north;
}

function automaticAnnualModel(models: CarbonModelListItem[], aoi?: AoiPayload, year?: number): CarbonModelListItem | null {
  const candidates = models.filter((item) => modelCoversAoi(item, aoi) && modelAllowsYear(item, year));
  const indonesiaModels = candidates.filter((item) => item.metadata_json?.method === "saved_reference_ensemble"
    && item.metadata_json?.gee_deployable);
  if (indonesiaModels.length) return [...indonesiaModels].sort(compareRecommendedModels)[0];

  // Built-in reference-raster RFs fit a bounded training sample from the
  // selected AOI and apply it to the requested year's imagery. They are the
  // supported fallback while a frozen nationwide release is unavailable.
  const builtInRegionalModels = candidates.filter((item) => item.metadata_json?.builtin
    && item.metadata_json?.training_mode === "reference_raster"
    && item.metadata_json?.gee_deployable
    && item.algorithm?.toLowerCase().includes("random forest"));
  return [...builtInRegionalModels].sort(compareRecommendedModels)[0] ?? null;
}

function modelAllowsYear(model: CarbonModelListItem, year?: number): boolean {
  const contract = model.metadata_json?.inference_contract as { analysis_years?: number[] } | undefined;
  return year == null || !contract?.analysis_years || contract.analysis_years.includes(year);
}

function preferredYear(dataset: CarbonReferenceDatasetOption, fallback: number): number {
  if (!dataset.availableYears?.length && !dataset.yearRange?.length
      && dataset.selectionYear == null && dataset.year == null) {
    const offline = FALLBACK_CARBON_REFERENCE_DATASETS.find((item) => item.value === dataset.value);
    return offline?.year != null ? Number(offline.year) : fallback;
  }
  const years = carbonDatasetYearOptions(dataset);
  if (years.length) return years[0];
  const year = Number(dataset.year);
  return Number.isInteger(year) ? year : fallback;
}

/** Select one compatible method for each carbon pool without exposing model pickers in Basic mode. */
export async function buildBasicCarbonPlan(
  fallbackYear: number,
  aoi?: AoiPayload,
): Promise<BasicCarbonTarget[]> {
  const [datasets, defaultAgbModels, bgbModels, socModels, litterModels, deadwoodModels] = await Promise.all([
    listCarbonDatasets(),
    listSimpleCarbonModels(DEFAULT_CARBON_REFERENCE_DATASET),
    listSimpleCarbonModels("ORNL_BGB"),
    listSimpleCarbonModels("SOILGRIDS_OCS_0_30CM"),
    listSimpleCarbonModels("TROPICAL_LITTER_REFERENCE"),
    listSimpleCarbonModels("TROPICAL_DEADWOOD_REFERENCE"),
  ]);
  const detritusTargets: BasicCarbonTarget[] = ([
    ['litter', 'TROPICAL_LITTER_REFERENCE', litterModels],
    ['deadwood', 'TROPICAL_DEADWOOD_REFERENCE', deadwoodModels],
  ] as const).map(([key, datasetKey, models]) => {
    const dataset = datasets.find((item) => item.value === datasetKey);
    if (!dataset) throw new Error(`Referensi pelatihan ${key} belum tersedia pada backend.`);
    const referenceOnly = fallbackYear === 2010;
    const model = referenceOnly ? null : automaticAnnualModel(models, aoi, fallbackYear);
    if (!referenceOnly && !model) throw new Error(`Model tahunan ${key} belum tersedia pada katalog backend.`);
    return { key, dataset, datasetYear: 2010, model, referenceOnly };
  });

  const agbDatasets = datasets.filter((dataset) => dataset.targetPool === "aboveground_biomass_carbon");
  const defaultAgb = agbDatasets.find((dataset) => dataset.value === (needsNationalCarbonModel(aoi) ? "SPAWN" : DEFAULT_CARBON_REFERENCE_DATASET));
  const orderedAgbDatasets = [
    defaultAgb,
    ...agbDatasets.filter((dataset) => dataset !== defaultAgb)
      .sort((a, b) => (b.compatibleModelCount ?? 0) - (a.compatibleModelCount ?? 0)),
  ].filter((dataset): dataset is CarbonReferenceDatasetOption => Boolean(dataset));

  // Inspect all AGB catalogs before choosing a fallback from the default one.
  const agbCatalogs = await Promise.all(orderedAgbDatasets.map(async (dataset) => ({
    dataset, models: dataset.value === DEFAULT_CARBON_REFERENCE_DATASET
      ? defaultAgbModels : await listSimpleCarbonModels(dataset.value),
  })));
  let agbTarget: BasicCarbonTarget | undefined;
  const fixed = agbCatalogs.flatMap(({ dataset, models }) => models
    .filter((model) => model.metadata_json?.method === "saved_reference_ensemble"
      && model.metadata_json.gee_deployable && modelCoversAoi(model, aoi) && modelAllowsYear(model, fallbackYear))
    .map((model) => ({ dataset, model }))).sort((a, b) => compareRecommendedModels(a.model, b.model));
  const choices = fixed.length ? [fixed[0]] : agbCatalogs.map(({ dataset, models }) => ({
    dataset, model: automaticAnnualModel(models, aoi, fallbackYear),
  }));
  for (const { dataset, model } of choices) {
    if (model) {
      const modelYear = Number(model.metadata_json?.reference_year);
      agbTarget = {
        key: "agb",
        dataset,
        datasetYear: Number.isInteger(modelYear) ? modelYear : preferredYear(dataset, dataset.value === "SPAWN" ? 2010 : fallbackYear),
        model,
        referenceOnly: false,
      };
      break;
    }
  }

  const bgbDataset = datasets.find((dataset) => dataset.value === "ORNL_BGB");
  const bgbModel = [...bgbModels].filter((item) => modelCoversAoi(item, aoi))
    .filter((item) => modelAllowsYear(item, fallbackYear))
    .filter((model) => model.metadata_json?.method !== "ipcc_root_to_shoot"
      && model.metadata_json?.method !== "soil_stock_integration")
    .sort(compareRecommendedModels)[0] ?? null;
  const socDataset = datasets.find((dataset) => dataset.value === "SOILGRIDS_OCS_0_30CM");
  // Prefer an annual model for the selected analysis year. Soil stock
  // integration is a static SoilGrids reference and cannot produce an annual
  // estimate on its own.
  const annualSocModels = socModels.filter((model) => model.metadata_json?.method !== "soil_stock_integration"
    && modelCoversAoi(model, aoi) && modelAllowsYear(model, fallbackYear));
  const socModel = [...annualSocModels].sort(compareRecommendedModels)[0]
    ?? socModels.find((model) => model.name === "soc_stock_integration_0_30cm" && modelCoversAoi(model, aoi))
    ?? [...socModels].filter((model) => modelCoversAoi(model, aoi)).sort(compareRecommendedModels)[0]
    ?? null;

  const plan: BasicCarbonTarget[] = [];
  if (agbTarget) plan.push(agbTarget);
  if (bgbDataset) {
    plan.push({ key: "bgb", dataset: bgbDataset, datasetYear: 2010, model: bgbModel, referenceOnly: !bgbModel });
  }
  if (socDataset) {
    plan.push({ key: "soc", dataset: socDataset, datasetYear: 2020, model: socModel, referenceOnly: !socModel });
  }
  for (const target of plan) {
    if (fallbackYear === target.datasetYear) {
      target.model = null;
      target.referenceOnly = true;
    }
  }
  if (plan.length !== 3) {
    throw new Error("Katalog karbon belum menyediakan sumber AGB, BGB, dan SOC yang diperlukan untuk mode Simpel.");
  }
  return [...plan, ...detritusTargets];
}
