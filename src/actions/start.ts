import streamDeck, { action, SingletonAction, type KeyDownEvent, type SendToPluginEvent } from "@elgato/streamdeck";
import type { JsonValue } from "@elgato/utils";
import { toTimerKeyConfig, type TimerKeySettings } from "../logic";
import { clientFactory, getPoller, handlePiDatasource, message, startConfiguredTimer } from "../runtime";

const logger = streamDeck.logger.createScope("StartTimer");

/**
 * Starts a Kimai timer for this key's project + activity (design spec §7.1).
 *
 * The manifest gives this action a SINGLE state, so unlike Stop and Toggle it never calls
 * `setState` and never subscribes to the poller — it has no icon to keep in sync. Feedback
 * is the transient `showOk` / `showAlert` overlay.
 *
 * R5: a `SingletonAction` serves EVERY key of its action type. This class holds no per-key
 * state at all — settings are read from the `KeyDownEvent` payload, which is per-key and
 * current at press time — so there is nothing for two Start keys to clobber, and R12 is
 * satisfied without a settings cache: a Property Inspector edit is visible on the very next
 * press.
 */
@action({ UUID: "co.alphaomegateam.kimai.start" })
export class StartTimerAction extends SingletonAction<TimerKeySettings> {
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
      // Spec §9: `stopRunningFirst` defaults ON, so this normally closes out whatever is
      // running before opening the new timesheet. With it off, Kimai is left to apply its
      // own concurrent-timesheet rules.
      const running = cfg.stopRunningFirst ? ((await client.getActive())[0] ?? null) : null;
      await startConfiguredTimer(client, cfg, running);

      // Repaint every subscribed key (Stop, Current, Toggle) now rather than leaving them
      // stale for up to a full poll interval.
      await getPoller().tickOnce();
      await ev.action.showOk();
    } catch (err) {
      logger.error(`Failed to start a timer for project ${cfg.projectId} / activity ${cfg.activityId}: ${message(err)}`);
      await ev.action.showAlert();
    }
  }

  override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, TimerKeySettings>): Promise<void> {
    await handlePiDatasource(ev.payload);
  }
}
