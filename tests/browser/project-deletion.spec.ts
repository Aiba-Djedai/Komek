import { test, expect, type Page } from "@playwright/test";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

const firebase = process.env.KOMEK_E2E_FIREBASE === "true";
const admin = firebase
  ? initializeApp({ projectId: "demo-komek" }, "project-deletion")
  : null;
const db = admin ? getFirestore(admin) : null;
test.setTimeout(60000);

async function api(page: Page, path: string, method = "GET", body?: unknown) {
  return page.evaluate(
    async ({ firebase, path, method, body }) => {
      try {
        if (firebase) {
          const modulePath = "/src/lib/firebase.ts";
          const { firebaseRequest } = await import(modulePath);
          return { value: await firebaseRequest(path, method, body) };
        }
        const response = await fetch("/api" + path, {
          method,
          headers: { "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        });
        const value = await response.json();
        return response.ok ? { value } : { error: value.error };
      } catch (error) {
        return { error: (error as Error).message };
      }
    },
    { firebase, path, method, body },
  );
}
async function signup(page: Page, role: "organization" | "volunteer") {
  await page.goto("/");
  const result = await api(page, "/auth/register", "POST", {
    role,
    name: "Project deletion test",
    password: "DeleteTest2026!",
    email: `project-delete-${role}-${Date.now()}-${Math.random()}@example.test`,
    consent: true,
  });
  expect(result.error).toBeUndefined();
  return result.value.user;
}
async function publish(page: Page, title: string) {
  expect(
    (
      await api(page, "/events", "POST", {
        title,
        description: "A project for testing removal and related applications.",
        category: "eco",
        city: "Алматы",
        location: "Алматы, парк",
        starts_at: new Date(Date.now() + 5 * 86400000).toISOString(),
        deadline: new Date(Date.now() + 3 * 86400000).toISOString(),
        capacity: 15,
        hours: 3,
      })
    ).error,
  ).toBeUndefined();
  return (await api(page, "/events")).value.events.find(
    (event: { title: string }) => event.title === title,
  );
}
async function directWrite(page: Page, path: string, value?: object) {
  return page.evaluate(
    async ({ path, value }) => {
      // Reuse Vite's exact SDK module URL so its Firestore instance and class
      // checks match the module already initialized by the application.
      const modulePath = performance
        .getEntriesByType("resource")
        .find((entry) =>
          entry.name.includes("/firebase_firestore_lite.js?v="),
        )!.name;
      const { getFirestore, doc, deleteDoc, updateDoc } = await import(
        modulePath
      );
      try {
        const ref = doc(getFirestore(), path);
        if (value) await updateDoc(ref, value);
        else await deleteDoc(ref);
        return "allowed";
      } catch (error) {
        return (error as { code: string }).code;
      }
    },
    { path, value },
  );
}

test("project deletion confirms cancellation, enforces ownership and removes related data", async ({
  browser,
}) => {
  const owner = await browser.newPage();
  const volunteer = await browser.newPage();
  const stranger = await browser.newPage();
  const org = await signup(owner, "organization");
  const vol = await signup(volunteer, "volunteer");
  await signup(stranger, "organization");
  const title = `Удаляемый проект ${Date.now()}`;
  const event = await publish(owner, title);
  const retained = await publish(owner, `Сохранённый проект ${Date.now()}`);
  const foreign = await publish(stranger, `Чужой проект ${Date.now()}`);
  expect(
    (
      await api(volunteer, `/events/${event.id}/applications`, "POST", {
        full_name: "Volunteer",
        university: "University",
        contact: "@volunteer",
        consent: true,
      })
    ).error,
  ).toBeUndefined();
  const application = (
    await api(volunteer, "/dashboard")
  ).value.applications.find(
    (a: { event_id: number | string }) => a.event_id === event.id,
  );
  expect(
    (
      await api(owner, `/applications/${application.id}/decision`, "PATCH", {
        status: "accepted",
      })
    ).error,
  ).toBeUndefined();
  expect(
    (await api(volunteer, `/applications/${application.id}/confirm`, "POST"))
      .error,
  ).toBeUndefined();
  expect(
    (await api(volunteer, "/notifications")).value.notifications.length,
  ).toBeGreaterThan(0);
  expect(
    (await api(stranger, `/events/${event.id}`, "DELETE")).error,
  ).toBeTruthy();
  expect(
    (await api(volunteer, `/events/${event.id}`, "DELETE")).error,
  ).toBeTruthy();
  if (db) {
    for (const page of [stranger, volunteer]) {
      for (const path of [
        `events/${event.id}`,
        `events/${event.id}/applicants/${vol.id}`,
        `eventActivity/${event.id}`,
      ])
        expect(await directWrite(page, path)).toBe("permission-denied");
      expect(
        await directWrite(page, `events/${event.id}`, {
          deleting: true,
          closed: true,
        }),
      ).toBe("permission-denied");
    }
    // A lock must not be usable to smuggle edits or alter ownership.
    expect(
      await directWrite(owner, `events/${event.id}`, {
        deleting: true,
        closed: true,
        title: "Changed title",
      }),
    ).toBe("permission-denied");
    expect(
      await directWrite(owner, `events/${event.id}`, {
        organization_id: vol.id,
      }),
    ).toBe("permission-denied");
    // Finished projects must remain deletable.
    await db
      .doc(`events/${event.id}`)
      .update({ starts_at: Timestamp.fromMillis(Date.now() - 86400000) });
  }
  await owner.goto("/dashboard");
  const row = owner.locator(".manage-event").filter({ hasText: title });
  const remove = row.getByRole("button", {
    name: "Удалить проект",
    exact: true,
  });
  await expect(remove).toHaveCSS("background-color", "rgb(180, 35, 24)");
  const applications = await row
    .getByRole("button", { name: "Заявки", exact: true })
    .boundingBox();
  const removeBox = await remove.boundingBox();
  expect(Math.abs(applications!.y - removeBox!.y)).toBeLessThan(2);
  await remove.click();
  const modal = owner.getByRole("dialog", {
    name: "Вы точно хотите удалить свой проект",
    exact: true,
  });
  await expect(modal).toBeVisible();
  await modal.getByRole("button", { name: "Нет", exact: true }).click();
  await expect(modal).toHaveCount(0);
  await owner.reload();
  await expect(row).toHaveCount(1);
  await remove.click();
  await owner.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await owner.setViewportSize({ width: 390, height: 844 });
  await row.screenshot({
    path: test.info().outputPath("project-delete-button-mobile.png"),
  });
  expect(
    await owner.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await remove.click();
  await modal.screenshot({
    path: test.info().outputPath("project-delete-confirmation.png"),
  });
  await modal.getByRole("button", { name: "Да", exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await owner.reload();
  await expect(row).toHaveCount(0);
  const remaining = (await api(owner, "/events")).value.events;
  expect(
    remaining.some((e: { id: number | string }) => e.id === retained.id),
  ).toBe(true);
  expect(
    remaining.some((e: { id: number | string }) => e.id === foreign.id),
  ).toBe(true);
  expect((await api(volunteer, "/dashboard")).value.applications).toHaveLength(
    0,
  );
  expect(
    (await api(volunteer, "/notifications")).value.notifications,
  ).toHaveLength(0);
  if (db) {
    expect((await db.doc(`events/${event.id}`).get()).exists).toBe(false);
    expect(
      (await db.collection(`events/${event.id}/applicants`).get()).empty,
    ).toBe(true);
    expect((await db.doc(`eventActivity/${event.id}`).get()).exists).toBe(
      false,
    );
    expect((await db.doc(`profiles/${vol.id}`).get()).exists).toBe(true);
    expect((await db.doc(`profiles/${org.id}`).get()).exists).toBe(true);
  }
  // Keep the shared emulator catalog clean for subsequent journey tests.
  await api(owner, "/profile", "DELETE");
  await api(volunteer, "/profile", "DELETE");
  await api(stranger, "/profile", "DELETE");
  await owner.close();
  await volunteer.close();
  await stranger.close();
});

test("project deletion resumes after a lost connection without accepting new applications", async ({
  browser,
}) => {
  test.skip(!db, "Requires Firebase emulators");
  const owner = await browser.newPage();
  const volunteer = await browser.newPage();
  const organization = await signup(owner, "organization");
  await signup(volunteer, "volunteer");
  const title = `Повтор удаления ${Date.now()}`;
  const event = await publish(owner, title);
  // More than one cleanup batch, including pending applicants.
  const batch = db!.batch();
  for (let index = 0; index < 205; index++) {
    const uid = `deletion-fixture-${index}`;
    batch.set(db!.doc(`events/${event.id}/applicants/${uid}`), {
      user_id: uid,
      event_id: event.id,
      organization_id: organization.id,
      full_name: "Fixture",
      university: "University",
      contact: "@fixture",
      motivation: "",
      consent: true,
      status: "pending",
      created_at: Timestamp.now(),
      decision_at: null,
      decision_title: null,
      confirmed_at: null,
      notice_sent_at: null,
      read_at: null,
    });
  }
  batch.update(db!.doc(`events/${event.id}`), { application_count: 205 });
  await batch.commit();
  // Reproduce an interruption immediately after the persistent deletion lock.
  expect(
    await directWrite(owner, `events/${event.id}`, {
      deleting: true,
      closed: true,
    }),
  ).toBe("allowed");
  expect(
    await directWrite(owner, `events/${event.id}`, { closed: false }),
  ).toBe("permission-denied");
  expect(
    (
      await api(volunteer, `/events/${event.id}/applications`, "POST", {
        full_name: "Volunteer",
        university: "University",
        contact: "@volunteer",
        consent: true,
      })
    ).error,
  ).toBeTruthy();
  expect(
    (await api(volunteer, "/events")).value.events.some(
      (e: { id: string }) => e.id === event.id,
    ),
  ).toBe(false);
  await owner.goto("/dashboard");
  const row = owner.locator(".manage-event").filter({ hasText: title });
  await expect(row).toContainText("Проект удаляется.");
  await expect(
    row.getByRole("button", { name: "Редактировать", exact: true }),
  ).toBeDisabled();
  await row
    .getByRole("button", { name: "Удалить проект", exact: true })
    .click();
  await owner
    .getByRole("dialog")
    .getByRole("button", { name: "Да", exact: true })
    .click();
  await expect(owner.getByRole("dialog")).toHaveCount(0);
  expect((await db!.doc(`events/${event.id}`).get()).exists).toBe(false);
  expect(
    (await db!.collection(`events/${event.id}/applicants`).get()).empty,
  ).toBe(true);
  await api(owner, "/profile", "DELETE");
  await api(volunteer, "/profile", "DELETE");
  await owner.close();
  await volunteer.close();
});
