import { arabicQueryForms, foldArabic } from './arabic-text';
import { needsArabic } from './translation-groups';
import { sourceHash } from './translation-fields';

describe('foldArabic', () => {
  it.each([
    ['أحمر', 'احمر'],
    ['إهداء', 'اهدا'],
    ['وردة', 'ورده'],
    ['ذكرى', 'ذكري'],
    ['هَدِيَّة', 'هديه'],
    ['هــدية', 'هديه'],
    ['ورود ٢٠', 'ورود 20'],
    ['لؤلؤ', 'لولو'],
  ])('%s and %s are the same word', (a, b) => {
    expect(foldArabic(a)).toBe(foldArabic(b));
  });

  it('leaves English as it is', () => {
    expect(foldArabic('Red  Roses')).toBe('red roses');
    expect(arabicQueryForms('red')).toEqual([]);
  });
});

describe('needsArabic', () => {
  it.each([
    ['Large', true],
    ['50 cm', true],
    ['50', false],
    ['12 - 14', false],
    ['وردة', false],
    ['وردة Rose', true],
  ])('%s: %s', (text, wanted) => expect(needsArabic(text)).toBe(wanted));
});

it('spaces do not make another phrase', () => {
  expect(sourceHash(' Same  day ')).toBe(sourceHash('Same day'));
});
