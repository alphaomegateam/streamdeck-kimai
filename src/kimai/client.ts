import type { KimaiActiveTimesheet, KimaiProject, KimaiActivity } from "./types";

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/**
 * A Kimai response that came back but was not `ok`.
 *
 * Carries `status` as a field rather than leaving it buried in the message so callers can
 * branch on it — the Property Inspector's Test Connection has to tell "the token is wrong"
 * (401/403) from "this URL is not a Kimai" (404) from "Kimai is broken" (5xx), which spec §11
 * requires and which parsing the message string would only fake. The message text is
 * unchanged from before this class existed.
 *
 * The body snippet is capped at 200 characters and never contains the API token: it is
 * Kimai's own response body, and the token travels only in the request header.
 */
export class KimaiHttpError extends Error {
  constructor(
    readonly status: number,
    readonly statusText: string,
    readonly path: string,
    readonly bodySnippet: string,
  ) {
    super(`Kimai ${status} ${statusText} on ${path}: ${bodySnippet}`);
    this.name = "KimaiHttpError";
  }
}

/**
 * The outcome of {@link KimaiClient.ping}.
 *
 * Deliberately NOT a bare boolean. Spec §11 requires the Property Inspector's Test
 * Connection to report "the specific error (401, DNS, TLS, etc.)", and a boolean throws away
 * exactly the information needed to do that. Presentation is not the client's job, so the
 * failure carries the raw error and `describePingFailure` in `logic.ts` — pure, and tested —
 * turns it into the sentence the user reads.
 */
export type PingOutcome = { ok: true } | { ok: false; error: unknown };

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
      throw new KimaiHttpError(res.status, res.statusText, path, body.slice(0, 200));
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
   * Deliberately sends NO `globals` parameter.
   *
   * MEASURED against a live Kimai 2.57.0: `globals=1` *overrides* the project filter rather
   * than adding to it — a project with 2 activities of its own returned 8 global activities
   * and none of its own. Omitting the parameter returned exactly that project's 2 own
   * activities.
   *
   * INFERRED, not measured: that the un-parameterised response also includes global
   * activities on instances where the project permits them. The one project tested had none
   * to observe, so treat the dropdown's exact contents as unverified — QA 4.5 compares it
   * against Kimai's own web UI for the same project.
   *
   * `visible=1` is the visibility enum (1 = visible, 2 = hidden, 3 = both).
   */
  listActivities(projectId: number): Promise<KimaiActivity[]> {
    return this.request<KimaiActivity[]>(`/api/activities?project=${projectId}&visible=1`);
  }

  /**
   * Checks that the configured URL + token reach a Kimai (Property Inspector "Test
   * Connection", spec §6.1).
   *
   * Never throws — a failed test is an answer, not an exception — but unlike a boolean it
   * keeps the error so the panel can say *why*. See {@link PingOutcome}.
   */
  async ping(): Promise<PingOutcome> {
    try {
      await this.request("/api/version");
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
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
