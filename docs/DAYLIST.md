# Daylist: start with one dispatch day

**Who it is for:** an operator checking holds, payment instructions and exceptions against one day's list. Open **Daylist.html** for offline tools or **Open Daylist.cmd** on Windows for optional local language help. The [quick start](../pilot/Start%20here.txt) is included. No account or linked device. Currently uses Indian dates, rupees and an English interface with Hindi/Hinglish shortcuts.

## Before you pilot

Try **Plan my day → open a source → verify the request → flag for edit** on fictional data first. A flag is not a confirmed mistake. Apply changes separately to the authoritative list. The actual business retains the dispatch and money decisions.

- Use one site and service date at a time. Never mix businesses or paste bulk private chat history. Use authorized aliases and scope updates to the service date. Missing IDs, ambiguous matches, quoted instructions and relative dates need review.
- Start with ID and Name. Copy straight from Excel, including headers, or type stops. Optional Zone, Time Slot, Collect. Do not put a balance, payment claim or order price in Collect. Signs, unclear numbers, ranges, missing values and duplicate IDs can invalidate the subtotal. It reflects the **input list before edits**.
- **Export day** includes private text and decisions as unencrypted JSON. Keep it outside synced folders. **Open file** starts a separate working copy. Exported days do not include business rules or remembered column choices. Only the separate summary export uses an allowlist of counts.
- To stop: save any work, close the tab and press Ctrl+C in the terminal. To roll back, resume the original list; this assistant never replaces it. No background sync with a master, scheduler, shared database, receipt processor or WhatsApp.

## Start with a spreadsheet

1. **New workday** → choose a workspace or a new business. Confirm the service date. Prepare one day's stops: Daylist does **not** filter a subscriber master or a multi-day ledger by date.
2. **Import spreadsheet** → choose a trusted, values-only Excel (.xlsx), UTF-8 CSV or TSV. Choose a visible worksheet and the header row. Check the suggested matches or select columns manually. Map a short, stable ID and an alias. Leave optional fields unselected if unsure. Review the first three rows, total count and identity warnings. Only selected fields become route data.
3. Choose **Remember** if you want this mapping suggested again. **Use these rows** → **Open workday**. Check a row with the agent and compare the planned collection subtotal to the source. Then **Save to this PC**. The last explicitly remembered set of choices is scoped to this business and an exact fingerprint of its ordered headings. A different layout needs fresh review.

Limits: 4 MB input, 16 MB of selected Excel archive content, 100 columns, 2,000 source rows and 1,500 stops. The route and updates each have a 150,000-character limit. For complex Excel formats, hidden rows, formulas or errors, resolve them in the original first and export a clean values-only copy. IDs use letters A–Z, digits, hyphens or underscores, starting with a letter or digit. Use text IDs to preserve leading zeroes. The assistant recognizes common English and Hindi headings; it does not infer arbitrary accounting or subscription logic.

## Workspaces and owner rules

The launcher on Node 24 or 22.13+ uses the built-in SQLite module, with no separate installation. **Save to this PC** writes the current day, updates and decisions. Changes are not autosaved. **Workspaces** reopens a saved date, and **New workday** starts another date. A date already in use or an out-of-date copy won't overwrite another save. Export the unsaved copy first if needed, then reopen and compare. Each business has a unique name and an internal ID. Shared customer codes across businesses are fine.

After saving, **Owner rules** lets the operator record an approved instruction per type of check. Clear an instruction to remove it; confirm and save the revised set. The current rules appear on matching reviews, including older dates, and under **Our rules** in Ask. They never decide a check, record a receipt, or train a model. Approval is self-attested, not an authenticated owner signature. Treat one-off decisions separately.

## How it works

    Browser: local spreadsheet → mapped roster + notes → review → private export
                                              ↕
                          optional loopback launcher → local SQLite (explicit saves)
                                                     → dedicated local Ollama (language help)

The offline HTML has a hashed script, no external assets and no network permission. The separate Node launcher serves this page on a random IPv4 loopback port. Only same-origin requests can invoke inference. It starts a dedicated Ollama child with cloud disabled and looks for a supported existing tag; it does not pull models. Model metadata is checked before inference. Only an unrecognized question or one selected note goes to that local model. A fixed set of read-only views and exact-source quote checks constrain the response. **A valid quote does not prove the suggested meaning.** The model gets neither a DB connection nor a messaging tool.

The original spreadsheet stays in the browser. Workspaces are **not encrypted or access-controlled between people on one PC**. Use separate OS accounts for people who should not see each other's data. The launcher stores workspaces in `.daylist/workspaces.db` under your OS user folder. Keep it outside cloud sync. To back up, stop every launcher first and copy that folder to private local storage. Browser extensions, print spooling and synced downloads are outside this boundary. Saved days are working copies, not an audit ledger. There is no automatic migration to the separate owner console.

## Build and test

From the project checkout with Node 22/24 and the locked dependencies installed:

- `npm run daylist` builds the local kit and opens the Windows browser.
- `npm run check:pilot` gates a build on TypeScript, tests, the synthetic console workflow and a tools-only package test. No real model or live data is required.
- Only distribute the allowlisted portable kit. Do not send source checkouts or the legacy console ZIP. The separate legacy modes have network adapters.
- Before each release, check a local model if available, a model-free machine, a small screen, keyboard navigation and a private save/open round trip. All safety tests must pass: ambiguous identities, unsupported receipts, untrusted model output, duplicate decisions, stale drafts and late updates. Test count and synthetic examples are not evidence of customer use.

## Measuring a pilot

Choose the operating days up front. Log the time the current process takes and time for the same work including assisted review and corrections. Keep negative results and missed days. Record staff-confirmed catches separately from flags. Count paid software pilots separately from the shop's own subscribers and collections.

For the separate console's historical plan comparisons, keep a private local `.pilot/calendar.json` and both approved source files under that directory. Use a trusted calendar, one pair per service date, no duplicate files. Explicitly include missing days:

```json
[
  {"date":"2026-12-17","bot":"draft.xlsx","staff":"reference.xlsx","manualMinutes":30,"assistedMinutes":35},
  {"date":"2026-12-18"}
]
```

Run `npm run pilot:score -- .pilot/calendar.json`. Time fields are optional but paired. Optional botSheet and staffSheet select a particular tab. No DB is opened. Unique ID overlap = twice the number of unique shared ID pairs divided by all rows in the paired plans. Check name/address and explicit collection differences separately; unknown is not zero. An overlap number does not verify delivery, collection, freshness, or authorization to dispatch. For the full console's distinct workflow, see [the operating guide](RUNNING-DELIVERY-WORKFLOW.md).
