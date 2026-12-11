import { createRoot } from "react-dom/client";
import "@fontsource/open-sauce-one/400.css";
import "@fontsource/open-sauce-one/500.css";
import "@fontsource/open-sauce-one/600.css";
import "@fontsource/open-sauce-one/700.css";
import "@fontsource/roboto/latin-500.css";
import "@fontsource/roboto/latin-600.css";
import "@fontsource/roboto/latin-700.css";
import App from "./App";
import { CookieConsentBanner } from "./components/CookieConsentBanner";
import { PublicMaintenanceNotice } from "./components/PublicMaintenanceNotice";
import { SupportWidget } from "./components/SupportWidget";
import { MochiErrorBoundary } from "./components/MochiErrorBoundary";
import { registerServiceWorker } from "./lib/sw-register";
import "./index.css";

if (typeof window !== "undefined" && typeof Image !== "undefined") {
  const preloadMochi = new Image();
  preloadMochi.src = `${import.meta.env?.BASE_URL ?? "/"}hoot-body.png`;
}

createRoot(document.getElementById("root")!).render(
  <>
    <PublicMaintenanceNotice />
    <SupportWidget />
    <MochiErrorBoundary scope="root">
      <App />
    </MochiErrorBoundary>
    <CookieConsentBanner />
  </>
);

registerServiceWorker();
