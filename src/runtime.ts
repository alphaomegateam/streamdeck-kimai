import streamDeck from "@elgato/streamdeck";
// `JsonObject`/`JsonValue` are NOT re-exported by `@elgato/streamdeck` 2.1.1 (only the API
// and event types are), so they are imported from the package that defines them. Type-only,
// so nothing is added to the bundle.
import type { JsonValue } from "@elgato/utils";
import type { KimaiClient } from "./kimai/client";
import { describePingFailure, localIsoDateTime, toActivityItems, toId, toProjectItems, type TimerKeyConfig } from "./logic";
import { makeClient, pollIntervalMs, toConnection, validateConnection, type ConnectionSettings, type GlobalSettings } from "./settings";
import { ActiveTimerPoller, type PollerSubscriber } from "./state/poller";

const logger = streamDeck.logger.createScope("Runtime");

/**
 * How long to wait for Stream Deck to answer the initial `getGlobalSettings` before giving
 * up and continuing with an empty connection.
 *
 * `getGlobalSettings` (`dist/plugin/settings.js`) is a bare `new Promise((resolve) => ...)`
 * with no reject path and no timeout of its own, so a lost reply would otherwise leave
 * `whenConnectionReady()` pending forever and no action would ever subscribe — leaving
 * every key on Stream Deck's default state 0, which for Stop is `stop-active`, i.e. a
 * permanent false "timer running". A later `didReceiveGlobalSettings` from the Property
 * Inspector still repairs the cache via {@link applyGlobalSettings}.
 */
const GLOBAL_SETTINGS_TIMEOUT_MS = 5000;

/** Sentinel distinguishing "the wait elapsed" from a legitimately empty settings payload. */
const TIMED_OUT = Symbol("global-settings-timeout");

/** Most recently loaded connection; `undefined` until global settings have been read once. */
let cachedConnection: ConnectionSettings | undefined;

/** Resolves once global settings have been read at least once. See {@link whenConnectionReady}. */
let connectionReady: Promise<void> | undefined;

/** Reads global settings, bounded by {@link GLOBAL_SETTINGS_TIMEOUT_MS}. */
async function readGlobalSettings(): Promise<GlobalSettings | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), GLOBAL_SETTINGS_TIMEOUT_MS);
  });

  try {
    const result = await Promise.race([streamDeck.settings.getGlobalSettings<GlobalSettings>(), elapsed]);
    if (result === TIMED_OUT) {
      logger.warn(`Stream Deck did not return global settings within ${GLOBAL_SETTINGS_TIMEOUT_MS}ms; continuing unconfigured.`);
      return undefined;
    }
    return result;
  } catch (err) {
    // Defensive: `getGlobalSettings` has no reject path in @elgato/streamdeck 2.1.1, but a
    // rejection here would otherwise reject `connectionReady` and every `onWillAppear`
    // awaiting it. Never log the settings themselves — they hold the API token.
    logger.error(`Unable to read global settings: ${message(err)}`);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reads the plugin's global settings from Stream Deck and refreshes the cached connection.
 *
 * R11: this requires a live WebSocket — `settings.getGlobalSettings()` sends a command and
 * waits for the `didReceiveGlobalSettings` reply, and `connection.send()` awaits the
 * connection promise. Calling this before `streamDeck.connect()` deadlocks. `plugin.ts`
 * therefore connects first.
 */
export function refreshConnection(): Promise<void> {
  const promise = readGlobalSettings().then((global) => {
    cachedConnection = toConnection(global);
  });

  connectionReady = promise;
  return promise;
}

/**
 * Updates the cached connection from a `didReceiveGlobalSettings` payload.
 *
 * Used by the settings listener in `plugin.ts` instead of re-calling
 * {@link refreshConnection}: `getGlobalSettings()` itself triggers a
 * `didReceiveGlobalSettings` event, so a listener that re-requested the settings would
 * request them forever. (`useExperimentalMessageIdentifiers`, which would suppress that
 * echo, defaults to `false` in @elgato/streamdeck 2.1.1.)
 */
export function applyGlobalSettings(global: GlobalSettings | undefined): void {
  cachedConnection = toConnection(global);
}

/**
 * Resolves once the connection has been loaded from global settings.
 *
 * Actions await this before subscribing so the poller singleton is never constructed
 * before the configured poll interval is known — `willAppear` events can arrive while the
 * initial `getGlobalSettings` round-trip is still in flight. {@link PollerSubscriptions}
 * does this for you; prefer it over calling this directly.
 */
export function whenConnectionReady(): Promise<void> {
  return connectionReady ?? refreshConnection();
}

/** The cached connection, or `undefined` if global settings have not been read yet. */
export function currentConnection(): ConnectionSettings | undefined {
  return cachedConnection;
}

/** A client for the current connection, or `null` when it is missing or invalid. */
export function clientFactory(): KimaiClient | null {
  return makeClient(cachedConnection);
}

let poller: ActiveTimerPoller | undefined;

/** The process-wide active-timer poller shared by every action instance. */
export function getPoller(): ActiveTimerPoller {
  poller ??= new ActiveTimerPoller(clientFactory, { intervalMs: pollIntervalMs(cachedConnection) });
  return poller;
}

/**
 * Message of the last poll failure written to the log, or `null` while polling is healthy.
 * Process-wide, so N subscribed keys observing the same failed tick still produce one line.
 */
let loggedPollFailure: string | null = null;

/**
 * Logs poll failures on the transition into (and out of) a failing state.
 *
 * The poller emits `(null, error)` on every failed tick and does no logging of its own, so
 * without this an expired token, a 401, or an unreachable server would produce no
 * diagnostic anywhere and merely render as an idle key (spec §11). Logging every tick would
 * write a line every poll interval for the duration of an outage, so entries are emitted
 * only when the failure state changes — including when the error itself changes.
 */
function logPollFailure(error: Error | null): void {
  const current = error === null ? null : message(error);
  if (current === loggedPollFailure) {
    return;
  }

  if (current === null) {
    logger.info("Kimai polling recovered.");
  } else {
    logger.error(`Kimai polling failed: ${current}`);
  }

  loggedPollFailure = current;
}

/*
 * ── Poll-failure policy, in one place ────────────────────────────────────────────────────
 *
 * A failed tick emits `(null, error)`. `state === null` therefore means EITHER "no timer is
 * running" OR "the poll failed", and every subscriber must choose which of those it renders.
 * The four actions do not choose the same thing, deliberately:
 *
 *   Current  — renders a persistent `⚠ Offline` title on `error`. It owns the key's title,
 *              so it is the one action with a surface on which to say "I don't know".
 *   Stop     — HOLDS its last painted state and its cached timesheet on `error`. Its two
 *              manifest states are both positive claims ("running" / "nothing running");
 *              greying the key would assert the second one on no evidence.
 *   Toggle   — HOLDS its last painted icon on `error`, for the same reason as Stop.
 *   Start    — HOLDS its last painted icon on `error`, for the same reason as Stop.
 *
 * So: exactly one key type reports an outage, and it reports it as text, not as a glyph or a
 * `showAlert` (which is a transient overlay and would not survive a multi-tick outage).
 * `onKeyDown` never trusts this cache for the start/stop decision — Toggle re-reads the
 * running timesheet from Kimai.
 *
 * A consequence worth knowing: a key placed while Kimai is unreachable never gets a
 * successful tick, so it sits on its manifest state 0. For Start, Toggle and Current that is
 * the normal/idle art, which is why index 0 is the normal art in those three. Stop is the
 * exception — its state 0 is `stop-active`, so a fresh Stop key during an outage reads as
 * "a timer is running" when the truth is "cannot reach Kimai". That ordering predates this
 * policy, is relied on by `stop.ts`'s constants, and is deliberately not being reshuffled
 * here; see the note on {@link GLOBAL_SETTINGS_TIMEOUT_MS} and QA 6.6 for the same wart on
 * Toggle. If it proves misleading in practice, the fix is a third "unknown" state, not a
 * reorder.
 *
 * Diagnostics are process-wide and live in `logPollFailure` below: one log line per
 * transition into or out of a failing state, no matter how many keys observed the tick.
 * Actions must NOT add their own per-tick poll logging.
 * ─────────────────────────────────────────────────────────────────────────────────────────
 */

/**
 * Per-action-instance poller subscriptions for a `SingletonAction`.
 *
 * A `SingletonAction` serves EVERY key of its action type, not one key (R5), so a class
 * that keeps a single unsubscribe handle leaks one subscription and unsubscribes the wrong
 * key as soon as the user places two of them. This owns that bookkeeping — including the
 * `whenConnectionReady()` gate and the re-entrancy guards around it — so each action class
 * only has to call {@link attach} from `onWillAppear` and {@link detach} from
 * `onWillDisappear`.
 */
export class PollerSubscriptions {
  /** Action-instance ids currently on the canvas. */
  readonly #visible = new Set<string>();

  /** Poller unsubscribe handles, per action instance. */
  readonly #unsubscribe = new Map<string, () => void>();

  /**
   * Subscribes `actionId` to the shared poller. Call from `onWillAppear` and await it.
   * Safe to call twice for the same id; the second call is a no-op.
   */
  async attach(actionId: string, onTick: PollerSubscriber): Promise<void> {
    this.#visible.add(actionId);

    // Wait for global settings so the poller singleton is built with the configured
    // interval rather than the 3s default.
    await whenConnectionReady();

    // The key may have disappeared while we awaited, or already be subscribed if Stream
    // Deck re-sent `willAppear`; either way, do not stack subscriptions.
    if (!this.#visible.has(actionId) || this.#unsubscribe.has(actionId)) {
      return;
    }

    this.#unsubscribe.set(
      actionId,
      getPoller().subscribe((state, error) => {
        logPollFailure(error);
        onTick(state, error);
      }),
    );
  }

  /** Unsubscribes `actionId`. Call from `onWillDisappear`. Safe to call for an unknown id. */
  detach(actionId: string): void {
    this.#visible.delete(actionId);
    this.#unsubscribe.get(actionId)?.();
    this.#unsubscribe.delete(actionId);
  }
}

/** Extracts a loggable message from an unknown throwable without leaking settings objects. */
export function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The current local time as an HTML5 datetime (`YYYY-MM-DDTHH:mm:ss`) for a Kimai
 * timesheet `begin`. See {@link localIsoDateTime} for why this is not `toISOString()`.
 */
export function nowLocalIso(): string {
  return localIsoDateTime(new Date());
}

/**
 * Starts a timer for a configured Start/Toggle key, first stopping `activeToStop`.
 *
 * Shared by both key actions so the stop-then-start sequence exists once. Each passes the
 * running timesheet only when its own `stopRunningFirst` setting is on — spec §6.2 lists the
 * setting under "Start / Toggle" and §7.4 stops the other timer *if `stopRunningFirst`* — so
 * neither key type closes a timesheet the user did not ask it to close. Both have already
 * fetched the running timesheet by the time they call this, so it does no lookup of its own
 * and issues no redundant request.
 */
export async function startConfiguredTimer(
  client: KimaiClient,
  cfg: TimerKeyConfig,
  activeToStop: { id: number } | null,
): Promise<void> {
  if (activeToStop) {
    await client.stop(activeToStop.id);
  }

  await client.start({
    project: cfg.projectId,
    activity: cfg.activityId,
    begin: nowLocalIso(),
    description: cfg.description,
    tags: cfg.tags,
  });
}

/**
 * Runs the Property Inspector's "Test Connection" and returns what the panel should show.
 *
 * Spec §6.1 + §11: the panel reports the *specific* failure, so this distinguishes "you have
 * not filled the fields in" from a 401 from DNS from TLS — see {@link describePingFailure}.
 *
 * Global settings are re-read first rather than trusting {@link cachedConnection}: the user
 * has almost certainly just typed the URL or pasted the token into the panel, and
 * `sdpi-textfield` saves on a debounce, so the cache can be a beat behind the fields the user
 * is looking at. Testing a stale token would be worse than not offering the button.
 *
 * The returned message never contains the API token — only a status code, a socket error
 * class, or the base URL.
 */
async function runConnectionTest(): Promise<{ ok: boolean; message: string }> {
  await refreshConnection();
  const connection = currentConnection();

  const invalid = validateConnection(connection);
  if (invalid !== null) {
    return { ok: false, message: invalid };
  }

  const client = makeClient(connection);
  if (client === null) {
    // Unreachable in practice (`validateConnection` just passed, and `makeClient` runs the
    // same check) — kept so a future divergence between the two is not a crash.
    return { ok: false, message: "Enter the Kimai URL and API token first." };
  }

  const outcome = await client.ping();
  return outcome.ok
    ? { ok: true, message: `Connected. Kimai answered at ${connection!.baseUrl}.` }
    : { ok: false, message: describePingFailure(outcome.error) };
}

/**
 * Answers a Property Inspector request, replying on the PI channel.
 *
 * Contract consumed by the inspectors — request `{ event: "getProjects" }`,
 * `{ event: "getActivities", projectId }` or `{ event: "testConnection" }`; reply
 * `{ event: "projects" | "activities", items: { label, value }[] }` or
 * `{ event: "testConnection", ok, message }`. Unknown events and datasource requests made
 * without a usable connection are silently ignored, which leaves the PI's select empty rather
 * than throwing into the SDK's event dispatch. `testConnection` is the one request that
 * always answers — silence is the very thing it exists to rule out.
 *
 * `projectId` is run through {@link toId} (R3) because the PI's own `sdpi-select` hands its
 * value back as a string — a `typeof === "number"` guard would reject every real request.
 *
 * Replies go through `streamDeck.ui.sendToPropertyInspector`, which targets whichever
 * property inspector is currently visible. That is the right target here: the SDK only
 * raises `sendToPlugin` for the visible inspector in the first place. (Note for future
 * readers: in @elgato/streamdeck 2.1.1 `sendToPropertyInspector` lives on `streamDeck.ui`
 * itself — there is no `streamDeck.ui.current`, and `Action` has no `sendToPropertyInspector`
 * despite a stale `{@link Action.sendToPropertyInspector}` reference in the SDK's own JSDoc.)
 */
export async function handlePiMessage(payload: JsonValue): Promise<void> {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return;
  }

  // Match the request BEFORE touching the connection, so an inspector message this helper
  // does not own stays a silent no-op rather than logging a misleading warning.
  const request = payload.event;
  if (request !== "getProjects" && request !== "getActivities" && request !== "testConnection") {
    return;
  }

  if (request === "testConnection") {
    // Its own try/catch: unlike the datasource replies, a thrown error here must still
    // produce an answer, or the panel sits on "Testing…" until its timeout.
    try {
      const result = await runConnectionTest();
      logger.info(`Test Connection: ${result.ok ? "ok" : `failed — ${result.message}`}`);
      await streamDeck.ui.sendToPropertyInspector({ event: "testConnection", ...result });
    } catch (err) {
      logger.error(`Test Connection could not be run: ${message(err)}`);
      await streamDeck.ui.sendToPropertyInspector({ event: "testConnection", ok: false, message: `Test failed: ${message(err)}` });
    }
    return;
  }

  const client = clientFactory();
  if (client === null) {
    logger.warn(`Property Inspector requested "${request}" before the connection was configured.`);
    return;
  }

  try {
    if (request === "getProjects") {
      await streamDeck.ui.sendToPropertyInspector({ event: "projects", items: toProjectItems(await client.listProjects()) });
      return;
    }

    // R3: the inspector's own project `sdpi-select` hands its value back as a string.
    const projectId = toId(payload.projectId);
    if (projectId === null) return;
    await streamDeck.ui.sendToPropertyInspector({ event: "activities", items: toActivityItems(await client.listActivities(projectId)) });
  } catch (err) {
    // Never rethrow: this runs inside the SDK's `sendToPlugin` dispatch, and the PI simply
    // renders an empty list. `message()` carries the Kimai error, never the settings.
    logger.error(`Property Inspector datasource request failed: ${message(err)}`);
  }
}
