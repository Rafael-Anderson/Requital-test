import {
  escapeXml,
  itemXml,
  plainText,
  productTypeValues,
  truncate,
  validGtin,
  validateItem,
  type FeedItem,
} from './google-feed-xml';

const item: FeedItem = {
  id: '12',
  itemGroupId: null,
  title: 'Roses',
  description: 'Red roses',
  link: 'https://shop.requital.io/products/roses',
  imageLink: 'https://cdn.example.com/a.jpg',
  additionalImageLinks: [],
  availability: 'in_stock',
  price: '105.00 AED',
  salePrice: null,
  salePriceEffectiveDate: null,
  brand: 'Shop',
  gtin: null,
  mpn: null,
  googleProductCategory: null,
  productTypes: [],
  shipping: null,
  color: null,
  size: null,
};

describe('google feed xml', () => {
  it('escapes the five XML characters and drops control characters', () => {
    expect(escapeXml(`a & b < c > d " e ' f\u0001`)).toBe(
      'a &amp; b &lt; c &gt; d &quot; e &apos; f',
    );
  });

  it('turns HTML into plain text, keeps Arabic, decodes entities', () => {
    expect(
      plainText(
        '<p>ورد <b>أحمر</b> &amp; أبيض</p><script>x()</script><br>&#x2764;',
        100,
      ),
    ).toBe('ورد أحمر & أبيض ❤');
    expect(plainText(null, 10)).toBe('');
  });

  it('truncates at a word boundary within the limit', () => {
    const t = truncate('word '.repeat(50).trim(), 30);
    expect([...t].length).toBeLessThanOrEqual(30);
    expect(t.endsWith('…')).toBe(true);
  });

  it('accepts only real GTIN lengths', () => {
    expect(validGtin('4006381333931')).toBe('4006381333931');
    expect(validGtin('12345')).toBeNull();
    expect(validGtin('SKU-1')).toBeNull();
  });

  it('writes identifier_exists no only without a GTIN or MPN', () => {
    expect(itemXml(item)).toContain(
      '<g:identifier_exists>no</g:identifier_exists>',
    );
    expect(itemXml({ ...item, gtin: '4006381333931' })).not.toContain(
      'identifier_exists',
    );
  });

  it('caps additional images at 10', () => {
    const x = itemXml({
      ...item,
      additionalImageLinks: Array.from(
        { length: 12 },
        (_, i) => `https://c.example.com/${i}.jpg`,
      ),
    });
    expect(x.match(/additional_image_link>/g)?.length).toBe(20);
  });

  it('sends product_type as separate repeated values, never joined', () => {
    const x = itemXml({ ...item, productTypes: ['Birthday', 'Roses'] });
    expect(x).toContain(
      '<g:product_type>Birthday</g:product_type><g:product_type>Roses</g:product_type>',
    );
    expect(x).not.toContain('&gt;');
    const seven = itemXml({
      ...item,
      productTypes: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    });
    expect(seven.match(/<g:product_type>/g)?.length).toBe(5);
    expect(itemXml(item)).not.toContain('product_type');
  });

  it('orders product_type most specific first, at most 5, each within 750 characters', () => {
    expect(
      productTypeValues([
        { id: 1, name: 'Flowers', displayOrder: 0, parentCollectionId: null },
        { id: 2, name: 'Roses', displayOrder: 5, parentCollectionId: 1 },
        { id: 3, name: 'Birthday', displayOrder: 1, parentCollectionId: null },
        { id: 4, name: 'Birthday', displayOrder: 2, parentCollectionId: null },
      ]),
    ).toEqual(['Roses', 'Birthday', 'Flowers']);
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: i + 1,
      name: `C${i}`,
      displayOrder: i,
    }));
    expect(productTypeValues(many)).toEqual(['C0', 'C1', 'C2', 'C3', 'C4']);
    const [long] = productTypeValues([{ id: 1, name: 'x'.repeat(900) }]);
    expect([...long].length).toBeLessThanOrEqual(750);
    expect(productTypeValues([])).toEqual([]);
  });

  it('validate flags too many or too long product_type values', () => {
    expect(
      validateItem({ ...item, productTypes: ['a', 'b', 'c', 'd', 'e', 'f'] }),
    ).toEqual(['more than 5 product_type values']);
    expect(validateItem({ ...item, productTypes: ['x'.repeat(751)] })).toEqual([
      'product_type over 750 characters',
    ]);
  });

  it('validates the required attributes', () => {
    expect(validateItem(item)).toEqual([]);
    expect(
      validateItem({ ...item, link: 'http://x', price: '0.00 AED', title: '' }),
    ).toEqual([
      'title missing',
      'link is not an absolute https URL',
      'price missing or zero',
    ]);
  });
});
