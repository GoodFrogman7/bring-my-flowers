# What a supervised trial can establish

**Recommended use** · Demonstrate one workflow with fictional records, then compare a read-only copy with the owner's independent answer. Keep the current shop process in charge of orders, money and deliveries. No real records or verified bank receipts were used for this exercise.

## Evidence from the synthetic runs

- **First import.** 24 fictional layouts × all 720 permutations of six columns. The expected field suggestions were complete for 18 layouts. Six required mapping by an owner. No incorrect prefill of the target fields was observed in this set. All 155,520 row decisions agreed with the reference after the test supplied those mappings. The program proposed tasks without activating them. These are hand-designed layouts with repeated permutations. A new shop could be different.
- **Two-year work queues.** Three replicas of 730 days in 12 time zones produced 26,280 snapshots of 192 records each. The app matched all 5,045,760 daily states, including 1,404,132 held for review. All 26,242 immediate repeat completions were blocked, 2,376 restores were checked and 2,052 deliberately duplicated IDs were identified. Repeated checks after actions are excluded from the daily count. The 12 profiles cover a bakery, print studio, tool rental counter, music school, florist, textile mill, bookshop, bicycle workshop, laundry, photo lab, caterer and parts counter. Each tests one specified rule in a business time zone. The reference computes outcomes from generated facts, separate from the application rule interpreter. Changing facts, shuffled columns, missing proof, contradictory approvals, invalid dates, exact numeric thresholds and leap day are included. A simulated day is a snapshot. The same job can appear on multiple days.
- **Delivery rehearsal.** 32 ten-day calendars with four profiles produced 24,937 paired stops and 5,824 checks with no failures. Each day included a short collection and a missing report. Neither proved a receipt. These comparisons use synthetic plans and separate planted discrepancies. They cannot measure the shop's actual delivery accuracy, customer response or time saved.
- **Boundary and recovery.** Imports at 10,000 rows and 150,000 cells, rejected overflows, malformed delimited records, invisible ID collisions, changed sign-offs and recovery from duplicate IDs are covered. Full replacement requires reviewing removals. Corrected duplicates get new row identities. Previous completions cannot carry over to them.
- **Packaged application.** 943 automated regression tests passed. The portable launcher was checked for restart, encrypted saves, stale edits, separate workspaces, owner review, repeat requests and final download. A small DOM fixture runs the bundled comparison script with Excel files and checks pagination, filters, a 137-item list, interrupted reads and clearing results. It does not establish visual usability or timing on the owner's computer.

## What the wording tests exposed

| Synthetic test | First measurement | After changes on the same set |
| --- | --- | --- |
| Development payment examples | 44 of 196 risky variants flagged | 196 of 196 flagged, 0 extra warnings on 80 controls |
| Second payment set | 36 of 40 risky phrases flagged by the first revision | 40 of 40 flagged, 0 extra warnings on 20 controls |
| Harder colloquial set | 10 of 32 risky phrases flagged | 24 of 32 flagged, 4 extra warnings on 16 controls |
| Ambiguous repair notes | 96 unwanted suggestions on 156 inputs | All 156 deferred, 20 more ambiguous inputs deferred in the second set |
| Clear repair notes | 108 of 120 useful suggestions | 96 of 120 useful, 24 deferred. On the second set, 13 of 20 useful and 7 deferred |

The sets were inspected during development. The final numbers are retest results. The same author designed the cases and the fixes. None of these proportions estimates accuracy at an unseen shop. The transfer diagnostic deliberately keeps difficult expressions and false alarms visible. A successful command means row coverage and amount preservation passed. Read the printed misses and extra warnings separately.

For example, “all square as of Friday” still lacks a payment warning. “Payment Road, beside the park” can cause an extra one. Every test note in a recognized instruction column stayed on the owner’s review list, even when both sheets agreed or no warning fired. This is a review aid. It does not interpret every instruction or check a receipt.

## Before an owner relies on a result

1. Start with one question. Choose a stable key and have the owner explain an ordinary record, a cancellation and an exception. Confirm which status and approval labels have authority.
2. Use a copy containing only needed fields. Check the header, units, dates and time zone. Include the shop’s extra instruction headings before comparing deliveries. The extra headings put rows in **Written instructions** without changing collection amounts.
3. Have the owner write down the expected list before seeing the preview. Compare every row, including held, skipped, removed and repeated IDs. Review every instruction and verify the actual payer and receipt separately.
4. Change a record, retry an action, restore a previous version and reopen the workspace. If a task disappears, a hold becomes actionable or a receipt is ambiguous, stop and reconcile before trying another day.
5. Record disagreements and review time on ordinary days and a busy day. Treat each new workflow as a separate trial. Keep original spreadsheets and exports protected separately. An encrypted workspace does not encrypt those files.

## Reproduce with installed dependencies

Use Node 24 and the repository lockfile. The test scripts generate fictional data and use the Node network guard, which permits loopback. The guard is a test aid. It does not isolate arbitrary native code.

```sh
npm run test:import
npm run test:accuracy
npm run test:learning
npm run test:vault
npm run test:business -- 9246751 730 192 3
npm run test:notes
npm run test:notes -- --holdout
npm run test:notes -- --transfer
npm run sandbox:pilot -- --seed=4097082 --calendars=32
```

The business arguments are the seed, days per trial, concurrent records per day and replicas per profile. A discrepancy stops the run. Aggregate results go to `.pilot/business-trials/`. The isolated launcher and delivery rehearsal writes `report.json` and `index.html` for the first calendar and `sweep.json` for all calendars under `.pilot/rehearsals/`. The optional local generative model was outside this run. The separate `npm run sandbox` command uses a shop database and is unnecessary for these checks.
