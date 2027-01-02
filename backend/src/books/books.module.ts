import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { FeaturesModule } from '../features/features.module';
import { JobsModule } from '../jobs/jobs.module';
import { StorageModule } from '../storage/storage.module';
import { BookCheckService } from './book-check.service';
import { BookCoreService } from './book-core.service';
import { BookPostingService } from './book-posting.service';
import { BookStartService } from './book-start.service';
import { BookViewService } from './book-view.service';
import { BookWorkerService } from './book-worker.service';
import { BooksController } from './books.controller';
import { CostsService } from './costs.service';
import { LedgerService } from './ledger.service';

// Other modules never import this one: they write `noteForBooks` on their own transaction.
@Module({
  imports: [AuditLogModule, FeaturesModule, JobsModule, StorageModule],
  controllers: [BooksController],
  providers: [
    BookCoreService,
    BookPostingService,
    BookStartService,
    BookViewService,
    BookCheckService,
    BookWorkerService,
    CostsService,
    LedgerService,
  ],
})
export class BooksModule {}
