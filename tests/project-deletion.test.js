import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";

const db = openDb(":memory:");
let server, base;
before(async () => {
  server = await new Promise((resolve) => {
    const s = createApp(db).listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => {
  server.close();
  db.close();
});

async function request(path, method = "GET", cookie, body) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}

test("only the owning organization can delete a project, including completed projects and related records", async () => {
  const register = (role, name) =>
    request("/auth/register", "POST", undefined, {
      name,
      role,
      email: `${name}@example.test`,
      password: "DeleteTest2026!",
      consent: true,
    });
  const owner = await register("organization", "Owner");
  const other = await register("organization", "Other");
  const volunteer = await register("volunteer", "Volunteer");
  const create = (cookie, title) =>
    request("/events", "POST", cookie, {
      title,
      description: "A community project for testing deletion.",
      category: "eco",
      city: "Алматы",
      location: "Алматы, парк",
      starts_at: new Date(Date.now() + 5 * 86400000).toISOString(),
      deadline: new Date(Date.now() + 3 * 86400000).toISOString(),
      hours: 3,
      capacity: 5,
    });
  const event = (await create(owner.cookie, "Deleted project")).data.event;
  const retained = (await create(owner.cookie, "Retained project")).data.event;
  const application = (
    await request(
      `/events/${event.id}/applications`,
      "POST",
      volunteer.cookie,
      {
        full_name: "Volunteer",
        university: "University",
        contact: "@volunteer",
        consent: true,
      },
    )
  ).data.application;
  await request(
    `/applications/${application.id}/decision`,
    "PATCH",
    owner.cookie,
    { status: "accepted" },
  );
  assert.ok(
    db
      .prepare("SELECT count(*) n FROM notifications WHERE application_id=?")
      .get(application.id).n > 0,
  );
  for (const [cookie, expected] of [
    [undefined, 401],
    [volunteer.cookie, 403],
    [other.cookie, 403],
  ]) {
    assert.equal(
      (await request(`/events/${event.id}`, "DELETE", cookie)).status,
      expected,
    );
    assert.equal((await request(`/events/${event.id}`)).status, 200);
  }
  // The UI must also permit removing events that have already finished.
  db.prepare("UPDATE events SET starts_at=? WHERE id=?").run(
    "2020-01-01T00:00:00.000Z",
    event.id,
  );
  assert.equal(
    (await request(`/events/${event.id}`, "DELETE", owner.cookie)).status,
    200,
  );
  assert.equal((await request(`/events/${event.id}`)).status, 404);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM applications WHERE event_id=?")
      .get(event.id).n,
    0,
  );
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM notifications WHERE application_id=?")
      .get(application.id).n,
    0,
  );
  assert.equal((await request(`/events/${retained.id}`)).status, 200);
  assert.equal(
    (await request("/auth/me", "GET", volunteer.cookie)).data.user.id,
    volunteer.data.user.id,
  );
});
