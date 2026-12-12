// An allowlist prevents request bodies, names, contacts and project descriptions
// from accidentally becoming Analytics parameters.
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

export function analyticsAction(path: string, method: string) {
  if (method !== "POST") return null;
  if (path === "/auth/register")
    return { name: "sign_up", params: { method: "password" } };
  if (path === "/auth/login")
    return { name: "login", params: { method: "password" } };
  if (path === "/events") return { name: "project_create", params: {} };
  if (/^\/events\/[^/]+\/applications$/.test(path))
    return { name: "application_submit", params: {} };
  if (/^\/applications\/[^/]+\/confirm$/.test(path))
    return { name: "participation_confirm", params: {} };
  return null;
}
