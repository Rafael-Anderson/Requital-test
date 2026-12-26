import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { JobsModule } from '../jobs/jobs.module';
import { MapsAlertService } from './maps-alert.service';
import {
  MapsHealthController,
  PublicMapsHealthController,
} from './maps-health.controller';
import { MapsHealthService } from './maps-health.service';

@Module({
  imports: [AuditLogModule, JobsModule],
  controllers: [MapsHealthController, PublicMapsHealthController],
  providers: [MapsHealthService, MapsAlertService],
})
export class MapsHealthModule {}
