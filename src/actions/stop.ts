import streamDeck, {
  action,
  SingletonAction,
  type KeyDownEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { ActiveTimerState } from "../kimai/types";
import { clientFactory, getPoller, message, whenConnectionReady } from "../runtime";

const logger = streamDeck.logger.createScope("StopTimer");

/** Manifest `States` index for this action — order is load-bearing. */
const STATE_ACTIVE = 0;
const STATE_IDLE = 1;

/**
 * Stops the running Kimai timer (design spec §7.2).
 *
 * R5: a `SingletonAction` serves EVERY key of its action type, not one key — a deck with
 * two Stop keys drives one instance of this class. All per-key state is therefore keyed by
 * `ev.action.id` so the keys cannot clobber or unsubscribe each other.
 */
@action({ UUID: "co.alphaomegateam.kimai.stop" })
export class StopTimerAction extends SingletonAction {
  /** Action-instance ids currently on the canvas. */
  readonly #visible = new Set<string>();

  /** Latest poller state, per action instance. */
  readonly #latest = new Map<string, ActiveTimerState | null>();

  /** Poller unsubscribe handles, per action instance. */
  readonly #unsubscribe = new Map<string, () => void>();

  override async onWillAppear(ev: WillAppearEvent): Promise<void> {
    const id = ev.action.id;
    this.#visible.add(id);

    // Wait for global settings so the poller singleton is built with the configured
    // interval rather than the 3s default.
    await whenConnectionReady();

    // The key may have disappeared while we awaited, or already be subscribed if
    // Stream Deck re-sent `willAppear`; either way, do not stack subscriptions.
    if (!this.#visible.has(id) || this.#unsubscribe.has(id)) {
      return;
    }

    const unsub = getPoller().subscribe((state) => {
      this.#latest.set(id, state);
      if (ev.action.isKey()) {
        void ev.action.setState(state ? STATE_ACTIVE : STATE_IDLE);
      }
    });

    this.#unsubscribe.set(id, unsub);
  }

  override onWillDisappear(ev: WillDisappearEvent): void {
    const id = ev.action.id;
    this.#visible.delete(id);
    this.#unsubscribe.get(id)?.();
    this.#unsubscribe.delete(id);
    this.#latest.delete(id);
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
      await ev.action.showOk();
    } catch (err) {
      logger.error(`Failed to stop timesheet ${active.id}: ${message(err)}`);
      await ev.action.showAlert();
    }
  }
}
