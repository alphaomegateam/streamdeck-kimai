# Stream Deck ↔ Kimai — Design Spec

- **Status:** Draft for review
- **Date:** 2026-08-14
- **Author:** Alpha Omega Team (Andrew Mitchell)
- **Repo (planned):** `alphaomegateam/streamdeck-kimai` (public, MIT) · local at `~/Documents/code-projects/streamdeck-kimai`
- **Plugin UUID:** `co.alphaomegateam.kimai`

## 1. Overview

A generic, distributable Elgato Stream Deck plugin for controlling and viewing [Kimai](https://www.kimai.org/) time-tracking timers. It ships four configurable key types — Start, Stop, Current Timer (display), and Toggle — that any Kimai user can drop onto a deck and configure through the Stream Deck app UI (the Property Inspector), with no code changes. Target: the Elgato Marketplace.

### Goals

- Start a timer for a chosen project + activity from a single keypress.
- Stop the running timer from a single keypress.
- Show live, at-a-glance status of the running timer (client, project, activity, elapsed time) on a key without pressing anything.
- Toggle a specific project's timer on/off from one key.
- Be fully configurable per-key via the Property Inspector — no hardcoded projects, servers, or credentials.
- Be safe to publish: one shared connection config, credentials never embedded in exported key profiles.

### Non-goals (v1)

- Stream Deck+ dials / encoders / touchscreen (keys only).
- Multiple Kimai servers simultaneously (single global connection).
- Creating/editing projects, activities, or customers from the deck (read + start/stop only).
- Historical reporting, totals, or invoicing views.

## 2. Users & use cases

- **Primary user:** any Kimai user (self-hosted or kimai.cloud) who runs the Stream Deck app on macOS or Windows.
- **Andrew's own use (the seed case):** a Current Timer key showing the running client, a dedicated Stop key, and quick-start keys for his frequent projects (e.g. CP, HTC). In the generic plugin these are just instances of the four generic actions configured through the PI.

## 3. Platform & dependencies (verified 2026-08-14)

- **SDK:** `@elgato/streamdeck` (official Node.js/TypeScript SDK), v2.x (2.1.1 at time of writing). CLI: `@elgato/cli` (`streamdeck` command), v1.7.x.
- **Runtime floor:** Stream Deck app **7.1+**, Node.js **24+** (bundled by the packaged plugin). `manifest.json` `SDKVersion: 2`.
- **PI components:** Elgato `sdpi-components` for the Property Inspector UI.
- **Kimai API:** REST API with **`Authorization: Bearer <API token>`** auth. (The legacy `X-AUTH-USER`/`X-AUTH-TOKEN` password auth is deprecated and scheduled for removal after Q2 2026 — this plugin uses Bearer tokens only.)

## 4. Architecture

### 4.1 Component overview

```
                    ┌─────────────────────────────┐
   Kimai REST API   │        Plugin process        │
   (user's server)  │   (persistent Node/WS conn)  │
        ▲           │                              │
        │ Bearer    │  ┌────────────┐              │
        └───────────┼──┤ KimaiClient │◄────┐        │
                    │  └────────────┘     │        │
                    │  ┌──────────────────┴──────┐ │
                    │  │   ActiveTimerPoller      │ │  one GET /active per tick
                    │  │  (single shared loop)    │ │  broadcast → subscribers
                    │  └───┬───────┬───────┬──────┘ │
                    │      │       │       │        │
                    │  ┌───▼──┐ ┌──▼───┐ ┌─▼─────┐  │
                    │  │Start │ │ Stop │ │Current│ …│  (SingletonAction instances)
                    │  └──────┘ └──────┘ └───────┘  │
                    └─────────────────────────────┘
```

**Key architectural decision — one poller, many subscribers.** A deck may hold many Kimai keys. Rather than each key polling independently (N redundant calls per tick), a single `ActiveTimerPoller` fetches `GET /api/timesheets/active` once per interval and broadcasts the result to all visible action instances. One API call regardless of key count; all keys stay in sync.

### 4.2 Modules

| Module | Responsibility | Testable in isolation |
|--------|----------------|----------------------|
| `src/kimai/client.ts` — `KimaiClient` | Typed wrapper over the Kimai REST API. Builds requests, sets the Bearer header, normalizes the base URL, parses responses, maps errors. | Yes — mock `fetch`. |
| `src/kimai/types.ts` | TypeScript types for the Kimai models used (active timesheet expanded, project, activity, customer). | n/a |
| `src/state/poller.ts` — `ActiveTimerPoller` | Single shared poll loop. Diffs active-timer state, recomputes elapsed each tick, notifies subscribers, backs off on API errors. Idles when no subscribers are visible. | Yes — mock client + fake timers. |
| `src/actions/start.ts` | `StartTimerAction`. | Decision logic extracted → yes. |
| `src/actions/stop.ts` | `StopTimerAction`. | Decision logic extracted → yes. |
| `src/actions/current.ts` | `CurrentTimerAction` (display). | Formatting logic extracted → yes. |
| `src/actions/toggle.ts` | `ToggleTimerAction`. | Decision logic extracted → yes. |
| `src/settings.ts` | Global connection settings read/write helpers; constructs a `KimaiClient` from global settings. | Yes. |
| `src/plugin.ts` | Entry point: registers actions, starts the poller, wires PI messaging. | Manual/on-device. |
| `ui/*.html` | Property Inspectors (sdpi-components). | Manual/on-device. |

Action classes stay thin: each extracts its pure decision/formatting into a testable function (e.g. `decideToggle(active, config) → 'start' | 'stop' | 'noop'`, `formatDisplay(active, fields, template) → string`) so the Elgato WebSocket runtime is never needed to test behavior.

## 5. Kimai API integration (verified endpoints)

`KimaiClient` methods and the endpoints they call:

| Method | Endpoint | Notes |
|--------|----------|-------|
| `getActive()` | `GET /api/timesheets/active` | Returns the **expanded** collection: each entry's `project` is a full object with `name` and a nested `customer` object (`customer.name`), plus `activity`, `begin`. **Client + project + activity names come back in this one call — no second lookup.** Returns `[]` when idle. |
| `stop(id)` | `PATCH /api/timesheets/{id}/stop` | Kimai also accepts `GET` on this route as a fallback. |
| `start({project, activity, begin, description?, tags?})` | `POST /api/timesheets` | Required body: `begin` (HTML5 `YYYY-MM-DDTHH:mm:ss`), `project` (id), `activity` (id). Omit `end` to leave it running. |
| `listProjects()` | `GET /api/projects?visible=1` | For the Start/Toggle project dropdown. |
| `listActivities(projectId)` | `GET /api/activities?project={id}&globals=true` | Dependent dropdown: project-specific + global activities. |
| `ping()` | `GET /api/version` (or `getActive()`) | For the PI "Test Connection" button. |

> Exact query-param names (`visible`, `globals`) to be confirmed against the running Kimai during implementation; the endpoints and auth are verified.

**Auth:** every request sends `Authorization: Bearer <token>` and `Content-Type: application/json`. Base URL is normalized (strip trailing slash, require `https://`).

## 6. Settings model

### 6.1 Global connection settings (set once, shared by all keys)

Stored via the SDK global-settings store (`setGlobalSettings` / `getGlobalSettings`):

```ts
type KimaiConnection = {
  baseUrl: string;        // e.g. https://time.example.com
  apiToken: string;       // Bearer token
  pollIntervalSeconds: number;  // default 3, min 1
};
```

Configured through a shared **"Kimai Connection"** section rendered in every action's Property Inspector, with a **Test Connection** button that calls `ping()` and reports success/failure inline.

### 6.2 Per-action settings

- **Start / Toggle:** `{ projectId, projectLabel, activityId, activityLabel, description?, tags?, stopRunningFirst: boolean /* default true */ }`
- **Current (display):** `{ fields: { customer, project, activity, elapsed }, template?: string, idleText: string /* default "—" */, refreshSeconds?: number /* falls back to global */ }`
- **Stop:** none (operates on whatever is running).

### 6.3 Credential handling

The API token lives only in the plugin's global settings (Stream Deck local storage), never in a per-key setting — so exporting/sharing a key profile never leaks it. The token is transmitted only to the user's own Kimai over HTTPS. **README disclosure:** Stream Deck stores plugin settings in plaintext on the local disk; acceptable for a self-hosted API token, but documented so users can make an informed choice.

## 7. Actions in detail

### 7.1 Start Timer (`co.alphaomegateam.kimai.start`)
- **PI:** dependent dropdowns — pick **Project** → its **Activities** load → optional description/tags → `stopRunningFirst` toggle. Dropdowns populated via the PI→plugin fetch flow (§8).
- **onKeyDown:** `start({ project, activity, begin: now, description, tags })`. If `stopRunningFirst` and a timer is running, stop it first (see §9). On success `showOk()`; on failure `showAlert()`.
- **Icon state:** highlighted when the poller reports *this* project+activity is the running timer; normal otherwise.

### 7.2 Stop Timer (`co.alphaomegateam.kimai.stop`)
- **onKeyDown:** read active from poller; if present, `stop(activeId)` + `showOk()`; if nothing running, `showAlert()`.
- **Two manifest states:** active vs. greyed. The poller flips to greyed when nothing is running so it's visually obvious the key is inert.

### 7.3 Current Timer — display (`co.alphaomegateam.kimai.current`)
- Read-only; subscribes to the poller (no keypress behavior in v1).
- **PI:** checkboxes for **customer / project / activity / elapsed (HH:MM)**, an optional format template, idle text, and optional per-key refresh override.
- **Rendering:** each poll tick, `formatDisplay()` builds the title from the selected fields; **elapsed is recomputed from `begin` every tick** so it ticks up live even when nothing else changes. Idle → `idleText`.

### 7.4 Toggle Timer (`co.alphaomegateam.kimai.toggle`)
- Configured like Start (project + activity).
- **onKeyDown:** `decideToggle(active, config)` → if the running timer matches this project+activity, `stop()`; else `start()` (stopping any other first if `stopRunningFirst`).
- **Two-state icon** (running / idle) driven by the poller.

## 8. Property Inspector data-fetch flow (dropdown population)

The PI is a sandboxed HTML page and must not call Kimai directly (CORS + the token lives in the plugin). Instead:

1. PI sends a typed event to the plugin: `sendToPlugin({ event: 'getProjects' })` / `{ event: 'getActivities', projectId }`.
2. Plugin's `onSendToPlugin` handler calls `KimaiClient.listProjects()` / `listActivities(projectId)` (Node, no CORS).
3. Plugin returns the list via `sendToPropertyInspector({ event: 'projects', items })`.
4. PI renders the dropdown (sdpi-components datasource pattern); selecting a project triggers the dependent activities fetch.

This keeps all Kimai calls (and the token) server-side in the plugin.

## 9. Concurrent-timer handling

Kimai enforces a configurable limit on simultaneously-running timers (commonly 1; `timesheet.active_entries.hard_limit`). Start and Toggle expose a **"Stop running timer first" toggle (default ON)** so a quick-start cleanly replaces whatever's running — the usual intent of a quick-start button. Implementation confirms Kimai's exact behavior (auto-stop vs. reject) during build; if Kimai rejects a concurrent start, the client stops the active timer then retries once.

## 10. Polling & state management

- `ActiveTimerPoller` runs one `setInterval` at `pollIntervalSeconds` (default 3, min 1).
- Each tick: `getActive()`. Compute a lightweight state `{ id, projectName, customerName, activityName, begin } | null`.
- Notify subscribers on **state change** and, for the display action, **every tick** (so elapsed advances).
- **Subscription lifecycle:** actions subscribe on `onWillAppear`, unsubscribe on `onWillDisappear`. When no subscribers are visible, the poller idles (no calls).
- **Backoff:** on API error, exponential backoff 3s → max 30s; visible keys show an alert glyph; automatic recovery on the next success.

## 11. Error handling

| Condition | Behavior |
|-----------|----------|
| No / invalid connection settings | Keys show a warning glyph; PI Test Connection reports the specific error (401, DNS, TLS, etc.). |
| Kimai unreachable / 5xx | Poller backs off; keys show alert; auto-recover. |
| Start/Stop request fails | Key flashes native `showAlert()`; error logged to the plugin log. |
| Token lacks permission (e.g. project assignment) | Surfaced as a clear alert + log line. |
| Nothing running when Stop pressed | `showAlert()`, no-op. |

## 12. Assets

Four action icons + category icon, authored as SVG (theme-aware where possible), plus state variants (active/greyed for Stop; running/idle for Toggle). Placeholder set for v1; branded polish before Marketplace submission.

## 13. Testing strategy (TDD)

Write tests first for the pure layers:

- **`KimaiClient`** (mock `fetch`): request shape, Bearer header, URL normalization, response parsing for active/projects/activities, error mapping.
- **`ActiveTimerPoller`** (mock client + fake timers): state diffing, elapsed computation, subscriber notify, backoff, idle-when-no-subscribers.
- **Decision/format functions:** `decideToggle`, `formatDisplay`, stop-when-idle.

The Elgato runtime layer (WebSocket, real key rendering) is covered by a **documented manual on-device QA checklist** (place each action, configure via PI, verify start/stop/display/toggle against a real Kimai, verify error/backoff states). This layer is not meaningfully unit-testable.

## 14. Repository, build & distribution

- **Repo:** `alphaomegateam/streamdeck-kimai` (public), **MIT** license, author "Alpha Omega Team". Local: `~/Documents/code-projects/streamdeck-kimai`.
- **Structure:** `src/` (TS) → compiled to `co.alphaomegateam.kimai.sdPlugin/` bundle (`bin/plugin.js`, `imgs/`, `ui/`, `manifest.json`, `logs/`).
- **Tooling:** `@elgato/cli` — `streamdeck link` (dev install), `streamdeck restart`, `streamdeck pack` (produce `.streamDeckPlugin`).
- **CI (optional v1.1):** GitHub Actions running the unit tests + `streamdeck pack` artifact.
- **Marketplace submission:** manual, done by Andrew at the end (Elgato review). Spec ships a submission checklist (icons, category = Productivity, description, screenshots, listing copy).

## 15. Milestones (detailed plan comes next, via writing-plans)

1. Scaffold plugin (`streamdeck create`), manifest, four action stubs, MIT license, README.
2. `KimaiClient` + types (TDD).
3. `ActiveTimerPoller` + settings/global-connection (TDD).
4. Property Inspectors + PI↔plugin fetch flow (connection panel, project/activity dropdowns).
5. Wire the four actions to client + poller (TDD on decision/format logic).
6. Icons + states.
7. Manual on-device QA against a live Kimai; fix.
8. Package, write listing, hand to Andrew for Marketplace submission.

## 16. Open questions / risks

- **Kimai list-endpoint params** (`visible`, `globals`) — confirm exact names against the live API during build.
- **Concurrent-timer behavior** — confirm auto-stop vs. reject to finalize the `stopRunningFirst` retry path.
- **PI datasource ergonomics** — sdpi-components dependent-dropdown wiring is the fiddliest UI piece; budget a little extra there.
- **kimai.cloud vs self-hosted** — both use the same API; verify token creation UX note in the README for each.

## 17. Future (post-v1)

- Stream Deck+ dial: rotate to scrub, press to start/stop; touchscreen showing elapsed.
- Multiple Kimai connections (per-action server selection).
- Additional actions: start "last used" timer, per-customer quick-start, running-total display.
- Localization.
