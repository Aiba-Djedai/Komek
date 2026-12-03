import { test, expect, type Page } from "@playwright/test";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

test("reception reopening respects the deadline and makes the project available to volunteers", async ({
  browser,
}) => {
  test.skip(
    process.env.KOMEK_E2E_FIREBASE !== "true",
    "Requires Firebase emulators",
  );
  test.setTimeout(60000);
  const db = getFirestore(
    initializeApp({ projectId: "demo-komek" }, "reception-tests"),
  );
  const organization = await browser.newContext();
  const volunteer = await browser.newContext();
  const op = await organization.newPage();
  const vp = await volunteer.newPage();
  const unique = Date.now();
  async function signup(page: Page, role: "volunteer" | "organization") {
    const email = `reception-${role}-${unique}@example.test`;
    await page.goto("/");
    await page
      .getByRole("button", { name: "Регистрация", exact: true })
      .click();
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
      .fill("Reception Test");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Пароль", { exact: true }).fill("ReceptionTest2026!");
    await page.getByRole("dialog").getByRole("checkbox").check();
    await page
      .getByRole("button", { name: "Создать аккаунт", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    return email;
  }
  const orgEmail = await signup(op, "organization");
  const title = `Reception ${unique}`;
  await op.evaluate(
    async (data) => {
      const path = "/src/lib/firebase.ts";
      const { firebaseRequest } = await import(path);
      await firebaseRequest("/events", "POST", data);
    },
    {
      title,
      description: "A project for testing reception reopening.",
      category: "eco",
      city: "Алматы",
      location: "Алматы, парк",
      starts_at: new Date(Date.now() + 5 * 86400000).toISOString(),
      deadline: new Date(Date.now() + 3 * 86400000).toISOString(),
      capacity: 15,
      hours: 3,
    },
  );
  const event = (
    await db.collection("events").where("title", "==", title).get()
  ).docs[0];
  await op.goto("/dashboard");
  await op.getByRole("button", { name: "Закрыть приём", exact: true }).click();
  await expect(op.locator(".manage-event .availability")).toHaveText(
    "Закрыто организатором",
  );
  await signup(vp, "volunteer");
  await vp.getByRole("textbox", { name: "Поиск проектов" }).fill(title);
  await expect(vp.locator(".event-card")).toHaveCount(0);
  await op.getByRole("button", { name: "Открыть приём", exact: true }).click();
  await expect(op.locator(".manage-event .availability")).toHaveText(
    "Приём открыт",
  );
  await vp.reload();
  await expect(
    vp.locator(".event-card").filter({ hasText: title }),
  ).toHaveCount(1);

  // Reproduce the reported project state: future event, expired deadline,
  // and a manual reopening that previously claimed success.
  await event.ref.update({
    deadline: Timestamp.fromMillis(Date.now() - 86400000),
    closed: false,
  });
  await op.reload();
  await expect(op.locator(".manage-event .availability")).toHaveText(
    "Дедлайн заявок истёк",
  );
  await vp.reload();
  await vp.getByRole("textbox", { name: "Поиск проектов" }).fill(title);
  await expect(vp.locator(".event-card")).toHaveCount(0);
  await event.ref.update({ closed: true });
  const signIn = await op.request.post(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`,
    {
      data: {
        email: orgEmail,
        password: "ReceptionTest2026!",
        returnSecureToken: true,
      },
    },
  );
  const { idToken } = await signIn.json();
  const blocked = await op.request.patch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/demo-komek/databases/(default)/documents/${event.ref.path}?updateMask.fieldPaths=closed`,
    {
      headers: { Authorization: `Bearer ${idToken}` },
      data: { fields: { closed: { booleanValue: false } } },
    },
  );
  expect(blocked.status()).toBe(403);
  await op.getByRole("button", { name: "Открыть приём", exact: true }).click();
  await expect(op.getByRole("dialog").getByRole("status")).toContainText(
    "будущий дедлайн",
  );
  await op
    .getByRole("button", { name: "Сохранить событие", exact: true })
    .click();
  await expect(op.getByRole("dialog").getByRole("alert")).toContainText(
    "будущий дедлайн",
  );
  await op
    .getByLabel("Дедлайн подачи заявок")
    .fill(new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16));
  await op
    .getByRole("button", { name: "Сохранить событие", exact: true })
    .click();
  await expect(op.getByRole("dialog")).toHaveCount(0);
  await expect(op.locator(".manage-event .availability")).toHaveText(
    "Приём открыт",
  );
  expect((await event.ref.get()).get("closed")).toBe(false);
  await vp.reload();
  await expect(
    vp.locator(".event-card").filter({ hasText: title }),
  ).toHaveCount(1);
  await vp.getByRole("textbox", { name: "Поиск проектов" }).fill(title);
  await vp.getByRole("button", { name: "Подробнее", exact: true }).click();
  await vp.getByRole("button", { name: "Хочу помочь", exact: true }).click();
  await vp.getByLabel("Университет / место работы").fill("КазНУ");
  await vp.getByRole("dialog").getByRole("checkbox").check();
  await vp
    .getByRole("button", { name: "Отправить заявку", exact: true })
    .click();
  await expect(vp.getByRole("dialog")).toHaveCount(0);
  expect((await event.ref.collection("applicants").get()).size).toBe(1);
  await op.reload();
  await op.getByRole("button", { name: /Заявки участников/ }).click();
  await op.getByRole("button", { name: "Принять", exact: true }).click();
  await expect(op.locator(".applicant .status.accepted")).toBeVisible();
  await event.ref.update({ capacity: 1, closed: true });
  await op.reload();
  await op.getByRole("button", { name: "Открыть приём", exact: true }).click();
  await op
    .getByRole("button", { name: "Сохранить событие", exact: true })
    .click();
  await expect(op.getByRole("dialog").getByRole("alert")).toContainText(
    "количество мест",
  );
  await op.getByLabel("Количество участников").fill("2");
  await op
    .getByRole("button", { name: "Сохранить событие", exact: true })
    .click();
  await expect(op.getByRole("dialog")).toHaveCount(0);
  await expect(op.locator(".manage-event .availability")).toHaveText(
    "Приём открыт",
  );
  await organization.close();
  await volunteer.close();
});
