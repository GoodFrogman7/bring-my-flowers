# Private workspaces and approved routines

## When to use each tool

| Goal | Start here | What persists |
| --- | --- | --- |
| Compare delivery sheets or try the demo | Extract `release/Offline-pilot.zip`. Open one of the HTML files | In memory until the page closes. Explicit downloads remain on disk |
| Use the work queue, local classifier and Daily Desk | Extract `release/Daylist-vault.zip`. Open **Open private workspace.cmd** on Windows with Node 24 | One encrypted file per vault under `~/.daylist` |
| Add optional local language help | Use **Open Daylist.cmd** from the same folder | The same Daylist vault. Local Ollama must already be installed for model help |
| Check a CSV order book in Owner Studio | In a prepared checkout run `npm run studio` and open the printed local address | A separate vault under `~/.bring-my-flowers` or the configured studio directory |

Run `npm run demo:dispatch` to build the packages. On other platforms run `node daylist.cjs --tools-only` from the extracted vault package. A browser-only session cannot save to a vault. Check for the **Lock vault** button before relying on persistence.

## First run

1. Choose a short lowercase vault code without customer or company details. It appears in the filename. The default code is `main`. The passphrase should be long and unique. At least 12 characters are required. Keep it in your password manager. There is no reset or recovery service.
2. Give unrelated owners different codes, passphrases and private system accounts. Every workspace in a vault is visible to its unlocked operator. Use separate trusted computers where appropriate. Anyone controlling an unlocked device could read the visible data.
3. Try the learning demo first. Then choose **Discover my data**, select the fields you need and check the preview. Inspect the business map and the questions under **What I still need**. Tables, statistics and observed transitions do not establish the owner's policies.
4. Check a save by locking and reopening. Save unfinished edits first. **Lock vault → Lock and clear** clears the current page. Closing a tab requests a lock. The server expires its session after 30 minutes of inactivity. Stop the launcher with Ctrl+C when finished.

### Example with fictional stock

Paste this into **Discover my data → Paste a table**.

```csv
SKU,Stock,Reorder Point,Status
P01,4,5,Active
P02,2,2,Hold
P03,,7,Active
P04,30,1,Active
P05,0,1,Active
```

Select the columns, confirm them, then open **Work queue**. Choose **Review low stock** for the **Active** stage. Select SKU, Stock and Reorder Point and enter a queue name such as Supply desk. Preview and confirm two tasks, P01 and P05. P03 needs a quantity. P02 and P04 are outside the rule. Approve only after checking example rows.

### What runs automatically

Approved routines produce a current local task list when the workspace is opened or rows are added. Reopen the queue to refresh the date. There is no background process operating on the business after the launcher closes. The source is an imported snapshot. New calls, messages or changes in another system require a fresh source.

| Routine | Condition after matching the approved stage | Result |
| --- | --- | --- |
| Due work | Date on or before today in the approved time zone | List items for review |
| Stock | Quantity at or below the item's reorder point | Put a stock check in the local queue |
| Balance | Positive outstanding value | Request reconciliation in the local queue |
| Status | Exact owner-selected field value | Group eligible rows under a chosen local team name |
| Build my own check | Up to six conditions and an optional second list | Flag matching records, hold missing evidence and ask for missing quantities or dates |

Dates should use YYYY-MM-DD or day/month/year with a four-digit year. Confirm the time zone. Supply nonnegative numbers in common units, up to four decimal places, without currency signs or grouping commas. Unknown quantities remain unknown. Use one current row per stable ID. IDs differing only in case or width are treated conservatively as collisions. An imported blank or conflicting field can require manual investigation. A stock or custom check can run without a stage if there is no recognized status column. Map every other routine to a confirmed stage. New routines start with the device time zone. Check it before approval. Earlier saved rules retain Asia/Kolkata.

Use **Add records** for new rows in the same order. For complete replacements use **Refresh a list** and review changes, removals and task counts. One previous table remains inside the vault for undo until the next import, confirmed owner entry or training on that table. A table currently used for training is protected from replacement. Read the [workflow guide](OWNER-WORKFLOWS.md) before updating records. Large files are limited to 12 tables, 10,000 rows and 150,000 cells in total, plus import and serialized-size limits. Up to 12 current routines, 250 including retired ones and 10,000 activity entries fit per discovery workspace.

**Mark done** updates the local checklist only. **Reopen** reverses the completion. **Pause** suspends a routine. **Retire and remap** preserves its earlier activity while allowing a replacement. Model resets preserve this history. The activity log records the local action, routine, time and source row when applicable. It is editable by an authorized operator with access to the file and passphrase. It is unsuitable as an independent financial audit.

These actions cannot charge customers, create purchases, verify fulfillment, modify the source, send messages, dispatch staff or access an external system. Check the shop's current orders, exceptions, prices and delivery list with the owner. Follow the [private comparison procedure](SHADOW-CHECK.md).

## Move or recover a workspace

- Before migration, close all old launchers. Back up the old database in protected storage. Open `main` and select **Create encrypted copy**. The importer reads older `workspaces.db` or `studio.sqlite` tables into a new in-memory database and verifies the copied rows. It refuses unexpected tables and pending sidecar files. Let the original application close cleanly if a journal is present. Never discard a journal to force a migration.
- The original remains unencrypted and separate. Check records, versions, undo data and counts by reopening the new vault. Restrict access to all plaintext originals, backups, spreadsheets and downloads. Decide what to retain with the owner. Changes made later in an old application do not sync.
- For backup, close all launchers and copy just `daylist-CODE.vault` or `studio-CODE.vault` to private storage. Keep the filename, code and passphrase. Test a restore in the equivalent folder on a separate account. Do not overwrite a newer vault. A wrong passphrase, damaged file or different code will prevent opening.
- An interrupted save can leave a .lock file. Close every launcher, preserve the vault and its sidecars, then test a copy of just the vault in a clean account. If the restored copy is correct, a technician can set aside the stale lock with all writers stopped. Errors or stale saves require reopening the last durable version.

## Storage boundary

The two local launchers retain SQLite in memory with temporary storage in memory. They persist a versioned, authenticated snapshot. Node's built-in crypto provides scrypt with a random salt, 64 MiB of memory, N=65536, r=8 and p=2, plus AES-256-GCM with a fresh 12-byte nonce and a 16-byte tag. The application and vault code are authenticated with the header. [Node crypto](https://nodejs.org/api/crypto.html) [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt)

The local server checks loopback host and origin and requires an in-memory tab token to read or write saved records. Only one session is active per launcher. Storage uses an exclusive writer lock, a previous-file digest check, a flushed encrypted temporary file, read-back verification and a same-directory rename. A persistence failure closes the in-memory store. The vault has a 96 MiB file limit. Each save rewrites the snapshot. Keep tested backups. This design cannot detect replacement with an older valid backup.

The legacy bot, separate `business.db` console, exported JSON and workbooks, existing plaintext files, OS swap, browser extensions, application memory, private reports and folder sync sit outside this protection. Keep personal inputs and downloads outside synced folders and use disk encryption. The app does not provide multi-user access control, independent security certification or an unlimited automatic understanding of a business.

## Repeatable checks

- `npm run check:pilot` builds both apps, runs the tests and verifies the packages across a restart.
- `npm run test:vault` checks 100 batches of 10,000 synthetic stock rows, a 150,000-cell encrypted workspace, stale writers and five reopen cycles.
- `npm run sandbox:pilot -- --quick --calendars=64 --seed=48751` runs the synthetic dispatch sweep.
- `npm run sandbox:pilot -- --model --probe --seed=1953` additionally exercises an installed model locally on fictional input.
- The rehearsal uses a temporary copy and a Node networking guard permitting loopback servers. It is a process-level test, without VM or operating-system firewall isolation.
