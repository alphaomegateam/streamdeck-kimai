# Marketplace listing assets

Images for the Elgato Marketplace listing, kept here so a resubmission does not mean restaging a
deck from scratch. All are 1920x960 PNG, which is what Maker Console asks for both the listing
thumbnail and gallery items.

| File | Use | What it shows |
| --- | --- | --- |
| `thumbnail.png` | Listing thumbnail | Composed title card. The green is `#32D74B`, the same value the running-state icons use. |
| `01-keys.png` | Gallery, and the README header | A Start key mid-run, a Stop key, and two Current keys configured differently: one project plus elapsed, one customer. |
| `02-start-inspector.png` | Gallery | Project and activity dropdowns populated from a live Kimai, plus description, tags and the stop-first toggle. |
| `03-connection.png` | Gallery | The shared connection panel and Test connection button. |
| `04-current-inspector.png` | Gallery | Display field checkboxes, chars per line, and idle text. |

Captured on macOS against Kimai 2.57 with the plugin at v0.1.2. The Kimai URL is redacted in
`03-connection.png`; it reads as an empty field rather than a censor bar, which happens to say
"enter your own server here" better than the real value did.

## Regenerating

These go stale whenever the Property Inspector layout or the key art changes. To redo them:

1. Put only Kimai keys on a Stream Deck page, so no unrelated keys are in frame.
2. Start a timer, so the Current keys show real content rather than idle text.
3. Deselect every key first. A selected key draws a blue ring that reads as a defect in a
   listing image.
4. Capture the Stream Deck window, crop to the region you want, and pad to 1920x960 rather than
   upscaling a whole window. Screenshots taken on a 1x display do not survive being enlarged to
   fill the frame.

## Not included

Elgato asks for a demo video for plugins that integrate with an external service, and there
isn't one here yet.
