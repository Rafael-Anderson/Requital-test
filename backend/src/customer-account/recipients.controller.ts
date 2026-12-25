import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { CustomerAuthGuard } from '../customer-auth/customer-auth.guard';
import { CurrentCustomer } from '../customer-auth/decorators/current-customer.decorator';
import type { CustomerContext } from '../customer-auth/customer-context';
import { Public } from '../auth/decorators/public.decorator';
import { GiftRecipientsService } from '../gift-recipients/gift-recipients.service';
import { SaveRecipientDto } from '../gift-recipients/dto/save-recipient.dto';
import { PublicService } from '../public/public.service';

// The people a signed-in customer sends gifts to (see GiftRecipientsService).
@Public()
@UseGuards(CustomerAuthGuard)
@Controller('public/:shopSlug/account/recipients')
export class RecipientsController {
  constructor(
    private readonly recipients: GiftRecipientsService,
    private readonly publicService: PublicService,
  ) {}

  @Get()
  list(@CurrentCustomer() ctx: CustomerContext) {
    return this.recipients.list(ctx);
  }

  @Post()
  create(
    @CurrentCustomer() ctx: CustomerContext,
    @Body() dto: SaveRecipientDto,
  ) {
    return this.recipients.create(ctx, dto);
  }

  @Put(':id')
  update(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveRecipientDto,
  ) {
    return this.recipients.update(ctx, id, dto);
  }

  @Delete(':id')
  remove(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.recipients.remove(ctx, id);
  }

  // What they were sent last, with the products as the shop sells them today.
  @Get(':id/last-order')
  async lastOrder(
    @CurrentCustomer() ctx: CustomerContext,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const last = await this.recipients.lastOrder(ctx, id);
    const products = await this.publicService.getProductsByIds(
      ctx.shopId,
      [...new Set(last.items.map((i) => i.productId))],
      { aggregateStock: true },
    );
    return { ...last, products };
  }
}
