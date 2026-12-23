import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadJson } from "../src/client/data/loader";
import { parseQuintView } from "../src/shared/validate";

const respond = (body: string, status = 200): typeof fetch =>
  (async () => new Response(body, { status })) as typeof fetch;

describe("loadJson", () => {
  it("returns parsed data for a valid file", async () => {
    const body = readFileSync("public/data/library-lending.quint.json", "utf-8");
    const r = await loadJson("q.json", parseQuintView, respond(body));
    expect(r.ok && r.data.kind).toBe("quint");
  });

  it("reports HTTP failures", async () => {
    const r = await loadJson("q.json", parseQuintView, respond("", 404));
    expect(r).toMatchObject({ ok: false, reason: { kind: "http", url: "q.json", status: 404 } });
  });

  it("reports network failures", async () => {
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    expect(await loadJson("q.json", parseQuintView, offline)).toMatchObject({
      ok: false,
      reason: { kind: "network", detail: "Failed to fetch" },
    });
  });

  it("reports malformed JSON", async () => {
    expect(await loadJson("q.json", parseQuintView, respond("{"))).toMatchObject({ ok: false, reason: { kind: "json" }, problems: [] });
  });

  it("lists contract violations", async () => {
    const r = await loadJson("q.json", parseQuintView, respond('{"kind":"quint"}'));
    expect(r).toMatchObject({ ok: false, reason: { kind: "contract", subject: "Quint view" } });
    if (!r.ok) expect(r.problems.length).toBeGreaterThan(0);
  });
});
