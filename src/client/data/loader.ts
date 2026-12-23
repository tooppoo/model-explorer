import { DataValidationError } from "../../shared/validate";

/** Why a generated file could not be used. Rendered into the UI language by the caller. */
export type LoadFailure =
  | { kind: "network"; url: string; detail: string }
  | { kind: "http"; url: string; status: number }
  | { kind: "json"; url: string }
  | { kind: "contract"; url: string; subject: string };

export type Loaded<T> = { ok: true; data: T } | { ok: false; reason: LoadFailure; problems: string[] };

/** Base URL of the generated JSON, relative to the page so dist/ works from any static host. */
export const dataUrl = (file: string): string => `${import.meta.env.BASE_URL}data/${file}`;

/** Fetch and parse one generated file. Never throws: failures become a displayable reason. */
export async function loadJson<T>(
  url: string,
  parse: (value: unknown) => T,
  fetcher: typeof fetch = fetch,
): Promise<Loaded<T>> {
  let response: Response;
  try {
    response = await fetcher(url);
  } catch (e) {
    return { ok: false, reason: { kind: "network", url, detail: (e as Error).message }, problems: [] };
  }
  if (!response.ok) {
    return { ok: false, reason: { kind: "http", url, status: response.status }, problems: [] };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, reason: { kind: "json", url }, problems: [] };
  }
  try {
    return { ok: true, data: parse(body) };
  } catch (e) {
    if (e instanceof DataValidationError) {
      return { ok: false, reason: { kind: "contract", url, subject: e.subject }, problems: e.problems };
    }
    throw e;
  }
}
