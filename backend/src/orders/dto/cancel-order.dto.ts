import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

// Body of POST /orders/:id/cancel. Optional, so every existing caller (which
// sends no body) is unchanged.
export class CancelOrderDto {
  // Only for an order a connected Shopify store sent: also cancel it in Shopify
  // (no refund, Shopify's default restock). Default false.
  @IsOptional()
  @IsBoolean()
  alsoCancelInShopify?: boolean;

  // Only for an order a connected Udora account sent, and only read while that
  // account's write-back is ON: Udora's refusal reason (1 out of stock, 2 cannot
  // deliver on time, 3 incorrect city, 4 customer refusal, 5 CRM refusal,
  // 6 other), the text Udora requires for 6, and an optional customer comment.
  @IsOptional()
  @IsInt()
  @IsIn([1, 2, 3, 4, 5, 6])
  udoraRefuseReason?: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  udoraRefuseText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(700)
  udoraCommentClient?: string;
}
