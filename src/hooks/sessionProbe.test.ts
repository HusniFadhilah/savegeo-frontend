import { beforeEach, describe, expect, it, vi } from "vitest";

const adminMe = vi.fn();
const userMe = vi.fn();

vi.mock("@/services/authService", () => ({ authService: { me: (...args: unknown[]) => adminMe(...args) } }));
vi.mock("@/services/userAuthService", () => ({
  userAuthService: { me: (...args: unknown[]) => userMe(...args) },
  setUserUnauthorizedHandler: vi.fn(),
  handleUserUnauthorized: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  adminMe.mockReset();
  userMe.mockReset();
});

describe("session probe on page load", () => {
  it("does not ask the public-user endpoint when an administrator session is active", async () => {
    adminMe.mockResolvedValue({ id: 1, username: "admin" });
    const { useUserAuthStore } = await import("./useUserAuthStore");
    await useUserAuthStore.getState().initialize();
    expect(adminMe).toHaveBeenCalledWith({ probe: true });
    expect(userMe).not.toHaveBeenCalled();
    expect(useUserAuthStore.getState().isAuthenticated).toBe(false);
    expect(useUserAuthStore.getState().isLoading).toBe(false);
  });

  it("falls back to the public-user endpoint when there is no administrator session", async () => {
    adminMe.mockRejectedValue(new Error("401"));
    userMe.mockResolvedValue({ id: 7, username: "alice" });
    const { useUserAuthStore } = await import("./useUserAuthStore");
    await useUserAuthStore.getState().initialize();
    expect(userMe).toHaveBeenCalledWith({ probe: true });
    expect(useUserAuthStore.getState().isAuthenticated).toBe(true);
  });

  it("leaves an anonymous visitor signed out without a session-expired message", async () => {
    adminMe.mockRejectedValue(new Error("401"));
    userMe.mockRejectedValue(new Error("401"));
    const { useUserAuthStore } = await import("./useUserAuthStore");
    const { useAuthStore } = await import("./useAuthStore");
    await useUserAuthStore.getState().initialize();
    expect(useUserAuthStore.getState().isAuthenticated).toBe(false);
    expect(useUserAuthStore.getState().error).toBeNull();
    expect(useAuthStore.getState().error).toBeNull();
  });
});
