// Keep compressed photos comfortably below Firestore's document size limit.
export const maxProjectPhotoLength = 180000;

export function isProjectImage(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (
    value.length <= 2000 &&
    (/^https:\/\/.+/.test(value) || /^\/images\/[a-z]+\.(jpg|png)$/.test(value))
  )
    return true;
  return (
    value.length <= maxProjectPhotoLength &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}
