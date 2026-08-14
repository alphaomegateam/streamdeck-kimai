import { KimaiClient } from "./kimai/client";

export interface ConnectionSettings {
  baseUrl: string;
  apiToken: string;
  pollIntervalSeconds: number;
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
  // The declared type is `number`, but Property Inspector fields actually hand back
  // strings, and an untouched/cleared numeric field comes back as "" (or null) rather
  // than undefined. Widen to `unknown` so the runtime-shape check below is legal, since
  // Number("") and Number(null) are both 0 — finite — and would otherwise fall through
  // to the 1000ms floor instead of the 3000ms default.
  const raw: unknown = c?.pollIntervalSeconds;
  const n = raw === "" || raw == null ? NaN : Number(raw);
  const secs = Number.isFinite(n) ? n : 3;
  return Math.max(1000, secs * 1000);
}
