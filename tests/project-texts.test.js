import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";
import {
  originalLanguage,
  packProjectTexts,
  projectTextIn,
  projectTextInput,
  projectTexts,
} from "../shared/projectTexts.ts";
import { translateNotification } from "../shared/translate.ts";
import { defaultCatalogFilters, filterCatalog } from "../src/lib/catalog.ts";

const ru = {
  title: "Посадка деревьев",
  description: "Сажаем деревья вместе с соседями.",
  requirements: "Возьмите перчатки.",
};
const kk = {
  title: "Ағаш отырғызу",
  description: "Көршілермен бірге ағаш отырғызамыз.",
  requirements: "Қолғап алыңыз.",
};
const en = {
  title: "Tree planting",
  description: "Planting trees together with neighbours.",
  requirements: "Bring gloves.",
};

test("one language is enough and missing translations fall back to the original", () => {
  const project = packProjectTexts(
    { kk, ru: { title: " ", description: "", requirements: "" } },
    "ru",
  );
  assert.deepEqual(project, { ...kk, language: "kk", translations: {} });
  assert.deepEqual(projectTextIn(project, "en"), {
    ...kk,
    language: "kk",
    requirementsLanguage: "kk",
  });
  assert.throws(() => packProjectTexts({}, "ru"));
});

test("every language round-trips and the original stays stable", () => {
  const project = packProjectTexts({ ru, kk, en }, "kk");
  assert.equal(project.language, "kk");
  assert.deepEqual(projectTexts(project), { ru, kk, en });
  for (const [language, text] of Object.entries({ ru, kk, en }))
    assert.deepEqual(projectTextIn(project, language), {
      ...text,
      language,
      requirementsLanguage: language,
    });
  // Clearing the original promotes another filled language.
  assert.equal(packProjectTexts({ en }, "kk").language, "en");
});

test("untranslated requirements fall back to the original on their own", () => {
  const project = packProjectTexts(
    { ru, en: { ...en, requirements: "" } },
    "ru",
  );
  assert.deepEqual(projectTextIn(project, "en"), {
    ...en,
    requirements: ru.requirements,
    language: "en",
    requirementsLanguage: "ru",
  });
});

test("translations saved without requirements stay editable", () => {
  const { requirements, ...older } = en;
  const project = { ...ru, language: "ru", translations: { en: older } };
  const texts = projectTexts(project);
  assert.equal(texts.en.requirements, "");
  assert.equal(projectTextIn(project, "en").requirements, ru.requirements);
  assert.equal(packProjectTexts(texts, "ru").translations.en.title, en.title);
});

test("projects without a recorded language are recognised by their letters", () => {
  assert.equal(originalLanguage(ru), "ru");
  assert.equal(originalLanguage(kk), "kk");
  assert.equal(originalLanguage(en), "en");
  assert.deepEqual(projectTexts(ru), { ru });
});

test("invalid translations are rejected and omitted fields are preserved", () => {
  for (const body of [
    { ...ru, language: "de" },
    { ...ru, language: "ru", translations: { de: en } },
    { ...ru, language: "ru", translations: { ru } },
    { ...ru, language: "ru", translations: { en: null } },
    { ...ru, language: "ru", translations: [] },
    { ...ru, language: "ru", translations: { en: { ...en, title: "No" } } },
    { ...ru, language: "ru", translations: { en: { title: en.title } } },
    {
      ...ru,
      language: "ru",
      translations: { en: { ...en, requirements: "x".repeat(2001) } },
    },
  ])
    assert.throws(() => projectTextInput(body), JSON.stringify(body));
  const previous = { language: "ru", translations: { en } };
  const { title, description } = ru;
  assert.deepEqual(projectTextInput(ru, previous), {
    title,
    description,
    ...previous,
  });
});

test("notifications can show the translated project title", () => {
  const message = `Новая заявка на «${ru.title}». Волонтёр: Айша.`;
  assert.equal(
    translateNotification("en", message, en.title),
    "New application for “Tree planting”. Volunteer: Айша.",
  );
  assert.match(translateNotification("en", message), /Посадка деревьев/);
});

test("catalog search matches any provided language", () => {
  const event = {
    ...packProjectTexts({ ru, en }, "ru"),
    id: 1,
    category: "eco",
    city: "Алматы",
    location: "Парк",
    organization: "Команда",
    starts_at: new Date(Date.now() + 864e5).toISOString(),
    deadline: new Date(Date.now() + 432e5).toISOString(),
    capacity: 5,
    occupied: 0,
  };
  for (const search of ["посадка", "tree plant"])
    assert.equal(
      filterCatalog([event], { ...defaultCatalogFilters, search }).length,
      1,
    );
});

test("databases created before translations are upgraded in place", () => {
  const folder = mkdtempSync(join(tmpdir(), "komek-"));
  const path = join(folder, "old.sqlite");
  openDb(path).close();
  const old = new DatabaseSync(path);
  old.exec(
    "ALTER TABLE events DROP COLUMN language; ALTER TABLE events DROP COLUMN translations;",
  );
  old.close();
  const upgraded = openDb(path);
  const columns = upgraded
    .prepare("PRAGMA table_info(events)")
    .all()
    .map(({ name }) => name);
  upgraded.close();
  rmSync(folder, { recursive: true, force: true });
  assert.ok(columns.includes("language") && columns.includes("translations"));
});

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

test("the API stores, returns, updates and validates translations", async () => {
  let cookie;
  const request = async (path, method, body) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(cookie && { cookie }),
      },
      body: body && JSON.stringify(body),
    });
    cookie ??= response.headers.get("set-cookie")?.split(";")[0];
    return { status: response.status, data: await response.json() };
  };
  await request("/auth/register", "POST", {
    role: "organization",
    name: "Translations Team",
    email: "texts@example.com",
    password: "SecurePassword123!",
    consent: true,
  });
  const details = {
    category: "eco",
    city: "Алматы",
    location: "Алматы, парк",
    starts_at: new Date(Date.now() + 5 * 864e5).toISOString(),
    deadline: new Date(Date.now() + 3 * 864e5).toISOString(),
    hours: 3,
    capacity: 5,
  };
  const created = await request("/events", "POST", {
    ...details,
    ...packProjectTexts({ ru, en }, "ru"),
  });
  assert.equal(created.status, 201);
  const { id } = created.data.event;
  const listed = (await request("/events", "GET")).data.events[0];
  assert.deepEqual(projectTexts(listed), { ru, en });

  const edited = await request(`/events/${id}`, "PATCH", {
    ...details,
    ...packProjectTexts({ ru, kk }, "ru"),
  });
  assert.deepEqual(projectTexts(edited.data.event), { ru, kk });
  await request(`/events/${id}`, "PATCH", { closed: true });
  const closed = (await request(`/events/${id}`, "GET")).data.event;
  assert.equal(closed.closed, 1);
  assert.deepEqual(projectTexts(closed), { ru, kk });

  const invalid = await request(`/events/${id}`, "PATCH", {
    ...details,
    ...ru,
    language: "ru",
    translations: { en: { ...en, description: "Short" } },
  });
  assert.equal(invalid.status, 400);
});
