# Pooja delivery review handoff

The private workbook turns the existing 29 reconciliation cases into decisions Pooja and the owner can check. It includes the original message references, separate customer candidates, missing dates and specific questions. It does not require finding another historical final sheet before review can start.

Open the local file:

`C:\bring_my_flowers_local_ai\.local-ai\reconciliation-2026-12-07\outputs\pooja-handoff-20261207\pooja-review.xlsx`

This workbook contains customer contact details and private messages. It is excluded from Git. The original `delivery-reconciliation.xlsx`, source workbooks and business database remain unchanged. Save Pooja's completed copy under a new filename so the blank handoff stays available.

## What Pooja does

1. Open **Start**, then **Review**. There are 29 primary cases, C01–C20 and S01–S09. These are selected cases, not the whole outstanding-review backlog.
2. Click the **Case / evidence link** to read its original message in **Evidence**. Long messages are split into numbered parts without deleting text. Read all parts. The source can contain an older quote followed by a new reply.
3. Read **Specific outstanding question**. Check **IDs observed in source rows** separately from **Candidate customer IDs — unapproved**. A matching name alone does not select an account. The **Sheet rows** tab keeps the old row IDs, amounts and exact cell references.
4. Verify the actual customer/order, intended business date, original instruction and any amount or payment condition. Fill the amber **Decision**, **Reviewer**, and **Reason and verified inputs** fields. Put full dates with years, exact target IDs, quantities, agreed amounts and the checked evidence references in the reason. For a case containing several people or orders, record a separate named decision for each.
5. Choose the relevant “Needs …” decision when information is missing. Use **Historical only** or **Superseded / duplicate** only with a reason identifying what actually happened or which later instruction superseded it. **Ready for owner check** requests the owner's review; it is not approval to dispatch.

The calculated state remains **Add reviewer and reason** until both fields are filled. The workbook does not verify the truth of typed inputs. It does not import an operation, resolve a database review, mark a receipt or create a final delivery sheet.

## Decisions that matter most

| Situation | What must be confirmed |
|---|---|
| Duplicate or decorated customer names | Exact account/order ID using contact and address context. Preserve rejected candidates and why. |
| “Today”, “tomorrow”, weekdays, “next week” | Date of the original instruction, business timezone, exact affected delivery and any later revision. A reply's date must not restart an older quoted instruction. |
| Finite pause or restart | Full start/end years and dates, inclusivity and the intended restart. Past intervals stay historical. |
| New one-time order | Recipient, phone, address, zone, booking/delivery date, slot, exact products and quantities, and explicit charge or no-charge decision. |
| Replacement or return | Exact original order/delivery, one replacement instruction, pickup requirement and a separate verified outcome. A reminder must not create a second replacement. |
| Cancellation | Specific one-time order and cancellation source. Do not confuse it with closing a subscription. |
| HDTNP or conditional handover | Identity, effective date, exact restriction, and verified payment or an explicit owner exception. A collection reminder is not a receipt. |
| Conflicting prices or payment claims | Original agreed price and separate transaction references. Keep missing amounts unknown and retain conflicting source values. |

The 29-case Review table includes a specific outstanding question and proposed inputs for each case. The separate W01 investigation is retained in Evidence for the unresolved pink-only correction; it is not a 30th approved operation or an additional replacement.

## What the owner does after review

First confirm the current operating baseline and which source/cutoff it represents. Historical cases can explain old differences; they must not be pasted into today's intake or entered as new current orders. The pack's **Available route after owner approval** column distinguishes available tools from evidence that is still missing.

For a supported current change, use **Prepare delivery sheet → Add or correct a delivery** in the intended operating candidate. The isolated preview is visibly labelled and does not change the original business records.

1. Open **Find the exact order, delivery, subscription or hold** and check the target's ID, contact details and dates. Keep multiple results separate.
2. Select the appropriate **Change type**. Provide the required fields, **Source reference**, **Reviewed by**, **Original instruction or evidence**, and **Decision reason**. Use a stable reference such as `whatsapp:<message-id>#item-1`. Distinct orders within one message need distinct item suffixes.
3. Select **Preview change**, read the exact before/after result, then use **Confirm this change** if it matches the approved decision. Editing the input or a changed target requires another preview. Check **Confirmed change history** for the saved operation and source before retrying.
4. Keep the saved operation ID with the related case. A saved change does not automatically close another message or review obligation. Resolve applicable proposals through Prepare and legacy Review items with their actual resolution reason and checked source reference.
5. Reload the draft and review all applicable instructions. **Confirm final sheet** saves a numbered dispatch plan only after the review gates pass. It does not send WhatsApp messages or confirm delivery/payment.

| Available tool | Boundary |
|---|---|
| New one-time order | One-time orders only. Recurring subscription onboarding is separate baseline work. A charge remains pending; no receipt is inferred. |
| Replacement delivery | Links to an exact original order or delivery. Charge/no-charge and pickup instructions must be explicit. It does not refund or mark the original delivered. |
| Cancel one-time order | Preserves the original record and payment state while suppressing dispatch. It is not subscription closure or a past-date correction tool. |
| Hold subscription for specific dates | Requires an exact subscription and inclusive dates with years. It does not grant credit, extend a cycle or create catch-up deliveries. |
| Remove an existing dated hold | Requires the exact hold ID and releases only today onward, preserving earlier held dates. Expired intervals cannot be revoked. It does not clear other dated intervals or an independent indefinite hold. |

Subscription onboarding/closure, historical corrections, credit/catch-up and actual delivery/receipt entry remain separate work. Tool availability does not fill missing evidence. See [RUNNING-DELIVERY-WORKFLOW.md](RUNNING-DELIVERY-WORKFLOW.md) for baseline preparation, startup, operating controls and rollback.

## Coverage and checks

The source snapshot was read on 7 December 2026. It contained 950 customers and 2,061 stored messages, the latest received on 29 October 2026. The separate WhatsApp capture contains 1,697 distinct message IDs and has unverified completeness and quote boundaries. Browser display timestamps are retained without assuming they are IST. The earlier readiness audit found 1,914 unresolved legacy reviews and raw feedback ending on 11 August 2026. None of these counts establishes current readiness or completed delivery.

The handoff contains 29 review rows, 76 original-message text parts and 17 observed sheet rows. All 87 decision/reviewer/reason cells are blank. The explicit service-date column is filled only for the case whose source states `12/9/26`; other relative or incomplete dates remain explicitly unresolved.

The workbook was authored with the bundled spreadsheet runtime. All four tabs were rendered for visual inspection. Formula checks found no spreadsheet errors. A temporary decision-entry check confirmed that omitting either reviewer or reason keeps the case pending, then restored every decision field to blank. Native Excel was not opened for this verification.

The adjacent `pooja-review-manifest.json` records the workbook SHA-256, input hashes, case coverage and verification details. Rebuilding the private blank template must not overwrite Pooja's completed review copy. No source records, customer accounts, schedules, payments, review resolutions or outgoing messages were changed in creating this pack.
