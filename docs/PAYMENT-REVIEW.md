# Payment review for the optional online adapter

The offline LocalDaybook workspace compares collection instructions. It cannot see a bank transfer, read a chat or settle a bill. A gift buyer and a recipient may be different people. Check the shop’s payment record before making any collection decision.

The separate online ordering adapter can create a Razorpay link. This sends payer and order information to a third party. Leave the adapter off for an offline trial.

## What the handler checks

1. Verify the webhook signature using the original request body and the configured webhook secret.
2. Match exactly one pending order to the stored link. Match the local order reference and the provider order ID in the attached payment.
3. Require a complete INR payment, the expected integer amount in paise, a captured status, a receipt ID and no refunds. A payment that fails these checks stays pending for owner review. A mismatched notification is acknowledged and logged to avoid endless delivery retries.
4. Record the receipt, payment status and order status in one workbook write or Sheets batch before attempting calendar and payer notifications. Repeated callbacks in the same server process run sequentially.
5. Only a matching expired or cancelled link with zero paid can return the reserved stock. A late payment for a closed order needs manual reconciliation.

The event fields follow the [Razorpay payment-link examples](https://razorpay.com/docs/webhooks/payment-links/). Keep the separate [webhook validation guide](https://razorpay.com/docs/webhooks/validate-test/) handy when configuring a test account.

## Reproduce the checks

Run with Node 24 after installing the lockfile dependencies.

```sh
npm ci
npm run build
npm test -- tests/flowerPaymentJourney.test.ts tests/paymentWebhook.test.ts tests/excelManager.test.ts tests/paymentSheet.test.ts
```

The synthetic journey starts with an order, reserves inventory and requests a link from a test double. It then delivers signed test events through a local HTTP server. Confirmation goes to a fake sender and calendar. Separate tests reopen a temporary workbook and inspect a simulated Sheets batch.

## Boundaries

No gateway account, real bank settlement, live message or provider sandbox is exercised by this suite. The queue is process-local. Concurrent external spreadsheet editors, multiple servers, and failure between a state change and notification need stronger coordination before deployment. Keep one writer and reconcile exceptions manually during evaluation. Never use the suite as proof that a real charge or refund succeeded.
