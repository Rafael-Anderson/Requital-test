import 'dotenv/config';
// Platform credentials from env, cleaned of pasted invisible characters before
// any module reads them (credential-sanitize.ts).
import './common/sanitize-env-at-boot';
import { join } from 'path';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import express from 'express';
import helmet from 'helmet';
import { corsFor } from './common/cors';
import { AppModule } from './app.module';
import { StructuredLoggerService } from './common/logging/structured-logger.service';
import { validateEnv } from './common/env-validation';
import { DomainsService } from './domains/domains.service';
import { publicUploads } from './storage/private-uploads';
import { StorageService } from './storage/storage.service';

// Constructed standalone (no Nest DI needed yet) so even the fail-fast
// validation error itself goes out as a structured JSON line, not a raw
// console.error — this runs before NestFactory.create() has a chance to
// wire the same logger in as the app's own.
const bootLogger = new StructuredLoggerService();
validateEnv(bootLogger);

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    // Every Logger instance app-wide (new Logger(X), Nest's own internal
    // bootstrap logging, everything) is routed through this one JSON
    // formatter — see structured-logger.service.ts's own comment.
    logger: bootLogger,
  });
  // Enforcing, not report-only — this is a JSON API plus one HTML surface
  // (invoices/invoice-html.ts's styled text/html document). That template's
  // one <style> block is static (no interpolated data inside it — all
  // per-invoice values are elsewhere in the body), so 'unsafe-inline' is
  // scoped to style-src only; script-src stays strict since nothing here
  // has a legitimate reason to run an inline script. defaultSrc/objectSrc
  // 'none'/'self' blocks the classic plugin/object-embed vector; frameSrc
  // 'none' plus X-Frame-Options (via frameguard, on by default in helmet)
  // stops this API from ever being framed.
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameSrc: ["'none'"],
        },
      },
      hsts: { maxAge: 63072000, includeSubDomains: true, preload: true },
      // /uploads/* product/theme images are deliberately loaded cross-origin
      // — admin (:3001) and storefront (:3002) render them straight from
      // this API's own origin, not proxied through their own server. The
      // default same-origin CORP would silently block every image in both
      // frontends; cross-origin is the correct policy for a media host, not
      // a relaxation done for convenience.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginEmbedderPolicy: false,
    }),
  );
  // Which pages may call the API from a browser: see common/cors.ts.
  const domainsService = app.get(DomainsService);
  app.enableCors(corsFor((host) => domainsService.isCustomDomain(host)));
  // cookie-parser is registered in AppModule.configure() instead of here —
  // see that file's own comment for why (main.ts's bootstrap() never runs
  // under Jest, so a middleware only mounted here would be invisible to
  // every e2e spec).
  // Local-disk image uploads — only ever served from here when
  // STORAGE_PROVIDER=local (the default; see src/storage/). Left
  // unconditional rather than gated on the active provider: every file
  // written before Phase 6 (and any written by a deployment that later
  // switches away from local) still needs to keep resolving. Serves both
  // pre-Phase-6 keys (no shopId path segment) and current shop-scoped keys
  // identically — Express's static middleware doesn't care about the
  // shape of what's under this root, just that it maps to a real file.
  // Only the folders shoppers see are served here (storage/private-uploads.ts); any
  // other address goes on to UploadsController, which needs a staff sign-in.
  // Every upload is written once under a fresh random name (StorageService:
  // randomUUID keys) and never overwritten, so a URL's bytes never change:
  // browsers and the storefront's image optimiser may keep them for a year.
  // (It was max-age=0, so every page view revalidated multi-megabyte images.)
  // The smaller copies of a photo ("<address>.w384.webp") come first; they are made
  // from the original when they are missing (storage/photo-sizes.ts).
  app.use('/uploads', app.get(StorageService).sizes.handler());
  app.use(
    '/uploads',
    publicUploads(
      express.static(join(process.cwd(), 'uploads'), {
        maxAge: '365d',
        immutable: true,
      }),
    ),
  );
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
