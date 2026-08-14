import { describe, it, expect } from "vitest";
import { validateConnection, makeClient, pollIntervalMs, toConnection } from "./settings";

describe("validateConnection", () => {
  it("requires https base url", () => {
    expect(validateConnection({ baseUrl: "http://x", apiToken: "t", pollIntervalSeconds: 3 })).toMatch(/https/);
  });
  it("requires a token", () => {
    expect(validateConnection({ baseUrl: "https://x", apiToken: "", pollIntervalSeconds: 3 })).toMatch(/token/i);
  });
  it("passes a complete config", () => {
    expect(validateConnection({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: 3 })).toBeNull();
  });
});

describe("makeClient / pollIntervalMs", () => {
  it("returns null for an invalid config", () => {
    expect(makeClient(undefined)).toBeNull();
  });
  it("builds a client for a valid config", () => {
    expect(makeClient({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: 3 })).not.toBeNull();
  });
  it("clamps the interval to a 1000ms floor and defaults to 3000", () => {
    expect(pollIntervalMs({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: 0 })).toBe(1000);
    expect(pollIntervalMs(undefined)).toBe(3000);
  });
  it("coerces a string interval (from Property Inspector) to milliseconds", () => {
    expect(pollIntervalMs({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: "10" })).toBe(10000);
  });
  it("defaults to 3000 for an untouched Property Inspector field (empty string or null)", () => {
    expect(pollIntervalMs({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: "" })).toBe(3000);
    expect(
      pollIntervalMs({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: null as unknown as undefined }),
    ).toBe(3000);
  });
});

describe("toConnection", () => {
  it("reads the flat top-level global-settings shape (R4), not a nested `connection` key", () => {
    expect(toConnection({ baseUrl: "https://k.example", apiToken: "tok", pollIntervalSeconds: 5 })).toEqual({
      baseUrl: "https://k.example",
      apiToken: "tok",
      pollIntervalSeconds: 5,
    });
  });

  it("ignores a nested `connection` key, proving the flat shape is what is read", () => {
    const nested = { connection: { baseUrl: "https://k.example", apiToken: "tok", pollIntervalSeconds: 5 } };
    expect(toConnection(nested as never)).toEqual({ baseUrl: "", apiToken: "", pollIntervalSeconds: undefined });
  });

  it("defaults missing strings to empty so validateConnection reports them", () => {
    const c = toConnection({});
    expect(c).toEqual({ baseUrl: "", apiToken: "", pollIntervalSeconds: undefined });
    expect(validateConnection(c)).toMatch(/base url/i);
  });

  it("treats undefined global settings as an empty connection", () => {
    expect(toConnection(undefined)).toEqual({ baseUrl: "", apiToken: "", pollIntervalSeconds: undefined });
  });

  it("preserves a string interval verbatim rather than coercing it", () => {
    const c = toConnection({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: "10" });
    expect(c.pollIntervalSeconds).toBe("10");
    expect(pollIntervalMs(c)).toBe(10000);
  });

  it("preserves an empty-string interval so it still yields the 3000ms default, not the 1000ms floor", () => {
    const c = toConnection({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: "" });
    expect(c.pollIntervalSeconds).toBe("");
    expect(pollIntervalMs(c)).toBe(3000);
  });

  it("preserves an absent interval so it yields the 3000ms default", () => {
    const c = toConnection({ baseUrl: "https://x", apiToken: "t" });
    expect(c.pollIntervalSeconds).toBeUndefined();
    expect(pollIntervalMs(c)).toBe(3000);
  });

  it("produces a connection that makeClient accepts once baseUrl and token are present", () => {
    expect(makeClient(toConnection({ baseUrl: "https://x", apiToken: "t" }))).not.toBeNull();
    expect(makeClient(toConnection({}))).toBeNull();
  });
});
