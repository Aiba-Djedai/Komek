import { test, expect } from "@playwright/test";

test("organizer uploads, previews, publishes and replaces a photo that other visitors can load", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  const title = `Photo upload ${Date.now()}`;
  await page.goto("/");
  await page.getByRole("button", { name: "Регистрация", exact: true }).click();
  await page
    .locator(".role-switch")
    .getByRole("button", { name: "Организация", exact: true })
    .click();
  await page
    .getByLabel("Название организации", { exact: true })
    .fill("Photo organization");
  await page
    .getByLabel("Email", { exact: true })
    .fill(`photo-${Date.now()}@example.test`);
  await page.getByLabel("Пароль", { exact: true }).fill("PhotoTest2026!");
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Создать аккаунт", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Мой кабинет", exact: true }).click();
  await page
    .locator(".dashboard-heading")
    .getByRole("button", { name: "Создать событие", exact: true })
    .click();
  await expect(
    page.getByText("Загрузите фотографию проекта", { exact: true }),
  ).toBeVisible();
  await expect(page.locator('input[name="image"]')).toHaveCount(0);
  const picker = page.getByRole("button", {
    name: "Выбрать фотографию",
    exact: true,
  });
  const chooser = page.waitForEvent("filechooser");
  await picker.click();
  await (await chooser).setFiles("public/images/community.jpg");
  const preview = page.getByAltText("Предпросмотр фотографии проекта", {
    exact: true,
  });
  await expect(preview).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
  const original = await preview.getAttribute("src");
  expect(original!.length).toBeLessThanOrEqual(180000);
  expect(original!.length).toBeGreaterThan(2000);
  const dimensions = await preview.evaluate((image: HTMLImageElement) => ({
    width: image.naturalWidth,
    height: image.naturalHeight,
  }));
  expect(dimensions.width).toBeLessThanOrEqual(1200);
  expect(dimensions.height).toBeLessThanOrEqual(900);
  await page.getByLabel("Название проекта").fill(title);
  await page
    .getByLabel("Описание", { exact: true })
    .fill(
      "A project with an uploaded photograph that persists after publication.",
    );
  await page.getByLabel("Место проведения").fill("Алматы, тестовый парк");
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
  await page.reload();
  await expect(page.locator(".manage-event img")).toHaveAttribute(
    "src",
    original!,
  );
  await page
    .getByRole("button", { name: "Редактировать", exact: true })
    .click();
  await expect(preview).toHaveAttribute("src", original!);
  // Saving other project fields retains the previously uploaded photo.
  await page
    .getByRole("button", { name: "Сохранить событие", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Редактировать", exact: true })
    .click();
  const fileInput = page.locator('input[type="file"]');
  await fileInput.setInputFiles({
    name: "unsupported.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  });
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "JPEG, PNG или WebP",
  );
  await expect(preview).toHaveAttribute("src", original!);
  await fileInput.setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("invalid image"),
  });
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "Выберите другой файл",
  );
  await fileInput.setInputFiles({
    name: "large.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1),
  });
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "10 МБ",
  );
  await fileInput.setInputFiles("public/images/dogs.jpg");
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
  await expect(preview).not.toHaveAttribute("src", original!);
  await expect(preview).toHaveAttribute("src", /^data:image\/jpeg;base64,/);
  const replacement = await preview.getAttribute("src");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.locator(".project-photo").screenshot({
    path: test.info().outputPath("project-photo-mobile.png"),
  });
  await page
    .getByRole("button", { name: "Сохранить событие", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".manage-event img")).toHaveAttribute(
    "src",
    replacement!,
  );
  const visitor = await browser.newPage();
  await visitor.goto("/");
  await visitor.getByRole("textbox", { name: "Поиск проектов" }).fill(title);
  const card = visitor.locator(".event-card").filter({ hasText: title });
  await expect(card.locator("img")).toHaveAttribute("src", replacement!);
  expect(
    await card
      .locator("img")
      .evaluate(
        (image: HTMLImageElement) => image.complete && image.naturalWidth > 0,
      ),
  ).toBe(true);
  await card.getByRole("button", { name: "Подробнее", exact: true }).click();
  await expect(visitor.locator(".detail-image img")).toHaveAttribute(
    "src",
    replacement!,
  );
  await visitor.close();
  // Clean up the fixture so subsequent catalog checks retain their seed data.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Мой профиль", exact: true }).click();
  await page
    .getByRole("button", { name: "Удалить аккаунт", exact: true })
    .click();
  await page.getByRole("button", { name: "Да", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
