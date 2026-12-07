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
| `npm test -- --run` | 517 tests passed in 37 files |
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

Private readiness, model-probe and acceptance reports live under `.local-ai/`, alongside the isolated preview database. They are excluded from Git and release ZIPs. No production database migration, operational send, cloud-model fallback or GitHub push was performed.
