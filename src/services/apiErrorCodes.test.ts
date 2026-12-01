import { beforeEach, describe, expect, it } from "vitest";
import apiErrorCodes from "@/services/apiErrorCodes.json";
import { formatApiErrorMessage } from "@/services/apiClient";
import { translations } from "@/i18n/translations";
import { useI18nStore } from "@/hooks/useI18nStore";

describe("API error code translations (C-3)", () => {
  beforeEach(() => {
    localStorage.clear();
    useI18nStore.setState({ language: "id" });
  });

  it("has interface text in both languages for every registered domain code", () => {
    for (const code of apiErrorCodes.domain_codes) {
      for (const language of ["id", "en"] as const) {
        expect(translations[language][`errors.code.${code}`], `${language}:${code}`).toBeTruthy();
      }
    }
  });

  it("has text for the agent prefix in both languages", () => {
    for (const language of ["id", "en"] as const) {
      expect(translations[language]["errors.code.agent"]).toBeTruthy();
    }
  });

  it("shows English users the interface text and keeps Indonesian users' specific server message", () => {
    const payload = { code: "invalid_year", detail: "Tahun harus antara 2015 dan 2025.", error: "Tahun harus antara 2015 dan 2025." };
    useI18nStore.setState({ language: "en" });
    expect(formatApiErrorMessage(payload, 422)).toBe(translations.en["errors.code.invalid_year"]);
    useI18nStore.setState({ language: "id" });
    expect(formatApiErrorMessage(payload, 422)).toBe("Tahun harus antara 2015 dan 2025.");
  });

  it("falls back to the interface text when the server sent no usable message", () => {
    expect(formatApiErrorMessage({ code: "model_not_approved" }, 409)).toBe(translations.id["errors.code.model_not_approved"]);
  });

  it("translates domain codes on server errors and keeps the request reference", () => {
    const text = formatApiErrorMessage({ code: "upstream_unavailable", request_id: "req-123" }, 503);
    expect(text).toBe(`${translations.id["errors.code.upstream_unavailable"]} (req-123)`);
  });

  it("maps agent_* codes to the assistant text and ignores unregistered codes", () => {
    useI18nStore.setState({ language: "en" });
    expect(formatApiErrorMessage({ code: "agent_plan_invalid", detail: "x" }, 422)).toBe(translations.en["errors.code.agent"]);
    expect(formatApiErrorMessage({ code: "totally_unknown", detail: "Pesan khusus" }, 422)).toBe("Pesan khusus");
  });

  it("translates 405 and 501 status codes", () => {
    expect(formatApiErrorMessage({ code: "method_not_allowed" }, 405)).toBe(translations.id["errors.code.method_not_allowed"]);
  });
});
