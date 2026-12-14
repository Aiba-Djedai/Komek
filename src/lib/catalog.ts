import type { Event, RecordId } from "../types";
import { citySearchText, matchesPlace } from "../../shared/catalog.ts";

export type CatalogFilters = {
  categories: string[];
  city: string;
  nearest: boolean;
  period: "active" | "future" | "past";
  search: string;
};
export const defaultCatalogFilters: CatalogFilters = {
  categories: [],
  city: "",
  nearest: true,
  period: "active",
  search: "",
};
// Search finds a project by its text in any language the organizer provided.
const translatedText = ({ translations = {} }: Event) =>
  Object.values(translations)
    .map(({ title, description }) => `${title} ${description}`)
    .join(" ");
export const unspecifiedCity = "__unspecified";

export function filterCatalog(
  events: Event[],
  filters: CatalogFilters,
  favorites: RecordId[] | null = null,
  now = Date.now(),
) {
  const query = filters.search.trim().toLocaleLowerCase();
  const newerFirst = (a: Event, b: Event) =>
    (Date.parse(b.created_at || "") - Date.parse(a.created_at || "")) ||
    String(b.id).localeCompare(String(a.id), undefined, { numeric: true });
  return events
    .filter((event) => {
      const past = Date.parse(event.starts_at) <= now;
      const open =
        !past &&
        !event.closed &&
        Date.parse(event.deadline) > now &&
        event.occupied < event.capacity;
      return (
        (!filters.categories.length ||
          filters.categories.includes(event.category)) &&
        (!filters.city ||
          (filters.city === unspecifiedCity
            ? !event.city
            : matchesPlace(event.city, filters.city))) &&
        (!query ||
          `${event.title} ${event.description} ${translatedText(event)} ${event.location} ${citySearchText(event.city || "")} ${event.organization}`
            .toLocaleLowerCase()
            .includes(query)) &&
        (filters.period === "past"
          ? past
          : filters.period === "future"
            ? !past
            : open) &&
        (favorites === null || favorites.includes(event.id))
      );
    })
    .sort((a, b) =>
      filters.nearest
        ? (filters.period === "past" ? -1 : 1) *
            (Date.parse(a.starts_at) - Date.parse(b.starts_at)) || newerFirst(a, b)
        : newerFirst(a, b),
    );
}
