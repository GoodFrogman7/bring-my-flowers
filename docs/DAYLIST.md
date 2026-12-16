# Daylist: start with one dispatch day

**Who it is for:** an operator checking holds, payment instructions and exceptions against one day's list. Open **Daylist.html** for offline tools or **Open Daylist.cmd** on Windows for optional local language help. The [quick start](../pilot/Start%20here.txt) is included. No account or linked device. Currently uses Indian dates, rupees and an English interface with Hindi/Hinglish shortcuts.

## Before you pilot

Try **Plan my day → open a source → verify the request → flag for edit** on fictional data first. A flag is not a confirmed mistake. Apply changes separately to the authoritative list. The actual business retains the dispatch and money decisions.

- Use one site and service date at a time. Never mix businesses or paste bulk private chat history. Use authorized aliases and scope updates to the service date. Missing IDs, ambiguous matches, quoted instructions and relative dates need review.
- Start with ID and Name. Copy straight from Excel, including headers, or type stops. Optional Zone, Time Slot, Collect. Do not put a balance, payment claim or order price in Collect. Signs, unclear numbers, ranges, missing values and duplicate IDs can invalidate the subtotal. It reflects the **input list before edits**.
- Save day includes the private text and decisions as unencrypted JSON. Keep it outside synced folders. Reopen it with **Open day**. Only the separate summary export uses an allowlist of counts. Check who has access to the PC and delete private copies when the owner no longer needs them.
- To stop: save any work, close the tab and press Ctrl+C in the terminal. To roll back, resume the original list; this assistant never replaces it. No background sync with a master, scheduler, shared database, receipt processor or WhatsApp.

## How it works

    Browser: local roster + notes → candidate rows → operator review → private file
                              ↓ ↑
    Read-only intent tools ↔ optional loopback server ↔ dedicated local Ollama

The offline HTML has a hashed script, no external assets and no network permission. The separate Node launcher serves this page on a random IPv4 loopback port. Only same-origin requests can invoke inference. It starts a dedicated Ollama child with cloud disabled and looks for a supported existing tag; it does not pull models. Model metadata is checked before inference. Only an unrecognized question or one selected note goes to that local model. A fixed set of read-only views and exact-source quote checks constrain the response. **A valid quote does not prove the suggested meaning.** The model gets neither a DB connection nor a messaging tool.

Work stays inside the tab until an explicit download or print. Browser extensions, print spooling, shared desktops and synced downloads are outside this boundary. Saved workdays are editable working copies, not an audit ledger. Multi-user access, automatic data import and migration into the separate SQLite console are not part of this pilot.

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
