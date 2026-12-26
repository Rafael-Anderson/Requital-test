import { giftColumns, giftNote, giftPaymentProblem } from './order-gift';

describe('order gift', () => {
  it('stores no promise on an order that is not a gift', () => {
    expect(giftColumns({ giftHidePrices: true, giftHideSender: true })).toEqual(
      [0, 0, 0],
    );
    expect(giftColumns({ isGift: true, giftHideSender: true })).toEqual([
      1, 0, 1,
    ]);
  });
  it('tells the rider what to keep quiet', () => {
    expect(giftNote({ isGift: 0, giftHidePrices: 1 })).toBeNull();
    expect(giftNote({ isGift: 1 })).toBe('This is a gift');
    expect(giftNote({ isGift: 1, giftHidePrices: 1 })).toBe(
      'Gift. Do not tell them what it cost',
    );
    expect(giftNote({ isGift: 1, giftHidePrices: 1, giftHideSender: 1 })).toBe(
      'Surprise gift. Do not tell them who it is from or what it cost',
    );
  });
  it('never lets the receiver be asked for money while the buyer can pay first', () => {
    const cash = {
      isGift: true,
      hasReceiver: true,
      hidePrices: false,
      hideSender: false,
      paymentMethod: 'cash_on_delivery',
      canPayBefore: true,
    };
    expect(giftPaymentProblem(cash)).toBe('pay_before');
    expect(giftPaymentProblem({ ...cash, paymentMethod: 'cash_on_pickup' })).toBe(
      'pay_before',
    );
    expect(giftPaymentProblem({ ...cash, paymentMethod: 'tabby' })).toBeNull();
    expect(giftPaymentProblem({ ...cash, hasReceiver: false })).toBeNull();
    expect(giftPaymentProblem({ ...cash, isGift: false })).toBeNull();
    const door = { ...cash, canPayBefore: false };
    expect(giftPaymentProblem(door)).toBeNull();
    expect(giftPaymentProblem({ ...door, hidePrices: true })).toBe('price');
    expect(giftPaymentProblem({ ...door, hideSender: true })).toBe('sender');
  });
});
