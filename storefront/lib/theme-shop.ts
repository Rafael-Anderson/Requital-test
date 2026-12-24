import type { Shop } from "./types";
import type { ThemeConfig } from "./theme-config-types";

// Button shape and fill, icon style, cart type and product page layout used to live in the
// shop's Layout settings. The theme builder now owns them. A theme that has a value wins; one
// saved before that has none, and the shop's own setting keeps deciding, so nothing already
// published changes. Merged once, in ShopProvider, so no component has to know there are two.
export function applyThemeToShop(shop: Shop | null, config: ThemeConfig | null): Shop | null {
  const g = config?.globalSettings;
  if (!shop || !g) return shop;
  const { buttons, icons, cart, productPage } = g;
  if (!buttons?.shape && !buttons?.fill && !icons?.style && !cart?.layout && !productPage?.layout) return shop;
  return {
    ...shop,
    buttonRadius: buttons?.shape ?? shop.buttonRadius,
    buttonFill: buttons?.fill ?? shop.buttonFill,
    iconStyle: icons?.style ?? shop.iconStyle,
    cartLayout: cart?.layout ?? shop.cartLayout,
    pdpLayout: productPage?.layout ?? shop.pdpLayout,
  };
}
