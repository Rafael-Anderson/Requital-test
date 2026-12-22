import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../../auth/decorators/public.decorator';
import { DeliverooImagesService } from './deliveroo-images.service';

const FILE = /^(\d{1,10})-([0-9a-f]{32})\.jpg$/;

// The photos and default cover in the catalogue document, fetched by Deliveroo.
// Public by necessity, product photos and branding only, and each URL is signed.
// A whole catalogue is downloaded at once from a few addresses, so the per-IP
// limit is high; rendering itself is limited in the service.
@Public()
@Throttle({ default: { limit: 6000, ttl: 60_000 } })
@Controller('channels/deliveroo/images')
export class DeliverooImagesController {
  constructor(private readonly images: DeliverooImagesService) {}

  @Get('products/:file')
  product(
    @Param('file') file: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.send(file, req, res, (id, sig, render) =>
      this.images.product(id, sig, render),
    );
  }

  @Get('covers/:file')
  cover(
    @Param('file') file: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.send(file, req, res, (id, sig, render) =>
      this.images.defaultCover(id, sig, render),
    );
  }

  // Deliveroo re-checks a cached photo with HEAD and its ETag. A URL's bytes
  // never change, so the signature is the ETag.
  private async send(
    file: string,
    req: Request,
    res: Response,
    load: (id: number, sig: string, render: boolean) => Promise<Buffer | null>,
  ) {
    const m = FILE.exec(file);
    if (!m) throw new NotFoundException();
    const body = await load(Number(m[1]), m[2], req.method !== 'HEAD');
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('ETag', `"${m[2]}"`);
    res.setHeader('Cache-Control', 'public, max-age=604800');
    if (body) res.send(body);
    else res.end();
  }
}
