import { join } from 'path';
import PDFDocument from 'pdfkit';

// Papers the shop sends or keeps: an order to a supplier, a quote, a statement, a report.
// One look for all of them, English and Arabic on the same page. pdfkit joins Arabic
// letters itself but puts the words of a line in the order they were typed, so lines are
// broken and ordered here (enough for names, addresses and short texts; not a full
// implementation of the Unicode rules).

const FONTS = join(__dirname, '..', '..', 'assets', 'fonts');
const FILES = {
  latin: 'Poppins-Regular.ttf',
  latinBold: 'Poppins-SemiBold.ttf',
  arabic: 'Tajawal-Arabic-Regular.ttf',
  arabicBold: 'Tajawal-Arabic-Bold.ttf',
} as const;

const INK = '#0A1618';
const MUTED = '#5B6B6E';
const LINE = '#E4E7E7';
const TINT = '#F2F6F6';
const ACCENT = '#008080';
const MARGIN = 44;

const ARABIC = /[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/;
// What the two fonts can draw. Anything else becomes a question mark, not an empty box.
const DRAWABLE =
  /[\u0020-\u007e\u00a0-\u00ff\u0131\u0152\u0153\u2013\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u20ac\u2122\u2212\u0600-\u06ff\ufb50-\ufdff\ufe70-\ufeff]/u;

export interface TextStyle {
  size?: number;
  bold?: boolean;
  color?: string;
  align?: 'start' | 'end' | 'center';
}

interface Piece {
  text: string;
  arabic: boolean;
}

function pieces(word: string): Piece[] {
  const out: Piece[] = [];
  for (const ch of word) {
    const arabic = ARABIC.test(ch);
    const last = out[out.length - 1];
    if (last && last.arabic === arabic) last.text += ch;
    else out.push({ text: ch, arabic });
  }
  return out;
}

const isArabicWord = (w: string) => ARABIC.test(w);

// The words of one line in the order the eye meets them from the left.
export function visualOrder(words: string[]): string[] {
  const rtl = isArabicWord(words.find((w) => /[\p{L}]/u.test(w)) ?? '');
  const groups: { arabic: boolean; words: string[] }[] = [];
  for (const w of words) {
    const arabic = isArabicWord(w);
    const last = groups[groups.length - 1];
    if (last && last.arabic === arabic) last.words.push(w);
    else groups.push({ arabic, words: [w] });
  }
  if (rtl) groups.reverse();
  return groups.flatMap((g) => (g.arabic ? [...g.words].reverse() : g.words));
}

export function printable(text: string): string {
  return [...text.normalize('NFC')]
    .map((c) => (c === '\n' || DRAWABLE.test(c) ? c : c === '\t' ? ' ' : '?'))
    .join('');
}

export interface PdfColumn {
  label: string;
  // Share of the width.
  width: number;
  align?: 'start' | 'end';
}
export type PdfCell = string | { text: string; sub?: string; bold?: boolean };

export class Paper {
  readonly doc: PDFKit.PDFDocument;
  private readonly chunks: Buffer[] = [];
  private readonly done: Promise<Buffer>;
  y = MARGIN;
  readonly width: number;
  private readonly bottom: number;

  constructor(
    title: string,
    private readonly footer = '',
    options: { landscape?: boolean } = {},
  ) {
    this.doc = new PDFDocument({
      size: 'A4',
      layout: options.landscape ? 'landscape' : 'portrait',
      margin: 0,
      bufferPages: true,
      info: { Title: title },
    });
    for (const [name, file] of Object.entries(FILES))
      this.doc.registerFont(name, join(FONTS, file));
    this.width = this.doc.page.width - 2 * MARGIN;
    this.bottom = this.doc.page.height - MARGIN - 18;
    this.done = new Promise((resolve, reject) => {
      this.doc.on('data', (c: Buffer) => this.chunks.push(c));
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      this.doc.on('error', reject);
    });
  }

  private font(arabic: boolean, bold: boolean, size: number) {
    const name = arabic
      ? bold
        ? 'arabicBold'
        : 'arabic'
      : bold
        ? 'latinBold'
        : 'latin';
    return this.doc.font(name).fontSize(size);
  }

  private wordWidth(word: string, bold: boolean, size: number): number {
    return pieces(word).reduce(
      (sum, p) => sum + this.font(p.arabic, bold, size).widthOfString(p.text),
      0,
    );
  }

  // Lines that fit the width. A word longer than the line is cut.
  private lines(
    text: string,
    width: number,
    bold: boolean,
    size: number,
  ): string[][] {
    const space = this.font(false, bold, size).widthOfString(' ');
    const out: string[][] = [];
    for (const paragraph of printable(text).split('\n')) {
      let line: string[] = [];
      let used = 0;
      for (let word of paragraph.split(' ').filter(Boolean)) {
        let w = this.wordWidth(word, bold, size);
        while (w > width && word.length > 1) {
          let n = word.length - 1;
          while (
            n > 1 &&
            this.wordWidth(word.slice(0, n), bold, size) > width
          )
            n--;
          if (line.length) out.push(line);
          out.push([word.slice(0, n)]);
          line = [];
          used = 0;
          word = word.slice(n);
          w = this.wordWidth(word, bold, size);
        }
        if (line.length && used + space + w > width) {
          out.push(line);
          line = [];
          used = 0;
        }
        used += (line.length ? space : 0) + w;
        line.push(word);
      }
      out.push(line);
    }
    return out;
  }

  textHeight(text: string, width: number, style: TextStyle = {}): number {
    const size = style.size ?? 9.5;
    return (
      this.lines(text, width, style.bold ?? false, size).length * size * 1.45
    );
  }

  // Draws text in a box and returns its height. Arabic lines start at the right unless
  // an alignment is given.
  textAt(
    text: string,
    x: number,
    y: number,
    width: number,
    style: TextStyle = {},
  ): number {
    const size = style.size ?? 9.5;
    const bold = style.bold ?? false;
    const lines = this.lines(text, width, bold, size);
    const space = this.font(false, bold, size).widthOfString(' ');
    lines.forEach((words, i) => {
      if (!words.length) return;
      const total =
        words.reduce((s, w) => s + this.wordWidth(w, bold, size), 0) +
        space * (words.length - 1);
      const align =
        style.align ?? (isArabicWord(words.join('')) ? 'end' : 'start');
      let at =
        align === 'end'
          ? x + width - total
          : align === 'center'
            ? x + (width - total) / 2
            : x;
      for (const word of visualOrder(words)) {
        const parts = pieces(word);
        if (isArabicWord(word)) parts.reverse();
        for (const p of parts) {
          this.font(p.arabic, bold, size)
            .fillColor(style.color ?? INK)
            .text(p.text, at, y + i * size * 1.45, { lineBreak: false });
          at += this.font(p.arabic, bold, size).widthOfString(p.text);
        }
        at += space;
      }
    });
    return lines.length * size * 1.45;
  }

  // Starts a new page when the next block does not fit.
  room(height: number) {
    if (this.y + height <= this.bottom) return;
    this.doc.addPage();
    this.y = MARGIN;
  }

  space(height = 12) {
    this.y += height;
  }

  text(text: string, style: TextStyle = {}) {
    if (!text) return;
    const size = style.size ?? 9.5;
    // A long text may run over pages: line by line.
    for (const line of this.lines(text, this.width, style.bold ?? false, size)) {
      this.room(size * 1.45);
      this.textAt(line.join(' '), MARGIN, this.y, this.width, style);
      this.y += size * 1.45;
    }
  }

  heading(text: string) {
    this.room(40);
    this.space(8);
    this.text(text, { size: 11.5, bold: true });
    this.space(3);
  }

  // Shop on one side, what the paper is on the other.
  top(p: {
    from: string;
    fromLines: string[];
    title: string;
    titleLines: string[];
    warning?: string;
  }) {
    const half = this.width / 2 - 12;
    const left =
      this.textAt(p.from, MARGIN, this.y, half, { size: 14, bold: true, align: 'start' }) +
      3;
    let ly = this.y + left;
    for (const l of p.fromLines.filter(Boolean))
      ly += this.textAt(l, MARGIN, ly, half, { size: 9, color: MUTED, align: 'start' });
    const rx = MARGIN + this.width / 2 + 12;
    let ry =
      this.y +
      this.textAt(p.title, rx, this.y, half, {
        size: 17,
        bold: true,
        color: ACCENT,
        align: 'end',
      }) +
      3;
    for (const l of p.titleLines.filter(Boolean))
      ry += this.textAt(l, rx, ry, half, { size: 9, align: 'end' });
    this.y = Math.max(ly, ry) + 10;
    if (p.warning) {
      const h = this.textHeight(p.warning, this.width - 20, { bold: true }) + 12;
      this.doc.rect(MARGIN, this.y, this.width, h).fill(TINT);
      this.textAt(p.warning, MARGIN + 10, this.y + 6, this.width - 20, {
        bold: true,
      });
      this.y += h + 8;
    }
    this.rule();
  }

  rule() {
    this.doc
      .moveTo(MARGIN, this.y)
      .lineTo(MARGIN + this.width, this.y)
      .lineWidth(0.7)
      .stroke(LINE);
    this.y += 10;
  }

  // Small blocks beside each other (supplier, delivery address).
  blocks(items: { label: string; lines: string[] }[]) {
    const w = (this.width - 16 * (items.length - 1)) / items.length;
    const heights = items.map(
      (b) =>
        14 +
        b.lines
          .filter(Boolean)
          .reduce((s, l) => s + this.textHeight(l, w), 0),
    );
    this.room(Math.max(...heights));
    items.forEach((b, i) => {
      const x = MARGIN + i * (w + 16);
      let y =
        this.y +
        this.textAt(b.label, x, this.y, w, { size: 8.5, color: MUTED, align: 'start' }) +
        1;
      for (const [n, l] of b.lines.filter(Boolean).entries())
        y += this.textAt(l, x, y, w, { bold: n === 0, align: 'start' });
    });
    this.y += Math.max(...heights) + 10;
  }

  table(columns: PdfColumn[], rows: PdfCell[][], options: { size?: number } = {}) {
    const size = options.size ?? 9;
    const share = columns.reduce((s, c) => s + c.width, 0);
    const widths = columns.map((c) => (c.width / share) * this.width);
    const xs = widths.map(
      (_, i) => MARGIN + widths.slice(0, i).reduce((a, b) => a + b, 0),
    );
    const pad = 6;
    const head = () => {
      const h =
        Math.max(
          ...columns.map((c, i) =>
            this.textHeight(c.label, widths[i] - 2 * pad, { size: size - 0.5, bold: true }),
          ),
        ) + 8;
      this.room(h + 24);
      this.doc.rect(MARGIN, this.y, this.width, h).fill(TINT);
      columns.forEach((c, i) =>
        this.textAt(c.label, xs[i] + pad, this.y + 4, widths[i] - 2 * pad, {
          size: size - 0.5,
          bold: true,
          color: MUTED,
          align: c.align ?? 'start',
        }),
      );
      this.y += h;
    };
    head();
    for (const row of rows) {
      const cells = row.map((c) => (typeof c === 'string' ? { text: c } : c)) as {
        text: string;
        sub?: string;
        bold?: boolean;
      }[];
      const h =
        Math.max(
          ...cells.map(
            (c, i) =>
              this.textHeight(c.text, widths[i] - 2 * pad, { size, bold: c.bold }) +
              (c.sub
                ? this.textHeight(c.sub, widths[i] - 2 * pad, { size: size - 1 })
                : 0),
          ),
        ) + 9;
      if (this.y + h > this.bottom) {
        this.doc.addPage();
        this.y = MARGIN;
        head();
      }
      cells.forEach((c, i) => {
        const align = columns[i].align;
        const w = widths[i] - 2 * pad;
        const used = this.textAt(c.text, xs[i] + pad, this.y + 5, w, {
          size,
          bold: c.bold,
          align,
        });
        if (c.sub)
          this.textAt(c.sub, xs[i] + pad, this.y + 5 + used, w, {
            size: size - 1,
            color: MUTED,
            align,
          });
      });
      this.y += h;
      this.doc
        .moveTo(MARGIN, this.y)
        .lineTo(MARGIN + this.width, this.y)
        .lineWidth(0.5)
        .stroke(LINE);
    }
    this.y += 10;
  }

  // Totals at the end side.
  totals(rows: { label: string; value: string; strong?: boolean }[]) {
    const w = 250;
    const x = MARGIN + this.width - w;
    this.room(rows.length * 18);
    for (const r of rows) {
      const style = { size: r.strong ? 11 : 9.5, bold: r.strong };
      this.textAt(r.label, x, this.y, w * 0.55, { ...style, align: 'start' });
      const h = this.textAt(r.value, x + w * 0.45, this.y, w * 0.55, {
        ...style,
        align: 'end',
      });
      this.y += Math.max(h, 14) + 3;
    }
    this.y += 6;
  }

  image(bytes: Buffer, width: number, height: number) {
    this.room(height + 8);
    this.doc.image(bytes, MARGIN, this.y, { fit: [width, height] });
    this.y += height + 8;
  }

  async finish(): Promise<Buffer> {
    const pages = this.doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      this.doc.switchToPage(pages.start + i);
      const y = this.doc.page.height - MARGIN - 4;
      this.textAt(this.footer, MARGIN, y, this.width * 0.75, {
        size: 8,
        color: MUTED,
        align: 'start',
      });
      if (pages.count > 1)
        this.textAt(`${i + 1} / ${pages.count}`, MARGIN + this.width * 0.8, y, this.width * 0.2, {
          size: 8,
          color: MUTED,
          align: 'end',
        });
    }
    this.doc.end();
    return this.done;
  }
}
