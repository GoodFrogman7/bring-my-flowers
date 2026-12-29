# Daylist · Discovery and local learning

**Use Discover my data for unfamiliar business tables.** Choose Start without a spreadsheet for a handwritten list. The [owner workflow guide](OWNER-WORKFLOWS.md) covers teaching by example, checking a second list and confirming unknown facts. Open **Work queue** to map and approve a local routine without training. Routine history survives a model reset. The [service workflow](BUSINESS-STUDIO.md) is still available for recurring visits. The launcher stores workspaces locally with Node 24 or 22.13+. Daylist.html works in memory. Neither the classifier nor the business map requires Ollama.

## Prove it to yourself

1. Choose **Try the learning demo → Set up training → Train on this device**. Daylist learns Team from Issue and Device on ten fictional repair tickets with known labels.
2. In **Test an unseen case**, enter **Handset** and **screen cracked corner**. Select **Predict locally**. The result should be Display. The test case itself is never a training row.
3. Open **Review predictions**, choose **All source rows**, and set row 2 to **Glass specialist**. Click **Save & retrain**. The test should abstain. Give row 4 that same label. The test should now say Glass specialist. Review the updated signals in Train model. Restore both original labels to recover the original model.
4. Try **Automations**. Watch a supported pattern. Unlabeled matches are grouped for review, including new matching records added later. Conflicting evidence can pause a watch.
5. Exit the demo. It is temporary. Use **Discover my data** with fictional or authorized data to create a persistent workspace.

## Bringing a different business

Choose distinct names. Select visible, rectangular XLSX tabs, UTF-8 CSV/TSV or pasted columns. Limit each file to 4 MB. Choose headers and check the previews. The browser excludes several common contact headers by default; inspect all selected fields yourself. Column selection is not automatic anonymization. Names, notes or codes may still identify people. Keep personal, financial, sensitive or irrelevant fields out of model inputs.

Inspect candidate links, date-ordered activity and flags. A proposed relationship needs a unique parent and three different matching keys covering at least 75% of populated child rows. Exact text keys preserve leading zeros. An event sequence requires a repeated ID, usable date and a candidate stage. Histories with ties or incomplete events are excluded. Transitions describe observations only. Questions support exact value lookup, category summaries, links, checks and workflow steps, not unrestricted interpretation.

Choose a repeated category or create your own review labels. Select 1–8 signals known **before** the decision. Never use a copy, proxy or downstream consequence of the outcome. A task cannot use its own target as a signal. Leave unknown targets blank. **Add records** appends records with identical selected headers and order, assigning new workspace row numbers. It does not merge by ID, deduplicate or sync. Only append new rows. To replace a complete table with the same headers, use [Refresh a list](OWNER-WORKFLOWS.md). It matches unique IDs, protects active training rows and previews removals. Use a separate workspace if the schema changes.

## What is trained

```
selected columns → local profiling → proposed workflow + review checks
source labels + latest manual labels → local refit → workspace weights
unlabeled records + weights → suggestion or abstention → human review
```

- [Learner](../src/business/fitLocal.ts): regularized multinomial logistic regression, deterministic stochastic gradient descent, 5–20 passes with contrasting classes. Inputs use selected word tokens, numeric magnitude buckets and day-of-week. Up to 2,048 features and 40 classes. Scores are not calibrated probabilities. No embeddings, external API or model download. The system does not update the weights of Ollama.
- [Discovery](../src/business/discovery.ts): one active classification task per discovery workspace. A correction replaces the previous label for that row and triggers a full refit, not a count of clicks. Source labels remain intact. Labels without usable signals are not counted. One class cannot establish a decision boundary. At inference the model abstains for insufficient feature overlap, small margins, fewer than three usable examples or fewer than two supporting examples of the top class. A model can still be wrong. No unattended actions.
- The diagnostic uses a separate fit: group identical input vectors; with at least eight distinct groups, withhold every fifth group starting with the second in sorted order. The production model uses all labels. Adjacent dates, possible leakage, selection bias and repeated evaluation mean this is not independent commercial validation.
- Review watches use observed signal frequencies rather than classifier confidence. At least three agreeing examples, 80% support and 15 percentage points above base frequency are required. A watch never supplies a training label. It is reevaluated at viewing time, not by a background agent.
- [Studio](../src/business/studio.ts) refits separate review-choice and time-window models using decisions with captured features. One example per customer and weekday. Reset removes it; older records without captured signals are not reconstructed. Above 40 distinct slots the slot learner is disabled. No decision is applied across customers.
- [Daily Desk](../scripts/daylistStore.ts) saves issue kind, matching signals and edit/unchanged decisions. On later workdays, the app fits suggestions from up to 4,000 examples across the latest 60 prior saved days with examples storage. Editing a day replaces its training rows. Unsaved, same-day, future and unreviewed rows do not teach that day's suggestions. Free-text reasons are not features.

## Storage, recovery and tests

The launcher stores discovery snapshots, corrections, approved work queues and fitted weights inside an [encrypted vault](PRIVATE-WORKSPACES.md). Use separate OS accounts and vaults for different owners. Imported records and model features can contain confidential terms. Never share the database. A source change is a new revision; stale writes fail. Back up the complete folder with all launchers stopped. Restore original removes that row's current override, not its review history. Reset model removes the task, watches and manual labels on confirmation, not the imported rows. Close without saving to discard a temporary demo.

The local workspace API uses action lab and operations read, create, train, correct, watch, append and reset. Writes require confirmation, matching business identity and version. The server recomputes models from saved rows, never supplied weights. No cross-business pooling. Browser-only sessions use the same pure functions. Full refits and JSON snapshots favor reproducibility and offline simplicity over large workloads. Limits: 12 tables, 64 selected columns per table, 10,000 rows, 150,000 cells, 2.6 million serialized input characters and 5,000 correction events. Revisit worker isolation, temporal validation, storage and multiuser access before scaling up.

With dependencies installed, run `npm run test:learning` for the three synthetic before/after/restore traces. Read the JSON under .pilot/learning. The cases intentionally share signal words with training records. They test learning behavior and abstention, not market accuracy. The [sandbox](DAYLIST-BENCHMARK.md) also tests application builds, review decisions, cross-workspace isolation, restart, version conflicts and restoring weights. No live customer, sending, payment or deployment is involved.
