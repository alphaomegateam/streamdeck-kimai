import type { KimaiActiveTimesheet, KimaiProject, KimaiActivity } from "./types";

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
        ...(init?.headers ?? {}),
        "Authorization": `Bearer ${this.token}`,
        "Content-Type": "application/json",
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

  listProjects(): Promise<KimaiProject[]> {
    return this.request<KimaiProject[]>("/api/projects?visible=1");
  }

  listActivities(projectId: number): Promise<KimaiActivity[]> {
    return this.request<KimaiActivity[]>(`/api/activities?project=${projectId}&globals=true&visible=1`);
  }

  async ping(): Promise<boolean> {
    try {
      await this.request("/api/version");
      return true;
    } catch {
      return false;
    }
  }

  start(input: { project: number; activity: number; begin: string; description?: string; tags?: string }): Promise<KimaiActiveTimesheet> {
    return this.request<KimaiActiveTimesheet>("/api/timesheets", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  async stop(id: number): Promise<void> {
    await this.request<void>(`/api/timesheets/${id}/stop`, { method: "PATCH" });
  }
}
