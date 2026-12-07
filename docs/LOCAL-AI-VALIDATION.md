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
| `npm test -- --run` | 496 tests passed in 37 files |
| Inherited `npm run test:local-agent` with `OLLAMA_MODEL=bmf-owner:v1` | Passed real-model dashboard lookups, follow-up, balance, preview, and no-write checks |
| `npm run ai:evaluate` | 9/9 passed with the actual local model |
| Acceptance database invariants | Query-only connection, identical before/after fingerprint and write count |
| Acceptance outbound attempts | Zero |
| Local preview | Loopback port 8789; copied database; assisted review enabled |
| Original workflow state | Assisted review still disabled; original BringMyFlowersBot scheduled task remains Disabled |
| Snapshot migration option | Additive schema applied; historical GU booking dates/user version preserved when data migrations disabled |
| Recovery/launcher | Original archive imported; existing local services verified by launcher |
| Example export CLI | Unapproved template rejected without output; approved synthetic fixture exported to a new private directory |

The nine application cases cover English delivery count, Hinglish tomorrow, a past dated sheet, explicit hold preview, natural hold preview, ambiguous customer names, unverified receipts, completed-versus-planned evidence and unavailable-model fallback. A real-model failure on the natural hold command was fixed with a deterministic read-only preview path and covered by regressions.

The earlier standalone model protocol probe passed 3/6 under its different prompt/schema. It remains a recorded failure. The application's guards and deterministic business queries are part of the system being validated; these results do not mean the underlying model is perfectly accurate. Synthetic checks do not measure agreement with Pooja's current sheet.

## Runtime and data limits

Local Ollama reports version 0.9.0. `bmf-owner:v1` is a configured alias of installed Llama 3.2 3B Q4_K_M weights, not a model trained on shop records. Its inspected model digest was `9f7bb311b4a8a7a34a8414bbbd0493071e5d4f8d494aa633e683ce59733ffdda`. The machine has 16 GB RAM and a GTX 1650 with 4 GB VRAM.

The raw probe measured about 44 seconds for its cold first request and 0.8–2.5 seconds warm. The final application acceptance observed model-backed cases around 1.2–6.4 seconds and deterministic guards in milliseconds. These are small single-run observations, not a performance service level.

The copied business source contains 2,061 stored messages, latest `2026-10-29T17:19:53Z`, and 4,553 imported feedback/log rows through `2026-08-11`. There are 1,914 unresolved legacy review entries. Imported feedback rows are not automatically verified delivery completions. Current-source collection and backlog reconciliation remain necessary. A finalization guard prevents ignoring legacy unresolved instructions.

Private readiness, model-probe and acceptance reports live under `.local-ai/`, alongside the isolated preview database. They are excluded from Git and release ZIPs. No production database migration, operational send, cloud-model fallback or GitHub push was performed.
