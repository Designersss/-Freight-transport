import type { Locale } from "@freight/i18n";

export function parseDateInput(value: string, locale: Locale): string | null {
  const text = value.trim();
  let iso = text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const parts =
      locale === "ru"
        ? /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text)
        : /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
    if (!parts) return null;
    const [, first, second, year] = parts;
    iso =
      locale === "ru"
        ? `${year}-${second}-${first}`
        : `${year}-${first}-${second}`;
  }
  if (iso < "0001-01-01") return null;
  const date = new Date(`${iso}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10) === iso ? iso : null;
}

export function formatDateInput(iso: string, locale: Locale): string {
  const year = iso.slice(0, 4);
  const month = iso.slice(5, 7);
  const day = iso.slice(8, 10);
  return locale === "ru"
    ? `${day}.${month}.${year}`
    : `${month}/${day}/${year}`;
}

// Add separators only when the next group contains a digit, so backspace
// can remove a trailing digit without recreating a trailing separator.
export function formatDateTyping(value: string, locale: Locale): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const iso = parseDateInput(value, locale);
    return iso ? formatDateInput(iso, locale) : value;
  }
  const digits = value.replace(/\D/g, "").slice(0, 8);
  const separator = locale === "ru" ? "." : "/";
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]
    .filter(Boolean)
    .join(separator);
}

// A valid date is stored as ISO; unfinished input retains its original
// ordering until it is completed or cleared, even if the UI language changes.
export type DateDraft = string | { text: string; locale: Locale };

export function dateDraftLocale(value: DateDraft, locale: Locale): Locale {
  return typeof value === "string" ? locale : value.locale;
}

export function dateDraftText(value: DateDraft, locale: Locale): string {
  if (typeof value !== "string") return value.text;
  return value ? formatDateInput(value, locale) : "";
}

export function dateDraftFromInput(text: string, locale: Locale): DateDraft {
  if (!text) return "";
  return parseDateInput(text, locale) ?? { text, locale };
}

export function dateDraftIso(value: DateDraft): string {
  return typeof value === "string" ? value : "";
}
