import streamDeck from "@elgato/streamdeck";
import type { KimaiClient } from "./kimai/client";
import { makeClient, pollIntervalMs, toConnection, type ConnectionSettings, type GlobalSettings } from "./settings";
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
