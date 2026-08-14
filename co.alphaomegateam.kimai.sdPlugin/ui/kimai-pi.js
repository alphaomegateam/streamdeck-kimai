/*
 * Property Inspector glue for the Kimai plugin.
 *
 * Shared by all four inspectors; each block below no-ops unless the page it is running in
 * actually contains the elements it owns, so one file serves every panel.
 *
 * WHY THIS EXISTS AT ALL — sdpi-components v4.0.1 ships a `datasource` attribute on
 * `<sdpi-select>`, but its protocol does NOT match this plugin's:
 *
 *   1. It sends `{ event: <datasource> }` and then waits for a `sendToPropertyInspector`
 *      message whose `payload.event` EQUALS that same string. The plugin (`runtime.ts`
 *      `handlePiMessage`) answers `getProjects` with `{ event: "projects", ... }` and
 *      `getActivities` with `{ event: "activities", ... }`, so the component's own matcher
 *      would never fire and the select would sit on "Loading..." forever.
 *   2. It has no way to attach a parameter, so the activities request would go out without
 *      the `projectId` the plugin requires — one of its four silent-reply paths.
 *
 * So the dropdowns are wired by hand here: we send the request ourselves, listen for the
 * plugin's reply, and hand the results to the select as plain `<option>` light-DOM children.
 * That is a first-class path in the library — with no `datasource` attribute, `<sdpi-select>`
 * builds its item list from its `option`/`optgroup` children and re-reads them through a
 * MutationObserver whenever they change — so value binding, persistence and the placeholder
 * all keep working exactly as they do for a declarative select.
 *
 * Every request is bounded by {@link REPLY_TIMEOUT_MS}. All four of the plugin's silent
 * paths (unknown event, connection not configured, unusable `projectId`, Kimai request
 * failure) look identical from here — no reply, ever — so the timeout is what turns "silence"
 * into a readable message and an empty select instead of a spinner that never stops.
 */
(() => {
  "use strict";

  /**
   * How long to wait for the plugin to answer a datasource request.
   *
   * Comfortably longer than a healthy Kimai round trip, short enough that a user who has not
   * configured the connection yet is not left staring at a dead panel.
   */
  const REPLY_TIMEOUT_MS = 6000;

  /**
   * Mirrors `DEFAULT_DISPLAY_FIELDS` in `src/logic.ts`.
   *
   * The plugin already falls back to these when a Current key has never been configured, but
   * `<sdpi-checkbox-list>` has no `default` attribute support (its render reads only `value`),
   * so without seeding it the inspector would show four unchecked boxes while the key on the
   * deck displays customer + elapsed. Seeding stores exactly what the plugin would have
   * assumed, so this changes what the user SEES, never what the key DOES.
   */
  const DEFAULT_FIELDS = ["customer", "elapsed"];

  const client = window.SDPIComponents && window.SDPIComponents.streamDeckClient;
  if (!client) {
    // The vendored library failed to load. The static markup still renders; there is nothing
    // useful to wire up, and throwing here would only add a console error.
    return;
  }

  /** Shows `text` on a `.hint` status line, or hides the line when `text` is empty. */
  function setStatus(el, text) {
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  }

  /** Normalizes a stored id to the string form `<option value>` and `sdpi-select.value` use. */
  function idOf(raw) {
    return raw === undefined || raw === null || raw === "" ? "" : String(raw);
  }

  /**
   * Sends a request to the plugin and resolves with the payload of its reply.
   *
   * Resolves with `null` — never rejects, never hangs — when no reply arrives within
   * {@link REPLY_TIMEOUT_MS}, which is what every one of the plugin's silent paths looks like
   * from the inspector's side.
   *
   * Note `client.send("sendToPlugin", ...)` rather than `client.sendToPlugin(...)`: v4.0.1's
   * `streamDeckClient` has no `sendToPlugin` method, only the generic `send(event, payload)`.
   */
  function requestReply(request, replyEvent) {
    return new Promise((resolve) => {
      let settled = false;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.sendToPropertyInspector.unsubscribe(onMessage);
        resolve(result);
      };

      const onMessage = (ev) => {
        const payload = ev && ev.payload;
        if (!payload || payload.event !== replyEvent) return;
        finish(payload);
      };

      const timer = setTimeout(() => finish(null), REPLY_TIMEOUT_MS);
      client.sendToPropertyInspector.subscribe(onMessage);

      // `send` awaits the socket, so it resolves late rather than throwing when the PI is
      // still connecting; a genuine failure is caught here and left to the timeout.
      Promise.resolve()
        .then(() => client.send("sendToPlugin", request))
        .catch(() => finish(null));
    });
  }

  /** {@link requestReply} for the two datasource requests: resolves with the item array, or `null`. */
  async function requestItems(request, replyEvent) {
    const reply = await requestReply(request, replyEvent);
    if (reply === null) return null;
    return Array.isArray(reply.items) ? reply.items : [];
  }

  /**
   * Replaces a select's options with `items` (`{ label, value }` from the plugin).
   *
   * `label` is used verbatim — the plugin already formats projects as `Customer — Project`.
   * `textContent`, never `innerHTML`: labels are Kimai data and must not be parsed as markup.
   */
  function fillSelect(select, items) {
    select.replaceChildren(
      ...items.map((item) => {
        const option = document.createElement("option");
        option.value = String(item.value);
        option.textContent = String(item.label);
        return option;
      }),
    );
  }

  /**
   * True when the shared connection looks configured.
   *
   * Only used to replace a six-second wait with an immediate, accurate message; the token is
   * tested for presence and never read into the DOM or logged. Races a short timeout so a
   * lost `didReceiveGlobalSettings` cannot wedge the panel — on timeout we assume configured
   * and let the datasource request answer the question instead.
   */
  async function isConnectionConfigured() {
    const settings = await Promise.race([
      client.getGlobalSettings().catch(() => undefined),
      new Promise((resolve) => setTimeout(() => resolve(undefined), 3000)),
    ]);

    // `undefined` means "we could not tell" — proceed rather than accuse the user.
    if (!settings) return true;
    return Boolean(settings.baseUrl) && Boolean(settings.apiToken);
  }

  /** Wires the Project / Activity dropdowns on the Start and Toggle inspectors. */
  async function initTimerKey() {
    const projectEl = document.getElementById("project");
    const activityEl = document.getElementById("activity");
    if (!projectEl || !activityEl) return;

    const projectStatusEl = document.getElementById("project-status");
    const activityStatusEl = document.getElementById("activity-status");
    const reloadEl = document.getElementById("reload");

    const UNREACHABLE = "Couldn't reach Kimai. Check the connection below, then choose Reload.";
    const UNCONFIGURED = "Add your Kimai URL and API token below, then choose Reload.";

    // Resolves once Stream Deck has handed the inspector its action info, which carries this
    // key's stored settings — so the project we load activities for is known before any
    // `valuechange` can arrive, and the listener below can tell a restore from a real edit.
    const info = await client.getConnectionInfo();
    const stored = (info && info.actionInfo && info.actionInfo.payload && info.actionInfo.payload.settings) || {};

    /** The project whose activities are currently loaded. */
    let loadedProjectId = idOf(stored.projectId);

    /** Guards against an out-of-order activities reply overwriting a newer one. */
    let activityRequest = 0;

    // `useSettings` returns a [read, write] pair bound to a settings key. Used to clear
    // `activityId` directly, so the clear lands even in the (rare) case where the select
    // element has not restored its own value yet and would therefore save nothing.
    const [, saveActivityId] = window.SDPIComponents.useSettings("activityId", null, null, true);

    async function loadProjects() {
      setStatus(projectStatusEl, "Loading projects…");

      const items = await requestItems({ event: "getProjects" }, "projects");
      if (items === null) {
        fillSelect(projectEl, []);
        setStatus(projectStatusEl, UNREACHABLE);
        return;
      }

      fillSelect(projectEl, items);
      setStatus(projectStatusEl, items.length === 0 ? "Kimai returned no projects." : "");
    }

    async function loadActivities(projectId) {
      const token = ++activityRequest;

      if (!projectId) {
        fillSelect(activityEl, []);
        setStatus(activityStatusEl, "Choose a project first.");
        return;
      }

      setStatus(activityStatusEl, "Loading activities…");
      const items = await requestItems({ event: "getActivities", projectId }, "activities");

      // A newer project selection has already been made; that request owns the select now.
      if (token !== activityRequest) return;

      if (items === null) {
        fillSelect(activityEl, []);
        setStatus(activityStatusEl, UNREACHABLE);
        return;
      }

      fillSelect(activityEl, items);
      setStatus(activityStatusEl, items.length === 0 ? "This project has no activities." : "");
    }

    /**
     * Fills both dropdowns.
     *
     * The two requests run CONCURRENTLY: each is bounded by {@link REPLY_TIMEOUT_MS}, and
     * awaiting them in sequence would make an unreachable Kimai take twice as long to say so.
     *
     * The "is it even configured?" check lives here rather than inside either loader so it
     * costs one round trip instead of two, and so an unconfigured connection reports the same
     * actionable message on both lines instead of blaming the project selection.
     */
    async function loadAll() {
      if (await isConnectionConfigured()) {
        await Promise.all([loadProjects(), loadActivities(loadedProjectId)]);
        return;
      }

      // Claim the activities slot so an in-flight reply cannot overwrite this message.
      activityRequest += 1;
      fillSelect(projectEl, []);
      fillSelect(activityEl, []);
      setStatus(projectStatusEl, UNCONFIGURED);
      setStatus(activityStatusEl, UNCONFIGURED);
    }

    // Attached before the first load so no user edit is missed, and after `loadedProjectId`
    // is seeded so the element's own restore of the stored value is recognised as a no-op.
    projectEl.addEventListener("valuechange", () => {
      const projectId = idOf(projectEl.value);
      if (projectId === loadedProjectId) return;

      loadedProjectId = projectId;

      // The stored activity belongs to the project the user just left. Leaving it would let
      // the key POST project A with an activity from project B, which Kimai rejects — an
      // error the user would have no way to explain.
      activityEl.value = undefined;
      saveActivityId(undefined);

      void loadActivities(projectId);
    });

    if (reloadEl) {
      reloadEl.addEventListener("click", () => void loadAll());
    }

    await loadAll();
  }

  /**
   * Wires the **Test Connection** button, present in all four panels (spec §6.1).
   *
   * The inspector never calls Kimai itself — it cannot (CORS), and the token must not enter a
   * webview — so the button asks the plugin to run the check and reports the sentence the
   * plugin sends back. That sentence names the specific failure (401 / DNS / TLS / …) per
   * spec §11; see `describePingFailure` in `src/logic.ts`.
   *
   * The button is disabled for the duration so a second click cannot leave two replies racing
   * for the same status line.
   */
  function initTestConnection() {
    const buttonEl = document.getElementById("test-connection");
    const statusEl = document.getElementById("test-connection-status");
    if (!buttonEl) return;

    buttonEl.addEventListener("click", async () => {
      if (buttonEl.disabled) return;
      buttonEl.disabled = true;
      setStatus(statusEl, "Testing…");

      try {
        const reply = await requestReply({ event: "testConnection" }, "testConnection");

        // Unlike a datasource request, silence here is never expected — the plugin always
        // answers this one — so it means the plugin is not running or not listening.
        setStatus(
          statusEl,
          reply === null
            ? "No answer from the plugin. Try restarting Stream Deck."
            : String(reply.message || (reply.ok ? "Connected." : "Connection failed.")),
        );
      } finally {
        buttonEl.disabled = false;
      }
    });
  }

  /** Seeds the Current inspector's field checkboxes on a key that has never been configured. */
  async function initCurrent() {
    const fieldsEl = document.getElementById("fields");
    if (!fieldsEl) return;

    const info = await client.getConnectionInfo();
    const stored = (info && info.actionInfo && info.actionInfo.payload && info.actionInfo.payload.settings) || {};

    // Anything already stored — including a deliberately empty selection — is the user's.
    if (stored.fields !== undefined && stored.fields !== null) return;

    // `updateComplete` guarantees the element's `firstUpdated` has run and its settings
    // writer is attached, so assigning `value` below is actually persisted.
    await customElements.whenDefined("sdpi-checkbox-list");
    await fieldsEl.updateComplete;
    fieldsEl.value = DEFAULT_FIELDS.slice();
  }

  // Each initializer no-ops on the pages it does not own. Failures are logged rather than
  // left as an unhandled rejection — the panel keeps working, minus its dynamic parts, and a
  // reason is visible in the inspector's console. Nothing logged here touches the API token.
  const report = (where) => (err) => console.error(`Kimai property inspector (${where}):`, err);
  void initTimerKey().catch(report("dropdowns"));
  void initCurrent().catch(report("display fields"));
  try {
    initTestConnection();
  } catch (err) {
    report("test connection")(err);
  }
})();
