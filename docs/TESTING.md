# Testing Guide

## Automated tests (Vitest)

```bash
npm test             # run once
npm run test:watch   # watch mode
```

The suite lives in `tests/` and mocks the LLM (`OllamaClient`), storage, and messaging — no Ollama, Twilio, or network access is needed. Coverage:

- `orderSession` — quantity parsing ("10", "a dozen"), session TTL expiry
- `orderItems` — line-item encoding ("5 Roses, 3 Lilies") round-trip and legacy-row fallback
- `fuzzyMatch` — typos ("rozes"), plurals ("lilies" → "Lily"), thresholds
- `messageHandler` — intent routing, the full multi-turn order flow (missing slots, low stock, no match, confirmation YES/NO, abort), rate limiting, error recovery
- `recurringFlow` — subscription creation conversation, day collection, pause/resume/cancel management, owner-vs-customer routing
- `recurrence` — cadence parsing ("every Monday", "monthly on the 5th") and next-date math
- `dailyOps` — recurring-order materialization (due/overdue/paused, stock shortage alerts, failure retry) and delivery reminders
- `ownerCommands` — every owner command, phone normalization across transports, failure safety
- `excelManager` — real .xlsx round-trip in a temp dir, including legacy-workbook upgrade
- `ollama` — JSON response parsing and the regex fallback classifier when the LLM is unreachable
- `twilioSignature` — webhook signature acceptance/rejection
- `paymentWebhook` — Razorpay signature verification, paid/expired/cancelled event handling and stock return

## Live Ollama smoke test

For owner chat, start Ollama, download `llama3.2:3b` and run `npm run test:local-agent`. The test opens the actual dashboard on an ephemeral loopback port with fictional records. It checks the dated delivery counts, a follow-up, an individual balance and a read-only hold preview. It requires source labels and model-backed answers. An offline service or a missing model makes this command exit with an error even when the database shortcuts can answer.

Use `npm run demo:agent` for the interactive version. In **Ask the bot**, try “What is our replacement policy?” and “Preview: Hold Mira Petal”. The latter lets you take the original text to Overview for review.

```bash
npm run test:ollama
```

Verifies the real Ollama endpoint responds and classifies a few sample messages.

## Manual end-to-end testing

Seed sample data first (Excel modes): `npm run add:sample`

Send these from a phone connected to your bot (sandbox-joined for Twilio modes):

| Send | Expect |
|------|--------|
| `I want 5 roses for tomorrow` | Order summary + confirmation prompt (or payment link in enhanced mode) |
| `5 roses and 3 lilies for tomorrow` | Itemized summary with per-line prices and a total |
| `I want roses` → `5` → `tomorrow` | Same, collected across messages |
| `nevermind` (mid-order) | Order draft cleared |
| `10 roses every Monday` → `yes` | Subscription created with first-delivery date |
| `pause my subscription` / `cancel my subscription` | Subscription paused/cancelled |
| `No delivery today` | Upcoming order cancelled, stock returned |
| `Deliver on Monday instead` | Order rescheduled |
| `Do you have lilies?` | Answer from live inventory |

From an **owner number**, text `help`, then try `today`, `stock`, `out ORD-…`, `deliver ORD-…`, and `recurring run` — customers should receive the matching status notifications.

Watch `logs/app.log` while testing — every classification and action is logged with its confidence.

### Enhanced-mode extras

- **Payment**: place an order, pay the Razorpay test link, confirm the order flips to CONFIRMED in the sheet and a calendar event appears. Let a link sit 24h (or cancel it) and confirm stock returns.
- **Voice**: call the Twilio number, speak an order after the beep, expect a WhatsApp follow-up.
- **Languages**: send `أريد 5 وردة` (AR) or `मुझे 5 गुलाब चाहिए` (HI) — replies use the detected language's templates.
- **Webhook security**: `curl -X POST https://<ngrok>/webhook/whatsapp -d "From=+911&Body=hi"` must return **403** (no Twilio signature).
