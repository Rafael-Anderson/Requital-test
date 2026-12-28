import {
  bookingTimes,
  freeTable,
  hoursOf,
  instantAt,
} from './pos-booking-times';

const DUBAI = 'Asia/Dubai';
const long = new Date(0);
const hours = (open: string, close: string, closed = false) => ({
  mon: { open, close, closed },
});
// 2030-01-07 is a Monday.
const MONDAY = '2030-01-07';

describe('booking times', () => {
  it('reads the wall clock of the shop', () => {
    expect(instantAt(MONDAY, 12 * 60, DUBAI).toISOString()).toBe(
      '2030-01-07T08:00:00.000Z',
    );
    expect(instantAt(MONDAY, 25 * 60, DUBAI).toISOString()).toBe(
      '2030-01-07T21:00:00.000Z',
    );
    // Summer time starts at 02:00 on this day in Paris.
    expect(instantAt('2030-03-31', 12 * 60, 'Europe/Paris').toISOString()).toBe(
      '2030-03-31T10:00:00.000Z',
    );
  });

  it('offers half hours until an hour before closing', () => {
    const times = bookingTimes(MONDAY, hours('12:00', '15:00'), DUBAI, long);
    expect(times.map((t) => t.toISOString().slice(11, 16))).toEqual([
      '08:00',
      '08:30',
      '09:00',
      '09:30',
      '10:00',
    ]);
  });

  it('knows a restaurant that closes after midnight', () => {
    const times = bookingTimes(MONDAY, hours('22:00', '01:00'), DUBAI, long);
    expect(times[times.length - 1].toISOString()).toBe(
      '2030-01-07T20:00:00.000Z',
    );
    expect(times).toHaveLength(5);
  });

  it('offers nothing on a closed day, without hours, or too soon', () => {
    expect(hoursOf(null, MONDAY)).toBeNull();
    expect(bookingTimes(MONDAY, null, DUBAI, long)).toEqual([]);
    expect(
      bookingTimes(MONDAY, hours('12:00', '15:00', true), DUBAI, long),
    ).toEqual([]);
    expect(
      bookingTimes('2030-01-08', hours('12:00', '15:00'), DUBAI, long),
    ).toEqual([]);
    expect(
      bookingTimes(
        MONDAY,
        hours('12:00', '15:00'),
        DUBAI,
        new Date('2030-01-07T09:45:00Z'),
      ),
    ).toHaveLength(1);
  });
});

describe('which table', () => {
  const at = (h: number) => new Date(Date.UTC(2030, 0, 7, h));
  const tables = [
    { id: 1, seats: 6 },
    { id: 2, seats: 2 },
    { id: 3, seats: 4 },
  ];

  it('takes the smallest that fits', () => {
    expect(freeTable(tables, [], at(10), at(12), 2)).toBe(2);
    expect(freeTable(tables, [], at(10), at(12), 3)).toBe(3);
    expect(freeTable(tables, [], at(10), at(12), 7)).toBeNull();
  });

  it('skips a table that is held, but not one that is free again', () => {
    const held = [{ tableId: 2, startsAt: at(8), endsAt: at(10) }];
    expect(freeTable(tables, held, at(9), at(11), 2)).toBe(3);
    expect(freeTable(tables, held, at(10), at(12), 2)).toBe(2);
  });
});
