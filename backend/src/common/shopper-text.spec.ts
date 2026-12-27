import { execFileSync } from 'child_process';
import { join } from 'path';
import {
  layOut,
  languageFor,
  orderLanguage,
  say,
  slotText,
  withoutMarks,
} from './shopper-text';

describe('the texts a shopper reads', () => {
  it('all have Arabic, in the one file a native speaker checks', () => {
    // Fails with the list of what is missing. See tools/arabic-texts.js.
    expect(() =>
      execFileSync(
        'node',
        [join(__dirname, '../../../tools/arabic-texts.js')],
        { stdio: 'pipe' },
      ),
    ).not.toThrow();
  });

  it('keep numbers and English names in their own reading order', () => {
    expect(say('ar')('Order {number}', { number: '#12' })).toBe(
      'الطلب \u2068#12\u2069',
    );
    expect(withoutMarks(say('ar')('Order {number}', { number: '#12' }))).toBe(
      'الطلب #12',
    );
    expect(say('en')('Order {number}', { number: '#12' })).toBe('Order #12');
  });

  it('fall back to English when there is no Arabic', () => {
    expect(say('ar')('Not a text of ours {n}', { n: 2 })).toBe(
      'Not a text of ours 2',
    );
  });

  it('show a time slot without changing its name', () => {
    expect(slotText('10:00 AM - 1:00 PM', 'ar')).toBe('10:00 ص - 1:00 م');
    expect(slotText('10:00 AM - 1:00 PM', 'en')).toBe('10:00 AM - 1:00 PM');
  });

  it('are in the language of the order, only while the shop has Arabic on', () => {
    const on = { arabicEnabled: 1, arabicFirst: 0 };
    expect(languageFor(on, 'ar')).toBe('ar');
    expect(languageFor(on, null, 'ar')).toBe('ar');
    expect(languageFor(on, null)).toBe('en');
    expect(languageFor({ ...on, arabicFirst: 1 }, null)).toBe('ar');
    expect(languageFor({ ...on, arabicFirst: 1 }, 'en')).toBe('en');
    expect(languageFor({ arabicEnabled: 0, arabicFirst: 1 }, 'ar')).toBe('en');
  });

  it('of an order stay Arabic after the shop turned Arabic off', () => {
    const off = { arabicEnabled: 0, arabicFirst: 1 };
    expect(orderLanguage(off, 'ar')).toBe('ar');
    expect(orderLanguage(off, 'en')).toBe('en');
    expect(orderLanguage(off, null)).toBe('en');
  });

  it('are laid out right to left without space between the letters', () => {
    const html = layOut(
      'ar',
      '<p style="letter-spacing:6px;text-align:right;line-height:1.5;">x</p>',
    );
    expect(html).toBe(
      '<div dir="rtl" lang="ar" style="direction:rtl;text-align:right;"><p style="text-align:left;line-height:1.8;">x</p></div>',
    );
    expect(layOut('en', '<p>x</p>')).toBe('<p>x</p>');
    expect(layOut('ar', '<td>200.00 AED</td>')).toContain(
      '<td><span dir="ltr">200.00 AED</span></td>',
    );
  });
});
