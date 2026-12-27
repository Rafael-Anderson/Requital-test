import { Global, Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { ArabicContentService } from './arabic-content.service';
import { ArabicAccessService } from './arabic-access.service';
import { TranslationsController } from './translations.controller';
import { TranslationsService } from './translations.service';

// Global: the storefront answers, the emails, the search and the invoice all read it.
@Global()
@Module({
  imports: [AuditLogModule],
  controllers: [TranslationsController],
  providers: [ArabicAccessService, ArabicContentService, TranslationsService],
  exports: [ArabicAccessService, ArabicContentService, TranslationsService],
})
export class TranslationsModule {}
