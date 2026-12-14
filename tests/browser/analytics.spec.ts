import { test, expect, type Page } from "@playwright/test";

test.skip(
  process.env.KOMEK_E2E_ANALYTICS !== "true",
  "Requires the Firebase production build",
);
const config = {
  apiKey: "test-key",
  projectId: "demo-komek",
  appId: "1:123456789:web:analytics-test",
  measurementId: "G-TESTKOMEK",
};
// Replace only the backend chunk. The application and production Analytics SDK
// run normally, without creating real accounts or sending test data to Google.
const backend = `
let user = null, events = [], applications = [];
export async function firebaseRequest(path, method, body = {}) {
 if (path === '/auth/me') return {user};
 if (path === '/auth/register') { user = {...body, id:body.role, bio:'', contact:'@secret_contact', university:'Secret University'}; return {user}; }
 if (path === '/auth/login') { if(body.password === 'WrongPassword!') throw Error('Неверный email или пароль.'); user={id:'organization',role:'organization',name:'Secret Name',email:body.email,contact:'',university:'',bio:''}; return {user}; }
 if (path === '/auth/logout') {user = null; return {ok:true};}
 if (path === '/events' && method === 'GET') return {events};
 if (path === '/events' && method === 'POST') { events.push({...body,id:'event1',organization_id:'organization',organization:'Secret Organization',closed:0,occupied:0,application_count:0}); return {ok:true}; }
 if (path === '/events/event1/applications') { applications = [{...body,...events[0],id:'application1',event_id:'event1',user_id:'volunteer',full_name:body.full_name,status:'accepted',created_at:new Date().toISOString(),decision_at:new Date().toISOString()}]; return {ok:true}; }
 if (path === '/applications/application1/confirm') {applications[0].status='confirmed';return {ok:true};}
 if (path === '/dashboard') return {applications};
 if (path === '/notifications') return {notifications:[]};
 throw Error('Unexpected fixture request: '+path);
}
`;

async function setup(
  page: Page,
  blocked = false,
  measurement = true,
  fixture = backend,
) {
  await page.route("**/__/firebase/init.json", (route) =>
    route.fulfill({
      json: {
        ...config,
        measurementId: measurement ? config.measurementId : undefined,
      },
    }),
  );
  await page.route(/\/assets\/firebase-[^/]+\.js$/, (route) =>
    route.fulfill({ contentType: "text/javascript", body: fixture }),
  );
  await page.route("https://firebase.googleapis.com/**", (route) =>
    blocked ? route.abort() : route.fulfill({ json: config }),
  );
  await page.route(
    "https://firebaseinstallations.googleapis.com/**",
    (route) =>
      blocked
        ? route.abort()
        : route.fulfill({
            json: {
              fid: "c" + "a".repeat(21),
              refreshToken: "test",
              authToken: { token: "test", expiresIn: "604800s" },
            },
          }),
  );
  await page.route("https://www.googletagmanager.com/**", (route) =>
    blocked
      ? route.abort()
      : route.fulfill({
          contentType: "text/javascript",
          body: "/* Analytics transport fixture: inspect the SDK dataLayer instead. */",
        }),
  );
  await page.route(/https:\/\/[^/]*google-analytics\.com\//, (route) =>
    route.abort(),
  );
}
async function commands(page: Page) {
  return page.evaluate(() =>
    ((window as any).dataLayer || []).map((entry: any) => Array.from(entry)),
  );
}
async function eventNames(page: Page) {
  return (await commands(page))
    .filter((entry: any[]) => entry[0] === "event" && entry[1] !== "page_view")
    .map((entry: any[]) => entry[1]);
}
async function signup(page: Page, role: "organization" | "volunteer") {
  await page.getByRole("button", { name: "Регистрация", exact: true }).click();
  await page
    .locator(".role-switch")
    .getByRole("button", {
      name: role === "organization" ? "Организация" : "Я волонтёр",
      exact: true,
    })
    .click();
  await page
    .getByLabel(
      role === "organization" ? "Название организации" : "Имя и фамилия",
      { exact: true },
    )
    .fill("Secret Name");
  await page.getByLabel("Email", { exact: true }).fill("private@example.test");
  await page.getByLabel("Пароль", { exact: true }).fill("PrivatePassword2026!");
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Создать аккаунт", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
async function logout(page: Page) {
  await page.getByRole("button", { name: "Мой кабинет", exact: true }).click();
  await page
    .getByRole("button", { name: "Выйти из аккаунта", exact: true })
    .first()
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Да", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("production Analytics logs only successful actions and no form values", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/");
  await expect
    .poll(
      async () =>
        (await commands(page)).filter(
          (entry: any[]) => entry[0] === "config" && !entry[2]?.user_properties,
        ).length,
    )
    .toBe(1);
  const consent = (await commands(page)).find(
    (entry: any[]) => entry[0] === "consent",
  );
  expect(consent[2]).toMatchObject({
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  await page
    .getByRole("button", { name: "Войти", exact: true })
    .first()
    .click();
  await page.getByLabel("Email", { exact: true }).fill("private@example.test");
  await page.getByLabel("Пароль", { exact: true }).fill("WrongPassword!");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Войти в аккаунт", exact: true })
    .click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await eventNames(page)).not.toContain("login");
  await page.getByLabel("Пароль", { exact: true }).fill("PrivatePassword2026!");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Войти в аккаунт", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => eventNames(page)).toEqual(["login"]);
  await logout(page);
  await signup(page, "organization");
  await page.getByRole("button", { name: "Мой кабинет", exact: true }).click();
  await page
    .locator(".dashboard-heading")
    .getByRole("button", { name: "Создать событие", exact: true })
    .click();
  await page.getByLabel("Название проекта").fill("Secret project title");
  await page
    .getByLabel("Описание", { exact: true })
    .fill("Secret description that must never be sent to Analytics.");
  await page.getByLabel("Место проведения").fill("Алматы, secret address");
  await page
    .getByLabel("Дата и время начала")
    .fill(new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 16));
  await page
    .getByLabel("Дедлайн подачи заявок")
    .fill(new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16));
  await page
    .getByRole("button", { name: "Опубликовать событие", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await logout(page);
  await signup(page, "volunteer");
  await page.getByRole("button", { name: "Подробнее", exact: true }).click();
  await page.getByRole("button", { name: "Хочу помочь", exact: true }).click();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Отправить заявку", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Основная навигация" })
    .getByRole("button", { name: "Мои проекты", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Подтвердить участие", exact: true })
    .click();
  await expect
    .poll(() => eventNames(page))
    .toEqual([
      "login",
      "sign_up",
      "project_create",
      "sign_up",
      "project_view",
      "application_submit",
      "participation_confirm",
    ]);
  const events = (await commands(page)).filter(
    (entry: any[]) => entry[0] === "event" && entry[1] !== "page_view",
  );
  expect(JSON.stringify(events)).not.toMatch(
    /Secret|private@|Password|secret_contact|event1|application1/,
  );
  expect(
    events.every((entry: any[]) =>
      Object.keys(entry[2]).every((key) =>
        ["method", "send_to", "account_role", "project_category"].includes(key),
      ),
    ),
  ).toBe(true);
  expect(
    events.find((entry: any[]) => entry[1] === "project_create")[2],
  ).toMatchObject({ project_category: "eco", account_role: "organization" });
  expect(
    events.find((entry: any[]) => entry[1] === "application_submit")[2],
  ).toMatchObject({ project_category: "eco", account_role: "volunteer" });
  expect(
    events.find((entry: any[]) => entry[1] === "participation_confirm")[2],
  ).toMatchObject({ project_category: "eco", account_role: "volunteer" });
  const roleUpdates = (await commands(page)).filter(
    (entry: any[]) => entry[0] === "config" && entry[2]?.user_properties,
  );
  expect(
    roleUpdates.some(
      (entry: any[]) => entry[2].user_properties.account_role === "guest",
    ),
  ).toBe(true);
  expect(roleUpdates.at(-1)[2].user_properties.account_role).toBe("volunteer");
});

function sampleProject() {
  return {
    id: "event1",
    organization_id: "organization",
    organization: "Secret Organization",
    title: "Secret project title",
    description: "Secret description for isolated analytics tests.",
    category: "eco",
    city: "Алматы",
    location: "Алматы, secret address",
    image: "/images/planting.png",
    starts_at: new Date(Date.now() + 5 * 86400000).toISOString(),
    deadline: new Date(Date.now() + 3 * 86400000).toISOString(),
    hours: 3,
    capacity: 15,
    occupied: 0,
    application_count: 0,
    closed: 0,
  };
}

test("search, filters, favorites and project category never expose text or identifiers", async ({
  page,
}) => {
  await setup(
    page,
    false,
    true,
    backend.replace(
      "events = []",
      "events = " + JSON.stringify([sampleProject()]),
    ),
  );
  await page.goto("/");
  await expect(page.locator(".event-card")).toHaveCount(1);
  await page
    .getByRole("textbox", { name: "Поиск проектов" })
    .fill("secret@example.test");
  await expect.poll(() => eventNames(page)).toContain("catalog_search");
  await page
    .getByRole("button", { name: "Очистить поиск", exact: true })
    .click();
  await page
    .locator(".catalog-directions")
    .getByLabel("Экология", { exact: true })
    .check();
  await page.getByRole("button", { name: "В избранное", exact: true }).click();
  await page
    .getByRole("button", { name: "Убрать из избранного", exact: true })
    .click();
  await page.getByRole("button", { name: "Подробнее", exact: true }).click();
  await expect.poll(() => eventNames(page)).toContain("project_view");
  await page.goBack();
  await page.locator(".saved-toggle").click();
  await page
    .getByRole("button", { name: "Сбросить фильтры", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await eventNames(page)).filter(
          (name: string) => name === "catalog_filter",
        ).length,
    )
    .toBe(3);
  const events = (await commands(page)).filter(
    (entry: any[]) => entry[0] === "event" && entry[1] !== "page_view",
  );
  const search = events.find(
    (entry: any[]) => entry[1] === "catalog_search",
  )[2];
  expect(search).toMatchObject({
    query_length: 19,
    results_count: 0,
    account_role: "guest",
  });
  expect(
    events
      .filter((entry: any[]) =>
        ["favorite_add", "favorite_remove", "project_view"].includes(entry[1]),
      )
      .every((entry: any[]) => entry[2].project_category === "eco"),
  ).toBe(true);
  expect(JSON.stringify(events)).not.toMatch(
    /Secret|secret@|event1|secret address/,
  );
});

test("organizer decisions include the category only after successful updates", async ({
  page,
}) => {
  const project = sampleProject();
  const applications = ["application1", "application2"].map((id) => ({
    ...project,
    id,
    event_id: project.id,
    user_id: "private-volunteer-id",
    full_name: "Secret Name",
    university: "Private University",
    contact: "private@example.test",
    motivation: "Secret motivation",
    status: "pending",
    created_at: new Date().toISOString(),
  }));
  const fixture = backend
    .replace("events = []", "events = " + JSON.stringify([project]))
    .replace(
      "applications = []",
      "applications = " + JSON.stringify(applications),
    )
    .replace(
      " if (path === '/dashboard')",
      " if(method === 'PATCH' && path.endsWith('/decision')) {applications.find(a=>path.includes(a.id)).status=body.status;return {ok:true};}\n if (path === '/dashboard')",
    );
  await setup(page, false, true, fixture);
  await page.goto("/");
  await signup(page, "organization");
  await page.getByRole("button", { name: "Мой кабинет", exact: true }).click();
  await page.getByRole("button", { name: /Заявки участников/ }).click();
  await page
    .getByRole("button", { name: "Принять", exact: true })
    .first()
    .click();
  await expect.poll(() => eventNames(page)).toContain("application_accept");
  await page.getByRole("button", { name: "Отказать", exact: true }).click();
  await expect.poll(() => eventNames(page)).toContain("application_decline");
  const decisions = (await commands(page)).filter(
    (entry: any[]) =>
      entry[0] === "event" &&
      ["application_accept", "application_decline"].includes(entry[1]),
  );
  expect(decisions).toHaveLength(2);
  expect(
    decisions.every(
      (entry: any[]) =>
        entry[2].account_role === "organization" &&
        entry[2].project_category === "eco",
    ),
  ).toBe(true);
  expect(JSON.stringify(decisions)).not.toMatch(
    /Secret|private|application1|application2|event1/,
  );
});

test("page views follow SPA navigation and back without exposing URL parameters", async ({
  page,
}) => {
  await setup(page);
  await page.goto(
    "/events/private-project-id?email=private@example.test#secret",
  );
  const configs = async () =>
    (await commands(page)).filter(
      (entry: any[]) => entry[0] === "config" && !entry[2]?.user_properties,
    );
  const views = async () =>
    (await commands(page)).filter(
      (entry: any[]) => entry[0] === "event" && entry[1] === "page_view",
    );
  await expect.poll(async () => (await configs()).length).toBe(1);
  const initial = (await configs())[0][2];
  expect(initial.send_page_view).not.toBe(false);
  expect(new URL(initial.page_location).pathname).toBe("/events/project");
  expect(await views()).toHaveLength(0);
  await page
    .getByRole("navigation", { name: "Основная навигация" })
    .getByRole("button", { name: "Как это работает", exact: true })
    .click();
  await expect.poll(async () => (await views()).length).toBe(1);
  await page.goBack();
  await expect.poll(async () => (await views()).length).toBe(2);
  const recorded = await views();
  expect(
    recorded.map((entry: any[]) => new URL(entry[2].page_location).pathname),
  ).toEqual(["/about", "/events/project"]);
  expect(JSON.stringify([recorded, initial])).not.toMatch(
    /private|secret|email=/,
  );
});

for (const mode of ["blocked", "missing measurement"] as const) {
  test(`registration and navigation work with Analytics ${mode}`, async ({
    page,
  }) => {
    await setup(page, mode === "blocked", mode !== "missing measurement");
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/");
    await signup(page, "organization");
    await page
      .getByRole("button", { name: "Мой кабинет", exact: true })
      .click();
    await expect(page.locator(".dashboard-heading")).toBeVisible();
    expect(errors).toEqual([]);
    if (mode === "missing measurement")
      expect(await commands(page)).toEqual([]);
  });
}
