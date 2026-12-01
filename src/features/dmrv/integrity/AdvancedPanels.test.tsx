import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useI18nStore } from "@/hooks/useI18nStore";
import { getMethodologyChecklist, saveRecord } from "./api";
import { MethodologyPanel } from "./AdvancedPanels";
import type { MethodologyChecklist } from "./types";

vi.mock("./api", async (original) => ({
  ...await original<typeof import("./api")>(),
  getMethodologyChecklist: vi.fn(),
  saveRecord: vi.fn(),
}));

const checklist: MethodologyChecklist = {
  methodology_id: "VM0047",
  methodology_version: "1.1",
  supported: true,
  pack_id: "verra-vm0047-v1.1-savegeo-review-aid",
  reviewed_on: null,
  source_checked_on: "2026-11-30",
  official_sources: [{
    id: "vm0047_v1_1",
    title: "VM0047 Afforestation, Reforestation, and Revegetation",
    title_id: "VM0047 Aforestasi, Reforestasi, dan Revegetasi",
    version: "1.1",
    document_date: "2025-05-14",
    effective_date: "2025-05-14",
    url: "https://verra.org/wp-content/uploads/2025/05/VM0047-v1.1_Final.pdf",
    landing_page: "https://verra.org/methodologies/vm0047-afforestation-reforestation-and-revegetation-v1-1/",
  }],
  revision_notices: [],
  calculation_status: "not_implemented",
  expert_review_status: "not_recorded_for_pack",
  approach: "area_based",
  approach_options: ["area_based", "census_based"],
  items: [{
    key: "approach",
    title: "Approach and applicability",
    title_id: "Pendekatan dan penerapan",
    description: "Record the selected approach.",
    description_id: "Catat pendekatan yang dipilih.",
    source: "https://verra.org/methodologies/vm0047-afforestation-reforestation-and-revegetation-v1-1/",
    required: true,
    status: "not_assessed",
    notes: "",
    evidence: [],
  }],
  record_id: null,
  revision: 0,
  record_status: null,
  qualification: "Internal review aid.",
  qualification_id: "internal_review_aid",
};

const renderPanel = () => render(<MethodologyPanel
  projectId="project-1"
  records={[]}
  canWrite={false}
  canReview={false}
  onChanged={async () => undefined}
/>);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getMethodologyChecklist).mockResolvedValue(checklist);
});
afterEach(cleanup);

it("shows source check dates and Indonesian methodology labels without implying expert approval", async () => {
  useI18nStore.getState().setLanguage("id");
  renderPanel();

  expect(await screen.findByText("Pendekatan dan penerapan")).toBeInTheDocument();
  expect(screen.getByText("Sumber resmi diperiksa: 2026-11-30")).toBeInTheDocument();
  expect(screen.getByText(/Review ahli\/VVB untuk paket daftar ini belum tercatat/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /VM0047 Aforestasi, Reforestasi, dan Revegetasi v1.1/ }))
    .toHaveAttribute("href", checklist.official_sources[0].url);
  expect(screen.queryByText("Reviewed: 2026-11-30")).not.toBeInTheDocument();
});

it("localizes methodology qualification and labels in English", async () => {
  useI18nStore.getState().setLanguage("en");
  renderPanel();

  expect(await screen.findByText("Approach and applicability")).toBeInTheDocument();
  expect(screen.getByText("Official sources checked: 2026-11-30")).toBeInTheDocument();
  expect(screen.getByText(/No expert\/VVB review of this checklist pack is recorded/)).toBeInTheDocument();
  expect(screen.getByText(/Internal checklist based on the linked Verra sources/)).toBeInTheDocument();
});

it("shows VM0033's active source, draft notice and unavailable calculator without an approach selector", async () => {
  useI18nStore.getState().setLanguage("en");
  vi.mocked(getMethodologyChecklist).mockResolvedValue({
    ...checklist,
    methodology_id: "VM0033",
    methodology_version: "2.1",
    pack_id: "verra-vm0033-v2.1-savegeo-review-aid",
    approach: null,
    approach_options: [],
    official_sources: [
      {
        ...checklist.official_sources[0],
        id: "vm0033_v2_1",
        title: "VM0033 Methodology",
        version: "2.1",
        document_date: "2023-09-04",
        effective_date: "2023-09-04",
        url: "https://verra.org/methodologies/vm0033-methodology-for-tidal-wetland-and-seagrass-restoration-v2-1/",
      },
      {
        ...checklist.official_sources[0],
        id: "vmd0051_v1_1",
        title: "VMD0051 Monitoring",
        version: "1.1",
        document_date: "2023-12-18",
        effective_date: "2023-12-18",
        url: "https://verra.org/methodologies/methods-for-monitoring-of-carbon-stock-changes-and-greenhouse-gas-emissions-and-removals-in-tidal-wetland-restoration-and-conservation-project-activities-m-tw-v1-0/",
      },
    ],
    revision_notices: [{
      id: "vm0033_v3_0_public_consultation",
      title: "Proposed revision to VM0033 (draft v3.0; not used by this review aid)",
      title_id: "Usulan revisi VM0033",
      version: "3.0 draft",
      notice_date: "2026-09-03",
      consultation_end: "2026-10-05",
      status: "draft_not_effective",
      url: "https://verra.org/consultation-revision-to-tidal-wetland-and-seagrass-restoration-methodology-vm0033/",
    }],
    items: [{ ...checklist.items[0], key: "activity_and_habitat_eligibility", title: "Activity and habitat eligibility" }],
  });
  renderPanel();

  expect(await screen.findByText(/net outcome calculator is not available/i)).toBeInTheDocument();
  expect(screen.getByText(/draft v3.0; not used by this review aid/i)).toBeInTheDocument();
  expect(screen.queryByLabelText("Methodology approach")).not.toBeInTheDocument();
});

it("saves the VM0033 review aid pack and its method-appropriate null approach", async () => {
  useI18nStore.getState().setLanguage("en");
  const vm0033 = {
    ...checklist,
    methodology_id: "VM0033",
    methodology_version: "2.1",
    pack_id: "verra-vm0033-v2.1-savegeo-review-aid",
    approach: null,
    approach_options: [],
    revision_notices: [],
  };
  vi.mocked(getMethodologyChecklist).mockResolvedValue(vm0033);
  vi.mocked(saveRecord).mockResolvedValue({} as never);
  render(<MethodologyPanel
    projectId="project-1"
    records={[]}
    canWrite
    canReview={false}
    onChanged={async () => undefined}
  />);
  fireEvent.click(await screen.findByRole("button", { name: "Save draft" }));

  expect(await screen.findByText("Checklist saved.")).toBeInTheDocument();
  expect(vi.mocked(saveRecord)).toHaveBeenCalledWith("project-1", "methodology_check", "current", expect.objectContaining({
    payload: expect.objectContaining({
      approach: null,
      pack_id: "verra-vm0033-v2.1-savegeo-review-aid",
    }),
  }), 0);
});
