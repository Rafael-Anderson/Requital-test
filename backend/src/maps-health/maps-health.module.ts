import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { MapsAlertService } from './maps-alert.service';
import { PublicMapsHealthController } from './maps-health.controller';
import { MapsHealthService } from './maps-health.service';

@Module({
  imports: [JobsModule],
  controllers: [PublicMapsHealthController],
  providers: [MapsHealthService, MapsAlertService],
})
export class MapsHealthModule {}
