import { useI18nStore } from "@/hooks/useI18nStore";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";
import type { CarbonPoolKey, CarbonPoolResults } from "@/features/carbon/types";
import CarbonStatsPanel from "./CarbonStatsPanel";

interface Props {
  results: CarbonPoolResults;
}

const POOLS: { key: CarbonPoolKey; icon: string; labelKey: string }[] = [
  { key: "agb", icon: "bi-tree", labelKey: "carbon.basic.agb" },
  { key: "bgb", icon: "bi-bezier2", labelKey: "carbon.basic.bgb" },
  { key: "soc", icon: "bi-layers", labelKey: "carbon.basic.soc" },
  { key: "litter", icon: "bi-flower2", labelKey: "carbon.basic.litter" },
  { key: "deadwood", icon: "bi-tree", labelKey: "carbon.basic.deadwood" },
];

export default function CarbonPoolsSummary({ results }: Props) {
  const t = useI18nStore((state) => state.t);
  const language = useI18nStore((state) => state.language);
  const c = useBilingualCopy();
  const locale = language === "id" ? "id-ID" : "en-US";
  const available = POOLS.filter(({ key }) => results[key]);

  return (
    <section className="carbon-basic-results" aria-labelledby="carbonBasicResultsTitle">
      <div className="carbon-basic-results__header">
        <h5 id="carbonBasicResultsTitle" className="carbon-basic-results__title">
          {t("carbon.basic.resultsTitle")}
        </h5>
        <p className="carbon-basic-results__note">{t("carbon.basic.sourceNote")}</p>
      </div>
      {available.length > 0 ? <div className="carbon-basic-results__list">
        {available.map(({ key, icon, labelKey }) => {
          const result = results[key];
          if (!result) return null;
          const unit = result.carbon_estimated.unit || "Mg C/ha";
          const mean = result.carbon_estimated.statistics?.mean;
          const total = result.area_info?.total_carbon_tons;
          const reference = result.carbon_reference?.name || result.carbon_reference?.full_name
            || result.model_info?.reference_dataset || "";
          const period = result.model_info?.analysis_year || result.model_info?.source_period
            || result.model_info?.reference_dataset_year;
          const referenceYear = result.model_info?.reference_dataset_year
            || result.model_info?.reference_year || result.carbon_reference?.year;
          const currentYearPartial = Boolean(result.model_info?.analysis_year_partial);
          const valueKind = result.model_info?.data_value_kind
            || (result.model_info?.source_data_kind === "proxy_not_field_measurement" ? "derived" : "modeled");
          const valueKindLabel = valueKind === "measured"
            ? c("Diukur di lapangan", "Field measured")
            : valueKind === "imputed"
              ? c("Imputasi", "Imputed")
              : valueKind === "derived"
                ? c("Turunan / proksi", "Derived / proxy")
                : c("Estimasi model", "Model estimate");
          const mapResolution = result.model_info?.map_resolution_m ?? result.carbon_reference?.resolution;
          const mapResolutionCrs = result.model_info?.map_resolution_crs;
          const referenceSupport = result.model_info?.reference_support_m ?? result.carbon_reference?.resolution;
          const summaryScale = result.model_info?.load_only || result.model_info?.statistics_available === false
            ? undefined
            : result.model_info?.summary_scale_m ?? result.model_info?.scale;
          const staticReferenceOnly = result.model_info?.analysis_year_mode === "static_reference"
            && result.model_info?.requested_analysis_year != null
            && String(result.model_info.requested_analysis_year) !== String(result.model_info.analysis_year);

          return (
            <div className="col-12" key={key}>
              <article className="carbon-basic-pool-card">
                <div className="carbon-basic-pool-card__heading">
                  <span className="carbon-basic-pool-card__icon"><i className={`bi ${icon}`} aria-hidden="true" /></span>
                  <div>
                    <h6 className="mb-0">{t(labelKey)}</h6>
                    <small className="carbon-basic-pool-card__source">{reference}</small>
                    <div className="carbon-basic-pool-card__meta">
                      <span className="carbon-basic-pool-card__badge carbon-basic-pool-card__badge--reference">
                        {valueKindLabel}
                      </span>
                      <span>
                        {c("Grid peta", "Map grid")} {mapResolution != null ? `${mapResolution} m` : "—"}
                        {mapResolutionCrs ? ` (${mapResolutionCrs})` : ""}
                        {referenceSupport != null ? ` · ${c("dukungan sumber", "source support")} ${referenceSupport} m` : ""}
                        {summaryScale != null ? ` · ${c("ringkasan", "summary")} ${summaryScale} m` : ""}
                      </span>
                    </div>
                    <div className="carbon-basic-pool-card__meta">
                      {period && (
                        <span>
                          <i className="bi bi-calendar3" aria-hidden="true" />
                          {language === "id" ? "Estimasi" : "Estimate"} {period}
                        </span>
                      )}
                      {referenceYear != null && (
                        <span>
                          <i className="bi bi-database" aria-hidden="true" />
                          {language === "id" ? "Referensi" : "Reference"} {referenceYear}
                        </span>
                      )}
                      {currentYearPartial && (
                        <span className="carbon-basic-pool-card__badge carbon-basic-pool-card__badge--current">
                          <i className="bi bi-clock-history" aria-hidden="true" />
                          {language === "id" ? "Data terbaru tahun berjalan" : "Latest data this year"}
                        </span>
                      )}
                      {result.model_info?.temporal_extrapolation && (
                        <span className="carbon-basic-pool-card__badge carbon-basic-pool-card__badge--current">
                          <i className="bi bi-exclamation-triangle" aria-hidden="true" />
                          {language === "id" ? "Eksploratif · transfer tahun belum divalidasi" : "Exploratory · year transfer unvalidated"}
                        </span>
                      )}
                      {result.model_info?.annual_summary_persisted && (
                        <span>
                          <i className="bi bi-database-check" aria-hidden="true" />
                          {result.model_info.annual_summary_source === "database"
                            ? (language === "id" ? "Dimuat dari database" : "Loaded from database")
                            : (language === "id" ? "Disimpan ke database" : "Saved to database")}
                        </span>
                      )}
                      {staticReferenceOnly && (
                        <span className="carbon-basic-pool-card__badge carbon-basic-pool-card__badge--reference">
                          <i className="bi bi-info-circle" aria-hidden="true" />
                          {language === "id" ? `Referensi statis ${result.model_info?.analysis_year}` : `Static reference ${result.model_info?.analysis_year}`}
                        </span>
                      )}
                      {valueKind === "derived" && <span className="carbon-basic-pool-card__badge carbon-basic-pool-card__badge--reference">{language === "id" ? "Validasi lapangan diperlukan" : "Field validation needed"}</span>}
                    </div>
                    {result.model_info?.large_aoi_baseline && (
                      <small className="d-block text-muted mt-2">
                        {language === "id"
                          ? `AOI besar: stok dihitung dari raster referensi ${period}, bukan prediksi tahunan ${result.model_info.requested_analysis_year}. Skala ringkasan ${summaryScale ?? "—"} m.`
                          : `Large AOI: stock calculated from the ${period} reference raster, rather than an annual ${result.model_info.requested_analysis_year} prediction. Summary scale ${summaryScale ?? "—"} m.`}
                      </small>
                    )}
                    {result.model_info?.analysis_year_mode === "annual_covariate_inference" && (
                      <small className="d-block text-muted mt-2">
                        {result.model_info?.temporal_extrapolation
                          ? (language === "id"
                            ? `Estimasi eksploratif memakai citra ${period}, dengan model berkalibrasi pada referensi ${referenceYear}. Metrik yang ditampilkan hanya berlaku untuk holdout spasial tahun referensi; akurasi transfer ke ${period} belum divalidasi. Komposit tahun ini masih parsial.`
                            : `Exploratory estimate using ${period} imagery with a model calibrated to the ${referenceYear} reference. Displayed metrics apply only to the reference-year spatial holdout; transfer accuracy for ${period} is unvalidated. This year's composite is still partial.`)
                          : (language === "id"
                            ? `Estimasi model memakai citra ${period}, dengan referensi kalibrasi ${referenceYear}. Akurasi perubahan tahunan belum divalidasi dengan pengukuran lapangan.`
                            : `Model estimate using ${period} imagery and a ${referenceYear} calibration reference. Annual change accuracy has not been validated against field measurements.`)}
                      </small>
                    )}
                  </div>
                </div>
                <div className="carbon-basic-pool-card__metrics">
                  <div>
                    <span>{t("carbon.basic.meanDensity")}</span>
                    <strong>{mean == null ? "—" : `${Number(mean).toLocaleString(locale, { maximumFractionDigits: 2 })} ${unit}`}</strong>
                  </div>
                  <div>
                    <span>{t("carbon.basic.totalStock")}</span>
                    <strong>{total == null ? "—" : `${Number(total).toLocaleString(locale, { maximumFractionDigits: 2 })} Mg C`}</strong>
                  </div>
                </div>
                <details className="carbon-basic-pool-card__details">
                  <summary>{t("carbon.basic.details")}</summary>
                  <CarbonStatsPanel result={result} />
                </details>
              </article>
            </div>
          );
        })}
      </div> : <div className="alert alert-warning carbon-basic-results__empty" role="status">{t("carbon.basic.noResults")}</div>}
    </section>
  );
}
