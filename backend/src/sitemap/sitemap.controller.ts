import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { SitemapService } from './sitemap.service';

// Read by the storefront server (storefront app/[shop]/sitemap.xml and
// sitemaps/[file] and robots.txt routes), which serve them on the shop's own
// hosts. Public and read-only: the same content any crawler gets.
const FILE_NAME = /^(?:index|pages|collections(?:-\d{1,5})?|products-\d{1,6})$/;

@Controller('public/:shopSlug')
export class SitemapController {
  constructor(private readonly sitemaps: SitemapService) {}

  @Public()
  @Get('sitemap/:file')
  async sitemap(
    @Param('shopSlug') shopSlug: string,
    @Param('file') file: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (!FILE_NAME.test(file)) throw new NotFoundException('Not found');
    const out = await this.sitemaps.getFile(shopSlug, file);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('ETag', out.etag);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Robots-Tag', 'noindex');
    const inm = req.headers['if-none-match'];
    if (
      typeof inm === 'string' &&
      inm.split(',').some((t) => t.trim() === out.etag)
    ) {
      res.status(304).end();
      return;
    }
    res.status(200).send(out.body);
  }

  @Public()
  @Get('robots')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  robots(@Param('shopSlug') shopSlug: string): Promise<string> {
    return this.sitemaps.robots(shopSlug);
  }
}
