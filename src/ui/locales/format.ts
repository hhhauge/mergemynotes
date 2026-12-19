// Number and date formatting in the chosen language. Kept apart from i18n.ts so the
// language files can use it without importing each other.

let locale = "en";

export function setFormatLocale(l: string) {
  locale = l;
}

export const fmt = (n: number) => n.toLocaleString(locale);

export const fmtDate = (iso: string) => {
  const d = new Date(iso.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
};
