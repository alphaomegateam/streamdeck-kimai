import streamDeck, {
  action,
  SingletonAction,
  type KeyDownEvent,
  type SendToPluginEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { JsonObject, JsonValue } from "@elgato/utils";
import type { ActiveTimerState } from "../kimai/types";
import { clientFactory, handlePiMessage, message, PollerSubscriptions } from "../runtime";

const logger = streamDeck.logger.createScope("StopTimer");

/** Manifest `States` index for this action — order is load-bearing. */
const STATE_ACTIVE = 0;
const STATE_IDLE = 1;

/**
 * Stops the running Kimai timer (design spec §7.2).
 *
 * R5: a `SingletonAction` serves EVERY key of its action type, not one key — a deck with
 * two Stop keys drives one instance of this class. Subscriptions are owned by
 * {@link PollerSubscriptions} and the latest state is keyed by `ev.action.id`, so the keys
 * cannot clobber or unsubscribe each other.
 */
@action({ UUID: "co.alphaomegateam.kimai.stop" })
export class StopTimerAction extends SingletonAction {
  readonly #subscriptions = new PollerSubscriptions();

  /** Latest poller state, per action instance. */
  readonly #latest = new Map<string, ActiveTimerState | null>();

  override async onWillAppear(ev: WillAppearEvent): Promise<void> {
    const id = ev.action.id;
    await this.#subscriptions.attach(id, (state, error) => {
      // Poll-failure policy — see the block above `PollerSubscriptions` in `runtime.ts`.
      // A failed poll emits `(null, error)`, which is indistinguishable from a genuine idle
      // by `state` alone. Painting `stop-idle` here would assert "nothing is running" — and
      // would also drop `#latest` to null, so pressing the key during an outage would alert
      // "nothing to stop" instead of attempting the stop. Hold both the icon and the cached
      // timesheet until a tick succeeds.
      if (error) return;

      this.#latest.set(id, state);
      // `WillAppearEvent.action` is `DialAction | KeyAction`; `setState` is a `KeyAction` member.
      if (ev.action.isKey()) {
        void ev.action.setState(state ? STATE_ACTIVE : STATE_IDLE);
      }
    });
  }

  override onWillDisappear(ev: WillDisappearEvent): void {
    this.#subscriptions.detach(ev.action.id);
    this.#latest.delete(ev.action.id);
  }

  override async onKeyDown(ev: KeyDownEvent): Promise<void> {
    const active = this.#latest.get(ev.action.id) ?? null;
    const client = clientFactory();

    // Nothing running (or no usable connection): warn and no-op.
    if (client === null || active === null) {
      await ev.action.showAlert();
      return;
    }

    try {
      await client.stop(active.id);
      // Drop the now-stopped timer rather than waiting up to a full poll interval for the
      // poller to notice, so a second press inside that window is a clean no-op alert
      // instead of a second `stop()` against an already-stopped timesheet.
      this.#latest.set(ev.action.id, null);
      await ev.action.setState(STATE_IDLE);
      await ev.action.showOk();
    } catch (err) {
      logger.error(`Failed to stop timesheet ${active.id}: ${message(err)}`);
      await ev.action.showAlert();
    }
  }

  /**
   * The Stop key has no settings of its own, but its inspector IS the shared connection
   * panel, so it is where most users will press **Test Connection** (spec §6.1).
   */
  override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, JsonObject>): Promise<void> {
    await handlePiMessage(ev.payload);
  }
}
