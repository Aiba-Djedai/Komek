// An allowlist prevents request bodies, names, contacts and project descriptions
// from accidentally becoming Analytics parameters.
import { categoryDefinitions } from "./catalog.ts";

export type AnalyticsEvent = {
  name: string;
  params: Record<string, string | number>;
};
export type AnalyticsContext = { category?: unknown };
export function analyticsRole(value: unknown) {
  return value === "volunteer" || value === "organization" ? value : "guest";
}
export function categoryParameters(value: unknown): Record<string, string> {
  return categoryDefinitions.some((category) => category.id === value)
    ? { project_category: String(value) }
    : {};
}

export function analyticsPage(pathname: string) {
  const pages: Record<string, string> = {
    "/": "Home",
    "/projects": "Projects",
    "/organizations": "Organizations",
    "/about": "About",
    "/dashboard": "Dashboard",
    "/my-projects": "My projects",
  };
  if (Object.hasOwn(pages, pathname))
    return { path: pathname, title: pages[pathname] };
  if (/^\/events\/[^/]+$/.test(pathname))
    return { path: "/events/project", title: "Project details" };
  return { path: "/not-found", title: "Page not found" };
}

export function analyticsAction(
  path: string,
  method: string,
  input?: unknown,
  context: AnalyticsContext = {},
): AnalyticsEvent | null {
  const body =
    input && typeof input === "object"
      ? (input as Record<string, unknown>)
      : {};
  const category = categoryParameters(context.category);
  if (method === "PATCH" && /^\/applications\/[^/]+\/decision$/.test(path)) {
    if (body.status === "accepted")
      return { name: "application_accept", params: category };
    if (body.status === "declined")
      return { name: "application_decline", params: category };
    return null;
  }
  if (method !== "POST") return null;
  if (path === "/auth/register")
    return { name: "sign_up", params: { method: "password" } };
  if (path === "/auth/login")
    return { name: "login", params: { method: "password" } };
  if (path === "/events")
    return {
      name: "project_create",
      params: categoryParameters(body.category),
    };
  if (/^\/events\/[^/]+\/applications$/.test(path))
    return { name: "application_submit", params: category };
  if (/^\/applications\/[^/]+\/confirm$/.test(path))
    return { name: "participation_confirm", params: category };
  return null;
}

export function catalogFilterEvent(
  patch: Record<string, unknown>,
): AnalyticsEvent | null {
  if (Array.isArray(patch.categories)) {
    const categories = [...new Set(patch.categories)].filter(
      (id) => Object.keys(categoryParameters(id)).length,
    );
    return {
      name: "catalog_filter",
      params: {
        filter_type: "category",
        category_count: categories.length,
        ...(categories.length === 1 ? categoryParameters(categories[0]) : {}),
      },
    };
  }
  if (["active", "future", "past"].includes(String(patch.period)))
    return {
      name: "catalog_filter",
      params: { filter_type: "period", period: String(patch.period) },
    };
  if (typeof patch.city === "string")
    return {
      name: "catalog_filter",
      params: { filter_type: "city", has_city: Number(Boolean(patch.city)) },
    };
  if (typeof patch.nearest === "boolean")
    return {
      name: "catalog_filter",
      params: { filter_type: "sort", nearest_first: Number(patch.nearest) },
    };
  if (typeof patch.favorites === "boolean")
    return {
      name: "catalog_filter",
      params: {
        filter_type: "favorites",
        favorites_only: Number(patch.favorites),
      },
    };
  if (patch.reset === true)
    return { name: "catalog_filter", params: { filter_type: "reset" } };
  return null;
}

export function searchEvent(query: string, results: number): AnalyticsEvent {
  return {
    name: "catalog_search",
    params: {
      query_length: Math.min(query.trim().length, 200),
      results_count: Math.max(
        0,
        Math.min(10000, Math.floor(Number.isFinite(results) ? results : 0)),
      ),
    },
  };
}
