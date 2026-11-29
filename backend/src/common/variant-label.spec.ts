import { meaningfulVariantLabel, nameWithVariant } from './variant-label';

describe('meaningfulVariantLabel', () => {
  it.each([
    ['empty', 'Roses', '', null],
    ['null', 'Roses', null, null],
    ['whitespace only', 'Roses', '   ', null],
    ['equals the product name', 'Selling Plans Ski Wax', 'Selling Plans Ski Wax', null],
    ['equals, different case and spaces', 'Selling Plans Ski Wax', '  selling plans SKI wax ', null],
    ["Shopify's Default Title", 'Roses', 'Default Title', null],
    ['Default Title in another case', 'Roses', 'default title', null],
    ['a real variant', 'Roses', 'Red / Large', 'Red / Large'],
    ['a real variant is trimmed', 'Roses', ' Red ', 'Red'],
    ['contains the product name but is longer', 'Roses', 'Roses - 12 stems', 'Roses - 12 stems'],
    ['no product name', null, 'Red', 'Red'],
  ])('%s', (_name, product, variant, want) => {
    expect(meaningfulVariantLabel(product, variant)).toBe(want);
  });
});

describe('nameWithVariant', () => {
  it('adds a real variant in brackets and drops a redundant one', () => {
    expect(nameWithVariant('Roses', 'Red')).toBe('Roses (Red)');
    expect(nameWithVariant('Ski Wax', 'ski wax')).toBe('Ski Wax');
    expect(nameWithVariant('Ski Wax', 'Default Title')).toBe('Ski Wax');
    expect(nameWithVariant('Ski Wax', null)).toBe('Ski Wax');
  });
});
