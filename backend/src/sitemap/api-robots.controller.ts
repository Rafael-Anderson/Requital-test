import { Controller, Get, Header } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';

// robots.txt for the API host (api.requital.io): nothing there is a page, so
// crawlers are asked to stay out entirely. There is no /sitemap.xml here (404).
// A shop's own robots.txt is GET /public/:shopSlug/robots (SitemapController).
export const API_ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';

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
