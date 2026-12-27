import { afterAll, describe, expect, it } from "vitest";
import { ARABIC, THEME_TEXTS } from "./arabic.generated";
import { giveArabic, inArabic, serverText, setPageLanguage } from "./text";

giveArabic(ARABIC, THEME_TEXTS);
const bare = (text: string) => text.replace(/[\u2066-\u2069]/g, "");
afterAll(() => setPageLanguage("en"));

describe("a text with a number in it", () => {
  it("has the right word for every number", () => {
    const say = (english: string) => [1, 2, 5, 11, 100].map((n) => bare(inArabic(english, { n })));
    expect(say("Maximum {n} items per order")).toEqual(
      ["منتج واحد", "منتجان", "5 منتجات", "11 منتجاً", "100 منتج"].map((many) => `الحد الأقصى ${many} في الطلب الواحد`),
    );
    expect(say("Show {n} more").slice(0, 3)).toEqual(["عرض واحدة أخرى", "عرض اثنتين أخريين", "عرض 5 أخرى"]);
  });

  it("is chosen the same way when the server wrote the message", () => {
    setPageLanguage("ar");
    expect(bare(serverText("Maximum 50 different items per order"))).toBe("الحد الأقصى 50 منتجاً مختلفاً في الطلب الواحد");
  });

  it("uses one way of saying add to cart", () => {
    const add = Object.entries(ARABIC).filter(([english]) => /^Add .*to cart$/.test(english));
    expect(add).toHaveLength(2);
    for (const [, arabic] of add) expect(arabic).toMatch(/إلى السلة$/);
  });
});
