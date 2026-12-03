import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";

import "bootstrap/dist/css/bootstrap.min.css";
import "bootstrap-icons/font/bootstrap-icons.css";
import "@/styles/legacy-base.css";
import "@/styles/app.css";
import "@/styles/landing.css";
import "@/styles/workflow.css";
import "@/styles/error-pages.css";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/savegeo-sw.js", { scope: "/" }).catch(() => undefined);
  });
}

window.addEventListener("savegeo:logout", () => {
  void queryClient.cancelQueries();
  queryClient.clear();
});
window.addEventListener("savegeo:app-auth-expired", () => {
  void queryClient.cancelQueries();
  queryClient.clear();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
