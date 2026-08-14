# Kimai Timers for Stream Deck

Start, stop, toggle, and watch [Kimai](https://www.kimai.org/) time-tracking timers from an
Elgato Stream Deck.

![Four Kimai keys on a Stream Deck: a Start key running, a Stop key, and two Current Timer keys showing the running project with elapsed time and the running customer](docs/marketplace/01-keys.png)

Kimai's web UI is a browser tab away, which is exactly the problem: switching to it to start a
timer is the friction that makes people forget to track time at all. This plugin puts the timer
on a physical key, and puts the currently-running timer on the deck where you can see it without
looking for it.

Works with self-hosted Kimai and with [kimai.cloud](https://www.kimai.cloud/). Requires Kimai's
REST API (Kimai 2.x) and the Stream Deck app 7.1 or newer, on macOS 13+ or Windows 10+.

## The four actions

| Action | What it does |
|---|---|
| **Start Timer** | Starts a timer on a project and activity you pick when you set the key up. Optional description and tags. By default it stops whatever timer is already running first. The icon turns green while its own project and activity are the timer that is running. |
| **Stop Timer** | Stops the running timer, whatever it is. Shows an active or greyed icon depending on whether anything is running. Needs no configuration beyond the connection. |
| **Current Timer** | Displays the running timer — any combination of customer, project, activity and elapsed time. Shows text of your choosing when nothing is running. Does nothing when pressed. |
| **Toggle Timer** | One key, both directions. Press to start its project/activity; press again to stop. The icon shows which state it is in. Like Start, it stops whatever else is running before starting, unless you turn that off. |

All four share one Kimai connection: enter the URL and token once, on any key, and every key
uses it.

## Install

Download the `co.alphaomegateam.kimai.streamDeckPlugin` file and double-click it. The Stream Deck
app installs it and "Kimai Timers" appears in your actions list.

To build and install from source instead:

```bash
npm install
npm run build
npx streamdeck link co.alphaomegateam.kimai.sdPlugin
```

Or build the installable archive yourself with
`npx streamdeck pack co.alphaomegateam.kimai.sdPlugin`.

## Creating a Kimai API token

The plugin authenticates with a Bearer API token. It never asks for your Kimai password.

1. Sign in to Kimai and open your **user profile** (your name, top right).
2. Go to the **API access** tab.
3. Create a new API token. Give it a name you will recognize later, like `Stream Deck`.
4. **Copy the token immediately.** Kimai displays the value exactly once, at creation. If you
   navigate away without copying it, you cannot retrieve it — delete that token and create
   another.

This is the same flow on self-hosted Kimai and on kimai.cloud; the only difference is your base
URL. On kimai.cloud that is your tenant URL, `https://yourname.kimai.cloud`. Self-hosted, it is
whatever address you reach Kimai at — `https://kimai.example.com`, no trailing slash, no
`/en/timesheet` path, just the origin.

The URL must be `https://`. The plugin refuses plain `http://`, because the token would cross the
network in the clear.

If your Kimai admin has restricted API access by role, the token inherits your own permissions —
you can only start timers on projects you could start them on in the web UI.

### A note on how the token is stored

**Stream Deck stores plugin settings unencrypted on your local disk.** Your Kimai token is in
that file, readable by anything running as your user. This is how the Stream Deck platform
works; no plugin can opt out of it.

For a token pointing at your own Kimai, on your own machine, this is a reasonable trade — it is
roughly the same exposure as a token in a dotfile or a saved browser session. It is worth
knowing anyway, and it is worth two precautions:

- Create a **dedicated token** for the Stream Deck rather than reusing one. Then revoking it in
  Kimai's API access tab costs you nothing else.
- The token is stored in the plugin's **global** settings, never in a per-key setting. Exporting
  or sharing a Stream Deck profile does not carry the token with it.

The plugin sends the token only to the Kimai URL you configured, only over HTTPS, and never
writes it to its logs.

## Setting it up

**1. Enter your connection.** Drag any Kimai action onto a key and select it. On a **Stop Timer**
key the whole inspector is the connection panel; on the other three, expand the **Kimai
connection** section.

- **Kimai URL** — your instance's base URL, `https://…`
- **API token** — the token you just created
- **Refresh (s)** — how often the plugin asks Kimai what is running. Blank means 3 seconds.
  1 second is the floor.

Then press **Test connection**. It says either `Connected. Kimai answered at …` or what
specifically went wrong — a rejected token, a host that will not resolve, an untrusted
certificate — rather than a generic failure. These settings are global: enter them once.

**2. Add a Current Timer key.** Within a few seconds it either shows your running timer or your
idle text. If it shows `⚠ Offline`, the plugin cannot reach Kimai or the token is being
rejected — press **Test connection** to find out which.

Tick which fields you want on the key: customer, project, activity, elapsed. Two or three lines
fit comfortably; four is tight. "When idle" is the text shown when no timer is running — leave it
blank for a dash.

A name too wide for the key is wrapped onto extra lines rather than clipped. **Chars per line**
is how many characters you consider a line — 11 by default, which suits the default title font;
raise it if you shrank the title font in Stream Deck's own key settings, lower it if you enlarged
it. The elapsed time is never broken up, and the key shows at most four lines, ending in `…` when
there was more to show.

**3. Add a Start Timer key.** Open its inspector and press **Reload lists**. The Project dropdown
fills from your Kimai. Pick a project, and the Activity dropdown fills with that project's
activities. Optionally add a description and tags, which are attached to every timer this key
starts.

**Before starting: Stop the running timer** is ticked by default, which is almost certainly what
you want — pressing a Start key then behaves like "switch to this task." Untick it only if your
Kimai is configured to allow concurrent timers and you actually want them.

**4. Add Stop and Toggle keys as you like.** Stop needs nothing. Toggle is configured exactly
like Start, stop-first option included: pressing it while its own timer runs always stops that
timer, and pressing it while something *else* runs stops that other timer first unless you
untick the box.

If a dropdown is empty, press **Reload lists**. If it stays empty, the hint line under it will
tell you why — no credentials, no activities on that project, or Kimai unreachable.

## Known limitations in v1

Honest list, not a roadmap.

- **Changing the refresh interval requires restarting the plugin.** The poller reads the interval
  once when it starts. Base URL and token changes *do* apply immediately, without a restart —
  it is only the interval that doesn't. Restart from the Stream Deck app, or
  `npx streamdeck restart co.alphaomegateam.kimai`.
- **Keys only.** No Stream Deck+ dial or touchscreen support. Rotating a dial does nothing; the
  actions are key actions. This was a deliberate scope decision, not an oversight.
- **One Kimai connection for the whole plugin.** Every key talks to the same instance with the
  same token. If you track time on two separate Kimai servers, this plugin can only see one of
  them at a time.
- **"Stop running timer first" stops one timer, not all of them.** It stops the first running
  timesheet Kimai reports. On a default Kimai, which allows one active entry, that is the same
  thing. On a Kimai configured for concurrent timers, pressing Start stops one of the N running
  timers and leaves the rest going.
- **A rejected concurrent start is not retried.** With "Stop running timer first" unticked on a
  Kimai that enforces an active-entry limit, the start can be refused; the key flashes an alert
  and logs the error, and you press it again (or tick the box). The design spec floats an
  automatic "stop the other timer, retry once" path — it is deliberately not implemented,
  because verifying it needs a Kimai configured for concurrent timers that nobody has had to
  test against, and with the default setting the path is never reached.
- **Only the Current Timer key shows that Kimai is unreachable.** The other three hold their
  last icon rather than claiming your timer stopped. See Troubleshooting.
- **Elapsed time is never wrapped or shortened.** By design — breaking `H:MM` across lines would
  hurt the most time-sensitive value on the key — so a timer left running past 99 hours (e.g.
  `313:30`) can still overflow a narrow key, the same clipping this release otherwise fixes.
- **Not tested on a physical device.** v0.1.0 was built and unit-tested without a Stream Deck
  attached. The logic is covered by tests and the packaged plugin has been confirmed to boot,
  but the on-device behavior is verified by hand against
  [`docs/QA-CHECKLIST.md`](docs/QA-CHECKLIST.md) rather than by CI.

## Troubleshooting

**A Current Timer key reads `⚠ Offline`.** That is the plugin's one visible outage signal: it
cannot reach Kimai, or the token is being rejected. Press **Test connection** in any inspector —
it names the specific cause. The failure is also in
`co.alphaomegateam.kimai.sdPlugin/logs/`, logged once when it starts and once when it clears.

**Stop, Start and Toggle keys look frozen during an outage.** They are, on purpose. A failed
poll is not evidence that no timer is running, so those keys hold whatever icon they last
painted rather than greying out and claiming your timer stopped. Only the Current Timer key
reports the outage, because it is the only one with text to say it in. If you keep no Current
Timer key on your deck, you will not see an outage on the deck at all — the plugin log and
**Test connection** are how you find it.

**Dropdowns are empty.** Press **Reload lists**. The hint under each dropdown states the reason.

**A Start key alerts instead of starting.** Usually the activity no longer belongs to the
selected project. Reopen the inspector, reselect the project, and pick the activity again.

**The Property Inspector is blank.** The panel's component library failed to load. Reinstall the
plugin; if it persists, open the inspector's devtools (right-click → Inspect) and check the
console.

**Everything is stale.** Confirm the refresh interval, and remember it needs a plugin restart to
change.

## Development

```bash
npm install
npm test          # vitest
npm run build     # rollup → co.alphaomegateam.kimai.sdPlugin/bin/plugin.js
npm run watch     # rebuild on change
npx streamdeck validate co.alphaomegateam.kimai.sdPlugin
npx streamdeck pack co.alphaomegateam.kimai.sdPlugin
```

Icons: the four action icons are hand-authored SVGs in
`co.alphaomegateam.kimai.sdPlugin/imgs/actions/`, referenced directly by the manifest. The
plugin `Icon` is `imgs/plugin/icon.png` (256/512, for the listing); the `CategoryIcon` is a
separate, bolder drawing sized for the actions sidebar — source in
`assets/plugin-category-icon.svg`, rasterized to `imgs/plugin/category.png` (28) and
`category@2x.png` (56). To regenerate those two after editing the source, render the SVG at
28 and 56 CSS pixels on a transparent background, e.g.:

```bash
printf '<html><head><style>html,body{margin:0;background:transparent}img{display:block}</style></head><body><img src="%s" width="%s" height="%s"></body></html>' \
  "$PWD/assets/plugin-category-icon.svg" 28 28 > /tmp/cat28.html
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless \
  --default-background-color=00000000 --force-device-scale-factor=1 --hide-scrollbars \
  --screenshot=co.alphaomegateam.kimai.sdPlugin/imgs/plugin/category.png \
  --window-size=28,28 file:///tmp/cat28.html
```

Keep image *sources* out of the `.sdPlugin` directory: two files with the same basename and
different extensions make `streamdeck validate` warn that the manifest reference is ambiguous.

The plugin is TypeScript bundled with Rollup into a single ESM file. All Kimai calls happen in
the plugin process, never in the Property Inspector — the inspector asks the plugin for dropdown
data over the Stream Deck message channel, so the token never enters a webview. The Property
Inspector uses a vendored copy of `sdpi-components` v4.0.1 in `ui/lib/`; nothing is loaded from a
CDN, so the panels work on an offline machine.

Design notes and the implementation plan are in [`docs/`](docs/).

## License

MIT. Copyright (c) Alpha Omega Team. See [LICENSE](LICENSE).

Kimai is an independent open-source project; this plugin is not affiliated with or endorsed by
the Kimai project or by Elgato.
