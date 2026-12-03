import { describe, expect, it } from "vitest";
import { decodeEntities, htmlToPlainText } from "./plain-text";
import { plainDescription } from "./seo";

// The shapes found in real shop data, in the order they reach a meta tag.
describe("htmlToPlainText", () => {
  it("rich-text HTML (the TipTap / Shopify-import shape)", () => {
    expect(htmlToPlainText('<p><span style="color: rgb(13, 13, 13);">Fresh <b>hydrangeas</b></span> &amp; roses.</p>')).toBe("Fresh hydrangeas & roses.");
  });

  it("HTML stored escaped", () => {
    expect(htmlToPlainText("&lt;span style=&quot;color: rgb(13, 13, 13);&quot;&gt;Dreamy cascade&lt;/span&gt;")).toBe("Dreamy cascade");
  });

  it("HTML escaped twice", () => {
    expect(htmlToPlainText("&amp;lt;p&amp;gt;Twice &amp;amp;amp; done&amp;lt;/p&amp;gt;")).toBe("Twice & done");
  });

  it("a tag cut in half by an earlier truncation (the live Dubai Fresh Flowers shape)", () => {
    expect(htmlToPlainText('Lovely bouquet <span style="color: rgb(13, 13, 13); font-family: -apple-system-body, ui-sans-serif, -apple-system, system-u')).toBe("Lovely bouquet");
  });

  it("&nbsp;, numeric entities and nested tags", () => {
    expect(htmlToPlainText("<div><ul><li>One&nbsp;stem</li><li>Two&#160;&#x2764;&#xFE0F;</li></ul></div>")).toBe("One stem Two ❤️");
  });

  it("keeps emoji and Arabic text intact", () => {
    expect(htmlToPlainText("<p>🌸 باقة ورد <strong>فاخرة</strong> 🌹</p>")).toBe("🌸 باقة ورد فاخرة 🌹");
  });

  it("drops script and style bodies and comments", () => {
    expect(htmlToPlainText("<style>p{color:red}</style>Hi<!-- note --><script>alert(1)</script> there")).toBe("Hi there");
  });

  it("text that only looks like a comparison stays text", () => {
    expect(htmlToPlainText("Ages 5 &lt; 6 and 7 > 3")).toBe("Ages 5 < 6 and 7 > 3");
  });

  it("unknown entities and broken numeric ones are left or dropped, never thrown", () => {
    expect(decodeEntities("&madeup; &#0; &#xD800; ok")).toBe("&madeup;   ok");
  });

  it("empty and whitespace-only input give an empty string", () => {
    expect(htmlToPlainText(null)).toBe("");
    expect(htmlToPlainText("<p>&nbsp;</p>")).toBe("");
  });
});

describe("plainDescription (meta description, Open Graph, Twitter)", () => {
  it("escaped HTML becomes the readable sentence", () => {
    expect(plainDescription("&lt;p&gt;Hand-tied &amp;amp; delivered today&lt;/p&gt;")).toBe("Hand-tied & delivered today");
  });

  it("cuts at a word by code point and never splits an emoji", () => {
    const out = plainDescription(`${"🌸 ".repeat(100)}end`)!;
    expect(Array.from(out).length).toBeLessThanOrEqual(160);
    expect(out.endsWith("🌸...")).toBe(true);
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
