// A strict checker for the sitemaps.org 0.9 schema (plus Google's image
// extension), written by hand because the backend has no XML parser
// dependency. It checks well-formedness (balanced tags, only the five XML
// entities, no raw '<' or '&' in text) and the schema's shape: a <urlset> of
// <url> or a <sitemapindex> of <sitemap>, each with exactly one absolute <loc>
// (at most 2048 characters), an optional W3C-datetime <lastmod>, and for <url>
// optional <image:image><image:loc/></image:image>. Throws on the first problem;
// returns the loc values.

const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const IMAGE_NS = 'http://www.google.com/schemas/sitemap-image/1.1';
const W3C_DATETIME =
  /^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?)?)?$/;

interface Node {
  name: string;
  attrs: Record<string, string>;
  children: Node[];
  text: string;
}

function decode(text: string): string {
  if (/&(?!(amp|lt|gt|quot|apos);)/.test(text))
    throw new Error(`bad entity in ${JSON.stringify(text)}`);
  if (text.includes('<')) throw new Error('raw < in text');
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function parseXml(xml: string): Node {
  const decl = /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*/.exec(xml);
  if (!decl) throw new Error('missing XML declaration');
  let i = decl[0].length;
  const root: Node = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: Node[] = [root];
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    const text = lt === -1 ? xml.slice(i) : xml.slice(i, lt);
    const top = stack[stack.length - 1];
    if (text.trim() !== '') {
      if (top === root) throw new Error('text outside the root element');
      top.text += decode(text);
    }
    if (lt === -1) break;
    const gt = xml.indexOf('>', lt);
    if (gt === -1) throw new Error('unterminated tag');
    const tag = xml.slice(lt + 1, gt);
    i = gt + 1;
    if (tag.startsWith('/')) {
      const open = stack.pop();
      if (!open || open === root || open.name !== tag.slice(1))
        throw new Error(`mismatched </${tag.slice(1)}>`);
      continue;
    }
    const selfClosing = tag.endsWith('/');
    const m = /^([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*\/?$/.exec(
      tag,
    );
    if (!m) throw new Error(`bad tag <${tag}>`);
    const attrs: Record<string, string> = {};
    for (const a of m[2].matchAll(/([\w:.-]+)="([^"]*)"/g))
      attrs[a[1]] = decode(a[2]);
    const node: Node = { name: m[1], attrs, children: [], text: '' };
    if (top === root && root.children.length > 0)
      throw new Error('more than one root element');
    top.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length !== 1)
    throw new Error(`unclosed <${stack[stack.length - 1].name}>`);
  if (root.children.length !== 1) throw new Error('no root element');
  return root.children[0];
}

function only(node: Node, name: string): Node {
  const found = node.children.filter((c) => c.name === name);
  if (found.length !== 1)
    throw new Error(`<${node.name}> needs exactly one <${name}>`);
  return found[0];
}

function checkLoc(n: Node): string {
  const loc = n.text.trim();
  if (n.children.length) throw new Error('<loc> has child elements');
  if (!/^https?:\/\/[^\s]+$/.test(loc))
    throw new Error(`loc not absolute: ${loc}`);
  if (loc.length > 2048) throw new Error('loc longer than 2048');
  return loc;
}

function checkLastmod(node: Node): void {
  const lm = node.children.filter((c) => c.name === 'lastmod');
  if (lm.length > 1) throw new Error('more than one <lastmod>');
  if (lm.length === 1 && !W3C_DATETIME.test(lm[0].text.trim())) {
    throw new Error(`lastmod not W3C datetime: ${lm[0].text}`);
  }
}

export function assertSitemapSchema(xml: string): {
  kind: 'urlset' | 'sitemapindex';
  locs: string[];
} {
  const root = parseXml(xml);
  if (root.name !== 'urlset' && root.name !== 'sitemapindex')
    throw new Error(`root <${root.name}>`);
  if (root.attrs.xmlns !== SITEMAP_NS)
    throw new Error('wrong or missing sitemap namespace');
  const child = root.name === 'urlset' ? 'url' : 'sitemap';
  if (root.children.length > 50_000)
    throw new Error('more than 50,000 entries');
  if (Buffer.byteLength(xml) > 50 * 1024 * 1024)
    throw new Error('larger than 50 MB');
  const locs: string[] = [];
  for (const c of root.children) {
    if (c.name !== child)
      throw new Error(`unexpected <${c.name}> in <${root.name}>`);
    const allowed =
      root.name === 'urlset'
        ? ['loc', 'lastmod', 'changefreq', 'priority', 'image:image']
        : ['loc', 'lastmod'];
    for (const g of c.children)
      if (!allowed.includes(g.name)) throw new Error(`unexpected <${g.name}>`);
    locs.push(checkLoc(only(c, 'loc')));
    checkLastmod(c);
    for (const img of c.children.filter((g) => g.name === 'image:image')) {
      if (root.attrs['xmlns:image'] !== IMAGE_NS)
        throw new Error('image used without the image namespace');
      checkLoc(only(img, 'image:loc'));
    }
  }
  return { kind: root.name, locs };
}
