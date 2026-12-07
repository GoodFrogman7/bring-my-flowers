# Local AI validation — 7 December 2026

This records the delivered local preview, not acceptance of a current operating sheet.

## Source recovery

- Original branch: `codex/local-owner-agent` at `2fb1b9805757d160d37913b3bfb6af107c917d7d`.
- Original commits preserved: `5aa5a2b`, `e9dedd0`, `2fb1b98`.
- Original ZIP: 2,324,542 bytes, SHA-256 `c161fa731ed8d257dced123c6fdb60ce1598b1d7f82eb65574efd09e7ea7ea67`.
- `git bundle verify` passed; integration branch fast-forwarded from `f1004100` to the exact recovered head before development.
- Additional implementation: `codex/business-local-ai` in `C:\bring_my_flowers_local_ai`.

## Executed checks

| Check | Result |
|---|---|
| `npm run build` | Passed on Windows, Node.js 24.16.0 |
| `npm test -- --run` | 663 tests passed in 41 files after workbook-comparison, price-intake, assisted temporal review and legacy-resolution audit fixes |
| Inherited `npm run test:local-agent` with `OLLAMA_MODEL=bmf-owner:v1` | Passed real-model dashboard lookups, follow-up, balance, preview, and no-write checks |
| `npm run ai:evaluate` | 10/10 application cases passed with the actual local model available; deterministic guards and outage fallback also exercised |
| Acceptance database invariants | Query-only connection, identical before/after fingerprint and write count |
| Acceptance outbound attempts | Zero |
| Local preview | Loopback port 8789; copied database; assisted review enabled |
| Original workflow state | Assisted review still disabled; original BringMyFlowersBot scheduled task remains Disabled |
| Snapshot migration option | Additive schema applied; historical GU booking dates/user version preserved when data migrations disabled |
| Recovery/launcher | Original archive imported; existing local services verified by launcher |
| Example export CLI | Unapproved template rejected without output; approved synthetic fixture exported to a new private directory |

The ten application cases cover English delivery count, Hinglish tomorrow, a past dated sheet, explicit hold preview, natural hold preview, HDTNP definition, ambiguous customer names, unverified receipts, completed-versus-planned evidence and unavailable-model fallback. A real-model failure on the natural hold command was fixed with a deterministic read-only preview path and covered by regressions.

An additional running-preview question, “What does HDTNP mean?”, exposed a wrong model selection of the Flower selection handbook section. Definition-only questions now read the owner-confirmed Holds section before inference, including when the model is offline. Regression checks preserve operational HDTNP lists as previews and keep customer-specific or mixed questions outside the definition-only shortcut.

After restarting the preview with this fix, the same HTTP chat request returned the correct Holds answer in 106 ms. The health endpoint still reported dashboard mode, the isolated preview copy, and all three automatic send flags disabled. Independent preparation checks returned HTTP 409 for finalization with 1,914 unresolved legacy reviews, while the original database hash remained unchanged.

Fresh WhatsApp evidence exposed a follow-up section-boundary defect: collection and conditional-handover sections after HDTNP were being classified under the preceding hold heading. Whole collection-only/cash-collection headings now create collection notes. Conditional-handover and unknown formatted headings stop the preceding section and remain mandatory review. Synthetic regressions verify the intended holds, physical source-line positions, unchanged payments, repeated-ingestion behavior, and blocked finalization while conditions remain unresolved. A read-only check of the real source message reduced its HDTNP classification from 20 entries to the intended two names. The full 515-test suite and TypeScript build passed after this fix.

A later live application run passed 6/10 while Ollama rejected loading the model: the log reported a 2.3 GiB requirement and about 1 GiB available. The failed model-backed questions returned clarification or an unresolved-question response rather than fabricated figures. That report is preserved privately as `.local-ai/application-evaluation-2026-12-07-low-memory.json`. Offline handling now supports the tested dated English/Hinglish sheet questions and refuses unverifiable cash-receipt totals before inference. Ambiguous dates, invalid dates, and unsupported filters still request clarification. The expanded 517-test suite and build passed; the real-model acceptance gate remains mandatory and was not weakened to accept offline fallback as model success.

After available memory recovered, the final live rerun passed 10/10 with unchanged synthetic database state and zero outbound attempts. The initial real-model response took 64 seconds, including a 48-second runner startup with only one repeating layer offloaded to the GPU; subsequent model-backed cases took 2.7–3.1 seconds. No unrelated user applications were stopped to obtain this result. Local model availability and cold-start latency remain resource-dependent.

The earlier standalone model protocol probe passed 3/6 under its different prompt/schema. It remains a recorded failure. The application's guards and deterministic business queries are part of the system being validated; these results do not mean the underlying model is perfectly accurate. Synthetic checks do not measure agreement with Pooja's current sheet.

## Runtime and data limits

Local Ollama reports version 0.9.0. `bmf-owner:v1` is a configured alias of installed Llama 3.2 3B Q4_K_M weights, not a model trained on shop records. Its inspected model digest was `9f7bb311b4a8a7a34a8414bbbd0493071e5d4f8d494aa633e683ce59733ffdda`. The machine has 16 GB RAM and a GTX 1650 with 4 GB VRAM.

The raw probe measured about 44 seconds for its cold first request and 0.8–2.5 seconds warm. Earlier application runs observed model-backed cases around 1.2–2.3 seconds, with a 16-second cold first request in one rerun. The final resource-constrained run observed 64 seconds cold and 2.7–3.1 seconds for subsequent model-backed cases; deterministic guards remained in milliseconds. These are small single-run observations, not a performance service level.

The copied business source contains 2,061 stored messages, latest `2026-10-29T17:19:53Z`, and 4,553 imported feedback/log rows through `2026-08-11`. There are 1,914 unresolved legacy review entries. Imported feedback rows are not automatically verified delivery completions. Current-source collection and backlog reconciliation remain necessary. A finalization guard prevents ignoring legacy unresolved instructions.

On December 7, the already authenticated WhatsApp Web Updates conversation supplied a separate private capture of 1,697 distinct nonempty message records, with displayed headers spanning October 29–December 7. This browser capture is not a complete-history guarantee: some media-only records lack dated headers, displayed timezone and quote boundaries need validation, and spreadsheet attachments were not recovered. It has not been imported into the business database or applied as customer instructions. The unchanged database freshness warnings remain appropriate. Private capture files and audits are excluded from Git.

The next pass validated the entire capture envelope and retained every record: 1,441 have a dated header and 256 have none. Duplicate IDs, malformed envelopes and contradictory timestamps are rejected or marked unresolved rather than silently repaired. Unknown quote boundaries keep all records in evidence review; none are automatically staged. Explicit timezone evidence is required before converting displayed times to UTC, with ambiguous/nonexistent daylight-saving times covered by synthetic tests. These structural checks do not establish that every message's operational meaning has been verified.

An additional inline-condition bug was fixed: collection-section entries such as “no delivery if no payment,” spelling variants and “check with me before sending” now require review. The API also rejects closing these conditions or canonical HDTNP holds as ordinary notes, including pending proposals staged by older builds or with rewritten note text. The preparation page explains the condition and removes the ordinary-note option; a synthetic memory-only browser check verified the missing note option and disabled finalization. An empty reply ID no longer matches an unrelated message with an empty external ID in the context view. Resolution still requires an explicit human decision with a recorded reason; no customer hold, receipt or delivery completion is inferred. Regression checks prove the pending condition still blocks finalization and leaves subscription/payment rows unchanged. Original and preview databases contained no previously applied proposals requiring retrospective re-review.

The evidence CLI passed six checks: valid output, overwrite refusal, same-source refusal, duplicate-ID rejection without output, paired timezone evidence, and the input size limit. The actual capture was validated without a timezone override; original source bytes and existing outputs were preserved.

Read-only inventory covered 152 local workbooks, including four newly retrieved staff email attachments. There are seven overlapping candidate dates and eight distinct bot/staff version comparisons. The latest paired date is September 12; its 114 bot rows and 112 staff rows share 90 stable IDs, with 24 bot-only and 22 staff-only IDs. These are plan/ID differences, not delivery accuracy or verified missing customers: a same-name customer can have different IDs, and saved files are not automatically verified as the final sent versions. Older stored WhatsApp updates explain several candidate differences; private reports retain source IDs and cell references.

The authenticated mailbox visibly reported that storage exhaustion had prevented receiving mail for 29 days. The newest matching staff attachment recovered was for September 12. No current staff final sheet or independent recent delivery/receipt evidence was established, so current operational reconciliation is not accepted as complete. No storage purchase or deletion was performed.

A WhatsApp-first follow-up checked Updates' shared Documents archive, Pooja's direct-chat documents, the small project group and Amit's direct-chat media. The newest visible Updates document at the list bottom was the bot's October 30 workbook, displayed as posted October 29 with 110 rows (85 automatic and 25 manual). Its bytes were not recovered: a browser download attempt timed out. No newer staff final workbook was recovered from those checked surfaces. Web history is incomplete, so this is not evidence that no such workbook exists elsewhere or on the phone. Amit's October 20 revised-sheet notice was verified in the group, but its referenced filename, destination and delivery date were not established.

The private source supplement links two specific November corrections to available bot versions: a pink-only flower correction has no matching name in the checked November 3/4 sheets; an exact replacement phone from an original order, replacement request and quoted staff reminder is absent from the checked November 8/9 sheets. All four workbook hashes still match the inventory. These remain unresolved source/version/identity gaps, not verified nondeliveries. A quoted relative date is not re-anchored to the later reminder.

Two additional implementation gaps are fixed. First, the Baileys allowlisted-group path now retains document metadata, including original filename, caption, source message ID, reply ID, timestamp provenance and declared hash/size. Incoming documents create a processed evidence placeholder and an unresolved review obligation that blocks finalization. Captions cannot enter action parsing. Own posted documents retain provenance without creating a finalization/review loop; that also means manually posted revisions from the bot's own account need separate review. No bytes are downloaded or imported, and declared metadata is not byte verification. This path only captures future document notifications received by a running linked bot; the isolated preview remains disconnected.

Second, finite/date-qualified holds, unsupported skip forms and deferred resumes stay in review with the original wording and message business date. They can no longer silently become indefinite holds or immediate resumes when customer matching discards trailing qualifiers. Bare holds/resumes, explicit indefinite holds and the supported exact week-skip form retain their existing behavior. Synthetic regressions prove unchanged schedules, no model invocation for these unsupported date instructions, document deduplication, caption isolation, and unresolved-document finalization blocking. The combined 583-test suite and TypeScript build passed. No retrospective operational updates were applied.

Private readiness, model-probe, acceptance and reconciliation reports live under `.local-ai/`, alongside the isolated preview database. They are excluded from Git and release ZIPs. Source code and synthetic tests are maintained on `codex/business-local-ai`; private business records are not pushed. No production database migration, operational send or cloud-model fallback was performed.

## Further fixes using existing records

The comparison command now takes explicit bot/staff workbook files and never opens a database. It preserves physical duplicate-ID rows, exact string IDs, cross-ID name candidates, original cell/formula/error values and source hashes. Missing prices and unknown formula caches remain unknown. Explicit collection instructions are compared separately from the semantically unverified Payment column. Ranges and conflicting amounts do not silently become their first value. The old `accuracy` command is retired before file or database access; its historical 95% PASS did not establish completed-delivery accuracy.

Real September 12 and August 15 comparisons passed source-hash checks for all four files. September 12 retains 90 unique-ID pairs plus one unresolved cross-ID name/phone candidate; the remaining ID-only rows are 23 bot and 21 staff. This is a categorization correction, not a newly verified match. The old Payment-versus-blank comparison produced 90 and 50 discrepancies respectively; comparable explicit Collect instructions differ in 66 and 26 rows. Neither metric measures payments received. Every source workbook remains unchanged.

A source-linked bouquet exposed a specific amount bug: its original WhatsApp text specified 659, the saved bot row contained zero and the staff row contained 650. The parser now recognizes that price wording. Missing, conflicting, malformed, ranged or partial-payment amounts require review instead of creating a zero-valued or incorrectly fully paid order. A missing price plus “no payment received” or “do not ask for payment” no longer becomes a complimentary order. Only explicit complimentary wording preserves the zero-price exception. The historical 659-versus-650 conflict remains unresolved; no amount or receipt was changed in the operating database. Synthetic tests use fictional recipients and verify the accepted amount reaches the generated due row exactly once.

The assisted decision API now also checks temporal constraints in original messages and quoted context. NOTE, HOLD, RESUME, SKIP or RESCHEDULE overrides cannot erase unsupported finite/deferred dates, including a detached date line. Payment-before-handover headings retain their separate dispatch-review semantics. Unsupported intervals still require a separately resolved instruction; no automatic interval scheduler was added.

Legacy Review resolution now requires a reason and checked source reference, writes original source/log context and the resolution to the correction audit in one transaction, rejects closing items with pending assisted proposals, and preserves the first resolution on retries. An audit-write failure leaves the item unresolved. The console presents these fields and preserves the item when saving fails. This implements accountable individual resolution; it does not bulk-clear the 1,914 historical reviews or apply customer/order corrections merely by resolving them.

The combined build and 663-test suite passed after these changes. The prior local-model acceptance result is unchanged and was not rerun for deterministic parser/comparison/UI work. A private disposition report now gives a specific next action for each of the 29 existing cases. [RUNNING-DELIVERY-WORKFLOW.md](RUNNING-DELIVERY-WORKFLOW.md) records the measured operational requirements and a supervised-pilot route based on an approved current baseline, without requiring an unavailable historical final workbook for unrelated fixes.
