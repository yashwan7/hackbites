import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";

// Lazy-load each console so Tailwind v4 (REsq-mesh), TRIARCH Command, and Legacy
// Hospital Kiosk styles remain cleanly isolated at runtime.
const ResqApp = lazy(() => import("./resq/ResqApp.jsx"));
const CommandApp = lazy(() => import("./command/App.jsx"));
const Legacy = lazy(() => import("./App.jsx"));

const params = new URLSearchParams(location.search);
const legacy = location.pathname === "/kiosk" || params.get("classic") === "1" || params.get("tools") === "1";
const triarch = params.get("console") === "triarch";

const ActiveConsole = legacy ? Legacy : triarch ? CommandApp : ResqApp;

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Suspense fallback={null}>
      <ActiveConsole />
    </Suspense>
  </StrictMode>,
);
