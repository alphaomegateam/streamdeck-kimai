import { describe, it, expect } from "vitest";
import { validateConnection, makeClient, pollIntervalMs } from "./settings";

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
    expect(
      pollIntervalMs({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: "10" as unknown as number }),
    ).toBe(10000);
  });
  it("defaults to 3000 for an untouched Property Inspector field (empty string or null)", () => {
    expect(
      pollIntervalMs({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: "" as unknown as number }),
    ).toBe(3000);
    expect(
      pollIntervalMs({ baseUrl: "https://x", apiToken: "t", pollIntervalSeconds: null as unknown as number }),
    ).toBe(3000);
  });
});
