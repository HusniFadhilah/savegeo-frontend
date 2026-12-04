import CropPanelAccordion from "./CropPanelAccordion";
import { useState } from "react";
import { ApiError } from "@/services/apiClient";
import { runCropMonitoring } from "../api";
import { retryAnalysisJob } from "@/services/analysisJobs";
import { fmtNum, fmtPct, styleFor, FLOOD_SEVERITY_STYLE, localizeCropLabel, localizeCropMessage, localizeCropReason } from "../utils";
import type { FloodResult } from "../types";
import { useI18nStore } from "@/hooks/useI18nStore";
import { useBilingualCopy } from "@/hooks/useBilingualCopy";
import RetryProgressButton from "@/components/ui/RetryProgressButton";

interface Props {
  fieldId: number;
  flood: FloodResult | undefined;
  onResult: (flood: FloodResult) => void;
}

/**
 * Sub-analysis G: flood impact. Never auto-included server-side (needs
 * pre_date/post_date), so this panel owns its own inline date inputs and a
 * scoped run (sub_analyses: ["flood"]) independent of the main "Run" button.
 * Only rendered by the parent module when the user has explicitly checked
 * "flood" in the sub-analyses list.
 */
export default function FloodImpactPanel({ fieldId, flood, onResult }: Props) {
  const t = useI18nStore((state) => state.t);
  const c = useBilingualCopy();
  const [preDate, setPreDate] = useState("");
  const [postDate, setPostDate] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedRequest, setFailedRequest] = useState<Parameters<typeof runCropMonitoring>[0] | null>(null);
  const [failedJobId, setFailedJobId] = useState<string | null>(null);

  async function handleRun(retryFailed = false, reportProgress?: (percent: number) => void): Promise<boolean> {
    if ((!retryFailed && (!preDate || !postDate)) || (retryFailed && !failedRequest)) {
      setError(t("crop.flood.datesRequired"));
      return false;
    }
    const request: Parameters<typeof runCropMonitoring>[0] = retryFailed && failedRequest ? failedRequest : {
      field_id: fieldId,
      sub_analyses: ["flood"],
      flood: { pre_date: preDate, post_date: postDate },
    };
    setRunning(true);
    if (!retryFailed) setError(null);
    try {
      const res = retryFailed && failedJobId
        ? await retryAnalysisJob<Awaited<ReturnType<typeof runCropMonitoring>>>(failedJobId, {
            timeoutMs: 650_000,
            onProgress: (value) => {
              const percent = value.percent ?? (value.total && value.completed != null ? value.completed / value.total * 100 : undefined);
              if (percent != null) reportProgress?.(percent);
            },
          })
        : await runCropMonitoring(request);
      onResult(res.sub_analyses.flood ?? { available: false, reason: t("crop.noResult") });
      setFailedRequest(null);
      setFailedJobId(null);
      if (retryFailed) window.setTimeout(() => setError(null), 1800);
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? localizeCropMessage((err.payload as { detail?: string })?.detail ?? err.message, t) ?? err.message : t("crop.flood.runFailed"));
      setFailedRequest(request);
      const jobId = err instanceof ApiError && err.payload && typeof err.payload === "object"
        ? (err.payload as { job_id?: unknown }).job_id
        : undefined;
      setFailedJobId(typeof jobId === "string" && err instanceof ApiError && (err.status === 0 || err.status >= 500 || [408, 425, 429].includes(err.status)) ? jobId : null);
      return false;
    } finally {
      setRunning(false);
    }
  }

  return (
    <CropPanelAccordion title={t("crop.card.floodTitle")} icon="bi-water">
      <div className="d-flex gap-2 align-items-end flex-wrap mb-2">
        <div>
          <label className="form-label small mb-1">{t("crop.flood.beforeDate")}</label>
          <input type="date" className="form-control form-control-sm" value={preDate} onChange={(e) => setPreDate(e.target.value)} />
        </div>
        <div>
          <label className="form-label small mb-1">{t("crop.flood.afterDate")}</label>
          <input type="date" className="form-control form-control-sm" value={postDate} onChange={(e) => setPostDate(e.target.value)} />
        </div>
        <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleRun()} disabled={running}>
          {running ? (
            <>
              <span className="spinner-border spinner-border-sm me-1" /> {t("admin.processing")}
            </>
          ) : (
            <>
              <i className="bi bi-play-fill me-1" /> {t("crop.runShort")}
            </>
          )}
        </button>
      </div>
      {error && <div className="alert alert-danger py-2 small mb-2 d-flex align-items-center justify-content-between gap-2" role="alert"><span>{error}</span><RetryProgressButton className="btn btn-sm btn-outline-danger text-nowrap" disabled={running} onRetry={(reportProgress) => handleRun(true, reportProgress)} label={t("admin.retry")} title={t("admin.retry")} successLabel={c("Selesai", "Done")} failureLabel={c("Gagal", "Failed")} estimateLabel={c("perkiraan", "estimate")} /></div>}

      {!flood ? (
        <div className="alert alert-secondary py-2 mb-0 small">{t("crop.notRun")}</div>
      ) : !flood.available ? (
        <div className="alert alert-secondary py-2 mb-0 small">
          {t("crop.unavailable")}{localizeCropReason(flood.reason, t) ? `: ${localizeCropReason(flood.reason, t)}` : "."}
        </div>
      ) : (
        <div className="row g-2 text-center">
          <div className="col-6 col-md-3">
            <div className="fw-bold">{fmtNum(flood.statistics.flooded_area_ha, 2)} ha</div>
            <div className="small text-muted">{t("crop.flood.totalFlooded")}</div>
          </div>
          <div className="col-6 col-md-3">
            <div className="fw-bold">{fmtNum(flood.statistics.new_inundation_ha, 2)} ha</div>
            <div className="small text-muted">{t("crop.flood.newFlooded")}</div>
          </div>
          <div className="col-6 col-md-3">
            <div className="fw-bold">{flood.flooded_pct_of_field != null ? fmtPct(flood.flooded_pct_of_field) : "-"}</div>
            <div className="small text-muted">{t("crop.flood.fieldPercent")}</div>
          </div>
          <div className="col-6 col-md-3">
            <div className="text-muted small">{t("crop.severity")}</div>
            <span className={`fw-bold ${styleFor(FLOOD_SEVERITY_STYLE, flood.severity).className}`}>
              {styleFor(FLOOD_SEVERITY_STYLE, flood.severity).emoji} {localizeCropLabel(styleFor(FLOOD_SEVERITY_STYLE, flood.severity).label, t)}
            </span>
          </div>
          {flood.tile_url && (
            <div className="col-12">
              <small className="text-muted">{t("crop.map.layerHint", { layer: t("crop.map.flood") })}</small>
            </div>
          )}
        </div>
      )}
    </CropPanelAccordion>
  );
}
