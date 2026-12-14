import { useId, useRef, type Ref } from "react";
import { CircleAlert, CircleCheck, Plus } from "lucide-react";
import {
  emptyProjectText,
  projectTextError,
  type ProjectText,
  type ProjectTexts,
} from "../../shared/projectTexts.ts";
import {
  languageNames,
  languages,
  type Language,
} from "../../shared/translate.ts";
import { getLanguage, t } from "../lib/i18n";
import "./ProjectTextFields.css";

const blank: ProjectText = { title: "", description: "", requirements: "" };
const statusIcons = {
  complete: CircleCheck,
  partial: CircleAlert,
  empty: Plus,
};

export function ProjectTextFields({
  texts,
  original,
  active,
  onActive,
  onChange,
  titleRef,
  descriptionRef,
}: {
  texts: ProjectTexts;
  original: Language;
  active: Language;
  onActive: (language: Language) => void;
  onChange: (texts: ProjectTexts) => void;
  titleRef: Ref<HTMLInputElement>;
  descriptionRef: Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const status = (code: Language) =>
    emptyProjectText(texts[code])
      ? "empty"
      : projectTextError(texts[code]!)
        ? "partial"
        : "complete";
  const text = texts[active] ?? blank;
  const set = (patch: Partial<ProjectText>) =>
    onChange({ ...texts, [active]: { ...text, ...patch } });
  // The text visitors get when their language has no translation.
  const source =
    status(original) === "complete"
      ? original
      : languages.find((code) => status(code) === "complete");
  const hasOtherText = languages.some(
    (code) => code !== active && status(code) !== "empty",
  );
  const statusLabel = (code: Language) =>
    status(code) === "complete"
      ? t("заполнено")
      : status(code) === "partial"
        ? t("заполнено не полностью")
        : t("не заполнено");

  return (
    <div className="project-texts" role="group" aria-labelledby={`${id}-hint`}>
      <p className="project-text-note" id={`${id}-hint`}>
        {t(
          "Добавьте текст на тех языках, на которых читают ваши волонтёры. Достаточно одного, остальные — по желанию.",
        )}
      </p>
      <div
        className="project-text-tabs"
        role="tablist"
        aria-label={t("Язык текста")}
        onKeyDown={(event) => {
          const index = languages.indexOf(active);
          const last = languages.length - 1;
          const target =
            event.key === "ArrowRight"
              ? (index + 1) % languages.length
              : event.key === "ArrowLeft"
                ? (index + last) % languages.length
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? last
                    : null;
          if (target === null) return;
          event.preventDefault();
          onActive(languages[target]);
          tabs.current[target]?.focus();
        }}
      >
        {languages.map((code, index) => {
          const Icon = statusIcons[status(code)];
          return (
            <button
              key={code}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`${id}-${code}`}
              className={status(code)}
              aria-selected={active === code}
              aria-controls={`${id}-panel`}
              aria-label={`${languageNames[code]}: ${statusLabel(code)}`}
              title={statusLabel(code)}
              tabIndex={active === code ? 0 : -1}
              onClick={() => onActive(code)}
            >
              <span lang={code}>{languageNames[code]}</span>
              <Icon size={15} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div
        className="project-text-panel"
        role="tabpanel"
        id={`${id}-panel`}
        aria-labelledby={`${id}-${active}`}
      >
        {source && source !== active && (
          <details className="project-text-original" open>
            <summary>
              {t("Оригинал для перевода: {0}", [languageNames[source]])}
            </summary>
            <div lang={source}>
              <strong>{texts[source]!.title}</strong>
              <p>{texts[source]!.description}</p>
              {texts[source]!.requirements.trim() && (
                <>
                  <strong lang={getLanguage()}>
                    {t("Требования и что взять с собой")}
                  </strong>
                  <p>{texts[source]!.requirements}</p>
                </>
              )}
            </div>
          </details>
        )}
        <label className="field">
          {t("Название проекта")}
          <input
            ref={titleRef}
            lang={active}
            value={text.title}
            onChange={(event) => set({ title: event.target.value })}
            maxLength={150}
            placeholder={t("Какое доброе дело будем делать?")}
          />
        </label>
        <label className="field">
          {t("Описание")}
          <textarea
            ref={descriptionRef}
            lang={active}
            value={text.description}
            onChange={(event) => set({ description: event.target.value })}
            rows={4}
            maxLength={10000}
            placeholder={t(
              "Расскажите о цели проекта, задачах волонтёров и о том, что их ждёт",
            )}
          />
        </label>
        <label className="field">
          {t("Требования и что взять с собой")}{" "}
          <span className="optional">{t("Необязательно")}</span>
          <textarea
            lang={active}
            value={text.requirements}
            onChange={(event) => set({ requirements: event.target.value })}
            rows={2}
            maxLength={2000}
            placeholder={t("Возраст, навыки, одежда и другие важные детали")}
          />
        </label>
        {status(active) === "partial" && hasOtherText ? (
          <p className="project-text-note warning">
            {t(
              "Заполните название и описание или очистите все поля, чтобы не добавлять этот язык.",
            )}
          </p>
        ) : status(active) === "empty" && source ? (
          <p className="project-text-note">
            {t("Без перевода посетители увидят текст на языке: {0}.", [
              languageNames[source],
            ])}
          </p>
        ) : (
          source &&
          source !== active &&
          texts[source]!.requirements.trim() &&
          !text.requirements.trim() && (
            <p className="project-text-note">
              {t("Требования без перевода будут показаны на языке: {0}.", [
                languageNames[source],
              ])}
            </p>
          )
        )}
      </div>
    </div>
  );
}
