import { DataValidationError } from "../../shared/validate";

export type Loaded<T> = { ok: true; data: T } | { ok: false; message: string; problems: string[] };

/** Base URL of the generated JSON, relative to the page so dist/ works from any static host. */
export const dataUrl = (file: string): string => `${import.meta.env.BASE_URL}data/${file}`;

/** Fetch and parse one generated file. Never throws: failures become a displayable error. */
export async function loadJson<T>(
  url: string,
  parse: (value: unknown) => T,
  fetcher: typeof fetch = fetch,
): Promise<Loaded<T>> {
  let response: Response;
  try {
    response = await fetcher(url);
  } catch (e) {
    return { ok: false, message: `Could not fetch ${url}: ${(e as Error).message}`, problems: [] };
  }
  if (!response.ok) {
    return { ok: false, message: `Could not fetch ${url}: HTTP ${response.status}`, problems: [] };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, message: `${url} is not valid JSON.`, problems: [] };
  }
  try {
    return { ok: true, data: parse(body) };
  } catch (e) {
    if (e instanceof DataValidationError) {
      return { ok: false, message: `${url} does not match the ${e.subject} contract.`, problems: e.problems };
    }
    throw e;
  }
}
