import { owedBackMinor } from './paid-amount';

const order = (over: Record<string, unknown> = {}) => ({
  status: 'confirmed',
  currency: 'AED',
  total: '80.00',
  giftCardAmount: '30.00',
  storeCreditAmount: null,
  paidAmount: '70.000',
  ...over,
});

describe('owedBackMinor', () => {
  it('is what was received less what the order costs now', () => {
    // 100 paid as 30 gift card + 70 card, edited down to 80
    expect(owedBackMinor(order(), 0)).toBe(2000);
    expect(owedBackMinor(order(), 500)).toBe(1500);
    expect(owedBackMinor(order(), 2000)).toBe(0);
  });

  it('is never negative when the order went up', () => {
    expect(owedBackMinor(order({ total: '150.00' }), 0)).toBe(0);
  });

  it('is the whole payment once the order is cancelled', () => {
    expect(owedBackMinor(order({ status: 'cancelled' }), 0)).toBe(7000);
  });

  it('is nothing when the payment was never recorded', () => {
    expect(
      owedBackMinor(order({ paidAmount: null, status: 'cancelled' }), 0),
    ).toBe(0);
  });

  it('counts three decimals for a Kuwaiti order', () => {
    expect(
      owedBackMinor(
        order({
          currency: 'KWD',
          total: '1.250',
          giftCardAmount: null,
          paidAmount: '1.755',
        }),
        0,
      ),
    ).toBe(505);
  });
});
