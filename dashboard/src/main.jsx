import { lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

// Lazy-load each console so Tailwind v4 (REsq-mesh), TRIARCH Command, and Legacy
// Hospital Kiosk styles remain cleanly isolated at runtime.
const ResqApp = lazy(() => import("./resq/ResqApp.jsx"));
const CommandApp = lazy(() => import("./command/App.jsx"));
const Legacy = lazy(() => import("./App.jsx"));

const COMMAND_HASHES = new Set([
  "#city",
  "#response",
  "#radar",
  "#patients",
  "#triage",
  "#golden",
  "#blood",
  "#pharmacy",
  "#air",
  "#link",
  "#carbon",
  "#trust",
  "#reports",
  "#copilot",
]);

function resolveConsole() {
  const params = new URLSearchParams(location.search);
  if (location.pathname === "/kiosk" || params.get("classic") === "1" || params.get("tools") === "1") {
    return "legacy";
  }
  if (params.get("console") === "resq") {
    return "resq";
  }
  if (params.get("console") === "triarch" || COMMAND_HASHES.has(location.hash)) {
    return "triarch";
  }
  return "resq";
}

function Root() {
  const [target, setTarget] = useState(resolveConsole);

  useEffect(() => {
    const sync = () => setTarget(resolveConsole());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const ActiveConsole = target === "legacy" ? Legacy : target === "triarch" ? CommandApp : ResqApp;

  return (
    <Suspense fallback={null}>
      <ActiveConsole />
    </Suspense>
  );
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
