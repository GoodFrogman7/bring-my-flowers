# Delivery-sheet accuracy: why the bot was ~10–15% off, and what closes the gap

**Historical replay report, retained for context.** The percentages below measure agreement under the October replay assumptions; they do not verify actual delivery, payment, current source completeness or launch readiness. The legacy `npm run accuracy` command is retired because it could migrate a database and present plan overlap as an operating PASS. Use [explicit workbook comparison](EVIDENCE-RECONCILIATION.md#comparing-delivery-workbooks) and the [current operating workflow](RUNNING-DELIVERY-WORKFLOW.md) instead. Do not lift the send pause or replace the current database based on these historical percentages.

Measured 2026-10-20. The bot posts nothing to the WhatsApp group
(`GROUP_POSTING_PAUSED` in `src/bot/groupSilence.ts`). The historical target was
95% row agreement; current acceptance also requires reviewed operational sources,
resolved dispatch exceptions and an approved final version.

## Method

`scripts/replay-accuracy.ts` imports a Master snapshot and replays the bot night
by night exactly as the nightly job runs it (auto-renew, then build tomorrow's
sheet), then compares each sheet with the team's real sheet for that date.
Similarity per date = 2 × rows on both sheets ÷ (team rows + bot rows).

Data used:

- **Team sheets:** the 47 daily "Del Sheet" emails from Amit (Jul 8 – Aug 25,
  and Sep 12), plus 33 copies of real sheets from Jul 8 – Aug 11.
- **Master:** the Aug 5 snapshot, the latest one small enough to fetch. The
  Sep 8 Master in Gmail is too large for the mail connector.
- **WhatsApp chats:** not available to this analysis. The chat export and the
  live database are only on the owner's laptop. Instead, each customer's
  date-stamped Remarks on the team sheets were used as the record of
  instructions. They carry the same holds, skips and day changes.

## Results

Rows matched between the bot's sheet and the team's sheet, by how long after
the Master import the sheet was made (17 team sheets after Aug 5):

| days since Master | before fixes | after fixes |
|---|---|---|
| within 3 | 96.6% | 96.9% |
| within 7 | 94.5% | 95.2% |
| within 14 | 91.3% | 92.8% |
| 15–20 | 83.0% | 86.5% |
| 38 (Sep 12) | 77.3% | 80.4% |
| all 17 sheets | 88.1% | 90.3% |

With full information, replaying dates *before* the snapshot (Jul 13 – Aug 5)
against the same Master went from 91.2% to 95.1%. The remaining ~5% is mostly
hindsight that cannot happen live. One example is a customer who is on hold
today but was delivered back then, because the database only stores the
current status.

**The ~15% gap is mostly drift, not one bug.** The bot starts close to the team
and falls behind as staff act on information the bot never receives.

## Root causes

### Fixed in code (this change)

| cause | effect | fix |
|---|---|---|
| Same-day bouquets put on the sheet. A bouquet whose Master delivery cell equals its booking date goes out ad hoc. Only 1 of 138 such rows was ever on a team sheet. | about 145 extra rows over 24 sheets | `dueRows()` leaves out bouquets booked on their delivery day. Group-posted orders now record the booking date (a one-time migration rebooks existing `GU-` orders the day before). |
| Biweekly second weekday read as the same day (Thursday/Thursday). Master pairs hold the week's two visits in either order. | renewed cycles stack both visits on one day and drop the other | the importer takes the visit weekday that isn't the Day cell's |
| Renewal restarted on the Day cell weekday | biweekly customers lost the alternation; weekly customers whose Day cell is stale (e.g. "Monday" but delivered every Friday) moved days | renewal uses the weekdays actually delivered (needs at least 3 weekly or 6 biweekly deliveries of history), and continues biweekly alternation from the last visit |

### Information the bot never received (no code can infer it)

Mismatched rows on the 17 sheets after Aug 5, after the fixes:

| reason | rows | where the information lives |
|---|---|---|
| New bouquet orders and new or gift subscribers after the Master | 83 | Pooja's phone, then posted in the Updates group |
| Auto-renewed cycle the team did not continue (customer stopped at cycle end, or HDTNP, "hold did not pay") | 80 | payment follow-up, the customer's reply |
| Holds and skips ("Skip 1 week", "Hold till …", "Skip this Friday") | 48 | customer to Pooja, then the group |
| Resumes from hold | 27 | the group |
| Day moves and next-day re-sends ("returned, send tomorrow", replacements) | 32 | delivery boys' feedback, the group |

No Master field predicts which cycles stop at the end. The payment status,
pending cycles and frequency of the 81 stopped cycles look the same as those
of the 205 that continued.

## Constraints and edge cases found

- The team's sheet for date D is made the evening before, so an instruction
  that arrives on D (for example "send tomorrow instead") leaves the customer
  on D's sheet too.
- Tuesdays are light (40–50 rows), and Wednesday sheets carry only a handful of
  pre-booked bouquets.
- Some dates have no team sheet at all (e.g. Aug 10, 19, 20, 23).
- Corporate accounts (CP-) and some high-value packs deliver several days a
  week in a pattern the 4/8-delivery cycle model doesn't express.
- Remarks are cumulative free text with `(dd/mm)` stamps and staff shorthand
  (HDTNP).
- Duplicate and corrected sheet emails happen ("07th Aug Corrected", one email
  carrying the previous day's attachment). The replay prefers "Corrected".

## Current follow-up

Preserve each original bot and staff workbook, including revisions. Compare explicit files without opening the operating database. Keep duplicate IDs, cross-ID candidates, unknown amounts and source errors visible; a `Payment` cell is not automatically a receipt. The command and interpretation are documented in [EVIDENCE-RECONCILIATION.md](EVIDENCE-RECONCILIATION.md#comparing-delivery-workbooks).

Establish an approved current customer/order baseline and review the changes since its cutoff. Resolve holds, dated pauses, replacements, cancellations and collection conditions with their original source references. Historical Master import/replay is a development operation on an isolated candidate, not a routine refresh of the operating database: it can replace schedules and omit later orders. Follow [RUNNING-DELIVERY-WORKFLOW.md](RUNNING-DELIVERY-WORKFLOW.md) for current commands, data requirements and supervised-day acceptance.
