import { slotEnd, slotStart, startOfDay, zonedTimeToUtc } from './slot-time';

describe('slot times in the shop time zone', () => {
  const day = new Date('2026-07-10T00:00:00Z');

  it('reads the start of a slot', () => {
    const at = (slot: string | null) =>
      slotStart(day, slot, 'Asia/Dubai')?.toISOString() ?? null;
    expect(at('2:00 PM - 3:00 PM')).toBe('2026-07-10T10:00:00.000Z');
    expect(at('12:00 AM - 1:00 AM')).toBe('2026-07-09T20:00:00.000Z');
    expect(at('12:30 PM - 1:00 PM')).toBe('2026-07-10T08:30:00.000Z');
    expect(at('14:00 - 15:00')).toBe('2026-07-10T10:00:00.000Z');
    expect(at('Evening')).toBeNull();
    expect(at(null)).toBeNull();
    expect(slotStart(null, '2:00 PM', 'Asia/Dubai')).toBeNull();
  });

  it('reads the latest time of a slot', () => {
    const at = (slot: string | null) =>
      slotEnd(day, slot, 'Asia/Dubai')?.toISOString() ?? null;
    expect(at('2:00 PM - 3:00 PM')).toBe('2026-07-10T11:00:00.000Z');
    expect(at('11:00 PM - 12:00 AM')).toBe('2026-07-10T20:00:00.000Z');
    expect(at('2:00 PM')).toBe('2026-07-10T10:00:00.000Z');
    expect(at('Evening')).toBeNull();
    expect(slotEnd(null, '2:00 PM - 3:00 PM', 'Asia/Dubai')).toBeNull();
  });

  it('gets both sides of a clock change right', () => {
    expect(
      zonedTimeToUtc('2026-03-29', 30, 'Europe/London').toISOString(),
    ).toBe('2026-03-29T00:30:00.000Z');
    expect(
      zonedTimeToUtc('2026-03-29', 600, 'Europe/London').toISOString(),
    ).toBe('2026-03-29T09:00:00.000Z');
  });

  it('starts today at the shop’s midnight', () => {
    expect(
      startOfDay('Asia/Dubai', new Date('2026-07-10T21:00:00Z')).toISOString(),
    ).toBe('2026-07-10T20:00:00.000Z');
  });
});
