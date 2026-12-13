import { test } from "node:test";
import assert from "node:assert/strict";
import {
  analyticsAction,
  analyticsPage,
  analyticsRole,
  categoryParameters,
  catalogFilterEvent,
  searchEvent,
} from "../shared/analytics.ts";

test("analytics only maps successful mutation routes and uses fixed, non-personal parameters", () => {
  const cases = [
    ["/auth/register", "sign_up", { method: "password" }],
    ["/auth/login", "login", { method: "password" }],
    ["/events", "project_create", {}],
    ["/events/private-project-id/applications", "application_submit", {}],
    [
      "/applications/private-application-id/confirm",
      "participation_confirm",
      {},
    ],
  ];
  for (const [path, name, params] of cases) {
    assert.deepEqual(analyticsAction(path, "POST"), { name, params });
    for (const method of ["GET", "PATCH", "DELETE"])
      assert.equal(analyticsAction(path, method), null);
  }
  for (const path of [
    "/profile",
    "/auth/logout",
    "/notifications/read",
    "/events/1",
    "/events/1/applications/other",
    "/unknown",
  ])
    assert.equal(analyticsAction(path, "POST"), null);
});

test("roles and categories are allowlisted and decisions exclude form contents", () => {
  assert.equal(analyticsRole("organization"), "organization");
  assert.equal(analyticsRole("volunteer"), "volunteer");
  for (const invalid of [null, undefined, "admin", "secret@example.test", {}])
    assert.equal(analyticsRole(invalid), "guest");
  const secret = {
    category: "eco",
    email: "secret@example.test",
    full_name: "Secret",
    password: "Private",
    motivation: "Private text",
  };
  assert.deepEqual(analyticsAction("/events", "POST", secret), {
    name: "project_create",
    params: { project_category: "eco" },
  });
  for (const [status, name] of [
    ["accepted", "application_accept"],
    ["declined", "application_decline"],
  ])
    assert.deepEqual(
      analyticsAction(
        "/applications/private-id/decision",
        "PATCH",
        { ...secret, status },
        { category: "education" },
      ),
      { name, params: { project_category: "education" } },
    );
  assert.equal(
    analyticsAction("/applications/private-id/decision", "PATCH", {
      status: "confirmed",
    }),
    null,
  );
  assert.deepEqual(categoryParameters("secret@example.test"), {});
});

test("search and filters send aggregate values, never search text or arbitrary locations", () => {
  assert.deepEqual(searchEvent("secret@example.test", 3), {
    name: "catalog_search",
    params: { query_length: 19, results_count: 3 },
  });
  assert.equal(
    searchEvent("x".repeat(1000), Infinity).params.query_length,
    200,
  );
  assert.equal(searchEvent("a", -2).params.results_count, 0);
  assert.deepEqual(catalogFilterEvent({ city: "Secret address" }), {
    name: "catalog_filter",
    params: { filter_type: "city", has_city: 1 },
  });
  assert.deepEqual(
    catalogFilterEvent({ categories: ["eco", "eco", "secret@example.test"] }),
    {
      name: "catalog_filter",
      params: {
        filter_type: "category",
        category_count: 1,
        project_category: "eco",
      },
    },
  );
  assert.equal(catalogFilterEvent({ search: "secret@example.test" }), null);
  assert.equal(catalogFilterEvent({ period: "secret@example.test" }), null);
});

test("page metadata excludes query strings, unknown paths and project identifiers", () => {
  assert.deepEqual(analyticsPage("/dashboard"), {
    path: "/dashboard",
    title: "Dashboard",
  });
  assert.deepEqual(analyticsPage("/events/private-id"), {
    path: "/events/project",
    title: "Project details",
  });
  for (const path of [
    "/someone@example.test",
    "/projects?email=private@example.test",
    "/__proto__",
  ])
    assert.deepEqual(analyticsPage(path), {
      path: "/not-found",
      title: "Page not found",
    });
});
