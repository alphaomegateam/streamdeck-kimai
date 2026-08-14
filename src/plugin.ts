import streamDeck from "@elgato/streamdeck";
import { CurrentTimerAction } from "./actions/current";
import { StartTimerAction } from "./actions/start";
import { StopTimerAction } from "./actions/stop";
import { ToggleTimerAction } from "./actions/toggle";
import { applyGlobalSettings, refreshConnection } from "./runtime";
import type { GlobalSettings } from "./settings";

// Keep the cached connection in step with the Property Inspector. This reads the event
// payload rather than calling `refreshConnection()`: `getGlobalSettings()` itself emits
// `didReceiveGlobalSettings`, so a listener that re-requested the settings would loop.
streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => {
  applyGlobalSettings(ev.settings);
});

// Register actions before connecting so no `willAppear` sent on registration is missed.
streamDeck.actions.registerAction(new StartTimerAction());
streamDeck.actions.registerAction(new StopTimerAction());
streamDeck.actions.registerAction(new ToggleTimerAction());
streamDeck.actions.registerAction(new CurrentTimerAction());

// R11: connect FIRST. `getGlobalSettings()` sends a command over the WebSocket and awaits
// the reply, and `Connection.send()` blocks until `connect()` has resolved — so awaiting
// the settings before connecting would deadlock module evaluation and the plugin would
// never register.
await streamDeck.connect();
await refreshConnection();
