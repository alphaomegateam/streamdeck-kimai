import streamDeck, {
  action,
  SingletonAction,
  type DidReceiveSettingsEvent,
  type KeyDownEvent,
  type SendToPluginEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { JsonValue } from "@elgato/utils";
import type { ActiveTimerState } from "../kimai/types";
import { decideToggle, toTimerKeyConfig, type TimerKeySettings } from "../logic";
import { clientFactory, getPoller, handlePiDatasource, message, PollerSubscriptions, startConfiguredTimer } from "../runtime";
import { toActiveState } from "../state/poller";

const logger = streamDeck.logger.createScope("ToggleTimer");

/**
 * Manifest `States` indices for THIS action — read from
 * `co.alphaomegateam.kimai.sdPlugin/manifest.json`, where Toggle declares
 * `[0] toggle-idle, [1] toggle-running`.
 *
 * Deliberately not copied from `stop.ts`: Stop's order is the opposite
 * (`[0] stop-active, [1] stop-idle`), so reusing its constants would paint the running icon
 * when idle and vice versa. The order is per-action and load-bearing.
 */
const STATE_IDLE = 0;
const STATE_RUNNING = 1;

/**
 * Starts this key's timer, or stops it when it is the one already running (design spec §7.4).
 *
 * R5: a `SingletonAction` serves EVERY key of its action type, so the poller subscription,
 * the latest tick, and the key's settings are all keyed by `ev.action.id` — two Toggle keys
 * configured for different projects each track their own icon.
 *
 * R12: settings are re-read on `onDidReceiveSettings` and the icon is repainted immediately,
 * so re-pointing a key at a different project in the Property Inspector takes effect at once
 * rather than after a plugin restart.
 */
@action({ UUID: "co.alphaomegateam.kimai.toggle" })
export class ToggleTimerAction extends SingletonAction<TimerKeySettings> {
  readonly #subscriptions = new PollerSubscriptions();

  /** Latest poller tick per action instance, so a settings change can repaint without waiting. */
  readonly #latest = new Map<string, { state: ActiveTimerState | null; error: Error | null }>();

  /** Latest known settings per action instance. */
  readonly #settings = new Map<string, TimerKeySettings>();

  override async onWillAppear(ev: WillAppearEvent<TimerKeySettings>): Promise<void> {
    const id = ev.action.id;
    this.#settings.set(id, ev.payload.settings);

    await this.#subscriptions.attach(id, (state, error) => {
      this.#latest.set(id, { state, error });
      this.#render(ev.action, id);
    });
  }

  override onWillDisappear(ev: WillDisappearEvent<TimerKeySettings>): void {
    this.#subscriptions.detach(ev.action.id);
    this.#latest.delete(ev.action.id);
    this.#settings.delete(ev.action.id);
  }

  override onDidReceiveSettings(ev: DidReceiveSettingsEvent<TimerKeySettings>): void {
    const id = ev.action.id;
    this.#settings.set(id, ev.payload.settings);
    this.#render(ev.action, id);
  }

  override async onKeyDown(ev: KeyDownEvent<TimerKeySettings>): Promise<void> {
    // R3 + R12: coerce the ids (the Property Inspector stores them as strings) from the
    // event's own settings, which are current at press time.
    const cfg = toTimerKeyConfig(ev.payload.settings);
    const client = clientFactory();

    if (client === null || cfg === null) {
      await ev.action.showAlert();
      return;
    }

    try {
      // Deliberately re-read the running timesheet rather than deciding from the cached
      // tick. The cache is up to one poll interval stale, and a stale "nothing is running"
      // would make `decideToggle` answer "start" for a timer that IS this key's — splitting
      // the user's running timesheet in two, silently. This costs one request per press and
      // removes the whole staleness class; the stop-first branch needs the lookup anyway.
      const active = toActiveState((await client.getActive())[0]);

      if (active !== null && decideToggle(active, cfg) === "stop") {
        await client.stop(active.id);
      } else {
        // Not this key's timer, so start ours. Spec §6.2 lists `stopRunningFirst` under
        // "Start / Toggle" and §7.4 stops the other timer *if `stopRunningFirst`* — so the
        // setting is honored here exactly as it is on a Start key. It defaults ON, which is
        // the usual quick-switch intent; with it OFF on a Kimai that permits concurrent
        // timers, pressing this key adds a timer instead of silently closing the user's
        // other timesheet.
        await startConfiguredTimer(client, cfg, cfg.stopRunningFirst ? active : null);
      }

      // Repaint this and every other subscribed key now rather than after the next tick.
      await getPoller().tickOnce();
      await ev.action.showOk();
    } catch (err) {
      logger.error(`Failed to toggle the timer for project ${cfg.projectId} / activity ${cfg.activityId}: ${message(err)}`);
      await ev.action.showAlert();
    }
  }

  override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, TimerKeySettings>): Promise<void> {
    await handlePiDatasource(ev.payload);
  }

  /**
   * Paints the key's icon from the latest tick and its current settings.
   *
   * A failed poll is NOT rendered as idle. `state === null` from the poller means either
   * "no timer is running" or "the poll failed", and this action's two manifest states are
   * both positive claims — showing `toggle-idle` on a failed poll would assert "your timer
   * is not running" on no evidence, flickering the icon for the length of any outage. There
   * is no third state to render (the manifest declares two, and Task 11 must not change it)
   * and `showAlert` is a transient overlay that would not persist across repeated failures,
   * so the honest option is to leave the last painted icon alone until a tick succeeds.
   * Unlike Current — which owns the key's title and can hold a persistent "⚠ Offline" — this
   * key has no surface on which to say so. `onKeyDown` is unaffected either way: it re-reads
   * the running timesheet from Kimai instead of trusting this cache.
   */
  #render(actionRef: WillAppearEvent<TimerKeySettings>["action"], id: string): void {
    if (!actionRef.isKey()) return;

    const latest = this.#latest.get(id);
    if (latest === undefined || latest.error !== null) return;

    // R3: the comparison runs on COERCED ids. `ActiveTimerState` carries numbers from Kimai
    // while the settings carry strings from the Property Inspector, so comparing the raw
    // setting would be `2 === "2"` — always false, and this key would never light up for
    // its own timer. The icon is derived from `decideToggle` rather than from a second
    // hand-written comparison so that what the key SHOWS and what pressing it DOES cannot
    // drift apart: "pressing would stop it" is exactly "it is running".
    const cfg = toTimerKeyConfig(this.#settings.get(id));
    const isMine = cfg !== null && decideToggle(latest.state, cfg) === "stop";
    void actionRef.setState(isMine ? STATE_RUNNING : STATE_IDLE);
  }
}
