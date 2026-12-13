import { firebaseApp } from "./firebase-app";
import {
  analyticsAction,
  analyticsPage,
  analyticsRole,
  categoryParameters,
  catalogFilterEvent,
  searchEvent,
  type AnalyticsContext,
  type AnalyticsEvent,
} from "../../shared/analytics.ts";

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
  return {
    analytics,
    logEvent: sdk.logEvent,
    setUserProperties: sdk.setUserProperties,
  };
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

let currentRole: ReturnType<typeof analyticsRole> = "guest";
let roleInitialized = false;
export function setAnalyticsRole(value: unknown) {
  const role = analyticsRole(value);
  if (roleInitialized && currentRole === role) return;
  currentRole = role;
  roleInitialized = true;
  void startAnalytics()
    .then((service) => {
      if (service)
        service.setUserProperties(service.analytics, { account_role: role });
    })
    .catch(() => {});
}

function send(event: AnalyticsEvent) {
  const params = { ...event.params, account_role: currentRole };
  void startAnalytics()
    .then((service) => {
      if (service) service.logEvent(service.analytics, event.name, params);
    })
    .catch(() => {});
}

export function trackSuccessfulRequest(
  path: string,
  method: string,
  body?: unknown,
  result?: unknown,
  context?: AnalyticsContext,
) {
  if (["/auth/me", "/auth/register", "/auth/login"].includes(path)) {
    const user = (result as { user?: { role?: unknown } | null })?.user;
    setAnalyticsRole(user?.role);
  }
  if (
    (path === "/auth/logout" && method === "POST") ||
    (path === "/profile" && method === "DELETE")
  )
    setAnalyticsRole(null);
  const event = analyticsAction(path, method, body, context);
  if (!event) return;
  // Telemetry is best effort. Never await it in registration, login or forms.
  send(event);
}

export function trackFavorite(adding: boolean, category: unknown) {
  send({
    name: adding ? "favorite_add" : "favorite_remove",
    params: categoryParameters(category),
  });
}
export function trackProjectView(category: unknown) {
  send({ name: "project_view", params: categoryParameters(category) });
}
export function trackCatalogFilter(patch: Record<string, unknown>) {
  const event = catalogFilterEvent(patch);
  if (event) send(event);
}
export function trackCatalogSearch(query: string, results: number) {
  send(searchEvent(query, results));
}
