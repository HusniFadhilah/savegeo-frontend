import type { DemSlopeResult } from "../types";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";

interface Props {
  loading: boolean;
  error: string | null;
  result: DemSlopeResult | null;
  onRetry?: () => void;
}

/**
 * Status readout for DisasterMapping.loadDemSlope() (main.js ~L5367-5399).
 * The DEM/slope tile layer itself is added to the map by DisasterEventMap;
 * this panel just shows the stats + configured/fallback banner.
 */
export default function DemSlopeControls({ loading, error, result, onRetry }: Props) {
  const c = useBilingualCopy();
  if (loading) {
    return (
      <div className="alert alert-info py-2 mb-3">
        <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
        {c("Menghitung kemiringan lereng dari DEM...", "Calculating slope from the DEM...")}
      </div>
    );
  }

  if (error) {
    return (
      <div className="alert alert-danger py-2 mb-3 d-flex align-items-center justify-content-between gap-2" role="alert">
        <span>{error}</span>
        {onRetry && <button type="button" className="btn btn-sm btn-outline-danger text-nowrap" onClick={onRetry}><i className="bi bi-arrow-clockwise me-1" aria-hidden="true" />{c("Coba lagi", "Try again")}</button>}
      </div>
    );
  }

  if (!result) return null;

  return (
    <div className={`alert ${result.is_official_demnas ? "alert-success" : "alert-warning"} py-2 mb-3`}>
      <strong>{c("Layer kemiringan lereng aktif.", "Slope layer is active.")}</strong> {c("Sumber:", "Source:")} {result.source}. {c("Rata-rata:", "Mean:")}{" "}
      {Number(result.stats?.mean_slope_deg || 0).toFixed(1)}°, {c("Maksimum:", "Maximum:")}{" "}
      {Number(result.stats?.max_slope_deg || 0).toFixed(1)}°.
      {!result.is_official_demnas && (
        <div className="small mt-1">{c("DEMNAS belum dikonfigurasi; layer ini memakai DEM global sebagai pengganti.", "DEMNAS is not configured; this layer uses the global DEM fallback.")}</div>
      )}
    </div>
  );
}
