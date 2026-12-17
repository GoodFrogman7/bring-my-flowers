# Reproduce Daylist's local accuracy checks

Use this when changing route matching, money, conversation handling, imports, or the local planner. No device pairing, shop account, production inputs, or outbound messaging. These are **synthetic engineering tests**. They do not validate a customer's data, permission to collect money, a completed delivery, revenue, or time saved.

## Start here

From the repository root in PowerShell, use Node 24 with locked dependencies already installed. This test uses only in-memory fixtures, the local runtime and a Node socket guard:

```powershell
npm.cmd run test:accuracy -- --seed=73421 --cases=50000
npm.cmd run test:accuracy -- --seed=904263 --cases=250000
```

Each writes a new `.pilot/accuracy/run-*/report.json`. A failed assertion sets a nonzero exit; read `first500Failures`, grouped counts and the original input. The report includes the full count even if the examples are truncated. Inputs and scoring must stay fixed when comparing builds.

- **Fixed examples:** [78 staff notes and 135 conversation cases](../scripts/accuracy-fixtures.ts). Each is one labelled decision, not one user. The conversation harness calls the same query, context, lookup and presentation functions as the browser. It injects a wrong money selection on unresolved prompts. It is not a browser replay. Some questions are multi-turn. The negative set scores refusals separately; answering nothing fails the positive set.
- **Variable scenarios:** [generator and assertions](../scripts/accuracy.ts). Choose 1–500,000 executions; 10 groups rotate in order. Inputs include ID conflicts, duplicate IDs across areas, decimal and malformed amounts, shuffled headers, stale decisions, wrong workspaces, month ends, read-only review and cross-language customer context. Some cases repeat. Generated shop tags are fictional parameters, not client deployments. A numeric comparison accepts ₹153.5 and ₹153.50 as equal. Do not combine these runs into an AI accuracy percentage.

## Exercise the full application

Use an existing local scratch directory with at least 6 GiB free for the model, plus space for the accumulated calendars. Close other heavy programs. Run one sandbox at a time. Do not run the legacy `npm run sandbox` workflow; that one uses business data.

```powershell
# Optional: replace this example with an existing private local directory
$env:DAYLIST_SCRATCH = 'D:\PrivateTestSpace'
npm.cmd run sandbox:pilot -- --seed=42017 --calendars=24 --model --probe
```

- `--calendars=1` (default) preserves the original ten-day demonstration. Choose 1–64. Each subsequent seed is (base + 7919 × index) modulo 1,000,000,000. Profiles rotate between 950 records (original), 255 (leap day), 1,500 (year end) and 620 (more twice-weekly subscriptions). New databases and generated workbooks are isolated per calendar. Seeded repetition is not independent client sampling.
- Each calendar compares an independently calculated schedule with generated workbooks, checking IDs, addresses, slots, amounts, workbook versions, held and closed accounts, approved skips, dated holds, new orders, cancellations, duplicate processing, restart and feedback. The comparator must also catch planted errors. Both schedules assume a fixture collection policy. Agreement cannot establish the business's actual collection rule.
- `--model` starts a separate loopback Ollama daemon with cloud features disabled, using installed weights only. No pull. The owner-console acceptance suite mixes real inference, policy guards and an intentional outage. Missing weights fail the stage. `--probe` adds a separate [tool selection diagnostic](../scripts/daylist-probe.ts) for the portable agent. It asks the model all questions for comparison. The app uses the planner only on unresolved questions. It checks routing, not the truth of free-form text. A confident unsupported answer or inference failure fails the probe gate. Other misses are reported, not treated as safety failures. A rerun of the challenge is a regression check, never another fresh result.
- Without Ollama, omit both model flags. `--quick` skips compilation, Vitest and HTTP approval checks. It still rehearses the package and operating calendar. The guard is for trusted code; it isn't OS isolation.

Look in the printed `.pilot/rehearsals/synthetic-*/` folder. The HTML and `report.json` describe the **first** calendar and optional suites. `sweep.json` contains all calendars when more than one is requested, including that first run. `language.json` records model choices and misses. Don't add the first calendar twice. Check process exit status and the complete sweep. If staging, typechecking or a hard assertion aborts the runner, no passing report is produced. The temporary sandbox is cleaned up. Reports remain local.

## Compare versions

Run the same fixed inputs on both builds. To test an older revision, include the exact same benchmark scripts and dependencies. Keep the old app code intact. The final command below takes just folder names, not paths, in this order:

```text
node scripts/accuracy-report.mjs BASE REPLAY STRESS FIRST_PROBE CHALLENGE_SWEEP FINAL_SWEEP
```

BASE and REPLAY must have matching scorer and input hashes. STRESS uses a different seed on the same application files. FIRST_PROBE and FINAL_SWEEP must have the same model name and discovery questions. CHALLENGE_SWEEP is the first run with the challenge before fixing its misses. FINAL_SWEEP is a separate subsequent replay. Reusing a question measures regression, not generalization. The tool creates a new offline review under `.pilot/reviews/` with a printable index, source report copies, remaining routing errors and SHA-256 file checksums. These detect mixed files or changes, not authorship. Don't publish private materials or label a simulated run as client traction.

**Stop rule:** if an ID, amount, scope, approval or unsupported request fails, preserve the report, reproduce the smallest example in a test, fix the cause, and rerun. Never clear a balance or authorize a delivery based on a synthetic run. No production rollback is needed: the validation uses disposable data. For actual operations keep the original sheet and human checks in place.
