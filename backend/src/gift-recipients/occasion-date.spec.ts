import { isRealDay, nextOccurrence, reminderDue } from './occasion-date';

describe('yearly dates', () => {
  it('finds the next one, over the end of the year', () => {
    expect(nextOccurrence('2026-12-25', 1, 3).date).toBe('2027-01-03');
    expect(nextOccurrence('2026-12-25', 12, 25).date).toBe('2026-12-25');
    expect(nextOccurrence('2026-12-25', 12, 24)).toEqual({
      date: '2027-12-24',
      year: 2027,
    });
  });
  it('keeps 29 February on the 28th in an ordinary year', () => {
    expect(nextOccurrence('2027-01-01', 2, 29).date).toBe('2027-02-28');
    expect(nextOccurrence('2028-01-01', 2, 29).date).toBe('2028-02-29');
  });
  it('is due from the chosen day up to the day before', () => {
    const o = { month: 2, day: 14, remindDaysBefore: 7 };
    expect(reminderDue('2027-02-06', o)).toBeNull();
    expect(reminderDue('2027-02-07', o)?.date).toBe('2027-02-14');
    expect(reminderDue('2027-02-13', o)?.year).toBe(2027);
    expect(reminderDue('2027-02-14', o)).toBeNull();
  });
  it('refuses a day that is in no year', () => {
    expect(isRealDay(2, 30)).toBe(false);
    expect(isRealDay(2, 29)).toBe(true);
    expect(isRealDay(4, 31)).toBe(false);
  });
});
