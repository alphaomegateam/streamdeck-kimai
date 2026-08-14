import { describe, it, expect, vi } from "vitest";
import { KimaiClient, KimaiHttpError, normalizeBaseUrl } from "./client";

describe("normalizeBaseUrl", () => {
  it("strips a trailing slash", () => {
    expect(normalizeBaseUrl("https://t.example.com/")).toBe("https://t.example.com");
  });
  it("leaves a clean url unchanged", () => {
    expect(normalizeBaseUrl("https://t.example.com")).toBe("https://t.example.com");
  });
});

describe("KimaiClient.getActive", () => {
  it("sends the Bearer token and returns the parsed active timesheets", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify([{ id: 5, begin: "2026-08-14T09:00:00", project: { id: 2, name: "Loxo", customer: { id: 1, name: "Creative People" } }, activity: { id: 9, name: "Dev" } }]), { status: 200 })
    );
    const client = new KimaiClient("https://t.example.com/", "tok123", fetchMock as unknown as typeof fetch);
    const active = await client.getActive();
    expect(fetchMock).toHaveBeenCalledWith("https://t.example.com/api/timesheets/active", expect.objectContaining({
      headers: expect.objectContaining({ "Authorization": "Bearer tok123", "Content-Type": "application/json" }),
    }));
    expect(active[0].project.customer?.name).toBe("Creative People");
  });

  it("throws on a non-ok response", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 401 }));
    const client = new KimaiClient("https://t.example.com", "bad", fetchMock as unknown as typeof fetch);
    await expect(client.getActive()).rejects.toThrow(/401/);
  });
});

describe("KimaiClient request header precedence", () => {
  it("keeps the Authorization and Content-Type defaults even when a caller supplies headers", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const client = new KimaiClient("https://t.example.com", "secret-token", fetchMock as unknown as typeof fetch);
    // Reach into the private request() helper to prove the invariant holds for ANY caller,
    // not just the callers that happen to exist today.
    const requestFn = (client as unknown as { request<T>(path: string, init?: RequestInit): Promise<T> }).request.bind(client);
    await requestFn("/api/version", {
      headers: { Authorization: "Bearer attacker-supplied", "X-Custom": "1" },
    });
    const [, init] = fetchMock.mock.calls[0];
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer secret-token");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["X-Custom"]).toBe("1");
  });
});

describe("KimaiClient list methods", () => {
  const ok = (data: unknown) => vi.fn(async () => new Response(JSON.stringify(data), { status: 200 }));

  it("listProjects hits /api/projects?visible=1", async () => {
    const f = ok([{ id: 2, name: "Loxo" }]);
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    const projects = await c.listProjects();
    expect(f.mock.calls[0][0]).toBe("https://t.example.com/api/projects?visible=1");
    expect(projects[0].name).toBe("Loxo");
  });

  it("listActivities filters by project only", async () => {
    const f = ok([{ id: 9, name: "Dev" }]);
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    await c.listActivities(2);
    expect(f.mock.calls[0][0]).toBe("https://t.example.com/api/activities?project=2&visible=1");
  });

  it("listActivities never sends a globals parameter", async () => {
    // Verified live against Kimai 2.57.0: `globals=1` returns ONLY global activities and
    // overrides the project filter, hiding the project's own activities. Sending it would
    // silently omit exactly the activities the user configured the key for.
    const f = ok([]);
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    await c.listActivities(25);
    expect(String(f.mock.calls[0][0])).not.toContain("globals");
  });

  it("ping reports success", async () => {
    const c = new KimaiClient("https://t.example.com", "t", ok({ version: "2.x" }) as unknown as typeof fetch);
    expect(await c.ping()).toEqual({ ok: true });
  });

  it("ping reports failure and KEEPS the error, so the panel can name it (spec §11)", async () => {
    const f = vi.fn(async () => new Response("x", { status: 401 }));
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    const outcome = await c.ping();
    expect(outcome.ok).toBe(false);
    // A bare boolean here is what made "reports the specific error" impossible.
    expect((outcome as { error: unknown }).error).toBeInstanceOf(KimaiHttpError);
    expect(((outcome as { error: KimaiHttpError }).error).status).toBe(401);
  });

  it("ping never throws when the transport itself fails", async () => {
    const f = vi.fn(async () => { throw new TypeError("fetch failed"); });
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    await expect(c.ping()).resolves.toMatchObject({ ok: false });
  });
});

describe("KimaiClient write methods", () => {
  it("start POSTs /api/timesheets with begin+project+activity, no end", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 7, begin: "2026-08-14T10:00:00", project: { id: 2, name: "Loxo" }, activity: { id: 9, name: "Dev" } }), { status: 200 }));
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    await c.start({ project: 2, activity: 9, begin: "2026-08-14T10:00:00" });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://t.example.com/api/timesheets");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ project: 2, activity: 9, begin: "2026-08-14T10:00:00" });
    expect(body.end).toBeUndefined();
  });

  it("stop PATCHes /api/timesheets/{id}/stop", async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    await c.stop(7);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://t.example.com/api/timesheets/7/stop");
    expect(init.method).toBe("PATCH");
  });
});
