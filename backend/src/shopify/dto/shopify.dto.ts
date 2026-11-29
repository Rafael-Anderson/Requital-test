import { IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class ConnectShopifyDto {
  // "mystore", "mystore.myshopify.com" or a pasted admin URL; normalised and
  // checked server-side (only *.myshopify.com is ever contacted).
  @IsString()
  @MaxLength(255)
  shopDomain!: string;

  // The outlet Shopify orders are placed in (default: the shop's first outlet).
  @IsOptional()
  @IsInt()
  @Min(1)
  outletId?: number;
}

export class UpdateShopifySettingsDto {
  @IsBoolean()
  notifyCustomerOnFulfil!: boolean;
}
