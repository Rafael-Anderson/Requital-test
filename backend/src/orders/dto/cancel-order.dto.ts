import { IsBoolean, IsOptional } from 'class-validator';

// Body of POST /orders/:id/cancel. Optional, so every existing caller (which
// sends no body) is unchanged.
export class CancelOrderDto {
  // Only for an order a connected Shopify store sent: also cancel it in Shopify
  // (no refund, Shopify's default restock). Default false.
  @IsOptional()
  @IsBoolean()
  alsoCancelInShopify?: boolean;
}
