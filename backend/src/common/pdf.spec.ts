import { Paper, printable, visualOrder } from './pdf';

describe('papers', () => {
  it('keeps English words in order and turns Arabic ones round', () => {
    expect(visualOrder(['Red', 'rose', '50'])).toEqual(['Red', 'rose', '50']);
    expect(visualOrder(['ورد', 'أحمر'])).toEqual(['أحمر', 'ورد']);
    expect(visualOrder(['Box', 'ورد', 'أحمر', 'x', '2'])).toEqual([
      'Box',
      'أحمر',
      'ورد',
      'x',
      '2',
    ]);
    expect(visualOrder(['ورد', 'أحمر', 'x', '2'])).toEqual([
      'x',
      '2',
      'أحمر',
      'ورد',
    ]);
  });

  it('never draws a letter the fonts do not have', () => {
    expect(printable('Rose 🌹 × 2')).toBe('Rose ? × 2');
  });

  it('writes a file of several pages', async () => {
    const p = new Paper('Test', 'Shop');
    p.top({ from: 'Shop', fromLines: ['Dubai'], title: 'Order', titleLines: ['PO-0001'] });
    p.table(
      [{ label: 'Item', width: 3 }, { label: 'Price', width: 1, align: 'end' }],
      Array.from({ length: 80 }, (_, i) => [`ورد أحمر ${i}`, '1.00']),
    );
    const pdf = await p.finish();
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
  });
});
