import type { TypeCastField, TypeCastNext } from 'mysql2';
import { castColumn } from './database.service';

const field = (type: string, value: string | null, length = 0) =>
  ({ type, length, string: () => value }) as unknown as TypeCastField;
const next: TypeCastNext = () => 'next';

describe('castColumn (mysql2 typeCast)', () => {
  it('trims a full-scale DECIMAL(65,30) string at the boundary', () => {
    expect(castColumn(field('NEWDECIMAL', '499.000000000000000000000000000000'), next)).toBe('499');
    expect(castColumn(field('NEWDECIMAL', '10.505000000000000000000000000000'), next)).toBe('10.505');
    expect(castColumn(field('NEWDECIMAL', '0.000000000000000000000000000000'), next)).toBe('0');
    expect(castColumn(field('NEWDECIMAL', '-2.500000000000000000000000000000'), next)).toBe('-2.5');
  });

  it('leaves a fixed-scale DECIMAL and NULL alone', () => {
    expect(castColumn(field('NEWDECIMAL', '5.00'), next)).toBe('5.00');
    expect(castColumn(field('NEWDECIMAL', '3.6725000000'), next)).toBe('3.6725000000');
    expect(castColumn(field('NEWDECIMAL', null), next)).toBeNull();
  });

  it('keeps TINYINT(1) as a boolean and defers everything else', () => {
    expect(castColumn(field('TINY', '1', 1), next)).toBe(true);
    expect(castColumn(field('TINY', '0', 1), next)).toBe(false);
    expect(castColumn(field('LONG', '42'), next)).toBe('next');
  });
});
