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
  const secs = Number(c?.pollIntervalSeconds);
  return Math.max(1000, (Number.isFinite(secs) ? secs : 3) * 1000);
}
