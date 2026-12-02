import { useAnalysisJobStore, type AnalysisJobProgress } from "./analysisJobStore";
import { apiClient, ApiError } from "@/services/apiClient";

type AnalysisJobStatus = "queued" | "running" | "succeeded" | "failed";

interface CreateJobResponse {
  job_id: string;
  status: AnalysisJobStatus;
  status_url: string;
}

interface JobStatusResponse<T> {
  job_id: string;
  type: string;
  status: AnalysisJobStatus;
  result?: T;
  error?: string;
  http_status?: number;
  progress?: AnalysisJobProgress;
}

interface RunJobOptions {
  timeoutMs: number;
  pollIntervalMs?: number;
  onProgress?: (progress: AnalysisJobProgress) => void;
}

const JOB_REQUEST_TIMEOUT_MS = 30_000;

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runAnalysisJob<T>(
  type:
    | "carbon"
    | "carbon_local"
    | "carbon_delta"
    | "geotiff"
    | "vegetation"
    | "landcover"
    | "landcover_change"
    | "landcover_transition"
    | "landcover_change_map"
    | "landcover_hotspots"
    | "landcover_fusion"
    | "crop_monitoring",
  payload: unknown,
  options: RunJobOptions,
): Promise<T> {
  const started = Date.now();
  const pollIntervalMs = options.pollIntervalMs ?? 3_000;
  const job = await apiClient.post<CreateJobResponse>(
    "/analysis-jobs",
    { type, payload },
    { timeoutMs: JOB_REQUEST_TIMEOUT_MS, auth: "app" },
  );

  useAnalysisJobStore.getState().update({ job_id: job.job_id, type, status: job.status });

  let firstPoll = true;
  while (Date.now() - started < options.timeoutMs) {
    if (!(firstPoll && job.status === "succeeded")) await wait(pollIntervalMs);
    firstPoll = false;
    const status = await apiClient.get<JobStatusResponse<T>>(job.status_url, {
      timeoutMs: JOB_REQUEST_TIMEOUT_MS,
      auth: "app",
    });
    useAnalysisJobStore
      .getState()
      .update({ job_id: job.job_id, type, status: status.status, error: status.error, progress: status.progress });
    if (status.progress) options.onProgress?.(status.progress);
    if (status.status === "succeeded" && status.result !== undefined) return status.result;
    if (status.status === "failed") {
      throw new ApiError(status.error || "Analysis job failed", status.http_status || 500, status);
    }
  }

  throw new ApiError(
    "Waktu tunggu habis; job " +
      job.job_id +
      " mungkin masih berjalan. Periksa status sebelum menjalankan ulang.",
    0,
    { job_id: job.job_id, type },
  );
}
