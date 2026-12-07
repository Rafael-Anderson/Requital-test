import {
  InvalidAiOutputError,
  MAX_AI_LINES,
  totalsAgree,
  validateAiOutput,
} from './ai-output';
import { SAMPLE_AI_ANSWER } from './fake-anthropic';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('validateAiOutput', () => {
  it('accepts the sample answer unchanged', () => {
    const v = validateAiOutput(clone(SAMPLE_AI_ANSWER));
    expect(v.lines).toHaveLength(2);
    expect(v.lines.every((l) => l.uncertainFields.length === 0)).toBe(true);
    expect(v.document.currency).toBe('AED');
    expect(v.droppedLines).toBe(0);
  });

  it.each([
    ['not an object', 'roses'],
    ['no lines', { document: SAMPLE_AI_ANSWER.document }],
    [
      'a missing field',
      { ...SAMPLE_AI_ANSWER, document: { supplier_name: null } },
    ],
    [
      'a number given as text',
      {
        ...SAMPLE_AI_ANSWER,
        lines: [{ ...SAMPLE_AI_ANSWER.lines[0], quantity: '50' }],
      },
    ],
  ])('refuses %s', (_label, raw) => {
    expect(() => validateAiOutput(raw)).toThrow(InvalidAiOutputError);
  });

  it('nulls and flags a zero or negative quantity and a negative price, never guessing', () => {
    const raw = clone(SAMPLE_AI_ANSWER);
    raw.lines[0].quantity = 0;
    raw.lines[1].unit_price = -15;
    const v = validateAiOutput(raw);
    expect(v.lines[0].quantity).toBeNull();
    expect(v.lines[0].uncertainFields).toContain('quantity');
    expect(v.lines[1].unitPrice).toBeNull();
    expect(v.lines[1].uncertainFields).toContain('unit_price');
  });

  it('flags quantity, unit price and line total when they do not add up', () => {
    const raw = clone(SAMPLE_AI_ANSWER);
    raw.lines[0].line_total = 90; // 50 x 1.5 = 75
    const v = validateAiOutput(raw);
    expect(v.lines[0].uncertainFields).toEqual([
      'quantity',
      'unit_price',
      'line_total',
    ]);
    expect(v.lines[0].lineTotal).toBe(90);
  });

  it('allows document rounding within 2% or 0.02', () => {
    expect(totalsAgree(3, 10.505, 31.515)).toBe(true);
    expect(totalsAgree(3, 3.33, 10)).toBe(true);
    expect(totalsAgree(3, 3, 10)).toBe(false);
  });

  it('a currency that is not an ISO code is dropped and flagged; a lower-case code is accepted', () => {
    const raw = clone(SAMPLE_AI_ANSWER);
    raw.document.currency = 'Dirhams';
    expect(validateAiOutput(raw).document).toMatchObject({
      currency: null,
      uncertainFields: ['currency'],
    });
    raw.document.currency = 'sar';
    expect(validateAiOutput(raw).document.currency).toBe('SAR');
  });

  it('keeps an unreadable date as written but flags it', () => {
    const raw = clone(SAMPLE_AI_ANSWER);
    raw.document.invoice_date = '1/12';
    const d = validateAiOutput(raw).document;
    expect(d.invoiceDate).toBe('1/12');
    expect(d.uncertainFields).toContain('invoice_date');
  });

  it('drops a line with no name and counts it, strips control characters and caps the list', () => {
    const raw = clone(SAMPLE_AI_ANSWER);
    raw.lines[0].name_as_written = '  ​ ';
    raw.lines[1].name_as_written = 'Lily‮\nwhite';
    const v = validateAiOutput(raw);
    expect(v.lines.map((l) => l.name)).toEqual(['Lily white']);
    expect(v.droppedLines).toBe(1);

    const many = clone(SAMPLE_AI_ANSWER);
    many.lines = Array.from({ length: MAX_AI_LINES + 5 }, () =>
      clone(SAMPLE_AI_ANSWER.lines[1]),
    );
    const capped = validateAiOutput(many);
    expect(capped.lines).toHaveLength(MAX_AI_LINES);
    expect(capped.droppedLines).toBe(5);
  });

  it('keeps only known uncertain field names', () => {
    const raw = clone(SAMPLE_AI_ANSWER);
    (raw.lines[0] as { uncertain_fields: string[] }).uncertain_fields = [
      'unit',
      'password',
    ];
    expect(validateAiOutput(raw).lines[0].uncertainFields).toEqual(['unit']);
  });
});
