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

  /**
   * Activities selectable for a project.
   *
   * Deliberately sends NO `globals` parameter. Verified against a live Kimai 2.57.0:
   * `globals=1` means "return ONLY global activities" and it *overrides* the project
   * filter, so passing it drops the project's own activities entirely (a project with
   * 2 own activities returned 8 globals and none of its own). Omitting it returns the
   * correct dependent-dropdown set: the project's own activities, plus globals where
   * the project permits them.
   *
   * `visible=1` is the visibility enum (1 = visible, 2 = hidden, 3 = both).
   */
  listActivities(projectId: number): Promise<KimaiActivity[]> {
    return this.request<KimaiActivity[]>(`/api/activities?project=${projectId}&visible=1`);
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
