# Editing a sheet from the command line

`scripts/sheet.mjs` lets an agent (or a person) read and edit a character while
someone has it open. It is a **headless joiner** of the ordinary sharing session
(see [live-editing-and-presence.md](live-editing-and-presence.md)): the browser
hosting the sheet stays its owner and does the saving, so the script never
touches Drive or localStorage and works the same for both. Each command joins,
does one thing and leaves; there is no daemon.

The code is `src/lib/agent/`, loaded through Vite's SSR loader so `src/...`
imports resolve without a build step:

- `sheet-edits.ts` — pure. `planEdits` turns path edits into reducer actions,
  running them through the app's own reducer.
- `sheet-schema.ts` — the two schema passes.
- `sheet-client.ts` — join, `FULL_SYNC`, publish, confirm.
- `cli.ts` — arguments and output.

## Why it checks what it checks

The receiving browser applies any action a peer sends, and `setFieldValue` only
warns on a bad path. So every check has to happen before publishing.

- **Old values.** Actions carry whole values and the last write wins, so
  replacing something requires `expect`. A mismatch refuses the whole batch.
  This is read-then-write, not a lock: an edit landing between the script's
  read and its publish can still be overwritten.
- **Unknown keys take two passes.** The app's schema allows keys it doesn't
  define, so `weigth` would validate and then do nothing. A strict copy of the
  schema reports them, and the caller confirms each by path with
  `--allow-unknown`. Failures of the ordinary schema can't be confirmed away.
- **Only new problems count**, so a sheet that already has a blemish is still
  editable.
- **Confirmation is a second `FULL_SYNC`.** A broker ack only says the message
  was published. It confirms the host's sheet in memory, not that it was saved.
- **Undo is a file.** Browser undo covers only that tab's own edits. `set`
  writes the reverse batch to `.sheet-edits/` (gitignored) before publishing,
  in the same format `set` reads.
- **`playSessions` is hidden and uneditable**: those uuids are credentials.
- **`schemaVersion` must match** the checkout before anything is written.

`pnpm session-smoke --only agent` covers it against a real browser.
