# LocalDaybook work planner

## What an owner can do

Bring an order list and an optional payment or approval register. Confirm how the shop works, see tomorrow’s jobs and open the original evidence behind a hold. The planner can flag disagreements in these records. The person running the shop decides what actually happened.

### A short rehearsal

1. Open **Daylist.html** and choose **Flower shop**. The fictional delivery list includes a ₹1,200 collection on G17. The assistant puts it on hold. The other three jobs are open.
2. Choose **Review G17**. Expand **View source** and **View Payment log**. The recipient is getting a gift. The log identifies the gift buyer and a UPI entry from a second shop phone. These are synthetic records. In real use the owner must check their own receipt.
3. For the rehearsal, confirm the receipt and instructions and choose **Update plan**. Ask “Where are we going tomorrow?” Open G17 again. The owner’s no-collection decision sits alongside the original amount. **Undo owner decisions** restores the hold.
4. Open **Businesses → Print shop**. R14 has 30 labels left. R16 needs proof P3. R18 has no printed count. Select **Update records → Try the new proof list → Preview changes → Update records**. R16 opens. Review R18 and enter 20. Ask “What’s left to make?” The planner reports 30 remaining on R18.
5. Choose **Businesses → Paste a table** for a new business. Include a header row, unique IDs and a due date. A single button opens the owner review for column matches, the time zone and the order of the shop’s steps. Review the entire match before saving. Choose the date order for slash dates. Each additional list needs a matching key and one evidence field.

The workflow shows the steps found in the list in the order the owner approved. Its counts use the imported stages. The daily tabs reflect the owner’s decisions, including completions. A task marked done locally does not rewrite a stage in the spreadsheet. A hold prevents a job from appearing among open jobs. The software does not control what a driver or payment provider does.

### Working with a new list

Use **Update records** for a complete, fresh version of one existing list. Keep the column names. Compare changes and confirm any IDs leaving the list before applying it. The planner resets decisions on changed work rows and on jobs whose supporting evidence changed. Removing supporting rows conservatively clears all decisions tied to that list. Unfamiliar stages start on hold. Use the pencil beside **Workflow** to review them. Use a new business for a different operation.

The main import accepts up to 12 files, at most 4 MB per file, with up to 12 tables. CSV and TSV parsing allows 2,000 rows per file including headings. The table validator additionally limits the combined import to 10,000 data rows and 150,000 cells. Use a rectangular export with plain values, short headings and one row per job. A repeated ID, an unmatched proof or a missing quantity may require a better source export. A status column helps identify closed work. Customer names alone cannot establish identity. Use **More tools** for custom checks, recurring work, column selection and older imports.

### What stays on the device

| Mode | Storage | Language processing |
| --- | --- | --- |
| Standalone HTML or Demo.html | In the tab until it is closed or reloaded | Local matching and question rules. No language model or cloud endpoint. |
| Open LocalDaybook.cmd in the Windows kit or Open private workspace.cmd in the Node kit | Confirmed changes saved in a passphrase-protected vault. Examples remain temporary. | Same rules. No model service starts. |
| Optional local AI.cmd in the Windows kit or Open Daylist.cmd in the Node kit | Same vault, protected by the same access checks | The planner can offer to interpret an unrecognized question using a supported model already installed in Ollama. The model receives only the question, which may itself contain identifying text. Other advanced tools can also pass selected notes and headings to this local model. |

**On this device** or **Private vault** shows the current mode. LocalDaybook does not download weights. When available, the launcher prefers llama3.2:3b. It starts a separate loopback Ollama service with cloud features disabled, rejects redirects and checks the selected model for remote configuration before each model request. In the planner, the model suggests a category from an allowed list. The program determines the day, matches rows and calculates amounts. Other model outputs are discarded. A failed or unavailable model has no cloud fallback. See [Ollama’s local mode](https://docs.ollama.com/faq) and [the loopback adapter](../src/llm/localOllama.ts).

The standalone page bundles its scripts, styles and icons. Its [content security policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src) blocks script connections. The vault version accepts browser requests on its own loopback origin and requires a session token for business data. The [vault implementation](../src/local/vault.ts) keeps the working SQLite database in memory, derives a key with scrypt and encrypts the saved copy with AES-256-GCM. The vault locks after 30 minutes of inactivity. Back up the encrypted file privately with the service closed. Losing the passphrase can mean losing access.

Use a separate vault and computer account per owner. Anyone who unlocks a vault can see all its businesses. Original sheets, readable legacy databases and downloaded exports remain outside the vault. Browser extensions, system backups, screen capture and a compromised computer are outside this protection. The online integrations elsewhere in this repository are separate. Do not present these tests as a third-party security audit.

## Why the screen changed

The earlier start page offered several import paths, industry examples and setup tools together. The planner now starts with one task. The next screen shows a proposed workflow, the day’s work and one decision to take first. Previously saved custom routines remain under **More tools**.

| Reference | Design choice |
| --- | --- |
| [Airtable CSV import](https://support.airtable.com/articles/3067164948-CSV-import-extension) | Preview the mapped records before saving. Explain which columns are outside the checks. |
| [Jobber’s list schedule](https://help.getjobber.com/en/articles/schedule-in-the-jobber-app/) | Put times, job names and destinations together in a scannable day list. |
| [Shopify’s fulfillment filters](https://help.shopify.com/en/manual/fulfillment/managing-orders/viewing-orders/filtering-orders) | Keep held items clearly separate from open jobs and make the reason easy to inspect. |

## Reproduce the checks

Run these commands from a clean checkout with Node 24.

~~~text
npm ci
npm run check:pilot
npm run test:vault
npm run test:business
~~~

The planner tests include 10,000 generated work rows and a separate 3,000-row exercise spanning four schema variants with conflicting receipts and other exceptions. The existing business and vault stress tests cover underlying tools. None of these runs establish an accuracy rate for a real shop. With preinstalled local weights, run the optional smoke check using `node scripts/check-planner-model.mjs`. It creates a disposable vault and sends two synthetic questions to the local interpreter.

Run `npm run demo:dispatch -- --review-example` to rebuild the public preview archives. The Windows kit additionally requires the official Windows x64 Node v24.16.0 binary and the matching [Node license](https://github.com/nodejs/node/blob/v24.16.0/LICENSE). Run `node scripts/package-windows.mjs PATH_TO_NODE_LICENSE`. The packager verifies both inputs and writes `release/LocalDaybook-Windows.zip` from an explicit allowlist. Extract it, then run `node scripts/check-daylist.mjs --portable "PATH_TO_EXTRACTED_FOLDER"` to check the packaged service with disposable data. The executable kit is a local build. No customer files belong in a release.

## What to validate next

Ask an independent shop to supply a de-identified copy of one complete day and an independently prepared answer sheet. Compare every expected job, destination, collection, hold and cancellation. Count missing jobs, extra jobs, incorrect amounts, missed holds and false alarms separately. Observe whether the owner can resolve a hold without coaching and time the task. Repeat with an updated list. Keep the existing dispatch and payment systems in charge during the pilot. A simulated success cannot establish independent adoption, revenue or readiness for unattended operation.
