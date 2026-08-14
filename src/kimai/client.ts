import type { KimaiActiveTimesheet } from "./types";

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export class KimaiClient {
  private readonly base: string;
  constructor(baseUrl: string, private readonly token: string, private readonly fetchImpl: typeof fetch = fetch) {
    this.base = normalizeBaseUrl(baseUrl);
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      ...init,
      headers: {
        "Authorization": `Bearer ${this.token}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Kimai ${res.status} ${res.statusText} on ${path}: ${body.slice(0, 200)}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  getActive(): Promise<KimaiActiveTimesheet[]> {
    return this.request<KimaiActiveTimesheet[]>("/api/timesheets/active");
  }
}
