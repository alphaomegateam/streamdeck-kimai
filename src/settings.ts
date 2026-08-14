import { KimaiClient } from "./kimai/client";

export interface ConnectionSettings {
  baseUrl: string;
  apiToken: string;
  /**
   * Widened beyond `number` because this value round-trips through the Property Inspector,
   * which hands numeric fields back as strings and an untouched or cleared field back as
   * `""`. `pollIntervalMs` is the single place that interprets those shapes.
   */
  pollIntervalSeconds: number | string | undefined;
}

/**
 * Shape of the plugin's global settings as they are actually stored.
 *
 * R4: the connection lives FLAT at the top level — there is no `connection` wrapper. The
 * Property Inspector (Task 12) uses `sdpi-components` elements carrying the `global`
 * attribute, and those write flat top-level keys into global settings. Every field is
 * optional because the user may never have opened the inspector.
 */
export type GlobalSettings = {
  baseUrl?: string;
  apiToken?: string;
  pollIntervalSeconds?: number | string;
};

/**
 * Maps the flat global-settings shape onto a {@link ConnectionSettings}.
 *
 * `pollIntervalSeconds` is deliberately passed through un-coerced: `pollIntervalMs`
 * distinguishes `""`/`null`/`undefined` (→ 3000 ms default) from a real number (→ 1000 ms
 * floor), and eagerly calling `Number("")` here would collapse it to `0` and silently
 * produce the floor instead of the default.
 */
export function toConnection(global: GlobalSettings | undefined): ConnectionSettings {
  return {
    baseUrl: global?.baseUrl ?? "",
    apiToken: global?.apiToken ?? "",
    pollIntervalSeconds: global?.pollIntervalSeconds,
  };
}

export function validateConnection(c: Partial<ConnectionSettings> | undefined): string | null {
  if (!c?.baseUrl) return "Base URL is required.";
  if (!/^https:\/\//i.test(c.baseUrl)) return "Base URL must start with https://.";
  if (!c.apiToken) return "API token is required.";
  return null;
}

export function makeClient(c: ConnectionSettings | undefined, fetchImpl?: typeof fetch): KimaiClient | null {
  if (validateConnection(c)) return null;
  return new KimaiClient(c!.baseUrl, c!.apiToken, fetchImpl);
}

export function pollIntervalMs(c: ConnectionSettings | undefined): number {
  // Property Inspector fields hand back strings, and an untouched/cleared numeric field
  // comes back as "" (or null) rather than undefined. Widened to `unknown` so the
  // runtime-shape check below covers null too, since Number("") and Number(null) are both
  // 0 — finite — and would otherwise fall through to the 1000ms floor instead of the
  // 3000ms default.
  const raw: unknown = c?.pollIntervalSeconds;
  const n = raw === "" || raw == null ? NaN : Number(raw);
  const secs = Number.isFinite(n) ? n : 3;
  return Math.max(1000, secs * 1000);
}
