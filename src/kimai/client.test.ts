import { describe, it, expect, vi } from "vitest";
import { KimaiClient, normalizeBaseUrl } from "./client";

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
      headers: expect.objectContaining({ "Authorization": "Bearer tok123" }),
    }));
    expect(active[0].project.customer?.name).toBe("Creative People");
  });

  it("throws on a non-ok response", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 401 }));
    const client = new KimaiClient("https://t.example.com", "bad", fetchMock as unknown as typeof fetch);
    await expect(client.getActive()).rejects.toThrow(/401/);
  });
});
