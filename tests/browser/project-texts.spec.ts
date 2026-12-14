import { expect, test, type Page } from "@playwright/test";

const texts = {
  ru: ["Уборка берега реки", "Вместе очистим берег реки от мусора."],
  kk: ["Өзен жағасын тазалау", "Өзен жағасын қоқыстан бірге тазалаймыз."],
  en: [
    "Riverbank clean-up",
    "Together we will clear litter from the riverbank.",
  ],
} as const;

async function choose(page: Page, code: keyof typeof texts) {
  await page.locator(".header .language-trigger").click();
  await page.locator(`.header .language-options [lang="${code}"]`).click();
}
const future = (days: number) =>
  new Date(Date.now() + days * 864e5).toISOString().slice(0, 16);

test("organizer writes a project in several languages and visitors read their own", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Регистрация", exact: true }).click();
  await page
    .locator(".role-switch")
    .getByRole("button", { name: "Организация", exact: true })
    .click();
  await page
    .getByLabel("Название организации", { exact: true })
    .fill("Команда переводов");
  await page
    .getByLabel("Email", { exact: true })
    .fill(`texts-${Date.now()}@example.test`);
  await page.getByLabel("Пароль", { exact: true }).fill("TextsJourney2026!");
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Создать аккаунт", exact: true })
    .click();
  await page
    .locator(".role-home-actions")
    .getByRole("button", { name: "Создать проект", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const tab = (name: string) => dialog.getByRole("tab", { name });
  const title = dialog.getByLabel("Название проекта", { exact: true });
  const description = dialog.getByLabel("Описание", { exact: true });
  const requirements = dialog.getByLabel(/^Требования и что взять/);
  const submit = dialog.getByRole("button", { name: /Опубликовать|Сохранить/ });

  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText(
    "хотя бы на одном языке",
  );
  await expect(title).toBeFocused();

  await title.fill(texts.ru[0]);
  await description.fill(texts.ru[1]);
  await requirements.fill("Возьмите перчатки.");
  await expect(tab("Русский")).toHaveAccessibleName("Русский: заполнено");
  await dialog.getByLabel("Место проведения").fill("Алматы, набережная");
  await dialog.getByLabel("Дата и время начала").fill(future(5));
  await dialog.getByLabel("Дедлайн подачи заявок").fill(future(3));

  // An unfinished translation brings the organizer back to its tab.
  await tab("Русский").press("ArrowRight");
  await expect(tab("Қазақша")).toBeFocused();
  await expect(dialog.locator(".project-text-original")).toContainText(
    texts.ru[0],
  );
  await title.fill(texts.kk[0]);
  await tab("Русский").click();
  await submit.click();
  await expect(tab("Қазақша")).toHaveAttribute("aria-selected", "true");
  await expect(description).toBeFocused();
  await description.fill(texts.kk[1]);
  await requirements.fill("Қолғап алыңыз.");
  await submit.click();
  await expect(dialog).toBeHidden();

  const card = page.locator(".manage-events h3").first();
  await expect(card).toHaveText(texts.ru[0]);
  await choose(page, "kk");
  await expect(card).toHaveText(texts.kk[0]);
  await card.click();
  await expect(page.locator(".detail-title h1")).toHaveText(texts.kk[0]);
  await expect(page.locator(".detail-prose")).toContainText(texts.kk[1]);
  await expect(page.locator(".detail-prose")).toContainText("Қолғап алыңыз.");
  await expect(page.locator(".project-text-fallback")).toHaveCount(0);
  await choose(page, "en");
  await expect(page.locator(".detail-title h1")).toHaveText(texts.ru[0]);
  await expect(page.locator(".project-text-fallback")).toContainText("Русский");

  // Add the missing language later; the existing texts are kept.
  await choose(page, "ru");
  await page
    .getByRole("button", { name: /Редактировать/ })
    .first()
    .click();
  await expect(title).toHaveValue(texts.ru[0]);
  await tab("English").click();
  await title.fill(texts.en[0]);
  await description.fill(texts.en[1]);
  await submit.click();
  await expect(dialog).toBeHidden();
  for (const code of ["ru", "kk", "en"] as const) {
    await choose(page, code);
    await expect(card).toHaveText(texts[code][0]);
  }
  // Requirements were left untranslated in English: the original is shown.
  await card.click();
  await expect(page.locator(".detail-prose")).toContainText(texts.en[1]);
  await expect(page.locator(".detail-prose")).toContainText(
    "Возьмите перчатки.",
  );
  await expect(page.locator(".project-text-fallback")).toHaveCount(1);
});
