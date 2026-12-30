# LocalDaybook

LocalDaybook turns a small business’s spreadsheets into tomorrow’s plan. An owner can see what goes out, where it goes and what needs a decision first. The planner reads files locally. It leaves the originals untouched.

## Run a workday without installing anything

[Download LocalDaybook for offline use](https://raw.githubusercontent.com/GoodFrogman7/localdaybook/main/examples/LocalDaybook-workspace.zip). Extract the ZIP and open **Daylist.html** in a recent desktop Chrome or Edge. The preview uses fictional examples and keeps edits in memory. Use the [encrypted workspace](docs/PRIVATE-WORKSPACES.md) for work you want to keep.

[Read the simulation results and pilot limits](docs/BUSINESS-READINESS.md). Check one workflow against an independent list with the owner. Keep the existing system in charge of orders, receipts and dispatch.

**Try the flower shop.** Open **Review G17**. The delivery sheet lists ₹1,200 to collect from a gift recipient. The payment log says the buyer has paid. Expand **View Payment log** and compare it with the instructions. In the fictional example, confirm the receipt and instructions, then **Update plan**. The original amount is still visible under **View source**.

**Try the print shop.** Choose **Businesses** then **Print shop**. Choose **Update records → Try the new proof list → Preview changes → Update records**. A new approval clears R16. R18 still needs a count. Enter 20 completed and the plan shows 30 left to make.

**Bring a different business.** Paste a table or choose XLSX, CSV or TSV files together. Confirm the job IDs, dates, time zone and workflow steps before opening the plan. Ask “What needs attention tomorrow?” or “Where are we going?” and open an answer to inspect its source. See the [planner tour, privacy limits and packaging guide](docs/OWNER-PLANNER.md).

**More tools** opens Business Studio and Daily Desk. In Business Studio choose **Discover my data** for additional import controls or **Build my own check** in the work queue to teach a custom check.

| Business | What the owner teaches | What the app checks |
| --- | --- | --- |
| Print shop | A short foil run needs an approved proof | Matching key, signoff, ordered and printed quantities |
| Equipment rental | Review missing condition logs before returns | Calendar days in the selected business time zone |
| Bakery | Prepare enough trays for each pickup | Actual and promised quantities, including unknown counts |
| Lesson studio | Find drum lessons with no assigned room | The course and a blank field, using your own column names |

Read [how to teach and test a workflow](docs/OWNER-WORKFLOWS.md) for the lesson studio example, repeat imports, limits and pilot checklist. This tool can run checks on records you supply. It cannot see a phone call, decide an unfamiliar policy on its own or verify whether someone completed the work.

## Try a gift order in one minute

A customer buys a gift. The shop's list and the driver's draft both say to collect ₹1,200 at the door. The delivery note says the buyer already paid. Would you ask the recipient for money?

1. [Download the offline example](https://raw.githubusercontent.com/GoodFrogman7/localdaybook/main/examples/LocalDaybook-review.zip), extract it and open `Compare-deliveries.html` in Chrome or Edge. No installation, account or shop files required.
2. Choose **Try a gift order**. Look for order **G17**. The checker flags the instructions even though both amounts match.
3. Choose **Compare corrected example**. In this fictional case the owner verified the receipt and corrected both lists to ₹0. The checker reads both revised spreadsheets and the payment warning clears. The instruction stays in the review list.

The example builds two fictional Excel files in your browser and uses the [same checks](src/business/sheetTables.ts) as the file picker. The rules flag some English, Hindi and Hinglish payment instructions. Review all **Written instructions**, including rows without a payment warning. Add the shop’s other instruction headings before comparing. Only the shop can confirm a payment or authorize delivery.

To rebuild the download from source, use Node 24, run `npm ci`, then `npm run demo:dispatch -- --review-example`. See the [comparison tests](tests/sheetComparison.test.ts) and [supervised trial guide](docs/SHADOW-CHECK.md).

## Other tasks a business can review

| Business | A question the owner can answer | What needs a decision |
| --- | --- | --- |
| Repair workshop | Which open tickets are due today? | Missing dates and ambiguous ticket IDs |
| Shop or stockroom | Which products have reached their reorder point? | Unclear counts and products on hold |
| Laundry or meal service | Which regular pickups or visits might be due? | Changes, pauses and proposed recurring visits |
| Florist | Which orders or amounts differ between two delivery sheets? | Gift recipients, changed times and collection instructions |

**Try it with fictional records.** Run `npm ci` with Node 24 and then `npm run demo:dispatch`. Open `release/Daylist/Daylist.html` and choose **More tools**. Choose **Try the learning demo** for a workshop, or **Try a laundry pickup** to review a weekly service. The offline pages run on the device. A business owner reviews the suggested tasks. The pages do not send messages, place orders or take payments.

The project began with a flower shop. Daylist is the local work desk. The optional florist integrations below remain separate from the offline tools. If you use the online payment adapter, see [payment verification and test limits](docs/PAYMENT-REVIEW.md).

## Workspaces and trials

**[Encrypted workspaces and local queues](docs/PRIVATE-WORKSPACES.md)** · Run `npm run demo:dispatch`, extract `release/Daylist-vault.zip` and double-click **Open private workspace.cmd** with Node 24 installed. No external API or model is needed. In **Discover my data**, bring in tables, answer the questions and approve a routine to create local tasks. Anyone unlocking a vault can see its workspaces. Give unrelated owners separate vaults and system accounts.

**[Private florist trial](docs/SHADOW-CHECK.md)** · Build with `npm run check:pilot`. On a prepared Windows computer open `Create review draft.cmd` to make a one-day draft from a fresh copy of the Master. Open `release/Daylist/Compare-deliveries.html` to compare two lists offline. Keep the shop in charge of delivery and payments.

**Test unfamiliar businesses.** After installing dependencies, run `npm run test:import` for field mappings, `npm run test:business` for changing operational lists, and `npm run test:notes -- --transfer` for difficult payment language. The last command reports misses and false alarms. [Commands, criteria and interpretation](docs/BUSINESS-READINESS.md).

**Test safely:** `npm run sandbox:pilot` runs all regression tests and a separate synthetic 10-day rehearsal with 950 fictional subscriber records. Append `-- --model` to also test an installed local model. [What the simulation measures and misses](docs/DAYLIST.md#synthetic-rehearsal). This is distinct from `npm run sandbox`, which reads a production database to make a copy.

**Start here: [Discovery & local learning](docs/LOCAL-DISCOVERY.md)** explores business tables, fits an on-device classifier from reviewed labels, and flags new matches for a person. Try the repair workshop. [Business Studio](docs/BUSINESS-STUDIO.md) also handles recurring service schedules and [Daily Desk](docs/DAYLIST.md) handles dispatch. Open `release/Daylist/Daylist.html` for offline tools or `Open Daylist.cmd` for local SQLite storage and optional Ollama. Developers with dependencies installed: `npm run daylist`.

Use **New workday → Import spreadsheet** to match a one-day Excel, CSV or TSV route. The launcher (Node 24 or 22.13+) also offers **Save to this PC**, separate workspaces and owner-approved review instructions. Saved workspaces use a passphrase-protected vault. Source files, legacy databases and downloads remain readable. See [the setup and limitations](docs/DAYLIST.md).

**Operations** connects Daylist to a read-only export from the separate owner console. Compare subscription balances, renewal checks and planned visits without connecting a messaging account. Start with the [handoff instructions](docs/DAYLIST.md#connect-the-owner-console). Do **not** run legacy network adapters for a local-only pilot.

## Current private preview

The `codex/business-local-ai` implementation preserves the three original commits through `2fb1b98` and adds source freshness, delivery evidence, assisted review, immutable final sheets and evaluation. Follow the [local AI runbook](docs/LOCAL-AI-RUNBOOK.md) for the running Windows preview, restart instructions and remaining data requirements. The [ordered development plan](docs/LOCAL-AI-PLAN.md) describes reconciliation, operational acceptance and later training.

On the configured PC, run `scripts/launch-local-ai.ps1 -OpenBrowser` or open **http://127.0.0.1:8789**. It uses a separate copy of the shop database. The original bot remains stopped. Questions return grounded local answers; changes enter a reviewed proposal. Older unresolved review items block finalization.

Use `npm run ai:evaluate` for real-model application acceptance and `npm run check:pilot` for local regressions, the fictional review-to-download test and Daylist package checks. The separate fictional console uses port 8791; never show the private preview during sales demos.

## Open Owner Studio

Use Node.js 24 from the project root.

```sh
npm ci
npm run studio
```

Open [the local studio](http://127.0.0.1:4317). Windows users can also open `Start Owner Studio.cmd` after installing dependencies. This entry point starts only the studio. It needs no API key, WhatsApp login or cloud account.

### Try a service business

1. Create a workspace named Cedar Workshop. Choose [the repair shop CSV](examples/repair-shop.csv), or select the built-in sample to try flower orders with dates relative to today.
2. Review the proposed fields. For the repair sample, choose USD, leave Done checked and open **Teach the assistant your next steps**. For Waiting, enter “Confirm parts are in stock before dispatch.” Confirm and save.
3. Ask **How much does West Café owe?** The two matching jobs have a combined balance of $598.75. Select **What’s next?** to see the earliest job and the owner’s instruction.
4. Supply the missing date for R-112. The desk marks it as owner-supplied. Reload and check that it persisted. Export the JSON to inspect the original cells, mappings, dates and rules.
5. Create a second business. It starts empty. Each business keeps the current file and one previous version for undo. A replacement uses a full snapshot, so add corrected dates to the original before importing a changed file.

### What the assistant knows

The desk uses column aliases, owner-defined workflow rules and a bounded question parser. It can prioritize jobs, locate missing data, look up a customer or job, and total recorded balances. It has no language model, arbitrary document reader, background outreach, or authority to send payments. Stage frequencies alone cannot establish workflow order. The owner defines what happens at each stage.

- Import UTF-8, comma-separated CSV with one header row and one row per job. Maximums are 2 MB, 5,000 rows, 60 columns and 2,000 characters per cell. Keep dates in YYYY-MM-DD, and use one currency and nonnegative decimal balances. Choose **Not provided** for uncertain fields.
- Work deadlines use the computer’s local calendar. A balance records what is still owed. The assistant does not infer revenue, profit or payment deadlines. Duplicate or missing mapped IDs are flagged and excluded from totals.
- Saved data lives in `~/.bring-my-flowers/studio-CODE.vault`. The main vault offers a verified copy from an older `studio.sqlite`. Set `BMF_STUDIO_DIR` to choose another folder and `BMF_STUDIO_PORT` to choose a port. Use the printed 127.0.0.1 address. Stop with Ctrl+C. Close the app before copying its database for backup. JSON is for inspection and portability, with no automatic restore.
- Use one vault per owner. The studio requires its own unlock. Lock it before leaving your desk. Anyone with the passphrase can open every workspace inside. Use fictional records for trials. The separate legacy bot and business dashboard use different storage.

## Try the local owner assistant

Install Node.js 22 or 24 LTS and open Ollama on the same computer. From the project folder, run these commands. [Ollama downloads](https://ollama.com/download)

```sh
npm ci
ollama pull llama3.2:3b
npm run demo:agent
```

Open **http://127.0.0.1:8791** and choose **Ask the bot**. The demo has fictional customers and deliveries. Try “How much does Mira Petal owe?”, “How many deliveries are due today?”, then “And tomorrow?”. Try “Preview: Hold Mira Petal” to inspect the proposed change. Closing the demo discards its records.

Run `npm run test:local-agent` for an end-to-end check of the model, database lookups and preview. Both commands use a model already downloaded to Ollama. They accept `OLLAMA_ENDPOINT` and `OLLAMA_MODEL` from the process environment.

## Deployment modes

One entry point (`src/index.ts`) runs in one of five modes:

| Mode | WhatsApp transport | Storage | Orders | Extras |
|------|--------------------|---------|--------|--------|
| `baileys` (default) | WhatsApp Web, QR login | Excel | Confirmed directly | — |
| `twilio` | Twilio API + webhook | Excel | Confirmed directly | — |
| `cloud` | WhatsApp Business Cloud API + webhook | Excel | Confirmed directly | Template messages outside the 24-hour service window |
| `enhanced` | Twilio API + webhook | Google Sheets | Razorpay payment link | Voice calls, Google Calendar, inventory alerts, EN/AR/HI/UR |
| `business` | Dashboard by default; WhatsApp optional | SQLite | Subscription operation | The real flower-subscription business: pasted/group updates, delivery sheets, payment runs — see [docs/BUSINESS.md](docs/BUSINESS.md) |

Select the mode with a CLI argument or the `BOT_MODE` environment variable:

```bash
npm start                  # baileys (default)
npm run start:twilio       # node dist/index.js twilio
npm run start:cloud        # node dist/index.js cloud
npm run start:enhanced     # node dist/index.js enhanced
```

## Quick start

For the shop’s existing installation, set `LLM_PROVIDER=ollama` in its `.env`, keep its current database path, and restart the console. For a new installation, copy the business configuration and supply a populated business database.

```bash
# 1. Install dependencies
npm ci

# 2. Configure the business console
#    Copy config/business.env.template to .env (dashboard mode needs no WhatsApp setup)
cp config/business.env.template .env

# 3. Set BUSINESS_DB in .env to the shop's populated SQLite database.
#    For an initial import into a new database, see docs/BUSINESS.md.
npm run build
npm run start:business
```

**How owner chat works.** The model receives the question, the last two questions in that browser tab for follow-ups, and the available lookup descriptions. The app validates its choices, reads the current local records and displays the results with their sources. Dates follow the shop’s time zone in India. Staff can check a draft in chat and move it to Overview to apply it.

The business template selects `LLM_PROVIDER=ollama` and a model on the same PC. Basic questions still work through database shortcuts when the model is unavailable. Set `LLM_PROVIDER=tools` to use only those shortcuts. The separate `BUSINESS_USE_OLLAMA` switch controls optional help interpreting incoming operational messages. [Owner console guide](docs/OWNER-CONSOLE.md)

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
npm run test:local-agent # exercise the owner agent via HTTP with a real local model
npm run add:sample       # seed sample Excel data
```

### Safe business sandbox

`npm run sandbox` copies production into `sandbox/business-sandbox.db` (read-only
source). Test updates, sheets, and Q&A without touching live data.

| Command | What it does |
|---------|----------------|
| `update …` | Stage a group message (use `\n` for line breaks) |
| `ask …` | Ask the owner assistant about the sandbox copy |
| `process` | Run the conservative parser |
| `sheet 2026-07-15` | Process + generate sheet |
| `dashboard` | Open the owner dashboard on port 8788 |
| `status` | Pending updates, review count |

The sandbox uses the same local-only owner Q&A configuration as the business console. Legacy hosted provider settings select local tools, even with API keys present. Use `LLM_PROVIDER=ollama` to enable on-device inference.

### Owner Console (Windows app for your uncle)

Sheets live on the **owner console** by default — personal DMs are **off**. In
dashboard mode, WhatsApp is optional and the nightly job only prepares the
sheet on disk. If the legacy Baileys transport is enabled, the `.xlsx` can also
post to the Updates group.

**You:** package a zip for delivery:

```powershell
npm run make:release
```

**Uncle:** unzip → `Setup.bat` → use the Desktop **Bring My Flowers** shortcut. No QR or group ID is needed in the recommended dashboard mode.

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
