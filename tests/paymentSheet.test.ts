import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleSheetsManager } from '../src/data/googleSheetsManager';
import { order } from './helpers';

const values = vi.hoisted(() => ({ get: vi.fn(), batchUpdate: vi.fn() }));
vi.mock('googleapis', () => ({
  google: {
    auth: { GoogleAuth: class { async getClient() { return {}; } } },
    sheets: () => ({ spreadsheets: { values } })
  }
}));

describe('payment updates in the Sheets adapter', () => {
  const pending = order({ status: 'PENDING_PAYMENT', payment_status: 'PENDING', payment_id: 'plink_test' });
  let sheet: GoogleSheetsManager;

  beforeEach(async () => {
    vi.clearAllMocks();
    sheet = new GoogleSheetsManager('fixture-only', 'orders');
    await Promise.resolve();
    vi.spyOn(sheet, 'getAllOrders').mockResolvedValue([order({ order_id: 'other' }), pending]);
  });

  it('writes the payment state, receipt and order status in a single batch', async () => {
    expect(await sheet.confirmOrderPayment(pending, 'pay_test')).toBe(true);
    expect(values.batchUpdate).toHaveBeenCalledOnce();
    expect(values.batchUpdate.mock.calls[0][0].resource).toEqual({
      valueInputOption: 'RAW',
      data: [
        { range: 'Orders!G3', values: [['PAID']] },
        { range: 'Orders!H3', values: [['pay_test']] },
        { range: 'Orders!L3', values: [['CONFIRMED']] }
      ]
    });
  });

  it('stops when another row has already used the receipt', async () => {
    vi.mocked(sheet.getAllOrders).mockResolvedValue([pending, order({order_id: 'different', payment_id: 'pay_test'})]);
    expect(await sheet.confirmOrderPayment(pending, 'pay_test')).toBe(false);
    expect(values.batchUpdate).not.toHaveBeenCalled();
  });
});
