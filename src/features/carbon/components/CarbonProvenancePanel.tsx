import InfoTip from "@/components/ui/InfoTip";
import type { CarbonResult } from "@/features/carbon/types";
import { useI18nStore } from "@/hooks/useI18nStore";

interface Props {
  result: CarbonResult;
}

function validationLabel(kind: string | undefined, language: string): string {
  if (!kind || kind === "not_validated") return language === "id" ? "Belum ada pemeriksaan" : "Not checked";
  const normalized = kind.toLowerCase();
  if (normalized.includes("field") || normalized.includes("plot")) {
    return language === "id" ? "Uji dengan sampel lapangan" : "Field sample check";
  }
  if (normalized.includes("spatial") && normalized.includes("reference")) {
    return language === "id" ? "Uji spasial dengan data referensi" : "Spatial check against reference data";
  }
  if (normalized.includes("reference")) {
    return language === "id" ? "Perbandingan dengan data referensi" : "Comparison with reference data";
  }
  return kind;
}

export default function CarbonProvenancePanel({ result }: Props) {
  const language = useI18nStore((state) => state.language);
  const id = language === "id";
  const model = result.model_info || {};
  const quality = result.data_quality;
  const sources = quality?.source_provenance || [];
  const hasSceneMetadata = sources.some((source) => (source.scenes || []).length > 0);

  return (
    <section className="cs-card mt-3" aria-label={id ? "Kualitas data dan rincian hasil" : "Data quality and result details"}>
      <div className="cs-card-header cs-card-header-spread">
        <span><i className="bi bi-shield-check" /> {id ? "Kualitas data dan rincian hasil" : "Data quality and result details"}</span>
        <InfoTip
          label={id ? "Tentang kualitas hasil" : "About result quality"}
          content={id
            ? "Ringkasan ini menunjukkan kondisi citra, variasi nilai di area, model, dan pemeriksaan yang tercatat untuk hasil ini."
            : "This summary shows imagery conditions, variation across the area, the model, and checks recorded for this result."}
        />
      </div>
      <div className="cs-card-body">
        {quality && (
          <div className="cs-config-grid">
            <div className="cs-config-item">
              <span className="cs-config-label">{id ? "Piksel bebas awan" : "Cloud-free pixels"}</span>
              <span className="cs-config-value">
                {quality.valid_pixel_pct != null ? `${quality.valid_pixel_pct.toFixed(1)}%` : "-"}
                {quality.gap_filled ? (
                  <span className="text-warning" title={id ? "Sebagian celah data diisi" : "Some data gaps were filled"}>
                    {" "}<i className="bi bi-exclamation-triangle" /> {id ? "celah diisi" : "gaps filled"}
                  </span>
                ) : null}
              </span>
            </div>
            <div className="cs-config-item">
              <span className="cs-config-label">{id ? "Citra yang digunakan" : "Images used"}</span>
              <span className="cs-config-value">{quality.images_used ?? "-"}</span>
            </div>
            <div className="cs-config-item">
              <span className="cs-config-label">{id ? "Variasi nilai" : "Value variation"}</span>
              <span className="cs-config-value">
                {quality.coefficient_of_variation_pct != null ? `${quality.coefficient_of_variation_pct.toFixed(1)}%` : "-"}
              </span>
            </div>
          </div>
        )}

        <div className={quality ? "border-top mt-3 pt-3" : ""}>
          <div className="cs-config-grid">
            <div className="cs-config-item">
              <span className="cs-config-label">{id ? "ID analisis" : "Analysis ID"}</span>
              <span className="cs-config-value text-break">{result.analysis_snapshot_id || (id ? "Tidak tersedia" : "Unavailable")}</span>
            </div>
            <div className="cs-config-item">
              <span className="cs-config-label">{id ? "Model / versi" : "Model / version"}</span>
              <span className="cs-config-value">{model.model_name || "-"}{model.model_version ? ` · ${model.model_version}` : ""}</span>
            </div>
            <div className="cs-config-item">
              <span className="cs-config-label">{id ? "Pemeriksaan" : "Checks"}</span>
              <span className="cs-config-value">{validationLabel(model.validation_type, language)}</span>
            </div>
            <div className="cs-config-item">
              <span className="cs-config-label">{id ? "Resolusi peta / CRS" : "Map resolution / CRS"}</span>
              <span className="cs-config-value">{model.map_resolution_m ? `${model.map_resolution_m} m` : "-"}{model.map_resolution_crs ? ` · ${model.map_resolution_crs}` : ""}</span>
            </div>
          </div>
        </div>

        {model.calibration && (
          <div className={`alert ${model.calibration.status === "applied" ? "alert-success" : "alert-warning"} py-2 mt-3 mb-0`} role="status">
            <strong>{id ? "Kalibrasi" : "Calibration"}: {model.calibration.status === "applied" ? (id ? "diterapkan" : "applied") : model.calibration.status === "not_applied" ? (id ? "tidak diterapkan" : "not applied") : model.calibration.status || (id ? "tidak diketahui" : "unknown")}</strong>
            {model.calibration.model_id != null && <span> · {id ? "versi" : "version"} #{model.calibration.model_id}{model.calibration.model_version ? ` / ${model.calibration.model_version}` : ""}</span>}
            {model.calibration.reason && <div className="small">{id ? "Tidak diterapkan" : "Not applied"}: {model.calibration.reason}</div>}
            {(model.calibration.warning || model.calibration.note) && <div className="small">{String(model.calibration.warning || model.calibration.note)}</div>}
          </div>
        )}

        {hasSceneMetadata ? (
          <details className="mt-3">
            <summary className="small">{id ? "Rincian citra yang digunakan" : "Imagery details"}</summary>
            <div className="mt-2">
              {sources.map((source, sourceIndex) => (
                <section className="border rounded p-2 mb-2" key={`${source.collection_id || "source"}-${sourceIndex}`}>
                  <div><strong>{source.provider || (id ? "Penyedia tidak tercatat" : "Provider not recorded")}</strong></div>
                  <div className="small text-break">{source.collection_id || (id ? "Produk tidak tercatat" : "Product not recorded")}</div>
                  <div className="small">
                    {source.start_date_inclusive || "-"} – {source.end_date_exclusive || "-"}
                    {source.scene_count != null ? ` · ${source.scene_count} ${id ? "citra" : "images"}` : ""}
                    {source.cloud_threshold_pct_used != null ? ` · ${id ? "ambang awan" : "cloud limit"} ${source.cloud_threshold_pct_used}%` : ""}
                  </div>
                  {source.aerosol_handling && <p className="small mb-2 mt-1">{source.aerosol_handling}</p>}
                  <ul className="small mb-0 mt-1">
                    {(source.scenes || []).map((scene, sceneIndex) => (
                      <li key={`${scene.scene_id || "scene"}-${sceneIndex}`}>
                        <code>{scene.scene_id || (id ? "ID tidak tersedia" : "ID unavailable")}</code>
                        {scene.acquired_at_utc ? ` · ${scene.acquired_at_utc}` : ""}
                        {scene.cloudy_pixel_percentage != null ? ` · ${scene.cloudy_pixel_percentage}% ${id ? "awan" : "cloud"}` : ""}
                        {scene.mgrs_tile ? ` · ${scene.mgrs_tile}` : ""}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </details>
        ) : (
          <p className="small text-muted mt-3 mb-0" role="status">
            {id ? "Rincian citra tidak tersedia untuk hasil ini." : "Imagery details are unavailable for this result."}
          </p>
        )}
        {quality?.cloud_mask_technique && (
          <p className="small text-muted mt-2 mb-0">{id ? "Penyaring awan" : "Cloud filter"}: {quality.cloud_mask_technique}</p>
        )}
      </div>
    </section>
  );
}
