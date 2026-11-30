import { IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

// POST /shopify/link-code: a Requital admin asks for a one-time code to link a
// Shopify store (installed from the App Store) to this shop.
export class CreateShopifyLinkCodeDto {
  // The outlet Shopify orders are placed in (default: the shop's first outlet).
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number;
}

// POST /shopify/app/link, from the embedded App Home (authenticated by the
// Shopify ID token, not by a Requital session).
export class ShopifyAppLinkDto {
  // Shape is checked by the service (dashes and spaces are ignored).
  @IsString()
  @MaxLength(40)
  code!: string;
}

export class UpdateShopifySettingsDto {
  @IsBoolean()
  notifyCustomerOnFulfil!: boolean;
}
