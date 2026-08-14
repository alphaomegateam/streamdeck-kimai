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
import { clientFactory, getPoller, handlePiMessage, message, PollerSubscriptions, startConfiguredTimer } from "../runtime";

const logger = streamDeck.logger.createScope("StartTimer");

/**
 * Manifest `States` indices for THIS action — read from
 * `co.alphaomegateam.kimai.sdPlugin/manifest.json`, where Start declares
 * `[0] start (normal), [1] start-running (highlighted)`.
 *
 * Index 0 is the NORMAL art, deliberately: a key shows state 0 until something calls
 * `setState`, so index 0 is what a freshly-placed key displays, and what a key keeps
 * displaying while Kimai is unreachable (this action holds its paint on a failed poll — see
 * the policy block in `runtime.ts`). Highlighted art at index 0 would claim a timer is
 * running before the plugin has any idea whether one is.
 *
 * The order is per-action and NOT uniform across this plugin — Stop is the other way round
 * (`[0] stop-active, [1] stop-idle`), because "active" is Stop's normal art. Never copy these
 * constants between actions; read the manifest.
 */
const STATE_NORMAL = 0;
const STATE_RUNNING = 1;

/**
 * Starts a Kimai timer for this key's project + activity (design spec §7.1).
 *
 * Spec §7.1 also gives the key an icon state: highlighted when the poller reports that THIS
 * project + activity is the running timer, normal otherwise. So, like Toggle, it subscribes
 * to the shared poller and keeps its settings per key.
 *
 * R5: a `SingletonAction` serves EVERY key of its action type, so the subscription, the
 * latest tick and the settings are all keyed by `ev.action.id` — two Start keys pointed at
 * different projects highlight independently.
 *
 * R12: settings are re-read on `onDidReceiveSettings` and the icon repainted at once, while
 * `onKeyDown` reads the event's own payload — so a Property Inspector edit is live
 * immediately in both what the key shows and what it does.
 */
@action({ UUID: "co.alphaomegateam.kimai.start" })
export class StartTimerAction extends SingletonAction<TimerKeySettings> {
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
    // R3: ids arrive from the Property Inspector as strings; `toTimerKeyConfig` coerces them
    // once, here, and returns null when this key has never been configured.
    const cfg = toTimerKeyConfig(ev.payload.settings);
    const client = clientFactory();

    if (client === null || cfg === null) {
      await ev.action.showAlert();
      return;
    }

    try {
      // Spec §6.2/§9: `stopRunningFirst` defaults ON, so this normally closes out whatever is
      // running before opening the new timesheet. With it off, Kimai is left to apply its own
      // concurrent-timesheet rules — and the lookup is skipped entirely, since nothing would
      // be done with the answer.
      const running = cfg.stopRunningFirst ? ((await client.getActive())[0] ?? null) : null;
      await startConfiguredTimer(client, cfg, running);

      // Repaint every subscribed key (this one, Stop, Current, Toggle) now rather than
      // leaving them stale for up to a full poll interval.
      await getPoller().tickOnce();
      await ev.action.showOk();
    } catch (err) {
      logger.error(`Failed to start a timer for project ${cfg.projectId} / activity ${cfg.activityId}: ${message(err)}`);
      await ev.action.showAlert();
    }
  }

  override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, TimerKeySettings>): Promise<void> {
    await handlePiMessage(ev.payload);
  }

  /**
   * Paints the key's icon from the latest tick and its current settings (spec §7.1).
   *
   * A failed poll HOLDS the last paint rather than dropping back to `STATE_NORMAL`: both
   * states are positive claims, and "this timer is not running" is not something a failed
   * poll knows. The whole policy, including what the other three actions do instead, is
   * above `PollerSubscriptions` in `runtime.ts`.
   */
  #render(actionRef: WillAppearEvent<TimerKeySettings>["action"], id: string): void {
    if (!actionRef.isKey()) return;

    const latest = this.#latest.get(id);
    if (latest === undefined || latest.error !== null) return;

    // R3: the comparison runs on COERCED ids — `ActiveTimerState` carries numbers from Kimai
    // while settings carry strings from the Property Inspector, so comparing raw settings
    // would be `2 === "2"`, always false, and the key would never highlight. `decideToggle`
    // is reused (rather than a second hand-written comparison) so that this key and a Toggle
    // key pointed at the same project can never disagree about which timer is "mine".
    const cfg = toTimerKeyConfig(this.#settings.get(id));
    const isMine = cfg !== null && decideToggle(latest.state, cfg) === "stop";
    void actionRef.setState(isMine ? STATE_RUNNING : STATE_NORMAL);
  }
}
