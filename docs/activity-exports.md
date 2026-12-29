# Save a copy of Activity

In **Settings → Activity**, choose **Export CSV**, **Export JSON**, **Export Markdown** or **Export PDF**. The choices appear only when there are saved entries. Pick a local, non-synced folder in the system Save dialog. Cancelling writes nothing. Saving neither enables recording nor clears history; clearing history later does not delete your exports.

All four formats use the same five fields from Activity: at most 200 entries less than 30 days old, newest first. There are no requests, recipients, paths, credentials, screen samples, cursor positions or tool arguments. Parachute does not upload an export or use the clipboard. The copy is outside Activity’s retention period and is not separately encrypted.

## File formats

- **JSON (`.json`):** UTF-8, with `version` (the number `1`) and `entries` (an array). Each entry has exactly the CSV column names below. `timestamp_utc` is an ISO 8601 UTC string with milliseconds, the next three fields are fixed English labels, and `reviewed` is a JSON boolean. A reader can parse these values without knowing the interface language. There is no import or replay command in Parachute.
- **Markdown (`.md`):** a plain-text table with the same values, no HTML or formulas. Its columns are **Time (UTC)**, **Category**, **Action**, **Outcome** and **Reviewed**. The last column says `true` if a review was shown; it does not say the person approved the action.
- **CSV** keeps its existing header: `timestamp_utc,category,action,outcome,reviewed`. **PDF** keeps its localized print layout. Only CSV and PDF play their existing download confirmations when sound is permitted.

Example JSON entry in a version 1 document (synthetic):

```json
{
  "version": 1,
  "entries": [
    {
      "timestamp_utc": "2026-01-01T00:00:00.000Z",
      "category": "Browser",
      "action": "Type text",
      "outcome": "Declined",
      "reviewed": true
    }
  ]
}
```

The new formats use Parachute’s existing native Save flow and atomic writer, not BUADive’s raw session trace. Parachute checks the log again after the dialog; cleared, expired or unreadable history cannot be saved from an old copy. A wrong extension or a destination in Parachute’s profile is refused for the new formats. If saving fails, choose the export again and select another destination.

## Offline checks

On Node 24, run `node --test test/activity.test.js test/command-guide.test.js test/i18n.test.js test/setup-window.test.js`. These tests use temporary records, a stubbed native dialog and a simulated Settings window. They compare the exported values with CSV, exercise rejection and atomic write failures, and check button visibility, focus, translations, Help and the existing sound cues. They do not open an OS dialog or play audio.
