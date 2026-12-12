import { firebaseApp } from "./firebase-app";
import { analyticsAction, analyticsPage } from "../../shared/analytics.ts";

async function initialize() {
  // Local development and emulator tests must never reach the live property.
  if (!import.meta.env.PROD || import.meta.env.MODE !== "firebase") return null;
  const initialPage = analyticsPage(location.pathname);
  const app = await firebaseApp();
  if (!app.options.measurementId) return null;
  const sdk = await import("firebase/analytics");
  if (!(await sdk.isSupported())) return null;
  sdk.setConsent({
    analytics_storage: "granted",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  const analytics = sdk.initializeAnalytics(app, {
    config: {
      page_location: location.origin + initialPage.path,
      page_title: initialPage.title,
      page_referrer: "",
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      allow_enhanced_conversions: false,
    },
  });
  return { analytics, logEvent: sdk.logEvent };
}

let connection: ReturnType<typeof initialize> | undefined;
export function startAnalytics() {
  return (connection ??= initialize().catch(() => null));
}

let lastPathname: string | undefined;
let lastLocation = "";
export function trackPageView(pathname: string) {
  if (pathname === lastPathname) return;
  const firstPage = lastPathname === undefined;
  lastPathname = pathname;
  const page = analyticsPage(pathname);
  const params = {
    page_location: location.origin + page.path,
    page_title: page.title,
    page_referrer: lastLocation,
  };
  lastLocation = params.page_location;
  // The initial Analytics config sends the first view automatically. Only
  // subsequent React navigation needs a manual event.
  if (firstPage) {
    void startAnalytics();
    return;
  }
  void startAnalytics()
    .then((service) => {
      if (service) service.logEvent(service.analytics, "page_view", params);
    })
    .catch(() => {});
}

export function trackSuccessfulRequest(path: string, method: string) {
  const event = analyticsAction(path, method);
  if (!event) return;
  // Telemetry is best effort. Never await it in registration, login or forms.
  void startAnalytics()
    .then((service) => {
      if (service)
        service.logEvent(service.analytics, event.name, event.params);
    })
    .catch(() => {});
}
