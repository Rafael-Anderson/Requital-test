import sharp from 'sharp';
import { countPdfPages, isHeif, normaliseScanUpload } from './scan-document';

describe('normaliseScanUpload', () => {
  it('auto-rotates by EXIF orientation, strips metadata and caps the long edge', async () => {
    // 3000 x 1000 stored landscape, EXIF orientation 6 (rotate 90 on display).
    const src = await sharp({
      create: { width: 3000, height: 1000, channels: 3, background: '#ffffff' },
    })
      .withMetadata({
        orientation: 6,
        exif: { IFD0: { Copyright: 'secret-gps-owner' } },
      })
      .jpeg()
      .toBuffer();
    const out = await normaliseScanUpload(src);
    expect(out.kind).toBe('image');
    const meta = await sharp(out.buffer).metadata();
    expect(meta.format).toBe('jpeg');
    // Rotated to portrait, long edge 2048.
    expect(meta.width).toBe(683);
    expect(meta.height).toBe(2048);
    expect(meta.orientation).toBeUndefined();
    expect(meta.exif).toBeUndefined();
    expect(out.buffer.toString('latin1')).not.toContain('secret-gps-owner');
  });

  it('never enlarges a small image', async () => {
    const src = await sharp({
      create: { width: 400, height: 300, channels: 3, background: '#fff' },
    })
      .png()
      .toBuffer();
    const meta = await sharp(
      (await normaliseScanUpload(src)).buffer,
    ).metadata();
    expect([meta.width, meta.height]).toEqual([400, 300]);
  });

  it('keeps a PDF as uploaded and reads its page count', async () => {
    const pdf = Buffer.from(
      '%PDF-1.4\n1 0 obj <</Type /Pages /Count 2>>\n2 0 obj <</Type /Page>>\n3 0 obj <</Type/Page>>\n%%EOF',
    );
    const out = await normaliseScanUpload(pdf);
    expect(out).toEqual({ kind: 'pdf', buffer: pdf, pages: 2 });
  });

  it('a PDF whose pages are hidden in compressed streams has an unknown page count', () => {
    expect(countPdfPages(Buffer.from('%PDF-1.7\n<<stream...>>'))).toBeNull();
  });

  it('refuses HEIC with a message, and anything that is not an image or PDF', async () => {
    const heic = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from('ftypheic'),
      Buffer.alloc(16),
    ]);
    expect(isHeif(heic)).toBe(true);
    await expect(normaliseScanUpload(heic)).rejects.toThrow(/HEIC/);
    await expect(
      normaliseScanUpload(Buffer.from('<svg></svg>')),
    ).rejects.toThrow(/Unsupported/);
  });
});
