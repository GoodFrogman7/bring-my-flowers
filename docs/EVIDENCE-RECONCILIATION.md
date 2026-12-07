# Validate WhatsApp capture evidence

This command validates a saved WhatsApp Web browser capture and produces a private review report. It does not open the business database, ingest messages, change delivery sheets, approve holds, record payments, or send messages.

From the project root:

```powershell
npm run evidence:whatsapp -- .local-ai/whatsapp-evidence/capture.json
npm run evidence:whatsapp -- .local-ai/whatsapp-evidence/capture.json .local-ai/evidence/review-001.json
```

The optional output can also be specified with `--output`. Without an output path, the command chooses a unique file under `.local-ai/evidence/`. Existing outputs are never overwritten, including the source capture. Keep captures and reports inside the ignored `.local-ai/` directory: reports retain private message text, sender labels, links, and original record IDs.

The command checks the source file size before parsing (maximum 64 MiB), validates schema/version and field limits, rejects duplicate record IDs, and hashes the original file bytes with SHA-256. Any malformed record fails the entire batch before output. Repeated text with distinct IDs is retained; it may represent a quote, resend, or separate message and requires review. The source file is never rewritten. Standard output contains the report path, source hash, and aggregate counts; raw evidence stays in the report.

## Dates and quotes remain evidence questions

Only exact dated headers of the form `[HH:mm, M/D/YYYY] Sender: ` supply a displayed wall-clock date. Invalid dates and conflicting dated headers remain unresolved. Headerless records are never dated from neighboring messages, body text, the capture time, or the business timezone. Displayed calendar dates are not effective delivery dates, and sender labels are not authenticated identities.

By default, all dated timestamps remain **unverified**. The archive's timezone description is preserved as source text and does not authorize a conversion. An observed UTC offset for one old message does not establish an IANA timezone or offsets on other dates.

Only if the browser's display timezone has been independently established, supply both the IANA timezone and its evidence reference:

```powershell
npm run evidence:whatsapp -- .local-ai/whatsapp-evidence/capture.json --display-timezone America/New_York --timezone-evidence "Reviewed browser timezone setting; evidence reference EXAMPLE"
```

Do not copy the example timezone as a default. Explicit timezone evidence permits a minute-precision UTC mapping only when there is exactly one valid mapping. Repeated daylight-saving minutes retain both candidates; nonexistent minutes get no timestamp. A resolved minute does not establish the original second-level send time.

Browser `displayedText` can mix the current message, quoted messages, sender labels, and UI clocks. This format does not structurally separate them. Every record therefore has `quoteBoundary: "unknown"` and `autoStagingEligible: false`, including records with resolved timestamps. Keyword signals are overlapping search hints across all displayed text, including possible quotes. They are neither exhaustive classifications nor approved instructions. They must not be counted as confirmed holds, collections, deliveries, or payments.

## Use the report for reconciliation

1. Preserve the original capture and its hash. Check unresolved headers and source coverage; represented dates do not prove complete history, and attachments have not been downloaded by this validator.
2. Review each relevant original message to separate its current body from quotes, verify the source author and effective delivery date, and establish whether it replaces an earlier instruction. Retain the original record ID as provenance.
3. Obtain the actual noon bot workbook and Pooja's final workbook for the same delivery date/version. Compare customer identity, delivery status, pack, quantity, route, collection requirement, and notes. Message mentions do not substitute for workbook rows.
4. Keep planned deliveries, staff-reported outcomes, recorded delivery statuses, and independently verified completion separate. A payment-before-handover instruction is not an unconditional hold or evidence of money received. Outstanding balances and collection requests are not payment receipts.
5. Resolve discrepancies through the existing review workflow with supporting sources. This report does not make any record eligible for automatic staging; a separate, reviewed ingestion path must establish message/quote boundaries, dates, identity, and instruction intent first.

Run `node node_modules/vitest/vitest.mjs run tests/whatsappEvidence.test.ts --maxWorkers=1` for synthetic validation, duplicate-ID, quote, date, and DST regressions. No private conversation content is included in those fixtures.

## Documents received by the linked bot

The business-mode Baileys path retains document metadata from the configured Updates group in `group_documents`. Incoming documents appear as unresolved items in the existing review queue and block sheet finalization until reviewed. The original filename, caption, message/reply IDs, sender, timestamp provenance and declared hash/size are retained. Retries with the same group and message ID reuse the first record. An unidentified notification is retained separately and labeled as such.

This is notification capture, not document import: media URLs, encryption keys and file bytes are not stored, captions do not enter action parsing, and filenames do not establish approval or delivery dates. Obtain the file, verify its contents and author/revision, and record the review outcome before resolving its item. Own posted documents retain provenance only to avoid a loop when the bot sends a sheet; a staff revision posted from that same account still requires a separate review. This does not backfill missed attachments or connect the isolated dashboard preview to WhatsApp.
