import { de } from "./locales/de.ts";
import { en } from "./locales/en.ts";
import { es } from "./locales/es.ts";
import { setFormatLocale } from "./locales/format.ts";
import { fr } from "./locales/fr.ts";
import { nb, type Strings } from "./locales/nb.ts";
import { pt } from "./locales/pt.ts";

export { fmt, fmtDate } from "./locales/format.ts";

/** Languages offered in the language menu, named in their own language. */
export const LANGUAGES = [
  { code: "en", name: "English", strings: en },
  { code: "es", name: "Español", strings: es },
  { code: "pt", name: "Português", strings: pt },
  { code: "fr", name: "Français", strings: fr },
  { code: "de", name: "Deutsch", strings: de },
  { code: "nb", name: "Norsk", strings: nb },
] as const;
export type LangCode = (typeof LANGUAGES)[number]["code"];

const STORAGE_KEY = "lang";
const preferred = (): readonly string[] =>
  typeof navigator === "undefined" ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
/** "no", "nn" and "nb" all mean Norwegian here. */
const toCode = (tag: string) => tag.toLowerCase().split("-")[0].replace(/^(no|nn)$/, "nb");
const isCode = (c: string | null): c is LangCode => LANGUAGES.some((l) => l.code === c);

function detect(): LangCode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isCode(saved)) return saved;
  } catch { /* storage blocked */ }
  for (const tag of preferred()) {
    const c = toCode(tag);
    if (isCode(c)) return c;
  }
  return "en";
}

export let lang: LangCode = "en";
export let t: Strings = en;

/** Switch language. `remember` stores the choice for the next visit. */
export function setLang(code: LangCode, remember = false) {
  lang = code;
  t = LANGUAGES.find((l) => l.code === code)!.strings;
  // Use the browser's own regional variant when it matches (e.g. pt-BR), for numbers and dates.
  setFormatLocale(preferred().find((tag) => toCode(tag) === code) ?? (code === "nb" ? "nb-NO" : code));
  document.documentElement.lang = code;
  if (remember) {
    try { localStorage.setItem(STORAGE_KEY, code); } catch { /* storage blocked */ }
  }
}

setLang(detect());
