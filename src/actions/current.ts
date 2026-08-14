import {
  action,
  SingletonAction,
  type DidReceiveSettingsEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { ActiveTimerState } from "../kimai/types";
import { formatDisplay, toDisplayFields, type DisplayFields } from "../logic";
import { PollerSubscriptions } from "../runtime";

/**
 * Per-action settings for a Current Timer key (design spec §7.3).
 *
 * `fields` is typed as `Record<string, boolean> | string[]`, not `DisplayFields` directly:
 * `DisplayFields` is a plain `interface` with no index signature, and
 * `SingletonAction<T extends JsonObject>` requires every property of `T` to be structurally
 * assignable to `JsonValue`, which an index-signature-free interface fails one level deep.
 * `Record<string, boolean>` carries the same runtime values and satisfies that check; it is
 * narrowed with a cast (not a structural assignment — TS won't implicitly widen an index
 * signature to a fixed-property interface) at the {@link toDisplayFields} call site below,
 * which is exactly the "settings may come back in either shape" case R7 exists to normalize.
 */
type CurrentSettings = {
  /** May be a `DisplayFields`-shaped object OR the string array Task 12's checkbox list stores; see {@link toDisplayFields}. */
  fields?: Record<string, boolean> | string[];
  idleText?: string;
};

/** Rendered on the key while polling is failing, distinct from a genuine idle state — see {@link CurrentTimerAction.#render}. */
const CONNECTION_ERROR_TEXT = "⚠\nOffline";

/**
 * Displays the running Kimai timer's fields, read-only (design spec §7.3).
 *
 * R5: a `SingletonAction` serves EVERY key of its action type, so subscriptions and
 * per-key settings are both keyed by `ev.action.id` via {@link PollerSubscriptions} and
 * {@link CurrentTimerAction.#settings} — two Current keys with different `fields`/`idleText`
 * never clobber each other.
 *
 * R12: settings are re-read on every `onDidReceiveSettings`, not just `onWillAppear`, and
 * the key is re-rendered immediately with the latest poller state — editing the Property
 * Inspector takes effect without a plugin restart.
 */
@action({ UUID: "co.alphaomegateam.kimai.current" })
export class CurrentTimerAction extends SingletonAction<CurrentSettings> {
  readonly #subscriptions = new PollerSubscriptions();

  /** Latest poller state per action instance, so a settings change can re-render without waiting for the next tick. */
  readonly #latest = new Map<string, { state: ActiveTimerState | null; error: Error | null }>();

  /** Latest known settings per action instance. */
  readonly #settings = new Map<string, CurrentSettings>();

  override async onWillAppear(ev: WillAppearEvent<CurrentSettings>): Promise<void> {
    const id = ev.action.id;
    this.#settings.set(id, ev.payload.settings);

    await this.#subscriptions.attach(id, (state, error) => {
      this.#latest.set(id, { state, error });
      this.#render(ev.action, id);
    });
  }

  override onWillDisappear(ev: WillDisappearEvent<CurrentSettings>): void {
    this.#subscriptions.detach(ev.action.id);
    this.#latest.delete(ev.action.id);
    this.#settings.delete(ev.action.id);
  }

  override onDidReceiveSettings(ev: DidReceiveSettingsEvent<CurrentSettings>): void {
    const id = ev.action.id;
    this.#settings.set(id, ev.payload.settings);
    this.#render(ev.action, id);
  }

  /**
   * Renders the key from the latest known poller state and settings.
   *
   * `state === null` is ambiguous on its own — it means either "no timer is running" or
   * "the last poll failed" — so this distinguishes the two using the `error` recorded
   * alongside it: a poll failure renders a persistent `CONNECTION_ERROR_TEXT` (spec §11),
   * while a genuine idle (`error === null`) renders the user's configured `idleText` (spec
   * §7.3). `showAlert` was considered for the failure case but rejected: it is a transient
   * overlay that clears on its own, so it would not stay visible across repeated failed
   * polls the way a wrong "no timer running" reading would otherwise mislead the user.
   */
  #render(actionRef: WillAppearEvent<CurrentSettings>["action"], id: string): void {
    if (!actionRef.isKey()) return;

    const latest = this.#latest.get(id);
    const settings = this.#settings.get(id) ?? {};
    const fields = toDisplayFields(settings.fields as string[] | DisplayFields | undefined);
    const idleText = settings.idleText ?? "—";

    if (latest?.error) {
      void actionRef.setTitle(CONNECTION_ERROR_TEXT);
      return;
    }

    // Elapsed must be recomputed from `begin` on every tick (spec §7.3), so `nowMs` is
    // captured fresh here rather than at `onWillAppear` time.
    void actionRef.setTitle(formatDisplay(latest?.state ?? null, { fields, nowMs: Date.now(), idleText }));
  }
}
