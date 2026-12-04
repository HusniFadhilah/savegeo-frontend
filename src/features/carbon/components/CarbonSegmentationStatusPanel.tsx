import { useEffect, useState } from "react";
import { isLandCoverDatasetEntry, type LandCoverResult } from "@/features/landcover/types";
import { listCarbonSegmentationModels, type CarbonSegmentationModelStatus } from "@/features/carbon/api";
import { useI18nStore } from "@/hooks/useI18nStore";

interface Props {
  hasAoi?: boolean;
  canRunDynamicWorld?: boolean;
  analysisYear?: number;
  onRunDynamicWorld?: (confidenceThreshold: number) => Promise<LandCoverResult>;
  onResultReady?: (result: LandCoverResult) => void;
}

export default function CarbonSegmentationStatusPanel({ hasAoi = false, canRunDynamicWorld = false, analysisYear, onRunDynamicWorld, onResultReady }: Props) {
  const language = useI18nStore((state) => state.language);
  const id = language === "id";
  const [models, setModels] = useState<CarbonSegmentationModelStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningDynamicWorld, setRunningDynamicWorld] = useState(false);
  const [dynamicWorldError, setDynamicWorldError] = useState<string | null>(null);
  const [dynamicWorldLoaded, setDynamicWorldLoaded] = useState(false);
  const [confidenceThreshold, setConfidenceThreshold] = useState(0.5);

  useEffect(() => {
    let current = true;
    listCarbonSegmentationModels()
      .then((value) => { if (current) setModels(value); })
      .catch((reason: unknown) => {
        if (current) setError(reason instanceof Error ? reason.message : (id ? "Status model tidak dapat dimuat." : "Could not load model status."));
      })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [id]);

  const runDynamicWorld = async () => {
    if (!onRunDynamicWorld) return;
    setRunningDynamicWorld(true);
    setDynamicWorldError(null);
    setDynamicWorldLoaded(false);
    try {
      const result = await onRunDynamicWorld(confidenceThreshold);
      const layer = result.Dynamic_World;
      if (!isLandCoverDatasetEntry("Dynamic_World", layer) || !layer.tile_url) {
        throw new Error(id ? "Layer Dynamic World untuk AOI ini belum tersedia." : "The Dynamic World layer is unavailable for this AOI.");
      }
      onResultReady?.(result);
      setDynamicWorldLoaded(true);
    } catch (reason) {
      setDynamicWorldError(reason instanceof Error ? reason.message : (id ? "Peta Dynamic World gagal dimuat." : "Could not load the Dynamic World map."));
    } finally {
      setRunningDynamicWorld(false);
    }
  };

  return (
    <details className="border rounded p-3 mb-3">
      <summary className="fw-semibold" role="button">
        <i className="bi bi-grid-3x3-gap me-1" />{id ? "Model segmentasi tutupan lahan" : "Land-cover segmentation model"}
      </summary>
      <div className="mt-2">
        <p className="small text-muted mb-2">
          {id
            ? "Peta kelas tutupan lahan dari Dynamic World tersedia untuk AOI. Hasilnya terpisah dari estimasi stok karbon."
            : "Dynamic World land-cover classes can be mapped for the AOI. This result is separate from carbon-stock estimation."}
        </p>
        {loading && <div role="status" className="small">{id ? "Memuat status model..." : "Loading model status..."}</div>}
        {error && <div role="alert" className="alert alert-warning py-2">{error}</div>}
        {!loading && !error && models.length === 0 && <div role="status" className="small">{id ? "Katalog model belum tersedia." : "Model catalog is unavailable."}</div>}
        {models.map((model) => {
          const hosted = model.inference_mode === "hosted_predictions";
          return (
            <section key={`${model.id}-${model.sensor_mode}`} className="border rounded p-2 mb-2">
              <div className="d-flex flex-wrap justify-content-between gap-2">
                <strong>{model.name}</strong>
                <span className={`badge ${hosted ? "text-bg-success" : "text-bg-warning"}`}>
                  {hosted
                    ? (id ? "Siap dipakai - sumber eksternal" : "Available - external source")
                    : (id ? "Eksperimental · belum tervalidasi" : "Experimental · unvalidated")}
                </span>
              </div>
              <div className="small mt-1">{model.architecture} · {model.sensor_mode.replace(/_/g, " ")}</div>
              {!hosted && <div className="small text-muted">{id ? "Urutan kanal" : "Channel order"}: {model.channel_order.join(", ") || "-"}</div>}
              <div className={`small mt-1 ${hosted ? "text-muted" : "text-warning"}`} role="status">
                {hosted ? model.availability_reason : `${id ? "Tidak tersedia untuk inferensi" : "Unavailable for inference"}: ${model.availability_reason}`}
              </div>
              <div className="small text-muted mt-1">
                {id ? "Sumber label/lisensi" : "Label source/license"}: {model.label_source || "-"} / {model.label_license || "-"}
                {" · "}{hosted
                  ? (id ? "prediksi dihosting Earth Engine; bobot tidak perlu diunduh" : "predictions are hosted on Earth Engine; no checkpoint download needed")
                  : `${id ? "bobot" : "weights"}: ${model.weights_available ? (id ? "tersedia" : "available") : (id ? "belum tersedia" : "not available")}`}
              </div>
              {hosted && <>
                <div className="small text-muted mt-1">
                  {id ? "Resolusi" : "Resolution"}: {model.resolution_m ?? 10} m · {id ? "cakupan" : "coverage"}: {model.coverage || "Global"} · 9 {id ? "kelas" : "classes"}
                </div>
                {analysisYear && <div className="small text-muted">{id ? "Periode peta" : "Map period"}: {analysisYear} · {id ? "Januari-Desember" : "January-December"}</div>}
                {model.source_url && <a className="small" href={model.source_url} target="_blank" rel="noreferrer">
                  {id ? "Katalog dan detail sumber" : "Source catalog and details"}
                </a>}
                <div className="mt-2">
                  <label className="form-label small mb-1" htmlFor="carbon-dynamic-world-confidence">
                    {id ? "Ambang keyakinan piksel" : "Pixel confidence threshold"}: {confidenceThreshold.toFixed(2)}
                  </label>
                  <input
                    id="carbon-dynamic-world-confidence"
                    className="form-range"
                    type="range"
                    min="0"
                    max="0.95"
                    step="0.05"
                    value={confidenceThreshold}
                    onChange={(event) => setConfidenceThreshold(Number(event.target.value))}
                    disabled={runningDynamicWorld}
                  />
                  <div className="small text-muted">
                    {id
                      ? "Piksel dengan probabilitas kelas tertinggi di bawah ambang disembunyikan. Naikkan ambang untuk menyaring hasil yang kurang yakin."
                      : "Pixels whose top class probability is below this value are hidden. Raise the threshold to filter lower-confidence results."}
                  </div>
                </div>
                {onRunDynamicWorld && <button
                  type="button"
                  className="btn btn-sm btn-outline-primary mt-2"
                  onClick={() => void runDynamicWorld()}
                  disabled={!hasAoi || !canRunDynamicWorld || runningDynamicWorld}
                  aria-busy={runningDynamicWorld}
                >
                  {runningDynamicWorld
                    ? <><span className="spinner-border spinner-border-sm me-1" aria-hidden="true" />{id ? "Memuat peta..." : "Loading map..."}</>
                    : <><i className="bi bi-map me-1" aria-hidden="true" />{id ? "Buat peta Dynamic World pada AOI" : "Create Dynamic World map for AOI"}</>}
                </button>}
                {!hasAoi && <div className="small text-muted mt-1">{id ? "Pilih AOI sebelum memuat peta." : "Select an AOI to load the map."}</div>}
                {!canRunDynamicWorld && <div className="small text-muted mt-1">{id ? "Fitur tutupan lahan belum diaktifkan untuk akun ini." : "Land-cover access is not enabled for this account."}</div>}
                {dynamicWorldLoaded && <div className="small text-success mt-1" role="status">{id ? "Peta ditambahkan ke bagian hasil." : "Map added to the results section."}</div>}
                {dynamicWorldError && <div className="alert alert-warning py-2 mt-2 mb-0" role="alert">{dynamicWorldError}</div>}
              </>}
            </section>
          );
        })}
        {models[0]?.class_map && (
          <details className="small">
            <summary>{id ? `Legenda kelas (${models[0].class_schema})` : `Class legend (${models[0].class_schema})`}</summary>
            <ul className="list-unstyled mt-2 mb-0">
              {models[0].class_order.map((code) => {
                const item = models[0].class_map[code];
                return item ? <li key={code} className="mb-1"><span aria-hidden="true" className="d-inline-block border me-2" style={{ width: 12, height: 12, backgroundColor: item.color }} />{code}: {item.label}</li> : null;
              })}
            </ul>
          </details>
        )}
      </div>
    </details>
  );
}
