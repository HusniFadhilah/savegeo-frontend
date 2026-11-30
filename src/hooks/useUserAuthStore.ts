import { create } from "zustand";
import { ApiError } from "@/services/apiClient";
import {
  setUserUnauthorizedHandler,
  userAuthService,
  type AppUser,
} from "@/services/userAuthService";
import { adminSessionChecked, useAuthStore } from "@/hooks/useAuthStore";
import { useI18nStore } from "@/hooks/useI18nStore";
import { useViewerFeatures } from "@/hooks/useViewerFeatures";

function friendlyAuthError(err: unknown, fallbackKey: string): string {
  const raw = err instanceof ApiError ? err.message.toLowerCase() : "";
  const t = useI18nStore.getState().t;
  if (err instanceof ApiError && err.status === 401) return t("auth.invalidCredentials");
  if (raw.includes("bearer") || raw.includes("unauthorized") || raw.includes("401")) return t("errors.authRequired");
  if (raw.includes("network") || raw.includes("fetch")) return t("errors.serverUnavailable");
  return t(fallbackKey);
}

interface UserAuthState {
  user: AppUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  login: (username: string, password: string) => Promise<boolean>;
  register: (username: string, email: string, password: string, fullName?: string) => Promise<boolean>;
  logout: () => Promise<boolean>;
  initialize: () => Promise<void>;
}

/**
 * Mirrors `hooks/useAuthStore.ts` exactly, for the separate public `users`
 * table. Registers its own 401 handler via `userAuthService`'s local
 * pub/sub (not `apiClient.ts`'s single global `setUnauthorizedHandler` slot,
 * which stays admin-only) - see `features/disaster/api.ts`'s doc comment for
 * the full rationale.
 */
export const useUserAuthStore = create<UserAuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  isLoading: true,
  error: null,
  login: async (username, password) => {
    useViewerFeatures.getState().reset();
    set({ isLoading: true, error: null });
    try {
      await userAuthService.login(username, password);
      const user = await userAuthService.me();
      set({ user, isAuthenticated: true, isLoading: false });
      return true;
    } catch (err) {
      set({ error: friendlyAuthError(err, "auth.loginFailed"), isLoading: false });
      return false;
    }
  },
  register: async (username, email, password, fullName) => {
    useViewerFeatures.getState().reset();
    set({ isLoading: true, error: null });
    try {
      await userAuthService.register(username, email, password, fullName);
      const user = await userAuthService.me();
      set({ user, isAuthenticated: true, isLoading: false });
      return true;
    } catch (err) {
      set({ error: friendlyAuthError(err, "auth.registerFailed"), isLoading: false });
      return false;
    }
  },
  logout: async () => {
    try {
      await userAuthService.logout();
    } catch {
      set({ error: useI18nStore.getState().t("auth.logoutFailed") });
      return false;
    }
    useViewerFeatures.getState().reset();
    window.dispatchEvent(new Event("savegeo:logout"));
    set({ user: null, isAuthenticated: false, error: null });
    return true;
  },
  initialize: async () => {
    try {
      // Admin and public-user sessions are mutually exclusive. Ask the admin
      // endpoint first and skip the user probe when it already answered, so an
      // administrator no longer triggers a needless 401 on every page load.
      await adminSessionChecked;
      if (useAuthStore.getState().isAuthenticated) {
        set({ user: null, isAuthenticated: false });
        return;
      }
      const user = await userAuthService.me({ probe: true });
      set({ user, isAuthenticated: true });
    } catch {
      set({ user: null, isAuthenticated: false });
    } finally {
      set({ isLoading: false });
    }
  },
}));

void useUserAuthStore.getState().initialize();

setUserUnauthorizedHandler(() => {
  useViewerFeatures.getState().reset();
  useUserAuthStore.setState({ user: null, isAuthenticated: false, error: useI18nStore.getState().t("errors.sessionExpired") });
});

if (typeof window !== "undefined") {
  window.addEventListener("savegeo:app-auth-expired", (event) => {
    const kind = (event as CustomEvent<{ kind?: string }>).detail?.kind;
    if (kind === "user" || kind == null) {
      useUserAuthStore.setState({ user: null, isAuthenticated: false, error: useI18nStore.getState().t("errors.sessionExpired") });
    }
  });
}
