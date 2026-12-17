# Daylist: start with one dispatch day

**New: [Business Studio](BUSINESS-STUDIO.md)** connects a register, schedule and optional feedback before a workday. Use **Daily Desk** for the original one-day import and review workflow.

**Who it is for:** an operator checking holds, payment instructions and exceptions against one day's list. Open **Daylist.html** for offline tools or **Open Daylist.cmd** on Windows for optional local language help. The [quick start](../pilot/Start%20here.txt) is included. No account or linked device. Currently uses Indian dates, rupees and an English interface with Hindi, Hinglish and English conversation.

## Try a conversation

Choose the fictional flower route. Ask **#A19 ka time kya hai?** → **aur kitna lena hai?** → **और उनका बकाया कितना है?** → **और उनकी अगली डिलीवरी कब है?** The route supplies the slot and listed amount. Owner records supply the subscription balance and next scheduled visit. Neither is proof of payment or delivery. Try **North mein kitna lena hai?** → **aur South mein?** to change areas.

Auto follows the question's language; select a reply language to reread the answer. **Clear chat** removes the short in-tab history and active reference without changing work. Workday changes reset it too. Use exact IDs (including zeros) for ambiguous names. Check the original note and dates before accepting a preview.

These lookups work without a model. For unmatched questions the launcher can send the current question to local Ollama for a read-only view selection. It does not send the chat transcript, route or owner snapshot. The separate owner console also uses local tools or local Ollama, never a hosted fallback.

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

## Connect the owner console

To try this with no setup, open a fictional example. Ask **Who needs renewal?** or **Pending balances** and choose **Open Operations**. Compare the result with **Show collections** on the daily route. The sample records are invented for practice.

For a shop using the SQLite owner console, run both updated interfaces locally on the same PC. The standalone ZIP contains the Daylist reader, not the owner server. A shop using only a delivery spreadsheet has no historical subscription ledger until it connects an export. Do not infer it from route data.

1. Save or reopen the intended workday with the launcher. Open **Operations** and copy the workspace code.
2. In the correct business's updated owner console on the same PC, click **Export for Daylist** on Overview, paste the code and confirm the destination. This produces a private, unencrypted JSON file. Use a local folder outside sync. The file contains names, IDs, plan names, zones, slots, amounts and dates; it excludes phone, address and chat fields.
3. In Daylist's Operations panel, choose that file. Check the business, date and counts. Confirm to replace only this workspace's snapshot. Repeat after source changes. The workspace code is a label, **not authentication or proof of origin**. Use only trusted files. Never label a different business's export with this code.
4. Read the source notes. An export timestamp is not evidence of recent inputs. **Subscriptions** lists individual contracts. **Renewal checks** uses the console's active subscriptions with the latest scheduled date in the previous 21 days. Verify the outcome and explicit permission, especially gifts. **Pending balances** sums positive pending cycles of active subscriptions by customer, not one-time orders, daily collections or receipts.
5. **Visits** includes the export day and the next seven India dates. It honors schedule overrides, holds and cancellations and excludes completed visits. Use a current non-preview export to preview a new day. Verify the full schedule, outstanding notes and any conditional instructions in the owner console. Daylist drafts include only ID, name, zone, slot and listed collection. They never become a final sheet or change the console's records.

Try “Subscription for #007”, “Next delivery for #007”, “Balance for #007”, or “Delivery plan for tomorrow”. Use the exact ID. Totals cover the selected snapshot, not just the search results. Questions outside these scopes may need the full owner console.

### ADR: local read-only handoff (accepted, 2026-12-16)

**Context:** the portable launcher must work without a native console dependency or a live server. Multiple workspaces can contain the same customer ID. **Decision:** the owner console creates a bounded projection in a single read transaction, reusing its schedule, renewal, pending-collection and freshness logic. The local launcher validates the destination, record shape and version before storing one snapshot per business. The language model receives no operations file or SQL access.

**Alternatives:** a shared database gives fresher reads but exposes live state and ties the portable reader to the console schema. A continuously running API adds another service, pairing and failure modes. A file keeps these concerns separate at the cost of manual refresh and a private copy to protect. It is not signed or suitable for untrusted transfer. Revisit automatic refresh only with explicit pairing, revocation and source freshness checks.

**Verification:** query-only fixture tests exercise date changes, holds, payment states, renewal boundaries and ID matching. HTTP tests cover export confirmation, cross-origin rejection and omitted contact fields. Package tests cover restart, wrong business, refresh ordering and unchanged decisions. These tests do not establish real-world schedule accuracy or an operator's onboarding time.

## How it works

    Owner console → explicit private snapshot → Operations → optional day draft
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

## Synthetic rehearsal

For variable scenarios, calendar sweeps and the model-vs-app language probe see [Reproduce the accuracy checks](DAYLIST-BENCHMARK.md).

From the checkout, with Node 24 and the locked dependencies installed:

- `npm run sandbox:pilot` runs the build, type checks, entire Vitest suite, HTTP review and final-download test, packaged restart and workspace checks, then ten simulated workdays.
- `npm run sandbox:pilot -- --model` adds the local owner-assistant acceptance cases on a separate small fictional database. The test starts its own loopback Ollama service, disables cloud features and selects an already installed local model. Missing model or failed acceptance is a failed run, not a skip.
- `npm run sandbox:pilot -- --quick --seed=113` replays another schedule and the package checks without repeating the entire test suite. The default seed is 27. A seed reproduces business inputs, not timings, timestamps or nondeterministic model behavior.

Run one rehearsal at a time. The runner checks for 2 GiB free on the temporary volume (6 GiB with the model). Model inference can also use system memory and swap. To stage on a different disk, set `$env:DAYLIST_SCRATCH = 'D:\PrivateTestSpace'` in PowerShell to an **existing** private local folder. Only a new, uniquely named child is used and cleaned up; the reports stay in the checkout.

Open the printed `index.html` inside `.pilot/rehearsals`. Its sibling `report.json` contains the individual assertions. No production files are needed. Each invocation uses a new temporary checkout; the runner only stages selected code, dependencies, the shipped handbook and test inputs. Its Node processes use a restricted environment, loopback socket guard and temporary storage. This is application isolation for trusted tests, not an OS firewall or a VM. The legacy `npm run sandbox` and `test:sandbox` commands are **different**: they make a copy of the real business database and are deliberately not invoked.

The workload assumes 950 master records, including held and closed subscriptions. The mix and change rates are invented, not inferred from a customer database. A second in-memory calendar supplies the expected visits, independent of the SQL schedule. Simulated staff accept one skip, a bounded hold and one new order each day. Three cancellations arrive after finalization. The engine must keep earlier files unchanged, block stale drafts and retries, and preserve its state after a restart. Fault-injection copies are separate from the scored route. A feedback replay tests raw differences, not proof of cash or actual delivery.

Manual actions and dates are scripted. Message patterns repeat; a safe “Unclear” is not counted as correctly categorized. A passing run is not evidence of adoption, time saved, conversion, revenue or production accuracy. Run a supervised shadow pilot with approved records to measure those. The master import in this scenario replaces only the synthetic baseline. **Never rerun the importer on a live database to apply a code fix.**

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
