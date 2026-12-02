import { create } from "zustand";
export interface AnalysisJobProgress {
  stage?: string;
  completed?: number;
  total?: number;
  percent?: number;
  message?: string;
}
export interface AnalysisJobRecord {
  job_id: string;
  type: string;
  status: "queued" | "running" | "succeeded" | "failed";
  error?: string;
  progress?: AnalysisJobProgress;
}
export const useAnalysisJobStore = create<{
  jobs: AnalysisJobRecord[];
  update: (job: AnalysisJobRecord) => void;
}>((set) => ({
  jobs: [],
  update: (job) =>
    set((state) => ({
      jobs: [...state.jobs.filter((j) => j.job_id !== job.job_id), job].slice(-20),
    })),
}));
