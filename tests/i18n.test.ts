import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { messagesFor } from "../src/client/i18n";
import { LOCALES } from "../src/client/i18n/locales";

const statementIds = (file: string): string[] => {
  const view = JSON.parse(readFileSync(`public/data/${file}`, "utf-8")) as {
    generation: { checks: { id: string }[]; notes: { id: string }[] };
  };
  return [...view.generation.checks, ...view.generation.notes].map((s) => s.id);
};

describe("translations of generator statements", () => {
  const ids = new Set([...statementIds("library-lending.alloy.json"), ...statementIds("library-lending.quint.json")]);

  for (const locale of LOCALES.filter((l) => l !== "en")) {
    it(`${locale} translates exactly the statement ids the generator emits`, () => {
      // A missing id would fall back to English text; an extra id is a stale translation.
      expect(new Set(Object.keys(messagesFor(locale).statements))).toEqual(ids);
    });
  }

  it("English shows the data's own text", () => {
    expect(messagesFor("en").statements).toEqual({});
  });
});
