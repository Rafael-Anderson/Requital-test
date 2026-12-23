import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PublicService } from './public.service';
import { Public } from '../auth/decorators/public.decorator';
import { DatabaseService } from '../database/database.service';
import { StorageService } from '../storage/storage.service';
import { findBuyerDeliveryPhoto } from '../drivers/buyer-delivery-photo';

// Separate from PublicController (which is shop-slug-scoped) since a
// tracking token is globally unique and self-sufficient — no shopSlug in
// the URL needed or wanted here.
@Controller('public/orders')
export class PublicOrderLookupController {
  constructor(
    private readonly publicService: PublicService,
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  // 60/min per client: the confirmation page polls about 30/min worst case. The
  // response is the customer's own order, so it is never cached.
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Header('Cache-Control', 'no-store')
  @Get('lookup')
  lookup(@Query('token') token?: string, @Query('shop') shop?: string) {
    return this.publicService.lookupOrder(token, shop);
  }

  // The delivery photo, for the buyer only: opened by the order's own secure
  // token on its own shop. The rule is checked on every request and nothing may
  // cache the bytes, so switching the setting off, hiding, deleting or
  // anonymising takes effect at once. Every miss is one and the same 404.
  // cross-origin: the delivered email shows it inside a mail app.
  @Public()
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Content-Security-Policy', "default-src 'none'; sandbox")
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @Header('Referrer-Policy', 'no-referrer')
  @Header('X-Robots-Tag', 'noindex')
  @Get('delivery-photo')
  async deliveryPhoto(
    @Query('token') token?: string,
    @Query('shop') shop?: string,
  ) {
    const found = await findBuyerDeliveryPhoto(this.db, token, shop);
    const bytes = found
      ? await this.storage.readProof(found.shopId, found.key).catch((err) => {
          if (err instanceof NotFoundException) return null;
          throw err;
        })
      : null;
    if (!bytes) throw new NotFoundException('Photo not found');
    return new StreamableFile(bytes, { type: 'image/jpeg' });
  }
}
