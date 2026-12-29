# Compare a delivery plan in private

Use this procedure while the shop still prepares its own approved list. Only that list authorizes dispatch or collection. An order ID match alone says nothing about the correct flower, address, recipient, balance or delivery outcome.

## Start with fictional files

With dependencies installed, run `npm run check:pilot`. For an additional synthetic trial run `npm run sandbox:pilot -- --calendars=3`. The build creates two browser tools and a small package.

- Open `release/Daylist/Compare-deliveries.html` and choose **Try an example**. Expect two paired IDs, four unpaired rows and one pair with a changed time and charge.
- Choose **Try a gift order**. Both lists show ₹1,200 on G17, yet the instructions say to skip collection. **Compare corrected example** rereads a second pair of fictional files after the owner checked the payment. Neither action changes any file.
- Open `release/Daylist/Daylist.html` for structured spreadsheet discovery, recurring services and a daily desk. Test each business's column mapping and rules before using its records.
- `release/Offline-pilot.zip` contains both pages, owner instructions and license notices. It contains no draft generator, database, customer file, sample from a real shop, model, session or private report. Extract the files before use.

The pages work in memory without a server. Open trusted spreadsheets in a recent desktop browser. Restrict access to the computer, avoid synced locations and protect exports. The separate [saved workspace package](PRIVATE-WORKSPACES.md) uses encrypted vaults. Use a different vault for each owner. Original files and exports still require protection. Leave messaging, payment and cloud integrations off for this trial.

## Check who should pay

Compare every populated `Collect` and `Amount to Collect` cell, including repeated headers, with any explicit collection in `Final Number of Delivery`. If amounts conflict, use the cell references on screen to find both entries. A blank alone leaves the amount unknown. A zero explicitly says to collect nothing at the door.

The checker can flag a negative amount, a different named payer and recipient, or common English gift and payment instructions even when the two lists agree. It cannot see a bank transfer, a message or a receipt. Check these with the owner before correcting either list. Unrecognized wording and missing instructions still need human review.

In an archive audit, `reviewRows.collection` lists pairs with different known amounts. `reviewRows.collectionReview` lists pairs with an unknown amount or a reason to check the instructions. A pair can appear in both. The totals can include flagged amounts and should never be used as proof of payment.

## Prepare a single day

1. Use a copy of the current approved Master in the expected florist layout. Verify its cutoff, the date to prepare and every subsequent change with the owner. The one-day generator reads the MASTER tab only. It cannot know orders or holds that arrived by phone or message. It cannot safely reconstruct a current plan from a stale Master.
2. On a prepared Windows checkout, double-click `Create review draft.cmd`. Choose the Master, then the first plan date after its cutoff. It saves a new draft with customer information under `%LOCALAPPDATA%\BringMyFlowers\Review`. The launcher opens that folder and the separate comparison page. The equivalent terminal command after a build is below.
3. Open **Read first** in Excel and check every flagged row against its source. The second tab is the draft. No delivery, message, payment or customer update is performed. A forecast renewal may be due for review. It does not authorize a charge. A blank is unknown.
4. In the checker choose the shop reference, the draft and the date. Check all unpaired rows, delivery details, contacts, product choices, restrictions and amounts against the originals. Keep late changes separate for diagnosis. Confirm the date manually if a filename has no recognizable date.
5. Record the date, issues, corrections and review time. Keep the original files unchanged. If the owner resolves an issue, correct the source copy and produce another version under a new filename. For a supervised trial, a suggested threshold is seven operating days, including a special-order day, with every stop and critical field reconciled, zero unresolved dispatch or payment issues, a tested fallback and owner approval.

```sh
npm run draft:review -- "Master.xlsx" 2027-01-04 "DRAFT-2027-01-04.xlsx"
```

The example uses a fictional day. The generator creates a new in-memory database, runs one nightly renewal check and writes a comparison workbook without opening the installed datastore. Existing files are preserved. Append a numeric version such as `-2` before the extension to keep another draft.

## Replay an archive

Use a separate unsynced folder of approved Excel files. Name each `YYYY-MM-DD.xlsx` or include both a recognizable date and “Del Sheet”. Supply one table per file. Keep the report outside that folder. Check which dates were found and which dates are missing. Identical copies count once. Conflicting versions stop the run. Excel formulas require cached results, so recalculate and save first.

```sh
npm run audit:plans -- "Master.xlsx" 2027-01-04 "approved" 2027-01-04 2027-01-10 "trial.json"
npm run audit:plans -- "Master.xlsx" 2027-01-04 "approved" 2026-12-28 2027-01-03 "history.json" --history
```

The first date states when this snapshot first became available for planning. The next two delimit the inclusive range scored. The last argument names a new JSON file. Start another run with each newer Master. Separate simulations and reconstructions.

- A simulation advances each day, including gaps, using only the starting Master and the app's scheduler. It regenerates and rereads the Excel draft before pairing. Later staff rows never update a forecast.
- `--history` uses past dated entries already visible in a later snapshot. This can diagnose stale input. It cannot measure forecasting quality or prove fulfillment.
- The score is twice the unique same-day ID pairs divided by the total physical order rows in both lists. Repeated and missing IDs remain unpaired. No name-based merge occurs. Fees are compared only when two unambiguous explicit amounts exist. A payment column does not establish a receipt.
- Reports include daily counts and worksheet row references for diagnostics. `reviewRows` refers to the shop list except for `draftUnpaired`, which refers to the regenerated draft. A row may need multiple checks. Reports omit names, IDs, phone numbers, messages, addresses and filenames. Keep them private because the shop can trace the rows back to its originals.
- The installed dashboard's assisted review has additional controls. Pending instructions, duplicate stops, unclear restrictions, unconfirmed renewals and unresolved order dates can block finalization. A local comparison does not clear any of these issues.
