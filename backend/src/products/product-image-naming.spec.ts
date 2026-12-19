import { imageBaseName, isNamedFor, isUploadName, productImageKey } from './product-image-naming';

describe('product image naming', () => {
  it('finds the key of this shop only, for both storage URL shapes', () => {
    expect(productImageKey('/uploads/products/7/abc.png', 7)).toBe('products/7/abc.png');
    expect(productImageKey('https://r2.example.com/bucket/products/7/abc.png?x=1', 7)).toBe('products/7/abc.png');
    expect(productImageKey('/uploads/products/8/abc.png', 7)).toBeNull();
    expect(productImageKey('/uploads/products/abc.png', 7)).toBeNull();
    expect(productImageKey('https://example.com/x.jpg', 7)).toBeNull();
    expect(productImageKey('/uploads/products/7/..png', 7)).toBeNull();
  });

  it('recognises a fresh upload name', () => {
    expect(isUploadName('products/7/3f2c1a9e-1111-4222-8333-944455556666.jpg')).toBe(true);
    expect(isUploadName('products/7/red-roses-1.jpg')).toBe(false);
  });

  it('builds an ASCII base from the handle, Arabic included', () => {
    expect(imageBaseName('red-roses-box')).toBe('red-roses-box');
    expect(imageBaseName('ورد أحمر')).toBe('wrd-ahmr');
    expect(imageBaseName('../../etc')).toBe('etc');
    expect(imageBaseName('🌹')).toBe('product');
    expect(imageBaseName('a'.repeat(100))).toHaveLength(60);
  });

  it('knows when a file is already named after the handle', () => {
    expect(isNamedFor('products/7/red-roses-2.png', 'red-roses')).toBe(true);
    expect(isNamedFor('products/7/red-roses-box-1.png', 'red-roses')).toBe(false);
    expect(isNamedFor('products/7/red-roses.png', 'red-roses')).toBe(false);
  });
});
