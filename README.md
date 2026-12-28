# Bring My Flowers

A TypeScript and SQLite workflow for flower subscriptions. Staff can paste an update into a dashboard or send it through WhatsApp. A parser stages changes, routes incomplete orders to review and builds the next delivery spreadsheet. The owner can query orders through read-only tools.

## Offline check

Use Node.js 24 and the committed lockfile. The smoke test creates an in-memory database, submits an order with missing details and checks two things. The order count must stay unchanged and a review item must appear. It needs no business records, WhatsApp login or language model.

```sh
npm ci
npm run test:sandbox
npm run build
npm test
```

Follow an update through the [group assistant](src/business/groupAssistant.ts), [parser](src/business/groupUpdates.ts) and [spreadsheet exporter](src/business/delSheet.ts). The [scheduler tests](tests/groupUpdates.test.ts) check where the generated file is sent.

## Deployment modes

One entry point (`src/index.ts`) runs in one of five modes:

| Mode | WhatsApp transport | Storage | Orders | Extras |
|------|--------------------|---------|--------|--------|
| `baileys` (default) | WhatsApp Web, QR login | Excel | Confirmed directly | — |
| `twilio` | Twilio API + webhook | Excel | Confirmed directly | — |
| `cloud` | WhatsApp Business Cloud API + webhook | Excel | Confirmed directly | Template messages outside the 24-hour service window |
| `enhanced` | Twilio API + webhook | Google Sheets | Razorpay payment link | Voice calls, Google Calendar, inventory alerts, EN/AR/HI/UR |
| `business` | Dashboard by default; WhatsApp optional | SQLite | Subscription operation | Subscription workflow with pasted/group updates, delivery sheets, payment runs — see [docs/BUSINESS.md](docs/BUSINESS.md) |

Select the mode with a CLI argument or the `BOT_MODE` environment variable:

```bash
npm start                  # baileys (default)
npm run start:twilio       # node dist/index.js twilio
npm run start:cloud        # node dist/index.js cloud
npm run start:enhanced     # node dist/index.js enhanced
```

## Quick start

To run the subscription dashboard locally, use business mode.

```bash
# 1. Install dependencies
npm ci

# 2. Configure the business console
#    Copy config/business.env.template to .env (dashboard mode needs no WhatsApp setup)
cp config/business.env.template .env

# 3. Build and run
npm run build
npm run start:business
```

Business mode does not require Ollama: deterministic rules handle operational
updates and the owner console uses read-only database tools. Set
`BUSINESS_USE_OLLAMA=1` only if you explicitly want a local language-model
fallback for unusual messages. The older generic customer-bot modes still use
Ollama and are documented in [docs/SETUP.md](docs/SETUP.md).

### Recommended simple path

Business mode now defaults to `BUSINESS_TRANSPORT=dashboard`. The owner opens the
local console, pastes the exact staff update, clicks **Apply this update**, and
downloads tomorrow's Excel sheet. The same conservative parser and Review queue
are used; WhatsApp is an optional legacy intake/notification adapter, not a
startup requirement. Set `BUSINESS_TRANSPORT=baileys` only if the team still
wants the bot watching the existing Updates group.

For Twilio, Cloud API, and enhanced mode setup (webhooks, Google Cloud, Razorpay), see **[docs/SETUP.md](docs/SETUP.md)**.

## What it handles

- **Orders** — "5 roses and 3 lilies for tomorrow" starts a conversation that collects each flower, its quantity, and the date across messages, fuzzy-matches against inventory, checks stock per line, and asks for confirmation with an itemized summary. In enhanced mode the customer gets a Razorpay payment link (24h expiry; unpaid orders are cancelled and stock returned per item).
- **Subscriptions** — "10 roses every Monday" (or a multi-flower bouquet) creates a recurring order. Each morning the bot materializes due subscriptions into real orders (with a fresh payment link per cycle in enhanced mode), skipping and alerting owners when any line is short on stock. Customers can pause, resume, or cancel by message.
- **Cancellations** — "No delivery today" cancels the customer's upcoming order, returns stock, and notifies the delivery person.
- **Reschedules** — "Deliver on Monday instead" moves the upcoming order.
- **Inquiries** — "Do you have lilies?" answered from live inventory.
- **Status notifications** — customers are told when their order goes out for delivery and when it arrives, plus a morning reminder on delivery day, in their own language.
- **Daily summary** — revenue, costs, profit, and stock report sent to owners at the configured time.

## Owner command channel

Messages from `OWNER_NUMBERS` never enter the customer flow — they get a deterministic command channel instead (text `help` for the full list):

```
today · orders tomorrow · order ORD-…       order lookups
out ORD-… · deliver ORD-… · cancel ORD-…    status changes (customer notified)
stock · stock add Roses 50 · stock set …     inventory
recurring · recurring pause|resume|cancel    subscriptions
recurring run · summary                      run schedulers now
```

## Project structure

```
src/
├── index.ts                 # Single entry point (mode selection + wiring)
├── server.ts                # Webhook server (voice/payment routes optional)
├── bot/                     # Transports: Baileys, Twilio (MessageSender contract)
├── llm/ollama.ts            # Classification, extraction, response generation
├── conversation/            # Multi-turn order session state
├── handlers/                # Message routing, owner commands, fulfillment strategies
├── scheduler/               # Recurring-order materialization + delivery reminders
├── data/                    # DataStore contract: ExcelManager, GoogleSheetsManager
├── payment/                 # Razorpay client (links, webhook signatures)
├── notifications/           # Delivery-person and customer notifications
├── summary/                 # Daily summary scheduler
├── inventory/               # Low-stock monitor (enhanced)
├── voice/                   # Whisper transcription (enhanced)
├── calendar/                # Google Calendar events (enhanced)
├── i18n/                    # Language detection + translated templates
└── utils/                   # Config, logging, fuzzy match, Twilio signatures
```

## Configuration

Defaults live in `config/settings.json`; `.env` overrides them and holds credentials. See [.env.example](.env.example) for every variable and which mode needs it.

## Development

```bash
npm run dev              # ts-node, baileys mode (dev:twilio / dev:enhanced for others)
npm run build            # compile to dist/
npm test                 # Vitest suite (LLM mocked — no Ollama needed)
npm run sandbox          # interactive business-mode test, isolated from production
npm run test:sandbox     # automated sandbox safety smoke test
npm run test:ollama      # live Ollama smoke test
npm run add:sample       # seed sample Excel data
```

### Interactive sandbox

`npm run sandbox` requires a source database and copies it to `sandbox/business-sandbox.db`. The source is read-only. The copy still contains the original records. For a data-free check use `npm run test:sandbox`.

| Command | What it does |
|---------|----------------|
| `update …` | Stage a group message (use `\n` for line breaks) |
| `ask …` | Same as `Bot, …` in WhatsApp |
| `process` | Run the conservative parser |
| `sheet 2026-07-15` | Process + generate sheet |
| `dashboard` | Open the owner dashboard on port 8788 |
| `status` | Pending updates, review count |

Optional cloud providers receive customer data. Enable one only for data you have permission to share.

```env
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...
# or LLM_PROVIDER=openai + OPENAI_API_KEY=sk-...
```

Without an API key, the bot still uses **local read-only tools** (who owes the
most, how much a customer owes, today's delivery totals) before falling back to
Ollama.

### Windows owner console

Sheets live on the **owner console** by default — personal DMs are **off**. In
dashboard mode, WhatsApp is optional and the nightly job only prepares the
sheet on disk. If the legacy Baileys transport is enabled, the `.xlsx` can also
post to the Updates group.

Build the distribution archive.

```powershell
npm run make:release
```

Extract the archive, run `Setup.bat` and open the **Bring My Flowers** desktop shortcut. No QR or group ID is needed in the recommended dashboard mode.

- Dashboard: **http://localhost:8787** (Overview is the daily home)
- Full handoff: [docs/OWNER-CONSOLE.md](docs/OWNER-CONSOLE.md)
- `OWNER_SHEET_DM=1` only if you intentionally want nightly WhatsApp DMs to owner numbers
- `GROUP_SHEET_SEND=0` stops nightly group sheet upload. All group posting (sheets, summaries, replies) is paused in code for now (`GROUP_POSTING_PAUSED`) until sheets reach about a 95% match.
- Set `DASHBOARD_PORT=0` to disable the dashboard

More docs: [docs/SETUP.md](docs/SETUP.md) · [docs/TESTING.md](docs/TESTING.md) · [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) · [docs/OWNER-CONSOLE.md](docs/OWNER-CONSOLE.md)

## Known limitations

- Enhanced mode reserves stock when the payment link is created; the link's 24h expiry webhook returns it.
- Google Sheets mode does not track per-delivery-person assignments (delivery methods are no-ops).

## License

MIT
