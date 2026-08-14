import streamDeck from "@elgato/streamdeck";
import type { KimaiClient } from "./kimai/client";
import { makeClient, pollIntervalMs, type ConnectionSettings } from "./settings";
import { ActiveTimerPoller } from "./state/poller";

const logger = streamDeck.logger.createScope("Runtime");

/**
 * Shape of the plugin's global settings as they are actually stored.
 *
 * R4: the connection lives FLAT at the top level — there is no `connection` wrapper.
 * The Property Inspector (Task 12) uses `sdpi-components` elements carrying the
 * `global` attribute, and those write flat top-level keys into global settings.
 *
 * Every field is optional and `pollIntervalSeconds` is widened to `number | string`
 * because a Property Inspector hands numeric fields back as strings, and an untouched
 * or cleared field comes back as `""`. `pollIntervalMs` already handles those shapes.
 */
export type GlobalSettings = {
  baseUrl?: string;
  apiToken?: string;
  pollIntervalSeconds?: number | string;
};

/** Most recently loaded connection; `undefined` until global settings have been read once. */
let cachedConnection: ConnectionSettings | undefined;

/** Resolves once global settings have been read at least once. See {@link whenConnectionReady}. */
let connectionReady: Promise<void> | undefined;

/**
 * Builds a {@link ConnectionSettings} from the flat global-settings shape.
 *
 * `pollIntervalSeconds` is deliberately passed through un-coerced: `pollIntervalMs`
 * distinguishes `""`/`null`/`undefined` (→ 3s default) from a real number (→ 1s floor),
 * and eagerly calling `Number()` here would collapse `""` to `0` and silently produce
 * the 1000ms floor instead of the 3000ms default.
 */
function toConnection(global: GlobalSettings | undefined): ConnectionSettings {
  return {
    baseUrl: global?.baseUrl ?? "",
    apiToken: global?.apiToken ?? "",
    pollIntervalSeconds: global?.pollIntervalSeconds as unknown as number,
  };
}

/**
 * Reads the plugin's global settings from Stream Deck and refreshes the cached connection.
 *
 * R11: this requires a live WebSocket — `settings.getGlobalSettings()` sends a command and
 * waits for the `didReceiveGlobalSettings` reply, and `connection.send()` awaits the
 * connection promise. Calling this before `streamDeck.connect()` deadlocks. `plugin.ts`
 * therefore connects first.
 */
export async function refreshConnection(): Promise<void> {
  const promise = (async () => {
    try {
      cachedConnection = toConnection(await streamDeck.settings.getGlobalSettings<GlobalSettings>());
    } catch (err) {
      // Never surface settings content in a log line — it holds the API token.
      logger.error(`Unable to read global settings: ${message(err)}`);
      cachedConnection ??= toConnection(undefined);
    }
  })();

  connectionReady = promise;
  return promise;
}

/**
 * Updates the cached connection from a `didReceiveGlobalSettings` payload.
 *
 * Used by the settings listener in `plugin.ts` instead of re-calling
 * {@link refreshConnection}: `getGlobalSettings()` itself triggers a
 * `didReceiveGlobalSettings` event, so a listener that re-requests the settings would
 * request them forever. (`useExperimentalMessageIdentifiers`, which would suppress that
 * echo, defaults to `false` in @elgato/streamdeck 2.1.1.)
 */
export function applyGlobalSettings(global: GlobalSettings | undefined): void {
  cachedConnection = toConnection(global);
}

/**
 * Resolves once the connection has been loaded from global settings.
 *
 * Actions await this in `onWillAppear` so the poller singleton is never constructed
 * before the configured poll interval is known — `willAppear` events can arrive while
 * the initial `getGlobalSettings` round-trip is still in flight.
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

/** Extracts a loggable message from an unknown throwable without leaking settings objects. */
export function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
