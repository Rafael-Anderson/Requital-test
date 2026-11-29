import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { SendingDomainsController } from './sending-domains.controller';
import { SendingDomainsService } from './sending-domains.service';
import {
  PlatformKeySendingDomainsClient,
  SENDING_DOMAINS_CLIENT,
} from './sending-domains.client';

@Module({
  imports: [JobsModule, AuditLogModule],
  controllers: [SendingDomainsController],
  providers: [
    SendingDomainsService,
    {
      provide: SENDING_DOMAINS_CLIENT,
      // The key is read on every call (Platform settings can change it at
      // runtime) and never logged. Unset = visibly unavailable.
      useFactory: () => new PlatformKeySendingDomainsClient(),
    },
  ],
  exports: [SendingDomainsService],
})
export class SendingDomainsModule {}
