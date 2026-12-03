import { useRef, useState } from "react";
import { ImagePlus, LoaderCircle } from "lucide-react";
import { maxProjectPhotoLength } from "../../shared/images.ts";
import { t } from "../lib/i18n";
import "./ProjectPhoto.css";

async function preparePhoto(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw Error("Выберите фотографию в формате JPEG, PNG или WebP.");
  if (file.size > 10 * 1024 * 1024)
    throw Error("Размер фотографии должен быть не больше 10 МБ.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(
      1,
      1200 / image.naturalWidth,
      900 / image.naturalHeight,
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context)
      throw Error("Не удалось подготовить фотографию. Выберите другой файл.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.55, 0.4, 0.25]) {
      const photo = canvas.toDataURL("image/jpeg", quality);
      if (photo.length <= maxProjectPhotoLength) return photo;
    }
    throw Error(
      "Не удалось уменьшить фотографию. Выберите файл меньшего размера.",
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ProjectPhoto({
  value,
  onChange,
  onBusy,
}: {
  value: string;
  onChange: (photo: string) => void;
  onBusy: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="project-photo">
      <span className="project-photo-label">
        {t("Загрузите фотографию проекта")}
      </span>
      {value && (
        <img
          className="project-photo-preview"
          src={value}
          alt={t("Предпросмотр фотографии проекта")}
        />
      )}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        aria-label={t("Фотография проекта")}
        hidden
        disabled={busy}
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          setBusy(true);
          onBusy(true);
          setError("");
          try {
            onChange(await preparePhoto(file));
          } catch (error) {
            setError(
              error instanceof Error && error.name !== "EncodingError"
                ? error.message
                : "Не удалось подготовить фотографию. Выберите другой файл.",
            );
          } finally {
            setBusy(false);
            onBusy(false);
            if (input.current) input.current.value = "";
          }
        }}
      />
      <button
        type="button"
        className="project-photo-picker"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {busy ? (
          <LoaderCircle className="spin" size={26} />
        ) : (
          <ImagePlus size={28} />
        )}
        <span>
          {busy
            ? t("Подготовка фотографии…")
            : value
              ? t("Заменить фотографию")
              : t("Выбрать фотографию")}
        </span>
      </button>
      <p className="project-photo-hint">
        {t("JPEG, PNG или WebP, до 10 МБ. Фотография сжимается автоматически.")}
      </p>
      {error && (
        <div className="form-error" role="alert">
          {t(error)}
        </div>
      )}
    </div>
  );
}
