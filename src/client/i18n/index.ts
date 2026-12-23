import { en } from "./en";
import { ja } from "./ja";
import { isLocale, type Locale } from "./locales";

export type Messages = typeof en;

const messages: Record<Locale, Messages> = { en, ja };

/** The build-time locale. vite.config.ts rejects unknown VITE_LOCALE values before this runs. */
export const locale: Locale = isLocale(import.meta.env.VITE_LOCALE) ? import.meta.env.VITE_LOCALE : "en";

export const t: Messages = messages[locale];

/** A generator statement (generation.checks / notes) in the UI language, falling back to the data's English text. */
export const statementText = (s: { id: string; text: string }): string => t.statements[s.id] ?? s.text;

export function messagesFor(l: Locale): Messages {
  return messages[l];
}
