import AppRoutes from "@/routes/AppRoutes";
import LoadingOverlay from "@/components/layout/LoadingOverlay";
import ChatWidget from "@/features/chatbot/ChatWidget";
import { useAuthStore } from "@/hooks/useAuthStore";
import { useUserAuthStore } from "@/hooks/useUserAuthStore";
import { useLocation } from "react-router-dom";
import { AppErrorBoundary } from "@/pages/ErrorPages";

export default function App() {
  const location = useLocation();
  const isAdminAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const isUserAuthenticated = useUserAuthStore((state) => state.isAuthenticated);
  const adminId = useAuthStore((state) => state.user?.id);
  const userId = useUserAuthStore((state) => state.user?.id);
  const chatPrincipal = `${isAdminAuthenticated ? adminId : ""}:${isUserAuthenticated ? userId : ""}`;
  const isErrorRoute = location.pathname.startsWith("/error") || location.pathname.startsWith("/errors") || location.pathname === "/network-error" || /^\/(400|401|403|404|408|429|500|502|503|504)$/.test(location.pathname);

  return (
    <AppErrorBoundary>
      <>
        <AppRoutes />
        <LoadingOverlay />
        {location.pathname !== "/" && !isErrorRoute && (isAdminAuthenticated || isUserAuthenticated) && <ChatWidget key={chatPrincipal} />}
      </>
    </AppErrorBoundary>
  );
}
