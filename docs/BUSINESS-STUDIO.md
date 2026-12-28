# Business Studio · local recurring-service setup

Use [Discover my data](LOCAL-DISCOVERY.md) for a business without a subscription or route template. The two paths have separate source snapshots. Use distinct workspace names.

Open **Open Daylist.cmd** from the extracted release folder on Windows with Node 24 (or 22.13+). Keep the terminal open; Ctrl+C stops it. No sign-in or hosted model. **Daylist.html** is the no-install browser version; Studio records and corrections then last only for this tab.

## Two-minute example

1. Choose **Try a flower shop**. The three sources are invented. Ask “What repeats weekly?”, “क्या गलत है?” and “Why #M01?”. Expand the cited rows. A schedule and a feedback report disagree. Neither proves cash was received.
2. Open **Patterns**, expand the evidence for Asha, change the time to 10:30 am, and approve the weekly draft. The daily count moves from two to three. An explicit dated visit wins over a suggestion. The other examples are lunch and laundry routes.
3. In **Daily plan**, inspect the exclusions. Try pasting “#M01 kal mat bhejna”. Confirm the business and date and open a review copy. In **Daily Desk** ask “#M01 ka time kya hai?”, “aur unka balance?” and “unse kitna lena hai?”. The register lists ₹499; the suggested visit has no collection authorization.
4. Go back to **Business Studio**. Change the decision, dismiss or reset it. This affects new drafts, never the copy already opened. Fictional examples reset when you leave the business.

## Connect your own tables

Read a values-only XLSX, UTF-8 CSV or TSV, or paste a table with headers. Select multiple files together or add them one at a time. Set the planning date before approving. Verify the sheet type, header row, ID, date, status and amounts using the previews. Remove cover tabs. Use distinct source labels without sensitive information.

| Source | Required | Optional / semantics |
|---|---|---|
| Customer register | Stable customer ID and name | Area, slot, service status, ledger balance. Only a recognized active status can generate a pattern. |
| Service schedule | Customer ID and service date | One visit per customer/date. Area, slot, instruction, planned collection. Do not put a subscription balance in this column. |
| Feedback | ID, service date and a reported amount or note | This is evidence to review. It never clears a balance. |

Use the same text IDs including leading zeros. Use YYYY-MM-DD or day/month/four-digit-year. A formatted Excel date must be a whole day. Wide grids with dates spread across columns need a long-form values-only copy. A register alone is searchable; it cannot identify a schedule. No access to a WhatsApp account is required. Messages can be pasted for manual review, not synced.

**Approvals and limits.** The importer reads visible worksheets with up to 100 columns and 2,000 rows each. Keep files under 4 MB. A workspace accepts at most 12 tables, 10,000 selected records and 2.4 million serialized characters. Dated stops use the existing desk limits (1,500 stops, 300 update lines); reduce the input if a draft is too large. Pin one business per workspace. Review excluded rows and notes before acting.

**Privacy.** Selected fields, source labels, row numbers and decision history are saved in a [local encrypted vault](PRIVATE-WORKSPACES.md). Existing databases and exports remain readable. Use an OS account with restricted access and a local folder outside cloud sync. Header help is opt-in: it sends the selected headings to a dedicated local Ollama instance. A chosen label can itself contain private information. The local model never approves a rule. The original files are not modified. To back up, stop all launchers before copying the private .daylist folder.

## Architecture and safeguards

```
local files → browser projection → reviewed tables → local SQLite workspace
                                      ↓
                              exact ID + date joins
                                      ↓
                        exceptions / pattern candidates
                                      ↓ owner review
                   approved slot + weekly rule → review copy → Daily Desk
```

- No background sync. Each new pattern decision refits workspace-local models for review choices and times. A learned hint never grants approval: the actual rule records an approved preference for that one customer and weekday. Three consecutive prior weekly dates, recent enough to suggest the next occurrence, are required. Gaps, duplicate visits and detected pauses prevent inference. Status changes, a changed identity or a missing customer invalidate the older approval on refresh. A pattern is not proof of completed visits.
- Importing replaces the mapped source snapshot after confirmation. Include history again. Saved workdays and the decision log remain separate. Changes are business-version checked. On conflict, reopen the workspace; do not reuse stale suggestions. The launcher stores one selected-field snapshot per business, not raw sheets or a global training corpus. Approval is self-attested, not authenticated identity.
- The local workspace API adds studio (read), connect (confirm/replace), and teach (confirmed approval, reset or dismissal). Writes run in a transaction. The server recomputes eligibility for the supplied date. Duplicate IDs, ambiguous joins, dates with feedback, held or closed visits and unknown customers need manual attention. Existing visits without a recognized status are review items. Source notes are untrusted text.
- In a newly opened review copy, individual balance questions can reference the Studio register if no separate owner-console snapshot is connected. A saved/exported day does not include the Studio register; open the Studio to review it. The legacy owner snapshot is a separate feature, not live synchronization.
- Revisit the single-snapshot design if concurrent operators, multi-location changes, signed approvals, multiple visits per ID per day or large historical datasets become necessary. Do not let an inferred rule authorize a transfer, external message or delivery.

## Verification

Run the [local checks](DAYLIST-BENCHMARK.md) with installed dependencies. The Studio tests cover source projection, formulas, duplicate mappings, ambiguous identities, unsafe model labels, corrections and a 504-combination schedule matrix. The packaged HTTP checks include restart, workspace separation and stale revisions. Verify the browser flow above for every release. Test fixtures are not deployments.
