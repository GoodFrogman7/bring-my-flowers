# Running the delivery workflow

Use this guide for the assisted delivery workflow on `codex/business-local-ai`. The baseline audit inspected `29a308f`; the subsequent comparison, price and assisted-review fixes retain the runtime limits described here. Read-only runtime checks were made on 7 December 2026, New York time / 8 December 2026, India time.

**The local preview works. The current database is not ready to produce an accepted operating sheet.** Recovering an old final workbook helps explain historical differences, but it is not the only way forward. A current baseline approved by Pooja and the owner, complete changes since that baseline, and an accountable review process can support a new supervised operating day.

## What is running, and what is missing

| Priority | Observed state | Requirement for daily use |
|---|---|---|
| 1 — current records | Original and preview each have 2,061 messages, newest `2026-10-29T17:19:53Z`; 4,553 raw feedback rows end on `2026-08-11`. The separate 1,697-record WhatsApp capture has not been applied. | Establish the current customer/order/cycle baseline and review changes through the agreed dispatch cutoff. A recent message timestamp alone does not prove complete intake. |
| 1 — reviewed decisions | Both databases have 1,914 unresolved legacy reviews and no saved final versions. The preview has no pending proposals; that does not mean the backlog is resolved. | Account for relevant old instructions, their replacements and unresolved cases. Finalization correctly blocks while these reviews remain open. |
| 1 — identity and dates | Private reconciliation found duplicate exact names, different order IDs for the same name, aliases, finite holds and quoted older instructions. | Resolve each operational target to the correct stable ID, business date and original source. Do not choose the first duplicate, infer an alias or restart a quoted “tomorrow” from the reply date. |
| 1 — operating mode | `8789` is an isolated dashboard copy. Its health reports no linked/connected WhatsApp and no configured group. No business-mode process was observed; `BringMyFlowersBot` is Disabled. | Choose supervised dashboard intake or start a separately verified linked listener after preparing the operating database. Authenticated WhatsApp Web is not a running Baileys listener. |
| 2 — documents | New incoming document notifications are retained as metadata and unresolved review items. No bytes are downloaded or imported. The checked Web surfaces did not supply a recent staff final workbook. | Obtain and inspect each document actually needed for a decision. Record its date, author, version and identity mapping. Own-account documents are provenance only and require separate review when they are staff revisions. |
| 2 — actual outcomes | Schedule rows, recorded `DELIVERED` status and imported feedback are separate evidence. The feedback importer also accepts blank rows and reads a numeric `Payment` cell as cash. | Define who verifies dispatch completion, returns, replacements, receipts and cash handover, with source references. The current Prepare page is not a completion/receipt entry form. |
| 3 — local inference | Ollama `0.9.0` and `bmf-owner:v1` local GGUF weights are available. The metadata doctor passed but explicitly returned `readyForOperations: false`. | Keep application acceptance passing and use deterministic tools when the model is unavailable. Do not make model availability a reason to fabricate or bypass a missing record. |

The preview had assisted review enabled; the original database did not. A read-only request for `2026-12-08` returned zero scheduled rows, 1,914 legacy reviews and zero final versions. That is a stale-source observation, not a zero-delivery forecast.

## Preview, operating console and listener are different

| Entry point | Database and behavior |
|---|---|
| `npm run ai:preview` / `scripts/launch-local-ai.ps1` | Uses `.local-ai/shop-preview/business.db`, forces local Ollama and assisted review, has no WhatsApp transport and never calls `scheduler.start()`. Changes and PREVIEW downloads remain in the copy. |
| `npm run start:business` with dashboard transport | Opens the configured business database, applies normal startup migrations and starts the operations scheduler. Dashboard mode removes WhatsApp dependency; it does not make this a read-only preview. |
| Business mode with Baileys transport | Also starts the linked client. Only the configured Updates group feeds group intake; direct chats are ignored. Existing session files alone do not prove connection or complete history. |

The original `.env` currently selects dashboard transport and `LLM_PROVIDER=anthropic`. The integration checkout has no `.env`; the isolated preview overrides its own settings. Do not reuse an old launcher/configuration and assume it is local-only.

For a future operating instance, explicitly verify these values before startup: `LLM_PROVIDER=ollama`, `OLLAMA_ENDPOINT=http://127.0.0.1:11434`, `OLLAMA_MODEL=bmf-owner:v1`, `BUSINESS_USE_OLLAMA=0`, the intended `BUSINESS_DB`, and the chosen `BUSINESS_TRANSPORT`. `BUSINESS_USE_OLLAMA=0` disables optional model-assisted intake; explicit `LLM_PROVIDER=ollama` still enables local owner Q&A. For Baileys also verify `UPDATES_GROUP_JID` and `SESSION_PATH` privately. Keep `OWNER_SHEET_DM=0`, `GROUP_SHEET_SEND=0` and `GROUP_NIGHTLY_SUMMARY=0` during the pilot.

Assisted review is a database setting, not an environment variable. Confirm `/api/preparation` reports `enabled: true` on the selected operating database before allowing scheduled processing. There is no validated one-command production cutover in this branch.

## Establish one approved starting point

1. **Owner and Pooja choose the business date and cutoff in `Asia/Kolkata`.** The configured original `UPDATES_PROCESS_TIME` is `21:30`; the code default is also `21:30` IST and prepares the next day's sheet. A WhatsApp browser display of `12:00` in another timezone is not evidence that this schedule is wrong. Confirm the desired business time explicitly before changing it.
2. **Prepare a separate operating candidate and a consistent backup.** Keep the original source and its audit history intact. SQLite's backup API is already used by `scripts/start-local-ai.ts`; do not copy only a live `.db` while ignoring its WAL. Test changes in a copy before adopting it.
3. **Approve the current baseline.** Cover active/held/closed subscriptions, cycle balances, future dates, one-time orders, replacements, cancellations, quantities, addresses, slots, collection rules and flower restrictions. Record sources and exceptions. A current approved master plus reviewed changes can supply this baseline even when a particular historical final sheet cannot be recovered.
4. **Resolve identities and chronology before applying instructions.** Keep unmatchable, ambiguous, date-qualified and quoted cases in review. HDTNP means “hold did not pay”; a collection reminder alone is not a hold. Conditional handover and owner-clearance instructions cannot be closed as ordinary notes.
5. **Give the legacy backlog an explicit disposition.** Review resolution now requires a reason and checked source reference and atomically appends the original message/log and decision to `group_corrections`. It does not apply a customer correction; pending assisted proposals must be resolved through Prepare. The Review screen returns 100 items at a time. The owner records the actual resolution and any replacement instruction before closing each relevant item. Identical retries retain the first audit record; changed retries are rejected. A bulk cutoff/archive workflow with evidence is not implemented. Do not mark 1,914 items resolved simply to make Finalize available.
6. **Use the explicit entry tools for orders and intervals.** Prepare supports reviewed new one-time orders, linked replacements, one-time order cancellations, inclusive dated subscription holds and hold revocation, alongside the existing HOLD, RESUME, SKIP, RESCHEDULE and NOTE decisions. Use the dedicated form for these changes rather than disguising them as notes. A saved operation does not silently dismiss another message or review obligation.

`scripts/import-master.ts` is not a harmless refresh: `importMaster` deletes and rebuilds core business tables, and can label past planned dates `DELIVERED` using its import cutoff. `scripts/import-feedback.ts` writes raw history and can replace rows with the same source key. Use either only on a backed-up candidate after checking mappings, dates and before/after results. Neither command establishes independent receipt or delivery proof.

## Daily supervised cycle

1. Check the selected date, source coverage and intake status. In listener mode verify `linked`, `whatsappConnected` and `updatesGroupConfigured` are all true. In dashboard mode record the messages/files manually collected through the cutoff. A healthy dashboard alone is insufficient.
2. Preserve each new instruction with source, original timestamp, reply context and intended effective date. Do not paste the entire rendered WhatsApp capture as live instructions. Its validator deliberately sets `autoStagingEligible: false` and retains unknown quote boundaries.
3. Open **Prepare sheet**, select the date, and stage the saved updates. In assisted mode the processing run stages proposals and writes a draft; automatic renewal and automatic distribution are disabled. Check customer, action, date and decision reason on every proposal. An Ignore decision requires a real resolution or superseding source, not just a desire to clear the queue.
4. Pooja checks rows, quantities, substitutions, routes/slots, replacements, pickups and payment conditions. Use the reviewed entry tools below for new orders and corrections. Resolve ambiguous identities and all applicable reviews; preserve the operation ID in the related review decision.
5. Finalize only the reviewed snapshot. The server rejects stale tokens, pending instructions, unprocessed messages and unresolved legacy reviews. It stores a numbered workbook in `sheet_versions`; download that version through Prepare. A later change requires review and a new version. Ordinary `/api/sheet` downloads are not a substitute for this finalization step.
6. The owner controls distribution and identifies the version staff should use. Group posting remains hard-paused in `src/bot/groupSilence.ts`; changing an environment flag cannot resume it. The scheduler does not automatically distribute an assisted final version. Keep any future distribution change separate from data reconciliation and test it explicitly.
7. After the run, collect actual outcomes separately: service date/order ID, delivered/returned/skipped status, driver, time and supporting source; receipt amount/method/reference and cash handover; replacement/collection follow-up. Preserve differences from the plan. Recorded status, an imported row, “received” text and a final plan are not interchangeable proof.

## Enter an order or correction

Open `/prepare` in the intended isolated preview or operating candidate. The banner identifies the preview. Select a tool, find the exact record using its ID or exact customer name, and check the displayed phone/address and dates before using that record. A name match is a candidate, not an approved identity. Multiple matches must remain separate.

Every change needs the original instruction, a source reference, reviewer name and decision reason. Use a stable source reference such as `whatsapp:<message-id>#item-1`; separate items within the same message need distinct item suffixes. Reusing the same source and kind with conflicting details is rejected. Identical retries return the original operation instead of creating another order. Preview the before/after state, then confirm. A changed target or edited input requires a fresh preview.

| Tool | Required decision | Result and limits |
|---|---|---|
| New order | Recipient, phone, address, zone, booking and delivery dates, time slot, product and explicit price or no-charge decision | Creates a separately identified one-time order. Reviewed orders booked for delivery the same day appear in the delivery sheet. A charge remains pending; no receipt or completion is inferred. Creating a recurring subscription is a separate baseline task. |
| Replacement | Exact original order **or** delivery ID, replacement date/slot, product, pickup instructions and explicit charge/no-charge decision | Creates a linked replacement without overwriting the original. Pickup details remain on the delivery entry. It does not refund or mark the original delivered. |
| Cancel order | Exact one-time order ID and cancellation evidence | Suppresses dispatch while retaining the original order and payment state. Recorded delivery/outcome conflicts require separate reconciliation. Subscription closure and retrospective corrections are not this tool. |
| Dated hold | Exact subscription ID and inclusive start/end dates with explicit years | Suppresses planned subscription rows within that interval. It preserves delivered rows, global subscription status, dates, cycle balances and renewal state. There is no automatic credit, extension or catch-up delivery. |
| Revoke dated hold | Exact hold ID and corrected instruction | Ends that interval's suppression from business today onward; earlier held dates stay held. Expired intervals cannot be revoked. It does not clear another interval or an independent indefinite HOLD. |

Past operational changes stay in historical reconciliation instead of being replayed today. When a finite WhatsApp proposal remains pending, first save its correctly dated operation if still applicable, then record the operation ID and actual resolution in the proposal decision. Ignoring an item without an established resolution still leaves the underlying business question unanswered.

Applied operations appear in the review ledger. They invalidate previously reviewed draft tokens even when today's visible rows are unchanged, for example when a future hold is added. Saved final workbooks include a reviewed-change register, and old final bytes stay immutable. Unsaved form entries are not included in a final sheet.

The same original/date/product/charge replacement cannot be created again under another reminder's source reference. Check the existing replacement before entering a reminder. A change of slot or pickup instruction is a correction to review, not a reason to create a duplicate. Correcting an unfulfilled replacement can use a reviewed cancellation followed by a new, separately sourced replacement; outcomes already recorded require historical reconciliation.

The Master importer is a rebuild tool. After operations, preparation proposals, correction audits or saved finals exist, it refuses to replace their underlying records. Load a proposed replacement baseline into a separate candidate database and reconcile it; never delete the review ledger to bypass this guard.

See [POOJA-REVIEW-HANDOFF.md](POOJA-REVIEW-HANDOFF.md) for the prepared private case workbook. Its historical cases require decisions; it is not an import file or a final delivery plan.

## Commands and acceptance checks

Run from `C:\bring_my_flowers_local_ai`. These diagnostics do not start business mode or modify the original database:

```powershell
npm run ai:doctor -- --db C:\bring_my_flowers\data\business.db --model bmf-owner:v1
Invoke-RestMethod http://127.0.0.1:8789/api/health |
  Select-Object ok,inputMode,whatsappRequired,linked,whatsappConnected,updatesGroupConfigured,qaMode,groupSheetSend,ownerSheetDm,groupNightlySummary
```

To open/restart only the existing isolated preview:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-local-ai.ps1 -OpenBrowser
```

The launcher can start local Ollama and the preview; it does not enable a Windows task, a WhatsApp connection or a dispatch schedule. When it reuses an existing Ollama server, it does not establish that server's cloud-disable environment. `bmf-owner:v1` must remain the installed local model.

After code/model changes, run:

```powershell
npm run build
npm test -- --run
npm run ai:evaluate
```

The evaluation uses synthetic records and the real local model, checks unchanged database state and zero outbound attempts, and writes a private report. It is not a comparison to the current staff sheet. The subsequent deterministic tools passed the build and 726 tests in 45 files. The readiness audit reran the metadata doctor; the earlier 10/10 real-model acceptance remains a separately dated result. See [LOCAL-AI-VALIDATION.md](LOCAL-AI-VALIDATION.md).

Accept the first operating day only when:

- The chosen baseline and all changes through its cutoff have owners and source references; each pilot row and exception is explained.
- Duplicate identity and date questions affecting dispatch are resolved. Payment holds and conditional clearances have explicit decisions.
- No applicable pending, unprocessed or legacy review item is hidden or silently dismissed, and one immutable approved final version can be downloaded.
- A later update invalidates the old review token and produces a separately approved version. Repeated intake does not duplicate orders or decisions.
- Listener mode has demonstrated a fresh incoming text and document in the intended group without sending a reply; document captions remain outside action parsing. Dashboard mode has an accountable manual intake check instead.
- Actual delivery and payment evidence can be reconciled independently after the day. Missing proof remains unknown.
- Model failure leaves the supported deterministic questions usable and unsupported questions explicit. No cloud fallback is introduced.

The inspected PC has 16 GB installed RAM (15.4 GiB visible), a GTX 1650 with 4 GB VRAM, and about 4.1 GiB free RAM during the check. Local model loading previously failed under low memory and later passed the application evaluation. Keep this variability visible; the model is a configured 3B model, not shop-trained weights or an always-available service guarantee.

## Responsibilities and rollback

| Role | Responsibility |
|---|---|
| Pooja | Own the operational meaning of corrections, customer/date ambiguities, holds, quantities and the approved plan version. Identify a replacement instruction when a list changes. |
| Owner | Approve the baseline, cutoff, receipt/clearance decisions, review dispositions, operating instance and distribution policy. Keep the existing manual process authoritative until the pilot is accepted. |
| Agent/maintainer | Preserve sources, prepare comparisons and drafts, maintain stable IDs/version history, implement missing entry paths, test changes and report source age. Do not infer delivery or payment, bulk-clear reviews, or silently start the live workflow. |

If the pilot is wrong, stop distributing its output and continue with the last owner-approved manual process. Keep the failed draft, source messages and decision ledger for diagnosis. For a foreground process, Ctrl+C invokes the implemented shutdown path; business mode stops its scheduler, disconnects the bot, closes the database and releases its lock. A background process must be identified as the dedicated instance before stopping it; do not kill every Node process.

The preview can be stopped without affecting the original database. Do not promote the preview by replacing the original database. For an operating rollback, stop the writer first, retain the failed candidate, restore the verified consistent backup as a separate candidate, and check source coverage and version IDs before switching back. Finalized files already distributed cannot be recalled by a database rollback; the owner must explicitly supersede that version. Do not use `npm run clean` as recovery: its script deletes sessions, backups, data workbooks and logs.

Code references: [preparation](../src/business/preparation.ts), [scheduler](../src/scheduler/groupUpdates.ts), [dashboard](../src/dashboard/dashboard.ts), [document intake](../src/business/groupDocuments.ts), [source evidence](../src/business/deliveryEvidence.ts), [preview startup](../scripts/start-local-ai.ts), [business startup](../src/index.ts), [group send pause](../src/bot/groupSilence.ts). Private reconciliation reports remain under `.local-ai/reconciliation-2026-12-07/` and are excluded from Git.
