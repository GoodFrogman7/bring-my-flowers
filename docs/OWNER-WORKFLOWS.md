# Teach LocalDaybook how one task works

Start with a question the owner answers every day. For example, a music studio needs to know which drum lessons still need a room. The useful test is whether the right person sees the right lesson tomorrow after someone changes the schedule.

## What the owner knows

| Assumption to check | Why it can fail | How to test it |
| --- | --- | --- |
| The headings describe the process | A column can have a local meaning or the first record can be incomplete | Check the selected header, excluded fields, first record and count |
| A unique value is a permanent ID | A room or date can happen to be unique today | Choose a stable code used across days. Keep leading zeros |
| Two examples explain a policy | Several differences can separate the examples | Inspect the proposed alternatives and check a third case |
| All required evidence is on one row | An approval may live on another list | Require an exact, unique match and an owner-approved field value |
| Completing a task settles the record forever | A later edit can change what is required | Recheck changed facts, including changes on the supporting list |

## Run a lesson studio with no preset

1. Open **Discover my data**. Name the business. Choose **Paste a table** and paste the example below. Alternatively, **Start without a spreadsheet** lets you enter your own fields, one per line, and up to 30 records per entry form.
2. Choose **Add table**. Verify four records, four columns and a blank room on L1 before confirming the import. Review any skipped rows and unselected columns. Automated field exclusion can miss sensitive data.
3. Open **Work queue** and select **Build my own check**. Choose **Session** as the ID. This sheet has no stage. Enter “Find a room for a drum lesson” as the task and “Bookings” for the team.
4. In **Teach with two examples**, include L1 and skip L2. Choose **Find differences**. Both “Course is exactly Drums” and “Room is blank” separate this pair. Select both. Check the time zone and **Preview tasks**.
5. Only L1 should appear. L3 already has a room. L4 needs a room but is a piano lesson. If that matches your policy, approve the routine and mark L1 done.

```csv
Session,Course,Room,Slot
L1,Drums,,Morning
L2,Piano,East,Morning
L3,Drums,West,Afternoon
L4,Piano,,Evening
```

Choose **Refresh a list**, paste the complete revised table below and preview the changes. There are two changes, two unchanged records and zero removals. L3 now needs attention. Apply the replacement, then try **Undo last refresh** to restore L1's previous completion.

```csv
Room,Course,Session,Slot
West,Drums,L1,Morning
East,Piano,L2,Morning
,Drums,L3,Afternoon
,Piano,L4,Evening
```

## Decisions and exceptions

- **A check has one purpose.** Select a stable ID, an active stage if present, a task, a team and the business time zone. Existing routines without a time zone keep Asia/Kolkata. New routines start with the device zone. Calendar comparisons use that routine's zone. The separate florist tools retain their own settings.
- **All selected checks must pass.** Combine up to six exact categories, blank or filled fields, quantities, differences between fields and due dates through 0–365 days ahead. Past dates count as due. Use ISO dates or day/month/year. Numeric limits are nonnegative with up to four decimals. Supply consistent units. A text difference compares trimmed strings, so 04 differs from 4.
- **A second list can hold work.** Select a source field, the matching key in the second table and a required observed value. An absent or ambiguous match, an unexpected value or a recognized hold requires review. One check can verify one supporting list. Only use a field that really establishes permission. The app cannot authenticate a receipt or approval.
- **Unknowns stay visible.** A blank required measurement or due date can produce a question. Preview the answer and its effects. Confirmation changes the workspace copy and labels the field as an owner entry. A hold, missing ID, unclear payment or unverified signoff requires checking the original evidence. Source files are never edited.
- **The scope is local.** Work items are recomputed when the queue opens or records change. No background system watches messages. Marking a task done updates the local checklist. Team names group work for one operator and do not provide separate accounts or access controls.

## Updating lists safely

Use **Add records** for new rows only, with identical headers in order. Choose **Refresh a list** to replace one full list. The same headers can be reordered. Confirm the exact ID field and changes, including removals. Both lists must have unique, nonempty IDs and at least one exact overlap. Case and width collisions stop replacement. Resolve conflicting ID mappings first. Use another workspace for a schema change or an active model's training source.

The current version retains the workspace row number of each unchanged record. Changed or added records receive new numbers. Those numbers can differ from the row numbers in Excel. Completion follows a specific record version and, where applicable, its supporting version. Removed records disappear from current work. The most recent prior table is available for one undo until another import, owner entry or training on that table. Undo restores data and keeps task history. Keep separate backups. In the offline preview the entire session ends on reload. In the launcher the previous table is stored with the current one in the encrypted vault.

## How to evaluate a new business

Observe one owner using a small fictional or authorized list without coaching. Record setup time, the first step requiring help, a known exception and any records missed or incorrectly held. Have the same owner check an updated list on another day. Compare against the owner's independently prepared decisions. Investigate every missed critical case before operational use.

An unfamiliar business can still require capabilities outside this editor, such as reading photographs or voice notes, combining multiple sources per transaction, allocating scarce resources across jobs, reconciling partial payments, managing concurrent staff or handling a regulated process. Verify these separately. A successful fictional exercise does not establish readiness for that business.

## Reproduce the checks

With Node 24 and dependencies installed, run `npm run demo:dispatch -- --review-example` to build the downloads. Run `npm run sandbox:pilot -- --seed=1701 --calendars=8` for the isolated tests, vault restart and simulated calendars. [Workflow tests](../tests/workflow.test.ts) exercise the general checks. The multi-day delivery simulation measures a separate delivery workflow.
