import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { PlatformAuthModule } from '../platform-auth/platform-auth.module';
import { PlatformHealthController } from './platform-health.controller';
import { PlatformHealthService } from './platform-health.service';

@Module({
  imports: [JobsModule, PlatformAuthModule],
  controllers: [PlatformHealthController],
  providers: [PlatformHealthService],
  exports: [PlatformHealthService],
})
export class PlatformHealthModule {}
