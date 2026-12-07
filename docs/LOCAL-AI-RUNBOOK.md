# Local AI development and operation

## Current state — 7 December 2026

Development checkout: `C:\bring_my_flowers_local_ai`, branch `codex/business-local-ai`.
The original `C:\bring_my_flowers` checkout, its business database, and its unsaved assisted-review changes remain in place.

The requested owner-agent branch at `2fb1b9805757d160d37913b3bfb6af107c917d7d` is **recovered exactly**. The uploaded ZIP matched its expected size and SHA-256; its Git bundle passed verification. All three commits are preserved on `codex/local-owner-agent`, and `codex/business-local-ai` builds directly on that tip. Tested follow-up changes are maintained on the corresponding GitHub branch; private records remain excluded.

Implemented components:

| Component | Purpose | Validation |
|---|---|---|
| `src/business/deliveryEvidence.ts` | Separate schedules, recorded status and raw feedback; expose source age and pending review | 26 focused tests passed |
| `src/ai/learning.ts` | Validate reviewed, deidentified intent examples; export contextual JSONL without splitting related cases across datasets | 12 focused tests passed |
| `scripts/local-ai-doctor.ts` | Inspect exact source ancestry, local model metadata and read-only business data | Tested against local Ollama and a database; missing inputs rejected |
| `scripts/recover-owner-agent.ps1` | Verify the exact archive SHA-256 and bundle before importing its branch | Executed successfully against the original archive |
| `scripts/local-ai-probe.ts` | Measure synthetic structured-plan behavior and latency on the installed model | Executed; 3 of 6 cases passed, so the model-only check failed |
| `scripts/export-ai-examples.ts` | Write a new versioned dataset directory after validating the whole review manifest | Uses the tested learning exporter; never reads chats or business.db |
| `scripts/local-ai-acceptance.ts` | Exercise the guarded application with the real local model and synthetic records | 10/10 checks passed; database unchanged and zero outbound attempts |
| `scripts/start-local-ai.ts` | Run the owner console and assisted preparation against a copied shop database | Running at loopback port 8789; original assisted setting remains off |
| `src/business/preparation.ts` | Stage each instruction, record approved decisions and finalize an immutable reviewed plan | Tested missing content, HDTNP review, stale fingerprints, duplicate decisions and final versions |

`bmf-owner:v1` was created in local Ollama from the already-installed `llama3.2:3b` Q4_K_M weights using `config/local-ai.Modelfile`. This is a business configuration of an existing model, **not fine-tuning or a newly trained model**. It reused existing model layers. No customer information was embedded into its weights.

The machine has 16 GB RAM and a GTX 1650 with 4 GB VRAM. The local service reports Ollama 0.9.0. A six-case synthetic probe measured a cold first response of about 44 seconds and subsequent responses of about 0.8–2.5 seconds, around 24–25 generated tokens/second. These figures are one run, not a latency guarantee or an end-to-end application benchmark. The probe failed on Hinglish tomorrow, hold preview, and verified receipts. Keep those failures visible; do not use this raw model as an operational decision maker.

The integrated TypeScript build and automated regression suite pass. The recovered branch's HTTP `test:local-agent` passed on this Windows PC with `bmf-owner:v1`. The expanded application acceptance passed 10/10, including natural hold preview and HDTNP definition after deterministic routing fixes, Hinglish dates, ambiguity, receipt boundaries, completion evidence and outage fallback. The unchanged database fingerprint/write count and zero outbound attempts were checked. Application tests and the earlier standalone model probe have different prompts and scopes; do not claim the raw model became perfectly accurate.

No business bot, scheduler, WhatsApp sender, or production workflow was enabled. The local model server is separate from them. No new operating schedules should be inferred from old records.

The copied source contains 2,061 chat messages (latest 29 October 2026), feedback/log rows through 11 August 2026, and 1,914 unresolved older review entries. These are observed stored-data limits, not current operational truth. The preparation screen displays source warnings, and legacy unresolved review entries block finalization until handled. Current source files and human reconciliation are required before adopting the system operationally.

## Open or restart the preview

Open **http://127.0.0.1:8789** on this PC. Choose **Ask the bot** for questions or **Prepare sheet** for individual review decisions. Both screens identify the copy as a preview. Changes and downloaded PREVIEW files belong to the separate snapshot, never the original database.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-local-ai.ps1 -OpenBrowser
```

The launcher reuses the local model service/preview when healthy, or starts them as hidden background processes. It does not register a startup task or a send schedule. It verifies the expected local model and disabled send flags before reporting readiness.

For a fresh installation with project dependencies and local weights installed, create the copy once:

```powershell
npx ts-node scripts/start-local-ai.ts --source-db 'PATH-TO-EXISTING-business.db'
```

The launcher uses SQLite's consistent backup API with a read-only source connection. It refuses to overwrite an existing preview. Subsequent starts use `npm run ai:preview` or the PowerShell launcher. The snapshot lives under `.local-ai/shop-preview/`; it contains private business data and is excluded from Git and release archives. The snapshot is not automatically refreshed from the original database.

## Repeat exact branch recovery on another checkout

From this development checkout, after saving the original ZIP on Windows:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/recover-owner-agent.ps1 -Archive 'C:\Users\User\Downloads\bring-my-flowers-local-agent.zip'
git log -3 --oneline codex/local-owner-agent
```

The recovery script verifies the published archive hash, extracts only its known bundle entry, verifies its prerequisite, and imports `codex/local-owner-agent` without switching the current checkout. It refuses to overwrite an existing branch with a different commit. It does not run files from the archive.

Recovery and integration have already completed here. On another checkout, preserve existing work before switching or merging branches. Do not copy `.env`, sessions or private data into Git. Preserve the branch's source labels, validated plans and deterministic response formatting.

The original assisted-review workflow is now ported and tested with additive schema changes, explicit proposal decisions and immutable sheet versions. Assisted mode does not automatically renew subscriptions or send messages. The parent has a migration that changes `GU-*` booking dates; the snapshot launcher explicitly skips data migrations with `openDb(path, { dataMigrations: false })`. Direct production migration remains inappropriate until the original assumption is checked against actual same-day orders.

## Inspect readiness without changing business data

```powershell
npx ts-node scripts/local-ai-doctor.ts --db 'C:\bring_my_flowers\data\business.db'
```

The command opens the existing database with read-only and query-only flags. It never calls the application's migration function. It reads metadata from `http://127.0.0.1:11434`, checks local GGUF weights and their digest, and confirms whether the exact requested commit is an ancestor of the running checkout. It does not load `.env` or contact a cloud model.

Exit 0 means these diagnostics passed, exit 1 means requirements are missing, and exit 2 means invalid arguments. Even exit 0 does not certify operations: current source completeness, reconciliation and application evaluation are separate gates. The report always makes that distinction.

## Reproduce the local model check

With local Ollama already running:

```powershell
ollama create bmf-owner:v1 -f config/local-ai.Modelfile
npx ts-node scripts/local-ai-probe.ts
```

The first command creates a configured model from installed weights; it is not a training job. The second sends fictional test questions only to the fixed loopback endpoint and saves `.local-ai/model-probe.json`. Exit 1 means at least one case failed. This is a protocol probe with its own small prompt, not the owner agent's acceptance test. Run `npm run ai:evaluate` for the guarded application's ten cases and `npm run test:local-agent` for the inherited dashboard smoke test. Both use fictional data; they do not certify a current delivery sheet.

Keep inference serial and model keep-alive finite on this laptop. Do not replace the original business `.env` wholesale: it contains the deliberate stop-send settings and may contain credentials. Local-only behavior must be enforced by the imported adapter, not inferred from a label. The current daemon was started with loopback binding and local-only environment intent; old Ollama versions may not support newer cloud-disable flags, so verified local weights and endpoint restrictions remain necessary.

## Prepare examples for later training

Copy `config/local-ai-learning.example.json` into a private review manifest under `.local-ai/`. It is intentionally unapproved and will be rejected as-is. For each case, a reviewer must:

1. Remove identifying customer data from the question, history and expected plan.
2. Supply the actual shop date and `Asia/Kolkata` timezone used to interpret relative dates.
3. Verify the expected read-only intent against the application's runtime validator.
4. Keep paraphrases, corrections and related messages in the same `groupId`.
5. Record the reviewer and review time, then explicitly approve and attest deidentification.

```powershell
npx ts-node scripts/export-ai-examples.ts .local-ai/reviewed-examples.json .local-ai/dataset-v001
```

The output directory must be new and its parent must exist. The exporter validates the entire batch before writing. It produces `train.jsonl`, `validation.jsonl`, `test.jsonl` and a manifest with the input hash and split counts. It excludes reviewer identities and source references from model messages. It does not automatically anonymize text: that remains a human review responsibility.

Stable group hashing targets 80/10/10 across many groups. Small datasets can have empty splits. `readyForTraining` remains false until coverage, runtime-plan validation, privacy review and held-out evaluation are complete. Keep held-out examples out of prompt tuning and training. Training should be considered only after the validated application still exhibits repeatable language-understanding errors; missing records and inconsistent delivery confirmations need data/process fixes.

## Required before operational use

- Connect current Master, Pooja's final sheets and the stored WhatsApp evidence with source provenance.
- Resolve the legacy review backlog with dated source evidence; do not bulk dismiss it to remove the finalization block.
- Establish which records actually confirm completed delivery; raw feedback imports may contain planned or blank rows.
- Replay day-by-day using only information available by the cutoff and review every unexplained mismatch.
- Maintain passing regression and real-model acceptance tests as the code, model, handbook or business rules change.
- Validate a complete reviewed day with Pooja before considering automatic distribution.

See [LOCAL-AI-PLAN.md](LOCAL-AI-PLAN.md) for architecture, reconciliation design, acceptance gates and the later training lifecycle.
