# Owner Console — Client Handoff

Bring My Flowers on a Windows PC: an always-on local owner console for the
flower operation. The recommended mode does not depend on WhatsApp.
**Personal WhatsApp sheet DMs are OFF by default.** Sheets live on the dashboard;
the legacy WhatsApp group is optional.
The owner assistant uses Ollama on the shop PC for natural-language lookups. Database shortcuts remain available while Ollama is offline.

## What you (the deliverer) do

```powershell
cd C:\bring_my_flowers
npm run make:release
```

Copy `release\BringMyFlowers-Console-YYYYMMDD.zip` to USB / Drive.

For local AI, install Ollama on the shop PC, download the model once with `ollama pull llama3.2:3b`, and start the Ollama app. The default business template sets `LLM_PROVIDER=ollama`. For an existing installation, set that value in its current `.env` and restart the console. The assistant reads the same business database as Overview. [Ollama downloads](https://ollama.com/download)

## What the owner does (once)

1. Install **Node.js 22 or 24 LTS** from https://nodejs.org/
2. Unzip the folder anywhere (Desktop is fine — path no longer must be `C:\bring_my_flowers`)
3. Double-click **`Setup.bat`**
4. Leave `BUSINESS_TRANSPORT=dashboard` in `.env` for the local console. Keep the shop’s existing `BUSINESS_DB` setting when upgrading.
5. Double-click **Bring My Flowers** on the Desktop

Daily use: Desktop shortcut only. No terminal required.

## Day-to-day

| Need | Where |
|------|--------|
| Tomorrow's sheet | Home → Download, or Deliveries tab |
| Who owes money | Money → Pending payments |
| Unclear updates | Review tab (shows why + what to do) |
| Staff update | Overview → paste exact message → **Apply this update** |
| Ask about a customer, a day’s deliveries, the shopping list, or shop policy | Ask the bot → read the answer and its source |
| Try a staff instruction | In Ask the bot, type `Preview: ` followed by the exact instruction. Review the proposed effect and open the draft on Overview to apply it. |
| WhatsApp status | Optional; it does not block dashboard mode |

The owner does not need to open a terminal after setup. The simple daily loop is:

1. Paste a staff update into Overview and click **Apply this update**. This run processes saved updates, renews eligible subscriptions and prepares the next sheet.
2. Check **Review** only if the app says something was unclear.
3. Click **Download tomorrow's sheet**.

The nightly job is a backup: it renews eligible subscriptions, flags dormant
ones, and prepares the next sheet even if WhatsApp is off or broken.

### Local assistant

“Who owes us the most?” reads the current ledger. “How many deliveries are due today?” followed by “And tomorrow?” runs two date-specific lookups. The model chooses the lookup and the app calculates its answer. The last two questions are available for follow-ups in the same browser tab. Reload the page to clear the chat.

To change a shop policy, edit the relevant section in `config/shop-handbook.md`, keep its heading, and ask the question again. Customer balances and delivery dates come directly from the database.

The answer’s mode shows whether Ollama or database shortcuts handled the question. If the console falls back to shortcuts, open Ollama and check `ollama list` for the model named in `OLLAMA_MODEL`. The next question retries the model. To test on fictional records, run `npm run test:local-agent` in the project folder.

### Optional WhatsApp mode

| Event | What happens |
|-------|----------------|
| Nightly job (21:30 IST) | Applies staged updates and writes the next sheet; group posting happens only in legacy Baileys mode |
| Staff says `Bot, …` / `Flower Bot,` / `BMF,` | Bot answers in the group |
| Staff says `Bot, send sheet` | On-demand sheet (applies pending updates first) |
| Personal DMs of the sheet | **Off** (`OWNER_SHEET_DM=0`) |

To keep the existing group, set `BUSINESS_TRANSPORT=baileys` and
`UPDATES_GROUP_JID=<group JID>`, then scan the QR on `/link`. Dashboard paste/apply
still works as a fallback. `OWNER_SHEET_DM=1` re-enables personal sheet DMs (not
recommended). `GROUP_SHEET_SEND=0` stops nightly group uploads.

All posting to WhatsApp groups (sheets, summaries and replies to "Bot, …") is currently **paused** (`GROUP_POSTING_PAUSED` in `src/bot/groupSilence.ts`) until generated sheets match the team's sheets on about 95% of rows. Group messages are still read and stored. While paused, nothing is posted regardless of `GROUP_SHEET_SEND` or `GROUP_NIGHTLY_SUMMARY`.

## Switch business phone later (only if using legacy WhatsApp mode)

1. `Stop-ScheduledTask -TaskName BringMyFlowersBot`
2. On the old phone: Linked Devices → log out this device
3. Start again → scan QR on `/link` or Settings with the new phone
4. Confirm `UPDATES_GROUP_JID` still matches Updates

## Support card (when the owner calls you)

| Banner / symptom | Meaning | Fix |
|------------------|---------|-----|
| WhatsApp not linked | Legacy Baileys mode is selected | Switch to `BUSINESS_TRANSPORT=dashboard`, or open `/link` and scan QR |
| WhatsApp offline | Legacy group adapter is down | Use Overview → paste update; the dashboard still works |
| UPDATES_GROUP_JID missing | Legacy Baileys mode is selected | Add the group JID, or use dashboard mode |
| Port busy | Second copy running | Close other Bring My Flowers / Node processes |
| Sheet download failed | Excel file open / disk | Close the open sheet, retry |

Logs: `logs\launcher.log`, `logs\app.log`

## Files the owner interacts with

| File | Purpose |
|------|---------|
| `Setup.bat` | One-time install |
| `Launch-BMF.bat` / Desktop shortcut | Daily app |
| `.env` | Transport, database and owner assistant settings |
| `docs/OWNER-CONSOLE.md` | This guide |
