import { Module } from '@nestjs/common';
import { IntegrationReadinessService } from './integration-readiness.service';
import { IntegrationsController } from './integrations.controller';

@Module({
  controllers: [IntegrationsController],
  providers: [IntegrationReadinessService],
  exports: [IntegrationReadinessService],
})
export class IntegrationsModule {}
