import { cashRounding } from './pos-rounding';

describe('rounding cash to the smallest coin', () => {
  it.each([
    [495, 0.25, 'AED', 5],
    [500, 0.25, 'AED', 0],
    [512, 0.25, 'AED', -12],
    [513, 0.25, 'AED', 12],
    [450, 1, 'AED', 50],
    [449, 1, 'AED', -49],
    [5, 0.25, 'AED', -5],
    [1252, 0.005, 'KWD', -2],
    [1253, 0.005, 'KWD', 2],
    [0, 0.25, 'AED', 0],
  ])('%i with a coin of %f %s: %i', (amount, coin, currency, expected) => {
    expect(cashRounding(amount, coin, currency)).toBe(expected);
  });
  it('does nothing when it is off or the currency has no such coin', () => {
    expect(cashRounding(495, null, 'AED')).toBe(0);
    expect(cashRounding(1252, 0.25, 'KWD')).toBe(0);
    expect(cashRounding(495, 0.25, 'USD')).toBe(0);
  });
});
