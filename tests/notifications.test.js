import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";
const db = openDb(":memory:");
const app = createApp(db);
let server, base;
before(async () => {
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  db.close();
});
async function request(path, { method = "GET", body, cookie } = {}) {
  const r = await fetch(base + "/api" + path, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const type = r.headers.get("content-type") || "";
  return {
    status: r.status,
    data: type.includes("json") ? await r.json() : await r.text(),
    cookie: r.headers.get("set-cookie")?.split(";")[0],
  };
}
let counter = 0;
async function register(role = "volunteer") {
  const r = await request("/auth/register", {
    method: "POST",
    body: {
      role,
      name: "Test Person",
      email: `person${++counter}@example.com`,
      password: "SecurePassword123!",
      consent: true,
      university: "Test University",
      contact: "@test_contact",
    },
  });
  assert.equal(r.status, 200);
  return r;
}
const future = (days) => new Date(Date.now() + days * 86400000).toISOString();
const eventBody = () => ({
  title: "Test volunteer event",
  description: "A meaningful volunteer event for our community.",
  category: "eco",
  location: "Almaty test park",
  starts_at: future(5),
  deadline: future(3),
  hours: 3,
  capacity: 1,
  image: "/images/planting.png",
  requirements: "Bring water.",
});
async function createEvent(org, overrides = {}) {
  const r = await request("/events", {
    method: "POST",
    cookie: org.cookie,
    body: { ...eventBody(), ...overrides },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.event;
}
async function apply(vol, e, overrides = {}) {
  return request(`/events/${e.id}/applications`, {
    method: "POST",
    cookie: vol.cookie,
    body: {
      full_name: "Test Person",
      university: "Test University",
      contact: "@test_contact",
      consent: true,
      motivation: "Happy to help",
      ...overrides,
    },
  });
}

test("organizers are notified about new applications and confirmed participation", async () => {
  const o = await register("organization"),
    v = await register(),
    e = await createEvent(o);
  const a = (await apply(v, e)).data.application;
  let notices = (await request("/notifications", { cookie: o.cookie })).data
    .notifications;
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /^Новая заявка на «.+»\. Волонтёр: .+\.$/);
  assert.equal(notices[0].read_at, null);
  await request(`/applications/${a.id}/decision`, {
    method: "PATCH",
    cookie: o.cookie,
    body: { status: "accepted" },
  });
  await request(`/applications/${a.id}/confirm`, {
    method: "POST",
    cookie: v.cookie,
  });
  notices = (await request("/notifications", { cookie: o.cookie })).data
    .notifications;
  assert.equal(notices.length, 2);
  assert.ok(notices.some((n) => n.message.startsWith("Участие в «")));
  await request("/notifications/read", { method: "POST", cookie: o.cookie });
  notices = (await request("/notifications", { cookie: o.cookie })).data
    .notifications;
  assert.ok(notices.every((n) => n.read_at));
  const volunteer = (await request("/notifications", { cookie: v.cookie })).data
    .notifications;
  assert.ok(volunteer.every((n) => !n.message.startsWith("Новая заявка")));
});
