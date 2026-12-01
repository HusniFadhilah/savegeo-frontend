import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MobileCapturePanel from "./MobileCapturePanel";

type TestDraft = {
  capture_id: string;
  plot_code: string;
  observed_at: string;
  latitude: number;
  longitude: number;
  gps_accuracy_m: number | null;
  observation: string;
  photo: File | null;
};

const mocks = vi.hoisted(() => {
  const state: { queueRows: TestDraft[] } = { queueRows: [] };
  return {
    state,
    listFieldCaptures: vi.fn(async () => []),
    syncFieldCapture: vi.fn(),
    listQueuedCaptures: vi.fn(async () => state.queueRows),
    saveQueuedCapture: vi.fn(async (_projectId: string, _principalKey: string, draft: TestDraft) => {
      state.queueRows = [...state.queueRows.filter((item) => item.capture_id !== draft.capture_id), draft];
    }),
    removeQueuedCapture: vi.fn(async (captureId: string) => {
      state.queueRows = state.queueRows.filter((item) => item.capture_id !== captureId);
    }),
  };
});

vi.mock("@/hooks/useI18nStore", () => ({
  useI18nStore: (selector: (state: { language: string; t: (key: string) => string }) => unknown) =>
    selector({ language: "en", t: (key) => key }),
}));
vi.mock("@/hooks/useAuthStore", () => ({
  useAuthStore: (selector: (state: { user: null }) => unknown) => selector({ user: null }),
}));
vi.mock("@/hooks/useUserAuthStore", () => ({
  useUserAuthStore: (selector: (state: { user: { id: string } }) => unknown) => selector({ user: { id: "user-1" } }),
}));
vi.mock("./api", async (importOriginal) => ({
  ...await importOriginal<typeof import("./api")>(),
  listFieldCaptures: mocks.listFieldCaptures,
  syncFieldCapture: mocks.syncFieldCapture,
  dmrvErrorCode: (error: unknown) =>
    error && typeof error === "object" && "code" in error ? String(error.code) : null,
}));
vi.mock("./errors", () => ({
  describeDmrvError: (error: unknown) => error instanceof Error ? error.message : "Sync failed.",
}));
vi.mock("./fieldCaptureQueue", () => ({
  listQueuedCaptures: mocks.listQueuedCaptures,
  saveQueuedCapture: mocks.saveQueuedCapture,
  removeQueuedCapture: mocks.removeQueuedCapture,
}));

function setOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, value: online });
}

function queuedCapture(): TestDraft {
  return {
    capture_id: "capture-original",
    plot_code: "PLOT-1",
    observed_at: "2026-11-30T03:00:00.000Z",
    latitude: -7.1,
    longitude: 110.2,
    gps_accuracy_m: 4,
    observation: "Mangrove seedling observed",
    photo: null,
  };
}

beforeEach(() => {
  mocks.state.queueRows = [];
  mocks.listFieldCaptures.mockReset().mockResolvedValue([]);
  mocks.syncFieldCapture.mockReset();
  mocks.listQueuedCaptures.mockClear();
  mocks.saveQueuedCapture.mockClear();
  mocks.removeQueuedCapture.mockClear();
  setOnline(true);
});
afterEach(() => cleanup());

it("keeps a field capture in the local queue while offline without calling the API", async () => {
  setOnline(false);
  render(<MobileCapturePanel projectId="project-1" canWrite />);

  fireEvent.change(screen.getByLabelText("Plot code"), { target: { value: "PLOT-2" } });
  fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "-7.1" } });
  fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "110.2" } });
  fireEvent.change(screen.getByLabelText("Observation"), { target: { value: "Seedlings present" } });
  fireEvent.click(screen.getByRole("button", { name: "Save note" }));

  expect(await screen.findByText("Saved on this device. It will sync when online.")).toBeInTheDocument();
  expect(mocks.saveQueuedCapture).toHaveBeenCalledWith("project-1", "user:user-1", expect.objectContaining({
    plot_code: "PLOT-2",
    latitude: -7.1,
    longitude: 110.2,
    observation: "Seedlings present",
  }));
  expect(mocks.state.queueRows).toHaveLength(1);
  expect(mocks.syncFieldCapture).not.toHaveBeenCalled();
});

it("recovers an ID conflict by syncing the retained local data under a new ID", async () => {
  const original = queuedCapture();
  mocks.state.queueRows = [original];
  mocks.syncFieldCapture
    .mockRejectedValueOnce({ code: "capture_id_reused", message: "Capture ID already used." })
    .mockResolvedValueOnce({ capture_id: "replacement" });
  render(<MobileCapturePanel projectId="project-1" canWrite />);

  fireEvent.click(await screen.findByRole("button", { name: "Save local copy as a new note" }));

  expect(await screen.findByText("Saved as a new field note and synced.")).toBeInTheDocument();
  expect(mocks.syncFieldCapture).toHaveBeenCalledTimes(2);
  const retried = mocks.syncFieldCapture.mock.calls[1][1] as TestDraft;
  expect(retried.capture_id).not.toBe(original.capture_id);
  expect(retried.observation).toBe(original.observation);
  expect(retried.plot_code).toBe(original.plot_code);
  expect(mocks.state.queueRows).toEqual([]);
  expect(mocks.removeQueuedCapture).toHaveBeenCalledWith(original.capture_id);
});
