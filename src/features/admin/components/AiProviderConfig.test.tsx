import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import AiProviderConfig from "./AiProviderConfig";
import { AdminContext } from "../AdminContext";

vi.mock("../api", () => ({
  deleteAiPrimarySecret: vi.fn().mockResolvedValue({ message: "deleted", key: "", is_configured: false }),
  getOllamaModels: vi.fn().mockResolvedValue({ reachable: false, models: [], latency_ms: null, error: null, message: "tidak tersedia" }),
  getOpenRouterModels: vi.fn().mockResolvedValue({ models: [], error: null }),
}));

function renderInAdmin(ui: ReactElement) {
  return render(
    <AdminContext.Provider value={{ notify: vi.fn(), refreshHealth: vi.fn(), eeInitialized: null }}>
      {ui}
    </AdminContext.Provider>,
  );
}

describe("AI cost controls", () => {
  it("edits the global daily budget and model-price JSON", () => {
    const onChange = vi.fn();
    renderInAdmin(
      <AiProviderConfig
        items={[
          { key: "ai.daily_budget_usd", label: "Plafon biaya AI harian", raw_value: "0", value_type: "float" },
          { key: "ai.model_pricing_json", label: "Harga model AI JSON", raw_value: "{}", value_type: "json" },
        ]}
        values={{ "ai.daily_budget_usd": "0", "ai.model_pricing_json": "{}" }}
        onChange={onChange}
        providerStatus={{}}
        canManageSecrets={false}
        onSecretsChanged={async () => undefined}
      />,
    );

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "20" } });
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: '{"openai:gpt-4o":{"input_per_million_usd":2.5,"output_per_million_usd":10}}' },
    });

    expect(onChange).toHaveBeenNthCalledWith(1, "ai.daily_budget_usd", "20");
    expect(onChange).toHaveBeenNthCalledWith(
      2,
      "ai.model_pricing_json",
      '{"openai:gpt-4o":{"input_per_million_usd":2.5,"output_per_million_usd":10}}',
    );
  });

  it("shows the server-provided label when a config key has no translation", () => {
    renderInAdmin(
      <AiProviderConfig
        items={[{ key: "ai.some_new_secret", label: "Kunci layanan baru", raw_value: "", value_type: "string", is_secret: true, is_configured: false }]}
        values={{}}
        onChange={vi.fn()}
        providerStatus={{}}
        canManageSecrets={false}
        onSecretsChanged={async () => undefined}
      />,
    );
    expect(screen.getByText("Kunci layanan baru")).toBeTruthy();
    expect(screen.queryByText("label")).toBeNull();
  });
});
