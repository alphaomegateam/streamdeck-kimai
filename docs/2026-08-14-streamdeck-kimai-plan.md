# Stream Deck ↔ Kimai Plugin — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a generic, open-source Elgato Stream Deck plugin that starts, stops, toggles, and displays Kimai time-tracking timers, fully configurable through the Stream Deck app UI.

**Architecture:** A single `@elgato/streamdeck` (SDK v2, TypeScript) plugin. A thin `KimaiClient` wraps the Kimai REST API; a single shared `ActiveTimerPoller` fetches the running timer once per interval and broadcasts to all visible keys (one-poller-many-subscribers). Four `SingletonAction` classes (start/stop/current/toggle) delegate their behavior to pure, unit-tested decision/format functions so the Elgato WebSocket runtime never needs mocking.

**Tech Stack:** TypeScript, Node.js 24+, `@elgato/streamdeck` v2, `@elgato/cli`, Rollup (bundling), Vitest (tests), `sdpi-components` (Property Inspector UI).

**Spec:** `docs/2026-08-14-streamdeck-kimai-design.md` (read it alongside this plan).

## Global Constraints

- **SDK:** `@elgato/streamdeck` v2.x; `manifest.json` `SDKVersion: 2`.
- **Runtime floor:** Stream Deck app **7.1+**; Node.js **24+**.
- **Plugin UUID:** `co.alphaomegateam.kimai`. Action UUIDs: `co.alphaomegateam.kimai.start`, `.stop`, `.current`, `.toggle`. These are permanent — never rename post-publish.
- **Auth:** Kimai REST API, `Authorization: Bearer <token>` only (no legacy header auth).
- **Timesheet `begin` format:** HTML5 `YYYY-MM-DDTHH:mm:ss` (local, no offset suffix).
- **License:** MIT. **Author:** Alpha Omega Team.
- **Credential rule:** the API token lives ONLY in global plugin settings, never in per-action settings.
- **Test rhythm:** every logic task is TDD (failing test first). Commit after each task.

---

## File Structure

```
streamdeck-kimai/
├── LICENSE                         # MIT
├── README.md
├── package.json
├── tsconfig.json
├── rollup.config.mjs
├── vitest.config.ts
├── docs/                           # spec + this plan
├── src/
│   ├── plugin.ts                   # entry: register actions, start poller, PI wiring
│   ├── kimai/
│   │   ├── types.ts                # Kimai + internal state types
│   │   ├── client.ts               # KimaiClient (REST wrapper)
│   │   └── client.test.ts
│   ├── state/
│   │   ├── poller.ts               # ActiveTimerPoller + toActiveState + elapsedHHMM
│   │   └── poller.test.ts
│   ├── settings.ts                 # global connection settings + client factory
│   ├── settings.test.ts
│   ├── logic.ts                    # decideToggle, formatDisplay (pure)
│   ├── logic.test.ts
│   └── actions/
│       ├── start.ts
│       ├── stop.ts
│       ├── current.ts
│       └── toggle.ts
├── ui/
│   ├── connection.js               # shared PI connection component
│   ├── inspector-start.html
│   ├── inspector-toggle.html
│   └── inspector-current.html
└── co.alphaomegateam.kimai.sdPlugin/
    ├── manifest.json
    ├── bin/                        # rollup output (gitignored)
    ├── imgs/                       # action + key icons
    ├── ui/                         # copied PI html/js
    └── logs/                       # runtime logs (gitignored)
```

---

## Task 1: Repo scaffold, tooling, and a green test runner

**Files:**
- Create: `LICENSE`, `README.md`, `.gitignore`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `rollup.config.mjs`
- Create: `src/smoke.test.ts` (temporary sanity test, deleted in Task 2)

**Interfaces:**
- Produces: a working `npm test` (Vitest) and `npm run build` (Rollup → `.sdPlugin/bin/plugin.js`).

- [ ] **Step 1: Initialize git and ignore build artifacts**

```bash
cd ~/Documents/code-projects/streamdeck-kimai
git init
printf '%s\n' 'node_modules/' 'co.alphaomegateam.kimai.sdPlugin/bin/' 'co.alphaomegateam.kimai.sdPlugin/logs/' '*.streamDeckPlugin' '.DS_Store' > .gitignore
```

- [ ] **Step 2: Add the MIT LICENSE**

Create `LICENSE` with the standard MIT text, `Copyright (c) 2026 Alpha Omega Team`.

- [ ] **Step 3: Create `package.json`**

```json
{
  "name": "streamdeck-kimai",
  "version": "0.1.0",
  "description": "Control and view Kimai time-tracking timers from an Elgato Stream Deck.",
  "type": "module",
  "license": "MIT",
  "author": "Alpha Omega Team",
  "engines": { "node": ">=24" },
  "scripts": {
    "build": "rollup -c",
    "watch": "rollup -c -w",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "@elgato/streamdeck": "^2.1.0"
  },
  "devDependencies": {
    "@elgato/cli": "^1.7.0",
    "@rollup/plugin-commonjs": "^28.0.0",
    "@rollup/plugin-node-resolve": "^15.0.0",
    "@rollup/plugin-typescript": "^12.0.0",
    "@types/node": "^24.0.0",
    "rollup": "^4.0.0",
    "tslib": "^2.6.0",
    "typescript": "^5.6.0",
    "vitest": "^2.0.0"
  }
}
```

- [ ] **Step 4: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ES2022",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "co.alphaomegateam.kimai.sdPlugin/bin",
    "rootDir": "src"
  },
  "include": ["src/**/*.ts"],
  "exclude": ["**/*.test.ts"]
}
```

- [ ] **Step 5: Create `rollup.config.mjs`**

```js
import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";

export default {
  input: "src/plugin.ts",
  output: {
    file: "co.alphaomegateam.kimai.sdPlugin/bin/plugin.js",
    format: "es",
    sourcemap: true,
  },
  external: ["ws"],
  plugins: [typescript(), nodeResolve({ browser: false }), commonjs()],
};
```

- [ ] **Step 6: Create `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "node", include: ["src/**/*.test.ts"] } });
```

- [ ] **Step 7: Write a temporary smoke test**

```ts
// src/smoke.test.ts
import { describe, it, expect } from "vitest";
describe("toolchain", () => {
  it("runs vitest", () => { expect(1 + 1).toBe(2); });
});
```

- [ ] **Step 8: Install deps and run the test**

Run: `npm install && npm test`
Expected: 1 passing test.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "chore: scaffold plugin project (tooling, MIT license, test runner)"
```

---

## Task 2: Kimai types + `KimaiClient.getActive()` + URL normalization

**Files:**
- Create: `src/kimai/types.ts`, `src/kimai/client.ts`, `src/kimai/client.test.ts`
- Delete: `src/smoke.test.ts`

**Interfaces:**
- Produces:
  - `normalizeBaseUrl(url: string): string`
  - `class KimaiClient { constructor(baseUrl: string, token: string, fetchImpl?: typeof fetch); getActive(): Promise<KimaiActiveTimesheet[]> }`
  - Types `KimaiCustomer`, `KimaiProject`, `KimaiActivity`, `KimaiActiveTimesheet`, `ActiveTimerState`.

- [ ] **Step 1: Define the types**

```ts
// src/kimai/types.ts
export interface KimaiCustomer { id: number; name: string; }
export interface KimaiProject { id: number; name: string; customer?: KimaiCustomer; visible?: boolean; }
export interface KimaiActivity { id: number; name: string; project?: number | null; visible?: boolean; }
export interface KimaiActiveTimesheet {
  id: number;
  begin: string;              // ISO 8601
  project: KimaiProject;      // expanded (has nested customer)
  activity: KimaiActivity;    // expanded
  description?: string | null;
}
/** Flattened, UI-friendly snapshot of the running timer. */
export interface ActiveTimerState {
  id: number;
  begin: string;
  customerName: string;
  projectName: string;
  activityName: string;
  projectId: number;
  activityId: number;
}
```

- [ ] **Step 2: Write the failing test for `normalizeBaseUrl`**

```ts
// src/kimai/client.test.ts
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
```

- [ ] **Step 3: Run it, expect failure**

Run: `npx vitest run src/kimai/client.test.ts`
Expected: FAIL — `client.ts` / `normalizeBaseUrl` not found.

- [ ] **Step 4: Implement `normalizeBaseUrl` + client skeleton**

```ts
// src/kimai/client.ts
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
```

- [ ] **Step 5: Run, expect pass**

Run: `npx vitest run src/kimai/client.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Add a failing test for `getActive()` (auth header + parse)**

```ts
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
```

- [ ] **Step 7: Run, expect pass** (implementation already covers it)

Run: `npx vitest run src/kimai/client.test.ts`
Expected: PASS (4 tests). If the header assertion fails on shape, adjust the test to read `fetchMock.mock.calls[0][1].headers`.

- [ ] **Step 8: Delete the smoke test and commit**

```bash
git rm src/smoke.test.ts
git add -A
git commit -m "feat(kimai): KimaiClient with getActive + url normalization"
```

---

## Task 3: `KimaiClient` list methods (`listProjects`, `listActivities`, `ping`)

**Files:**
- Modify: `src/kimai/client.ts`, `src/kimai/client.test.ts`

**Interfaces:**
- Produces: `listProjects(): Promise<KimaiProject[]>`, `listActivities(projectId: number): Promise<KimaiActivity[]>`, `ping(): Promise<boolean>`.
- Consumes: `KimaiClient` from Task 2.

- [ ] **Step 1: Write failing tests**

```ts
describe("KimaiClient list methods", () => {
  const ok = (data: unknown) => vi.fn(async () => new Response(JSON.stringify(data), { status: 200 }));

  it("listProjects hits /api/projects?visible=1", async () => {
    const f = ok([{ id: 2, name: "Loxo" }]);
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    const projects = await c.listProjects();
    expect(f.mock.calls[0][0]).toBe("https://t.example.com/api/projects?visible=1");
    expect(projects[0].name).toBe("Loxo");
  });

  it("listActivities filters by project and includes globals", async () => {
    const f = ok([{ id: 9, name: "Dev" }]);
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    await c.listActivities(2);
    expect(f.mock.calls[0][0]).toBe("https://t.example.com/api/activities?project=2&globals=true&visible=1");
  });

  it("ping returns true on success", async () => {
    const c = new KimaiClient("https://t.example.com", "t", ok({ version: "2.x" }) as unknown as typeof fetch);
    expect(await c.ping()).toBe(true);
  });

  it("ping returns false on failure", async () => {
    const f = vi.fn(async () => new Response("x", { status: 500 }));
    const c = new KimaiClient("https://t.example.com", "t", f as unknown as typeof fetch);
    expect(await c.ping()).toBe(false);
  });
});
```

- [ ] **Step 2: Run, expect failure** (methods not defined)

Run: `npx vitest run src/kimai/client.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the methods**

```ts
// add imports
import type { KimaiActiveTimesheet, KimaiProject, KimaiActivity } from "./types";

// inside KimaiClient:
listProjects(): Promise<KimaiProject[]> {
  return this.request<KimaiProject[]>("/api/projects?visible=1");
}

listActivities(projectId: number): Promise<KimaiActivity[]> {
  return this.request<KimaiActivity[]>(`/api/activities?project=${projectId}&globals=true&visible=1`);
}

async ping(): Promise<boolean> {
  try { await this.request("/api/version"); return true; }
  catch { return false; }
}
```

- [ ] **Step 4: Run, expect pass**

Run: `npx vitest run src/kimai/client.test.ts`
Expected: PASS.

> **Build-time verification:** confirm `visible`/`globals` param names against the live Kimai (spec §16). If they differ, update here + the test together.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(kimai): listProjects, listActivities, ping"
```

---

## Task 4: `KimaiClient` write methods (`start`, `stop`)

**Files:**
- Modify: `src/kimai/client.ts`, `src/kimai/client.test.ts`

**Interfaces:**
- Produces:
  - `start(input: { project: number; activity: number; begin: string; description?: string; tags?: string }): Promise<KimaiActiveTimesheet>`
  - `stop(id: number): Promise<void>`

- [ ] **Step 1: Write failing tests**

```ts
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
```

- [ ] **Step 2: Run, expect failure**

Run: `npx vitest run src/kimai/client.test.ts` → FAIL.

- [ ] **Step 3: Implement**

```ts
// inside KimaiClient:
start(input: { project: number; activity: number; begin: string; description?: string; tags?: string }): Promise<KimaiActiveTimesheet> {
  return this.request<KimaiActiveTimesheet>("/api/timesheets", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

async stop(id: number): Promise<void> {
  await this.request<void>(`/api/timesheets/${id}/stop`, { method: "PATCH" });
}
```

- [ ] **Step 4: Run, expect pass**

Run: `npx vitest run src/kimai/client.test.ts` → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(kimai): start and stop timesheets"
```

---

## Task 5: Settings module (global connection + client factory)

**Files:**
- Create: `src/settings.ts`, `src/settings.test.ts`

**Interfaces:**
- Produces:
  - `interface ConnectionSettings { baseUrl: string; apiToken: string; pollIntervalSeconds: number }`
  - `validateConnection(c: Partial<ConnectionSettings> | undefined): string | null` (returns error message or null)
  - `makeClient(c: ConnectionSettings | undefined, fetchImpl?: typeof fetch): KimaiClient | null`
  - `pollIntervalMs(c: ConnectionSettings | undefined): number` (clamped, default 3000, min 1000)

- [ ] **Step 1: Write failing tests**

```ts
// src/settings.test.ts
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
});
```

- [ ] **Step 2: Run, expect failure**

Run: `npx vitest run src/settings.test.ts` → FAIL.

- [ ] **Step 3: Implement**

```ts
// src/settings.ts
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
  const secs = c?.pollIntervalSeconds ?? 3;
  return Math.max(1000, (Number.isFinite(secs) ? secs : 3) * 1000);
}
```

- [ ] **Step 4: Run, expect pass** → `npx vitest run src/settings.test.ts` → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: connection settings validation + client factory"
```

---

## Task 6: `ActiveTimerPoller` + `toActiveState` + `elapsedHHMM`

**Files:**
- Create: `src/state/poller.ts`, `src/state/poller.test.ts`

**Interfaces:**
- Produces:
  - `toActiveState(ts: KimaiActiveTimesheet | undefined): ActiveTimerState | null`
  - `elapsedHHMM(beginIso: string, nowMs: number): string`
  - `type PollerSubscriber = (state: ActiveTimerState | null, error: Error | null) => void`
  - `class ActiveTimerPoller { constructor(getClient: () => KimaiClient | null, opts?: { intervalMs?: number; nowMs?: () => number }); subscribe(fn: PollerSubscriber): () => void; start(): void; stop(): void; tickOnce(): Promise<void> }`
- Consumes: `KimaiClient` (Task 2), types (Task 2).

- [ ] **Step 1: Failing tests for the pure helpers**

```ts
// src/state/poller.test.ts
import { describe, it, expect, vi } from "vitest";
import { toActiveState, elapsedHHMM, ActiveTimerPoller } from "./poller";

describe("toActiveState", () => {
  it("flattens an expanded timesheet", () => {
    const s = toActiveState({ id: 5, begin: "2026-08-14T09:00:00", project: { id: 2, name: "Loxo", customer: { id: 1, name: "Creative People" } }, activity: { id: 9, name: "Dev" } });
    expect(s).toEqual({ id: 5, begin: "2026-08-14T09:00:00", customerName: "Creative People", projectName: "Loxo", activityName: "Dev", projectId: 2, activityId: 9 });
  });
  it("returns null for no timer", () => { expect(toActiveState(undefined)).toBeNull(); });
});

describe("elapsedHHMM", () => {
  it("formats elapsed as H:MM", () => {
    const begin = "2026-08-14T09:00:00";
    const now = new Date("2026-08-14T10:05:00").getTime();
    expect(elapsedHHMM(begin, now)).toBe("1:05");
  });
});
```

- [ ] **Step 2: Run, expect failure** → FAIL.

- [ ] **Step 3: Implement helpers + poller**

```ts
// src/state/poller.ts
import type { KimaiClient } from "../kimai/client";
import type { KimaiActiveTimesheet, ActiveTimerState } from "../kimai/types";

export function toActiveState(ts: KimaiActiveTimesheet | undefined): ActiveTimerState | null {
  if (!ts) return null;
  return {
    id: ts.id,
    begin: ts.begin,
    customerName: ts.project.customer?.name ?? "",
    projectName: ts.project.name,
    activityName: ts.activity?.name ?? "",
    projectId: ts.project.id,
    activityId: ts.activity?.id ?? 0,
  };
}

export function elapsedHHMM(beginIso: string, nowMs: number): string {
  const ms = Math.max(0, nowMs - new Date(beginIso).getTime());
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

export type PollerSubscriber = (state: ActiveTimerState | null, error: Error | null) => void;

export class ActiveTimerPoller {
  private subs = new Set<PollerSubscriber>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly intervalMs: number;
  private readonly nowMs: () => number;
  private failures = 0;

  constructor(private readonly getClient: () => KimaiClient | null, opts?: { intervalMs?: number; nowMs?: () => number }) {
    this.intervalMs = opts?.intervalMs ?? 3000;
    this.nowMs = opts?.nowMs ?? (() => Date.now());
  }

  subscribe(fn: PollerSubscriber): () => void {
    this.subs.add(fn);
    if (this.subs.size === 1) this.start();
    return () => {
      this.subs.delete(fn);
      if (this.subs.size === 0) this.stop();
    };
  }

  start(): void {
    if (this.timer) return;
    const loop = async () => {
      await this.tickOnce();
      const backoff = this.failures > 0 ? Math.min(this.intervalMs * 2 ** this.failures, 30000) : this.intervalMs;
      this.timer = setTimeout(loop, backoff);
    };
    void loop();
  }

  stop(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
  }

  async tickOnce(): Promise<void> {
    const client = this.getClient();
    if (!client) { this.emit(null, new Error("No Kimai connection configured.")); return; }
    try {
      const active = await client.getActive();
      this.failures = 0;
      this.emit(toActiveState(active[0]), null);
    } catch (err) {
      this.failures++;
      this.emit(null, err as Error);
    }
  }

  private emit(state: ActiveTimerState | null, err: Error | null): void {
    for (const fn of this.subs) fn(state, err);
  }
}
```

- [ ] **Step 4: Run, expect pass** → PASS.

- [ ] **Step 5: Add a failing test for subscribe→tick→backoff behavior**

```ts
describe("ActiveTimerPoller.tickOnce", () => {
  it("emits flattened state on success and resets failures", async () => {
    const client = { getActive: vi.fn(async () => [{ id: 5, begin: "2026-08-14T09:00:00", project: { id: 2, name: "Loxo", customer: { id: 1, name: "CP" } }, activity: { id: 9, name: "Dev" } }]) };
    const p = new ActiveTimerPoller(() => client as never);
    const seen: unknown[] = [];
    p.subscribe((s) => seen.push(s)); // starts the loop
    p.stop();                          // stop the interval; drive manually
    await p.tickOnce();
    expect((seen.at(-1) as ActiveTimerState).customerName).toBe("CP");
  });

  it("emits (null, error) when no client is configured", async () => {
    const p = new ActiveTimerPoller(() => null);
    let err: Error | null = null;
    const un = p.subscribe((_s, e) => { err = e; });
    p.stop();
    await p.tickOnce();
    un();
    expect(err).toBeInstanceOf(Error);
  });
});
```

- [ ] **Step 6: Run, expect pass** → PASS. (If the auto-start loop races the manual `tickOnce`, the `p.stop()` before the assertion keeps it deterministic.)

- [ ] **Step 7: Commit**

```bash
git add -A && git commit -m "feat(state): ActiveTimerPoller with flatten + elapsed + backoff"
```

---

## Task 7: Pure action logic (`decideToggle`, `formatDisplay`)

**Files:**
- Create: `src/logic.ts`, `src/logic.test.ts`

**Interfaces:**
- Produces:
  - `type ToggleDecision = "start" | "stop" | "noop"`
  - `decideToggle(active: ActiveTimerState | null, cfg: { projectId: number; activityId: number }): ToggleDecision`
  - `interface DisplayFields { customer: boolean; project: boolean; activity: boolean; elapsed: boolean }`
  - `formatDisplay(state: ActiveTimerState | null, opts: { fields: DisplayFields; nowMs: number; idleText: string }): string`
- Consumes: `ActiveTimerState` (Task 2), `elapsedHHMM` (Task 6).

- [ ] **Step 1: Failing tests**

```ts
// src/logic.test.ts
import { describe, it, expect } from "vitest";
import { decideToggle, formatDisplay } from "./logic";

describe("decideToggle", () => {
  const cfg = { projectId: 2, activityId: 9 };
  it("starts when idle", () => { expect(decideToggle(null, cfg)).toBe("start"); });
  it("stops when the running timer matches this key", () => {
    expect(decideToggle({ id: 5, begin: "x", customerName: "", projectName: "", activityName: "", projectId: 2, activityId: 9 }, cfg)).toBe("stop");
  });
  it("starts (replacing) when a different timer runs", () => {
    expect(decideToggle({ id: 5, begin: "x", customerName: "", projectName: "", activityName: "", projectId: 3, activityId: 9 }, cfg)).toBe("start");
  });
});

describe("formatDisplay", () => {
  const state = { id: 5, begin: "2026-08-14T09:00:00", customerName: "CP", projectName: "Loxo", activityName: "Dev", projectId: 2, activityId: 9 };
  const now = new Date("2026-08-14T10:30:00").getTime();
  it("joins the selected fields on separate lines", () => {
    expect(formatDisplay(state, { fields: { customer: true, project: true, activity: false, elapsed: true }, nowMs: now, idleText: "—" }))
      .toBe("CP\nLoxo\n1:30");
  });
  it("shows idle text when nothing runs", () => {
    expect(formatDisplay(null, { fields: { customer: true, project: false, activity: false, elapsed: true }, nowMs: now, idleText: "Idle" })).toBe("Idle");
  });
});
```

- [ ] **Step 2: Run, expect failure** → FAIL.

- [ ] **Step 3: Implement**

```ts
// src/logic.ts
import type { ActiveTimerState } from "./kimai/types";
import { elapsedHHMM } from "./state/poller";

export type ToggleDecision = "start" | "stop" | "noop";

export function decideToggle(active: ActiveTimerState | null, cfg: { projectId: number; activityId: number }): ToggleDecision {
  if (active && active.projectId === cfg.projectId && active.activityId === cfg.activityId) return "stop";
  return "start";
}

export interface DisplayFields { customer: boolean; project: boolean; activity: boolean; elapsed: boolean; }

export function formatDisplay(
  state: ActiveTimerState | null,
  opts: { fields: DisplayFields; nowMs: number; idleText: string },
): string {
  if (!state) return opts.idleText;
  const lines: string[] = [];
  if (opts.fields.customer) lines.push(state.customerName);
  if (opts.fields.project) lines.push(state.projectName);
  if (opts.fields.activity) lines.push(state.activityName);
  if (opts.fields.elapsed) lines.push(elapsedHHMM(state.begin, opts.nowMs));
  return lines.filter(Boolean).join("\n") || opts.idleText;
}
```

- [ ] **Step 4: Run, expect pass** → PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: pure toggle + display-format logic"
```

---

## Task 8: `manifest.json` with four actions

**Files:**
- Create: `co.alphaomegateam.kimai.sdPlugin/manifest.json`

**Interfaces:**
- Produces: the plugin manifest declaring UUID `co.alphaomegateam.kimai` and the four actions with their PI paths + states.

- [ ] **Step 1: Write the manifest**

```json
{
  "$schema": "https://schemas.elgato.com/streamdeck/plugins/manifest.json",
  "Name": "Kimai Timers",
  "Version": "0.1.0.0",
  "Author": "Alpha Omega Team",
  "UUID": "co.alphaomegateam.kimai",
  "Icon": "imgs/plugin/category",
  "Description": "Start, stop, toggle, and view Kimai time-tracking timers.",
  "SDKVersion": 2,
  "Software": { "MinimumVersion": "7.1" },
  "OS": [
    { "Platform": "mac", "MinimumVersion": "13" },
    { "Platform": "windows", "MinimumVersion": "10" }
  ],
  "Nodejs": { "Version": "24", "Debug": "enabled" },
  "CodePath": "bin/plugin.js",
  "Category": "Kimai Timers",
  "CategoryIcon": "imgs/plugin/category",
  "Actions": [
    {
      "Name": "Start Timer",
      "UUID": "co.alphaomegateam.kimai.start",
      "Icon": "imgs/actions/start",
      "PropertyInspectorPath": "ui/inspector-start.html",
      "States": [{ "Image": "imgs/actions/start", "TitleAlignment": "bottom" }]
    },
    {
      "Name": "Stop Timer",
      "UUID": "co.alphaomegateam.kimai.stop",
      "Icon": "imgs/actions/stop",
      "PropertyInspectorPath": "ui/inspector-connection.html",
      "States": [
        { "Image": "imgs/actions/stop-active" },
        { "Image": "imgs/actions/stop-idle" }
      ]
    },
    {
      "Name": "Current Timer",
      "UUID": "co.alphaomegateam.kimai.current",
      "Icon": "imgs/actions/current",
      "PropertyInspectorPath": "ui/inspector-current.html",
      "States": [{ "Image": "imgs/actions/current", "TitleAlignment": "middle" }]
    },
    {
      "Name": "Toggle Timer",
      "UUID": "co.alphaomegateam.kimai.toggle",
      "Icon": "imgs/actions/toggle",
      "PropertyInspectorPath": "ui/inspector-toggle.html",
      "States": [
        { "Image": "imgs/actions/toggle-idle" },
        { "Image": "imgs/actions/toggle-running" }
      ]
    }
  ]
}
```

- [ ] **Step 2: Commit**

```bash
git add -A && git commit -m "feat: plugin manifest with four actions"
```

> Icons referenced here are created in Task 13; the manifest can be committed first since packaging happens later.

---

## Task 9: Plugin entry + shared runtime (poller singleton, global settings, Stop action)

**Files:**
- Create: `src/plugin.ts`, `src/actions/stop.ts`, `src/runtime.ts`

**Interfaces:**
- Produces:
  - `src/runtime.ts`: `getPoller(): ActiveTimerPoller`, `getConnection(): Promise<ConnectionSettings | undefined>`, `clientFactory(): KimaiClient | null`
  - `StopTimerAction` registered under `co.alphaomegateam.kimai.stop`
- Consumes: `ActiveTimerPoller`, `makeClient`, `pollIntervalMs`, `KimaiClient`.

- [ ] **Step 1: Create the shared runtime**

```ts
// src/runtime.ts
import streamDeck from "@elgato/streamdeck";
import { ActiveTimerPoller } from "./state/poller";
import { makeClient, pollIntervalMs, type ConnectionSettings } from "./settings";

let cachedConnection: ConnectionSettings | undefined;

export async function refreshConnection(): Promise<void> {
  cachedConnection = (await streamDeck.settings.getGlobalSettings<{ connection?: ConnectionSettings }>()).connection;
}

export function clientFactory() {
  return makeClient(cachedConnection);
}

let poller: ActiveTimerPoller | null = null;
export function getPoller(): ActiveTimerPoller {
  if (!poller) poller = new ActiveTimerPoller(clientFactory, { intervalMs: pollIntervalMs(cachedConnection) });
  return poller;
}

export function currentConnection(): ConnectionSettings | undefined {
  return cachedConnection;
}
```

- [ ] **Step 2: Implement the Stop action**

```ts
// src/actions/stop.ts
import { action, SingletonAction, type WillAppearEvent, type WillDisappearEvent, type KeyDownEvent } from "@elgato/streamdeck";
import { getPoller, clientFactory } from "../runtime";
import type { ActiveTimerState } from "../kimai/types";

@action({ UUID: "co.alphaomegateam.kimai.stop" })
export class StopTimerAction extends SingletonAction {
  private latest: ActiveTimerState | null = null;
  private unsub?: () => void;

  override onWillAppear(ev: WillAppearEvent): void {
    this.unsub = getPoller().subscribe((state) => {
      this.latest = state;
      void ev.action.setState(state ? 0 : 1); // 0 = active, 1 = idle
    });
  }
  override onWillDisappear(_ev: WillDisappearEvent): void { this.unsub?.(); }

  override async onKeyDown(ev: KeyDownEvent): Promise<void> {
    const client = clientFactory();
    if (!client || !this.latest) { await ev.action.showAlert(); return; }
    try { await client.stop(this.latest.id); await ev.action.showOk(); }
    catch { await ev.action.showAlert(); }
  }
}
```

- [ ] **Step 3: Wire the entry point**

```ts
// src/plugin.ts
import streamDeck from "@elgato/streamdeck";
import { refreshConnection } from "./runtime";
import { StopTimerAction } from "./actions/stop";
// (Start/Current/Toggle imported in later tasks)

await refreshConnection();
streamDeck.settings.onDidReceiveGlobalSettings(async () => { await refreshConnection(); });

streamDeck.actions.registerAction(new StopTimerAction());

streamDeck.connect();
```

- [ ] **Step 4: Build to verify it compiles**

Run: `npm run build`
Expected: `co.alphaomegateam.kimai.sdPlugin/bin/plugin.js` produced, no TS errors.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat: plugin runtime, global-settings wiring, Stop action"
```

> **Note on SDK method names:** `registerAction`, `setState`, `showOk`, `showAlert`, `getGlobalSettings`, `onDidReceiveGlobalSettings` are the v2 SDK surface. If the installed SDK differs, correct the call site against `node_modules/@elgato/streamdeck` and keep the same behavior. This is the one task where names must be checked against the real SDK.

---

## Task 10: Current Timer (display) action

**Files:**
- Create: `src/actions/current.ts`
- Modify: `src/plugin.ts` (register it)

**Interfaces:**
- Consumes: `getPoller`, `formatDisplay`, `DisplayFields`, `elapsedHHMM`.
- Per-action settings: `{ fields: DisplayFields; idleText: string }`.

- [ ] **Step 1: Implement the action**

```ts
// src/actions/current.ts
import { action, SingletonAction, type WillAppearEvent, type WillDisappearEvent } from "@elgato/streamdeck";
import { getPoller } from "../runtime";
import { formatDisplay, type DisplayFields } from "../logic";

type CurrentSettings = { fields?: DisplayFields; idleText?: string };
const DEFAULT_FIELDS: DisplayFields = { customer: true, project: false, activity: false, elapsed: true };

@action({ UUID: "co.alphaomegateam.kimai.current" })
export class CurrentTimerAction extends SingletonAction<CurrentSettings> {
  private unsub?: () => void;

  override async onWillAppear(ev: WillAppearEvent<CurrentSettings>): Promise<void> {
    const settings = ev.payload.settings;
    const fields = settings.fields ?? DEFAULT_FIELDS;
    const idleText = settings.idleText ?? "—";
    this.unsub = getPoller().subscribe((state) => {
      void ev.action.setTitle(formatDisplay(state, { fields, nowMs: Date.now(), idleText }));
    });
  }

  override onWillDisappear(_ev: WillDisappearEvent<CurrentSettings>): void { this.unsub?.(); }
}
```

- [ ] **Step 2: Register it in `plugin.ts`**

```ts
import { CurrentTimerAction } from "./actions/current";
// ...
streamDeck.actions.registerAction(new CurrentTimerAction());
```

- [ ] **Step 3: Build** → `npm run build` → no errors.

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat: Current Timer display action"
```

---

## Task 11: Start + Toggle actions (with PI message handling)

**Files:**
- Create: `src/actions/start.ts`, `src/actions/toggle.ts`
- Modify: `src/plugin.ts`

**Interfaces:**
- Consumes: `clientFactory`, `getPoller`, `decideToggle`, `KimaiClient.start/stop/listProjects/listActivities`.
- Per-action settings (both): `{ projectId: number; projectLabel?: string; activityId: number; activityLabel?: string; description?: string; tags?: string; stopRunningFirst?: boolean }`.
- PI messaging contract (consumed by Task 12): plugin handles `onSendToPlugin` events `{ event: "getProjects" }` and `{ event: "getActivities", projectId }`, replying via `sendToPropertyInspector` with `{ event: "projects" | "activities", items: {label,value}[] }`.

- [ ] **Step 1: Implement a shared helper for the PI datasource**

```ts
// add to src/runtime.ts
import type { JsonObject } from "@elgato/streamdeck";

export async function handlePiDatasource(payload: JsonObject): Promise<{ event: string; items: { label: string; value: number }[] } | null> {
  const client = clientFactory();
  if (!client) return null;
  if (payload.event === "getProjects") {
    const projects = await client.listProjects();
    return { event: "projects", items: projects.map((p) => ({ label: p.customer ? `${p.customer.name} — ${p.name}` : p.name, value: p.id })) };
  }
  if (payload.event === "getActivities" && typeof payload.projectId === "number") {
    const acts = await client.listActivities(payload.projectId);
    return { event: "activities", items: acts.map((a) => ({ label: a.name, value: a.id })) };
  }
  return null;
}

function nowLocalIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
export { nowLocalIso };
```

- [ ] **Step 2: Implement the Start action**

```ts
// src/actions/start.ts
import { action, SingletonAction, type KeyDownEvent, type SendToPluginEvent, type JsonObject } from "@elgato/streamdeck";
import streamDeck from "@elgato/streamdeck";
import { clientFactory, getPoller, handlePiDatasource, nowLocalIso } from "../runtime";

type StartSettings = { projectId?: number; activityId?: number; description?: string; tags?: string; stopRunningFirst?: boolean };

@action({ UUID: "co.alphaomegateam.kimai.start" })
export class StartTimerAction extends SingletonAction<StartSettings> {
  override async onKeyDown(ev: KeyDownEvent<StartSettings>): Promise<void> {
    const s = ev.payload.settings;
    const client = clientFactory();
    if (!client || !s.projectId || !s.activityId) { await ev.action.showAlert(); return; }
    try {
      if (s.stopRunningFirst !== false) {
        const active = (await client.getActive())[0];
        if (active) await client.stop(active.id);
      }
      await client.start({ project: s.projectId, activity: s.activityId, begin: nowLocalIso(), description: s.description, tags: s.tags });
      await getPoller().tickOnce();
      await ev.action.showOk();
    } catch { await ev.action.showAlert(); }
  }

  override async onSendToPlugin(ev: SendToPluginEvent<JsonObject, StartSettings>): Promise<void> {
    const reply = await handlePiDatasource(ev.payload);
    if (reply) await streamDeck.ui.current?.sendToPropertyInspector(reply);
  }
}
```

- [ ] **Step 3: Implement the Toggle action**

```ts
// src/actions/toggle.ts
import { action, SingletonAction, type KeyDownEvent, type WillAppearEvent, type WillDisappearEvent, type SendToPluginEvent, type JsonObject } from "@elgato/streamdeck";
import streamDeck from "@elgato/streamdeck";
import { clientFactory, getPoller, handlePiDatasource, nowLocalIso } from "../runtime";
import { decideToggle } from "../logic";
import type { ActiveTimerState } from "../kimai/types";

type ToggleSettings = { projectId?: number; activityId?: number; description?: string; tags?: string };

@action({ UUID: "co.alphaomegateam.kimai.toggle" })
export class ToggleTimerAction extends SingletonAction<ToggleSettings> {
  private latest: ActiveTimerState | null = null;
  private unsub?: () => void;

  override onWillAppear(ev: WillAppearEvent<ToggleSettings>): void {
    const s = ev.payload.settings;
    this.unsub = getPoller().subscribe((state) => {
      this.latest = state;
      const mine = !!state && state.projectId === s.projectId && state.activityId === s.activityId;
      void ev.action.setState(mine ? 1 : 0); // 1 = running(mine), 0 = idle
    });
  }
  override onWillDisappear(_ev: WillDisappearEvent<ToggleSettings>): void { this.unsub?.(); }

  override async onKeyDown(ev: KeyDownEvent<ToggleSettings>): Promise<void> {
    const s = ev.payload.settings;
    const client = clientFactory();
    if (!client || !s.projectId || !s.activityId) { await ev.action.showAlert(); return; }
    const decision = decideToggle(this.latest, { projectId: s.projectId, activityId: s.activityId });
    try {
      if (decision === "stop" && this.latest) {
        await client.stop(this.latest.id);
      } else {
        const active = (await client.getActive())[0];
        if (active) await client.stop(active.id);
        await client.start({ project: s.projectId, activity: s.activityId, begin: nowLocalIso(), description: s.description, tags: s.tags });
      }
      await getPoller().tickOnce();
      await ev.action.showOk();
    } catch { await ev.action.showAlert(); }
  }

  override async onSendToPlugin(ev: SendToPluginEvent<JsonObject, ToggleSettings>): Promise<void> {
    const reply = await handlePiDatasource(ev.payload);
    if (reply) await streamDeck.ui.current?.sendToPropertyInspector(reply);
  }
}
```

- [ ] **Step 4: Register both in `plugin.ts`**

```ts
import { StartTimerAction } from "./actions/start";
import { ToggleTimerAction } from "./actions/toggle";
// ...
streamDeck.actions.registerAction(new StartTimerAction());
streamDeck.actions.registerAction(new ToggleTimerAction());
```

- [ ] **Step 5: Build** → `npm run build` → no errors. Fix any SDK method-name drift against `node_modules/@elgato/streamdeck` (see Task 9 note; `streamDeck.ui.current?.sendToPropertyInspector` is the v2 path for replying to the open PI).

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat: Start and Toggle actions with PI datasource + stop-first"
```

---

## Task 12: Property Inspectors (connection panel + dropdowns + display fields)

**Files:**
- Create: `co.alphaomegateam.kimai.sdPlugin/ui/inspector-connection.html`, `inspector-start.html`, `inspector-toggle.html`, `inspector-current.html`

**Interfaces:**
- Consumes: the PI messaging contract from Task 11 (`getProjects`/`getActivities` → `projects`/`activities`) and global settings `{ connection: ConnectionSettings }`.

- [ ] **Step 0: Vendor sdpi-components locally (no runtime CDN)**

A distributed plugin must not depend on an external CDN at runtime (breaks offline; supply-chain risk — flagged by the SRI security check). Vendor the library into the bundle and reference it with a relative path from every PI file.

```bash
mkdir -p co.alphaomegateam.kimai.sdPlugin/ui/lib
curl -fsSL https://sdpi-components.dev/releases/v4/sdpi-components.js \
  -o co.alphaomegateam.kimai.sdPlugin/ui/lib/sdpi-components.js
```

Every PI file below loads it locally: `<script src="lib/sdpi-components.js"></script>` (NOT the CDN URL). Commit the vendored file so the packaged plugin is self-contained.

- [ ] **Step 1: Connection panel (also the Stop action's PI)**

```html
<!-- ui/inspector-connection.html -->
<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<script src="lib/sdpi-components.js"></script></head>
<body>
  <sdpi-item label="Kimai URL">
    <sdpi-textfield setting="baseUrl" global placeholder="https://time.example.com"></sdpi-textfield>
  </sdpi-item>
  <sdpi-item label="API Token">
    <sdpi-password setting="apiToken" global></sdpi-password>
  </sdpi-item>
  <sdpi-item label="Poll interval (s)">
    <sdpi-textfield setting="pollIntervalSeconds" global default="3"></sdpi-textfield>
  </sdpi-item>
</body></html>
```

> `global` binds these fields to the plugin's global settings under a `connection` object. Confirm the exact sdpi-components attribute for global binding against `sdpi-components.dev` docs during build; if it differs, use its documented global-settings binding — the storage shape must remain `{ connection: { baseUrl, apiToken, pollIntervalSeconds } }` to match `runtime.ts`.

- [ ] **Step 2: Start inspector (connection + project/activity datasource + options)**

```html
<!-- ui/inspector-start.html -->
<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<script src="lib/sdpi-components.js"></script></head>
<body>
  <sdpi-item label="Project">
    <sdpi-select setting="projectId" datasource="getProjects" id="project"></sdpi-select>
  </sdpi-item>
  <sdpi-item label="Activity">
    <sdpi-select setting="activityId" datasource="getActivities" id="activity"></sdpi-select>
  </sdpi-item>
  <sdpi-item label="Description">
    <sdpi-textfield setting="description"></sdpi-textfield>
  </sdpi-item>
  <sdpi-item label="Stop running timer first">
    <sdpi-checkbox setting="stopRunningFirst" checked></sdpi-checkbox>
  </sdpi-item>
  <details><summary>Kimai connection</summary>
    <sdpi-item label="Kimai URL"><sdpi-textfield setting="baseUrl" global></sdpi-textfield></sdpi-item>
    <sdpi-item label="API Token"><sdpi-password setting="apiToken" global></sdpi-password></sdpi-item>
  </details>
  <script>
    // Re-fetch activities when the project changes, passing projectId to the datasource.
    document.getElementById("project").addEventListener("valuechange", (e) => {
      const projectId = Number(e.detail?.value);
      SDPIComponents.streamDeckClient.sendToPlugin({ event: "getActivities", projectId });
    });
  </script>
</body></html>
```

> The `datasource` wiring (how sdpi-components calls the plugin and renders `{label,value}` items) must match the installed sdpi-components v4 API. Verify its datasource contract during build; the plugin already answers `getProjects`/`getActivities` with `{ items: [{label,value}] }` (Task 11), so adapt the PI glue to that shape.

- [ ] **Step 3: Toggle inspector** — copy `inspector-start.html` to `inspector-toggle.html` (identical fields minus `stopRunningFirst`).

- [ ] **Step 4: Current inspector (field checkboxes)**

```html
<!-- ui/inspector-current.html -->
<!DOCTYPE html>
<html><head><meta charset="utf-8" />
<script src="lib/sdpi-components.js"></script></head>
<body>
  <sdpi-item label="Show fields">
    <sdpi-checkbox-list setting="fields">
      <sdpi-checkbox-option value="customer" checked>Client</sdpi-checkbox-option>
      <sdpi-checkbox-option value="project">Project</sdpi-checkbox-option>
      <sdpi-checkbox-option value="activity">Activity</sdpi-checkbox-option>
      <sdpi-checkbox-option value="elapsed" checked>Elapsed</sdpi-checkbox-option>
    </sdpi-checkbox-list>
  </sdpi-item>
  <sdpi-item label="Idle text">
    <sdpi-textfield setting="idleText" default="—"></sdpi-textfield>
  </sdpi-item>
</body></html>
```

> If `sdpi-checkbox-list` stores an array rather than the `{customer,project,activity,elapsed}` object `formatDisplay` expects, add a tiny adapter in `current.ts`'s `onWillAppear` that maps the stored array to the `DisplayFields` object. Keep the stored shape and the consumer in agreement — fix whichever is cheaper, in the same task.

- [ ] **Step 5: Rollup copy of `ui/` into the plugin bundle** — confirm `manifest.json` `PropertyInspectorPath` values resolve (the `ui/` folder already lives inside the `.sdPlugin` dir, so no copy step needed; if you keep source PI files under a top-level `ui/`, add a copy plugin to `rollup.config.mjs`).

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat: property inspectors (connection, start, toggle, current)"
```

---

## Task 13: Icons and key-state art

**Files:**
- Create: `co.alphaomegateam.kimai.sdPlugin/imgs/plugin/category.svg`, `imgs/actions/{start,stop-active,stop-idle,current,toggle-idle,toggle-running}.svg` (+ `@2x` PNG fallbacks if the store requires raster)

- [ ] **Step 1: Create simple, theme-legible SVG icons** — a clock/▶ for start, ■ for stop (red active / grey idle), a live-dot for current, a ⇄ for toggle (grey idle / green running). Keep them monochrome-on-transparent so they read on both deck themes.

- [ ] **Step 2: Build + reload and eyeball** — `npm run build`, then in a dev install confirm each action shows its icon and Stop/Toggle switch states.

- [ ] **Step 3: Commit**

```bash
git add -A && git commit -m "feat: action and category icons with state variants"
```

---

## Task 14: On-device QA, packaging, README, and Marketplace prep

**Files:**
- Modify: `README.md`
- Produce: `co.alphaomegateam.kimai.streamDeckPlugin` (packaged artifact)

- [ ] **Step 1: Dev-install against a real Kimai**

```bash
npm run build
npx streamdeck link co.alphaomegateam.kimai.sdPlugin
npx streamdeck restart co.alphaomegateam.kimai
```

- [ ] **Step 2: Run the manual QA checklist** (record pass/fail in the PR):
  1. Enter URL + token in a Connection panel → Test/behavior confirms auth.
  2. Place **Current** → shows client + elapsed; elapsed ticks each poll; shows idle text when stopped.
  3. Place **Start** (project+activity from dropdowns) → press starts a timer; Current updates within one poll.
  4. Place **Stop** → greyed when idle, active when running; press stops; Current returns to idle.
  5. Place **Toggle** → press starts; icon → running; press again stops; icon → idle.
  6. `stopRunningFirst`: start A, press Start B → A stops, B runs.
  7. Break the token → keys show alert; poller backs off; restore token → recovers.

- [ ] **Step 3: Confirm the two open API behaviors** (spec §16): list-endpoint param names and concurrent-timer auto-stop-vs-reject. Adjust `client.ts` / Start logic + their tests if reality differs; re-run `npm test`.

- [ ] **Step 4: Write the README** — what it is, install, creating a Kimai API token (profile → API access, value shown once), the plaintext-settings disclosure, the four actions, config walkthrough, and a "self-hosted vs kimai.cloud" note.

- [ ] **Step 5: Package**

```bash
npm test && npm run build
npx streamdeck pack co.alphaomegateam.kimai.sdPlugin
```
Expected: `co.alphaomegateam.kimai.streamDeckPlugin` produced.

- [ ] **Step 6: Commit + tag**

```bash
git add -A && git commit -m "docs: README + packaging; v0.1.0 ready for review"
git tag v0.1.0
```

- [ ] **Step 7: Marketplace submission (manual — Andrew)** — create the Maker account/listing, upload the `.streamDeckPlugin`, category "Productivity/Utilities", add screenshots + listing copy, submit for Elgato review. *(Out of scope for the build; listed so the handoff is explicit.)*

---

## Self-Review

**Spec coverage:** §4 architecture → Tasks 6, 9 (poller/runtime). §5 endpoints/auth → Tasks 2–4. §6 settings/credentials → Tasks 5, 9, 12. §7 four actions → Tasks 9–11. §8 PI dropdown fetch → Tasks 11–12. §9 concurrent handling → Task 11 (`stopRunningFirst`) + Task 14 §3 verify. §10 polling/backoff → Task 6. §11 error handling → Tasks 9–11 (`showAlert`) + Task 6 (backoff). §12 assets → Task 13. §13 testing → Tasks 2–7 (unit) + Task 14 (manual). §14 repo/build/dist → Tasks 1, 8, 14. All covered.

**Placeholder scan:** no TBD/TODO in steps; the three "verify against live API/SDK" notes (list params, SDK method names, sdpi datasource contract) are explicit build-time verifications with a named fallback, not deferred work — acceptable and necessary because those external contracts can't be pinned from here.

**Type consistency:** `ConnectionSettings` (Task 5) used verbatim in `runtime.ts` (Task 9) and PI storage shape (Task 12). `ActiveTimerState` fields (Task 2) consumed identically in poller (6), logic (7), actions (9–11). `DisplayFields` (Task 7) matches `current.ts` (10) and the current PI (12, with the noted array-vs-object adapter). `decideToggle`/`formatDisplay` signatures stable across definition and use. `handlePiDatasource` reply shape `{event, items:[{label,value}]}` consistent between Task 11 producer and Task 12 consumer.
