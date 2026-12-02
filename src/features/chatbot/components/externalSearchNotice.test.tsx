import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useI18nStore } from "@/hooks/useI18nStore";
import AsyncLocationSelect from "@/components/ui/AsyncLocationSelect";
import ChatInputArea from "./ChatInputArea";
import { actionLabel, looksUpPlaceName } from "../utils/actionLabel";
import type { ChatAction } from "../types";

vi.mock("@/services/analysisService", () => ({ searchLocations: vi.fn(async () => []) }));

afterEach(cleanup);
beforeEach(() => useI18nStore.setState({ language: "id" }));

const input = {
  pendingImage: null, pendingFile: null, onClearImage: vi.fn(), onClearFile: vi.fn(), onCameraClick: vi.fn(),
  cameraBusy: false, onFileSelected: vi.fn(), fileAccept: ".png", onSend: vi.fn(),
};

describe("notice that a place name leaves the platform (R-6)", () => {
  it("is visible in the chat composer before anything is typed or sent", () => {
    render(<ChatInputArea {...input} />);
    const note = screen.getByRole("note");
    expect(note.textContent).toContain("Nominatim (OpenStreetMap)");
    expect(note.textContent).toContain("Nama tempat");
  });

  it("follows the interface language", () => {
    useI18nStore.setState({ language: "en" });
    render(<ChatInputArea {...input} />);
    expect(screen.getByRole("note").textContent).toContain("A place name you give the assistant");
  });

  it("is shown on every assistant action that looks a place name up", () => {
    const lookups: ChatAction[] = [
      { action: "select_aoi", target: "aoi.active", parameters: { query: "Kota Semarang" } } as ChatAction,
      { type: "fly_to", query: "Kota Semarang" } as ChatAction,
      { type: "set_aoi_geocode", query: "Kota Semarang" } as ChatAction,
      { type: "download_boundary_geojson", query: "Kota Semarang" } as ChatAction,
    ];
    for (const action of lookups) {
      expect(looksUpPlaceName(action)).toBe(true);
      render(<div>{actionLabel(action)}</div>);
      expect(screen.getByTestId("external-search-note").textContent).toContain("Nominatim");
      cleanup();
    }
  });

  it("is not shown for actions that send no place name", () => {
    const quiet: ChatAction[] = [
      { type: "fly_to", lat: -7, lng: 110, zoom: 12 } as ChatAction,
      { type: "fly_to", query: "   " } as ChatAction,
      { type: "run_analysis", analysis: "carbon" } as ChatAction,
      { type: "switch_module", module: "carbon" } as ChatAction,
      { action: "set_parameter", target: "x", parameters: { value: 1 } } as ChatAction,
    ];
    for (const action of quiet) {
      expect(looksUpPlaceName(action)).toBe(false);
      render(<div>{actionLabel(action)}</div>);
      expect(screen.queryByTestId("external-search-note")).toBeNull();
      cleanup();
    }
  });

  it("keeps the search box notice, from the same shared text", async () => {
    render(<AsyncLocationSelect onSelect={vi.fn()} />);
    const trigger = document.querySelector(".sg-ssel-input, input") as HTMLElement;
    trigger.focus();
    trigger.click();
    const note = await screen.findByRole("note");
    expect(note.textContent).toContain("Nama tempat yang Anda ketik dikirim ke Nominatim (OpenStreetMap)");
  });
});
