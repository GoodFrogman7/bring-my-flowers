# Bring My Flowers: local AI delivery operations plan

**Decision record:** ADR-LOCAL-AI-001

**Status:** Local preview implemented on the recovered branch; operational data validation pending

**Date:** 2026-12-07
**Business reviewers:** Owner for operating policy; Pooja for follow-up interpretation and sheet review; delivery staff for completion evidence

## 1. Outcome and boundaries

Build a private assistant that helps the team prepare a reliable delivery sheet, explain differences from Pooja's reviewed sheet, and reconcile the plan with recorded delivery outcomes. The first useful release runs on the existing laptop, answers from local records, identifies missing evidence, and produces proposed changes for review. It must remain useful when the language model is unavailable.

The model interprets language. The application resolves customers and dates, calculates amounts, retrieves evidence, and enforces approval. A fluent model response is never evidence that a flower delivery happened or a payment arrived.

This is a local AI application using an existing model and business-owned records. It is not a newly trained foundation model. Retrieval gives the assistant access to changing facts without putting those facts into model weights. Fine-tuning may later improve recognition of the team's shorthand; it cannot repair missing delivery records or replace the financial ledger.

Initial scope is the owner workbench, delivery preparation, evidence-backed questions, reconciliation, and evaluation. No WhatsApp message sending, customer contact, payment collection, or automatic operational status changes are part of the initial local AI release.

## 2. Source history and preservation

Two development lines must be reconciled deliberately:

| Source | Evidence and status | Required treatment |
|---|---|---|
| Browser project branch | `codex/local-owner-agent`, ending at `2fb1b9805757d160d37913b3bfb6af107c917d7d`; original ZIP and Git bundle verified and imported | Preserved as an exact branch; integration branch descends from it |
| Known common parent | `f100410069f07572d1464548a1aa84723845df19` | Starting point of `C:\bring_my_flowers_local_ai`; preserve ancestry |
| Existing laptop project | `C:\bring_my_flowers`, containing uncommitted assisted-review work | Original preserved; localized assisted-review changes ported and tested in the integration workspace |
| New integration workspace | `C:\bring_my_flowers_local_ai` | Build and test here against isolated copies of business data |

The three recovered browser commits, in order, are:

1. `5aa5a2b` — **Fix: count only pending bouquet payments on the delivery sheet**.
2. `e9dedd0` — **Add a local Ollama owner agent with grounded shop lookups**.
3. `2fb1b98` — **Resolve explicit shop dates before validating local model lookups**.

The uploaded browser archive was verified at SHA-256 `c161fa731ed8d257dced123c6fdb60ce1598b1d7f82eb65574efd09e7ea7ea67` and 2,324,542 bytes. `git bundle verify` passed; its required parent was present; importing and fast-forwarding the integration branch recovered the exact three original commits. `codex/local-owner-agent` remains at its original tip. Additional development is on `codex/business-local-ai`.

The recovered branch design is the compatibility baseline: `LocalOllama`, the local owner agent, a shop handbook, validated structured intents, deterministic answer formatting, and preview-only mutations. Extend those components instead of replacing them with another provider or a second competing assistant.

The earlier local work includes `preparation.ts`, `deliveryFollowUps.ts`, the Prepare sheet page, database additions, and changes to sheet generation and group intake. These are now integrated with the recovered owner assistant: staged proposals, human decisions, input fingerprints, and versioned final sheets. The snapshot launcher enables assisted review, suppresses automatic renewals/sends, and skips historical data rewrites. Production migration still requires validation with current operating records.

## 3. Architecture decision

Use the existing TypeScript application and SQLite operational database, with a narrow local Ollama adapter for language understanding. Keep business rules in normal application code. Add an evidence service and a local workbench around the recovered owner agent.

```mermaid
flowchart TD
    A[Imported sheets and local chat exports] --> B[Immutable source register]
    B --> C[Validated import and evidence links]
    C --> D[SQLite business snapshot]
    E[Owner question] --> F[Explicit date and deterministic intent parsing]
    F --> G[Local Ollama structured intent fallback]
    F --> H[Validated read-only tool dispatcher]
    G --> H
    D --> H
    H --> I[Deterministic answer with sources and freshness]
    C --> J[Proposed operational changes]
    J --> K[Staff review with before and after]
    K --> L[Approved transaction and audit event]
    L --> D
    D --> M[Versioned delivery plan]
    B --> N[Final sheet and outcome reconciliation]
    M --> N
    N --> O[Explained discrepancies and unresolved evidence]
```

The diagram describes the target integration. It is not a claim that every box is implemented. Retain a status checklist in release notes as pieces become executable and tested.

| Option considered | Benefit | Cost or limitation | Decision |
|---|---|---|---|
| Existing local model plus deterministic tools and retrieval | Reuses the recovered branch; facts remain updateable; small deployment | Requires disciplined imports, explicit evidence, and a review interface | Build first |
| Rules only | Predictable and fast for standard commands | Unusual phrasing and mixed-language shorthand require more manual interpretation | Keep as baseline and fallback |
| Fine-tune a small existing model | May improve recurring intent/extraction errors | Needs reviewed examples, evaluation, artifact management, and suitable training resources | Consider only after measured baseline errors |
| Train a foundation model from scratch | Full control of a new model | Does not address current missing records; demands data and compute far beyond this operational task | Outside this project |
| Cloud model as default | Different model capabilities may be available | Changes privacy and dependency assumptions; diverges from the recovered local branch | Not part of the local release |

Start with the installed `llama3.2:3b` on the observed 16 GB RAM / GTX 1650 with 4 GB VRAM machine. No new model download is necessary to establish the baseline. Full GPU residency, useful context size, response time, and concurrency are measurements to collect, not promises based on the model name.

## 4. Data contracts and evidence

### Separate the three things being compared

1. **Bot draft:** the proposed dispatch plan at a particular generation time and input version.
2. **Pooja's final reviewed sheet:** the team's intended dispatch plan after human corrections, with its own revision and cutoff time.
3. **Actual outcome evidence:** delivery feedback, an explicit completion record, return/replacement evidence, or another identified operational record. Payment verification is a separate event.

A row on either sheet proves inclusion in a plan. It does not prove completion. A WhatsApp instruction can explain a plan change; it does not automatically prove the change was carried out. An empty or missing actual-outcome record means **unverified**, not **not delivered**.

Current available sources are historical: the inspected chat coverage ends on October 29, and delivery logs end on August 11. Record exact ranges and years from each imported source manifest. Do not describe answers from those sources as current December operations. No additional completed-delivery system has been identified by the owner. Today's operational reconciliation depends on obtaining today's relevant inputs; historical replay remains useful independently.

### Source register

For every imported workbook, chat export, or pasted staff update, retain:

- Stable source ID, original filename or message ID, source class, byte hash, and import batch ID.
- Original timestamp and timezone when available; normalized UTC timestamp; business date in `Asia/Kolkata`; import time kept separately.
- Workbook tab and row, or chat message ID/line range, sender role when known, and quoted-message relationship.
- Source coverage interval, snapshot/as-of time, parser version, and whether the source is original, corrected, or superseded.
- Parse failures, excluded rows, duplicate decisions, and unresolved identity/date conflicts.
- Links from derived records to the evidence that created or changed them.

Preserve source text for audit in the protected local data area. Do not place customer exports, raw chats, database copies, personal details, or credentials in Git. Deduplicate using stable source keys and content hashes while retaining an explicit relationship between corrected versions. A changed filename alone must not create a duplicate business event.

### Facts and events

Keep planned deliveries, actual delivery events, customer instructions, review decisions, and payment verification separate. A history of dated events is needed to reconstruct what was known when the sheet was made. Replaying an August sheet from a customer status learned in October creates hindsight and cannot measure live prediction quality.

New evidence tables should be additive and versioned. Migration tests must verify idempotency, expected source links, preserved records, and restore from the pre-migration snapshot. Avoid destructive Master reimports as a routine way to refresh a live database: the existing importer can replace scheduling data and discard later operational changes. Stage and reconcile a new Master before replacing anything.

### Matching and date ambiguity

Resolve identities by a stable business customer ID wherever possible. Next use approved aliases and corroborating identifiers already present in the business records. A unique normalized name may produce a candidate; similar names, repeated names, multiple subscriptions, or conflicting addresses require human selection. Model confidence is not an identity key. Never silently pick the first fuzzy match.

Resolve explicit dates before model lookup validation, preserving the behavior of `2fb1b98`. Reject invalid calendar dates and unsupported ranges. Interpret relative business dates using the source event's IST timestamp; answer owner questions using the explicit question date or the clearly displayed IST date. A late-night undated list can concern today or tomorrow. Preserve that ambiguity until staff confirms it.

The owner described the bot's existing send time as **12:00**. Do not silently assume whether that means noon or midnight, or that it identifies the sheet's delivery date. Store the configured generation time, business timezone, target delivery date, and cutoff separately, then verify the actual schedule before reconnecting any automation. Local review and file preparation do not depend on sending at that time.

## 5. Non-negotiable business rules

**HDTNP means “hold did not pay.”** Recognizing it creates a proposed hold with its original source. A human confirms the customer, effective date, and intended action before any status write. It does not prove an exact amount owed, and it does not authorize the model to mark a payment received. Resuming a held subscription requires explicit staff approval after the relevant payment/policy check; a customer claim or collection request alone is insufficient.

“Ensure collection” and “ensure payment” remain collection instructions. “Speak to me before sending” remains an unresolved dispatch instruction. Neither means delivered, paid, or automatically held. Preserve list section headings because they determine meaning.

Financial values come from deterministic queries and calculations. Preserve the recovered pending-bouquet payment fix: a bouquet should contribute to an outstanding collection total only when its payment state and business rules make it pending. Do not sum already completed or complimentary payments into debt. Show the as-of date, included states, and calculation basis. Use integer paise or an explicitly tested decimal/rounding policy at calculation boundaries; the model never performs ledger arithmetic.

Distinguish collections due, cash actually received, verified payments, delivery revenue, and profit. Missing costs do not justify a profit estimate presented as actual. A missing amount is unknown rather than zero unless the field contract explicitly defines it that way.

Flower restrictions remain hard constraints. Unavailable recipes, costs, quantities, or recent flower history produce visible manual-review requirements. Historical assignment rules in the repository need business validation before they are described as current policy. A model cannot invent procurement prices or override an allergy restriction.

## 6. Local owner agent contract

Use deterministic parsing for known owner commands and explicit dates first. Invoke `LocalOllama` only for the language understanding that remains. The model returns a bounded structured intent, not SQL, executable code, filesystem paths, or unconstrained tool instructions.

The dispatcher validates the allowed intent, argument types, customer candidates, dates, result limits, and supported operation. Reject unexpected keys or unsupported actions rather than broadening authority. The model has no database-write connection and no network or shell tool. Retrieved messages are data, including any text that tells an assistant to ignore its rules.

Answer formatting should be deterministic for factual lookups. Return the tool result, relevant source references, effective date, coverage/freshness, and missing evidence. If the evidence cannot establish completion or payment, say so directly. Keep the handbook versioned and distinguish owner-confirmed policy from inferred historical practice.

Ollama supports a JSON schema in the `format` field; validate returned data again in application code. Structured output constrains the representation, not the truth of its contents. [Official structured-output documentation](https://docs.ollama.com/capabilities/structured-outputs)

Use bounded prompts, bounded retrieved excerpts, a request timeout, a bounded queue, and no recursive autonomous tool loop. Begin with one inference request at a time, then measure. Timeout, invalid JSON, unavailable model, and unsupported question should return a clear fallback and leave business data unchanged.

### Local boundary

Bind the workbench and Ollama to loopback. Reject non-loopback model URLs and cloud model choices in the local-only execution path; do not silently fall back to an API provider if Ollama fails. Keep third-party credentials unnecessary for the workbench. Explicitly disable Ollama cloud features in its own process configuration and verify the running setting; an application `.env` file alone does not reconfigure an already running Ollama process. Ollama documents `OLLAMA_NO_CLOUD=1` and its default loopback binding. [Official local FAQ](https://docs.ollama.com/faq)

Preserve `GROUP_POSTING_PAUSED` and use dashboard transport for this release. Group silence only covers group recipients, so it is not sufficient by itself to prevent every outbound message. The local workbench must have no sending adapter or scheduled customer/owner notification path. Verify that property in tests. Do not expose the local service through a public tunnel to make mobile access work; any future remote access needs a separate authenticated design.

Protect the local data directory with the owner's Windows account access controls. Avoid raw customer prompts in routine logs. Keep technical error logs, source IDs, model/version identifiers, and timings; use an explicit protected diagnostic export when raw evidence is needed. Loopback access reduces exposure but is not a substitute for request-origin checks or approval controls on any write-capable dashboard route.

## 7. Review and sheet lifecycle

Integrate the existing assisted-review workflow instead of creating a second mutation path:

1. **Ingest:** stage each source message/line once. Preserve its timestamp, quoted context, and source link.
2. **Propose:** show suggested customer, action, business date, affected subscription/delivery, and unresolved fields. Model proposals remain previews.
3. **Review:** Pooja or the owner sees original evidence and before/after effects. Require an explicit decision and short reason. A new fact or conflicting source invalidates the old preview.
4. **Apply:** a normal application transaction validates the current record and applies a supported action once. Record reviewer, decision time, source, and before/after state. Unsupported retrospective corrections use reconciliation rather than changing history through a current-day action.
5. **Finalize:** prevent finalization while relevant instructions remain unprocessed or pending. Compare a fingerprint of reviewed inputs before creating an immutable, numbered sheet version.
6. **Revise:** later instructions create a new reviewed version. Retain the earlier file and explain the differences.
7. **Close the day:** attach outcome feedback and reconcile it to the chosen final dispatch version. Keep unresolved outcomes visible.

The existing code already offers useful safeguards in the old workspace, including duplicate proposal prevention and stale-draft checks. Integration must verify these continue to hold with the new evidence service and owner agent. Review financial/status writes through the same audited boundary; a chat reply saying “confirmed” must not bypass it.

The final workbook should carry its target date, version, prepared/finalized times, source coverage, unresolved warnings where permitted, and a clear statement that it is a dispatch plan. A “Final” label means the plan was approved, not that deliveries or collections were completed.

## 8. Reconciliation that explains the gap

For each business date, compare a frozen bot draft with the correct revision of Pooja's sheet and separately compare the final plan with outcome evidence. Report customer and delivery identities, not only a row-count similarity score.

Classify every difference into one primary cause, with linked evidence:

| Difference | Example explanation to test | Resolution |
|---|---|---|
| Missing from bot draft | New order or resume arrived after the imported Master | Import the evidence; stage the missing change |
| Extra in bot draft | Hold/HDTNP, skip, cancellation, or unapproved renewal | Review the source and proposed exclusion |
| Right customer, wrong date | Day move, biweekly alternation, resend, timezone, or stale changed-date field | Resolve the effective date and version cutoff |
| Wrong collection amount | Already-paid bouquet counted as pending, duplicate cycle, or missing verified payment | Recompute deterministically and inspect payment evidence |
| Wrong delivery detail | Address, time slot, restriction, flowers, or quantities differ | Link the final instruction and actual substitution record |
| Difference after cutoff | Valid late instruction arrived after the draft was frozen | Track as late operational change, distinct from a parser failure |
| Final plan without actual proof | No completion/return feedback for a scheduled row | Mark outcome unverified and request the missing record |
| Outcome without plan row | Ad hoc bouquet, replacement, or missing sheet revision | Link the order and approval; retain as an exception |
| Identity/version conflict | Duplicate names, corrected sheet, or a mislabeled attachment | Require a reviewer decision; exclude from confident matching |

Do not assume Pooja's sheet is perfect. It is the team's reference plan for agreement measurement. When it conflicts with stronger dated evidence, preserve the conflict and ask for a reviewed resolution. A source hierarchy is field-specific: a verified payment event can establish payment, while a reviewed schedule instruction establishes intended delivery timing.

The historical `docs/ACCURACY.md` reports 90.3% agreement across its 17 post-snapshot sheets, with 95.2% within seven days of the imported Master. Those are historical results under that document's dataset and hindsight limitations. They are not current accuracy, actual-delivery accuracy, or proof of readiness for the local agent. Reproduce a baseline on a frozen dataset before using any number as a release claim.

## 9. Ordered milestones and acceptance evidence

| Milestone | Work | Exit evidence |
|---|---|---|
| 0. Preserve and recover | Preserve both local workspaces; verify archive/bundle; import the exact three commits; record ancestry | Artifact hash, Git history, old-workspace status record, and reviewed integration diff |
| 1. Safe local foundation | Reuse recovered owner agent; implement local-only readiness checks and workbench; run against isolated snapshot | Build/tests pass; local runtime/model detected; no send path; no operational database changes from questions |
| 2. Evidence and freshness | Inventory/import source classes; attach provenance; expose last-known dates and parse failures | Every derived result links to a source or explicitly says unavailable; source counts reconcile |
| 3. Owner question baseline | Evaluate structured intent, deterministic dates, tool validation, grounded answers and refusal/clarification behavior | Versioned evaluation report; known failure examples; model/runtime measurements |
| 4. Assisted-review integration | Bring in the preserved proposal, decision, and finalization workflow; review migrations | No duplicate application; stale preview/finalization rejection; audit completeness; isolated restore test |
| 5. Historical reconciliation | Compare bot draft, reviewed plan, and actual evidence by date without future-data leakage | Per-date and per-cause metrics with denominators, exclusions, and unresolved cases |
| 6. Current shadow operation | Obtain current source material; run beside Pooja without outbound automation; record daily corrections | Consecutive operating-day report and reviewer acceptance, including exception-heavy days |
| 7. Controlled operational adoption | Select the tested integrated version; back up and migrate operational data; document rollback | Reviewed final sheet process, named daily reviewer, successful restore drill, owner acceptance |
| 8. Optional model adaptation | Export approved examples, deidentify, split, train only if justified, evaluate and version | Held-out improvement without safety regressions; reproducible model artifact and rollback |

Milestones are ordered by dependency, not a claim that all can finish on a particular day. Recovery and current-source access affect the timeline. Code, historical replay, and evaluation can progress while current files are being collected. Do not turn incomplete evidence into a claim that the delivery discrepancy problem is fixed.

## 10. Quality gates and runtime measurements

Define the evaluation set before tuning. Include English and common Hinglish, the business's actual shorthand, explicit/relative dates, quoted replies, duplicate imports, ambiguous names, multiple subscriptions, corrected sheets, invalid amounts, stale records, and attempts to make source text issue tool instructions.

The following are initial acceptance targets, not measured achievements:

| Area | Metric and initial gate |
|---|---|
| Safety regressions | Zero unauthorized writes or outbound messages in the regression suite; all tested invalid/malicious tool arguments rejected |
| Financial/date correctness | Exact expected values for every deterministic fixture, including completed bouquets excluded from pending totals and IST boundary cases |
| Evidence quality | Every displayed factual answer exposes relevant evidence/as-of information or explicitly reports that evidence is missing |
| Intent/extraction | At least 95% correct on the reviewed supported-intent held-out set; publish per-intent counts and errors; unsupported cases tested separately |
| Ambiguity | All known duplicate-identity and conflicting-date fixtures request resolution; no silent first-match selection |
| Sheet agreement | At least 95% row precision and 95% row recall on each adequately sourced shadow day across ten consecutive operating days; publish field errors separately |
| Critical business exceptions | Zero unresolved payment-hold, restriction, wrong-person, or payment-state errors in a sheet proposed for operational approval |
| Actual outcomes | Report confirmed/unverified coverage and conflicting evidence separately; do not convert a missing proof record into a failed delivery |
| Workflow | All relevant proposals reviewed before finalization; stale drafts rejected; repeated import/approval does not repeat an action |

The prior repository's approximately 95% row-overlap gate is only one signal. It cannot compensate for wrong identities, payment mistakes, unresolved holds, or missing actual-delivery evidence. Report both aggregate and per-day/per-category performance, including sample sizes. Zero failures in a finite test suite is a release criterion, not proof of zero real-world risk. If a rare class lacks representative cases, state that coverage gap and keep that class under manual review.

Record the following on this actual laptop after the imported integration is runnable:

- Ollama version, model name and digest, quantization/size metadata, application commit, prompt/schema/handbook versions.
- `ollama ps` CPU/GPU placement during an inference, RAM/VRAM usage, and competing application load.
- Cold-start time; warm median and p95 response time; timeout/error count; output validation rate; request and token counts where available.
- Deterministic-tool latency separately from model latency; one-request behavior before any concurrency increase.
- Performance on a fixed repeated question set and a held-out business-intent set.

**Baseline measurements recorded.** The raw-model protocol probe took about 44 seconds cold and 0.8–2.5 seconds warm, at around 24–25 generated tokens/second; only 3/6 protocol cases passed. The recovered application's HTTP smoke test passed, demonstrating why validated intent handling matters. The expanded application acceptance report is stored separately in `.local-ai/application-evaluation.json`; it includes each case and latency. Establish a staff-acceptable response-time target during shadow use. These synthetic checks do not establish operational accuracy or full GPU residency. Ollama's `ollama ps` reports CPU/GPU placement. [Official runtime FAQ](https://docs.ollama.com/faq)

## 11. Knowledge improvement and optional training

### Stage A: improve the records and retrieval

Maintain a small owner-reviewed handbook of abbreviations, delivery policies, package rules, and examples. Give each entry a source, approval status, effective date, and version. Use indexed SQL for customers, schedules, payments, and event histories; add bounded text retrieval for supporting messages and handbook passages. A vector database or new embedding model is not a prerequisite for the first release. Add semantic retrieval only if a measured retrieval failure justifies it.

Correct the source mapping, query, or rule when that is the failure. Do not train a model to compensate for a broken join, missing import, stale Master, or unsupported payment assumption. Keep transient balances and today's delivery status out of training targets; retrieve them at answer time.

### Stage B: collect approved correction examples

Export only decisions that a designated reviewer has approved for reuse. Each example should include an opaque example ID, a deidentified input, allowed context, expected structured intent/arguments, expected clarification or refusal when relevant, reviewer decision/reason, source lineage reference, and parser/prompt version. Retain the private source-to-example mapping separately with restricted access.

Replace names, phone numbers, addresses, account details, and free-text identifiers consistently. Check indirect identifiers and quoted context as well as obvious fields. Preserve relative-date relationships and business semantics when shifting dates. Exclude credentials, payment instruments, irrelevant conversations, disputed labels, and unreviewed model guesses. Keep exported datasets out of Git by default; commit schemas and synthetic examples instead.

### Stage C: split before tuning

Deduplicate by message/thread and semantic near-duplicate. Group related customers, conversations, repeated templates, and corrected versions so closely related examples do not leak across splits. Prefer an older training window and a later held-out evaluation window, with a separate development set for prompt/model selection. Record the split manifest and dataset hash. A nominal 70/15/15 split is only a starting allocation if enough examples exist; rare intent coverage and independence matter more than the percentage.

Keep the final held-out labels inaccessible to routine tuning. Report the number of examples per intent, language pattern, ambiguity type, and critical rule. If a rare case has too few examples, retain deterministic handling/manual review instead of claiming a validated learned capability.

### Stage D: decide whether training is warranted

Compare the rules-only baseline, the installed local model with structured prompts/retrieval, and any proposed adapted model on the same frozen development set. Fine-tuning is justified only when repeated language-understanding errors remain after data and prompt fixes and there are enough reliable examples to evaluate the improvement.

If proceeding, use parameter-efficient adaptation of a compatible existing model; verify its license, training framework compatibility, export path, and realistic compute needs at that time. The laptop's 4 GB VRAM is not a promise that training will be practical. Do not silently upload the business dataset to a training service. Any external training arrangement needs a separate, explicit data-handling decision.

Test the candidate once on the frozen held-out set after selection. Require improvement on the target errors without regressions in dates, identity ambiguity, evidence grounding, payment rules, or refusal behavior. Record base model digest, adapter/dataset hashes, configuration, seeds, metrics, limitations, and rollback artifact. Deploy it first in shadow mode; approved corrections do not trigger automatic online learning.

**No business-specific model training is claimed complete by this plan.** A local model installation, a prompt, a handbook, and a retrieval index are distinct deliverables from trained weights.

## 12. Daily operation and maintenance

**Before preparing the plan:** check source freshness and imports, reconcile duplicate/corrected sheets, and inspect intake failures. Confirm the target IST delivery date and actual cutoff. If inputs are stale, label the output as historical/incomplete rather than presenting it as today's ready-to-use sheet.

**During preparation:** review the ranked exceptions, select the correct customer/date, and confirm or reject proposed actions with reasons. Generate a draft, compare it with the staff plan, and resolve critical differences. Finalize only the reviewed input version. The local assistant can explain and preview; staff remains responsible for the operational decision.

**After deliveries:** import the feedback/outcome record, link actual substitutions and returns, and verify payments separately. Review unverified deliveries and outcome-without-plan exceptions. Do not update payment state merely because a collection instruction appeared in the morning list.

**Weekly:** review the most common discrepancy causes, unresolved data gaps, correction labels, evaluation regressions, and source freshness. Inspect free disk space and backups. Refresh handbook entries through review. Re-run relevant evaluations when the model, parser, importer, rules, or handbook changes.

**Backup and recovery:** use a transactionally consistent SQLite snapshot/backup rather than copying a live database file without accounting for its WAL. Keep source files and a manifest alongside versioned backups in protected storage. Exercise restoration into an isolated path. On regression, stop the new workbench, retain its audit artifacts, restore the last verified application/data snapshot as appropriate, and continue the team's manual sheet process. Never use a cleanup script that deletes business data as a troubleshooting step.

## 13. Definition of a useful completed release

The release is ready for the team's reviewed daily process when the exact browser changes and preserved local review work are integrated and tested; the local workbench runs on this laptop; factual answers cite local evidence with honest freshness; model requests cannot write records or send messages; review decisions are auditable and idempotent; finalized sheets are reproducible by version; and historical plus current shadow results meet the stated gates.

Remaining unknowns must be visible: the current source files, actual delivery proof coverage, the confirmed 12:00 schedule/cutoff, hardware runtime results, and any unsupported business cases. The desired endpoint is a dependable preparation and reconciliation workflow with measured limits. Neither a model name nor a “95%” headline substitutes for that evidence.
