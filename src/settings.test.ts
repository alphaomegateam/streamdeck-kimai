import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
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
  it("accepts an uppercase scheme", () => {
    // WHATWG URL parsing lowercases the scheme, so HTTPS://host fetches fine.
    expect(validateConnection({ baseUrl: "HTTPS://x", apiToken: "t", pollIntervalSeconds: 3 })).toBeNull();
  });
});

describe("Property Inspector URL pattern agrees with validateConnection", () => {
  // The four panels carry an HTML `pattern` on the base-URL field. The attribute has no
  // case-insensitive flag, so a plain `https://.+` marks HTTPS://host invalid in the UI
  // while the plugin happily accepts it. This locks the two checks together.
  const uiDir = fileURLToPath(new URL("../co.alphaomegateam.kimai.sdPlugin/ui/", import.meta.url));
  const panels = readdirSync(uiDir).filter((f) => f.startsWith("inspector-") && f.endsWith(".html"));

  it("finds all four inspector panels", () => {
    expect(panels).toHaveLength(4);
  });

  it.each(panels)("%s accepts both https:// and HTTPS://", (panel) => {
    const html = readFileSync(join(uiDir, panel), "utf8");

    // Target the baseUrl field's own tag, not merely the file's first `pattern=`: other
    // numeric fields (`pollIntervalSeconds`, and the Current panel's `charsPerLine`) carry
    // patterns too, and one of them appearing earlier in the markup must not silently point
    // this assertion at the wrong element.
    const field = /<sdpi-textfield[^>]*\ssetting="baseUrl"[^>]*>/.exec(html);
    expect(field, `${panel} has no baseUrl textfield`).not.toBeNull();
    const match = /pattern="([^"]+)"/.exec(field![0]);
    expect(match, `${panel} has no pattern attribute on baseUrl`).not.toBeNull();

    // The HTML pattern attribute is implicitly anchored to the whole value.
    const re = new RegExp(`^(?:${match![1]})$`, "v");
    for (const url of ["https://kimai.example.com", "HTTPS://kimai.example.com"]) {
      expect(re.test(url), `${panel} rejects ${url}`).toBe(true);
      expect(validateConnection({ baseUrl: url, apiToken: "t", pollIntervalSeconds: 3 })).toBeNull();
    }
    expect(re.test("http://kimai.example.com"), `${panel} accepts plain http`).toBe(false);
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
