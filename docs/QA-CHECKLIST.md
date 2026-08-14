# Kimai Timers — on-device QA checklist

**Status: nothing in this document has been executed.** No Stream Deck device was attached to
the build machine, so every check below is written for a human to run and record. Where a claim
*was* verified some other way (unit test, live API call, simulated packed install), it is
labelled as such and appears under [Already verified](#already-verified) — everything in the
numbered sections is open.

Fill in the Result column as you go. Anything that fails, note the actual behavior; several of
these checks exist specifically because the failure mode is silent.

## Setup

You need a Stream Deck (any key model), the Stream Deck app 7.1 or newer, and a Kimai instance
you can safely start and stop real timers on. **Prefer a test project** — several checks below
start and stop timers, and those become real timesheet entries.

Two profiles help: one with no credentials entered, one fully configured. The unconfigured
profile is the only way to test the first-run path more than once.

**Section 1 runs against the packed build, so build the archive first — it is not a by-product
of `link`.** Start here:

```bash
npm test
npm run build
npx streamdeck pack co.alphaomegateam.kimai.sdPlugin --force
git checkout -- co.alphaomegateam.kimai.sdPlugin/manifest.json   # pack reformats it in place
```

That writes `co.alphaomegateam.kimai.streamDeckPlugin` in the repo root (gitignored). Double-click
it to install, then do **section 1**.

Do not `link` before section 1. A linked build resolves files straight out of your source tree,
so it cannot fail the way a bad archive fails — it will happily render panels whose assets never
shipped. If you have already linked, unlink before installing the archive:

```bash
npx streamdeck unlink co.alphaomegateam.kimai.sdPlugin
```

Once section 1 passes, the linked build is the faster loop for sections 2–10, since a code change
needs only a restart rather than a repack:

```bash
npx streamdeck link co.alphaomegateam.kimai.sdPlugin
npx streamdeck restart co.alphaomegateam.kimai
```

**Logs land next to whichever copy of the plugin is running**, because the SDK writes them
relative to the plugin process's own working directory. The two builds therefore log to two
different places, and looking in the wrong one reads as "no log file created":

```bash
# Packed install (sections 1, and any check on the installed artifact) — macOS
tail -f ~/Library/Application\ Support/com.elgato.StreamDeck/Plugins/co.alphaomegateam.kimai.sdPlugin/logs/*.log

# Linked dev build (sections 2-10, after you re-link)
tail -f co.alphaomegateam.kimai.sdPlugin/logs/*.log
```

On Windows the packed install lives under `%APPDATA%\Elgato\StreamDeck\Plugins\`.

An empty or absent log directory for the packed build is itself a finding — the SDK creates the
file as the plugin process starts, so nothing there means the process never got that far. Check
1.2 depends on reading the right file.

---

## 1. Packaging and startup — do these first, against the packed build

These gate everything else. A packaging fault makes later checks fail for reasons that have
nothing to do with the behavior being tested.

| # | Check | Expected | Result |
|---|---|---|---|
| 1.1 | Install the `.streamDeckPlugin` by double-clicking it. | Stream Deck accepts it and "Kimai Timers" appears in the actions list with four actions. | |
| 1.2 | Immediately check the log directory **for the installed plugin** — the packed path in Setup, not the repo. | No `ERR_MODULE_NOT_FOUND`, no `Cannot use import statement outside a module`, no uncaught exception at startup. A lone `Kimai polling failed: No Kimai connection configured.` is the expected line before credentials are entered, and a good sign: it proves the process started, the module graph loaded, and poll failures are being logged at all. Exactly one such line, not one per poll. | |
| 1.3 | Open any Property Inspector panel. | Fields render as **styled controls** — labelled rows, a real text box, a real dropdown. If you see raw unstyled text or a blank panel, `ui/lib/sdpi-components.js` did not ship. **This fails silently**: the component loader throws nothing you will see without devtools. | |
| 1.4 | Right-click inside the Property Inspector → Inspect (devtools), Console tab. | No red errors, in particular no 404 for `lib/sdpi-components.js`. | |
| 1.5 | **Offline render.** Disconnect the machine from the network entirely. Close and reopen each of the four panels. | Every panel still renders fully styled. This is the real proof of the no-CDN requirement — a CDN reference would degrade to unstyled controls here and nowhere else. | |
| 1.6 | Key icons on the deck. | Each of the four actions shows its own artwork, not a generic placeholder — confirms `imgs/` shipped. | |
| 1.7 | The "Kimai Timers" heading in the actions sidebar. | Its small stopwatch icon is crisp, not a blurry or washed-out shrink of a large image. `Icon` (256/512) and `CategoryIcon` (28/56) are now separate drawings; a soft or faint icon here means the wrong one is being used. | |

## 2. Connection panel

Drag a **Stop Timer** key onto the deck and select it; its inspector is the shared connection
panel.

| # | Check | Expected | Result |
|---|---|---|---|
| 2.1 | Panel contents. | Kimai URL, API token, Refresh (s), a **Test connection** button, and the hint line. | |
| 2.2 | Type `http://x` in Kimai URL. | Field shows the invalid marker. | |
| 2.3 | Change it to `https://…`. | Marker clears. | |
| 2.4 | Type `HTTPS://your-kimai-host` (uppercase scheme). | **Accepted, not flagged.** The plugin accepts an uppercase scheme, so the field must too. Regression check for the case-sensitivity fix. | |
| 2.5 | API token field. | Shows dots, not characters. | |
| 2.6 | Leave Refresh blank. | Placeholder shows a grey `3`. | |
| 2.7 | Enter a real URL + token. Select a different key, come back. | All three values still present. | |
| 2.8 | Open a *second* Stop key. | Same values pre-filled — they are global, one connection for all keys. | |
| 2.9 | Change the base URL or token to something valid-but-different while keys are on the deck. | Takes effect **without** restarting the plugin (the client is rebuilt per poll). | |

### Test connection (spec §6.1, §11)

The button is in all four panels — the Stop panel and the **Kimai connection** block of the
other three. Every check below is about the *specific* message: "connection failed" would send
a user to the wrong fix, which is the whole reason this reports a cause.

| # | Check | Expected | Result |
|---|---|---|---|
| 2.10 | Correct URL + token. Press **Test connection**. | Within a few seconds: `Connected. Kimai answered at https://…`. The URL echoed back is the normalized one (no trailing slash). | |
| 2.11 | Clear the API token. Press it. | `API token is required.` — no network call is made. | |
| 2.12 | Restore the URL, replace the token with garbage. Press it. | Names the **401** and points at the token. Not a generic failure, and **not the token itself**. | |
| 2.13 | Point the URL at a hostname that does not exist (`https://no-such-host.invalid`). Press it. | Says the host name could not be resolved (DNS). | |
| 2.14 | Point it at a host that is up but has no Kimai (e.g. `https://example.com`). Press it. | Says it reached a server with no Kimai API there (404), and points at the URL — *not* at the token. | |
| 2.15 | If you have one available: a host with a self-signed or expired TLS certificate. | Says the certificate is untrusted / expired. Skip if you have nothing to point at, and note it as skipped. | |
| 2.16 | **Type a fresh token and press the button immediately**, without clicking elsewhere first. | The **new** token is tested, not the previous one. The plugin re-reads its global settings for each test, but the panel saves on a debounce — if this ever tests the old value, that race is real and worth recording. | |
| 2.17 | Press it twice quickly. | The button greys out while a test is in flight; one message, no interleaving. | |
| 2.18 | Repeat 2.10 from the Start, Toggle and Current panels. | Same behavior in all four. | |
| 2.19 | After all of the above, grep the logs for your token (see 7.6). | Zero matches. Test connection logs its outcome; it must never log the credential. | |

## 3. Current Timer key

| # | Check | Expected | Result |
|---|---|---|---|
| 3.1 | Place a **Current Timer** key with a timer running in Kimai. | Shows customer and elapsed time. | |
| 3.2 | Watch it for ~15 s. | Elapsed ticks up once per poll — it does not freeze. | |
| 3.3 | Stop the timer in Kimai's web UI. | Within one poll the key shows the idle text. | |
| 3.4 | Brand-new key, before touching anything. | **Customer** and **Elapsed** are ticked, Project and Activity are not — and the key shows exactly those two lines. The panel and the key must agree. | |
| 3.5 | Tick Project. | A third line appears on the key with no plugin restart. | |
| 3.6 | Untick everything. | Key falls back to the idle text. | |
| 3.7 | Leave "When idle" blank, stop all timers. | Key shows `—`. | |
| 3.8 | Type `Idle` in "When idle". | Key shows `Idle`, again with no restart. | |
| 3.9 | Expand **Kimai connection** inside this panel. | Holds the same shared values as section 2. | |
| 3.10 | **Nested customer name.** With a timer running on a project that has a customer, confirm the key shows the *customer*, not the project or a blank. | **Largely closed after this document was written.** A live read against Kimai 2.57.0, with a real timer running, confirmed the active-timer call returns customer, project *and* activity names together in one request — no second lookup — exactly as spec §5 claims. Still unproven is only the precise field *path* (`project.customer.name`), because that read went through a formatting layer rather than raw JSON. So if the customer line is blank while Kimai's web UI shows one, the data is definitely present and only the mapping is wrong — capture the raw JSON below. | |

To capture the raw shape for 3.10, with a timer running:

```bash
TOKEN=$(op read "op://<vault>/<item>/credential")
curl -s -H "Authorization: Bearer $TOKEN" "https://<your-kimai>/api/timesheets/active" | jq '.[0]'
unset TOKEN
```

## 4. Start Timer key

| # | Check | Expected | Result |
|---|---|---|---|
| 4.1 | **Before credentials**, open a Start inspector. | Both hints read "Add your Kimai URL and API token below, then choose Reload." Both dropdowns show their placeholder. **Nothing spins.** | |
| 4.2 | Expand **Kimai connection**, enter URL + token, press **Reload lists**. | Project dropdown fills within a few seconds. | |
| 4.3 | Project labels. | Projects with a customer read `Customer — Project` (em dash). | |
| 4.4 | Pick a project. | Activity dropdown fills. | |
| 4.5 | **Pick a project that has its own activities** (not just globals). | The list contains that project's own activities. Regression check for the `globals` fix — before it, this list showed only generic global activities and silently omitted the project's own. Compare against Kimai's web UI for the same project. | |
| 4.6 | Pick a project that has no activities. | Hint reads "This project has no activities." | |
| 4.7 | Pick an activity, type a Description and Tags. Press the key. | A timer starts in Kimai with that project, activity, description and tags. | |
| 4.8 | The Current key. | Reflects the new timer within one poll. | |
| 4.9 | **Change the Project on a key that already has an activity stored.** | Activity resets to its placeholder and reloads for the new project. Then **press the key: it must start a timer, not flash an alert.** A retained stale activity from the old project fails at press time with an error the user cannot explain. | |
| 4.10 | "Before starting: Stop the running timer" on a brand-new key. | **Ticked.** | |
| 4.11 | Untick it, switch keys, come back. | Still unticked. | |
| 4.12 | **Restart Stream Deck entirely** with it unticked, then reopen. | Still unticked, and the key still does *not* stop the running timer. This default is the only one that changes behavior rather than just display — "never stored means ON" must not silently revert an explicit OFF. | |
| 4.13 | With it ticked: start timer A, then press Start key B. | A stops, B runs. | |
| 4.14 | **With it unticked**: start timer A, then press Start key B. | Kimai reports `Active Entries Limit: 1`. Whether it auto-stops A or rejects B was **not** tested on the build machine (it would have written to production). Either outcome is acceptable *provided the key fails gracefully* — a red alert on the key and a logged error, never a silent no-op and never a stuck key. Record which of the two Kimai does. | |
| 4.15 | Place two Start keys pointed at different projects. Edit one. | The other is undisturbed. | |
| 4.16 | **Icon state** (spec §7.1). Press the key to start its timer. | Within one poll the icon turns green (`start-running`). | |
| 4.17 | Stop that timer in Kimai's web UI. | Within one poll the icon returns to the white play glyph. | |
| 4.18 | Start a timer for a *different* project. | The key stays white — it highlights only for **its own** project + activity. | |
| 4.19 | Two Start keys, different projects, one timer running. | Only the matching key is green. | |
| 4.20 | **Drag a fresh Start key onto the deck while a timer for some other project runs.** | It shows the white play glyph, not green. This is the state-order check: manifest index 0 must be the normal art, since that is what a key shows before any `setState`. A green key here means the `States` array is inverted. | |

## 5. Stop Timer key

| # | Check | Expected | Result |
|---|---|---|---|
| 5.1 | With no timer running. | Key shows the idle (greyed) state. | |
| 5.2 | Start a timer. | Within one poll the key shows the active state. | |
| 5.3 | Press it. | Timer stops; Current key returns to idle; the Stop key returns to idle. | |
| 5.4 | Press it with nothing running. | Graceful — an alert or a no-op, not an error state the key gets stuck in. | |
| 5.5 | **First-tick poll failure** (Stop's version of 6.6). Stop Kimai, then drag a *fresh* Stop key onto the deck. | It sits on the manifest default state — index 0, `stop-active` — i.e. it reads "a timer is running" when the truth is "cannot reach Kimai". Known, and deliberately not fixed in v0.1.0: correcting it means reordering `States`, which would invert the icon on every existing key, or adding a third state. **Confirm the log records the failure.** Record how misleading this feels in practice — it is the input to whether v1.1 adds an "unknown" state. | |
| 5.6 | Restore Kimai, start a timer, wait for the Stop key to show active. **Then** take Kimai down and press the key. | The key keeps its active icon (it holds its last paint) and the press attempts the stop, alerting when the request fails. It must not grey out and it must not no-op with "nothing running" — a failed poll is not evidence the timer ended. A brand-new Stop key that has never had a successful tick *will* alert, correctly: it has never been told about any timesheet. | |

## 6. Toggle Timer key

| # | Check | Expected | Result |
|---|---|---|---|
| 6.1 | Panel fields. | Same as Start, **including** the "Before starting: Stop the running timer" checkbox, ticked by default. (Earlier builds omitted it and Toggle always stopped the other timer; spec §6.2 lists the setting under "Start / Toggle".) | |
| 6.2 | Repeat 4.2–4.5 and 4.9 on this panel. | Same results. | |
| 6.3 | Press with nothing running. | Starts a timer; icon changes to running. | |
| 6.4 | Press again. | Stops; icon returns to idle. | |
| 6.5 | Configure it for an already-running timer's project + activity. | Icon shows running. | |
| 6.6 | **First-tick poll failure.** Stop Kimai (or block the host in `/etc/hosts`), then drag a *fresh* Toggle key onto the deck. | The key sits on the manifest default state — index 0, `toggle-idle` — i.e. it reads "not running" when the truth is "cannot reach Kimai." This is by design: Toggle deliberately does not repaint on a failed poll. **Confirm the log records the failure**, so the state is at least diagnosable. If this is judged too misleading in practice, it is a v1.1 change, not a bug in this build. | |
| 6.7 | Restore Kimai. | Key resolves to the correct state within one poll. | |
| 6.8 | **Stop-first, ticked** (the default). Start timer A in Kimai's web UI, then press a Toggle key configured for a *different* project. | A stops, the Toggle key's timer runs, its icon goes green. | |
| 6.9 | **Stop-first, unticked**, on a Kimai that allows concurrent timers. Repeat 6.8. | A keeps running and the Toggle key's timer starts alongside it. On a Kimai limited to one active entry, expect the start to be refused: a red alert and a logged error, never a silent no-op. **Record which.** Before this fix Toggle stopped A regardless of the setting, silently closing a timesheet the user never asked to close. | |
| 6.10 | Press the Toggle key again while its own timer runs, with stop-first **unticked**. | Still stops its own timer. The setting governs the start branch only. | |

## 7. Error handling and recovery

| # | Check | Expected | Result |
|---|---|---|---|
| 7.1 | Replace the token with garbage. | **Only the Current Timer key changes**: its title becomes `⚠` above `Offline`. Stop, Start and Toggle keep whatever icon they last painted and do **not** grey out or flash an alert — a failed poll is not evidence that no timer is running (the policy is written out above `PollerSubscriptions` in `src/runtime.ts`). The log records the failure **once** on entering the failed state, not once per poll. | |
| 7.2 | Keep watching for a minute, with a request-level view of Kimai open — its web-server/reverse-proxy access log (`tail -f`) or a proxy such as `mitmproxy`. | Requests to `/api/timesheets/active` get further apart: roughly 6 s, then 12 s, then 24 s, then every 30 s. The plugin log is *not* a way to see this — failures log once per transition and successes never log, so there is nothing to watch there. If you have no access to the server's log, skip this: the arithmetic is pinned by `src/state/poller.test.ts` ("backs off … and caps at 30s"). | |
| 7.3 | Restore the correct token. | Keys recover without a plugin restart. | |
| 7.4 | Press **Reload lists** with a garbage token. | Within ~6 s both hints read "Couldn't reach Kimai…" and the lists empty. No spinner, no frozen panel. | |
| 7.5 | Fix the token, press Reload. | Lists come back. | |
| 7.6 | **Token never appears in logs.** `grep` the whole log directory for a distinctive substring of your token. | Zero matches. | |
| 7.7 | **The warning glyph renders.** With the token still garbage, look closely at the Current Timer key. | The first line is a warning triangle `⚠` (U+26A0), **not** an empty box, a question mark in a diamond, or a blank. It is a font glyph, not an image, so it depends on whatever font Stream Deck renders key titles with — check this on **both macOS and Windows**. If it tofus on either, the fix is to replace the character (e.g. with plain `Offline`) or to move the signal into artwork. | |
| 7.8 | While the token is garbage, watch the Stop, Start and Toggle keys. | They hold their previous icons. None greys out, none flashes an alert. Confirms the poll-failure policy (see 7.1). | |

```bash
grep -r "<first 8 chars of your token>" co.alphaomegateam.kimai.sdPlugin/logs/ ; echo "exit $? (1 = clean)"
```

## 8. Poll interval

| # | Check | Expected | Result |
|---|---|---|---|
| 8.1 | Set Refresh to `1`. Restart the plugin. | Keys update about once a second. | |
| 8.2 | Set Refresh to `0`. Restart the plugin. | Treated as the 1 s floor, not zero. Keys keep updating. | |
| 8.3 | Set Refresh to blank. Restart the plugin. | Treated as the 3 s default. Keys keep updating. | |
| 8.4 | **Type `abc`** into Refresh. | The panel accepts it with **no visible complaint** — the field has a digits `pattern`, but it is deliberately not `required` (blank must stay legal), and sdpi-components v4.0.1 only styles `input:required:invalid`, so a pattern mismatch here never renders any marker. The value is still *stored* as typed. Restart the plugin and confirm the fallback holds: 3 s default, **key keeps updating**. A non-numeric entry must never stop the poller. | |
| 8.5 | Change Refresh *without* restarting. | **The old interval stays in effect.** This is a known v1 limitation — the poller captures its interval at construction. Confirm the behavior, and confirm the README documents it. | |

## 9. Property Inspector layout in the real panel chrome

`ui/kimai-pi.css` hard-codes a 95px label column and `#969696` hint text on the library's
`#2d2d2d` background. Those numbers were chosen without ever seeing the real panel.

| # | Check | Expected | Result |
|---|---|---|---|
| 9.1 | Open each of the four panels at the app's default panel width. | Labels are not truncated; the label column lines up with the library's own rows rather than sitting a few pixels off. | |
| 9.2 | Hint text legibility. | `#969696` on `#2d2d2d` is readable, not washed out. | |
| 9.3 | Narrow the Stream Deck window as far as it goes. | No horizontal scrollbar, no controls clipped or overlapping. | |
| 9.4 | Long values — a project named 40+ characters, a long description. | Wraps or ellipsises; does not blow out the layout. | |
| 9.5 | If the app offers a light appearance, switch to it. | Panels remain legible (they follow the library's own theming). | |

## 10. Persistence

| # | Check | Expected | Result |
|---|---|---|---|
| 10.1 | Configure all four key types. Quit Stream Deck completely. Reopen. | Every key returns with its settings and correct state within one poll. | |
| 10.2 | Reboot the machine. | Same. | |

---

## Already verified

Do not re-do these; they are recorded so the open list above stays honest about what is and
isn't outstanding.

- **The unit tests pass** (`npm test`). They cover the Kimai client (request shape, Bearer
  header, URL normalization, error mapping, `ping`), settings coercion, display formatting, the
  Current key's offline-vs-idle-vs-running title, toggle decisions, the Test Connection error
  messages, and the poller's state flattening, elapsed computation, mid-await stop, backoff
  arithmetic, idle-when-no-subscribers, and one-call-many-subscribers fan-out. No count is
  quoted here on purpose — a number in prose rots the moment a test is added.
- **`npx streamdeck validate`** passes against the built `.sdPlugin`.
- **The `globals` parameter fix** was verified against a live Kimai 2.57.0 by direct API call:
  `?project=25&visible=1` returned the project's own 2 activities, `&globals=1` returned 8
  globals and *none* of the project's own. Check 4.5 confirms the fix reaches the UI.
- **The packed plugin starts.** A packed install was simulated by copying the `.sdPlugin` to a
  bare directory with no `node_modules` and no enclosing `package.json`, then launching it the
  way Stream Deck does. Before the fix it died with `ERR_MODULE_NOT_FOUND: Cannot find package
  'ws'`; after, it loads its full module graph, reads its manifest, registers its actions, and
  blocks on the Stream Deck WebSocket — failing only with `ECONNREFUSED` because no Stream Deck
  was listening. Checks 1.1–1.2 confirm this on real hardware.
- **`ui/lib/sdpi-components.js` and `imgs/` are inside the archive** — verified by listing the
  `.streamDeckPlugin` zip. Check 1.3 confirms the file actually *loads*, which listing cannot.
- **The active-timer call carries customer, project and activity names in one request** —
  confirmed live against Kimai 2.57.0 with a real running timer. This is the architectural claim
  spec §5 rests on ("no second lookup"), and it holds. Only the exact field path is still
  unproven; see 3.10.
- **`GET /api/version` exists and responds** on Kimai 2.57.0 — this is the endpoint the Test
  Connection button pings, so the button will not report a false failure for a missing endpoint.
  Check 2.10 still confirms the round trip through the panel.
- **Kimai's concurrent-timer limit is 1** (`Active Entries Limit: 1`, tracking mode `default`,
  overlapping allowed) — read from the live server config. What is still open is only whether a
  concurrent start *auto-stops* or *rejects*; see 4.14.

## Not verifiable without a device, and not covered above

- Behavior on Stream Deck+ dials and touchscreens — out of scope by design (keys only).
- Windows. Everything above was written on macOS; the plugin declares Windows 10+ support in the
  manifest but no Windows machine was involved at any point in the build.
