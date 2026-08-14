import {
  action,
  SingletonAction,
  type DidReceiveSettingsEvent,
  type SendToPluginEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import type { JsonValue } from "@elgato/utils";
import type { ActiveTimerState } from "../kimai/types";
import { currentKeyTitle, toCharsPerLine, toDisplayFields, type DisplayFields } from "../logic";
import { handlePiMessage, PollerSubscriptions } from "../runtime";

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
  /** Number in the type, string in practice — see {@link toCharsPerLine}. */
  charsPerLine?: number | string;
};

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
   * The Current key issues no datasource requests, but its inspector carries the shared
   * connection block and therefore the **Test Connection** button (spec §6.1).
   */
  override async onSendToPlugin(ev: SendToPluginEvent<JsonValue, CurrentSettings>): Promise<void> {
    await handlePiMessage(ev.payload);
  }

  /**
   * Renders the key from the latest known poller state and settings.
   *
   * The failing-vs-idle-vs-running decision itself is {@link currentKeyTitle} — pure, and
   * tested. This method is only the plumbing: read the per-key caches, take the clock, paint.
   */
  #render(actionRef: WillAppearEvent<CurrentSettings>["action"], id: string): void {
    if (!actionRef.isKey()) return;

    const settings = this.#settings.get(id) ?? {};
    const fields = toDisplayFields(settings.fields as string[] | DisplayFields | undefined);
    const idleText = settings.idleText ?? "—";
    const charsPerLine = toCharsPerLine(settings.charsPerLine);

    // Elapsed must be recomputed from `begin` on every tick (spec §7.3), so `nowMs` is
    // captured fresh here rather than at `onWillAppear` time.
    void actionRef.setTitle(currentKeyTitle(this.#latest.get(id), { fields, nowMs: Date.now(), idleText, charsPerLine }));
  }
}
