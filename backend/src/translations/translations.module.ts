import { Global, Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { ArabicContentService } from './arabic-content.service';
import { TranslationsController } from './translations.controller';
import { TranslationsService } from './translations.service';

// Global: the storefront answers, the emails, the search and the invoice all read it.
@Global()
@Module({
  imports: [AuditLogModule],
  controllers: [TranslationsController],
  providers: [ArabicContentService, TranslationsService],
  exports: [ArabicContentService, TranslationsService],
})
export class TranslationsModule {}
