import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';

// robots.txt for the API host (api.requital.io). Nothing there is a page, so
// crawlers are asked to stay out, except for the photos a shop shows the public:
// they are served from this host, and Google Merchant Center refuses a product
// whose image_link its crawler may not open. A list of what is allowed, never the
// whole of /uploads/: a new kind of upload stays closed until it is added here.
// The longest matching rule wins, so these Allow lines beat "Disallow: /".
// There is no /sitemap.xml here (404). A shop's own robots.txt is
// GET /public/:shopSlug/robots (SitemapController).
export const CRAWLABLE_UPLOADS = [
  'products',
  'collections',
  'brands',
  'shop',
  'theme',
  'templates',
  'seo',
];
export const API_ROBOTS_TXT = [
  'User-agent: *',
  ...CRAWLABLE_UPLOADS.map((dir) => `Allow: /uploads/${dir}/`),
  'Disallow: /',
  '',
].join('\n');

@Controller()
export class ApiRobotsController {
  @Public()
  @Get('robots.txt')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=3600')
  robots(): string {
    return API_ROBOTS_TXT;
  }
}
