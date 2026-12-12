import { test } from "node:test";
import assert from "node:assert/strict";
import { analyticsAction, analyticsPage } from "../shared/analytics.ts";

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
