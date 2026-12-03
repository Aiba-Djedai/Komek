import { test, expect, type Page } from "@playwright/test";
import { initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

test.setTimeout(60000);

const firebase = process.env.KOMEK_E2E_FIREBASE === "true";
const admin = firebase
  ? initializeApp({ projectId: "demo-komek" }, "deletion-tests")
  : null;

async function signup(page: Page, role: "volunteer" | "organization") {
  const email = `delete-${role}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  await page.goto("/");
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
    .fill("Удаляемый аккаунт");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Пароль", { exact: true }).fill("DeleteTest2026!");
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Создать аккаунт", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Мой кабинет", exact: true }),
  ).toBeVisible();
  return email;
}

async function publish(page: Page, title: string) {
  await page.getByRole("button", { name: "Мой кабинет", exact: true }).click();
  await page
    .locator(".dashboard-heading")
    .getByRole("button", { name: "Создать событие", exact: true })
    .click();
  await page.getByLabel("Название проекта").fill(title);
  await page
    .getByLabel("Описание", { exact: true })
    .fill(
      "Тестовый проект для проверки удаления аккаунтов и связанных данных.",
    );
  await page.getByLabel("Место проведения").fill("Алматы, тестовый парк");
  await page
    .getByLabel("Дата и время начала")
    .fill(new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 16));
  await page
    .getByLabel("Дедлайн подачи заявок")
    .fill(new Date(Date.now() + 6 * 86400000).toISOString().slice(0, 16));
  await page.getByLabel("Количество участников").fill("2");
  await page
    .getByRole("button", { name: "Опубликовать событие", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function apply(page: Page, title: string) {
  await page.getByRole("textbox", { name: "Поиск проектов" }).fill(title);
  await page.getByRole("button", { name: "Подробнее", exact: true }).click();
  await page.getByRole("button", { name: "Хочу помочь", exact: true }).click();
  await page.getByLabel("Университет / место работы").fill("КазНУ");
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Отправить заявку", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function openDeletion(page: Page) {
  await page.getByRole("button", { name: "Мой кабинет", exact: true }).click();
  await page.getByRole("button", { name: "Мой профиль", exact: true }).click();
  const save = await page
    .getByRole("button", { name: "Сохранить изменения", exact: true })
    .boundingBox();
  const remove = page.getByRole("button", {
    name: "Удалить аккаунт",
    exact: true,
  });
  const box = await remove.boundingBox();
  expect(box!.y).toBeGreaterThan(save!.y);
  await expect(remove).toHaveCSS("background-color", "rgb(180, 35, 24)");
  await remove.click();
  await expect(
    page.getByRole("heading", {
      name: "Вы точно хотите удалить свой аккаунт?",
      exact: true,
    }),
  ).toBeVisible();
}

async function assertRemoved(email: string) {
  if (!admin) return;
  await expect(getAuth(admin).getUserByEmail(email)).rejects.toMatchObject({
    code: "auth/user-not-found",
  });
  expect(
    (
      await getFirestore(admin)
        .collection("profiles")
        .where("email", "==", email)
        .get()
    ).empty,
  ).toBe(true);
}

test("volunteer cancels deletion, then deletes a confirmed application and frees the seat", async ({
  browser,
}) => {
  const organization = await browser.newContext();
  const volunteer = await browser.newContext();
  const op = await organization.newPage();
  const vp = await volunteer.newPage();
  const title = `Удаление волонтёра ${Date.now()}`;
  await signup(op, "organization");
  await publish(op, title);
  const email = await signup(vp, "volunteer");
  await apply(vp, title);
  await op.reload();
  await op.getByRole("button", { name: /Заявки участников/ }).click();
  await op.getByRole("button", { name: "Принять", exact: true }).click();
  await expect(op.locator(".applicant .status.accepted")).toBeVisible();
  await vp.goto("/my-projects");
  await vp
    .getByRole("button", { name: "Подтвердить участие", exact: true })
    .click();
  await expect(
    vp.getByText("Участие подтверждено", { exact: true }),
  ).toBeVisible();
  const uid = admin ? (await getAuth(admin).getUserByEmail(email)).uid : "";
  await openDeletion(vp);
  await expect(
    vp.getByRole("button", { name: "Нет", exact: true }),
  ).toBeFocused();
  await vp.getByRole("button", { name: "Нет", exact: true }).click();
  await expect(
    vp.getByRole("button", { name: "Удалить аккаунт", exact: true }),
  ).toBeVisible();
  await vp.getByRole("button", { name: "Закрыть", exact: true }).click();
  await vp.reload();
  await expect(
    vp.getByRole("button", { name: "Мой кабинет", exact: true }),
  ).toBeVisible();
  await openDeletion(vp);
  if (firebase) {
    await vp.clock.setFixedTime(new Date(Date.now() + 600000));
    await vp.getByRole("button", { name: "Да", exact: true }).click();
    await expect(
      vp.getByText("Для удаления аккаунта подтвердите пароль.", {
        exact: true,
      }),
    ).toBeVisible();
    await vp.clock.setFixedTime(new Date());
    await vp
      .getByRole("dialog")
      .getByLabel("Пароль", { exact: true })
      .fill("WrongPassword!");
    await vp.getByRole("button", { name: "Да", exact: true }).click();
    await expect(
      vp.getByText("Неверный email или пароль.", { exact: true }),
    ).toBeVisible();
    await vp
      .getByRole("dialog")
      .getByLabel("Пароль", { exact: true })
      .fill("DeleteTest2026!");
  }
  await vp.getByRole("button", { name: "Да", exact: true }).click();
  await expect(vp.getByRole("dialog")).toHaveCount(0);
  await expect(
    vp.getByRole("button", { name: "Регистрация", exact: true }),
  ).toBeVisible();
  await vp.reload();
  await expect(
    vp.getByRole("button", { name: "Регистрация", exact: true }),
  ).toBeVisible();
  await assertRemoved(email);
  if (admin) {
    const db = getFirestore(admin);
    expect(
      (await db.collectionGroup("applicants").where("user_id", "==", uid).get())
        .empty,
    ).toBe(true);
    expect(
      (await db.collection("eventActivity").where("user_id", "==", uid).get())
        .empty,
    ).toBe(true);
    const event = (
      await db.collection("events").where("title", "==", title).get()
    ).docs[0];
    expect(event.get("occupied")).toBe(0);
    expect(event.get("application_count")).toBe(0);
  }
  await op.reload();
  await op.getByRole("button", { name: /Заявки участников/ }).click();
  await expect(op.locator(".applicant")).toHaveCount(0);
  await openDeletion(op);
  await op.getByRole("button", { name: "Да", exact: true }).click();
  await expect(op.getByRole("dialog")).toHaveCount(0);
  await organization.close();
  await volunteer.close();
});

test("organization deletion removes projects and all applications while preserving volunteer accounts", async ({
  browser,
}) => {
  const organization = await browser.newContext();
  const volunteer = await browser.newContext();
  const op = await organization.newPage();
  const vp = await volunteer.newPage();
  const title = `Удаление организации ${Date.now()}`;
  const email = await signup(op, "organization");
  await publish(op, title);
  const volunteerEmail = await signup(vp, "volunteer");
  await apply(vp, title);
  const uid = admin ? (await getAuth(admin).getUserByEmail(email)).uid : "";
  if (admin) {
    const db = getFirestore(admin);
    const event = (
      await db.collection("events").where("title", "==", title).get()
    ).docs[0];
    const batch = db.batch();
    // More than one cleanup batch exercises repeated collection queries.
    for (let i = 0; i < 105; i++) {
      batch.create(event.ref.collection("applicants").doc(`fixture-${i}`), {
        organization_id: uid,
        event_id: event.id,
        user_id: `fixture-${i}`,
        full_name: "Test applicant",
        contact: "@test",
        status: "pending",
      });
    }
    await batch.commit();
  }
  await openDeletion(op);
  await op.getByRole("button", { name: "Да", exact: true }).click();
  await expect(op.getByRole("dialog")).toHaveCount(0);
  await assertRemoved(email);
  if (admin) {
    const db = getFirestore(admin);
    expect((await db.doc(`organizations/${uid}`).get()).exists).toBe(false);
    expect(
      (await db.collection("events").where("organization_id", "==", uid).get())
        .empty,
    ).toBe(true);
    expect(
      (
        await db
          .collectionGroup("applicants")
          .where("organization_id", "==", uid)
          .get()
      ).empty,
    ).toBe(true);
    expect(
      (await getAuth(admin).getUserByEmail(volunteerEmail)).uid,
    ).toBeTruthy();
  }
  await vp.reload();
  await vp.getByRole("button", { name: "Мой кабинет", exact: true }).click();
  await expect(vp.locator(".volunteer-app")).toHaveCount(0);
  await organization.close();
  await volunteer.close();
});

test("Firebase deletion resumes after Auth request fails after Firestore cleanup", async ({
  page,
}) => {
  test.skip(!admin, "Firebase-only cleanup recovery");
  const email = await signup(page, "volunteer");
  const uid = (await getAuth(admin!).getUserByEmail(email)).uid;
  const foreignProfile = getFirestore(admin!).doc("profiles/foreign-account");
  await foreignProfile.set({ email: "other@example.test", role: "volunteer" });
  const signIn = await page.request.post(
    `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`,
    { data: { email, password: "DeleteTest2026!", returnSecureToken: true } },
  );
  const { idToken } = await signIn.json();
  const documents = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/demo-komek/databases/(default)/documents`;
  for (const profile of [uid, "foreign-account"]) {
    const denied = await page.request.delete(
      `${documents}/profiles/${profile}`,
      {
        headers: { Authorization: `Bearer ${idToken}` },
      },
    );
    expect(denied.status()).toBe(403);
  }
  await openDeletion(page);
  await page.route("**/accounts:delete*", (route) => route.abort());
  await page.getByRole("button", { name: "Да", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  expect((await getFirestore(admin!).doc(`profiles/${uid}`).get()).exists).toBe(
    false,
  );
  await page.unroute("**/accounts:delete*");
  await page.reload();
  await expect(
    page.getByText("Удаление аккаунта не завершено. Повторите удаление.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Да", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await assertRemoved(email);
  expect((await foreignProfile.get()).exists).toBe(true);
  await foreignProfile.delete();
});
