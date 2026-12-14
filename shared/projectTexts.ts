import { isLanguage, languages, type Language } from "./translate.ts";

// A project keeps its original text in `title`, `description` and the optional
// `requirements`, written in `language`. Other languages are optional and live in `translations`, so
// projects created before this feature stay valid without a migration.
export type ProjectText = {
  title: string;
  description: string;
  requirements: string;
};
export type ProjectTexts = Partial<Record<Language, ProjectText>>;
type StoredTexts = Omit<ProjectText, "requirements"> & {
  requirements?: string;
  language?: string;
  translations?: ProjectTexts;
};

const titleError = "Название: от 4 до 150 символов.";
const descriptionError = "Описание: от 20 до 10 000 символов.";

export function projectTextError(text: {
  title?: unknown;
  description?: unknown;
}): { field: "title" | "description"; message: string } | null {
  const { title, description } = text;
  if (
    typeof title !== "string" ||
    title.trim().length < 4 ||
    title.length > 150
  )
    return { field: "title", message: titleError };
  if (
    typeof description !== "string" ||
    description.trim().length < 20 ||
    description.length > 10000
  )
    return { field: "description", message: descriptionError };
  return null;
}

export const emptyProjectText = (text?: ProjectText) =>
  !text?.title.trim() &&
  !text?.description.trim() &&
  !text?.requirements.trim();

// Older projects do not record their language. Letters found only in Kazakh or
// the absence of Cyrillic are enough to open them on a sensible tab.
export function originalLanguage(project: StoredTexts): Language {
  if (isLanguage(project.language)) return project.language;
  const text = `${project.title} ${project.description}`;
  if (/[әғқңөұүһі]/i.test(text)) return "kk";
  return /[а-яё]/i.test(text) ? "ru" : "en";
}

export const projectTexts = (project: StoredTexts): ProjectTexts => ({
  // Translations saved before requirements were translatable lack that field.
  ...Object.fromEntries(
    Object.entries(project.translations ?? {}).map(([code, text]) => [
      code,
      { ...text, requirements: text.requirements ?? "" },
    ]),
  ),
  [originalLanguage(project)]: {
    title: project.title,
    description: project.description,
    requirements: project.requirements ?? "",
  },
});

export function projectTextIn(project: StoredTexts, language: Language) {
  const original = originalLanguage(project);
  const translation = project.translations?.[language];
  const text = translation ?? project;
  // Requirements are optional, so a translation may leave them out. Visitors
  // then see the original instead of missing what they need to bring.
  const translated = Boolean(translation?.requirements);
  return {
    title: text.title,
    description: text.description,
    language: translation ? language : original,
    requirements:
      (translated ? translation?.requirements : project.requirements) ?? "",
    requirementsLanguage: translated ? language : original,
  };
}

// Turn the form's texts into the stored shape. The original language stays the
// same while it is filled in, so a later edit cannot silently change fallbacks.
export function packProjectTexts(texts: ProjectTexts, original: Language) {
  const filled = languages.filter((code) => !emptyProjectText(texts[code]));
  const language = filled.includes(original) ? original : filled[0];
  if (!language) throw Error(titleError);
  const clean = ({ title, description, requirements }: ProjectText) => ({
    title: title.trim(),
    description: description.trim(),
    requirements: requirements.trim(),
  });
  return {
    ...clean(texts[language]!),
    language,
    translations: Object.fromEntries(
      filled
        .filter((code) => code !== language)
        .map((code) => [code, clean(texts[code]!)]),
    ) as ProjectTexts,
  };
}

// Shared validation for both backends. Clients that do not send the language
// fields keep whatever the project already has.
export function projectTextInput(
  body: Record<string, unknown>,
  previous?: { language?: string; translations?: ProjectTexts },
) {
  const error = projectTextError(body);
  if (error) throw Error(error.message);
  const language = body.language ?? previous?.language ?? "";
  const source = body.translations ?? previous?.translations ?? {};
  if (
    (language !== "" && !isLanguage(language)) ||
    typeof source !== "object" ||
    Array.isArray(source)
  )
    throw Error("Проверьте переводы проекта.");
  const translations: ProjectTexts = {};
  for (const [code, text] of Object.entries(source)) {
    if (
      !isLanguage(code) ||
      code === language ||
      !text ||
      typeof text !== "object"
    )
      throw Error("Проверьте переводы проекта.");
    const error = projectTextError(text);
    if (error) throw Error(error.message);
    const requirements = text.requirements ?? "";
    if (typeof requirements !== "string" || requirements.length > 2000)
      throw Error("Проверьте переводы проекта.");
    translations[code] = {
      title: text.title,
      description: text.description,
      requirements,
    };
  }
  return {
    title: body.title as string,
    description: body.description as string,
    language: language as Language | "",
    translations,
  };
}
